import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {findDrawdownRepeats, scanWarpRepeatSeam, scanWeftRepeatSeams} from '../public/floatkeeper/repeat-seam.mjs';
import { parseWholeWif as parseFixture } from '../public/floatkeeper/whole-wif.mjs';

function fromColumns(traces) {
  const rows = traces[0].length;
  const columns = traces.length;
  const cells = Array.from({length: rows}, (_, row) => traces.map(trace => Number(trace[row]))).flat();
  return {rows, columns, cells};
}

function fromRows(lines) {
  const columns = lines[0].length;
  return {rows: lines.length, columns, cells: lines.flatMap(line => [...line].map(Number))};
}

test('finds the shortest anchored repeat on each axis with matching incomplete tails', () => {
  const draft = fromRows(['0110110', '1001001', '0110110', '1001001', '0110110']);
  assert.deepEqual(findDrawdownRepeats(draft), {
    picks: {period: 2, fullCopies: 2, remainder: 1},
    ends: {period: 3, fullCopies: 2, remainder: 1},
  });
  assert.deepEqual(findDrawdownRepeats(draft, 3), {picks: null, ends: null});
  const brokenTail = fromRows(['0110110', '1001001', '0110110', '1001001', '0110111']);
  assert.deepEqual(findDrawdownRepeats(brokenTail), {picks: null, ends: null});
});

test('identifies only the supported axes of the public binary drawdowns', () => {
  const examples = [
    ['pankratz-herringbone', [4, 6], [16, 3]],
    ['atwater-turkey-foot', [4, 6], null],
    ['weavedraft-diamond-liftplan', [6, 4], [6, 5]],
  ];
  for (const [file, picks, ends] of examples) {
    const url = new URL('../public/floatkeeper/samples/' + file + '.wif', import.meta.url);
    const {rows, columns, cells} = parseFixture(readFileSync(url, 'utf8'));
    const axis = values => values && {period: values[0], fullCopies: values[1], remainder: 0};
    assert.deepEqual(findDrawdownRepeats({rows, columns, cells}), {picks: axis(picks), ends: axis(ends)}, file);
  }
});

test('scans only the selected warp seam with independent face and back limits', () => {
  const selected = ['1111111', '1001111', '0111100', '1010111', '1101010', '1100011', '1000001', '0011100', '1101001'];
  const draft = Object.freeze(fromColumns(selected.map((trace, column) => (column % 2 ? '1' : '0') + trace + '1')));
  Object.freeze(draft.cells);
  const options = Object.freeze({firstRow: 1, lastRow: 7, warpFace: 3, warpBack: 2});
  assert.deepEqual(scanWarpRepeatSeam(draft, options), {
    ...options, counts: {warpFace: 4, warpBack: 2}, unboundedCount: 1, hiddenCount: 4,
    violations: [
      {column: 0, value: 1, limit: 3, tailLength: 7, headLength: 7, length: null, unbounded: true, hidden: false},
      {column: 1, value: 1, limit: 3, tailLength: 4, headLength: 1, length: 5, unbounded: false, hidden: false},
      {column: 2, value: 0, limit: 2, tailLength: 2, headLength: 1, length: 3, unbounded: false, hidden: true},
      {column: 3, value: 1, limit: 3, tailLength: 3, headLength: 1, length: 4, unbounded: false, hidden: true},
      {column: 5, value: 1, limit: 3, tailLength: 2, headLength: 2, length: 4, unbounded: false, hidden: true},
      {column: 7, value: 0, limit: 2, tailLength: 2, headLength: 2, length: 4, unbounded: false, hidden: true},
    ],
  });
});

test('a single selected pick is unbounded on every end even at the maximum limit', () => {
  const options = {firstRow: 1, lastRow: 1, warpFace: 64, warpBack: 1};
  assert.deepEqual(scanWarpRepeatSeam(fromColumns(['010', '101']), options), {
    ...options, counts: {warpFace: 1, warpBack: 1}, unboundedCount: 2, hiddenCount: 0,
    violations: [
      {column: 0, value: 1, limit: 64, tailLength: 1, headLength: 1, length: null, unbounded: true, hidden: false},
      {column: 1, value: 0, limit: 1, tailLength: 1, headLength: 1, length: null, unbounded: true, hidden: false},
    ],
  });
});

test('scans every complete repeated warp block and preserves pick and source-end witnesses', () => {
  const draft = fromRows(['011001100110', '001000100010', '111111111111']);
  const result = scanWeftRepeatSeams(draft, {firstColumn: 0, lastColumn: 3, weftFace: 1, weftBack: 1});
  assert.deepEqual(result.boundaries, [4, 8]);
  assert.deepEqual(result.counts, {weftFace: 4, weftBack: 2});
  assert.equal(result.hiddenCount, 2);
  assert.equal(result.unboundedCount, 2);
  assert.deepEqual(result.violations.map(({line, boundary, value, length, unbounded}) =>
    [line, boundary, value, length, unbounded]), [
    [0, 4, 0, 2, false], [1, 4, 0, 3, false], [2, 4, 1, null, true],
    [0, 8, 0, 2, false], [1, 8, 0, 3, false], [2, 8, 1, null, true],
  ]);
});

test('warp-block scans do not infer an incomplete neighboring repeat or omit source dimensions', () => {
  const draft = fromRows(['0110011001']);
  const result = scanWeftRepeatSeams(draft, {firstColumn: 0, lastColumn: 3, weftFace: 1, weftBack: 1});
  assert.deepEqual(result.boundaries, [4]);
  assert.equal(result.violations[0].boundary, 4);
  for (const [key, value] of [['firstColumn', -1], ['lastColumn', 10], ['weftFace', 0], ['weftBack', 65]]) {
    assert.throws(() => scanWeftRepeatSeams(draft, {firstColumn: 0, lastColumn: 3,
      weftFace: 1, weftBack: 1, [key]: value}), RangeError);
  }
});

test('warp-block rejects an oversized witness list instead of silently truncating it', () => {
  const line = '1'.repeat(1024);
  const draft = fromRows(Array.from({length: 20}, () => line));
  assert.throws(() => scanWeftRepeatSeams(draft, {
    firstColumn: 0, lastColumn: 0, weftFace: 1, weftBack: 1,
  }), /超过 20,000 条定位项/u);
});

test('accepts the full WIF dimension boundary and keeps original row and column indices', () => {
  const rows = 1024;
  const columns = 1024;
  const cells = Array.from({length: rows * columns}, (_, index) => Math.floor(index / columns) % 2);
  cells[cells.length - 1] = 0;
  const result = scanWarpRepeatSeam({rows, columns, cells}, {
    firstRow: 1022, lastRow: 1023, warpFace: 64, warpBack: 1,
  });
  assert.deepEqual(result.violations, [
    {column: 1023, value: 0, limit: 1, tailLength: 2, headLength: 2, length: null, unbounded: true, hidden: false},
  ]);
});

test('rejects invalid draft dimensions, bounds, limits and cells anywhere in the full draft', () => {
  const draft = fromColumns(['01', '10']);
  const options = {firstRow: 1, lastRow: 1, warpFace: 1, warpBack: 64};
  assert.throws(() => scanWarpRepeatSeam(null, options), TypeError);
  assert.throws(() => scanWarpRepeatSeam(draft), TypeError);
  for (const [key, value] of [['rows', 0], ['rows', 1025], ['columns', 1025], ['columns', '2']]) {
    assert.throws(() => scanWarpRepeatSeam({...draft, [key]: value}, options), RangeError);
  }
  for (const [key, value] of [
    ['firstRow', -1], ['firstRow', 1.5], ['firstRow', 2], ['lastRow', 0], ['lastRow', 2],
    ['warpFace', 0], ['warpFace', undefined], ['warpBack', 65], ['warpBack', '4'],
  ]) {
    assert.throws(() => scanWarpRepeatSeam(draft, {...options, [key]: value}), RangeError);
  }
  const sparse = draft.cells.slice();
  delete sparse[0];
  const accessor = draft.cells.slice();
  Object.defineProperty(accessor, 0, {get: () => 0});
  for (const cells of [[0, 1, 1], [0, 1, 1, 0, 1], sparse, accessor, [2, 1, 1, 0], [false, 1, 1, 0], ['0', 1, 1, 0]]) {
    assert.throws(() => scanWarpRepeatSeam({...draft, cells}, options), TypeError);
  }
});

test('matches seam counts on the bundled rising, sinking and native liftplan WIF examples', () => {
  const cases = [
    {file: 'pankratz-herringbone', segment: [0, 23], limits: [2, 2], expected: [0, 0, 0, 0]},
    {file: 'pankratz-herringbone', segment: [2, 7], limits: [2, 3], expected: [12, 12, 24, 0]},
    {file: 'atwater-turkey-foot', segment: [0, 23], limits: [1, 1], expected: [6, 6, 12, 0]},
    {file: 'weavedraft-diamond-liftplan', segment: [0, 23], limits: [2, 2], expected: [10, 5, 15, 0]},
    {file: 'weavedraft-diamond-liftplan', segment: [0, 1], limits: [2, 1], expected: [10, 5, 0, 15]},
  ];
  for (const {file, segment: [firstRow, lastRow], limits: [warpFace, warpBack], expected} of cases) {
    const url = new URL('../public/floatkeeper/samples/' + file + '.wif', import.meta.url);
    const {rows, columns, cells} = parseFixture(readFileSync(url, 'utf8'));
    const {counts, hiddenCount, unboundedCount, violations} = scanWarpRepeatSeam({rows, columns, cells}, {
      firstRow, lastRow, warpFace, warpBack,
    });
    const label = file + ': ' + firstRow + '–' + lastRow;
    assert.deepEqual([counts.warpFace, counts.warpBack, hiddenCount, unboundedCount], expected, label);
    assert.equal(violations.length, expected[0] + expected[1], label);
  }
});
