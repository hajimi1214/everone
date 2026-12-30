import assert from 'node:assert/strict';
import test from 'node:test';
import {traceFloatTarget} from '../public/floatkeeper/target-trace.mjs';

function draftLine(values, axis = 'weft', line = 1) {
  const columns = axis === 'warp' ? 3 : values.length;
  const rows = axis === 'warp' ? values.length : 3;
  const cells = Array(columns * rows).fill(0);
  values.forEach((value, position) => {
    cells[axis === 'warp' ? position * columns + line : line * columns + position] = value;
  });
  return {columns, rows, cells};
}

test('traces split residuals even when short, independently of shed direction and binary value', () => {
  for (const axis of ['warp', 'weft']) {
    for (const value of [0, 1]) {
      for (const risingShed of [true, false]) {
        const values = [0, 1, 1, 0, 1, 1, 1, 0, 1].map(cell => value ? cell : 1 - cell);
        const model = {...draftLine(values, axis), risingShed};
        const target = {axis, line: 1, start: 1, length: 6, value};
        assert.deepEqual(traceFloatTarget(model, target), {segments: [
          {axis, line: 1, start: 1, length: 2, value},
          {axis, line: 1, start: 4, length: 3, value},
        ], longest: 3});
      }
    }
  }
});

test('fully removed targets ignore same-value runs touching only the old interval endpoints', () => {
  for (const axis of ['warp', 'weft']) {
    for (const value of [0, 1]) {
      const model = draftLine([value, value, 1 - value, 1 - value, value, value], axis);
      assert.deepEqual(traceFloatTarget(model, {axis, line: 1, start: 2, length: 2, value}),
        {segments: [], longest: 0});
    }
  }
});

test('returns complete maximal runs including extensions beyond both ends of the old target', () => {
  for (const axis of ['warp', 'weft']) {
    const model = draftLine([1, 1, 1, 1, 1, 1, 1, 0, 1, 1], axis);
    assert.deepEqual(traceFloatTarget(model, {axis, line: 1, start: 2, length: 2, value: 1}),
      {segments: [{axis, line: 1, start: 0, length: 7, value: 1}], longest: 7});
    const split = draftLine([0, 1, 1, 1, 0, 1, 1, 1, 1, 0], axis);
    assert.deepEqual(traceFloatTarget(split, {axis, line: 1, start: 3, length: 3, value: 1}), {segments: [
      {axis, line: 1, start: 1, length: 3, value: 1},
      {axis, line: 1, start: 5, length: 4, value: 1},
    ], longest: 4});
  }
});

test('keeps finite line boundaries separate and supports one cell and the 1024 limit', () => {
  assert.deepEqual(traceFloatTarget({columns: 1, rows: 1, cells: [0]},
    {axis: 'warp', line: 0, start: 0, length: 1, value: 0}),
  {segments: [{axis: 'warp', line: 0, start: 0, length: 1, value: 0}], longest: 1});
  for (const axis of ['warp', 'weft']) {
    const model = {columns: 1024, rows: 1024, cells: Array(1024 * 1024).fill(1)};
    assert.deepEqual(traceFloatTarget(model, {axis, line: 1023, start: 1023, length: 1, value: 1}),
      {segments: [{axis, line: 1023, start: 0, length: 1024, value: 1}], longest: 1024});
    const ends = draftLine([1, 1, 0, 0, 1, 1], axis);
    assert.deepEqual(traceFloatTarget(ends, {axis, line: 1, start: 0, length: 2, value: 1}),
      {segments: [{axis, line: 1, start: 0, length: 2, value: 1}], longest: 2});
  }
});

test('rejects invalid dimensions, target ranges and non-binary cells on the selected line', () => {
  const model = draftLine([0, 1, 1, 0, 0]);
  const target = {axis: 'weft', line: 1, start: 1, length: 2, value: 1};
  for (const invalid of [null, [], {...model, columns: 0}, {...model, rows: 1025}, {...model, rows: 1.5},
    {...model, columns: '5'}, {...model, cells: null}, {...model, cells: model.cells.slice(1)}]) {
    assert.throws(() => traceFloatTarget(invalid, target));
  }
  for (const invalid of [null, [], {...target, axis: 'other'}, {...target, line: -1}, {...target, line: 3},
    {...target, line: 1.5}, {...target, start: -1}, {...target, start: 5}, {...target, start: NaN},
    {...target, length: 0}, {...target, length: 5}, {...target, length: 1.5}, {...target, length: Infinity},
    {...target, value: 2}, {...target, value: true}]) {
    assert.throws(() => traceFloatTarget(model, invalid));
  }
  assert.throws(() => traceFloatTarget(model, {...target, axis: 'warp', line: 5}));
  assert.throws(() => traceFloatTarget(model, {...target, axis: 'warp', start: 3, length: 1}));
  for (const invalid of [2, undefined, true]) {
    const changed = {...model, cells: [...model.cells]};
    changed.cells[model.columns + 4] = invalid;
    assert.throws(() => traceFloatTarget(changed, target), /0 或 1/);
  }
  const sparse = {...model, cells: [...model.cells]};
  delete sparse.cells[model.columns + 4];
  assert.throws(() => traceFloatTarget(sparse, target), /0 或 1/);
});

test('leaves inputs untouched, returns detached spans, and reads only the selected line', () => {
  const cells = Object.freeze([1, 1, 0, 1, 1, 1]);
  const model = Object.freeze({columns: 6, rows: 1, cells});
  const target = Object.freeze({axis: 'weft', line: 0, start: 1, length: 4, value: 1});
  const before = JSON.stringify({model, target});
  const result = traceFloatTarget(model, target);
  result.segments[0].start = 99;
  result.segments.push({});
  assert.equal(JSON.stringify({model, target}), before);
  assert.deepEqual(traceFloatTarget(model, target), {segments: [
    {axis: 'weft', line: 0, start: 0, length: 2, value: 1},
    {axis: 'weft', line: 0, start: 3, length: 3, value: 1},
  ], longest: 3});
  for (const axis of ['warp', 'weft']) {
    const local = draftLine([0, 1, 1, 0], axis);
    Object.defineProperty(local.cells, '0', {get() { throw new Error('unrelated cell read'); }});
    assert.deepEqual(traceFloatTarget(local, {axis, line: 1, start: 1, length: 2, value: 1}),
      {segments: [{axis, line: 1, start: 1, length: 2, value: 1}], longest: 2});
  }
});
