import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeDraft, solveDraft, surfaceInterlacement, validateDraft } from '../public/floatkeeper/engine.mjs';
import { renderPatternSvg } from '../public/floatkeeper/export.mjs';

function makeDraft({ columns = 4, rows = 4, maxFloat = 2, cells, locked } = {}) {
  const size = columns * rows;
  return {
    schemaVersion: 1, columns, rows, maxFloat,
    cells: cells ? [...cells] : Array.from({ length: size }, (_unused, index) => {
      const row = Math.floor(index / columns);
      const column = index % columns;
      return (row + column) % 2;
    }),
    locked: locked ? [...locked] : Array(size).fill(false)
  };
}

function makeStarterDraft() {
  const columns = 12;
  const rows = 10;
  const locked = Array.from({ length: columns * rows }, (_, index) =>
    index % columns === 1 && Math.floor(index / columns) % 2 === 0
      || index % columns === 7 && Math.floor(index / columns) % 2 === 1);
  const cells = Array.from({ length: rows }, (_, row) => Array.from({ length: columns }, (_, column) =>
    (Math.floor(column / 3) + Math.floor(row / 2)) % 2)).flat();
  for (let index = 0; index < locked.length; index += 1) {
    if (locked[index]) cells[index] = (index % columns + Math.floor(index / columns)) % 2;
  }
  return { schemaVersion: 1, columns, rows, maxFloat: 2, cells, locked };
}

function independentWindows(columns, rows, maxFloat) {
  const windows = [];
  for (let row = 0; row < rows; row += 1) {
    for (let start = 0; start < columns; start += 1) {
      windows.push({ axis: 'row', line: row, start, indices: Array.from({ length: maxFloat + 1 },
        (_unused, offset) => row * columns + (start + offset) % columns) });
    }
  }
  for (let column = 0; column < columns; column += 1) {
    for (let start = 0; start < rows; start += 1) {
      windows.push({ axis: 'column', line: column, start, indices: Array.from({ length: maxFloat + 1 },
        (_unused, offset) => ((start + offset) % rows) * columns + column) });
    }
  }
  return windows;
}

function independentMaximumRun(values) {
  if (values.every(value => value === values[0])) return null;
  let maximum = 1;
  for (let start = 0; start < values.length; start += 1) {
    let length = 1;
    while (length < values.length && values[(start + length) % values.length] === values[start]) length += 1;
    maximum = Math.max(maximum, length);
  }
  return maximum;
}

function bruteAnalyze(cells, columns, rows, maxFloat) {
  const violations = [];
  const violating = new Set();
  for (const window of independentWindows(columns, rows, maxFloat)) {
    const value = cells[window.indices[0]];
    if (window.indices.every(index => cells[index] === value)) {
      violations.push({ ...window, value });
      for (const index of window.indices) violating.add(index);
    }
  }
  const rowRuns = Array.from({ length: rows }, (_unused, row) =>
    independentMaximumRun(cells.slice(row * columns, (row + 1) * columns)));
  const columnRuns = Array.from({ length: columns }, (_unused, column) =>
    independentMaximumRun(Array.from({ length: rows }, (_unused, row) => cells[row * columns + column])));
  return {
    valid: violations.length === 0,
    violations,
    violationCount: violations.length,
    maxRowRun: rowRuns.some(run => run === null) ? null : Math.max(...rowRuns),
    maxColumnRun: columnRuns.some(run => run === null) ? null : Math.max(...columnRuns),
    violatingCells: [...violating].sort((first, second) => first - second)
  };
}

function bruteShaftCount(cells, columns, rows) {
  return new Set(Array.from({ length: columns }, (_unused, column) =>
    Array.from({ length: rows }, (_unused, row) => cells[row * columns + column]).join(''))).size;
}

function bruteMinimum(draft, maxShafts = null) {
  const free = draft.locked.flatMap((isLocked, index) => isLocked ? [] : [index]);
  assert.ok(free.length <= 16);
  let minimum = Infinity;
  const witnesses = [];
  for (let mask = 0; mask < 2 ** free.length; mask += 1) {
    const cells = [...draft.cells];
    for (let bit = 0; bit < free.length; bit += 1) cells[free[bit]] = (mask >> bit) & 1;
    if (!bruteAnalyze(cells, draft.columns, draft.rows, draft.maxFloat).valid
      || maxShafts !== null && bruteShaftCount(cells, draft.columns, draft.rows) > maxShafts) continue;
    const changes = cells.reduce((count, value, index) => count + Number(value !== draft.cells[index]), 0);
    if (changes < minimum) {
      minimum = changes;
      witnesses.length = 0;
    }
    if (changes === minimum) witnesses.push(cells);
  }
  return { minimum: Number.isFinite(minimum) ? minimum : null, witnesses };
}

function seamPattern() {
  const draft = makeDraft();
  draft.cells.splice(0, 4, 1, 1, 0, 1);
  return draft;
}

test('periodic analysis matches independent window, violation-cell, and maximum-run enumeration', () => {
  const draft = seamPattern();
  const expected = bruteAnalyze(draft.cells, draft.columns, draft.rows, draft.maxFloat);
  assert.deepEqual(analyzeDraft(draft), expected);
  assert.deepEqual(expected.violations, [
    { axis: 'row', line: 0, start: 3, indices: [3, 0, 1], value: 1 },
    { axis: 'column', line: 0, start: 3, indices: [12, 0, 4], value: 1 }
  ]);
  assert.equal(expected.maxRowRun, 3);
  assert.equal(expected.maxColumnRun, 3);
});

test('bounded search returns an independently proven minimum edit witness while preserving locks', () => {
  const draft = seamPattern();
  draft.locked = Array(16).fill(true);
  for (const index of [0, 1, 3]) draft.locked[index] = false;
  const source = JSON.stringify(draft);
  const expected = bruteMinimum(draft);
  assert.equal(expected.minimum, 1);
  const result = solveDraft(draft);
  assert.equal(result.status, 'optimal');
  assert.equal(result.exhausted, true);
  assert.equal(result.upperBound, expected.minimum);
  assert.equal(result.lowerBound, expected.minimum);
  assert.equal(result.changes.length, expected.minimum);
  assert.ok(expected.witnesses.some(witness => JSON.stringify(witness) === JSON.stringify(result.cells)));
  assert.deepEqual(result.changes, result.cells.flatMap((value, index) => value === draft.cells[index] ? [] : [index]));
  assert.equal(bruteAnalyze(result.cells, draft.columns, draft.rows, draft.maxFloat).valid, true);
  for (let index = 0; index < draft.locked.length; index += 1) {
    if (draft.locked[index]) assert.equal(result.cells[index], draft.cells[index]);
  }
  assert.equal(JSON.stringify(draft), source);
});

test('already valid binary weave has exact zero edit optimum and locks never change', () => {
  const draft = makeDraft({ locked: Array(16).fill(false).map((_value, index) => index % 3 === 0) });
  assert.equal(bruteAnalyze(draft.cells, 4, 4, 2).valid, true);
  assert.deepEqual(analyzeDraft(draft), bruteAnalyze(draft.cells, 4, 4, 2));
  const expected = bruteMinimum(draft);
  const result = solveDraft(draft);
  assert.equal(expected.minimum, 0);
  assert.equal(result.status, 'optimal');
  assert.equal(result.upperBound, 0);
  assert.equal(result.lowerBound, 0);
  assert.deepEqual(result.cells, draft.cells);
  assert.deepEqual(result.changes, []);
});

test('incompatible locks are proven infeasible by the independent finite oracle', () => {
  const draft = makeDraft({ cells: Array(16).fill(0), locked: Array(16).fill(true) });
  assert.equal(bruteMinimum(draft).minimum, null);
  const result = solveDraft(draft);
  assert.equal(result.status, 'infeasible');
  assert.equal(result.cells, null);
  assert.equal(result.exhausted, true);
  assert.equal(result.upperBound, null);
  assert.equal(result.lowerBound, null);
});

test('search budgets expose unknown, bounded, and proven states without mislabelling the witness', () => {
  const difficult = makeDraft({ cells: Array(16).fill(0) });
  const expected = bruteMinimum(difficult);
  assert.ok(expected.minimum !== null);
  const unknown = solveDraft(difficult, { maxNodes: 0 });
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.nodes, 0);
  assert.equal(unknown.exhausted, false);
  assert.equal(unknown.cells, null);
  assert.equal(unknown.upperBound, null);
  assert.ok(Number.isInteger(unknown.lowerBound));
  const bounded = solveDraft(difficult, { maxNodes: 16 });
  assert.equal(bounded.status, 'bounded');
  assert.equal(bounded.nodes, 16);
  assert.equal(bounded.exhausted, false);
  assert.equal(bruteAnalyze(bounded.cells, difficult.columns, difficult.rows, difficult.maxFloat).valid, true);
  assert.equal(bounded.changes.length, bounded.upperBound);
  assert.ok(bounded.lowerBound <= expected.minimum);
  assert.ok(expected.minimum <= bounded.upperBound);
  const constrained = seamPattern();
  constrained.locked = Array(16).fill(true);
  for (const index of [0, 1, 3]) constrained.locked[index] = false;
  const provenMinimum = bruteMinimum(constrained).minimum;
  const smallBudget = solveDraft(constrained, { maxNodes: 1 });
  assert.equal(smallBudget.nodes, 1);
  assert.ok(['unknown', 'bounded', 'optimal'].includes(smallBudget.status));
  if (smallBudget.status === 'unknown') {
    assert.equal(smallBudget.cells, null);
    assert.equal(smallBudget.upperBound, null);
    assert.ok(smallBudget.lowerBound <= provenMinimum);
  } else {
    assert.ok(bruteAnalyze(smallBudget.cells, constrained.columns, constrained.rows, constrained.maxFloat).valid);
    assert.equal(smallBudget.changes.length, smallBudget.upperBound);
    assert.ok(smallBudget.lowerBound <= provenMinimum);
    assert.ok(provenMinimum <= smallBudget.upperBound);
    if (smallBudget.status === 'optimal') {
      assert.equal(smallBudget.lowerBound, provenMinimum);
      assert.equal(smallBudget.upperBound, provenMinimum);
    } else {
      assert.equal(smallBudget.exhausted, false);
    }
  }
  const proven = solveDraft(constrained, { maxNodes: 30000 });
  assert.equal(proven.status, 'optimal');
  assert.equal(proven.upperBound, provenMinimum);
  assert.equal(proven.lowerBound, provenMinimum);
});

test('seeded 4×4 cases match independent exhaustive analysis and minimum locked edits', () => {
  let seed = 0x51f10a7;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  for (let trial = 0; trial < 12; trial += 1) {
    const cells = Array.from({ length: 16 }, () => random() >>> 31);
    const order = Array.from({ length: 16 }, (_unused, index) => index);
    for (let index = order.length - 1; index > 0; index -= 1) {
      const swap = random() % (index + 1);
      [order[index], order[swap]] = [order[swap], order[index]];
    }
    const freeCount = 1 + trial % 8;
    const locked = Array(16).fill(true);
    for (const index of order.slice(0, freeCount)) locked[index] = false;
    const draft = makeDraft({ maxFloat: 1 + trial % 3, cells, locked });
    const source = JSON.stringify(draft);
    const expectedAnalysis = bruteAnalyze(draft.cells, 4, 4, draft.maxFloat);
    assert.deepEqual(analyzeDraft(draft), expectedAnalysis, `analysis trial ${trial}`);
    const expected = bruteMinimum(draft);
    const result = solveDraft(draft);
    if (expected.minimum === null) {
      assert.equal(result.status, 'infeasible', `solver trial ${trial}`);
      assert.equal(result.cells, null);
      assert.equal(result.exhausted, true);
    } else {
      assert.equal(result.status, 'optimal', `solver trial ${trial}`);
      assert.equal(result.upperBound, expected.minimum, `objective upper trial ${trial}`);
      assert.equal(result.lowerBound, expected.minimum, `objective lower trial ${trial}`);
      assert.ok(expected.witnesses.some(witness => JSON.stringify(witness) === JSON.stringify(result.cells)),
        `solver witness trial ${trial}`);
      assert.equal(bruteAnalyze(result.cells, 4, 4, draft.maxFloat).valid, true);
      for (let index = 0; index < locked.length; index += 1) {
        if (locked[index]) assert.equal(result.cells[index], cells[index], `locked cell ${index} trial ${trial}`);
      }
    }
    assert.equal(JSON.stringify(draft), source, `source preserved trial ${trial}`);
  }
});

test('an independent shaft cap creates a distinct exact repair objective', () => {
  const draft = makeDraft({ maxFloat: 3, cells: [
    ...[1, 1, 0, 1],
    ...[1, 0, 1, 0],
    ...[0, 1, 0, 1],
    ...[1, 0, 1, 0]
  ] });
  draft.locked.fill(true);
  draft.locked[0] = false;
  const original = solveDraft(draft);
  assert.equal(original.status, 'optimal');
  assert.equal(original.upperBound, 0);
  assert.equal(bruteShaftCount(original.cells, 4, 4), 3);
  const capped = solveDraft(draft, { maxShafts: 2 });
  assert.equal(capped.status, 'optimal');
  assert.equal(capped.maxShafts, 2);
  assert.equal(capped.upperBound, 1);
  assert.equal(capped.lowerBound, 1);
  assert.deepEqual(capped.changes, [0]);
  assert.equal(bruteShaftCount(capped.cells, 4, 4), 2);
  assert.equal(analyzeDraft({ ...draft, cells: capped.cells }).valid, true);
  const impossible = solveDraft(draft, { maxShafts: 1 });
  assert.equal(impossible.status, 'infeasible');
  assert.equal(impossible.maxShafts, 1);
});

test('bounded binary search under a shaft cap matches independent 4×4 completion enumeration', () => {
  let seed = 0xa5ec2519;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  for (let trial = 0; trial < 8; trial += 1) {
    const cells = Array.from({ length: 16 }, () => random() >>> 31);
    const locked = Array.from({ length: 16 }, () => random() >>> 30 !== 0);
    const draft = makeDraft({ maxFloat: 1 + trial % 3, cells, locked });
    for (const maxShafts of [1, 2, 3, 4]) {
      const oracle = bruteMinimum(draft, maxShafts);
      const result = solveDraft(draft, { maxNodes: 250000, maxShafts });
      if (oracle.minimum === null) {
        assert.equal(result.status, 'infeasible', `trial ${trial}, limit ${maxShafts}`);
      } else {
        assert.equal(result.status, 'optimal', `trial ${trial}, limit ${maxShafts}`);
        assert.equal(result.upperBound, oracle.minimum, `upper trial ${trial}, limit ${maxShafts}`);
        assert.equal(result.lowerBound, oracle.minimum, `lower trial ${trial}, limit ${maxShafts}`);
        assert.ok(analyzeDraft({ ...draft, cells: result.cells }).valid);
        assert.ok(bruteShaftCount(result.cells, 4, 4) <= maxShafts);
        for (let index = 0; index < locked.length; index += 1) {
          if (locked[index]) assert.equal(result.cells[index], cells[index]);
        }
      }
    }
  }
});

test('the 12×10 starter reaches its globally optimal 37-edit weave within the advertised budget', () => {
  const draft = makeStarterDraft();
  const result = solveDraft(draft, { maxNodes: 240000 });
  assert.equal(result.status, 'optimal');
  assert.equal(result.upperBound, 37);
  assert.equal(result.lowerBound, 37);
  assert.equal(result.changes.length, 37);
  assert.equal(analyzeDraft({ ...draft, cells: result.cells }).valid, true);
  for (let index = 0; index < draft.locked.length; index += 1) {
    if (draft.locked[index]) assert.equal(result.cells[index], draft.cells[index], `locked cell ${index}`);
  }
});

test('shaft caps trade thread edits for capacity, with exact frontier-closed minima', () => {
  const draft = makeStarterDraft();
  const expected = new Map([[2, 55], [3, 47], [4, 39], [5, 39], [6, 37]]);
  for (const [maxShafts, changes] of expected) {
    const result = solveDraft(draft, { maxNodes: 240000, maxShafts });
    assert.equal(result.status, 'optimal', `shaft cap ${maxShafts}`);
    assert.equal(result.maxShafts, maxShafts);
    assert.equal(result.upperBound, changes, `upper shaft cap ${maxShafts}`);
    assert.equal(result.lowerBound, changes, `lower shaft cap ${maxShafts}`);
    assert.equal(result.changes.length, changes);
    assert.ok(bruteShaftCount(result.cells, draft.columns, draft.rows) <= maxShafts);
    assert.equal(analyzeDraft({ ...draft, cells: result.cells }).valid, true);
  }
});

test('validation rejects malformed and sparse binary drafts and invalid node budgets', () => {
  const valid = makeDraft();
  const sparseCells = [...valid.cells];
  delete sparseCells[5];
  const sparseLocks = [...valid.locked];
  delete sparseLocks[7];
  for (const draft of [
    { ...valid, schemaVersion: 2 }, { ...valid, extra: true }, { ...valid, maxFloat: 0 },
    { ...valid, maxFloat: 4 }, { ...valid, cells: valid.cells.slice(1) },
    { ...valid, cells: sparseCells }, { ...valid, cells: [...valid.cells, 0] },
    { ...valid, cells: valid.cells.map((value, index) => index === 2 ? 2 : value) },
    { ...valid, cells: valid.cells.map((value, index) => index === 2 ? false : value) },
    { ...valid, locked: sparseLocks }, { ...valid, locked: valid.locked.map((value, index) => index === 1 ? 0 : value) },
    { ...valid, locked: valid.locked.slice(1) },
    { ...valid, columns: 3 }, { ...valid, rows: 17 }
  ]) assert.throws(() => validateDraft(draft));
  for (const options of [null, [], { maxNodes: -1 }, { maxNodes: 1.5 }, { maxNodes: 1000001 },
    { maxShafts: 0 }, { maxShafts: 16 }, { maxShafts: 1.5 }, { unknown: 1 }]) {
    assert.throws(() => solveDraft(valid, options));
  }
});

test('vector export retains drawdown cells and labels the missing physical weave model', () => {
  const draft = makeDraft({ columns: 6, rows: 4 });
  const svg = renderPatternSvg(draft);
  assert.match(svg, /viewBox="0 0 6 4"/);
  assert.equal([...svg.matchAll(/<rect\b/g)].length, 24);
  assert.match(svg, /x="0" y="0" width="1" height="1" fill="#f3deaa"/);
  assert.match(svg, /x="1" y="0" width="1" height="1" fill="#263b30"/);
  assert.match(svg, /深色交点表示经线在上，浅色交点表示纬线在上。此图没有物理尺度/);
  assert.doesNotMatch(svg, /<script\b|href=|millimeter|织机/);
  assert.throws(() => renderPatternSvg({ ...draft, cells: draft.cells.slice(1) }));
});

test('back-face drawdown swaps crossing ownership without changing the weave', () => {
  assert.equal(surfaceInterlacement(1, 'front'), 1);
  assert.equal(surfaceInterlacement(0, 'front'), 0);
  assert.equal(surfaceInterlacement(1, 'back'), 0);
  assert.equal(surfaceInterlacement(0, 'back'), 1);
  assert.equal(surfaceInterlacement(surfaceInterlacement(1, 'back'), 'back'), 1);
  assert.throws(() => surfaceInterlacement(2, 'front'));
  assert.throws(() => surfaceInterlacement(1, 'outside'));
});
