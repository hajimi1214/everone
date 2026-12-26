import assert from 'node:assert/strict';
import test from 'node:test';
import { solveDraft, validateThreading } from '../public/floatkeeper/engine.mjs';
import { deriveShaftPlan, renderWeavingWif } from '../public/floatkeeper/loom.mjs';
import { parseWeavingWif } from '../public/floatkeeper/wif.mjs';

function makeDraft(cells, maxFloat = 2, locked = Array(16).fill(false)) {
  return { schemaVersion: 1, columns: 4, rows: 4, maxFloat, cells, locked };
}

function independentlyValid(cells, columns, rows, limit) {
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const state = cells[row * columns + column];
      let horizontal = true;
      let vertical = true;
      for (let offset = 1; offset <= limit; offset += 1) {
        horizontal &&= cells[row * columns + (column + offset) % columns] === state;
        vertical &&= cells[((row + offset) % rows) * columns + column] === state;
      }
      if (horizontal || vertical) return false;
    }
  }
  return true;
}

function enumerateFixed(draft, threading) {
  const distinct = [...new Set(threading)];
  const groupOfColumn = threading.map(shaft => distinct.indexOf(shaft));
  let minimum = Infinity;
  for (let mask = 0; mask < 2 ** (distinct.length * draft.rows); mask += 1) {
    const cells = draft.cells.map((_value, index) =>
      (mask >>> (Math.floor(index / draft.columns) * distinct.length + groupOfColumn[index % draft.columns])) & 1);
    if (draft.locked.some((locked, index) => locked && cells[index] !== draft.cells[index])) continue;
    if (!independentlyValid(cells, draft.columns, draft.rows, draft.maxFloat)) continue;
    const cost = cells.reduce((sum, value, index) => sum + Number(value !== draft.cells[index]), 0);
    minimum = Math.min(minimum, cost);
  }
  return Number.isFinite(minimum) ? minimum : null;
}

test('a float-valid sketch cannot bypass an incompatible fixed threading constraint', () => {
  const draft = makeDraft([1, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0], 3);
  const threading = [1, 2, 1, 2];
  const expected = enumerateFixed(draft, threading);
  assert.equal(solveDraft(draft).upperBound, 0);
  const result = solveDraft(draft, { threading });
  assert.equal(result.status, 'optimal');
  assert.equal(result.upperBound, expected);
  assert.equal(result.lowerBound, expected);
  assert.ok(expected > 0);
  assert.deepEqual(result.threading, threading);
  assert.equal(independentlyValid(result.cells, 4, 4, 3), true);
  assert.doesNotThrow(() => deriveShaftPlan({ ...draft, cells: result.cells }, { threading }));
});

test('hard locked states on one shaft cannot silently override each other', () => {
  const draft = makeDraft([0, 1, 1, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0]);
  draft.locked[0] = true;
  draft.locked[2] = true;
  const result = solveDraft(draft, { threading: [1, 2, 1, 2] });
  assert.equal(result.status, 'infeasible');
  assert.equal(result.cells, null);
  assert.equal(result.exhausted, true);
});

test('a same-shaft cyclic span gives an explicit infeasibility witness even at zero search budget', () => {
  const draft = makeDraft([0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0], 2);
  const result = solveDraft(draft, { threading: [1, 1, 2, 1], maxNodes: 0 });
  assert.equal(result.status, 'infeasible');
  assert.equal(result.nodes, 0);
  assert.equal(result.reason.kind, 'fixed-float-span');
  assert.deepEqual(result.reason.columns, [4, 1, 2]);
  assert.equal(result.reason.shaft, 1);
  assert.equal(result.reason.limit, 2);
});

test('fixed-threading results agree with exhaustive group-lift enumeration', () => {
  let seed = 0x7f4a7c15;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  for (let trial = 0; trial < 18; trial += 1) {
    const cells = Array.from({ length: 16 }, () => random() >>> 31);
    const locked = Array.from({ length: 16 }, () => random() >>> 30 === 0);
    const draft = makeDraft(cells, 1 + trial % 3, locked);
    const threading = trial % 2 ? [1, 2, 1, 3] : [1, 2, 1, 2];
    const expected = enumerateFixed(draft, threading);
    for (const maxNodes of [0, 6, 100000]) {
      const result = solveDraft(draft, { maxNodes, threading });
      if (result.status === 'infeasible') {
        assert.equal(expected, null, `feasibility ${trial}`);
      } else if (expected !== null) {
        assert.ok(result.lowerBound <= expected, `lower ${trial}, budget ${maxNodes}`);
        if (result.cells !== null) {
          assert.ok(result.upperBound >= expected);
          assert.ok(independentlyValid(result.cells, 4, 4, draft.maxFloat));
          for (let row = 0; row < 4; row += 1) {
            for (let first = 0; first < 4; first += 1) {
              for (let second = 0; second < 4; second += 1) {
                if (threading[first] === threading[second]) {
                  assert.equal(result.cells[row * 4 + first], result.cells[row * 4 + second]);
                }
              }
            }
          }
          draft.locked.forEach((value, index) => { if (value) assert.equal(result.cells[index], cells[index]); });
        }
        if (result.status === 'optimal') {
          assert.equal(result.upperBound, expected);
          assert.equal(result.lowerBound, expected);
        }
      } else {
        assert.equal(result.cells, null);
      }
      if (maxNodes === 100000) assert.equal(result.status, expected === null ? 'infeasible' : 'optimal');
    }
  }
});

test('shaft-group membership and source row order survive canonical WIF renumbering', () => {
  const draft = makeDraft([0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0]);
  const threading = [2, 4, 2, 4];
  const plan = deriveShaftPlan(draft, { threading });
  assert.deepEqual(plan.threading, [1, 2, 1, 2]);
  assert.equal(plan.shafts, 2);
  assert.deepEqual(plan.liftplan, [[2], [1], [2], [1]]);
  const imported = parseWeavingWif(renderWeavingWif(draft, { threading }));
  assert.deepEqual(imported.threading, [1, 2, 1, 2]);
  assert.deepEqual(imported.draft.cells, draft.cells);
  assert.equal(imported.source.shafts, 2);
  const capped = solveDraft(draft, { threading, maxShafts: 2 });
  assert.equal(capped.status, 'optimal');
  assert.equal(capped.upperBound, 0);
  assert.deepEqual(capped.threading, [1, 2, 1, 2]);
  const parsedPlan = deriveShaftPlan(draft, { threading });
  assert.equal(parsedPlan.shafts, 2);
  assert.equal(solveDraft(draft, { threading, maxShafts: 1 }).status, 'infeasible');
});

test('fixed export rejects incompatible crossings and represents empty-lift picks without unthreading warp', () => {
  const threading = [2, 4, 2, 4];
  const draft = makeDraft([0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0]);
  const imported = parseWeavingWif(renderWeavingWif(draft, { threading }));
  assert.deepEqual(imported.threading, [1, 2, 1, 2]);
  assert.deepEqual(imported.draft.cells, draft.cells);
  assert.equal(imported.source.shafts, 3);
  const incompatible = { ...draft, cells: [...draft.cells] };
  incompatible.cells[0] = 1;
  assert.throws(() => renderWeavingWif(incompatible, { threading }), /同综经线/);
});

test('threading inputs are dense, detached and do not coerce ids', () => {
  const source = [1, 2, 1, 2];
  const copy = validateThreading(source, 4);
  copy[0] = 100;
  assert.equal(source[0], 1);
  assert.deepEqual(validateThreading([4, 256, 4, 256], 4), [1, 2, 1, 2]);
  const sparse = [...source];
  delete sparse[1];
  for (const threading of [[], [1, 2, 3], [0, 2, 1, 2], [1, 2, 257, 2], [1, 2, 1.2, 2],
    [1, 2, '1', 2], sparse, new Uint8Array(source)]) {
    assert.throws(() => validateThreading(threading, 4));
    assert.throws(() => solveDraft(makeDraft(Array(16).fill(0)), { threading }));
  }
});
