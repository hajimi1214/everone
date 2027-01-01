import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {parseWholeWif, planManualPickEdit, replaceLiftplan, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';
import {exportOrderedShaftWif} from '../public/floatkeeper/shaft-reduction-export.mjs';
import {scanWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';

const source = [
  '[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
  'TIEUP=yes', 'TREADLING=yes', 'NOTES=yes', '[WEAVING]', 'Shafts=2', 'Treadles=2', 'Rising Shed=yes',
  '[WARP]', 'Threads=4', '[WEFT]', 'Threads=4', '[THREADING]', '1=1', '2=2', '3=1', '4=2',
  '[TIEUP]', '1=1', '2=2', '[TREADLING]', '1=1', '2=2', '3=1', '4=2', '[NOTES]', '1=unchanged note', ''
].join(String.fromCharCode(10));
let handler;
let response;
let messages;
const previous = globalThis.self;
globalThis.self = {addEventListener(_type, listener) { handler = listener; }, postMessage(value) { response = value; }};
await import('../public/floatkeeper/full-worker.mjs');

function send(data) {
  const saved = globalThis.self;
  messages = [];
  globalThis.self = {postMessage(value) { response = value; messages.push(value); }};
  try { handler({data: {id: 5, source, limit: 1, ...data}}); return response; }
  finally { globalThis.self = saved; }
}
globalThis.self = previous;

function withLiftplan(input) {
  const model = parseWholeWif(input);
  return input.replace('TREADLING=yes', 'TREADLING=yes\nLIFTPLAN=yes') + '[LIFTPLAN]\n'
    + model.effectiveLiftplan.map((pick, row) => (row + 1) + '=' + (pick.join(',') || '0')).join('\n') + '\n';
}

test('motif worker searches the complete current WIF without returning or adopting a repair', () => {
  const region = {startRow: 0, endRow: 1, startColumn: 0, endColumn: 1};
  const result = send({type: 'motifs', region});
  assert.equal(result.error, undefined);
  assert.equal(result.id, 5);
  assert.equal(result.motifs.totalMatches, 5);
  assert.equal(result.motifs.truncated, false);
  assert.deepEqual(result.motifs.matches[0], region);
  assert.deepEqual(result.motifs.matches.at(-1), {startRow: 2, endRow: 3, startColumn: 2, endColumn: 3});
  assert.equal(result.candidate, undefined);
  assert.match(send({type: 'motifs', region: {...region, endRow: 4}}).error, /保护|范围|梭/u);
});

test('repeat discovery checks the current WIF and rejects invalid input', () => {
  const axis = {period: 2, fullCopies: 2, remainder: 0};
  assert.deepEqual(send({type: 'repeat-discovery'}), {id: 5, repeats: {picks: axis, ends: axis}});
  assert.deepEqual(send({type: 'repeat-discovery', source: replaceTreadling(source, [[1], [2], [2], [1]])}).repeats,
    {picks: null, ends: axis});
  assert.equal(typeof send({type: 'repeat-discovery', source: 'not WIF'}).error, 'string');
});

test('repeat-seam worker compares the selected current and candidate WIF independently', () => {
  const candidateSource = replaceTreadling(source, [[1], [2], [2], [1]]);
  const result = send({type: 'repeat-seam', source, candidateSource,
    options: {firstRow: 0, lastRow: 3, warpFace: 1, warpBack: 1}});
  assert.equal(result.error, undefined);
  assert.deepEqual(result.before.counts, {warpFace: 0, warpBack: 0});
  assert.deepEqual(result.after.counts, {warpFace: 2, warpBack: 2});
  assert.equal(result.after.hiddenCount, 4);
  assert.equal(result.before.firstRow, 0);
  assert.equal(result.before.lastRow, 3);
  assert.equal(result.candidate, undefined);
});

test('motif worker resolves complete WIF RGB sequences and never treats unknown colors as equal', () => {
  const colored = source.replace('NOTES=yes', 'NOTES=yes\nCOLOR PALETTE=yes\nCOLOR TABLE=yes\nWARP COLORS=yes\nWEFT COLORS=yes')
    .replace('[WARP]\nThreads=4', '[WARP]\nThreads=4\nColor=1')
    .replace('[WEFT]\nThreads=4', '[WEFT]\nThreads=4\nColor=1')
    + '[COLOR PALETTE]\nEntries=3\nRange=0,255\n[COLOR TABLE]\n1=200,30,40\n2=20,40,200\n3=20,200,40\n'
    + '[WARP COLORS]\n2=2\n4=3\n[WEFT COLORS]\n2=2\n4=3\n';
  const region = {startRow: 0, endRow: 1, startColumn: 0, endColumn: 1};
  const binary = send({type: 'motifs', source: colored, region});
  const colorMatched = send({type: 'motifs', source: colored, region, includeColors: true});
  assert.equal(binary.motifs.totalMatches, 5);
  assert.equal(binary.motifs.includeColors, false);
  assert.equal(colorMatched.error, undefined);
  assert.equal(colorMatched.motifs.includeColors, true);
  assert.deepEqual(colorMatched.motifs.matches, [region]);
  assert.match(send({type: 'motifs', region, includeColors: true}).error, /RGB|颜色|色序/u);
  assert.equal(send({type: 'motifs', region}).motifs.totalMatches, 5);
  assert.equal(typeof send({type: 'motifs', region, includeColors: 'true'}).error, 'string');
  assert.equal(typeof send({type: 'motifs', region, includeColors: null}).error, 'string');
});

test('multi-round worker reports progress before a fully replayed, non-adopted candidate', () => {
  const original = source.replace('2=2\n3=1\n4=2\n[NOTES]', '2=1\n3=1\n4=1\n[NOTES]');
  const result = send({type: 'improve', source: original, limit: 1, maxRounds: 4, allowPlainWeave: true});
  assert.equal(result.error, undefined);
  assert.ok(messages.some(message => message.progress));
  assert.ok(messages.slice(0, -1).every(message => message.id === 5 && message.progress));
  assert.equal(result.candidate.sequence, undefined);
  assert.ok(result.candidate.iterative);
  assert.deepEqual(result.model.cells, parseWholeWif(original).cells);
  assert.deepEqual(result.candidate.model.cells, parseWholeWif(result.candidate.source).cells);
  assert.ok(result.candidate.afterPenalty < result.candidate.beforePenalty);
  assert.equal(result.candidate.iterative.trajectory.at(-1), result.candidate.afterPenalty);
});

test('explicitly filling a referenced empty tie-up returns a full candidate and protects affected picks', () => {
  const incomplete = source.replace('2=2\n[TREADLING]', '2=\n[TREADLING]');
  const dual = withLiftplan(incomplete);
  const result = send({type: 'tieup-edit', source: dual, treadle: 2, shafts: [1]});
  assert.equal(result.error, undefined);
  assert.equal(result.candidate.status, 'tieup-manual');
  assert.deepEqual(result.candidate.tieupChanges, [{treadle: 2, before: [], after: [1]}]);
  assert.deepEqual(result.candidate.changes.map(change => change.row), [1, 3]);
  assert.deepEqual(result.candidate.model.tieup[1], [1]);
  assert.deepEqual(result.candidate.model.treadling, parseWholeWif(dual).treadling);
  assert.deepEqual(result.candidate.model.liftplan, result.candidate.model.effectiveLiftplan);
  assert.deepEqual(result.model.tieup[1], []);
  assert.equal(result.candidate.comparison.changedRowCount, result.candidate.changes.length);
  assert.match(send({type: 'tieup-edit', source: dual, treadle: 2, shafts: [1], lockedPicks: [1]}).error, /已保护/u);
  assert.match(send({type: 'tieup-edit', source: dual, treadle: 2, shafts: [1],
    protectedRegions: [{startRow: 1, endRow: 1, startColumn: 0, endColumn: 0}]}).error, /保护组织块/u);
});

test('WIF handoff separately reanalyzes both exact grids under the same requested float limit', () => {
  const modified = source.replace('1=1\n2=2', '1=1\n2=1');
  const result = send({type: 'handoff', source, returnedSource: modified, limit: 1});
  assert.equal(result.error, undefined);
  const metrics = input => {
    const {columns, rows, cells} = parseWholeWif(input);
    return scanWholeDraft({columns, rows, cells}, 1);
  };
  const expectedBefore = metrics(source);
  const expectedReturned = metrics(modified);
  assert.equal(result.handoff.floatComparison.limit, 1);
  for (const [key, value] of Object.entries({
    valid: expectedBefore.valid,
    violationCount: expectedBefore.violationCount,
    longestWarp: expectedBefore.longestWarp,
    longestWeft: expectedBefore.longestWeft,
    warpViolationCount: expectedBefore.violations.filter(span => span.axis === 'warp').length,
    weftViolationCount: expectedBefore.violations.filter(span => span.axis === 'weft').length,
    excessLengthSum: expectedBefore.violations.reduce((sum, span) => sum + span.length - 1, 0)
  })) assert.equal(result.handoff.floatComparison.before[key], value);
  assert.equal(result.handoff.floatComparison.returned.violationCount, expectedReturned.violationCount);
  assert.equal(result.handoff.floatComparison.returned.excessLengthSum,
    expectedReturned.violations.reduce((sum, span) => sum + span.length - 1, 0));
  assert.match(result.handoff.html, /同一浮长上限下的全稿对照（F = 1）/u);
  assert.match(result.handoff.html, /经纬向可能重复计入同一交点/u);
});

test('selective WIF handoff adopts only requested rows and retains the current WIF elsewhere', () => {
  const returnedSource = source.replace('[TREADLING]\n1=1\n2=2', '[TREADLING]\n1=1\n2=1');
  const result = send({type: 'merge-handoff-picks', source, returnedSource, rows: [1], lockedPicks: [], protectedRegions: []});
  assert.equal(result.error, undefined);
  assert.deepEqual(result.handoffPatch.rows, [1]);
  const merged = parseWholeWif(result.handoffPatch.source);
  const current = parseWholeWif(source);
  const returned = parseWholeWif(returnedSource);
  assert.deepEqual(merged.cells.slice(0, current.columns), current.cells.slice(0, current.columns));
  assert.deepEqual(merged.cells.slice(current.columns, current.columns * 2), returned.cells.slice(current.columns, current.columns * 2));
  assert.deepEqual(merged.cells.slice(current.columns * 2), current.cells.slice(current.columns * 2));
  assert.match(result.handoffPatch.source, /1=unchanged note/u);
});

test('selective WIF handoff rejects changed structure, unchanged rows, and protected rows', () => {
  const returnedSource = source.replace('[TREADLING]\n1=1\n2=2', '[TREADLING]\n1=1\n2=1');
  assert.match(send({type: 'merge-handoff-picks', source, returnedSource,
    rows: [1], lockedPicks: [1], protectedRegions: []}).error, /保护的梭/u);
  assert.match(send({type: 'merge-handoff-picks', source, returnedSource,
    rows: [0], lockedPicks: [], protectedRegions: []}).error, /没有回导交点变化/u);
  const changedTieup = returnedSource.replace('[TIEUP]\n1=1\n2=2', '[TIEUP]\n1=1\n2=1');
  assert.match(send({type: 'merge-handoff-picks', source, returnedSource: changedTieup,
    rows: [1], lockedPicks: [], protectedRegions: []}).error, /系综/u);
  assert.match(send({type: 'merge-handoff-picks', source, returnedSource,
    rows: [1], lockedPicks: [], protectedRegions: [{startRow: 1, endRow: 1, startColumn: 0, endColumn: 3}]}).error,
  /保护/u);
  assert.match(send({type: 'merge-handoff-picks', source, returnedSource,
    rows: new Array(1), lockedPicks: [], protectedRegions: []}).error, /梭号无效/u);
  assert.match(send({type: 'merge-handoff-picks', source, returnedSource,
    rows: [1], lockedPicks: new Array(1), protectedRegions: []}).error, /保护梭列表无效/u);
});

test('selective WIF handoff synchronizes a consistent dual representation through the existing treadle writer', () => {
  const current = withLiftplan(source);
  const returnedSource = withLiftplan(source.replace('[TREADLING]\n1=1\n2=2', '[TREADLING]\n1=1\n2=1'));
  const result = send({type: 'merge-handoff-picks', source: current, returnedSource, rows: [1],
    lockedPicks: [], protectedRegions: []});
  assert.equal(result.error, undefined);
  const merged = parseWholeWif(result.handoffPatch.source);
  const returned = parseWholeWif(returnedSource);
  assert.deepEqual(merged.cells.slice(merged.columns, merged.columns * 2),
    returned.cells.slice(returned.columns, returned.columns * 2));
  assert.deepEqual(merged.liftplan[1], returned.liftplan[1]);
});

test('selecting weaveDraft candidate picks rebuilds each preview from the same two full WIFs', () => {
  const original = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const before = parseWholeWif(original);
  const candidateSource = replaceLiftplan(original, before.liftplan.map((pick, row) => row < 3 ? [] : pick));
  const full = parseWholeWif(candidateSource);
  const request = {type: 'select-candidate-picks', source: original, candidateSource, limit: 2,
    lockedPicks: [1], protectedRegions: [{startRow: 1, endRow: 1, startColumn: 0, endColumn: 29}]};
  const result = send({...request, rows: [2, 0]});
  assert.equal(result.error, undefined);
  assert.equal(result.id, 5);
  assert.equal(messages.length, 1);
  const {candidate} = result;
  assert.deepEqual(Object.keys(candidate).sort(),
    ['afterPenalty', 'analysis', 'beforePenalty', 'changes', 'comparison', 'model', 'source', 'status']);
  assert.equal(candidate.status, 'selected-candidate');
  assert.deepEqual(candidate.model, parseWholeWif(candidate.source));
  assert.deepEqual(candidate.model.liftplan, before.liftplan.map((pick, row) => row === 0 || row === 2 ? [] : pick));
  assert.deepEqual(candidate.model.cells, before.cells.map((cell, index) =>
    index < 30 || (index >= 60 && index < 90) ? full.cells[index] : cell));
  assert.deepEqual(candidate.changes, [{row: 0, before: [1, 2], after: [], changedCells: 15},
    {row: 2, before: [3, 4], after: [], changedCells: 15}]);
  assert.equal(candidate.comparison.changedCellCount, 30);
  assert.deepEqual(candidate.comparison.changedRowIndices, [0, 2]);
  const scan = ({columns, rows, cells}) => scanWholeDraft({columns, rows, cells}, 2);
  assert.deepEqual(candidate.comparison.before, scan(before));
  assert.deepEqual(candidate.analysis, scan(candidate.model));
  assert.deepEqual(candidate.comparison.after, candidate.analysis);

  const revised = send({...request, rows: [1], lockedPicks: [0, 2], protectedRegions: []});
  assert.equal(revised.error, undefined);
  assert.deepEqual(revised.candidate.model.liftplan, before.liftplan.map((pick, row) => row === 1 ? [] : pick));
  assert.deepEqual(revised.candidate.comparison.changedRowIndices, [1]);
});

test('selective candidate preview synchronizes dual actions and returns a worse float result', () => {
  const original = withLiftplan(source);
  const candidateSource = withLiftplan(source.replace('[TREADLING]\n1=1\n2=2', '[TREADLING]\n1=2\n2=1')
    .replace('unchanged note', 'candidate note'));
  const result = send({type: 'select-candidate-picks', source: original, candidateSource,
    rows: [1], lockedPicks: [], protectedRegions: []});
  assert.equal(result.error, undefined);
  const {candidate} = result;
  assert.equal(candidate.model.mode, 'both');
  assert.deepEqual(candidate.model.treadling, [[1], [1], [1], [2]]);
  assert.deepEqual(candidate.model.liftplan, candidate.model.treadling);
  assert.match(candidate.source, /1=unchanged note/u);
  assert.deepEqual(candidate.changes, [{row: 1, before: [2], after: [1], changedCells: 4}]);
  assert.equal(candidate.beforePenalty, 0);
  assert.equal(candidate.afterPenalty, 8);
  assert.equal(candidate.comparison.floatChanges.counts.introduced, 4);
});

test('selective candidate preview rejects incompatible WIFs and changes to locks or protected crossings', () => {
  const candidateSource = source.replace('[TREADLING]\n1=1\n2=2', '[TREADLING]\n1=1\n2=1');
  const request = {type: 'select-candidate-picks', candidateSource, rows: [1], lockedPicks: [], protectedRegions: []};
  for (const [override, expected] of [
    [{lockedPicks: [1]}, /已保护的梭/u],
    [{lockedPicks: [4]}, /保护梭列表无效/u],
    [{protectedRegions: [{startRow: 1, endRow: 1, startColumn: 2, endColumn: 2}]}, /保护组织块/u],
    [{candidateSource: candidateSource.replace('[TIEUP]\n1=1', '[TIEUP]\n1=2')}, /系综/u],
    [{candidateSource: withLiftplan(candidateSource)}, /动作表示/u],
    [{candidateSource: candidateSource.replace('[THREADING]\n1=1', '[THREADING]\n1=2')}, /穿综/u],
    [{candidateSource: candidateSource.replace('[WEFT]\nThreads=4', '[WEFT]\nThreads=5')}, /尺寸/u],
    [{rows: [0]}, /没有回导交点变化/u],
    [{rows: [1, 1]}, /梭号无效/u],
    [{rows: []}, /梭号无效/u],
    [{limit: 0}, /浮长/u],
  ]) {
    const response = send({...request, ...override});
    assert.match(response.error, expected);
    assert.equal(response.candidate, undefined);
  }
});

test('incoming shaft-order normalization requires a complete declaration and preserves all returned crossings', () => {
  const currentSource = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  const shaftOrder = [2, 1, 3, 4];
  const returnedSource = exportOrderedShaftWif(currentSource, shaftOrder).source;
  const result = send({type: 'normalize-handoff-shafts', source: currentSource, returnedSource, shaftOrder, limit: 4});
  assert.equal(result.error, undefined);
  const current = parseWholeWif(currentSource);
  const returned = parseWholeWif(returnedSource);
  const normalized = parseWholeWif(result.handoffShaftNormalization.source);
  assert.notDeepEqual(returned.threading, current.threading);
  assert.deepEqual(normalized.threading, current.threading);
  assert.deepEqual(normalized.tieup, current.tieup);
  assert.deepEqual(normalized.treadling, returned.treadling);
  assert.deepEqual(normalized.cells, returned.cells);
  assert.deepEqual(normalized.cells, current.cells);
  assert.deepEqual(result.handoffShaftNormalization.sourceShaftOrder, shaftOrder);
  assert.equal(result.handoff.floatComparison.limit, 4);
  assert.match(result.handoff.html, /回导归一副本（不是原始回导文件）/u);
  assert.match(result.handoffShaftNormalization.source, /handoff normalization: user-declared returned WIF shaft numbers/u);
  assert.match(send({type: 'normalize-handoff-shafts', source: currentSource, returnedSource, shaftOrder: [2]}).error, /稠密|置换/u);
  assert.match(send({type: 'normalize-handoff-shafts', source: currentSource, returnedSource,
    shaftOrder: [2, 2, 3, 4]}).error, /置换/u);
  assert.match(send({type: 'normalize-handoff-shafts', source: currentSource,
    returnedSource: currentSource.replace('Shafts=4', 'Shafts=5'), shaftOrder}).error, /数量/u);
});

test('pick-sheet worker exports the full original-number shaft sequence without embedding WIF notes', () => {
  const result = send({type: 'pick-sheet', startPick: 1, endPick: 1});
  assert.equal(result.error, undefined);
  assert.equal(result.sheet.rows, 4);
  assert.deepEqual(result.sheet.picks, [[1], [2], [1], [2]]);
  assert.equal((result.sheet.html.match(/data-pick="[0-9]+"/gu) ?? []).length, 4);
  assert.equal(result.sheet.html.includes('unchanged note'), false);
  assert.match(send({type: 'pick-sheet', limit: 0}).error, /浮长|上限|1–64/u);
  const mapped = send({type: 'pick-sheet', shaftOrder: [2, 1]});
  assert.equal(mapped.error, undefined);
  assert.deepEqual(mapped.sheet.picks, [[1], [2], [1], [2]]);
  assert.match(mapped.sheet.html, /data-pick="1"[^>]*data-positions="2"/u);
  assert.equal(typeof send({type: 'pick-sheet', shaftOrder: [2, 2]}).error, 'string');
});

test('manual pick previews may worsen floats but round-trip exact treadling without applying the source', () => {
  const result = send({type: 'edit', row: 1, picks: [1]});
  assert.equal(result.error, undefined);
  assert.equal(result.candidate.status, 'manual');
  assert.equal(Object.hasOwn(result.candidate, 'repeat'), false);
  assert.ok(result.candidate.afterPenalty > result.candidate.beforePenalty);
  assert.equal(result.candidate.comparison.changedCellCount, 4);
  assert.ok(result.candidate.comparison.floatChanges.counts.introduced > 0);
  assert.equal(result.candidate.comparison.floatChanges.beforeCount, 0);
  assert.equal(result.candidate.comparison.floatChanges.afterCount, result.candidate.analysis.violationCount);
  assert.deepEqual(result.model.treadling[1], [2]);
  assert.deepEqual(parseWholeWif(result.candidate.source).treadling[1], [1]);
  assert.ok(result.candidate.source.endsWith('[NOTES]' + String.fromCharCode(10) + '1=unchanged note' + String.fromCharCode(10)));
});

test('repeat edits change only the selected phase of complete copies and scan across their boundaries', () => {
  const input = source.replace('[WEFT]\nThreads=4', '[WEFT]\nThreads=9')
    .replace('4=2\n[NOTES]', '4=2\n5=1\n6=2\n7=1\n8=0\n9=2\n[NOTES]');
  const request = {type: 'edit', source: input, startPick: 1, endPick: 7, repeatPeriod: 2, row: 3,
    picks: [1], lockedPicks: [2, 7]};
  const {candidate, error, model} = send(request);
  assert.equal(error, undefined);
  assert.deepEqual(candidate.repeat, {period: 2, copyCount: 3, sourcePick: 3});
  assert.deepEqual(candidate.changes, [1, 3, 5].map(row => ({row, before: [2], after: [1], changedCells: 4})));
  assert.deepEqual(candidate.comparison.changedRowIndices, [1, 3, 5]);
  assert.deepEqual(model.treadling, [[1], [2], [1], [2], [1], [2], [1], [], [2]]);
  assert.deepEqual(parseWholeWif(candidate.source).treadling, [[1], [1], [1], [1], [1], [1], [1], [], [2]]);
  assert.ok(candidate.analysis.violations.some(span =>
    span.axis === 'warp' && span.line === 0 && span.start === 0 && span.length === 7));
  assert.match(send({...request, row: 7, lockedPicks: []}).error, /所选梭不在.*完整重复副本/u);
});

test('repeat edits reparse consistent treadling and liftplan in a sinking-shed draft', () => {
  const input = withLiftplan(source.replace('Rising Shed=yes', 'Rising Shed=no')
    .replace('[TIEUP]\n1=1\n2=2', '[TIEUP]\n1=2\n2=1'));
  const {candidate, error} = send({type: 'edit', source: input, row: 1, picks: [1, 2], repeatPeriod: 2});
  assert.equal(error, undefined);
  const reparsed = parseWholeWif(candidate.source);
  assert.equal(reparsed.mode, 'both');
  assert.equal(reparsed.risingShed, false);
  assert.deepEqual(reparsed.tieup, [[2], [1]]);
  assert.deepEqual(reparsed.treadling, [[1], [1, 2], [1], [1, 2]]);
  assert.deepEqual(reparsed.liftplan, [[2], [1, 2], [2], [1, 2]]);
  assert.deepEqual(candidate.changes, [1, 3].map(row => ({row, before: [2], after: [1, 2], changedCells: 2})));
});

test('repeat edits reject any nonmatching native phase even if the liftplan agrees', () => {
  const input = withLiftplan(source.replace('Treadles=2', 'Treadles=3')
    .replace('2=2\n[TREADLING]', '2=2\n3=2\n[TREADLING]')
    .replace('4=2\n[NOTES]', '4=3\n[NOTES]'));
  const {error, candidate} = send({type: 'edit', source: input, row: 0, picks: [2], repeatPeriod: 2});
  assert.match(error, /第 2 梭与第 4 梭的原生动作不一致/u);
  assert.equal(candidate, undefined);
});

test('a later locked or protected copy rejects the entire repeat edit', () => {
  const request = {type: 'edit', row: 1, picks: [1], repeatPeriod: 2};
  const locked = send({...request, lockedPicks: [3]});
  assert.match(locked.error, /第 4 梭已保护/u);
  assert.equal(locked.candidate, undefined);
  const protectedResult = send({...request,
    protectedRegions: [{startRow: 3, endRow: 3, startColumn: 1, endColumn: 1}]});
  assert.match(protectedResult.error, /保护组织块内第 4 梭、第 2 根经线/u);
  assert.equal(protectedResult.candidate, undefined);
});

test('repeat planning checks period and interval bounds', () => {
  const model = parseWholeWif(source);
  for (const repeatPeriod of [0, -1, 1.5, '2', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => planManualPickEdit(model, {row: 0, repeatPeriod}), /正安全整数/u);
  }
  assert.throws(() => planManualPickEdit(model, {row: 0, endPick: 2, repeatPeriod: 2}), /至少两个完整重复副本/u);
  assert.throws(() => planManualPickEdit(model, {row: 0, endPick: 4, repeatPeriod: 2}), /有效的可改梭范围/u);
});

test('period one matches liftplan sets regardless of order and preserves no-op source bytes', () => {
  const input = protectedSource('liftplan', false).replace('[WEFT]\nThreads=1', '[WEFT]\nThreads=2')
    .replace('[LIFTPLAN]\n1=1,2', '[LIFTPLAN]\n1=1,2\n2=2,1');
  const request = {type: 'edit', source: input, row: 0, repeatPeriod: 1};
  const unchanged = send({...request, picks: [2, 1]});
  assert.equal(unchanged.candidate.source, input);
  assert.deepEqual(unchanged.candidate.changes, []);
  const edited = send({...request, picks: [1],
    protectedRegions: [{startRow: 1, endRow: 1, startColumn: 0, endColumn: 1}]});
  assert.equal(edited.error, undefined);
  assert.deepEqual(parseWholeWif(edited.candidate.source).liftplan, [[1], [1]]);
  assert.deepEqual(edited.candidate.changes.map(({row, changedCells}) => [row, changedCells]), [[0, 1], [1, 1]]);
});

test('both manual and automatic requests respect hard protected picks', () => {
  assert.match(send({type: 'edit', row: 1, picks: [1], lockedPicks: [1]}).error, /已保护/);
  const bad = send({type: 'edit', row: 1, picks: [1]}).candidate.source;
  const result = send({type: 'repair', source: bad, lockedPicks: [0, 1, 2, 3], maxChanges: 8});
  assert.equal(result.error, undefined);
  assert.equal(result.candidate.source, bad);
  assert.deepEqual(result.candidate.changes, []);
  assert.match(send({type: 'repair', lockedPicks: [1, 1]}).error, /保护梭/);
});

test('native liftplan sequence worker preserves representation, shed and protection while returning exact-domain evidence', () => {
  for (const rising of [true, false]) {
    const native = source.replace('TIEUP=yes\nTREADLING=yes', 'LIFTPLAN=yes')
      .replace('[TIEUP]\n1=1\n2=2\n[TREADLING]\n1=1\n2=2\n3=1\n4=2',
        '[LIFTPLAN]\n1=1,2\n2=1,2\n3=1,2\n4=1,2')
      .replace('Rising Shed=yes', 'Rising Shed=' + (rising ? 'yes' : 'no'));
    const result = send({type: 'sequence', source: native, maxChanges: 0});
    assert.equal(result.error, undefined);
    const candidate = result.candidate;
    assert.equal(candidate.model.mode, 'liftplan');
    assert.equal(candidate.model.risingShed, rising);
    assert.equal(candidate.sequence.mode, 'liftplan');
    assert.equal(candidate.sequence.domain, 'per-pick-single-shaft-toggle');
    assert.equal(candidate.sequence.minimumPenalty, 0);
    assert.equal(candidate.sequence.minimumChangedCells, 8);
    assert.deepEqual(parseWholeWif(candidate.source).cells, candidate.model.cells);
    assert.deepEqual(candidate.model.threading, result.model.threading);
    assert.equal(candidate.source.slice(0, candidate.source.indexOf('[LIFTPLAN]')),
      native.slice(0, native.indexOf('[LIFTPLAN]')));
    assert.ok(candidate.source.endsWith('[NOTES]\n1=unchanged note\n'));
    for (const change of candidate.changes) {
      const before = new Set(change.before);
      const after = new Set(change.after);
      assert.equal([...before].filter(shaft => !after.has(shaft)).length
        + [...after].filter(shaft => !before.has(shaft)).length, 1);
    }
    const locked = send({type: 'sequence', source: native, lockedPicks: [0, 1, 2, 3]});
    assert.equal(locked.error, undefined);
    assert.equal(locked.candidate.sequence.minimumChangedCells, 0);
    assert.equal(locked.candidate.source, native);
    const protectedResult = send({type: 'sequence', source: native,
      protectedRegions: [{startRow: 0, endRow: 3, startColumn: 0, endColumn: 0}]});
    assert.equal(protectedResult.error, undefined);
    for (let row = 0; row < 4; row += 1) assert.equal(protectedResult.candidate.model.cells[row * 4], rising ? 1 : 0);
  }
});

test('crossing budget reaches only the native-liftplan exact solver and is checked after complete WIF replay', () => {
  const native = source.replace('TIEUP=yes\nTREADLING=yes', 'LIFTPLAN=yes')
    .replace('[TIEUP]\n1=1\n2=2\n[TREADLING]\n1=1\n2=2\n3=1\n4=2',
      '[LIFTPLAN]\n1=1,2\n2=1,2\n3=1,2\n4=1,2');
  const constrained = send({type: 'sequence', source: native, maxChangedCells: 0});
  assert.equal(constrained.error, undefined);
  assert.equal(constrained.candidate.sequence.budgetConstrained, true);
  assert.equal(constrained.candidate.sequence.maxChangedCells, 0);
  assert.equal(constrained.candidate.sequence.minimumChangedCells, 0);
  assert.equal(constrained.candidate.source, native);
  assert.match(constrained.candidate.sequence.minimumPenalty.toString(), /^[0-9]+$/u);

  const finite = send({type: 'sequence', source: native, maxChangedCells: 4});
  assert.equal(finite.error, undefined);
  assert.ok(finite.candidate.comparison.changedCellCount <= 4);
  assert.equal(finite.candidate.comparison.changedCellCount, finite.candidate.sequence.minimumChangedCells);
  assert.equal(finite.candidate.sequence.maxChangedCells, 4);
  assert.deepEqual(parseWholeWif(finite.candidate.source).cells, finite.candidate.model.cells);
  assert.match(send({type: 'sequence', maxChangedCells: 1}).error, /只用于单一原生提综/u);
  assert.match(send({type: 'repair', maxChangedCells: 1}).error, /只用于单一原生提综/u);
});

test('whole-sequence worker returns a complete minimum and a replayable candidate independently of the local edit cap', () => {
  for (const mode of ['tieup', 'both']) {
  const treadled = source.replace('[TREADLING]\n1=1\n2=2\n3=1\n4=2', '[TREADLING]\n1=1\n2=1\n3=1\n4=1');
  const input = mode === 'both' ? withLiftplan(treadled) : treadled;
  const result = send({type: 'sequence', source: input, maxChanges: 0});
  assert.equal(result.error, undefined);
  assert.equal(result.candidate.model.mode, mode);
  assert.equal(result.candidate.sequence.complete, true);
  assert.equal(result.candidate.sequence.minimumPenalty, 0);
  assert.equal(result.candidate.afterPenalty, 0);
  assert.equal(result.candidate.sequence.minimumChangedCells, 8);
  assert.equal(result.candidate.comparison.changedCellCount, 8);
  assert.equal(result.candidate.analysis.valid, true);
  assert.deepEqual(parseWholeWif(result.candidate.source).cells, result.candidate.model.cells);
  assert.deepEqual(result.model.cells, parseWholeWif(input).cells);
  const locked = send({type: 'sequence', source: input, lockedPicks: [0, 1, 2, 3]});
  assert.equal(locked.candidate.sequence.minimumPenalty, locked.candidate.beforePenalty);
  assert.equal(locked.candidate.sequence.minimumChangedCells, 0);
  assert.equal(locked.candidate.source, input);
  if (mode === 'both') assert.match(send({type: 'sequence', source: input, maxChangedCells: 0}).error, /只用于单一原生提综/u);
  }
});

function protectedSource(mode, risingShed) {
  const lifting = mode === 'liftplan';
  const input = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
    ...(lifting ? ['LIFTPLAN=yes'] : ['TIEUP=yes', 'TREADLING=yes']),
    '[WEAVING]', 'Shafts=2', 'Treadles=' + (lifting ? 0 : 3), 'Rising Shed=' + risingShed,
    '[WARP]', 'Threads=4', '[WEFT]', 'Threads=1', '[THREADING]', '1=1,2', '2=1', '3=2', '4=2,1',
    ...(lifting ? ['[LIFTPLAN]', '1=1,2'] : ['[TIEUP]', '1=1,2', '2=1', '3=2', '[TREADLING]', '1=1']), ''].join('\n');
  return mode === 'both' ? withLiftplan(input) : input;
}

test('manual worker previews reject protected crossings after reconstruction but allow masked same-pick edits', () => {
  for (const mode of ['tieup', 'both', 'liftplan']) {
    for (const risingShed of [true, false]) {
      const input = protectedSource(mode, risingShed);
      const protectedRegions = [{startRow: 0, endRow: 0, startColumn: 0, endColumn: 1},
        {startRow: 0, endRow: 0, startColumn: 3, endColumn: 3}];
      const request = {type: 'edit', source: input, limit: 2, row: 0, protectedRegions};
      const rejected = send({...request, picks: mode === 'liftplan' ? [2] : [3]});
      assert.match(rejected.error, /保护组织块.*第 1 梭、第 2 根经线/u);
      assert.equal(rejected.candidate, undefined);
      const result = send({...request, picks: mode === 'liftplan' ? [1] : [2]});
      assert.equal(result.error, undefined);
      assert.equal(result.candidate.model.mode, mode);
      assert.equal(result.candidate.comparison.changedCellCount, 1);
      assert.equal(result.candidate.model.cells[2], 1 - result.model.cells[2]);
      for (const column of [0, 1, 3]) assert.equal(result.candidate.model.cells[column], result.model.cells[column]);
      assert.deepEqual(parseWholeWif(result.candidate.source).cells, result.candidate.model.cells);
      assert.equal(result.candidate.model.risingShed, risingShed);
      assert.deepEqual(parseWholeWif(input).cells, result.model.cells);
    }
  }
});

test('worker repair and target requests both enforce block protection without returning new default fields', () => {
  for (const mode of ['tieup', 'both', 'liftplan']) {
    const input = protectedSource(mode, true);
    const protectedRegions = [{startRow: 0, endRow: 0, startColumn: 0, endColumn: 1},
      {startRow: 0, endRow: 0, startColumn: 3, endColumn: 3}];
    const repaired = send({type: 'repair', source: input, limit: 2, maxChanges: 1, protectedRegions});
    assert.equal(repaired.error, undefined);
    assert.equal(repaired.candidate.model.mode, mode);
    assert.equal(repaired.candidate.afterPenalty, 0);
    assert.equal(repaired.candidate.comparison.changedCellCount, 1);
    for (const column of [0, 1, 3]) assert.equal(repaired.candidate.model.cells[column], repaired.model.cells[column]);
    const target = repaired.analysis.violations[0];
    const targeted = send({type: 'target', source: input, limit: 2, target, protectedRegions});
    assert.equal(targeted.error, undefined);
    assert.equal(targeted.targetSearch.options.length, 1);
    assert.deepEqual(targeted.targetSearch.options[0].picks, mode === 'liftplan' ? [1] : [2]);
    const blockedRegions = [...protectedRegions, {startRow: 0, endRow: 0, startColumn: 2, endColumn: 2}];
    const blocked = send({type: 'repair', source: input, limit: 2, maxChanges: 1, protectedRegions: blockedRegions});
    assert.equal(blocked.error, undefined);
    assert.equal(blocked.candidate.source, input);
    assert.deepEqual(blocked.candidate.changes, []);
    const noTarget = send({type: 'target', source: input, limit: 2, target, protectedRegions: blockedRegions});
    assert.equal(noTarget.error, undefined);
    assert.deepEqual(noTarget.targetSearch.options, []);
    assert.deepEqual(send({type: 'repair', source: input, limit: 2, maxChanges: 1, protectedRegions: []}),
      send({type: 'repair', source: input, limit: 2, maxChanges: 1}));
  }
});

test('dual iterative worker and replay keep both native representations and the original treadle domain', () => {
  for (const risingShed of [true, false]) {
    const treadled = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
      'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', 'NOTES=yes', '[WEAVING]', 'Shafts=4', 'Treadles=5',
      'Rising Shed=' + risingShed, '[WARP]', 'Threads=4', '[WEFT]', 'Threads=12', '[THREADING]',
      '1=1,3', '2=1', '3=3', '4=4', '[TIEUP]', '1=0', '2=1,3,4', '3=1', '4=4', '5=3', '[TREADLING]',
      ...Array.from({length: 12}, (_unused, row) => (row + 1) + '=2'), '[NOTES]', '1=keep raw frames', ''].join('\n');
    const input = withLiftplan(treadled);
    const before = parseWholeWif(input);
    const scope = {startPick: 1, endPick: 10, lockedPicks: [4],
      protectedRegions: [{startRow: 2, endRow: 3, startColumn: 0, endColumn: 0}]};
    const result = send({type: 'improve', source: input, maxRounds: 2, ...scope});
    const baseline = send({type: 'improve', source: treadled, maxRounds: 2, ...scope});
    assert.equal(result.error, undefined);
    assert.equal(baseline.error, undefined);
    assert.equal(result.candidate.iterative.rounds, 2);
    assert.deepEqual(result.candidate.iterative.trajectory, baseline.candidate.iterative.trajectory);
    assert.equal(result.candidate.iterative.candidateEvaluations, baseline.candidate.iterative.candidateEvaluations);
    assert.deepEqual(result.candidate.model.treadling, baseline.candidate.model.treadling);
    const verify = candidate => {
      assert.equal(candidate.model.mode, 'both');
      for (const field of ['threading', 'tieup', 'shafts', 'treadles', 'risingShed']) {
        assert.deepEqual(candidate.model[field], before[field]);
      }
      const derived = candidate.model.treadling.map(pick => [...new Set(pick.flatMap(treadle => before.tieup[treadle - 1]))]
        .sort((first, second) => first - second));
      assert.deepEqual(candidate.model.liftplan, derived);
      assert.deepEqual(parseWholeWif(candidate.source).cells, candidate.model.cells);
      assert.ok(candidate.source.includes('[NOTES]\n1=keep raw frames\n'));
      for (const row of [0, 4, 11]) assert.deepEqual(candidate.model.treadling[row], before.treadling[row]);
      for (const row of [2, 3]) assert.equal(candidate.model.cells[row * 4], before.cells[row * 4]);
      assert.ok(candidate.changes.every(change => change.after.length === 1));
    };
    verify(result.candidate);
    for (let round = 0; round <= result.candidate.iterative.rounds; round += 1) {
      const replay = send({type: 'repair-round', source: input, iterative: result.candidate.iterative, round, ...scope});
      assert.equal(replay.error, undefined);
      assert.equal(replay.candidate.afterPenalty, result.candidate.iterative.trajectory[round]);
      verify(replay.candidate);
      if (round === 0) assert.equal(replay.candidate.source, input);
      if (round === result.candidate.iterative.rounds) assert.equal(replay.candidate.source, result.candidate.source);
    }
    const contradictory = input.replace('12=1,3,4\n', '12=1,2,3,4\n');
    const target = scanWholeDraft({columns: before.columns, rows: before.rows, cells: before.cells}, 1).violations[0];
    for (const type of ['load', 'edit', 'repair', 'target', 'sequence', 'improve', 'repair-round']) {
      const rejected = send({type, source: contradictory, row: 1, picks: [5], target, iterative: result.candidate.iterative, round: 0});
      assert.match(rejected.error, /受动综片不一致/u);
      assert.equal(rejected.candidate, undefined);
      assert.equal(rejected.targetSearch, undefined);
    }
  }
});

test('worker rejects invalid protected blocks before returning manual, repair or target candidates', () => {
  const input = protectedSource('tieup', true);
  const model = parseWholeWif(input);
  const target = scanWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells}, 2).violations[0];
  for (const protectedRegions of [null, [{startRow: 0, endRow: 0, startColumn: 0, endColumn: 4}],
    Array.from({length: 65}, () => ({startRow: 0, endRow: 0, startColumn: 0, endColumn: 0}))]) {
    for (const type of ['edit', 'repair', 'target']) {
      const result = send({type, source: input, limit: 2, row: 0, picks: [2], target, protectedRegions});
      assert.match(result.error, /保护组织块/u);
      assert.equal(result.candidate, undefined);
      assert.equal(result.targetSearch, undefined);
    }
  }
});

test('invalid manual inputs and unknown operations do not return an adoptable candidate', () => {
  for (const data of [{row: -1, picks: [1]}, {row: 0, picks: [3]}, {row: 0, picks: [1, 1]}]) {
    const result = send({type: 'edit', ...data});
    assert.ok(result.error);
    assert.equal(result.candidate, undefined);
  }
  assert.match(send({type: 'unknown'}).error, /未知/);
});

test('liftplan-only previews preserve the native mode, source sections and sinking-shed meaning', () => {
  const liftSource = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', 'LIFTPLAN=yes', 'NOTES=yes', '[WEAVING]', 'Shafts=12', 'Treadles=0', 'Rising Shed=no',
    '[WARP]', 'Threads=4', '[WEFT]', 'Threads=4', '[THREADING]', '1=1', '2=12', '3=1', '4=12',
    '[LIFTPLAN]', '1=1', '2=12', '3=1', '4=12', '[NOTES]', '1=retain native liftplan', ''].join('\n');
  const result = send({type: 'edit', source: liftSource, row: 1, picks: [1, 12]});
  assert.equal(result.error, undefined);
  assert.equal(result.candidate.model.mode, 'liftplan');
  assert.equal(result.candidate.model.treadling, null);
  assert.deepEqual(result.candidate.model.cells.slice(4, 8), [0, 0, 0, 0]);
  assert.equal(result.candidate.source, liftSource.replace('2=12\n3=1\n4=12\n[NOTES]', '2=1,12\n3=1\n4=12\n[NOTES]'));
  assert.deepEqual(result.model.liftplan[1], [12]);
  assert.match(send({type: 'edit', source: liftSource, row: 1, picks: [1], lockedPicks: [1]}).error, /已保护/u);
  const blank = send({type: 'edit', source: liftSource, row: 1, picks: []});
  assert.equal(blank.error, undefined);
  assert.deepEqual(blank.candidate.model.liftplan[1], []);
  assert.deepEqual(blank.candidate.model.cells.slice(4, 8), [1, 1, 1, 1]);
  const automatic = send({type: 'repair', source: result.candidate.source, maxChanges: 2, lockedPicks: [0, 1, 2, 3]});
  assert.equal(automatic.error, undefined);
  assert.deepEqual(automatic.candidate.changes, []);
  assert.equal(automatic.candidate.source, result.candidate.source);
});

test('shaft reduction returns an independently re-parsed WIF and exact merge-only cost', () => {
  const result = send({type: 'reduce-shafts', targetShafts: 1});
  assert.equal(result.error, undefined);
  assert.equal(result.reduction.status, 'optimal');
  assert.equal(result.reduction.shaftCount, 1);
  assert.equal(result.reduction.model.shafts, 1);
  assert.equal(result.reduction.model.mode, 'liftplan');
  assert.equal(result.reduction.comparison.changedCellCount, result.reduction.changedCells);
  assert.match(result.reduction.source, /rethreaded derivative/u);
});

test('fixed reduced-shaft liftplan domain can satisfy F without changing the selected rethread groups', () => {
  const first = send({type: 'reduce-shafts', targetShafts: 1});
  assert.equal(first.error, undefined);
  const result = send({type: 'reduce-shafts-float', reduction: first.reduction, limit: 4});
  assert.equal(result.error, undefined);
  assert.equal(result.reduction.feasible, true);
  assert.equal(result.reduction.analysis.violationCount, 0);
  assert.deepEqual(result.reduction.threading, first.reduction.threading);
  assert.equal(result.reduction.changedCells, 8);
});

test('reduced-shaft float worker blocks plain-weave collapse unless explicitly allowed', () => {
  const nonPlain = source.replace('[TREADLING]\n1=1\n2=2\n3=1\n4=2',
    '[TREADLING]\n1=1\n2=1\n3=2\n4=2');
  const reduction = send({type: 'reduce-shafts', source: nonPlain, targetShafts: 2});
  assert.equal(reduction.error, undefined);
  const guarded = send({type: 'reduce-shafts-float', source: nonPlain, reduction: reduction.reduction, limit: 1});
  assert.equal(guarded.error, undefined);
  assert.equal(guarded.reduction.feasible, false);
  assert.equal(guarded.reduction.plainWeaveGuard, true);
  const allowed = send({type: 'reduce-shafts-float', source: nonPlain, reduction: reduction.reduction,
    limit: 1, allowPlainWeave: true});
  assert.equal(allowed.error, undefined);
  assert.equal(allowed.reduction.feasible, true);
  assert.equal(allowed.reduction.plainWeaveGuard, false);
  assert.deepEqual(allowed.reduction.comparison.after.violations, []);
});

test('treadle reduction worker returns a verified standalone WIF without replacing the input', () => {
  const result = send({type: 'reduce-treadles', maxTreadles: 2, maxPressed: 2});
  assert.equal(result.error, undefined);
  assert.equal(result.treadleReduction.status, 'feasible');
  assert.equal(result.treadleReduction.actualTreadles, 2);
  assert.equal(result.treadleReduction.treadling.length, 4);
  assert.deepEqual(parseWholeWif(result.treadleReduction.source).cells, parseWholeWif(source).cells);
  assert.equal(result.reduction, undefined);
});

test('treadle sheet worker matches the chosen independent WIF and includes the complete threading', () => {
  const result = send({type: 'treadle-sheet', configuration: {maxTreadles: 2, maxPressed: 2}, limit: 1});
  assert.equal(result.error, undefined);
  assert.equal(result.sheet.columns, 4);
  assert.equal(result.sheet.rows, 4);
  assert.equal(result.sheet.treadles, 2);
  assert.equal((result.sheet.html.match(/<tr data-pick=/gu) ?? []).length, 4);
  assert.equal((result.sheet.html.match(/<tr data-end=/gu) ?? []).length, 4);
  assert.match(result.sheet.html, /同时踩两踏是配置假设/u);
  assert.equal(result.sheet.analysis.limit, 1);
  assert.match(send({type: 'treadle-sheet', configuration: {maxTreadles: 0, maxPressed: 1}}).error, /1–64 踏/u);
});

test('worker exports a user-ordered WIF copy without changing drawdown or pick numbering', () => {
  const before = parseWholeWif(source);
  const result = send({type: 'shaft-order-export', shaftOrder: [2, 1]});
  assert.equal(result.error, undefined);
  const mapped = parseWholeWif(result.shaftOrderExport.source);
  assert.deepEqual(mapped.threading, before.threading.map(shaft => 3 - shaft));
  assert.deepEqual(mapped.effectiveLiftplan, before.effectiveLiftplan.map(pick =>
    pick.map(shaft => 3 - shaft).sort((left, right) => left - right)));
  assert.deepEqual(mapped.cells, before.cells);
  assert.deepEqual(mapped.treadling, before.treadling);
  assert.deepEqual(result.shaftOrderExport.sourceShaftOrder, [2, 1]);
});

test('tabby export worker returns a complete separate extended WIF without changing the source', () => {
  const current = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const original = parseWholeWif(current);
  const result = send({type: 'tabby-export', source: current, limit: 2,
    options: {every: 2, firstAction: [1], secondAction: [2], order: 'first-second', tabbyColorA: 1, tabbyColorB: 2}});
  assert.equal(result.error, undefined);
  const expanded = parseWholeWif(result.tabbyWif.source);
  assert.equal(result.tabbyWif.sourceRows, 24);
  assert.equal(result.tabbyWif.totalRows, 46);
  assert.equal(expanded.rows, 46);
  assert.deepEqual(expanded.cells, result.tabbyWif.cells);
  assert.deepEqual(parseWholeWif(current).cells, original.cells);
  assert.notEqual(result.tabbyWif.source, current);
});
