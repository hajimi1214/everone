import assert from 'node:assert/strict';
import test from 'node:test';
import {findMotifMatches} from '../public/floatkeeper/motif-matches.mjs';
import {readWifColors} from '../public/floatkeeper/source-colors.mjs';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';

function naiveMatches(model, region, colors = null) {
  const height = region.endRow - region.startRow + 1;
  const width = region.endColumn - region.startColumn + 1;
  const matches = [];
  for (let startRow = 0; startRow + height <= model.rows; startRow += 1) {
    for (let startColumn = 0; startColumn + width <= model.columns; startColumn += 1) {
      let same = true;
      for (let row = 0; row < height && same; row += 1) {
        if (colors && !colors.weft[startRow + row].every((channel, index) =>
          channel === colors.weft[region.startRow + row][index])) { same = false; break; }
        for (let column = 0; column < width; column += 1) {
          if (colors && !colors.warp[startColumn + column].every((channel, index) =>
            channel === colors.warp[region.startColumn + column][index])) { same = false; break; }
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
    assert.equal(result.includeColors, false);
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
  for (const invalid of [null, [], Object.create(model), {...model, columns: 0}, {...model, rows: 1025},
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

function uniformColors(columns, rows, rgb = [0, 128, 255]) {
  return {complete: true, warp: Array.from({length: columns}, () => [...rgb]),
    weft: Array.from({length: rows}, () => [...rgb])};
}

test('binary defaults and explicit false ignore colors without changing binary accounting', () => {
  const model = {columns: 4, rows: 3, cells: Array(12).fill(0)};
  const region = {startRow: 1, endRow: 2, startColumn: 1, endColumn: 2};
  let invoked = false;
  const colors = {};
  Object.defineProperty(colors, 'complete', {get() { invoked = true; throw new Error('not read'); }});
  const result = findMotifMatches(model, region);
  assert.equal(result.includeColors, false);
  assert.deepEqual(findMotifMatches(model, region, {colors}), result);
  assert.deepEqual(findMotifMatches(model, region, {includeColors: false, colors}), result);
  assert.equal(invoked, false);
  for (const includeColors of [null, 0, 1, 'false', 'true', {}, [], new Boolean(false), 0n]) {
    assert.throws(() => findMotifMatches(model, region, {includeColors}), TypeError);
  }
});

test('matching full RGB repeats narrow binary candidates without replacing binary equality', () => {
  const model = {columns: 6, rows: 6, cells: Array.from({length: 36}, (_unused, index) =>
    (Math.floor(index / 6) + index % 6) % 2)};
  const region = {startRow: 0, endRow: 1, startColumn: 0, endColumn: 1};
  const red = [255, 0, 0];
  const green = [0, 255, 0];
  const blue = [0, 0, 255];
  const colors = {complete: true, warp: [red, green, red, green, red, blue],
    weft: [blue, green, blue, green, red, green]};
  const binary = findMotifMatches(model, region);
  const result = findMotifMatches(model, region, {includeColors: true, colors});
  assert.equal(binary.totalMatches, 13);
  assert.equal(result.includeColors, true);
  assert.equal(result.totalMatches, 4);
  assert.deepEqual(result.matches, [region, {...region, startColumn: 2, endColumn: 3},
    {...region, startRow: 2, endRow: 3}, {startRow: 2, endRow: 3, startColumn: 2, endColumn: 3}]);
  assert.deepEqual(result.matches, naiveMatches(model, region, colors));
  const changed = {...model, cells: [...model.cells]};
  changed.cells[2] = 1 - changed.cells[2];
  const changedResult = findMotifMatches(changed, region, {includeColors: true, colors});
  assert.equal(changedResult.totalMatches, 3);
  assert.deepEqual(changedResult.matches, naiveMatches(changed, region, colors));
});

test('RGB equality checks all three channels and both thread directions including hidden threads', () => {
  const model = {columns: 2, rows: 2, cells: Array(4).fill(0)};
  const region = {startRow: 0, endRow: 0, startColumn: 0, endColumn: 0};
  for (const direction of ['warp', 'weft']) {
    for (let channel = 0; channel < 3; channel += 1) {
      const colors = uniformColors(2, 2, [127, 127, 127]);
      colors[direction][1][channel] += 1;
      const result = findMotifMatches(model, region, {includeColors: true, colors});
      assert.equal(result.totalMatches, 2);
      assert.deepEqual(result.matches, naiveMatches(model, region, colors));
    }
  }
  const colors = {complete: true, warp: [[0, 0, 0], [255, 255, 255]],
    weft: [[255, 255, 255], [0, 0, 0]]};
  assert.deepEqual(findMotifMatches(model, region, {includeColors: true, colors}).matches, [region]);
});

test('identical RGB multisets in a different warp or weft order are not color matches', () => {
  const model = {columns: 4, rows: 4, cells: Array(16).fill(1)};
  const region = {startRow: 0, endRow: 1, startColumn: 0, endColumn: 1};
  const colors = {complete: true, warp: [[1, 2, 3], [4, 5, 6], [4, 5, 6], [1, 2, 3]],
    weft: [[7, 8, 9], [10, 11, 12], [10, 11, 12], [7, 8, 9]]};
  assert.equal(findMotifMatches(model, region).totalMatches, 9);
  assert.deepEqual(findMotifMatches(model, region, {includeColors: true, colors}).matches, [region]);
});

test('vertical KMP follows color tokens across repeated prefixes and retains overlaps', () => {
  const model = {columns: 4, rows: 8, cells: Array(32).fill(0)};
  const region = {startRow: 0, endRow: 2, startColumn: 0, endColumn: 1};
  const black = [0, 0, 0];
  const white = [255, 255, 255];
  const colors = {complete: true, warp: [black, white, black, white],
    weft: [black, black, white, black, black, black, white, black]};
  const result = findMotifMatches(model, region, {includeColors: true, colors});
  assert.deepEqual(result.matches, [region, {...region, startColumn: 2, endColumn: 3},
    {...region, startRow: 4, endRow: 6}, {startRow: 4, endRow: 6, startColumn: 2, endColumn: 3}]);
  const repeated = uniformColors(4, 8);
  assert.deepEqual(findMotifMatches(model, region, {includeColors: true, colors: repeated}).matches,
    naiveMatches(model, region, repeated));
});

test('readWifColors records compare normalized RGB rather than palette IDs or source-range values', () => {
  const source = [
    '[WIF]\nVersion=1.1',
    '[CONTENTS]\nWEAVING=yes\nWARP=yes\nWEFT=yes\nTHREADING=yes\nLIFTPLAN=yes\nCOLOR PALETTE=yes\nCOLOR TABLE=yes\nWARP COLORS=yes',
    '[WEAVING]\nShafts=1\nTreadles=0\nRising Shed=yes',
    '[WARP]\nThreads=4\nColor=1',
    '[WEFT]\nThreads=2\nColor=2',
    '[THREADING]\n1=1\n2=1\n3=1\n4=1',
    '[LIFTPLAN]\n1=1\n2=1',
    '[COLOR PALETTE]\nEntries=3\nRange=0,65535',
    '[COLOR TABLE]\n1=0,32768,65535\n2=0,32800,65535\n3=65535,32768,0',
    '[WARP COLORS]\n2=2\n4=3'
  ].join('\n');
  const model = parseWholeWif(source);
  const colors = readWifColors(source);
  assert.equal(colors.complete, true);
  assert.deepEqual(colors.warp.slice(0, 3), Array.from({length: 3}, () => [0, 128, 255]));
  const region = {startRow: 0, endRow: 0, startColumn: 0, endColumn: 0};
  const result = findMotifMatches(model, region, {includeColors: true, colors});
  assert.equal(result.totalMatches, 6);
  assert.deepEqual(result.matches, naiveMatches(model, region, colors));
  const unknown = readWifColors(source.replace('[WEFT]\nThreads=2\nColor=2', '[WEFT]\nThreads=2'));
  assert.equal(unknown.complete, false);
  assert.throws(() => findMotifMatches(model, region, {includeColors: true, colors: unknown}), TypeError);
  assert.throws(() => findMotifMatches(model, region, {includeColors: true, colors: {...unknown, complete: true}}), TypeError);
});

test('color mode fails closed on incomplete, missing, sparse or malformed color records', () => {
  const model = {columns: 3, rows: 3, cells: Array(9).fill(0)};
  const region = {startRow: 0, endRow: 0, startColumn: 0, endColumn: 0};
  const valid = uniformColors(3, 3);
  const invalidRecords = [null, undefined, false, [], new Date(), Object.create(null), Object.create(valid), {},
    {...valid, complete: false}, {...valid, complete: 1}, {...valid, complete: 'true'}];
  for (const key of ['complete', 'warp', 'weft']) {
    const missing = {...valid};
    delete missing[key];
    invalidRecords.push(missing);
    const hidden = {...valid};
    Object.defineProperty(hidden, key, {enumerable: false});
    invalidRecords.push(hidden);
  }
  for (const colors of invalidRecords) {
    assert.throws(() => findMotifMatches(model, region, {includeColors: true, colors}), TypeError);
  }
  for (const direction of ['warp', 'weft']) {
    const extra = [...valid[direction]]; extra.extra = true;
    const symbol = [...valid[direction]]; symbol[Symbol('extra')] = true;
    const hidden = [...valid[direction]]; Object.defineProperty(hidden, '2', {enumerable: false});
    const inherited = Object.setPrototypeOf([...valid[direction]], {});
    for (const values of [null, {}, new Uint32Array(3), new Array(3), [], valid[direction].slice(0, 2),
      [...valid[direction], [0, 0, 0]], [...valid[direction].slice(0, 2), null],
      [...valid[direction].slice(0, 2), undefined], extra, symbol, hidden, inherited]) {
      assert.throws(() => findMotifMatches(model, region, {includeColors: true, colors: {...valid, [direction]: values}}), TypeError);
    }
    const extraRgb = [0, 0, 0]; extraRgb.extra = true;
    const symbolRgb = [0, 0, 0]; symbolRgb[Symbol('extra')] = true;
    const hiddenRgb = [0, 0, 0]; Object.defineProperty(hiddenRgb, '2', {enumerable: false});
    const inheritedRgb = Object.setPrototypeOf([0, 0, 0], {});
    for (const rgb of [null, undefined, 0, {}, [], [0, 0], [0, 0, 0, 0], new Array(3),
      new Uint8Array(3), extraRgb, symbolRgb, hiddenRgb, inheritedRgb]) {
      const colors = uniformColors(3, 3);
      colors[direction][2] = rgb;
      assert.throws(() => findMotifMatches(model, region, {includeColors: true, colors}), TypeError);
    }
    for (let channel = 0; channel < 3; channel += 1) {
      for (const value of [-1, 256, 1.5, NaN, Infinity, '0', null, undefined, false, 0n, {}, new Number(0)]) {
        const colors = uniformColors(3, 3);
        colors[direction][2][channel] = value;
        assert.throws(() => findMotifMatches(model, region, {includeColors: true, colors}), TypeError);
      }
    }
  }
});

test('color field, thread and RGB accessors are rejected without invoking them', () => {
  const model = {columns: 3, rows: 3, cells: Array(9).fill(0)};
  const region = {startRow: 0, endRow: 0, startColumn: 0, endColumn: 0};
  let invoked = false;
  const descriptor = {enumerable: true, get() { invoked = true; throw new Error('accessor executed'); }};
  for (const key of ['complete', 'warp', 'weft']) {
    const colors = uniformColors(3, 3);
    Object.defineProperty(colors, key, descriptor);
    assert.throws(() => findMotifMatches(model, region, {includeColors: true, colors}), /访问器/u);
  }
  for (const direction of ['warp', 'weft']) {
    for (let index = 0; index < 3; index += 1) {
      const colors = uniformColors(3, 3);
      Object.defineProperty(colors[direction], String(index), descriptor);
      assert.throws(() => findMotifMatches(model, region, {includeColors: true, colors}), /访问器/u);
      for (let channel = 0; channel < 3; channel += 1) {
        const colors = uniformColors(3, 3);
        Object.defineProperty(colors[direction][index], String(channel), descriptor);
        assert.throws(() => findMotifMatches(model, region, {includeColors: true, colors}), /访问器/u);
      }
    }
  }
  assert.equal(invoked, false);
});

test('color matching agrees with exhaustive binary grids and independent randomized RGB enumeration', () => {
  function check(model, region, colors) {
    const expected = naiveMatches(model, region, colors);
    const result = findMotifMatches(model, region, {includeColors: true, colors});
    assert.deepEqual(result.matches, expected);
    assert.deepEqual(result.region, region);
    assert.equal(result.totalMatches, expected.length);
    assert.equal(result.includeColors, true);
    assert.equal(result.truncated, false);
  }
  const colors = {complete: true, warp: [[0, 1, 255], [255, 1, 0], [0, 1, 255]],
    weft: [[0, 0, 0], [255, 255, 255]]};
  for (let bits = 0; bits < 64; bits += 1) {
    const model = {columns: 3, rows: 2, cells: Array.from({length: 6}, (_unused, index) => (bits >> index) & 1)};
    for (let startRow = 0; startRow < 2; startRow += 1) for (let endRow = startRow; endRow < 2; endRow += 1) {
      for (let startColumn = 0; startColumn < 3; startColumn += 1) for (let endColumn = startColumn; endColumn < 3; endColumn += 1) {
        check(model, {startRow, endRow, startColumn, endColumn}, colors);
      }
    }
  }
  let seed = 0x517cc1b7;
  const next = maximum => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % maximum; };
  const palette = [[0, 0, 0], [255, 255, 255], [1, 127, 254], [1, 128, 254], [254, 127, 1]];
  for (let trial = 0; trial < 200; trial += 1) {
    const columns = 1 + next(9);
    const rows = 1 + next(12);
    const model = {columns, rows, cells: Array.from({length: columns * rows}, () => Number(next(5) < 3))};
    const startRow = next(rows);
    const startColumn = next(columns);
    const region = {startRow, endRow: startRow + next(rows - startRow),
      startColumn, endColumn: startColumn + next(columns - startColumn)};
    const colors = {complete: true, warp: Array.from({length: columns}, () => [...palette[next(palette.length)]]),
      weft: Array.from({length: rows}, () => [...palette[next(palette.length)]])};
    check(model, region, colors);
    check(model, region, uniformColors(columns, rows, palette[next(palette.length)]));
  }
});

test('color validation, packing, scans and lookups share an exact bounded budget without partial results', () => {
  const model = Object.freeze({columns: 24, rows: 24, cells: Object.freeze(Array(576).fill(1))});
  const region = Object.freeze({startRow: 12, endRow: 12, startColumn: 12, endColumn: 12});
  const colors = uniformColors(24, 24);
  for (const direction of ['warp', 'weft']) {
    colors[direction].forEach(Object.freeze);
    Object.freeze(colors[direction]);
  }
  Object.freeze(colors);
  const options = Object.freeze({includeColors: true, colors, maxMatches: 3});
  const snapshot = structuredClone({model, region, options});
  const result = findMotifMatches(model, region, options);
  const binary = findMotifMatches(model, region, {maxMatches: 3});
  assert.ok(result.operations > binary.operations);
  assert.equal(result.totalMatches, 576);
  assert.equal(result.matches.length, 3);
  assert.equal(result.truncated, true);
  assert.deepEqual(findMotifMatches(model, region, {...options, workBudget: result.operations}), result);
  for (const workBudget of [0, 1, model.cells.length * 5 + 20, binary.operations, result.operations - 1]) {
    let partial = null;
    assert.throws(() => { partial = findMotifMatches(model, region, {...options, workBudget}); },
      error => error instanceof RangeError && error.code === 'WORK_BUDGET_EXCEEDED');
    assert.equal(partial, null);
  }
  assert.deepEqual({model, region, options}, snapshot);
  assert.deepEqual(result.matches, naiveMatches(model, region, colors).slice(0, 3));
  result.region.startRow = 0;
  result.matches[0].startColumn = 20;
  assert.deepEqual({model, region, options}, snapshot);
});

test('color BigInt windows stay exact beyond 53 bits without rechecking every cell in each window', () => {
  const model = {columns: 512, rows: 1, cells: Array(512).fill(0)};
  const colors = uniformColors(512, 1, [0, 0, 0]);
  colors.warp[255] = [0, 0, 1];
  colors.warp[256] = [1, 0, 0];
  const region = {startRow: 0, endRow: 0, startColumn: 0, endColumn: 255};
  const result = findMotifMatches(model, region, {includeColors: true, colors});
  assert.equal(findMotifMatches(model, region).totalMatches, 257);
  assert.deepEqual(result.matches, [region]);
  assert.ok(result.operations <= 8000000);
});

test('same-color full 512 by 512 grids fit the default budget at single-cell and maximum window widths', () => {
  const model = {columns: 512, rows: 512, cells: Array(512 * 512).fill(0)};
  const colors = uniformColors(512, 512);
  const single = findMotifMatches(model, {startRow: 511, endRow: 511, startColumn: 511, endColumn: 511},
    {includeColors: true, colors});
  assert.equal(single.includeColors, true);
  assert.equal(single.totalMatches, 512 * 512);
  assert.equal(single.matches.length, 512);
  assert.equal(single.truncated, true);
  assert.ok(single.operations <= 8000000);
  const wide = findMotifMatches(model, {startRow: 0, endRow: 255, startColumn: 0, endColumn: 510},
    {includeColors: true, colors});
  assert.equal(wide.totalMatches, 514);
  assert.equal(wide.truncated, true);
  assert.ok(wide.operations <= 8000000);
  const whole = {startRow: 0, endRow: 511, startColumn: 0, endColumn: 511};
  const full = findMotifMatches(model, whole, {includeColors: true, colors});
  assert.deepEqual(full.matches, [whole]);
  assert.equal(full.totalMatches, 1);
  assert.ok(full.operations <= 8000000);
});
