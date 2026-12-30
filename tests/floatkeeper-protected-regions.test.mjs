import assert from 'node:assert/strict';
import test from 'node:test';
import {validateProtectedRegions, protectedCellMask, countProtectedChanges}
  from '../public/floatkeeper/protected-regions.mjs';

const region = {startRow: 0, endRow: 1, startColumn: 1, endColumn: 2};

test('inclusive rectangles are detached, may overlap and include the last crossing', () => {
  const source = Object.freeze([Object.freeze({...region}),
    Object.freeze({startRow: 1, endRow: 2, startColumn: 2, endColumn: 3})]);
  const validated = validateProtectedRegions(source, 4, 3);
  assert.deepEqual(validated, source);
  assert.notEqual(validated, source);
  assert.notEqual(validated[0], source[0]);
  validated[0].startRow = 1;
  assert.equal(source[0].startRow, 0);
  assert.equal(validateProtectedRegions(Array.from({length: 64}, () => ({...region})), 4, 3).length, 64);
  assert.deepEqual(validateProtectedRegions([], 4, 3), []);
});

test('protection masks form a binary union without locking the rest of a pick', () => {
  const regions = [{startRow: 1, endRow: 2, startColumn: 1, endColumn: 2},
    {startRow: 0, endRow: 1, startColumn: 2, endColumn: 3}];
  const mask = protectedCellMask(regions, 4, 3);
  assert.ok(mask instanceof Uint8Array);
  assert.deepEqual([...mask], [0, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 0]);
  mask[2] = 0;
  assert.equal(protectedCellMask(regions, 4, 3)[2], 1);
  assert.deepEqual([...protectedCellMask([], 4, 3)], Array(12).fill(0));
});

test('changes are counted once per protected crossing with the first witness in row-major order', () => {
  const regions = [{startRow: 1, endRow: 2, startColumn: 1, endColumn: 2},
    {startRow: 0, endRow: 1, startColumn: 2, endColumn: 3}];
  const before = {columns: 4, rows: 3, cells: Array(12).fill(0), mode: 'tieup'};
  const after = {...before, cells: [...before.cells]};
  for (const index of [0, 2, 6, 9, 11]) after.cells[index] = 1;
  const saved = structuredClone({before, after, regions});
  assert.deepEqual(countProtectedChanges(before, after, regions), {count: 3, first: {row: 0, column: 2}});
  assert.deepEqual(countProtectedChanges(before, before, regions), {count: 0, first: null});
  assert.deepEqual(countProtectedChanges(before, after, []), {count: 0, first: null});
  assert.deepEqual({before, after, regions}, saved);
});

test('malformed arrays, non-record rectangles, unknown fields and out-of-bounds coordinates are rejected', () => {
  const extra = [{...region}];
  extra.extra = true;
  const symbol = {...region, [Symbol('extra')]: 1};
  const hidden = {...region};
  Object.defineProperty(hidden, 'endRow', {enumerable: false});
  const invalidRegions = [null, undefined, {}, new Array(1), extra,
    Array.from({length: 65}, () => ({...region})), [null], [[]], [Object.create(region)],
    [Object.assign(Object.create(null), region)], [{...region, extra: 1}], [symbol], [hidden],
    [{startRow: 0, endRow: 1, startColumn: 1}]];
  for (const invalid of invalidRegions) {
    assert.throws(() => validateProtectedRegions(invalid, 4, 3));
    assert.throws(() => protectedCellMask(invalid, 4, 3));
  }
  for (const patch of [{startRow: -1}, {startRow: 2}, {endRow: 3}, {endRow: 0.5},
    {startColumn: -1}, {startColumn: 3}, {endColumn: 4}, {startRow: '0'}, {endColumn: NaN},
    {endRow: Infinity}, {endRow: undefined}]) {
    assert.throws(() => validateProtectedRegions([{...region, ...patch}], 4, 3));
  }
  for (const [columns, rows] of [[0, 3], [4, 0], [1025, 3], [4, 1025], [4.5, 3], [4, '3']]) {
    assert.throws(() => validateProtectedRegions([], columns, rows));
  }
});

test('validation rejects accessors without invoking them, including array items', () => {
  let accessed = false;
  const accessorRegion = {...region};
  Object.defineProperty(accessorRegion, 'startRow', {enumerable: true, get() { accessed = true; return 0; }});
  const accessorArray = [{...region}];
  Object.defineProperty(accessorArray, '0', {enumerable: true, get() { accessed = true; return region; }});
  for (const input of [[accessorRegion], accessorArray]) {
    assert.throws(() => validateProtectedRegions(input, 4, 3), /访问器/u);
  }
  assert.equal(accessed, false);
});

test('change counting validates complete binary models and equal dimensions even without protection', () => {
  const before = {columns: 2, rows: 2, cells: [0, 1, 1, 0]};
  assert.throws(() => countProtectedChanges(before, {columns: 4, rows: 1, cells: [...before.cells]}, []), /尺寸/u);
  for (const cells of [[0, 1, 0], [0, 1, 0, 2], [0, 1, false, 0], new Array(4)]) {
    assert.throws(() => countProtectedChanges(before, {...before, cells}, []));
    assert.throws(() => countProtectedChanges({...before, cells}, before, []));
  }
  let accessed = false;
  const cells = [...before.cells];
  Object.defineProperty(cells, '0', {enumerable: true, get() { accessed = true; return 0; }});
  assert.throws(() => countProtectedChanges(before, {...before, cells}, []), /访问器/u);
  const model = {...before};
  Object.defineProperty(model, 'rows', {enumerable: true, get() { accessed = true; return 2; }});
  assert.throws(() => countProtectedChanges(model, before, []), /访问器/u);
  assert.equal(accessed, false);
});
