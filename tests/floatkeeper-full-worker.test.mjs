import assert from 'node:assert/strict';
import test from 'node:test';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';
import {scanWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';

const source = [
  '[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
  'TIEUP=yes', 'TREADLING=yes', 'NOTES=yes', '[WEAVING]', 'Shafts=2', 'Treadles=2', 'Rising Shed=yes',
  '[WARP]', 'Threads=4', '[WEFT]', 'Threads=4', '[THREADING]', '1=1', '2=2', '3=1', '4=2',
  '[TIEUP]', '1=1', '2=2', '[TREADLING]', '1=1', '2=2', '3=1', '4=2', '[NOTES]', '1=unchanged note', ''
].join(String.fromCharCode(10));
let handler;
let response;
const previous = globalThis.self;
globalThis.self = {addEventListener(_type, listener) { handler = listener; }, postMessage(value) { response = value; }};
await import('../public/floatkeeper/full-worker.mjs');

function send(data) {
  const saved = globalThis.self;
  globalThis.self = {postMessage(value) { response = value; }};
  try { handler({data: {id: 5, source, limit: 1, ...data}}); return response; }
  finally { globalThis.self = saved; }
}
globalThis.self = previous;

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

test('manual pick previews may worsen floats but round-trip exact treadling without applying the source', () => {
  const result = send({type: 'edit', row: 1, picks: [1]});
  assert.equal(result.error, undefined);
  assert.equal(result.candidate.status, 'manual');
  assert.ok(result.candidate.afterPenalty > result.candidate.beforePenalty);
  assert.equal(result.candidate.comparison.changedCellCount, 4);
  assert.ok(result.candidate.comparison.floatChanges.counts.introduced > 0);
  assert.equal(result.candidate.comparison.floatChanges.beforeCount, 0);
  assert.equal(result.candidate.comparison.floatChanges.afterCount, result.candidate.analysis.violationCount);
  assert.deepEqual(result.model.treadling[1], [2]);
  assert.deepEqual(parseWholeWif(result.candidate.source).treadling[1], [1]);
  assert.ok(result.candidate.source.endsWith('[NOTES]' + String.fromCharCode(10) + '1=unchanged note' + String.fromCharCode(10)));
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
