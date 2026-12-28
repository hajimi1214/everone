import assert from 'node:assert/strict';
import test from 'node:test';
import {findMotifMatches} from '../public/floatkeeper/motif-matches.mjs';

function naiveMatches(model, region) {
  const height = region.endRow - region.startRow + 1;
  const width = region.endColumn - region.startColumn + 1;
  const matches = [];
  for (let startRow = 0; startRow + height <= model.rows; startRow += 1) {
    for (let startColumn = 0; startColumn + width <= model.columns; startColumn += 1) {
      let same = true;
      for (let row = 0; row < height && same; row += 1) {
        for (let column = 0; column < width; column += 1) {
          const expected = model.cells[(region.startRow + row) * model.columns + region.startColumn + column];
          const actual = model.cells[(startRow + row) * model.columns + startColumn + column];
          if (actual !== expected) { same = false; break; }
        }
      }
      if (same) matches.push({startRow, endRow: startRow + height - 1, startColumn, endColumn: startColumn + width - 1});
    }
  }
  return matches;
}

test('exact matches agree with exhaustive tiny grids and independently enumerated taller grids', () => {
  function check(model, region) {
    const expected = naiveMatches(model, region);
    const result = findMotifMatches(model, region);
    assert.deepEqual(result.matches, expected);
    assert.deepEqual(result.region, region);
    assert.equal(result.totalMatches, expected.length);
    assert.equal(result.truncated, false);
    assert.ok(Number.isSafeInteger(result.operations) && result.operations > 0);
  }
  for (let bits = 0; bits < 64; bits += 1) {
    const model = {columns: 3, rows: 2, cells: Array.from({length: 6}, (_unused, index) => (bits >> index) & 1)};
    for (let startRow = 0; startRow < 2; startRow += 1) for (let endRow = startRow; endRow < 2; endRow += 1) {
      for (let startColumn = 0; startColumn < 3; startColumn += 1) for (let endColumn = startColumn; endColumn < 3; endColumn += 1) {
        check(model, {startRow, endRow, startColumn, endColumn});
      }
    }
  }
  let seed = 0x63197;
  const next = maximum => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % maximum; };
  for (let trial = 0; trial < 80; trial += 1) {
    const columns = 1 + next(9);
    const rows = 1 + next(12);
    const cells = Array.from({length: columns * rows}, () => Number(next(5) < 3));
    const startRow = next(rows);
    const startColumn = next(columns);
    check({columns, rows, cells}, {startRow, endRow: startRow + next(rows - startRow),
      startColumn, endColumn: startColumn + next(columns - startColumn)});
  }
});

test('inclusive boundaries include self and overlapping matches in row-major order without wrapping', () => {
  const model = {columns: 4, rows: 3, cells: Array(12).fill(1)};
  const region = {startRow: 1, endRow: 2, startColumn: 1, endColumn: 2};
  const result = findMotifMatches(model, region);
  assert.deepEqual(result.matches, [
    {startRow: 0, endRow: 1, startColumn: 0, endColumn: 1},
    {startRow: 0, endRow: 1, startColumn: 1, endColumn: 2},
    {startRow: 0, endRow: 1, startColumn: 2, endColumn: 3},
    {startRow: 1, endRow: 2, startColumn: 0, endColumn: 1},
    {startRow: 1, endRow: 2, startColumn: 1, endColumn: 2},
    {startRow: 1, endRow: 2, startColumn: 2, endColumn: 3}
  ]);
  assert.equal(result.totalMatches, 6);
  const whole = {startRow: 0, endRow: 2, startColumn: 0, endColumn: 3};
  assert.deepEqual(findMotifMatches(model, whole).matches, [whole]);
  assert.equal(findMotifMatches(model, {startRow: 2, endRow: 2, startColumn: 3, endColumn: 3}).totalMatches, 12);
});

test('rotated, mirrored and complemented binary blocks do not match the original motif', () => {
  const model = {columns: 11, rows: 2, cells: [
    1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1,
    1, 1, 0, 1, 0, 0, 1, 1, 0, 0, 0
  ], colors: ['ignored'], mode: 'liftplan'};
  const region = {startRow: 0, endRow: 1, startColumn: 0, endColumn: 1};
  assert.deepEqual(findMotifMatches(model, region).matches, [region]);
});

test('maxMatches truncates only the returned prefix while all matches are still counted', () => {
  const model = {columns: 24, rows: 24, cells: Array(576).fill(0)};
  const region = {startRow: 23, endRow: 23, startColumn: 23, endColumn: 23};
  const result = findMotifMatches(model, region, {maxMatches: 3});
  assert.deepEqual(result.matches, [
    {startRow: 0, endRow: 0, startColumn: 0, endColumn: 0},
    {startRow: 0, endRow: 0, startColumn: 1, endColumn: 1},
    {startRow: 0, endRow: 0, startColumn: 2, endColumn: 2}
  ]);
  assert.equal(result.totalMatches, 576);
  assert.equal(result.truncated, true);
  assert.equal(findMotifMatches(model, region).matches.length, 512);
  const complete = findMotifMatches(model, region, {maxMatches: 4096});
  assert.equal(complete.matches.length, 576);
  assert.equal(complete.totalMatches, 576);
  assert.equal(complete.truncated, false);
  assert.equal(findMotifMatches(model, region, {maxMatches: 1}).totalMatches, 576);
});

test('complete binary model validation rejects malformed cells and accessors without invoking them', () => {
  const model = {columns: 2, rows: 2, cells: [0, 1, 1, 0]};
  const region = {startRow: 0, endRow: 0, startColumn: 0, endColumn: 0};
  const extra = [...model.cells]; extra.extra = true;
  const hidden = [...model.cells]; Object.defineProperty(hidden, '3', {enumerable: false});
  for (const cells of [[0, 1, 1], [0, 1, 1, 2], [0, 1, 1, false], [0, 1, 1, NaN],
    [0, 1, 1, '0'], [0, 1, 1, 0n], new Array(4), new Uint8Array(4), extra, hidden]) {
    assert.throws(() => findMotifMatches({...model, cells}, region));
  }
  let invoked = false;
  const cells = [...model.cells];
  Object.defineProperty(cells, '3', {enumerable: true, get() { invoked = true; return 0; }});
  const accessorModel = {...model};
  Object.defineProperty(accessorModel, 'rows', {enumerable: true, get() { invoked = true; return 2; }});
  assert.throws(() => findMotifMatches({...model, cells}, region), /访问器/u);
  assert.throws(() => findMotifMatches(accessorModel, region), /访问器/u);
  assert.equal(invoked, false);
  for (const invalid of [null, [], Object.create(model), {...model, columns: 0}, {...model, rows: 513},
    {...model, columns: 1.5}, {...model, rows: '2'}]) {
    assert.throws(() => findMotifMatches(invalid, region));
  }
});

test('regions follow the protected-region contract and numeric options are bounded integers', () => {
  const model = {columns: 2, rows: 2, cells: [0, 1, 1, 0]};
  const region = {startRow: 0, endRow: 1, startColumn: 0, endColumn: 1};
  for (const invalid of [null, {}, Object.create(region), {...region, extra: 1},
    {...region, startRow: -1}, {...region, startRow: 2}, {...region, endRow: 2},
    {...region, startColumn: 1, endColumn: 0}, {...region, endColumn: 0.5}, {...region, endRow: '1'}]) {
    assert.throws(() => findMotifMatches(model, invalid));
  }
  for (const maxMatches of [0, 4097, 1.5, NaN, Infinity, '2', null]) {
    assert.throws(() => findMotifMatches(model, region, {maxMatches}), RangeError);
  }
  for (const workBudget of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '100', null]) {
    assert.throws(() => findMotifMatches(model, region, {workBudget}), RangeError);
  }
});

test('budget failures return no partial result and successful outputs are detached from immutable inputs', () => {
  const model = Object.freeze({columns: 5, rows: 5, cells: Object.freeze(Array(25).fill(1)), metadata: 'retained'});
  const region = Object.freeze({startRow: 1, endRow: 3, startColumn: 1, endColumn: 3});
  const options = Object.freeze({maxMatches: 3});
  const snapshot = structuredClone({model, region, options});
  const result = findMotifMatches(model, region, options);
  const withinBudget = findMotifMatches(model, region, {...options, workBudget: result.operations});
  assert.deepEqual(withinBudget, result);
  for (const workBudget of [0, 1, result.operations - 1]) {
    assert.throws(() => findMotifMatches(model, region, {...options, workBudget}),
      error => error instanceof RangeError && error.code === 'WORK_BUDGET_EXCEEDED' && /预算/u.test(error.message));
  }
  assert.deepEqual({model, region, options}, snapshot);
  assert.notEqual(result.region, region);
  assert.notEqual(result.region, result.matches[0]);
  result.region.startRow = 4;
  result.matches[0].startColumn = 4;
  assert.deepEqual(findMotifMatches(model, region, options), withinBudget);
});

test('512-bit windows stay exact and default work covers full 512 by 512 grids', () => {
  const lowBit = Array(512).fill(0); lowBit[511] = 1;
  const highBit = Array(512).fill(0); highBit[0] = 1;
  const model = {columns: 512, rows: 3, cells: [...lowBit, ...highBit, ...lowBit]};
  const region = {startRow: 0, endRow: 0, startColumn: 0, endColumn: 511};
  assert.deepEqual(findMotifMatches(model, region).matches, [region, {...region, startRow: 2, endRow: 2}]);
  const largest = {columns: 512, rows: 512, cells: Array(512 * 512).fill(0)};
  const single = findMotifMatches(largest, {startRow: 511, endRow: 511, startColumn: 511, endColumn: 511});
  assert.equal(single.totalMatches, 512 * 512);
  assert.equal(single.matches.length, 512);
  assert.equal(single.truncated, true);
  assert.ok(single.operations <= 8000000);
  const whole = {startRow: 0, endRow: 511, startColumn: 0, endColumn: 511};
  const full = findMotifMatches(largest, whole);
  assert.deepEqual(full.matches, [whole]);
  assert.equal(full.totalMatches, 1);
  assert.ok(full.operations <= 8000000);
});
