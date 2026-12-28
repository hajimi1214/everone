import {access, mkdir, readFile, realpath, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {join, resolve} from 'node:path';
import {parseWholeWif, replaceLiftplan, replaceTreadling} from '../../public/floatkeeper/whole-wif.mjs';
import {scanWholeDraft} from '../../public/floatkeeper/whole-analysis.mjs';
import {createFullProject, readFullProject} from '../../public/floatkeeper/full-project.mjs';
import {createPickSheet} from '../../public/floatkeeper/pick-sheet.mjs';
import {createHandoffPackage, readHandoffPackage} from '../../public/floatkeeper/handoff-package.mjs';

const usage = 'Usage: node research/floatkeeper/improve-draft.mjs <local.wif> [F=3] [output-directory] [--allow-plain-weave]';
const hash = input => createHash('sha256').update(input).digest('hex');
const same = (first, second) => isDeepStrictEqual(first, second);
const actionsOf = model => model.mode === 'liftplan' ? model.liftplan : model.treadling;
const sameSelection = (first, second) => Array.isArray(first) && Array.isArray(second)
  && first.length === second.length && first.every(value => second.includes(value));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function scan(model, limit) {
  return scanWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells}, limit, {periodic: false});
}

function measure(original, model, analysis) {
  let netChangedCells = 0;
  let netChangedPicks = 0;
  const originalActions = actionsOf(original);
  const currentActions = actionsOf(model);
  for (let row = 0; row < original.rows; row += 1) {
    let changedInRow = 0;
    for (let column = 0; column < original.columns; column += 1) {
      const index = row * original.columns + column;
      changedInRow += Number(original.cells[index] !== model.cells[index]);
    }
    netChangedCells += changedInRow;
    netChangedPicks += Number(changedInRow > 0 || !sameSelection(originalActions[row], currentActions[row]));
  }
  return {penalty: analysis.violations.reduce((total, span) => total + span.length - analysis.limit, 0),
    remainingSpans: analysis.violationCount, longestWarp: analysis.longestWarp, longestWeft: analysis.longestWeft,
    plainWeave: model.columns > 1 && model.rows > 1 && analysis.longestWarp === 1 && analysis.longestWeft === 1,
    netChangedCells, netChangedPicks};
}

function verifyStructure(original, candidate) {
  for (const field of ['columns', 'rows', 'shafts', 'treadles', 'threading', 'tieup', 'risingShed', 'mode', 'source']) {
    check(same(original[field], candidate[field]), 'Candidate changed source structure: ' + field);
  }
}

function outsideActionSection(source, mode) {
  const actionSection = mode === 'liftplan' ? 'LIFTPLAN' : 'TREADLING';
  let section = null;
  const retained = [];
  for (const match of source.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/gu)) {
    if (!match[0]) continue;
    const header = /^\s*\[([^\[\]]+)\]/u.exec(match[1]);
    if (header) section = header[1].trim().toUpperCase();
    if (section !== actionSection) retained.push(match[0]);
  }
  return retained.join('');
}

function verifyChanges(original, candidate, result, measured) {
  check(Array.isArray(result.changes), 'Core result is missing its net change list.');
  const before = actionsOf(original);
  const after = actionsOf(candidate);
  const changedRows = new Set();
  let listedChangedCells = 0;
  for (const change of result.changes) {
    check(Number.isSafeInteger(change.row) && change.row >= 0 && change.row < original.rows
      && !changedRows.has(change.row), 'Net change rows are invalid or duplicated.');
    check(same(change.before, before[change.row]) && same(change.after, after[change.row])
      && !sameSelection(change.before, change.after), 'Net change actions disagree with the original or final WIF.');
    let changedCells = 0;
    for (let column = 0; column < original.columns; column += 1) {
      const index = change.row * original.columns + column;
      changedCells += Number(original.cells[index] !== candidate.cells[index]);
    }
    check(change.changedCells === changedCells, 'A change.changedCells count disagrees with independent replay.');
    changedRows.add(change.row);
    listedChangedCells += changedCells;
  }
  check(listedChangedCells === measured.netChangedCells,
    'Sum of per-pick changedCells disagrees with independently recounted final net changes.');
  check(changedRows.size === measured.netChangedPicks,
    'Net changed-pick count disagrees with the independent cell and action-set diff.');
  for (let row = 0; row < original.rows; row += 1) {
    check(changedRows.has(row) === (measuredRowChanged(original, candidate, before, after, row)),
      'Net change list omitted or invented a changed pick.');
  }
}

function measuredRowChanged(original, candidate, before, after, row) {
  if (!sameSelection(before[row], after[row])) return true;
  const offset = row * original.columns;
  for (let column = 0; column < original.columns; column += 1) {
    if (original.cells[offset + column] !== candidate.cells[offset + column]) return true;
  }
  return false;
}

function verifyIterative(result, beforePenalty, afterPenalty, maxRounds, maxCandidateEvaluations) {
  const evidence = result.iterative;
  check(evidence && Number.isSafeInteger(evidence.rounds) && evidence.rounds >= 0 && evidence.rounds <= maxRounds,
    'Iterative round count exceeds its requested bound.');
  check(Number.isSafeInteger(evidence.candidateEvaluations) && evidence.candidateEvaluations >= 0
    && evidence.candidateEvaluations <= maxCandidateEvaluations, 'Iterative candidate-evaluation count exceeds its budget.');
  check(typeof evidence.stopReason === 'string' && evidence.stopReason.length > 0, 'Missing iterative stop reason.');
  check(Array.isArray(evidence.trajectory) && evidence.trajectory.length === evidence.rounds + 1
    && evidence.trajectory[0] === beforePenalty && evidence.trajectory.at(-1) === afterPenalty,
  'Trajectory does not connect the independent initial and final penalties.');
  evidence.trajectory.forEach((penalty, index) => {
    check(Number.isSafeInteger(penalty) && penalty >= 0
      && (index === 0 || penalty <= evidence.trajectory[index - 1]), 'Trajectory is invalid or increases penalty.');
  });
  if (evidence.stopReason === 'plain-weave-guard') {
    check(evidence.allowPlainWeave === false && evidence.plainWeaveGuard?.blockedPenalty === 0
      && evidence.plainWeaveGuard.blockedLongestWarp === 1 && evidence.plainWeaveGuard.blockedLongestWeft === 1
      && afterPenalty > 0, 'The plain-weave guard did not retain a non-plain candidate before the forbidden zero.');
  } else check(evidence.plainWeaveGuard === undefined, 'Unexpected plain-weave guard evidence.');
  return {rounds: evidence.rounds, stopReason: evidence.stopReason,
    candidateEvaluations: evidence.candidateEvaluations,
    candidateEvaluationsKind: evidence.candidateEvaluationsKind ?? null,
    candidateEvaluationsSource: evidence.candidateEvaluationsSource ?? null,
    maxRounds: evidence.maxRounds ?? maxRounds,
    maxCandidateEvaluations: evidence.maxCandidateEvaluations ?? maxCandidateEvaluations,
    trajectory: [...evidence.trajectory], allowPlainWeave: evidence.allowPlainWeave,
    ...(evidence.plainWeaveGuard ? {plainWeaveGuard: evidence.plainWeaveGuard} : {})};
}

async function verifyArtifacts(source, candidate, original, model, limit, analysis) {
  const sheet = createPickSheet(candidate, limit);
  for (const field of ['columns', 'rows', 'shafts', 'risingShed', 'mode', 'threading']) {
    check(same(sheet[field], model[field]), 'Pick sheet disagrees with the candidate: ' + field);
  }
  check(same(sheet.picks, model.effectiveLiftplan) && same(sheet.analysis, analysis),
    'Pick-sheet actions or independent scan disagree with the candidate.');
  const archive = await createHandoffPackage({currentWif: candidate, sheetHtml: sheet.html,
    risingShed: model.risingShed, floatLimit: limit});
  const reopened = await readHandoffPackage(archive);
  check(reopened.currentWif === candidate && reopened.sheetHtml === sheet.html
    && reopened.floatLimit === limit && reopened.risingShed === model.risingShed && reopened.shaftOrder === null,
  'Handoff package did not preserve its complete WIF, pick sheet, or declared settings.');
  const reopenedModel = parseWholeWif(reopened.currentWif);
  verifyStructure(original, reopenedModel);
  let verifiedCrossings = 0;
  for (let index = 0; index < model.cells.length; index += 1) {
    check(reopenedModel.cells[index] === model.cells[index], 'Handoff package changed a replayed crossing.');
    verifiedCrossings += 1;
  }
  check(verifiedCrossings === original.columns * original.rows && same(actionsOf(reopenedModel), actionsOf(model))
    && same(scan(reopenedModel, limit), analysis), 'Handoff full-draft replay or scan is incomplete.');
  const project = createFullProject({source: candidate, originalSource: source, limit,
    startPick: 0, endPick: model.rows - 1, maxChanges: 8, lockedPicks: []});
  const projectJson = JSON.stringify(project, null, 2) + '\n';
  const restored = readFullProject(projectJson);
  check(restored.source === candidate && restored.originalSource === source && restored.limit === limit
    && same(restored, project), 'Full project did not preserve the original and candidate WIF.');
  const projectModel = parseWholeWif(restored.source);
  verifyStructure(original, projectModel);
  check(same(projectModel.cells, model.cells) && same(actionsOf(projectModel), actionsOf(model)),
    'Full-project crossing or action replay disagrees.');
  return {archive, projectJson, summary: {zipBytes: archive.byteLength, zipSha256: hash(archive),
    pickSheetBytes: Buffer.byteLength(sheet.html, 'utf8'), pickRows: sheet.rows, threadingEnds: sheet.columns,
    verifiedCrossings, exactWifAndSheetReopen: true, sha256AndArchiveChecks: true,
    projectBytes: Buffer.byteLength(projectJson, 'utf8'), projectVersion: project.version, projectReopenedExactly: true}};
}

async function runCandidate(improveWholeDraft, source, original, initial, limit, options, maxRounds, budget) {
  const started = performance.now();
  const result = await improveWholeDraft(source, limit, options);
  const elapsedMilliseconds = Math.round(performance.now() - started);
  check(result && typeof result === 'object', 'Core did not return a final result.');
  const candidate = original.mode === 'liftplan'
    ? replaceLiftplan(source, result.liftplan) : replaceTreadling(source, result.treadling);
  const model = parseWholeWif(candidate);
  verifyStructure(original, model);
  check(outsideActionSection(source, original.mode) === outsideActionSection(candidate, original.mode),
    'Candidate changed source text outside its active action section.');
  check(same(model.cells, result.cells) && same(model.liftplan, result.liftplan)
    && same(model.treadling, result.treadling), 'Final WIF replay disagrees with core cells or actions.');
  const analysis = scan(model, limit);
  const measured = measure(original, model, analysis);
  check(result.beforePenalty === initial.penalty && result.afterPenalty === measured.penalty
    && measured.penalty <= initial.penalty, 'Core penalties disagree with independent full-WIF scans.');
  verifyChanges(original, model, result, measured);
  const iterative = verifyIterative(result, initial.penalty, measured.penalty, maxRounds, budget);
  return {candidate, model, analysis, summary: {...measured, ...iterative, elapsedMilliseconds,
    candidateBytes: Buffer.byteLength(candidate, 'utf8'), candidateSha256: hash(candidate),
    checks: {sourceDimensionsAndLoomStructurePreserved: true, outsideActionSectionUnchanged: true,
      fullWifReplayMatchesCellsAndActions: true, netChangesAndChangedCellsSumVerified: true,
      penaltiesAndTrajectoryVerified: true}}};
}

async function saveOutputs(directory, inputPath, final, projectJson, archive, summary) {
  await mkdir(directory, {recursive: true});
  const outputDirectory = await realpath(directory);
  const input = await realpath(inputPath);
  const entries = [['candidate.wif', final.candidate], ['project.json', projectJson],
    ['handoff.zip', archive], ['summary.json', JSON.stringify(summary, null, 2) + '\n']];
  for (const [name] of entries) {
    const path = resolve(outputDirectory, name);
    check(path.toLowerCase() !== resolve(input).toLowerCase(), 'Refusing to overwrite the input WIF.');
    try {
      await access(path);
      throw new Error('Output already exists; refusing to overwrite: ' + name);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  for (const [name, data] of entries) await writeFile(join(outputDirectory, name), data, {flag: 'wx'});
}

async function main() {
  const arguments_ = process.argv.slice(2);
  if (arguments_[0] === '--help' || arguments_[0] === '-h') {
    console.log(usage);
    return;
  }
  const allowPlainFlags = arguments_.filter(argument => argument === '--allow-plain-weave');
  if (allowPlainFlags.length > 1) throw new RangeError(usage + ' (Use --allow-plain-weave at most once.)');
  const allowPlainWeave = allowPlainFlags.length === 1;
  const operands = arguments_.filter(argument => argument !== '--allow-plain-weave');
  if (operands.includes('--help') || operands.includes('-h')) {
    throw new RangeError(usage + ' (Help options must be the first argument.)');
  }
  const [inputPath, limitText = '3', outputDirectory, ...extra] = operands;
  const limit = Number(limitText);
  if (!inputPath || extra.length || !Number.isSafeInteger(limit) || limit < 1 || limit > 8) {
    throw new RangeError(usage + ' (F must be an integer from 1 to 8.)');
  }
  const inputBytes = await readFile(inputPath);
  check(inputBytes.byteLength <= 512 * 1024, 'WIF exceeds the workbench 512 KiB input limit.');
  const source = new TextDecoder('utf-8', {fatal: true}).decode(inputBytes);
  const original = parseWholeWif(source);
  check(['liftplan', 'tieup'].includes(original.mode), 'Use a single LIFTPLAN or TIEUP/TREADLING source; dual representation is not rewritten.');
  let core;
  try {
    core = await import('../../public/floatkeeper/iterative-repair.mjs');
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    throw new Error('Iterative core is not ready: public/floatkeeper/iterative-repair.mjs or one of its imports is missing.');
  }
  const {improveWholeDraft, ITERATIVE_REPAIR_MAX_CANDIDATE_EVALUATIONS: budget} = core;
  check(typeof improveWholeDraft === 'function' && Number.isSafeInteger(budget) && budget > 0,
    'Core must export the iterative solver and its positive shared candidate budget.');
  const initial = measure(original, original, scan(original, limit));
  const singleRound = await runCandidate(improveWholeDraft, source, original, initial, limit,
    {maxRounds: 1, maxCandidateEvaluations: budget, allowPlainWeave}, 1, budget);
  const multiRound = await runCandidate(improveWholeDraft, source, original, initial, limit,
    {maxRounds: 64, maxCandidateEvaluations: budget, allowPlainWeave}, 64, budget);
  check(multiRound.summary.penalty <= singleRound.summary.penalty,
    'Default 64-round penalty is worse than the same-budget one-round replay.');
  const artifacts = await verifyArtifacts(source, multiRound.candidate, original,
    multiRound.model, limit, multiRound.analysis);
  check((await readFile(inputPath)).equals(inputBytes), 'Input WIF changed during the replay.');
  const summary = {format: 'everone-floatkeeper-iterative-replay', version: 1,
    input: {sha256: hash(inputBytes), bytes: inputBytes.byteLength, columns: original.columns, rows: original.rows,
      crossings: original.columns * original.rows, shafts: original.shafts, treadles: original.treadles,
      mode: original.mode, risingShed: original.risingShed, floatLimit: limit},
    objective: 'sum of max(0, run length - F) over both weave states and both nonperiodic directions',
    plainWeavePolicy: allowPlainWeave ? 'explicitly allowed; not a motif-preservation claim'
      : 'stop before a formerly non-plain drawdown becomes fully plain weave',
    domain: original.mode === 'liftplan' ? 'bounded iterative single-shaft toggles; a pick may change again in a later round'
      : 'bounded iterative single source treadles and combinations present in each round input; a pick may change again later',
    original: initial, singleRound: singleRound.summary, multiRound: multiRound.summary,
    comparison: {penaltyReductionBeyondOneRound: singleRound.summary.penalty - multiRound.summary.penalty,
      multiRoundNoWorseThanSingleRound: true, bothRunsStartFromOriginal: true, inputFileUnchanged: true},
    handoff: artifacts.summary,
    outputFiles: outputDirectory ? ['candidate.wif', 'project.json', 'handoff.zip', 'summary.json'] : [],
    limits: ['Local finite greedy improvement, not a global-optimality certificate.',
      'Net changes and changed-cell sum are independently calculated from the untouched input and final replay.',
      'Full-project maxChanges=8 describes its existing single-pass setting, not the iterative-round certificate.',
      'WIF and ZIP replay were checked locally; no physical loom, commercial CAD round-trip, or yarn mechanics were tested.']};
  check((await readFile(inputPath)).equals(inputBytes), 'Input WIF changed before output.');
  if (outputDirectory) await saveOutputs(outputDirectory, inputPath, multiRound, artifacts.projectJson, artifacts.archive, summary);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
