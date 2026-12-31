import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {solveLiftplanSequence, solveStrictLiftplanSequence, solveStrictLiftplanSequenceProfile} from '../public/floatkeeper/liftplan-sequence.mjs';
import {scanWholeDraftProfile} from '../public/floatkeeper/whole-analysis.mjs';
import {parseWholeWif, replaceLiftplan} from '../public/floatkeeper/whole-wif.mjs';

const subsets = {actionDomain: 'per-pick-original-shaft-subsets'};

function makeWif({shafts, threading, picks, risingShed = true}) {
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', 'LIFTPLAN=yes', '[WEAVING]', 'Shafts=' + shafts, 'Treadles=0',
    'Rising Shed=' + (risingShed ? 'yes' : 'no'), '[WARP]', 'Threads=' + threading.length,
    '[WEFT]', 'Threads=' + picks.length, '[THREADING]',
    ...threading.map((entry, column) => (column + 1) + '=' + [].concat(entry).join(',')), '[LIFTPLAN]',
    ...picks.map((action, row) => (row + 1) + '=' + (action.join(',') || '0')), ''].join('\n');
}

function assertFeasible(source, limit, options, expectedEdits) {
  const baseline = solveLiftplanSequence(source, limit, options);
  const actual = solveStrictLiftplanSequence(source, limit, options);
  assert.equal(actual.status, expectedEdits ? 'sequence-improved' : 'sequence-unchanged');
  assert.equal(actual.sequence.complete, true);
  assert.equal(actual.sequence.method, 'zero-window-pruned-dp');
  assert.equal(actual.sequence.minimumPenalty, 0);
  assert.equal(actual.afterPenalty, 0);
  assert.equal(actual.beforePenalty, baseline.beforePenalty);
  assert.equal(baseline.afterPenalty, 0);
  assert.equal(actual.sequence.minimumChangedCells, baseline.sequence.minimumChangedCells);
  assert.equal(actual.sequence.minimumChangedCells, expectedEdits);
  const original = parseWholeWif(source);
  const replay = parseWholeWif(replaceLiftplan(source, actual.liftplan));
  assert.deepEqual(replay.cells, actual.cells);
  for (let row = 0; row < original.rows; row += 1) {
    for (let column = 0; column < original.columns; column += 1) {
      const index = row * original.columns + column;
      for (const [remaining, stride] of [[original.columns - column, 1], [original.rows - row, original.columns]]) {
        if (remaining <= limit) continue;
        let offset = 1;
        while (offset <= limit && actual.cells[index + offset * stride] === actual.cells[index]) offset += 1;
        assert.ok(offset <= limit, 'overlong run at row ' + row + ', column ' + column + ', stride ' + stride);
      }
    }
  }
  assert.equal(actual.cells.filter((value, index) => value !== original.cells[index]).length, expectedEdits);
  assert.equal(actual.changes.reduce((sum, change) => sum + change.changedCells, 0), expectedEdits);
  return actual;
}

function assertInfeasible(source, limit, options) {
  assert.ok(solveLiftplanSequence(source, limit, options).afterPenalty > 0);
  const actual = solveStrictLiftplanSequence(source, limit, options);
  assert.equal(actual.status, 'sequence-infeasible');
  assert.equal(actual.sequence.complete, true);
  assert.equal(actual.sequence.minimumPenalty, null);
  for (const field of ['cells', 'liftplan', 'changes']) assert.equal(Object.hasOwn(actual, field), false, field);
}

test('strict subset search minimizes changed crossings, not changed picks', () => {
  const source = makeWif({shafts: 4, threading: [1, 2, 3, 4], picks: [[1, 3], [1], [2], [3]]});
  const actual = assertFeasible(source, 1, subsets, 7);
  assert.deepEqual(actual.liftplan, [[2, 4], [1, 3], [2, 4], [1, 3]]);
  assert.equal(actual.changes.length, 4);
  assertInfeasible(source, 1, {});
});

test('strict search respects inclusive pick bounds, locked picks and protected multi-shaft crossings', () => {
  const source = makeWif({shafts: 3, threading: [1, [2, 3], 1], picks: [[1], [3, 1], [1], [], [1]],
    risingShed: false});
  const options = {startPick: 1, endPick: 3, lockedPicks: [2],
    protectedRegions: [{startRow: 1, endRow: 1, startColumn: 1, endColumn: 1}]};
  const actual = assertFeasible(source, 1, options, 3);
  assert.deepEqual(actual.changes.map(change => change.row), [1, 3]);
  assert.deepEqual(actual.liftplan[1], [3]);
  for (const row of [0, 2, 4]) assert.deepEqual(actual.liftplan[row], [1]);
  assertInfeasible(source, 1, {...options,
    protectedRegions: [...options.protectedRegions, {startRow: 3, endRow: 3, startColumn: 1, endColumn: 1}]});
});

test('individually legal rows can have no zero-penalty sequence across a fixed boundary', () => {
  const source = makeWif({shafts: 2, threading: [1, 2], picks: [[1], [1], [2]]});
  assertInfeasible(source, 1, {...subsets, startPick: 1, endPick: 1});
});

test('horizontal constraints still apply when no vertical window fits', () => {
  const source = makeWif({shafts: 3, threading: [1, 1, 2, 2, 3], picks: [[]]});
  const actual = assertFeasible(source, 2, {}, 2);
  assert.deepEqual(actual.liftplan, [[2]]);
  assertInfeasible(makeWif({shafts: 1, threading: [1, 1, 1], picks: [[]]}), 2, {});
});

test('the first overlong vertical window includes a crossing beyond the first bitset word', () => {
  const threading = Array.from({length: 33}, (_unused, column) => column === 32 ? 3 : column % 2 + 1);
  const source = makeWif({shafts: 3, threading, picks: [[1], [2], [1]]});
  const actual = assertFeasible(source, 2, {startPick: 2, endPick: 2}, 1);
  assert.deepEqual(actual.changes, [{row: 2, before: [1], after: [1, 3], changedCells: 1}]);
});

test('a compliant source retains its exact actions and rejects a strict-path edit budget', () => {
  const picks = [[3, 1], [2], [1, 3]];
  const source = makeWif({shafts: 3, threading: [1, 2], picks});
  const actual = assertFeasible(source, 1, {}, 0);
  assert.deepEqual(actual.liftplan, picks);
  assert.deepEqual(actual.changes, []);
  assert.throws(() => solveStrictLiftplanSequence(source, 1, {maxChangedCells: 0}));
});

test('four independent face and axis bounds match an exhaustive small-draft edit oracle', () => {
  const profile = {warpFace: 1, warpBack: 2, weftFace: 2, weftBack: 1};
  const source = makeWif({shafts: 3, threading: [1, 2, 3], picks: [[1], [1], [2], [2]]});
  const input = parseWholeWif(source);
  let minimum = Infinity;
  const rowChoices = Array.from({length: 8}, (_unused, mask) => Array.from({length: 3}, (_entry, column) => (mask >>> column) & 1));
  for (let encoded = 0; encoded < 8 ** input.rows; encoded += 1) {
    let digits = encoded; const cells = [];
    for (let row = 0; row < input.rows; row += 1) {
      cells.push(...rowChoices[digits % 8]); digits = Math.floor(digits / 8);
    }
    const result = scanWholeDraftProfile({columns: input.columns, rows: input.rows, cells}, profile);
    if (result.violationCount) continue;
    const edits = cells.reduce((count, value, index) => count + Number(value !== input.cells[index]), 0);
    minimum = Math.min(minimum, edits);
  }
  const actual = solveStrictLiftplanSequenceProfile(source, profile, {actionDomain: 'per-pick-original-shaft-subsets'});
  assert.equal(actual.sequence.complete, true);
  assert.equal(actual.sequence.profile.after.violationCount, 0);
  assert.equal(actual.sequence.minimumPenalty, 0);
  assert.equal(actual.sequence.minimumChangedCells, minimum);
  assert.equal(actual.changes.reduce((count, change) => count + change.changedCells, 0), minimum);
  assert.deepEqual(actual.sequence.profile.limits, profile);
});

test('four-class strict search respects frozen picks, invalid bounds and exact edit caps', () => {
  const profile = {warpFace: 1, warpBack: 2, weftFace: 2, weftBack: 1};
  const source = makeWif({shafts: 3, threading: [1, 2, 3], picks: [[1], [1], [2], [2]]});
  const exact = solveStrictLiftplanSequenceProfile(source, profile, {actionDomain: 'per-pick-original-shaft-subsets'});
  assert.equal(exact.sequence.minimumChangedCells > 0, true);
  const below = solveStrictLiftplanSequenceProfile(source, profile, {actionDomain: 'per-pick-original-shaft-subsets',
    maxChangedCells: exact.sequence.minimumChangedCells - 1});
  assert.equal(below.status, 'sequence-over-budget');
  assert.equal(below.sequence.minimumChangedCells, exact.sequence.minimumChangedCells);
  assert.equal(Object.hasOwn(below, 'cells'), false);
  assert.equal(solveStrictLiftplanSequenceProfile(source, profile, {actionDomain: 'per-pick-original-shaft-subsets',
    maxChangedCells: exact.sequence.minimumChangedCells}).sequence.minimumChangedCells, exact.sequence.minimumChangedCells);
  assert.throws(() => solveStrictLiftplanSequenceProfile(source, {...profile, warpFace: 0}));
  const blocked = solveStrictLiftplanSequenceProfile(source, profile, {actionDomain: 'per-pick-original-shaft-subsets',
    lockedPicks: [0, 1, 2, 3]});
  assert.equal(blocked.status, 'sequence-infeasible');
  assert.equal(Object.hasOwn(blocked, 'cells'), false);
});

test('four-class strict repair finds a verified minimum-edit candidate on the published weaveDraft WIF', () => {
  const source = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const profile = {warpFace: 2, warpBack: 2, weftFace: 2, weftBack: 2};
  const before = scanWholeDraftProfile({columns: parseWholeWif(source).columns, rows: parseWholeWif(source).rows,
    cells: parseWholeWif(source).cells}, profile);
  const actual = solveStrictLiftplanSequenceProfile(source, profile,
    {actionDomain: 'per-pick-original-shaft-subsets'});
  assert.ok(before.violationCount > 0);
  assert.equal(actual.status, 'sequence-improved');
  const after = scanWholeDraftProfile({columns: parseWholeWif(source).columns, rows: parseWholeWif(source).rows,
    cells: actual.cells}, profile);
  assert.equal(after.violationCount, 0);
  assert.equal(after.longestByProfile.warpFace <= profile.warpFace, true);
  assert.equal(after.longestByProfile.warpBack <= profile.warpBack, true);
  assert.equal(after.longestByProfile.weftFace <= profile.weftFace, true);
  assert.equal(after.longestByProfile.weftBack <= profile.weftBack, true);
  assert.equal(actual.sequence.minimumChangedCells, actual.changes.reduce((sum, change) => sum + change.changedCells, 0));
});
