import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWeavingWif } from '../public/floatkeeper/wif.mjs';

const threadingUnit = [4, 2, 7, 2];
const sourceTies = [[9, 4], [2], [7], [4, 7], [4], [8], []];
const unitRows = [
  [1, 0, 0, 0],
  [0, 1, 1, 1],
  [0, 0, 0, 0],
  [1, 1, 1, 1]
];
const pickUnit = [[1], [2, 3], [7], [1, 2, 3]];

function indexed(values) {
  return values.map((value, index) =>
    `${index + 1}=${Array.isArray(value) ? value.join(',') || '0' : value}`).join('\n');
}

function makeWif({ columns = 24, rows = 24, representation = 'both', risingShed = true,
  shafts = 9, ties = sourceTies,
  threading = Array.from({ length: columns }, (_, column) => threadingUnit[column % 4]),
  picks = Array.from({ length: rows }, (_, row) => row > 0 && row % 4 === 0 ? [5] : pickUnit[row % 4]),
  sections = {} } = {}) {
  const bodies = {
    WEAVING: `Shafts=${shafts}\nTreadles=${representation === 'liftplan' ? 0 : ties.length}\nRising Shed=${risingShed}`,
    WARP: `Threads=${columns}`,
    WEFT: `Threads=${rows}`,
    THREADING: indexed(threading),
    ...(representation !== 'liftplan' ? { TIEUP: indexed(ties), TREADLING: indexed(picks) } : {}),
    ...(representation !== 'tieup' ? { LIFTPLAN: indexed(picks.map(selection =>
      [...new Set(selection.flatMap(treadle => ties[treadle - 1]))])) } : {}),
    ...sections
  };
  return ['[WIF]', 'Version=1.1', '', '[CONTENTS]',
    ...Object.keys(bodies).map(name => `${name}=true`), '',
    ...Object.entries(bodies).flatMap(([name, body]) => [`[${name}]`, body, ''])].join('\n');
}

function assertTiledCells(result, columns, rows, pattern, risingShed = true) {
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const expected = pattern[row % pattern.length][column % pattern[0].length];
      const actual = result.draft.cells[(row % result.draft.rows) * result.draft.columns
        + column % result.draft.columns];
      assert.equal(actual, risingShed ? expected : 1 - expected, `crossing ${column + 1},${row + 1}`);
    }
  }
}

for (const representation of ['tieup', 'liftplan', 'both']) {
  for (const risingShed of [true, false]) {
    test(`24 by 24 ${representation}, rising=${risingShed}: explicit reduction preserves every crossing and source label`, () => {
      const text = makeWif({ representation, risingShed });
      assert.throws(() => parseWeavingWif(text), /4 至 16/);
      assert.throws(() => parseWeavingWif(text, { reduceRepeats: false }), /4 至 16/);
      const result = parseWeavingWif(text, { reduceRepeats: true });
      assert.deepEqual(result.repeat, { sourceColumns: 24, sourceRows: 24, columns: 4, rows: 4,
        columnCopies: 6, rowCopies: 6 });
      assert.deepEqual(result.draft, { schemaVersion: 1, columns: 4, rows: 4, maxFloat: 2,
        cells: unitRows.flat().map(value => risingShed ? value : 1 - value), locked: Array(16).fill(false) });
      assert.deepEqual(result.threading, [1, 2, 3, 2]);
      assert.deepEqual(result.fixedTieup, representation === 'liftplan' ? null
        : { shafts: 9, risingShed, threading: threadingUnit, ties: sourceTies });
      assert.deepEqual(result.source, { format: 'WIF 1.1', shafts: 9,
        treadles: representation === 'liftplan' ? 0 : 7, risingShed, representation });
      assertTiledCells(result, 24, 24, unitRows, risingShed);
    });

    test(`bounded ${representation}, rising=${risingShed}: enabling repeats leaves dimensions and warnings unchanged`, () => {
      const text = makeWif({ columns: 8, rows: 12, representation, risingShed });
      const strict = parseWeavingWif(text);
      assert.equal(strict.repeat, null);
      assert.equal(strict.draft.columns, 8);
      assert.equal(strict.draft.rows, 12);
      assert.deepEqual(parseWeavingWif(text, { reduceRepeats: true }), strict);
      assert.deepEqual(parseWeavingWif(text, { reduceRepeats: false }), strict);
    });
  }
}

test('reduction verifies dual representations through the final pick before accepting a unit', () => {
  const conflicting = makeWif().replace('24=9,4,2,7\n', '24=9,4,7\n');
  assert.notEqual(conflicting, makeWif());
  assert.throws(() => parseWeavingWif(conflicting, { reduceRepeats: true }), /交点不一致/);
});

test('all late threading, liftplan, treadling and tie-up entries are validated before reduction', () => {
  const fullThreading = Array.from({ length: 24 }, (_, column) => threadingUnit[column % 4]);
  const fullPicks = Array.from({ length: 24 }, (_, row) => pickUnit[row % 4]);
  const invalid = [
    ['missing final threading', { THREADING: indexed(fullThreading.slice(0, 23)) }, /经线 24/],
    ['zero final threading', { THREADING: indexed([...fullThreading.slice(0, 23), 0]) }, /第 24 项/],
    ['multiple final shafts', { THREADING: indexed([...fullThreading.slice(0, 23), [2, 4]]) }, /经线 24/],
    ['out-of-range final shaft', { THREADING: indexed([...fullThreading.slice(0, 23), 10]) }, /THREADING/],
    ['extra threading', { THREADING: indexed(fullThreading) + '\n25=2' }, /THREADING/],
    ['duplicate final threading', { THREADING: indexed(fullThreading) + '\n024=2' }, /重复序号 24/],
    ['invalid final treadle', { TREADLING: indexed([...fullPicks.slice(0, 23), [8]]) }, /TREADLING/],
    ['extra treadling', { TREADLING: indexed(fullPicks) + '\n25=1' }, /TREADLING/],
    ['duplicate final treadling', { TREADLING: indexed(fullPicks) + '\n024=1' }, /重复序号 24/],
    ['invalid final liftplan', { LIFTPLAN: '24=10' }, /LIFTPLAN/],
    ['extra liftplan', { LIFTPLAN: '25=1' }, /LIFTPLAN/],
    ['invalid unused tie', { TIEUP: indexed([...sourceTies.slice(0, 6), [10]]) }, /TIEUP/],
    ['extra tie', { TIEUP: indexed(sourceTies) + '\n8=1' }, /TIEUP/]
  ];
  for (const [name, sections, message] of invalid) {
    assert.throws(() => parseWeavingWif(makeWif({ sections }), { reduceRepeats: true }), message, name);
  }
});

test('non-divisor horizontal and vertical apparent repeats reject rather than truncate', () => {
  for (const [columns, rows] of [[22, 24], [24, 22], [17, 24], [24, 17]]) {
    assert.throws(() => parseWeavingWif(makeWif({ columns, rows }), { reduceRepeats: true }), /精确重复单元/);
  }
});

test('an agreeing perturbation in the final source row prevents exact reduction', () => {
  const picks = Array.from({ length: 24 }, (_, row) => row === 23 ? [1] : pickUnit[row % 4]);
  assert.throws(() => parseWeavingWif(makeWif({ picks }), { reduceRepeats: true }), /纬线行.*精确重复单元/);
});

test('matching drawdown cannot merge different raw threading labels, but a larger eligible period survives', () => {
  const labels = [4, 2, 7, 2, 5, 2, 7, 2];
  const ties = sourceTies.map(tie => tie.includes(4) ? [...tie, 5] : [...tie]);
  for (const representation of ['tieup', 'liftplan', 'both']) {
    const text = makeWif({ representation, ties,
      threading: Array.from({ length: 24 }, (_, column) => labels[column % 8]) });
    const result = parseWeavingWif(text, { reduceRepeats: true });
    assert.deepEqual(result.repeat, { sourceColumns: 24, sourceRows: 24, columns: 8, rows: 4,
      columnCopies: 3, rowCopies: 6 });
    assert.deepEqual(result.threading, [1, 2, 3, 2, 4, 2, 3, 2]);
    assertTiledCells(result, 24, 24, unitRows);
    if (result.fixedTieup) {
      assert.deepEqual(result.fixedTieup, { shafts: 9, risingShed: true, threading: labels, ties });
    }
  }
});

test('late raw threading aliases that need a period above sixteen refuse reduction despite identical drawdown', () => {
  const threading = Array.from({ length: 24 }, (_, column) => column === 20 ? 5 : threadingUnit[column % 4]);
  const ties = sourceTies.map(tie => tie.includes(4) ? [...tie, 5] : [...tie]);
  for (const representation of ['tieup', 'liftplan', 'both']) {
    assert.throws(() => parseWeavingWif(makeWif({ representation, threading, ties }),
      { reduceRepeats: true }), /经线列.*原穿综编号/);
  }
});

test('a two by two fundamental repeat selects the smallest eligible divisor at least four', () => {
  const pattern = [[1, 0], [0, 1]];
  for (const [extent, period] of [[24, 4], [18, 6]]) {
    const text = makeWif({ columns: extent, rows: extent,
      threading: Array.from({ length: extent }, (_, column) => column % 2 ? 2 : 4),
      picks: Array.from({ length: extent }, (_, row) => row % 2 ? [2] : [1]) });
    const result = parseWeavingWif(text, { reduceRepeats: true });
    assert.deepEqual(result.repeat, { sourceColumns: extent, sourceRows: extent, columns: period, rows: period,
      columnCopies: extent / period, rowCopies: extent / period });
    assertTiledCells(result, extent, extent, pattern);
  }
});

test('axis periods are selected independently for a rectangular unit', () => {
  const labels = [4, 2, 7];
  const text = makeWif({ columns: 30, rows: 20,
    threading: Array.from({ length: 30 }, (_, column) => labels[column % 3]) });
  const result = parseWeavingWif(text, { reduceRepeats: true });
  assert.deepEqual(result.repeat, { sourceColumns: 30, sourceRows: 20, columns: 6, rows: 4,
    columnCopies: 5, rowCopies: 5 });
  assert.deepEqual(result.threading, [1, 2, 3, 1, 2, 3]);
  assertTiledCells(result, 30, 20, [[1, 0, 0], [0, 1, 1], [0, 0, 0], [1, 1, 1]]);
});

test('one oversized axis suffices to request a unit and full dimensions up to 256 are supported', () => {
  for (const [columns, rows] of [[24, 8], [8, 24], [256, 256]]) {
    const result = parseWeavingWif(makeWif({ columns, rows }), { reduceRepeats: true });
    assert.deepEqual(result.repeat, { sourceColumns: columns, sourceRows: rows, columns: 4, rows: 4,
      columnCopies: columns / 4, rowCopies: rows / 4 });
    assertTiledCells(result, columns, rows, unitRows);
  }
});

test('unit extraction retains source shaft and treadle 256 and all unused ties', () => {
  const ties = Array.from({ length: 256 }, () => []);
  ties[0] = [256, 255];
  ties[1] = [2];
  ties[255] = [254];
  const text = makeWif({ shafts: 256, ties,
    threading: Array.from({ length: 24 }, (_, column) => [256, 2, 254, 2][column % 4]),
    picks: Array.from({ length: 24 }, (_, row) => [[1], [2, 256], [3], [1, 2, 256]][row % 4]) });
  const result = parseWeavingWif(text, { reduceRepeats: true });
  assert.deepEqual(result.fixedTieup, { shafts: 256, risingShed: true, threading: [256, 2, 254, 2], ties });
  assert.equal(result.source.shafts, 256);
  assert.equal(result.source.treadles, 256);
  assertTiledCells(result, 24, 24, unitRows);
});

test('explicit reduction keeps the 4 to 256 source bounds and the existing 256 KiB text cap', () => {
  for (const section of ['WARP', 'WEFT']) {
    for (const extent of [3, 257]) {
      const text = makeWif().replace(`[${section}]\nThreads=24`, `[${section}]\nThreads=${extent}`);
      assert.throws(() => parseWeavingWif(text, { reduceRepeats: true }), /4 至 256/);
    }
  }
  const text = makeWif();
  const atCap = text + '\n;' + 'x'.repeat(262144 - text.length - 2);
  assert.deepEqual(parseWeavingWif(atCap, { reduceRepeats: true }).draft,
    parseWeavingWif(text, { reduceRepeats: true }).draft);
  assert.throws(() => parseWeavingWif(atCap + 'x', { reduceRepeats: true }), /256 KiB/);
});

test('opt-in repeat import enforces the 256 KiB UTF-8 byte cap for multibyte comments', () => {
  const text = makeWif();
  const paddingBytes = 262144 - text.length - 2;
  const atCap = text + '\n;' + '织'.repeat(Math.floor(paddingBytes / 3))
    + 'x'.repeat(paddingBytes % 3);
  const overCap = atCap + 'x';
  assert.equal(new TextEncoder().encode(atCap).byteLength, 262144);
  assert.ok(atCap.length < 262144);
  assert.deepEqual(parseWeavingWif(atCap, { reduceRepeats: true }).draft,
    parseWeavingWif(text, { reduceRepeats: true }).draft);
  assert.throws(() => parseWeavingWif(overCap, { reduceRepeats: true }), /256 KiB.*UTF-8/);
});

test('present tie-up sections missing CONTENTS=true declarations remain strictly invalid', () => {
  const invalid = makeWif({ columns: 8, rows: 8, representation: 'tieup' })
    .replace('TIEUP=true\n', '').replace('TREADLING=true\n', '');
  for (const reduceRepeats of [false, true]) {
    assert.throws(() => parseWeavingWif(invalid, { reduceRepeats }), /需要 LIFTPLAN/);
  }
});

test('repeat warnings explain the verified full matrix, unit-only exports and conceptual tiling', () => {
  const result = parseWeavingWif(makeWif(), { reduceRepeats: true, maxFloat: 15 });
  assert.equal(result.draft.maxFloat, 3);
  const warning = result.warnings.find(value => value.includes('精确重复'));
  assert.match(warning, /24 × 24.*全部交点.*精确重复/);
  assert.match(warning, /JSON.*SVG.*WIF.*只描述 4 × 4 重复单元/);
  assert.match(warning, /编辑.*概念.*平铺/);
  assert.match(warning, /导出不会还原完整源尺寸.*源文件未修改/);
  assert.ok(result.warnings.some(value => /重复单元尺寸的浮长目标.*3 格/.test(value)));
});

test('reduceRepeats rejects non-booleans without coercion', () => {
  const text = makeWif({ columns: 8, rows: 8 });
  for (const reduceRepeats of [null, 0, 1, NaN, 'true', 'false', [], {}, new Boolean(true)]) {
    assert.throws(() => parseWeavingWif(text, { reduceRepeats }), { name: 'TypeError', message: /reduceRepeats/ });
  }
});

test('failed full-source validation preserves the caller transaction, accepted data, options and source text', () => {
  const text = makeWif();
  const original = text;
  const options = Object.freeze({ reduceRepeats: true, maxFloat: 15 });
  const accepted = parseWeavingWif(text, options);
  const before = structuredClone(accepted);
  let current = accepted;
  for (const invalid of [text.replace('24=9,4,2,7\n', '24=4\n'),
    makeWif({ columns: 22 }), makeWif({ sections: { TREADLING: '24=8' } })]) {
    assert.throws(() => { current = parseWeavingWif(invalid, options); });
    assert.strictEqual(current, accepted);
    assert.deepEqual(accepted, before);
  }
  assert.equal(text, original);
  assert.deepEqual(options, { reduceRepeats: true, maxFloat: 15 });
});

test('reduced arrays and repeat metadata are detached within and across parse results', () => {
  const text = makeWif();
  const first = parseWeavingWif(text, { reduceRepeats: true });
  const second = parseWeavingWif(text, { reduceRepeats: true });
  const before = structuredClone(second);
  first.fixedTieup.threading[0] = 256;
  first.fixedTieup.ties[0].push(256);
  first.fixedTieup.shafts = 256;
  assert.deepEqual(first.threading, before.threading);
  assert.deepEqual(first.draft, before.draft);
  assert.deepEqual(first.source, before.source);
  assert.deepEqual(first.fixedTieup.ties[4], [4]);
  assert.deepEqual(first.fixedTieup.ties[6], []);
  first.threading.fill(1);
  first.draft.cells.fill(0);
  first.draft.locked.fill(true);
  first.repeat.sourceColumns = 99;
  first.source.shafts = 99;
  first.warnings.push('changed');
  assert.deepEqual(second, before);
  assert.deepEqual(parseWeavingWif(text, { reduceRepeats: true }), before);
  assert.deepEqual(sourceTies, [[9, 4], [2], [7], [4, 7], [4], [8], []]);
});
