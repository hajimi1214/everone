import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {parseWholeWif, replaceLiftplan} from '../public/floatkeeper/whole-wif.mjs';
import {reduceWholeDraftShafts, SHAFT_REDUCTION_LIMITS} from '../public/floatkeeper/shaft-reduction.mjs';

function makeWif({threading = [1, 2, 3], picks = [[1], [2], [3]],
  shafts = Math.max(...threading.flat()), risingShed = true, representation = 'liftplan'} = {}) {
  const lifting = representation !== 'tieup'; const treadling = representation !== 'liftplan';
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
    ...(lifting ? ['LIFTPLAN=yes'] : []), ...(treadling ? ['TIEUP=yes', 'TREADLING=yes'] : []),
    '[WEAVING]', 'Shafts=' + shafts, 'Treadles=' + (treadling ? shafts : 0), 'Rising Shed=' + risingShed,
    '[WARP]', 'Threads=' + threading.length, '[WEFT]', 'Threads=' + picks.length, '[THREADING]',
    ...threading.map((entry, column) => (column + 1) + '=' + [].concat(entry).join(',')),
    ...(lifting ? ['[LIFTPLAN]', ...picks.map((pick, row) => (row + 1) + '=' + (pick.join(',') || '0'))] : []),
    ...(treadling ? ['[TIEUP]', ...Array.from({length: shafts}, (_unused, index) => (index + 1) + '=' + (index + 1)),
      '[TREADLING]', ...picks.map((pick, row) => (row + 1) + '=' + (pick.join(',') || '0'))] : []), ''].join('\n');
}

function isProtected(options, row, column) {
  return Boolean(options.lockedPicks?.includes(row) || options.protectedRegions?.some(region =>
    row >= region.startRow && row <= region.endRow && column >= region.startColumn && column <= region.endColumn));
}

function bruteForce(source, targetShafts, options = {}) {
  const model = parseWholeWif(source);
  const sourceShafts = [...new Set(model.threading)].sort((first, second) => first - second);
  const partition = []; let minimum = Infinity; let shaftCount = Infinity;
  function evaluate() {
    const memberships = new Map();
    partition.forEach((group, index) => group.forEach(shaft => memberships.set(shaft, index)));
    let total = 0;
    for (let row = 0; row < model.rows; row += 1) {
      let rowMinimum = Infinity;
      for (let state = 0; state < 2 ** partition.length; state += 1) {
        let cost = 0; let allowed = true;
        for (let column = 0; column < model.columns; column += 1) {
          const value = (state >>> memberships.get(model.threading[column])) & 1;
          if (value === model.cells[row * model.columns + column]) continue;
          if (isProtected(options, row, column)) { allowed = false; break; }
          cost += 1;
        }
        if (allowed) rowMinimum = Math.min(rowMinimum, cost);
      }
      total += rowMinimum;
    }
    if (total < minimum || total === minimum && partition.length < shaftCount) {
      minimum = total; shaftCount = partition.length;
    }
  }
  function enumerate(index) {
    if (index === sourceShafts.length) { evaluate(); return; }
    const shaft = sourceShafts[index];
    for (const group of partition) { group.push(shaft); enumerate(index + 1); group.pop(); }
    if (partition.length < targetShafts) { partition.push([shaft]); enumerate(index + 1); partition.pop(); }
  }
  enumerate(0);
  return {minimum, shaftCount};
}

function checkWitness(source, result, targetShafts, options = {}) {
  const model = parseWholeWif(source);
  const sourceShafts = [...new Set(model.threading)].sort((first, second) => first - second);
  assert.equal(result.scope, 'merge-source-shafts-no-splitting');
  assert.equal(result.status, 'optimal');
  assert.deepEqual(result.sourceShafts, sourceShafts);
  assert.equal(result.targetShafts, targetShafts);
  assert.equal(result.columns, model.columns); assert.equal(result.rows, model.rows);
  assert.equal(result.cells.length, model.cells.length); assert.equal(result.threading.length, model.columns);
  assert.equal(result.liftplan.length, model.rows);
  assert.ok(result.shaftCount >= 1 && result.shaftCount <= targetShafts);
  assert.equal(result.shaftGroups.length, result.shaftCount);
  const sourceMemberships = new Map(); const ends = [];
  for (const [index, group] of result.shaftGroups.entries()) {
    assert.equal(group.shaft, index + 1);
    assert.deepEqual(group.sourceShafts, [...group.sourceShafts].sort((first, second) => first - second));
    assert.deepEqual(group.warpEnds, [...group.warpEnds].sort((first, second) => first - second));
    if (index) assert.ok(result.shaftGroups[index - 1].sourceShafts[0] < group.sourceShafts[0]);
    for (const shaft of group.sourceShafts) {
      assert.equal(sourceMemberships.has(shaft), false); sourceMemberships.set(shaft, group.shaft);
    }
    for (const column of group.warpEnds) {
      assert.ok(Number.isInteger(column) && column >= 0 && column < model.columns);
      assert.equal(result.threading[column], group.shaft);
      assert.ok(group.sourceShafts.includes(model.threading[column])); ends.push(column);
    }
  }
  assert.deepEqual([...sourceMemberships.keys()].sort((first, second) => first - second), sourceShafts);
  assert.deepEqual(ends.sort((first, second) => first - second), Array.from({length: model.columns}, (_unused, column) => column));
  let changedCells = 0; let changedPicks = 0;
  for (let row = 0; row < model.rows; row += 1) {
    const action = result.liftplan[row]; let changed = false;
    assert.deepEqual(action, [...new Set(action)].sort((first, second) => first - second));
    assert.ok(action.every(shaft => Number.isInteger(shaft) && shaft >= 1 && shaft <= result.shaftCount));
    for (let column = 0; column < model.columns; column += 1) {
      assert.equal(result.threading[column], sourceMemberships.get(model.threading[column]));
      const affected = action.includes(result.threading[column]);
      const value = Number(model.risingShed ? affected : !affected);
      const position = row * model.columns + column;
      assert.equal(result.cells[position], value);
      if (isProtected(options, row, column)) assert.equal(value, model.cells[position]);
      if (value !== model.cells[position]) { changedCells += 1; changed = true; }
    }
    if (changed) changedPicks += 1;
  }
  assert.equal(result.changedCells, changedCells); assert.equal(result.changedPicks, changedPicks);
  assert.equal(result.minimumChangedCells, changedCells);
  for (const field of ['groupRowVisits', 'partitionTransitions', 'forcedMaskVisits']) {
    assert.ok(Number.isSafeInteger(result.work[field]) && result.work[field] >= 0);
    assert.ok(result.work[field] <= SHAFT_REDUCTION_LIMITS[field]);
  }
}

function compareOracle(source, targetShafts, options = {}) {
  const expected = bruteForce(source, targetShafts, options);
  const actual = reduceWholeDraftShafts(source, targetShafts, options);
  if (!Number.isFinite(expected.minimum)) {
    assert.deepEqual(Object.keys(actual).sort(), ['scope', 'sourceShafts', 'status', 'targetShafts', 'work']);
    assert.equal(actual.status, 'infeasible'); assert.equal(actual.targetShafts, targetShafts);
    assert.deepEqual(actual.sourceShafts, [...new Set(parseWholeWif(source).threading)].sort((first, second) => first - second));
  } else {
    checkWitness(source, actual, targetShafts, options);
    assert.equal(actual.minimumChangedCells, expected.minimum);
    assert.equal(actual.shaftCount, expected.shaftCount);
  }
  return actual;
}

test('independent partition and per-row state enumeration verifies weighted exact minima in all WIF modes', () => {
  let seed = 0x4ab127d3;
  function next(maximum) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) % maximum;
  }
  for (let trial = 0; trial < 18; trial += 1) {
    const sourceShafts = [2, 5, 7, 9, 12].slice(0, 2 + trial % 4);
    const threading = sourceShafts.flatMap(shaft => Array.from({length: 1 + next(3)}, () => shaft)).reverse();
    const picks = Array.from({length: 2 + next(4)}, () => sourceShafts.filter(() => next(2)));
    const source = makeWif({threading, picks, shafts: 14, risingShed: trial % 2 === 0,
      representation: ['liftplan', 'tieup', 'both'][trial % 3]});
    const row = next(picks.length); const column = next(threading.length);
    const options = trial % 3 === 0 ? {lockedPicks: [row]}
      : trial % 3 === 1 ? {protectedRegions: [{startRow: row, endRow: row, startColumn: column, endColumn: column}]} : {};
    for (let target = 1; target < sourceShafts.length; target += 1) compareOracle(source, target, options);
  }
});

test('warp counts are weights and row ties use the smallest original shaft rather than first warp position', () => {
  const weighted = makeWif({threading: [1, 1, 1, 2, 3], picks: [[1]]});
  const result = compareOracle(weighted, 1);
  assert.deepEqual(result.cells, [1, 1, 1, 1, 1]); assert.equal(result.changedCells, 2);
  for (const risingShed of [true, false]) {
    const tied = makeWif({threading: [7, 3], picks: [[3]], risingShed});
    const actual = compareOracle(tied, 1);
    assert.deepEqual(actual.cells, risingShed ? [1, 1] : [0, 0]);
    assert.deepEqual(actual.liftplan, [[1]]);
  }
});

test('edit cost takes priority and equal-cost partitions have a deterministic representative', () => {
  const source = makeWif({threading: [7, 3, 5], picks: [[3], [5], [7]], shafts: 9});
  const result = compareOracle(source, 2);
  assert.equal(result.changedCells, 2); assert.equal(result.shaftCount, 2);
  const tied = makeWif({threading: [4, 3, 2, 1], picks: [[1, 2], [2, 3], [3, 4], [4, 1]]});
  const actual = compareOracle(tied, 3);
  assert.deepEqual(reduceWholeDraftShafts(tied, 3), actual);
  assert.equal(actual.shaftCount, 3);
});

test('zero-edit shortcut merges exactly identical complete histories even when K permits every source shaft', () => {
  const source = makeWif({threading: [7, 2, 7, 5], picks: [[2, 7], [5], [2, 7]], shafts: 512});
  for (const target of [2, 3, 8]) {
    const actual = compareOracle(source, target);
    assert.equal(actual.changedCells, 0); assert.equal(actual.changedPicks, 0);
    assert.equal(actual.shaftCount, 2); assert.equal(actual.work.partitionTransitions, 0);
    assert.deepEqual(actual.sourceShafts, [2, 5, 7]);
    assert.deepEqual(actual.shaftGroups, [{shaft: 1, sourceShafts: [2, 7], warpEnds: [0, 1, 2]},
      {shaft: 2, sourceShafts: [5], warpEnds: [3]}]);
  }
});

test('protection may override the weighted majority and conflicting current protected values make a group infeasible', () => {
  const source = makeWif({threading: [1, 1, 1, 2], picks: [[1], [1]], risingShed: false});
  const options = {protectedRegions: [{startRow: 0, endRow: 1, startColumn: 3, endColumn: 3}]};
  const actual = compareOracle(source, 1, options);
  assert.deepEqual(actual.cells, Array(8).fill(1)); assert.equal(actual.changedCells, 6);
  assert.deepEqual(actual.liftplan, [[], []]);
  const locked = compareOracle(source, 1, {lockedPicks: [0]});
  assert.equal(locked.status, 'infeasible');
  const conflict = compareOracle(source, 1, {protectedRegions: [
    {startRow: 1, endRow: 1, startColumn: 0, endColumn: 0},
    {startRow: 1, endRow: 1, startColumn: 3, endColumn: 3}]});
  assert.equal(conflict.status, 'infeasible');
});

test('constraints are per row and overlap does not change semantics or split original memberships', () => {
  const source = makeWif({threading: [1, 2, 1, 2], picks: [[1], [1], [2]]});
  const options = {protectedRegions: [{startRow: 0, endRow: 0, startColumn: 0, endColumn: 0},
    {startRow: 1, endRow: 1, startColumn: 1, endColumn: 1}]};
  const actual = compareOracle(source, 1, options);
  assert.deepEqual(actual.cells.slice(0, 8), [1, 1, 1, 1, 0, 0, 0, 0]);
  const region = {startRow: 0, endRow: 2, startColumn: 0, endColumn: 3};
  const overlapping = compareOracle(source, 1, {protectedRegions: Array.from({length: 64}, () => ({...region}))});
  assert.equal(overlapping.status, 'infeasible');
  assert.equal(overlapping.work.forcedMaskVisits, 64 * 3 * 2 + 12);
});

test('reduction uses this input WIF current binary values, including blank picks and sinking orientation', () => {
  const original = makeWif({threading: [1, 1, 2], picks: [[1], []]});
  const current = replaceLiftplan(original, [[2], []]);
  const actual = compareOracle(current, 1);
  assert.deepEqual(actual.cells, [0, 0, 0, 0, 0, 0]);
  assert.equal(actual.changedCells, 1); assert.equal(actual.changedPicks, 1);
  assert.deepEqual(actual.liftplan, [[], []]);
  const sinking = makeWif({threading: [5, 5, 2], picks: [[], [2, 5]], shafts: 10, risingShed: false});
  const unchanged = compareOracle(sinking, 1);
  assert.deepEqual(unchanged.cells, [1, 1, 1, 0, 0, 0]);
  assert.deepEqual(unchanged.liftplan, [[], [1]]);
});

test('source shaft memberships cannot split even when splitting would reduce the edit count', () => {
  const source = makeWif({threading: [1, 1, 1, 2, 3], picks: [[1], [2], [3]]});
  const actual = compareOracle(source, 2);
  assert.deepEqual(actual.threading.slice(0, 3), [1, 1, 1]);
  assert.ok(actual.shaftGroups.every(group => !group.sourceShafts.includes(1) || group.warpEnds.slice(0, 3).join(',') === '0,1,2'));
});

test('frozen options are untouched and results have independent arrays on subsequent calls', () => {
  const source = makeWif();
  const options = Object.freeze({lockedPicks: Object.freeze([]), protectedRegions: Object.freeze([
    Object.freeze({startRow: 0, endRow: 0, startColumn: 0, endColumn: 0})])});
  const snapshot = structuredClone(options);
  const actual = compareOracle(source, 2, options);
  const saved = structuredClone(actual);
  actual.cells[0] = 1 - actual.cells[0]; actual.threading[0] = 99; actual.liftplan[0].push(99);
  actual.shaftGroups[0].sourceShafts.push(99); actual.shaftGroups[0].warpEnds.push(99); actual.sourceShafts.push(99);
  assert.deepEqual(reduceWholeDraftShafts(source, 2, options), saved);
  assert.deepEqual(options, snapshot);
});

test('target and protected constraints validate before shortcut, including late fields and accessors', () => {
  const source = makeWif({threading: [1, 1], picks: [[], []]});
  for (const target of [0, 9, 1.5, '2', NaN, Infinity, null, undefined]) {
    assert.throws(() => reduceWholeDraftShafts(source, target), /目标综数/u);
  }
  const sparse = new Array(1);
  const extra = Object.assign([], {extra: 1});
  const hidden = Object.defineProperty({}, 'lockedPicks', {value: []});
  for (const options of [null, [], {lockedPicks: [0, 0]}, {lockedPicks: [-1]}, {lockedPicks: [2]},
    {lockedPicks: ['0']}, {lockedPicks: sparse}, {lockedPicks: extra}, hidden, {originalSource: source},
    {protectedRegions: [{startRow: 0, endRow: 2, startColumn: 0, endColumn: 0}]},
    {protectedRegions: [{startRow: 0, endRow: 0, startColumn: 0, endColumn: 0, value: 1}]},
    {protectedRegions: Array(65).fill({startRow: 0, endRow: 0, startColumn: 0, endColumn: 0})}]) {
    assert.throws(() => reduceWholeDraftShafts(source, 8, options), /选项|保护|字段/u);
  }
  let invoked = false;
  const accessor = Object.defineProperty({}, 'lockedPicks', {enumerable: true, get() { invoked = true; return []; }});
  const pickAccessor = Object.defineProperty([0], '0', {enumerable: true, get() { invoked = true; return 0; }});
  const regionAccessor = Object.defineProperty({endRow: 0, startColumn: 0, endColumn: 0}, 'startRow',
    {enumerable: true, get() { invoked = true; return 0; }});
  for (const options of [accessor, {lockedPicks: pickAccessor}, {protectedRegions: [regionAccessor]}]) {
    assert.throws(() => reduceWholeDraftShafts(source, 8, options), /字段|访问器/u);
  }
  assert.equal(invoked, false);
});

test('malformed or contradictory WIF, multi-shaft threading and more than 12 used shafts reject exactly', () => {
  assert.throws(() => reduceWholeDraftShafts('', 2), /WIF/u);
  const multiple = makeWif({threading: [[1, 2], 2], picks: [[], [1]]});
  assert.throws(() => reduceWholeDraftShafts(multiple, 8), /单综/u);
  const tooMany = makeWif({threading: Array.from({length: 13}, (_unused, index) => index + 1), picks: [[]]});
  assert.throws(() => reduceWholeDraftShafts(tooMany, 8), /12.*实际/u);
  const both = makeWif({representation: 'both'});
  const conflicting = both.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  assert.throws(() => reduceWholeDraftShafts(conflicting, 2), /不一致/u);
  const late = makeWif().replace('3=3\n', '3=4\n');
  assert.throws(() => reduceWholeDraftShafts(late, 2), /LIFTPLAN|THREADING/u);
});

test('12 used source shafts across 512 picks stay within the exact work limits without truncation', () => {
  const threading = Array.from({length: 512}, (_unused, column) => column % 12 + 1);
  const picks = Array.from({length: 512}, (_unused, row) => Array.from({length: 12}, (_alsoUnused, index) => index + 1)
    .filter(shaft => ((row * 73 + Math.floor(row / 7)) >>> (shaft - 1)) & 1));
  const source = makeWif({threading, picks, shafts: 512});
  const actual = reduceWholeDraftShafts(source, 4);
  checkWitness(source, actual, 4);
  assert.deepEqual(actual.sourceShafts, Array.from({length: 12}, (_unused, index) => index + 1));
  assert.ok(actual.work.groupRowVisits > 2000000);
  assert.ok(actual.work.partitionTransitions > 100000);
  assert.equal(actual.work.forcedMaskVisits, 512 * 512);
});

test('public 48 by 24 herringbone 4 to 3 has an independently enumerated exact minimum', async testCase => {
  const source = await readFile(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  const actual = compareOracle(source, 3);
  assert.deepEqual([actual.columns, actual.rows, actual.sourceShafts.length], [48, 24, 4]);
  assert.equal(actual.minimumChangedCells, 144);
  assert.equal(actual.changedPicks, 12); assert.equal(actual.shaftCount, 3);
  testCase.diagnostic('公开 herringbone 4→3：最少改格 ' + actual.minimumChangedCells + '，改 ' + actual.changedPicks + ' 梭。');
});

test('local original-liftplan Bronson 12 to 4 reports the exact merge-only Hamming minimum without writing WIF', async testCase => {
  let source;
  try { source = await readFile(new URL('../artifacts/local/bronson-revised.wif', import.meta.url), 'utf8'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    testCase.skip('本机忽略目录中的真实 WIF 不随仓库提交。'); return;
  }
  const model = parseWholeWif(source);
  assert.equal(model.mode, 'liftplan'); assert.deepEqual([model.columns, model.rows], [192, 386]);
  const actual = reduceWholeDraftShafts(source, 4);
  checkWitness(source, actual, 4);
  assert.equal(actual.sourceShafts.length, 12); assert.ok(actual.minimumChangedCells > 0);
  testCase.diagnostic('本机 Bronson 192×386、12→4：最少改格 ' + actual.minimumChangedCells
    + '，改 ' + actual.changedPicks + ' 梭，最终 ' + actual.shaftCount + ' 综；work=' + JSON.stringify(actual.work));
});
