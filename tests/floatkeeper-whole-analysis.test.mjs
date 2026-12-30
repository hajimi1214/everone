import assert from 'node:assert/strict';
import test from 'node:test';
import {compareWholeDraft, compareWholeDraftProfile, scanWholeDraft, scanWholeDraftProfile} from '../public/floatkeeper/whole-analysis.mjs';

function draft(columns, rows, values) {
  return {columns, rows, cells: values.flat()};
}

function plainWeave(columns, rows) {
  return draft(columns, rows, Array.from({length: rows}, (_unused, row) =>
    Array.from({length: columns}, (_unused, column) => (row + column) % 2)));
}

function weave192WithLocatedRuns() {
  const source = plainWeave(192, 192);
  for (let column = 50; column < 56; column += 1) source.cells[73 * 192 + column] = 0;
  source.cells[73 * 192 + 49] = 1;
  source.cells[73 * 192 + 56] = 1;
  for (let row = 100; row < 105; row += 1) source.cells[row * 192 + 128] = 1;
  source.cells[99 * 192 + 128] = 0;
  source.cells[105 * 192 + 128] = 0;
  return source;
}

test('FWA-01: finite scans use open selvedges and report maximal spans on both axes', () => {
  const source = draft(5, 4, [
    [1, 1, 1, 0, 0],
    [0, 1, 1, 1, 0],
    [0, 1, 0, 1, 0],
    [1, 0, 0, 0, 1],
  ]);
  const result = scanWholeDraft(source, 2);
  assert.deepEqual(result.violations, [
    {axis: 'warp', line: 1, start: 0, length: 3, value: 1},
    {axis: 'warp', line: 4, start: 0, length: 3, value: 0},
    {axis: 'weft', line: 0, start: 0, length: 3, value: 1},
    {axis: 'weft', line: 1, start: 1, length: 3, value: 1},
    {axis: 'weft', line: 3, start: 1, length: 3, value: 0},
  ]);
  assert.deepEqual({longestWarp: result.longestWarp, longestWeft: result.longestWeft,
    violatingCellCount: result.violatingCellCount, violationCount: result.violationCount, valid: result.valid},
  {longestWarp: 3, longestWeft: 3, violatingCellCount: 13, violationCount: 5, valid: false});
});

test('FWA-02: periodic scans join boundary spans once and mark uniform threads unbounded', () => {
  const source = draft(5, 4, [
    [0, 1, 0, 0, 0],
    [1, 0, 1, 0, 0],
    [1, 0, 0, 0, 0],
    [0, 1, 0, 1, 0],
  ]);
  const result = scanWholeDraft(source, 2, {periodic: true});
  assert.deepEqual(result.violations, [
    {axis: 'warp', line: 2, start: 2, length: 3, value: 0},
    {axis: 'warp', line: 3, start: 0, length: 3, value: 0},
    {axis: 'warp', line: 4, start: 0, length: 4, value: 0, unbounded: true},
    {axis: 'weft', line: 0, start: 2, length: 4, value: 0},
    {axis: 'weft', line: 2, start: 1, length: 4, value: 0},
  ]);
  assert.deepEqual({longestWarp: result.longestWarp, longestWeft: result.longestWeft,
    violationCount: result.violationCount, violatingCellCount: result.violatingCellCount},
  {longestWarp: null, longestWeft: 4, violationCount: 5, violatingCellCount: 12});
  assert.equal(scanWholeDraft(draft(4, 1, [[1, 0, 1, 0]]), 1, {periodic: true}).violatingCellCount, 0);
});

test('FWA-03: the full 192×192 diagnostic exposes source-row and source-end run witnesses', () => {
  const source = weave192WithLocatedRuns();
  const result = scanWholeDraft(source, 4);
  assert.equal(source.columns, 192);
  assert.equal(source.rows, 192);
  assert.deepEqual(result.violations, [
    {axis: 'warp', line: 128, start: 100, length: 5, value: 1},
    {axis: 'weft', line: 73, start: 50, length: 6, value: 0},
  ]);
  assert.deepEqual({longestWarp: result.longestWarp, longestWeft: result.longestWeft,
    violatingCellCount: result.violatingCellCount, violationCount: result.violationCount},
  {longestWarp: 5, longestWeft: 6, violatingCellCount: 11, violationCount: 2});
});

test('FWA-04: compare reports shared-axis change counts and optionally exact changed row indices', () => {
  const before = plainWeave(4, 4);
  const after = {columns: 4, rows: 4, cells: [...before.cells]};
  after.cells[1 * 4 + 2] = 1 - after.cells[1 * 4 + 2];
  after.cells[3 * 4 + 0] = 1 - after.cells[3 * 4 + 0];
  const result = compareWholeDraft(before, after, 1, {includeChangedRows: true});
  assert.deepEqual({changedRowCount: result.changedRowCount, changedCellCount: result.changedCellCount,
    changedRowIndices: result.changedRowIndices}, {changedRowCount: 2, changedCellCount: 2, changedRowIndices: [1, 3]});
  assert.deepEqual(result.before, scanWholeDraft(before, 1));
  assert.deepEqual(result.after, scanWholeDraft(after, 1));
  assert.deepEqual({changedRowCount: compareWholeDraft(before, after, 1).changedRowCount,
    exposesIndices: Object.hasOwn(compareWholeDraft(before, after, 1), 'changedRowIndices')},
  {changedRowCount: 2, exposesIndices: false});
});

test('FWA-05: scans a 1024×1024 uniform weave in both axes without the editor size cap', () => {
  const source = {columns: 1024, rows: 1024, cells: Array(1024 * 1024).fill(1)};
  const result = scanWholeDraft(source, 16, {periodic: true});
  assert.deepEqual({columns: result.columns, rows: result.rows, periodic: result.periodic,
    longestWarp: result.longestWarp, longestWeft: result.longestWeft, violationCount: result.violationCount,
    violatingCellCount: result.violatingCellCount, valid: result.valid},
  {columns: 1024, rows: 1024, periodic: true, longestWarp: null, longestWeft: null,
    violationCount: 2048, violatingCellCount: 1024 * 1024, valid: false});
  assert.ok(result.violations.every(violation => violation.unbounded && violation.length === 1024));
});

test('FWA-06: rejects malformed lines, limits and comparisons without mutating caller grids', () => {
  const before = plainWeave(4, 4);
  const original = JSON.stringify(before);
  assert.throws(() => scanWholeDraft({...before, cells: before.cells.slice(1)}, 2), /长度为 16/);
  assert.throws(() => scanWholeDraft({...before, cells: before.cells.map((value, index) => index ? value : 2)}, 2), /必须为 0 或 1/);
  assert.throws(() => scanWholeDraft(before, 0), /正安全整数/);
  assert.throws(() => scanWholeDraft(before, 2, {periodic: 1}), /必须是布尔值/);
  assert.throws(() => compareWholeDraft(before, plainWeave(5, 4), 2), /行列数必须相同/);
  assert.equal(JSON.stringify(before), original);
});

test('FWA-07: four-class threshold profiles label warp/weft face and back runs without changing symmetric scans', () => {
  const source = draft(4, 4, [[1, 1, 0, 0], [1, 1, 0, 0], [0, 0, 1, 1], [0, 0, 1, 1]]);
  const profile = {warpFace: 1, warpBack: 1, weftFace: 1, weftBack: 1};
  const result = scanWholeDraftProfile(source, profile);
  assert.deepEqual(result.limits, profile);
  assert.deepEqual(new Set(result.violations.map(span => span.profileKey)),
    new Set(['warpFace', 'warpBack', 'weftFace', 'weftBack']));
  assert.ok(result.violations.every(span => span.limit === 1));
  const changed = {...source, cells: [...source.cells]}; changed.cells[0] = 0;
  const comparison = compareWholeDraftProfile(source, changed, profile, {includeChangedRows: true});
  assert.deepEqual(comparison.changedRowIndices, [0]);
  assert.deepEqual(comparison.limits, profile);
  assert.equal(scanWholeDraft(source, 1).violations.some(span => Object.hasOwn(span, 'profileKey')), false);
});
