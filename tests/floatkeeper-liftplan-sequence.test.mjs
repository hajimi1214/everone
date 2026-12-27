import assert from 'node:assert/strict';
import test from 'node:test';
import {parseWholeWif, replaceLiftplan} from '../public/floatkeeper/whole-wif.mjs';
import {LIFTPLAN_SEQUENCE_LIMITS, solveLiftplanSequence} from '../public/floatkeeper/liftplan-sequence.mjs';

const newline = String.fromCharCode(10);

function makeWif({shafts = 3, threading = [[1, 2], 1, 2, 3, [2, 3]],
  picks = [[3, 1], [], [2], [1, 2, 3], [1]], risingShed = true} = {}) {
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', 'LIFTPLAN=yes', '[WEAVING]', 'Shafts=' + shafts, 'Treadles=0',
    'Rising Shed=' + (risingShed ? 'yes' : 'no'), '[WARP]', 'Threads=' + threading.length,
    '[WEFT]', 'Threads=' + picks.length, '[THREADING]',
    ...threading.map((entry, column) => (column + 1) + '=' + [].concat(entry).join(',')), '[LIFTPLAN]',
    ...picks.map((action, row) => (row + 1) + '=' + (action.length ? action.join(',') : '0')), ''].join(newline);
}

function rowCells(model, action) {
  return model.threading.map(entry => {
    const affected = [].concat(entry).some(shaft => action.includes(shaft));
    return Number(model.risingShed ? affected : !affected);
  });
}

function penalty(model, cells, limit) {
  let total = 0;
  function countLine(length, indexAt) {
    let run = 1;
    for (let position = 1; position <= length; position += 1) {
      if (position < length && cells[indexAt(position)] === cells[indexAt(position - 1)]) run += 1;
      else { total += Math.max(0, run - limit); run = 1; }
    }
  }
  for (let row = 0; row < model.rows; row += 1) countLine(model.columns, column => row * model.columns + column);
  for (let column = 0; column < model.columns; column += 1) countLine(model.rows, row => row * model.columns + column);
  return total;
}

function bruteForce(source, limit, options = {}) {
  const model = parseWholeWif(source); const cells = []; const rowDomainCounts = [];
  const {startPick = 0, endPick = model.rows - 1, lockedPicks = [], protectedRegions = []} = options;
  const domains = model.liftplan.map((original, row) => {
    const choices = [original];
    if (row >= startPick && row <= endPick && !lockedPicks.includes(row)) {
      for (let shaft = 1; shaft <= model.shafts; shaft += 1) choices.push(original.includes(shaft)
        ? original.filter(entry => entry !== shaft) : [...original, shaft]);
    }
    const patterns = new Map();
    for (const action of choices) {
      const values = rowCells(model, action);
      if (protectedRegions.some(region => row >= region.startRow && row <= region.endRow
        && values.some((value, column) => column >= region.startColumn && column <= region.endColumn
          && value !== model.cells[row * model.columns + column]))) continue;
      patterns.set(values.join(''), values);
    }
    rowDomainCounts.push(patterns.size);
    return [...patterns.values()];
  });
  let best = [Infinity, Infinity];
  function visit(row) {
    if (row === model.rows) {
      const score = [penalty(model, cells, limit), cells.reduce((sum, value, index) => sum + Number(value !== model.cells[index]), 0)];
      if (score[0] < best[0] || score[0] === best[0] && score[1] < best[1]) best = score;
      return;
    }
    for (const values of domains[row]) { cells.push(...values); visit(row + 1); cells.length -= values.length; }
  }
  visit(0);
  return {model, best, rowDomainCounts, patternCount: new Set(domains.flat().map(values => values.join(''))).size};
}

function compareOracle(source, limit, options = {}) {
  const expected = bruteForce(source, limit, options); const actual = solveLiftplanSequence(source, limit, options);
  assert.deepEqual([actual.afterPenalty, actual.sequence.minimumChangedCells], expected.best);
  assert.equal(actual.beforePenalty, penalty(expected.model, expected.model.cells, limit));
  assert.equal(actual.afterPenalty, penalty(expected.model, actual.cells, limit));
  assert.deepEqual(actual.sequence.rowDomainCounts, expected.rowDomainCounts);
  assert.equal(actual.sequence.patternCount, expected.patternCount);
  assert.equal(actual.sequence.complete, true);
  assert.equal(actual.sequence.minimumPenalty, actual.afterPenalty);
  assert.equal(actual.sequence.mode, 'liftplan');
  assert.equal(actual.sequence.domain, 'per-pick-single-shaft-toggle');
  assert.equal(actual.sequence.maxTogglesPerPick, 1);
  for (let row = 0; row < expected.model.rows; row += 1) {
    const original = expected.model.liftplan[row]; const action = actual.liftplan[row];
    assert.ok(original.filter(shaft => !action.includes(shaft)).length + action.filter(shaft => !original.includes(shaft)).length <= 1);
    assert.deepEqual(actual.cells.slice(row * expected.model.columns, (row + 1) * expected.model.columns), rowCells(expected.model, action));
  }
  return {expected, actual};
}

test('sparse exact sequence matches independent exhaustive run scoring for rising/sinking multi-shaft and empty picks', () => {
  for (const risingShed of [true, false]) {
    for (const limit of [1, 2, 3]) compareOracle(makeWif({risingShed}), limit);
  }
});

test('each pick uses only its own original action or one original-number shaft toggle', () => {
  const source = makeWif({shafts: 4, threading: [1, 2, 3, 4], picks: [[1, 2, 3, 4], [], [1, 3], [2, 4]]});
  const {actual} = compareOracle(source, 1);
  assert.deepEqual(actual.sequence.rowDomainCounts, [5, 5, 5, 5]);
  assert.ok(actual.changes.length > 0);
  assert.ok(actual.sequence.evaluated > 0);
});

test('inclusive edit endpoints, locked picks and overlapping regions retain full-draft boundary costs', () => {
  const source = makeWif({picks: [[2], [2], [2], [2], [2]]});
  const variants = [{startPick: 0, endPick: 0}, {startPick: 4, endPick: 4},
    {startPick: 1, endPick: 3, lockedPicks: [2], protectedRegions: [
      {startRow: 1, endRow: 2, startColumn: 0, endColumn: 1},
      {startRow: 2, endRow: 3, startColumn: 1, endColumn: 2}]},
    {startPick: 1, endPick: 3, lockedPicks: [1, 2, 3]},
    {protectedRegions: [{startRow: 0, endRow: 4, startColumn: 0, endColumn: 4}]}];
  for (const options of variants) {
    const snapshot = structuredClone(options); const {expected, actual} = compareOracle(source, 2, options);
    assert.deepEqual(options, snapshot);
    for (let row = 0; row < expected.model.rows; row += 1) {
      if (row < (options.startPick ?? 0) || row > (options.endPick ?? 4) || options.lockedPicks?.includes(row)) {
        assert.deepEqual(actual.liftplan[row], expected.model.liftplan[row]);
        assert.equal(actual.sequence.rowDomainCounts[row], 1);
      }
    }
  }
});

test('unchanged binary aliases retain exact original order and changed aliases have a deterministic representative', () => {
  const noEdit = makeWif({shafts: 4, threading: [[1, 2, 3, 4]], picks: [[3, 1], [2, 4]]});
  const unchanged = solveLiftplanSequence(noEdit, 2);
  assert.equal(unchanged.status, 'sequence-unchanged');
  assert.deepEqual(unchanged.liftplan, [[3, 1], [2, 4]]);
  assert.deepEqual(unchanged.changes, []);
  const source = makeWif({shafts: 3, threading: [[1, 2]], picks: [[], [], []]});
  const {actual} = compareOracle(source, 1);
  assert.equal(actual.sequence.patternCount, 2);
  assert.ok(actual.changes.length > 0);
  assert.ok(actual.changes.every(change => change.after.length === 1 && change.after[0] === 1));
  assert.deepEqual(solveLiftplanSequence(source, 1), actual);
});

test('F at least rows removes vertical memory without removing horizontal penalties or secondary minimization', () => {
  const source = makeWif({shafts: 2, threading: [1, 1, 1, 2, 2, 2, 2], picks: [[], []]});
  const {actual} = compareOracle(source, 2);
  assert.equal(actual.sequence.states, 1);
  assert.equal(actual.sequence.traceEntries, 2);
  assert.equal(actual.afterPenalty, 6);
  const zero = solveLiftplanSequence(makeWif(), 64);
  assert.equal(zero.status, 'sequence-unchanged');
  assert.equal(zero.sequence.minimumChangedCells, 0);
});

test('bitset boundary scoring and unused native TIEUP survive complete WIF replay without changing source threading', () => {
  for (const columns of [32, 33, 65]) {
    const source = makeWif({shafts: 3, threading: Array.from({length: columns}, (_unused, column) => column % 3 + 1),
      picks: [[3, 1], [], [2], []], risingShed: false})
      .replace('LIFTPLAN=yes', ['LIFTPLAN=yes', 'TIEUP=yes'].join(newline)).replace('Treadles=0', 'Treadles=3')
      + ['[TIEUP]', '1=3,1', '2=0', '3=2', ''].join(newline);
    const before = parseWholeWif(source); const snapshot = structuredClone(before);
    assert.equal(before.mode, 'liftplan');
    assert.equal(before.treadling, null);
    assert.notEqual(before.tieup, null);
    const {actual} = compareOracle(source, 2);
    const output = replaceLiftplan(source, actual.liftplan); const replay = parseWholeWif(output);
    assert.deepEqual(replay.cells, actual.cells);
    assert.deepEqual(replay.liftplan, actual.liftplan);
    assert.deepEqual(replay.threading, before.threading);
    assert.deepEqual(replay.tieup, before.tieup);
    assert.ok(output.endsWith(source.slice(source.indexOf('[TIEUP]'))));
    assert.equal(replay.risingShed, false);
    assert.equal(actual.changes.reduce((sum, change) => sum + change.changedCells, 0), actual.sequence.minimumChangedCells);
    assert.deepEqual(before, snapshot);
  }
});

test('large global pattern powers and long histories remain sparse with fixed rows', () => {
  const source = makeWif({shafts: 3, threading: [1, 2, 3], picks: Array.from({length: 66}, () => [])});
  const {actual} = compareOracle(source, 64, {startPick: 0, endPick: 1});
  assert.equal(actual.sequence.states, 16);
  assert.ok(actual.sequence.traceEntries < 66 * 16);
  assert.ok(actual.sequence.rowDomainCounts.slice(2).every(count => count === 1));
});

test('invalid WIF modes, late data and malformed constraints reject without invoking accessors or changing inputs', () => {
  const source = makeWif();
  const tieup = source.replace('LIFTPLAN=yes', ['TIEUP=yes', 'TREADLING=yes'].join(newline)).replace('Treadles=0', 'Treadles=3')
    .replace('[LIFTPLAN]', ['[TIEUP]', '1=1', '2=2', '3=3', '[TREADLING]'].join(newline));
  const both = source.replace('LIFTPLAN=yes', ['LIFTPLAN=yes', 'TIEUP=yes', 'TREADLING=yes'].join(newline)).replace('Treadles=0', 'Treadles=3')
    + ['[TIEUP]', '1=1', '2=2', '3=3', '[TREADLING]', '1=3,1', '2=0', '3=2', '4=1,2,3', '5=1', ''].join(newline);
  for (const input of [tieup, both]) assert.throws(() => solveLiftplanSequence(input, 2), /单一 LIFTPLAN/u);
  assert.throws(() => solveLiftplanSequence(source.replace('5=1' + newline, '5=4' + newline), 2), /LIFTPLAN/u);
  assert.throws(() => solveLiftplanSequence('', 2), /WIF/u);
  for (const limit of [0, 65, 1.5, '3']) assert.throws(() => solveLiftplanSequence(source, limit), /浮长上限/u);
  for (const options of [{startPick: 4, endPick: 3}, {startPick: -1}, {endPick: 5},
    {lockedPicks: [1, 1]}, {lockedPicks: [5]}, {lockedPicks: [, 1]}, {maxChanges: 1},
    {protectedRegions: [{startRow: 0, endRow: 5, startColumn: 0, endColumn: 0}]}]) {
    assert.throws(() => solveLiftplanSequence(source, 2, options), /梭|字段|保护/u);
  }
  let invoked = false;
  const accessor = Object.defineProperty({}, 'startPick', {enumerable: true, get() { invoked = true; return 0; }});
  assert.throws(() => solveLiftplanSequence(source, 2, accessor), /字段/u);
  assert.equal(invoked, false);
});

test('actual frontier budgets reject transactionally and never return an interrupted optimum', () => {
  assert.deepEqual(LIFTPLAN_SEQUENCE_LIMITS, {states: 65536, traceEntries: 2000000, transitions: 40000000,
    wordVisits: 128000000, reconstructionVisits: 128000000});
  assert.equal(Object.isFrozen(LIFTPLAN_SEQUENCE_LIMITS), true);
  const source = makeWif({shafts: 41, threading: Array.from({length: 41}, (_unused, column) => column + 1),
    picks: Array.from({length: 4}, () => [])});
  const options = {lockedPicks: [], protectedRegions: []}; const snapshot = structuredClone(options);
  assert.throws(() => solveLiftplanSequence(source, 3, options), error => error instanceof RangeError && /可达状态数超限/u.test(error.message));
  assert.deepEqual(options, snapshot);
  const fixed = solveLiftplanSequence(source, 3, {lockedPicks: [0, 1, 2, 3]});
  assert.equal(fixed.status, 'sequence-unchanged');
  assert.equal(fixed.sequence.states, 1);
  assert.deepEqual(fixed.sequence.rowDomainCounts, [1, 1, 1, 1]);
});
