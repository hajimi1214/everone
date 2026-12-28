import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {parseWholeWif, replaceTreadling} from '../../public/floatkeeper/whole-wif.mjs';
import {suggestTreadlingRepair} from '../../public/floatkeeper/whole-repair.mjs';
import {solveTreadlingSequence} from '../../public/floatkeeper/sequence-repair.mjs';
import {improveWholeDraft, replayRepairRound} from '../../public/floatkeeper/iterative-repair.mjs';
import {scanWholeDraft} from '../../public/floatkeeper/whole-analysis.mjs';
import {createFullProject, readFullProject} from '../../public/floatkeeper/full-project.mjs';
import {createFullReview} from '../../public/floatkeeper/full-review.mjs';

const [inputPath, derivedOutputPath, ...extra] = process.argv.slice(2);
if (!inputPath || extra.length) {
  throw new RangeError('Usage: node research/floatkeeper/compare-dual-wif.mjs <tieup.wif> [new-derived-input.wif]');
}
const source = await readFile(inputPath, 'utf8');
if (Buffer.byteLength(source, 'utf8') > 512 * 1024) throw new RangeError('Input exceeds the workbench 512 KiB limit.');
const original = parseWholeWif(source);
if (original.mode !== 'tieup') throw new TypeError('Use a single TIEUP + TREADLING source.');
const newline = source.includes('\r\n') ? '\r\n' : '\n';
const derived = source.replace(/(\[CONTENTS\][^\r\n]*[\r\n]+)/iu, '$1LIFTPLAN=yes' + newline)
  + (/[\r\n]$/u.test(source) ? '' : newline) + '[LIFTPLAN]' + newline
  + original.effectiveLiftplan.map((selection, row) => (row + 1) + '=' + (selection.join(',') || '0')).join(newline) + newline;
if (Buffer.byteLength(derived, 'utf8') > 512 * 1024) throw new RangeError('Derived input exceeds the workbench 512 KiB limit.');
const dual = parseWholeWif(derived);
assert.equal(dual.mode, 'both');
assert.deepEqual(dual.cells, original.cells);
const limit = 3;
const options = {startPick: 0, endPick: original.rows - 1, lockedPicks: [], protectedRegions: []};

function measure(model) {
  const analysis = scanWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells}, limit);
  return {overlengthSpans: analysis.violationCount,
    penalty: analysis.violations.reduce((sum, span) => sum + span.length - limit, 0),
    longestWarp: analysis.longestWarp, longestWeft: analysis.longestWeft};
}

const results = [];
for (const method of ['repair', 'sequence', 'improve']) {
  const run = text => method === 'repair'
    ? suggestTreadlingRepair(parseWholeWif(text), limit, {...options, maxChanges: 8})
    : method === 'sequence' ? solveTreadlingSequence(text, limit, options)
      : improveWholeDraft(text, limit, {...options, maxRounds: 4});
  const singleResult = run(source);
  const dualResult = run(derived);
  assert.deepEqual(dualResult.cells, singleResult.cells);
  assert.deepEqual(dualResult.treadling, singleResult.treadling);
  const output = replaceTreadling(derived, dualResult.treadling);
  const candidate = parseWholeWif(output);
  assert.equal(candidate.mode, 'both');
  assert.deepEqual(candidate.cells, dualResult.cells);
  assert.deepEqual(candidate.threading, original.threading);
  assert.deepEqual(candidate.tieup, original.tieup);
  const project = createFullProject({source: output, originalSource: derived, limit,
    startPick: 0, endPick: original.rows - 1, maxChanges: 8, lockedPicks: [], protectedRegions: []});
  assert.equal(readFullProject(JSON.stringify(project)).source, output);
  const review = createFullReview(project);
  assert.equal(review.dualRepresentation, true);
  if (method === 'improve') {
    const round = Math.min(2, dualResult.iterative.rounds);
    const replay = replayRepairRound(derived, limit, dualResult.iterative, round, options);
    assert.deepEqual(parseWholeWif(replaceTreadling(derived, replay.treadling)).cells, replay.cells);
  }
  results.push({method, sameAsSingle: true, changedPicks: review.comparison.changedRowCount,
    changedCrossings: review.comparison.changedCellCount, ...measure(candidate)});
}
if (derivedOutputPath) await writeFile(derivedOutputPath, derived, {encoding: 'utf8', flag: 'wx'});
console.log(JSON.stringify({input: 'Local single-representation WIF; an exactly derived LIFTPLAN is appended in memory.',
  limitation: 'This is not a native CAD dual export, user trial or machine round trip.',
  columns: original.columns, rows: original.rows, limit, before: measure(original), results,
  derivedInputWritten: Boolean(derivedOutputPath)}, null, 2));
