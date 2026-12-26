import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeDraft, analyzeInterlacement, solveDraft } from '../public/floatkeeper/engine.mjs';

const separatedRows = ['1000', '1110', '0010', '1011'];
const alternatingRows = ['0101', '1010', '0101', '1010'];
const allPatterns = Array.from({ length: 16 }, (_unused, mask) =>
  Array.from({ length: 4 }, (_unused, column) => (mask >>> column) & 1));
const cutCache = new Map();

function makeDraft(pattern = separatedRows, maxFloat = 3) {
  const columns = pattern[0].length;
  const cells = pattern.flatMap(row => Array.from(row, Number));
  return { schemaVersion: 1, columns, rows: pattern.length, maxFloat,
    cells, locked: Array(cells.length).fill(false) };
}

function partitionCuts(columns, rows) {
  const key = `${columns}:${rows}`;
  if (cutCache.has(key)) return cutCache.get(key);
  const cuts = [];
  for (let upper = 1; upper < 2 ** (columns + rows) - 1; upper += 1) {
    let ones = 0;
    let zeros = 0;
    const crossings = [];
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const warpUpper = Boolean(upper & (1 << column));
        const weftUpper = Boolean(upper & (1 << (columns + row)));
        if (warpUpper === weftUpper) continue;
        const index = row * columns + column;
        crossings.push(index);
        if (warpUpper) ones |= 1 << index;
        else zeros |= 1 << index;
      }
    }
    cuts.push({ upper, ones, zeros, crossings });
  }
  cutCache.set(key, cuts);
  return cuts;
}

function cellMask(cells) {
  return cells.reduce((mask, value, index) => mask | (value << index), 0);
}

function validCuts(cells, columns, rows) {
  const mask = cellMask(cells);
  return partitionCuts(columns, rows).filter(cut =>
    (mask & cut.ones) === cut.ones && (mask & cut.zeros) === 0);
}

function independentAnalysis(draft) {
  const { columns, rows, cells } = draft;
  const cuts = validCuts(cells, columns, rows);
  const vertices = Array.from({ length: columns + rows }, (_unused, vertex) => vertex);
  const describe = nodes => ({
    warps: nodes.filter(vertex => vertex < columns).map(vertex => vertex + 1),
    wefts: nodes.filter(vertex => vertex >= columns).map(vertex => vertex - columns + 1)
  });
  const groups = [];
  let remaining = [...vertices];
  while (remaining.length > 0) {
    const first = remaining[0];
    const group = remaining.filter(vertex => cuts.every(cut =>
      Boolean(cut.upper & (1 << first)) === Boolean(cut.upper & (1 << vertex))));
    groups.push(group);
    remaining = remaining.filter(vertex => !group.includes(vertex));
  }
  const components = groups.map(describe);
  if (cuts.length === 0) return { interlaced: true, components, separation: null };
  const upper = groups.find(group => cuts.some(cut =>
    cut.upper === group.reduce((mask, vertex) => mask | (1 << vertex), 0)));
  assert.ok(upper);
  const cut = cuts.find(candidate =>
    candidate.upper === upper.reduce((mask, vertex) => mask | (1 << vertex), 0));
  return { interlaced: false, components, separation: { upper: describe(upper),
    lower: describe(vertices.filter(vertex => !upper.includes(vertex))), crossings: cut.crossings } };
}

function independentlyValid(draft, cells, options) {
  const { columns, rows, maxFloat } = draft;
  if (draft.locked.some((locked, index) => locked && cells[index] !== draft.cells[index])) return false;
  const threading = options.threading ?? null;
  for (let row = 0; row < rows; row += 1) {
    if (options.rowPatterns !== undefined && options.rowPatterns !== null
      && !options.rowPatterns.some(pattern => pattern.every((value, column) =>
        value === cells[row * columns + column]))) return false;
    for (let column = 0; column < columns; column += 1) {
      const value = cells[row * columns + column];
      if (threading !== null && threading.some((shaft, other) =>
        shaft === threading[column] && cells[row * columns + other] !== value)) return false;
      let horizontal = true;
      let vertical = true;
      for (let offset = 1; offset <= maxFloat; offset += 1) {
        horizontal &&= cells[row * columns + (column + offset) % columns] === value;
        vertical &&= cells[((row + offset) % rows) * columns + column] === value;
      }
      if (horizontal || vertical) return false;
    }
  }
  if (options.maxShafts !== undefined && options.maxShafts !== null) {
    const shafts = threading === null ? new Set(Array.from({ length: columns }, (_unused, column) =>
      Array.from({ length: rows }, (_unusedRow, row) => cells[row * columns + column]).join(''))).size
      : new Set(threading).size;
    if (shafts > options.maxShafts) return false;
  }
  return validCuts(cells, columns, rows).length === 0;
}

function bruteMinimum(draft, options = {}) {
  const free = draft.locked.flatMap((locked, index) => locked ? [] : [index]);
  assert.ok(free.length <= 16);
  let minimum = Infinity;
  for (let mask = 0; mask < 2 ** free.length; mask += 1) {
    const cells = [...draft.cells];
    free.forEach((index, bit) => { cells[index] = (mask >>> bit) & 1; });
    if (!independentlyValid(draft, cells, options)) continue;
    const cost = cells.reduce((sum, value, index) => sum + Number(value !== draft.cells[index]), 0);
    minimum = Math.min(minimum, cost);
  }
  return Number.isFinite(minimum) ? minimum : null;
}

function assertResult(draft, options, minimum, result) {
  if (result.status === 'infeasible') {
    assert.equal(minimum, null);
    assert.equal(result.cells, null);
    assert.equal(result.upperBound, null);
    assert.equal(result.lowerBound, null);
    assert.deepEqual(result.changes, []);
    assert.equal(result.exhausted, true);
    return;
  }
  assert.ok(Number.isInteger(result.lowerBound) && result.lowerBound >= 0);
  if (minimum !== null) assert.ok(result.lowerBound <= minimum);
  if (result.cells === null) {
    assert.equal(result.status, 'unknown');
    assert.equal(result.upperBound, null);
    assert.deepEqual(result.changes, []);
  } else {
    assert.ok(independentlyValid(draft, result.cells, options));
    const changes = result.cells.flatMap((value, index) => value === draft.cells[index] ? [] : [index]);
    assert.deepEqual(result.changes, changes);
    assert.equal(result.upperBound, changes.length);
    assert.ok(minimum !== null && minimum <= result.upperBound);
    assert.ok(result.lowerBound <= result.upperBound);
  }
  if (result.status === 'optimal') {
    assert.equal(result.upperBound, minimum);
    assert.equal(result.lowerBound, minimum);
    assert.equal(result.exhausted, true);
  } else {
    assert.ok(['bounded', 'unknown'].includes(result.status));
    assert.equal(result.exhausted, false);
  }
}

test('SCCs and exact source cuts match independent enumeration of every thread partition', () => {
  let seed = 0xc1a9f307;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  const patterns = [separatedRows, alternatingRows, ['0000', '0000', '0000', '0000'],
    ['1111', '1111', '1111', '1111'], ['0000', '1111', '0000', '1111'],
    ['0101', '0101', '0101', '0101'], ['0000', '1000', '1100', '1110'],
    ...Array.from({ length: 24 }, () => Array.from({ length: 4 }, () =>
      Array.from({ length: 4 }, () => random() >>> 31).join(''))),
    ['1000', '1110', '0010', '1011', '0101'], separatedRows.map(row => row + row)];
  for (const pattern of patterns) {
    const draft = makeDraft(pattern);
    const before = JSON.stringify(draft);
    const expected = independentAnalysis(draft);
    assert.deepEqual(analyzeInterlacement(draft), expected);
    assert.deepEqual(analyzeInterlacement(draft), expected);
    assert.equal(JSON.stringify(draft), before);
  }
  const largest = makeDraft(Array.from({ length: 16 }, (_unused, row) =>
    Array.from({ length: 16 }, (_unusedColumn, column) => (row + column) % 2).join('')));
  assert.deepEqual(analyzeInterlacement(largest), { interlaced: true, separation: null,
    components: [{ warps: Array.from({ length: 16 }, (_unused, index) => index + 1),
      wefts: Array.from({ length: 16 }, (_unused, index) => index + 1) }] });
});

test('two separated plain weaves satisfy F3 but require exactly one eligible cross edit', () => {
  const draft = makeDraft();
  assert.equal(analyzeDraft(draft).valid, true);
  const analysis = analyzeInterlacement(draft);
  assert.equal(analysis.interlaced, false);
  assert.deepEqual(analysis.components, [
    { warps: [1, 3], wefts: [1, 3] }, { warps: [2, 4], wefts: [2, 4] }
  ]);
  assert.deepEqual(analysis.separation.crossings, [1, 3, 4, 6, 9, 11, 12, 14]);
  assert.equal(solveDraft(draft).upperBound, 0);
  assert.deepEqual(solveDraft(draft, { requireInterlaced: false }), solveDraft(draft));
  assert.equal(bruteMinimum(draft), 1);
  const result = solveDraft(draft, { requireInterlaced: true });
  assertResult(draft, {}, 1, result);
  assert.equal(result.status, 'optimal');
  assert.equal(result.changes.length, 1);
  assert.ok(analysis.separation.crossings.includes(result.changes[0]));
  const connected = makeDraft(alternatingRows);
  assert.equal(solveDraft(connected, { requireInterlaced: true, maxNodes: 0 }).status, 'optimal');
});

test('locked source-cut orientations prune the partial possible graph at the root', () => {
  const draft = makeDraft();
  const cross = [1, 3, 4, 6, 9, 11, 12, 14];
  cross.forEach(index => { draft.locked[index] = true; });
  assert.equal(bruteMinimum(draft), null);
  const result = solveDraft(draft, { requireInterlaced: true, maxNodes: 1 });
  assert.equal(result.nodes, 1);
  assert.equal(result.status, 'infeasible');
  assertResult(draft, {}, null, result);
});

test('a separated cheapest row completion retains its connected alternative', () => {
  const draft = makeDraft();
  draft.locked.fill(true);
  draft.locked[1] = false;
  const options = { rowPatterns: [...separatedRows, '1100'].map(row => [...row].map(Number)), maxShafts: 4 };
  assert.equal(bruteMinimum(draft, options), 1);
  const partial = solveDraft(draft, { ...options, requireInterlaced: true, maxNodes: 1 });
  assert.equal(partial.status, 'unknown');
  assertResult(draft, options, 1, partial);
  const result = solveDraft(draft, { ...options, requireInterlaced: true });
  assert.equal(result.status, 'optimal');
  assert.deepEqual(result.changes, [1]);
  assertResult(draft, options, 1, result);
});

test('separation branching preserves fixed equality groups and optional row domains', () => {
  const draft = makeDraft(separatedRows.map(row => row + row));
  draft.locked.fill(true);
  for (const index of [1, 5]) draft.locked[index] = false;
  const threading = [7, 9, 11, 3, 7, 9, 11, 3];
  const patterns = [...separatedRows, '1100'].map(row => [...row, ...row].map(Number));
  for (const rowPatterns of [null, patterns]) {
    const options = { threading, maxShafts: 4, rowPatterns };
    assert.equal(bruteMinimum(draft, options), 2);
    const partial = solveDraft(draft, { ...options, requireInterlaced: true, maxNodes: 1 });
    assertResult(draft, options, 2, partial);
    assert.equal(partial.status, 'unknown');
    const result = solveDraft(draft, { ...options, requireInterlaced: true });
    assert.equal(result.status, 'optimal');
    assert.deepEqual(result.changes, [1, 5]);
    assertResult(draft, options, 2, result);
  }
});

test('finite budgets preserve honest states and safe bounds with nonseparation enabled', () => {
  const draft = makeDraft();
  const statuses = new Set();
  for (const maxNodes of [0, 1, 16, 100000]) {
    const result = solveDraft(draft, { requireInterlaced: true, maxNodes });
    statuses.add(result.status);
    assert.ok(result.nodes <= maxNodes);
    assertResult(draft, {}, 1, result);
  }
  assert.deepEqual(statuses, new Set(['unknown', 'bounded', 'optimal']));
});

test('seeded finite completion oracles cover floats, locks, row domains, threading and caps', () => {
  let seed = 0x75a13e29;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  let feasible = 0;
  let infeasible = 0;
  for (let trial = 0; trial < 12; trial += 1) {
    const draft = makeDraft(Array.from({ length: 4 }, () =>
      Array.from({ length: 4 }, () => random() >>> 31).join('')), 1 + trial % 3);
    const order = Array.from({ length: 16 }, (_unused, index) => index);
    for (let index = 15; index > 0; index -= 1) {
      const swap = random() % (index + 1);
      [order[index], order[swap]] = [order[swap], order[index]];
    }
    order.slice(0, 6).forEach(index => { draft.locked[index] = true; });
    const patterns = [allPatterns[5], allPatterns[10], allPatterns[random() >>> 28], allPatterns[random() >>> 28]];
    const configurations = [{}, { maxShafts: 2 + trial % 3 },
      { threading: [7, 9, 7, 9], maxShafts: trial % 2 ? 1 : 2 },
      { rowPatterns: patterns, maxShafts: 4 },
      { rowPatterns: allPatterns, threading: [7, 9, 7, 3], maxShafts: 3 }];
    const before = JSON.stringify({ draft, configurations });
    for (const options of configurations) {
      const minimum = bruteMinimum(draft, options);
      if (minimum === null) infeasible += 1;
      else feasible += 1;
      for (const maxNodes of [0, 5, 100000]) {
        const result = solveDraft(draft, { ...options, requireInterlaced: true, maxNodes });
        assert.ok(result.nodes <= maxNodes);
        assertResult(draft, options, minimum, result);
        if (maxNodes === 100000) assert.equal(result.status, minimum === null ? 'infeasible' : 'optimal');
      }
    }
    assert.equal(JSON.stringify({ draft, configurations }), before);
  }
  assert.ok(feasible > 0 && infeasible > 0);
});

test('analysis and boolean option validation reject malformed inputs without invoking accessors', () => {
  const draft = makeDraft();
  for (const requireInterlaced of [undefined, null, 0, 1, 'true', [], {}]) {
    assert.throws(() => solveDraft(draft, { requireInterlaced }));
  }
  const options = {};
  Object.defineProperty(options, 'requireInterlaced', { enumerable: true,
    get() { assert.fail('option accessor must not run'); } });
  assert.throws(() => solveDraft(draft, options));
  const cells = [...draft.cells];
  Object.defineProperty(cells, '0', { enumerable: true,
    get() { assert.fail('cell accessor must not run'); } });
  for (const input of [null, {}, { ...draft, cells }, { ...draft, cells: Array(16) },
    { ...draft, cells: Array(16).fill(2) }, { ...draft, extra: true }]) {
    assert.throws(() => analyzeInterlacement(input));
  }
  Object.freeze(draft.cells);
  Object.freeze(draft.locked);
  Object.freeze(draft);
  const before = JSON.stringify(draft);
  const analysis = analyzeInterlacement(draft);
  analysis.components[0].warps.push(99);
  analysis.separation.crossings.push(99);
  assert.deepEqual(analyzeInterlacement(draft), independentAnalysis(draft));
  solveDraft(draft, Object.freeze({ requireInterlaced: true }));
  assert.equal(JSON.stringify(draft), before);
});
