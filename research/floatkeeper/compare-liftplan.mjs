import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {parseWholeWif, replaceLiftplan} from '../../public/floatkeeper/whole-wif.mjs';
import {scanWholeDraft} from '../../public/floatkeeper/whole-analysis.mjs';
import {suggestLiftplanRepair} from '../../public/floatkeeper/whole-liftplan-repair.mjs';
import {solveLiftplanSequence} from '../../public/floatkeeper/liftplan-sequence.mjs';
import {createPickSheet} from '../../public/floatkeeper/pick-sheet.mjs';
import {createHandoffPackage, readHandoffPackage} from '../../public/floatkeeper/handoff-package.mjs';

const [inputPath, limitText = '3', ...extra] = process.argv.slice(2);
const limit = Number(limitText);
if (!inputPath || extra.length || !Number.isSafeInteger(limit) || limit < 1 || limit > 8) {
  throw new RangeError('Usage: node research/floatkeeper/compare-liftplan.mjs <local.wif> [F=1..8]');
}
const source = await readFile(inputPath, 'utf8');
if (Buffer.byteLength(source, 'utf8') > 512 * 1024) throw new RangeError('WIF exceeds the workbench 512 KiB input limit.');
const original = parseWholeWif(source);
if (original.mode !== 'liftplan') throw new TypeError('Use a single native LIFTPLAN source.');
const hash = text => createHash('sha256').update(text).digest('hex');
const scan = model => scanWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells}, limit);

function measure(model) {
  const analysis = scan(model);
  return {penalty: analysis.violations.reduce((total, span) => total + span.length - limit, 0),
    overlengthSpans: analysis.violationCount, longestWarp: analysis.longestWarp, longestWeft: analysis.longestWeft,
    changedCrossings: model.cells.reduce((total, value, index) => total + Number(value !== original.cells[index]), 0),
    changedPicks: model.liftplan.reduce((total, selection, row) => total
      + Number(selection.length !== original.liftplan[row].length
        || selection.some(shaft => !original.liftplan[row].includes(shaft))), 0)};
}

let greedySource = source;
const lockedPicks = [];
let rounds = 0;
const greedyStart = performance.now();
while (true) {
  const model = parseWholeWif(greedySource);
  const result = suggestLiftplanRepair(model, limit, {maxChanges: 8, lockedPicks});
  if (!result.changes.length) break;
  rounds += 1;
  for (const change of result.changes) {
    if (lockedPicks.includes(change.row)) throw new Error('Greedy comparison changed one pick more than once.');
    lockedPicks.push(change.row);
  }
  greedySource = replaceLiftplan(greedySource, result.liftplan);
}
const greedy = {complete: true, method: 'repeat production greedy, permanently locking each changed pick',
  ...measure(parseWholeWif(greedySource)), rounds, elapsedMilliseconds: Math.round(performance.now() - greedyStart),
  candidateSha256: hash(greedySource)};

let exact;
let handoff;
const exactStart = performance.now();
try {
  const result = solveLiftplanSequence(source, limit);
  const candidate = replaceLiftplan(source, result.liftplan);
  const replayed = parseWholeWif(candidate);
  if (replayed.cells.some((value, index) => value !== result.cells[index])) throw new Error('Candidate WIF replay disagrees.');
  const metrics = measure(replayed);
  if (metrics.penalty !== result.sequence.minimumPenalty || metrics.changedCrossings !== result.sequence.minimumChangedCells) {
    throw new Error('Exact result disagrees with a separate complete WIF scan.');
  }
  if (metrics.penalty > greedy.penalty
    || metrics.penalty === greedy.penalty && metrics.changedCrossings > greedy.changedCrossings) {
    throw new Error('Exact result loses to the same-domain greedy witness.');
  }
  const {rowDomainCounts, ...sequenceEvidence} = result.sequence;
  const rowDomainHistogram = Object.fromEntries([...new Set(rowDomainCounts)].sort((left, right) => left - right)
    .map(count => [count, rowDomainCounts.filter(value => value === count).length]));
  exact = {complete: true, ...metrics, elapsedMilliseconds: Math.round(performance.now() - exactStart),
    candidateSha256: hash(candidate), evidence: {...sequenceEvidence, rowDomainHistogram}};
  const sheet = createPickSheet(candidate, limit);
  if (sheet.rows !== replayed.rows || sheet.columns !== replayed.columns || sheet.shafts !== replayed.shafts
    || sheet.risingShed !== replayed.risingShed) throw new Error('Real-WIF pick sheet disagrees with the adopted sequence.');
  const packageBytes = await createHandoffPackage({currentWif: candidate, sheetHtml: sheet.html,
    risingShed: replayed.risingShed, floatLimit: limit});
  const reopened = await readHandoffPackage(packageBytes);
  const reopenedModel = parseWholeWif(reopened.currentWif);
  if (reopened.currentWif !== candidate || reopened.sheetHtml !== sheet.html || reopened.floatLimit !== limit
    || reopened.risingShed !== replayed.risingShed
    || reopenedModel.cells.some((value, index) => value !== replayed.cells[index])) {
    throw new Error('Real-WIF handoff ZIP failed exact reopen and crossing replay.');
  }
  handoff = {verified: true, zipBytes: packageBytes.byteLength, pickSheetBytes: Buffer.byteLength(sheet.html, 'utf8'),
    pickRows: sheet.rows, threadingEnds: sheet.columns, sha256AndArchiveChecks: true,
    checkedCrossings: reopenedModel.cells.length, wifDrawdownReopenedExactly: true, loomCadTrial: false};
} catch (error) {
  if (!(error instanceof RangeError)) throw error;
  exact = {complete: false, error: error.message, elapsedMilliseconds: Math.round(performance.now() - exactStart)};
}
console.log(JSON.stringify({format: 'everday-liftplan-same-domain-comparison', version: 1,
  input: {sha256: hash(source), columns: original.columns, rows: original.rows, shafts: original.shafts,
    risingShed: original.risingShed, floatLimit: limit},
  domain: 'each pick unchanged or at most one original-number shaft toggled from the same input WIF',
  objective: 'minimum nonperiodic warp plus weft excess penalty, then minimum changed crossings',
  before: measure(original), greedy, exact, ...(handoff ? {handoff} : {}),
  limits: ['This run has no pick or region protection; it does not compare other action domains.',
    'Timings are one local observation, not a performance guarantee.',
    'No yarn mechanics, physical loom, CAD round-trip or user outcomes were tested.']}, null, 2));
