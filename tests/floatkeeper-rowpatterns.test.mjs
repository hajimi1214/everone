import assert from 'node:assert/strict';
import test from 'node:test';
import { solveDraft } from '../public/floatkeeper/engine.mjs';

const alternating = [[0, 1, 0, 1], [1, 0, 1, 0]];
const allPatterns = Array.from({ length: 16 }, (_unused, mask) =>
  Array.from({ length: 4 }, (_unused, column) => (mask >>> column) & 1));

function makeDraft(cells = [...alternating, ...alternating].flat(), maxFloat = 2) {
  return { schemaVersion: 1, columns: 4, rows: 4, maxFloat,
    cells, locked: Array(16).fill(false) };
}

function independentlyValid(draft, cells, rowPatterns, threading, maxShafts) {
  if (draft.locked.some((locked, index) => locked && cells[index] !== draft.cells[index])) return false;
  for (let row = 0; row < draft.rows; row += 1) {
    if (!rowPatterns.some(pattern => pattern.every((value, column) =>
      value === cells[row * draft.columns + column]))) return false;
    for (let column = 0; column < draft.columns; column += 1) {
      if (threading !== null) {
        for (let other = 0; other < column; other += 1) {
          if (threading[column] === threading[other]
            && cells[row * draft.columns + column] !== cells[row * draft.columns + other]) return false;
        }
      }
      const state = cells[row * draft.columns + column];
      let horizontal = true;
      let vertical = true;
      for (let offset = 1; offset <= draft.maxFloat; offset += 1) {
        horizontal &&= cells[row * draft.columns + (column + offset) % draft.columns] === state;
        vertical &&= cells[((row + offset) % draft.rows) * draft.columns + column] === state;
      }
      if (horizontal || vertical) return false;
    }
  }
  if (maxShafts !== null) {
    const shafts = threading === null
      ? new Set(Array.from({ length: draft.columns }, (_unused, column) =>
        Array.from({ length: draft.rows }, (_unused, row) => cells[row * draft.columns + column]).join(''))).size
      : new Set(threading).size;
    if (shafts > maxShafts) return false;
  }
  return true;
}

function enumerateDomains(draft, rowPatterns, threading = null, maxShafts = null) {
  const cells = [];
  let minimum = Infinity;
  const visit = row => {
    if (row === draft.rows) {
      if (!independentlyValid(draft, cells, rowPatterns, threading, maxShafts)) return;
      const cost = cells.reduce((sum, value, index) => sum + Number(value !== draft.cells[index]), 0);
      minimum = Math.min(minimum, cost);
      return;
    }
    for (const pattern of rowPatterns) {
      cells.push(...pattern);
      visit(row + 1);
      cells.length -= draft.columns;
    }
  };
  visit(0);
  return Number.isFinite(minimum) ? minimum : null;
}

function assertResult(draft, options, expected, result) {
  if (result.status === 'infeasible') {
    assert.equal(expected, null);
    assert.equal(result.cells, null);
    assert.equal(result.lowerBound, null);
    assert.equal(result.upperBound, null);
    assert.equal(result.exhausted, true);
    return;
  }
  assert.ok(Number.isInteger(result.lowerBound));
  assert.ok(result.lowerBound >= 0);
  if (expected !== null) assert.ok(result.lowerBound <= expected);
  if (result.cells !== null) {
    assert.ok(independentlyValid(draft, result.cells, options.rowPatterns,
      options.threading ?? null, options.maxShafts ?? null));
    const changes = result.cells.flatMap((value, index) => value === draft.cells[index] ? [] : [index]);
    assert.deepEqual(result.changes, changes);
    assert.equal(result.upperBound, changes.length);
    assert.ok(expected !== null && expected <= result.upperBound);
  } else {
    assert.equal(result.status, 'unknown');
    assert.equal(result.upperBound, null);
    assert.deepEqual(result.changes, []);
  }
  if (result.status === 'optimal') {
    assert.equal(result.upperBound, expected);
    assert.equal(result.lowerBound, expected);
    assert.equal(result.exhausted, true);
  } else {
    assert.equal(result.exhausted, false);
  }
}

test('row membership gates the zero-edit fast path, including at zero budget', () => {
  const draft = makeDraft();
  const rowPatterns = [[0, 0, 1, 1], [1, 1, 0, 0]];
  const expected = enumerateDomains(draft, rowPatterns);
  assert.equal(expected, 8);
  const unknown = solveDraft(draft, { rowPatterns, maxNodes: 0 });
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.nodes, 0);
  assert.equal(unknown.lowerBound, 8);
  assertResult(draft, { rowPatterns }, expected, unknown);
  const result = solveDraft(draft, { rowPatterns });
  assert.equal(result.status, 'optimal');
  assertResult(draft, { rowPatterns }, expected, result);
  for (const patterns of [null, alternating]) {
    const valid = solveDraft(draft, { rowPatterns: patterns, maxNodes: 0 });
    assert.equal(valid.status, 'optimal');
    assert.equal(valid.upperBound, 0);
    assert.equal(valid.nodes, 0);
  }
  assert.deepEqual(solveDraft(draft, { rowPatterns: null }), solveDraft(draft));
});

test('satisfied float clauses complete whole cheapest rows and report their actual cost', () => {
  const draft = makeDraft([
    ...alternating[0], ...alternating[1],
    0, 1, 0, 0, 1, 0, 0, 0
  ], 3);
  draft.locked = draft.locked.map((_unused, index) => index < 8 || index % 4 < 2);
  const rowPatterns = [...alternating, [0, 1, 1, 0], [1, 0, 0, 1]];
  const expected = enumerateDomains(draft, rowPatterns);
  assert.equal(expected, 2);
  const result = solveDraft(draft, { rowPatterns, maxNodes: 1 });
  assert.equal(result.status, 'optimal');
  assert.equal(result.nodes, 1);
  assertResult(draft, { rowPatterns }, expected, result);
});

test('row domains, fixed-group equalities and vertical float units reach one fixed point', () => {
  const draft = makeDraft(Array(16).fill(0), 1);
  draft.locked[0] = true;
  const options = { rowPatterns: alternating, threading: [7, 9, 7, 9] };
  const expected = enumerateDomains(draft, options.rowPatterns, options.threading);
  assert.equal(expected, 8);
  const unknown = solveDraft(draft, { ...options, maxNodes: 0 });
  assert.equal(unknown.lowerBound, 8);
  assertResult(draft, options, expected, unknown);
  const result = solveDraft(draft, { ...options, maxNodes: 1 });
  assert.equal(result.status, 'optimal');
  assert.equal(result.nodes, 1);
  assertResult(draft, options, expected, result);
});

test('nonempty row domains can still contradict vertical cyclic floats', () => {
  const draft = makeDraft();
  const rowPatterns = [[0, 0, 1, 1]];
  assert.equal(enumerateDomains(draft, rowPatterns), null);
  const result = solveDraft(draft, { rowPatterns, maxNodes: 1 });
  assert.equal(result.status, 'infeasible');
  assert.equal(result.nodes, 1);
  assertResult(draft, { rowPatterns }, null, result);
});

test('empty allowed sets, fixed-incompatible patterns and locked row conflicts prove infeasible', () => {
  const draft = makeDraft();
  const empty = solveDraft(draft, { rowPatterns: [], maxNodes: 0 });
  assert.equal(empty.status, 'infeasible');
  assert.equal(empty.nodes, 0);
  assertResult(draft, { rowPatterns: [] }, null, empty);
  const options = { rowPatterns: [[0, 0, 1, 1], [1, 1, 0, 0]], threading: [1, 2, 1, 2] };
  const incompatible = solveDraft(draft, { ...options, maxNodes: 0 });
  assert.equal(incompatible.status, 'infeasible');
  assertResult(draft, options, enumerateDomains(draft, options.rowPatterns, options.threading), incompatible);
  const locked = makeDraft();
  locked.cells[1] = 0;
  locked.locked[0] = true;
  locked.locked[1] = true;
  const result = solveDraft(locked, { rowPatterns: alternating });
  assert.equal(result.status, 'infeasible');
  assertResult(locked, { rowPatterns: alternating }, enumerateDomains(locked, alternating), result);
});

test('shaft-cap failure of the cheapest row completion keeps alternative domains searchable', () => {
  const draft = makeDraft([1, 1, 0, 1, ...alternating[1], ...alternating[0], ...alternating[1]], 3);
  draft.locked.fill(true);
  draft.locked[0] = false;
  const options = { rowPatterns: [[1, 1, 0, 1], ...alternating], maxShafts: 2 };
  const expected = enumerateDomains(draft, options.rowPatterns, null, options.maxShafts);
  assert.equal(expected, 1);
  const partial = solveDraft(draft, { ...options, maxNodes: 1 });
  assert.equal(partial.status, 'unknown');
  assertResult(draft, options, expected, partial);
  const result = solveDraft(draft, options);
  assert.equal(result.status, 'optimal');
  assert.deepEqual(result.changes, [0]);
  assertResult(draft, options, expected, result);
});

test('zero and finite budgets retain safe global bounds against all 4x4 row products', () => {
  const draft = makeDraft(Array(16).fill(0));
  const options = { rowPatterns: allPatterns };
  const expected = enumerateDomains(draft, options.rowPatterns);
  const statuses = new Set();
  for (const maxNodes of [0, 1, 6, 16, 100000]) {
    const result = solveDraft(draft, { ...options, maxNodes });
    statuses.add(result.status);
    assert.ok(result.nodes <= maxNodes);
    assertResult(draft, options, expected, result);
    if (maxNodes === 100000) assert.equal(result.status, 'optimal');
  }
  assert.ok(statuses.has('unknown'));
  assert.ok(statuses.has('bounded'));
});

test('seeded row-domain products independently verify locks, threading, caps and budget bounds', () => {
  let seed = 0x4f1a77e2;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  let feasible = 0;
  let infeasible = 0;
  for (let trial = 0; trial < 20; trial += 1) {
    const draft = makeDraft(Array.from({ length: 16 }, () => random() >>> 31), 1 + trial % 3);
    draft.locked = draft.locked.map(() => random() >>> 29 === 0);
    const rowPatterns = [...alternating, ...Array.from({ length: trial % 4 }, () => allPatterns[random() >>> 28])];
    const before = JSON.stringify({ draft, rowPatterns });
    for (const threading of [null, [11, 8, 11, 8], [11, 8, 11, 3]]) {
      for (const maxShafts of [null, 1, 2, 3]) {
        const options = { rowPatterns, threading, maxShafts };
        const expected = enumerateDomains(draft, rowPatterns, threading, maxShafts);
        if (expected === null) infeasible += 1;
        else feasible += 1;
        for (const maxNodes of [0, 5, 100000]) {
          const result = solveDraft(draft, { ...options, maxNodes });
          assertResult(draft, options, expected, result);
          if (maxNodes === 100000) {
            assert.equal(result.status, expected === null ? 'infeasible' : 'optimal');
          }
        }
      }
    }
    assert.equal(JSON.stringify({ draft, rowPatterns }), before);
  }
  assert.ok(feasible > 0 && infeasible > 0);
});

test('row domains deduplicate dense binary rows without modifying frozen inputs', () => {
  const draft = makeDraft(Array(16).fill(0));
  Object.freeze(draft.cells);
  Object.freeze(draft.locked);
  Object.freeze(draft);
  const rowPatterns = Object.freeze(Array.from({ length: 256 }, (_unused, index) =>
    Object.freeze([...alternating[index % 2]])));
  const options = Object.freeze({ rowPatterns, maxNodes: 16 });
  assert.deepEqual(solveDraft(draft, options), solveDraft(draft, { rowPatterns: alternating, maxNodes: 16 }));
});

test('row domain validation rejects sparse, nonbinary, accessor and oversized input', () => {
  const draft = makeDraft();
  const sparseRow = [...alternating[0]];
  delete sparseRow[1];
  const sparseDomain = [...alternating];
  delete sparseDomain[0];
  const accessorRow = [...alternating[0]];
  const accessorDomain = [...alternating];
  const accessorOptions = {};
  const failIfRead = () => { assert.fail('accessor must not run'); };
  Object.defineProperty(accessorRow, '0', { enumerable: true, get: failIfRead });
  Object.defineProperty(accessorDomain, '0', { enumerable: true, get: failIfRead });
  Object.defineProperty(accessorOptions, 'rowPatterns', { enumerable: true, get: failIfRead });
  for (const rowPatterns of [
    undefined, false, {}, new Uint8Array(4), [null], [sparseRow], sparseDomain,
    [[0, 1, 0]], [[0, 1, 0, 1, 0]], [[0, 1, 0, true]], [[0, 1, 0, '1']], [[0, 1, 0, 2]],
    [new Uint8Array(alternating[0])], [accessorRow], accessorDomain,
    [Object.assign([...alternating[0]], { extra: 1 })], Object.assign([...alternating], { extra: 1 }),
    Array.from({ length: 257 }, () => [...alternating[0]])
  ]) assert.throws(() => solveDraft(draft, { rowPatterns }));
  assert.throws(() => solveDraft(draft, accessorOptions));
});
