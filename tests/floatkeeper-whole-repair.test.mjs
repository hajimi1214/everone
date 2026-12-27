import assert from 'node:assert/strict';
import test from 'node:test';
import {scanWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {suggestTreadlingRepair, WHOLE_REPAIR_MAX_CANDIDATE_EVALUATIONS} from '../public/floatkeeper/whole-repair.mjs';
import {parseWholeWif, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

function makeModel({threading, tieup, treadling, risingShed = true}) {
  const cells = [];
  for (const selected of treadling) {
    const lifted = new Set(selected.flatMap(treadle => tieup[treadle - 1]));
    for (const entry of threading) {
      const raised = [].concat(entry).some(shaft => lifted.has(shaft));
      cells.push(Number(risingShed ? raised : !raised));
    }
  }
  return {columns: threading.length, rows: treadling.length, shafts: 4, treadles: tieup.length,
    risingShed, threading, cells, tieup, treadling};
}

function penalty(cells, columns, rows, limit) {
  let total = 0;
  const check = values => {
    for (let start = 0; start + limit < values.length; start += 1) {
      total += Number(values.slice(start, start + limit + 1).every(value => value === values[start]));
    }
  };
  for (let row = 0; row < rows; row += 1) check(cells.slice(row * columns, (row + 1) * columns));
  for (let column = 0; column < columns; column += 1) {
    check(Array.from({length: rows}, (_unused, row) => cells[row * columns + column]));
  }
  return total;
}

function pattern(model, picks) {
  const cells = [];
  for (const selected of picks) {
    const lifted = new Set(selected.flatMap(treadle => model.tieup[treadle - 1]));
    for (const entry of model.threading) {
      const raised = [].concat(entry).some(shaft => lifted.has(shaft));
      cells.push(Number(model.risingShed ? raised : !raised));
    }
  }
  return cells;
}

function options(model) {
  const unique = new Map();
  for (let treadle = 1; treadle <= model.treadles; treadle += 1) unique.set(String(treadle), [treadle]);
  for (const pick of model.treadling) {
    const normalized = [...pick].sort((first, second) => first - second);
    unique.set(normalized.join(','), normalized);
  }
  return [...unique.values()].sort((first, second) => {
    if (first.length !== second.length) return first.length - second.length;
    for (let index = 0; index < first.length; index += 1) {
      if (first[index] !== second[index]) return first[index] - second[index];
    }
    return 0;
  });
}

function independentOneStep(model, limit, start, end) {
  let best = null;
  let equalBest = [];
  const beforePenalty = penalty(model.cells, model.columns, model.rows, limit);
  for (let row = start; row <= end; row += 1) {
    for (const after of options(model)) {
      const changed = [...after].sort((first, second) => first - second);
      if (changed.length === model.treadling[row].length
        && changed.every((treadle, index) => treadle === [...model.treadling[row]].sort((a, b) => a - b)[index])) continue;
      const treadling = model.treadling.map(pick => [...pick]);
      treadling[row] = changed;
      const cells = pattern(model, treadling);
      const changedCells = cells.reduce((count, value, index) => count + Number(value !== model.cells[index]), 0);
      if (!changedCells) continue;
      const afterPenalty = penalty(cells, model.columns, model.rows, limit);
      if (afterPenalty >= beforePenalty) continue;
      const candidate = {row, before: [...model.treadling[row]],
        after: changed, changedCells, afterPenalty};
      if (!best || candidate.afterPenalty < best.afterPenalty) {
        best = candidate;
        equalBest = [candidate];
      } else if (candidate.afterPenalty === best.afterPenalty) {
        equalBest.push(candidate);
        if (candidate.changedCells < best.changedCells
          || candidate.changedCells === best.changedCells && (candidate.row < best.row
            || candidate.row === best.row && candidate.after.join(',') < best.after.join(','))) best = candidate;
      }
    }
  }
  return {best, equalBest};
}

function sourceDesign() {
  return makeModel({threading: [1, 2, 3, 4], tieup: [[1, 3], [2, 4], [1, 2, 3, 4], [1, 2]],
    treadling: [[3], [3], [3], [1], [2], [1, 2]]});
}

test('protected blocks keep actual crossings while permitting masked multi-shaft changes in the same pick', () => {
  for (const risingShed of [true, false]) {
    const model = makeModel({threading: [[1, 2], 1, 2, [2, 1]], tieup: [[1, 2], [1], [2]],
      treadling: [[1], [1], [1], [2], [3]], risingShed});
    const saved = structuredClone(model);
    const protectedRegions = [{startRow: 0, endRow: 0, startColumn: 0, endColumn: 1},
      {startRow: 0, endRow: 0, startColumn: 3, endColumn: 3}];
    const settings = {startPick: 0, endPick: 0, maxChanges: 1};
    const result = suggestTreadlingRepair(model, 1, {...settings, protectedRegions});
    assert.deepEqual(result.changes, [{row: 0, before: [1], after: [2], changedCells: 1}]);
    assert.equal(result.cells[2], 1 - model.cells[2]);
    for (const column of [0, 1, 3]) assert.equal(result.cells[column], model.cells[column]);
    assert.equal(result.afterPenalty, penalty(result.cells, model.columns, model.rows, 1));
    const blocked = suggestTreadlingRepair(model, 1, {...settings, protectedRegions: [...protectedRegions,
      {startRow: 0, endRow: 0, startColumn: 2, endColumn: 2}]});
    assert.equal(blocked.status, 'unchanged');
    assert.deepEqual(blocked.cells, model.cells);
    assert.deepEqual(blocked.changes, []);
    assert.deepEqual(suggestTreadlingRepair(model, 1, {...settings, protectedRegions: []}),
      suggestTreadlingRepair(model, 1, settings));
    assert.deepEqual(model, saved);
  }
});

test('invalid protected blocks are rejected even when the treadling change budget is zero', () => {
  const model = sourceDesign();
  for (const protectedRegions of [null, [{startRow: 0, endRow: model.rows, startColumn: 0, endColumn: 0}],
    [{startRow: 0, endRow: 0, startColumn: 0, endColumn: 0, extra: true}]]) {
    assert.throws(() => suggestTreadlingRepair(model, 2, {maxChanges: 0, protectedRegions}), /保护组织块/u);
  }
});

test('one bounded WIF treadling edit reduces exact nonperiodic warp-and-weft overlength', () => {
  const model = sourceDesign();
  const before = structuredClone(model);
  const result = suggestTreadlingRepair(model, 2, {maxChanges: 1});
  const expected = independentOneStep(model, 2, 0, model.rows - 1).best;
  assert.ok(expected);
  assert.equal(result.status, 'improved');
  const {afterPenalty, ...expectedChange} = expected;
  assert.deepEqual(result.changes, [expectedChange]);
  assert.equal(result.beforePenalty, penalty(model.cells, model.columns, model.rows, 2));
  assert.equal(result.afterPenalty, expected.afterPenalty);
  assert.deepEqual(result.cells, pattern(model, result.treadling));
  assert.deepEqual(model, before);
});

test('each accepted revision strictly lowers penalty and reports exact changed crossings', () => {
  const model = sourceDesign();
  const result = suggestTreadlingRepair(model, 2, {maxChanges: 3});
  let picks = model.treadling.map(selection => [...selection]);
  let previousPenalty = penalty(model.cells, model.columns, model.rows, 2);
  assert.equal(result.beforePenalty, previousPenalty);
  assert.ok(result.changes.length >= 2);
  assert.ok(result.changes.length <= 3);
  for (const change of result.changes) {
    assert.ok(change.row >= 0 && change.row < model.rows);
    assert.deepEqual(picks[change.row], change.before);
    const previousCells = pattern(model, picks);
    picks[change.row] = [...change.after];
    const cells = pattern(model, picks);
    const nextPenalty = penalty(cells, model.columns, model.rows, 2);
    assert.ok(nextPenalty < previousPenalty);
    assert.equal(change.changedCells, cells.reduce((total, value, index) =>
      total + Number(value !== previousCells[index]), 0));
    previousPenalty = nextPenalty;
  }
  assert.equal(result.afterPenalty, previousPenalty);
  assert.deepEqual(result.treadling, picks);
  assert.deepEqual(result.cells, pattern(model, picks));
});

test('only picks inside the inclusive zero-based requested range can change', () => {
  const model = sourceDesign();
  const result = suggestTreadlingRepair(model, 2, {startPick: 1, endPick: 4, maxChanges: 2});
  assert.ok(result.changes.every(({row}) => row >= 1 && row <= 4));
  for (const row of [0, 5]) assert.deepEqual(result.treadling[row], model.treadling[row]);
  assert.equal(suggestTreadlingRepair(model, 2, {startPick: 2, endPick: 2, maxChanges: 1}).changes
    .some(change => change.row !== 2), false);
});

test('the original used combination is a reusable candidate, but new combinations are not synthesized', () => {
  const model = sourceDesign();
  const candidates = options(model);
  assert.ok(candidates.some(selection => selection.join(',') === '1,2'));
  assert.ok(!candidates.some(selection => selection.join(',') === '1,3'));
  const result = suggestTreadlingRepair(model, 2, {maxChanges: 1});
  assert.ok(result.treadling.every(selection => candidates.some(candidate =>
    candidate.length === selection.length && candidate.every((treadle, index) => treadle === selection[index]))));
});

test('sinking shed and unchanged source direction preserve the exact WIF cell convention', () => {
  const rising = sourceDesign();
  const sinking = makeModel({...rising, risingShed: false});
  assert.deepEqual(sinking.cells, rising.cells.map(value => 1 - value));
  const result = suggestTreadlingRepair(sinking, 2, {maxChanges: 2});
  assert.deepEqual(result.cells, pattern(sinking, result.treadling));
  assert.equal(suggestTreadlingRepair(sinking, 2, {maxChanges: 1}).changes.length <= 1, true);
});

test('multi-shaft treadling changes only crossings not covered by another affected shaft', () => {
  for (const risingShed of [true, false]) {
    const model = makeModel({threading: [[1, 2], 1, 2, [2, 1]], tieup: [[1], [2], [1, 2]],
      treadling: [[3], [3], [3], [1], [2]], risingShed});
    const saved = structuredClone(model);
    const result = suggestTreadlingRepair(model, 1, {startPick: 0, endPick: 0, maxChanges: 1});
    assert.deepEqual(result.changes, [{row: 0, before: [3], after: [1], changedCells: 1}]);
    assert.deepEqual(result.cells, pattern(model, result.treadling));
    assert.deepEqual(result.cells.slice(0, 4), risingShed ? [1, 1, 0, 1] : [0, 0, 1, 0]);
    assert.equal(result.cells[0], model.cells[0]);
    assert.equal(result.cells[3], model.cells[3]);
    const scan = scanWholeDraft({columns: model.columns, rows: model.rows, cells: result.cells}, 1);
    assert.equal(result.afterPenalty, scan.violations.reduce((sum, span) => sum + span.length - 1, 0));
    assert.deepEqual(model, saved);
  }
});

test('multi-shaft WIF treadling repairs reparse with the same threading and exact scan score', () => {
  for (const risingShed of [true, false]) {
    const source = '[WIF]\nVersion=1.1\n[CONTENTS]\nWEAVING=yes\nWARP=yes\nWEFT=yes\n'
      + 'THREADING=yes\nTIEUP=yes\nTREADLING=yes\n[WEAVING]\nShafts=4\nTreadles=4\nRising Shed='
      + (risingShed ? 'yes' : 'no') + '\n[WARP]\nThreads=6\n[WEFT]\nThreads=6\n'
      + '[THREADING]\n1=1,2\n2=2\n3=1\n4=3,4\n5=4\n6=2,3\n'
      + '[TIEUP]\n1=1\n2=2\n3=3\n4=1,2,3,4\n[TREADLING]\n1=4\n2=4\n3=4\n4=1\n5=2\n6=1,2\n';
    const model = parseWholeWif(source);
    const saved = structuredClone(model);
    const result = suggestTreadlingRepair(model, 2, {maxChanges: 3, lockedPicks: [5]});
    assert.equal(result.status, 'improved');
    assert.ok(result.changes.length <= 3);
    const output = replaceTreadling(source, result.treadling);
    const reparsed = parseWholeWif(output);
    assert.deepEqual(reparsed.threading, model.threading);
    assert.deepEqual(reparsed.tieup, model.tieup);
    assert.equal(reparsed.risingShed, risingShed);
    assert.deepEqual(reparsed.cells, result.cells);
    assert.equal(output.slice(0, output.indexOf('[TREADLING]')), source.slice(0, source.indexOf('[TREADLING]')));
    const picks = model.treadling.map(pick => [...pick]);
    let previousCells = [...model.cells];
    let previousPenalty = result.beforePenalty;
    for (const change of result.changes) {
      assert.notEqual(change.row, 5);
      assert.deepEqual(picks[change.row], change.before);
      picks[change.row] = [...change.after];
      const cells = pattern(model, picks);
      const scan = scanWholeDraft({columns: model.columns, rows: model.rows, cells}, 2);
      const nextPenalty = scan.violations.reduce((sum, span) => sum + span.length - 2, 0);
      assert.ok(nextPenalty < previousPenalty);
      assert.equal(change.changedCells, cells.reduce((sum, value, index) => sum + Number(value !== previousCells[index]), 0));
      previousCells = cells;
      previousPenalty = nextPenalty;
    }
    assert.equal(result.afterPenalty, previousPenalty);
    assert.deepEqual(result.cells, previousCells);
    assert.deepEqual(model, saved);
  }
});

test('exhaustive equal-penalty alternatives use fewer crossings and deterministic pick ordering', () => {
  const model = makeModel({threading: [2, 1, 4, 1, 1], tieup: [[3], [2, 3], [2, 4], [1]],
    treadling: [[3], [1, 2], [3, 4], [1, 4], [2]]});
  const result = suggestTreadlingRepair(model, 2, {maxChanges: 1});
  const {best: expected, equalBest} = independentOneStep(model, 2, 0, model.rows - 1);
  assert.ok(expected);
  assert.ok(equalBest.length > 1);
  assert.equal(penalty(model.cells, model.columns, model.rows, 2), 8);
  assert.equal(expected.afterPenalty, 6);
  assert.ok(new Set(equalBest.map(candidate => candidate.changedCells)).size > 1);
  assert.equal(expected.changedCells, Math.min(...equalBest.map(candidate => candidate.changedCells)));
  assert.equal(expected.row, Math.min(...equalBest.filter(candidate => candidate.changedCells === expected.changedCells)
    .map(candidate => candidate.row)));
  const {afterPenalty, ...expectedChange} = expected;
  assert.deepEqual(result.changes, [expectedChange]);
  assert.deepEqual(result.changes, [{row: 4, before: [2], after: [3], changedCells: 1}]);
  assert.equal(result.afterPenalty, afterPenalty);
});

test('a feasible source stays byte-for-byte unchanged and a liftplan-only source is refused', () => {
  const allAlternating = makeModel({threading: [1, 2, 3, 4], tieup: [[1, 3], [2, 4]],
    treadling: [[1], [2], [1], [2], [1], [2]]});
  const saved = structuredClone(allAlternating);
  const unchanged = suggestTreadlingRepair(allAlternating, 2);
  assert.equal(unchanged.status, 'unchanged');
  assert.equal(unchanged.beforePenalty, 0);
  assert.deepEqual(unchanged.treadling, saved.treadling);
  const liftplanOnly = {...saved, tieup: null, treadling: null};
  assert.equal(suggestTreadlingRepair(liftplanOnly, 2).status, 'liftplan-only');
  assert.equal(suggestTreadlingRepair({...saved, treadling: null}, 2).status, 'liftplan-only');
  const noBudget = suggestTreadlingRepair(sourceDesign(), 2, {maxChanges: 0});
  assert.equal(noBudget.status, 'unchanged');
  assert.deepEqual(noBudget.treadling, sourceDesign().treadling);
});

test('incremental candidate scoring matches a full window scan for every small source treadling', () => {
  const tieup = [[1], [2], [3]];
  const combinations = [[1], [2], [3], [2, 1]];
  for (let sample = 0; sample < combinations.length ** 4; sample += 1) {
    const treadling = Array.from({length: 4}, (_unused, row) =>
      combinations[Math.floor(sample / combinations.length ** row) % combinations.length]);
    const model = makeModel({threading: [1, 2, 1, 3], tieup, treadling, risingShed: Boolean(sample % 2)});
    const limit = sample % 3 + 1;
    const expected = independentOneStep(model, limit, 0, model.rows - 1).best;
    const result = suggestTreadlingRepair(model, limit, {maxChanges: 1});
    assert.equal(result.beforePenalty, penalty(model.cells, model.columns, model.rows, limit));
    if (!expected) {
      assert.equal(result.status, 'unchanged', 'sample ' + sample);
      assert.deepEqual(result.treadling, model.treadling);
      assert.deepEqual(result.cells, model.cells);
      assert.equal(result.afterPenalty, result.beforePenalty);
    } else {
      const {afterPenalty, ...expectedChange} = expected;
      assert.deepEqual(result.changes, [expectedChange], 'sample ' + sample);
      assert.equal(result.afterPenalty, afterPenalty, 'sample ' + sample);
      assert.equal(result.afterPenalty, penalty(result.cells, model.columns, model.rows, limit));
    }
  }
});

test('multi-shaft incremental treadling scoring matches independently rebuilt neighbours in both directions', () => {
  const combinations = [[1], [2], [3], [2, 1]];
  for (const threading of [[[1, 2], 2, [3, 1], 3], [[1, 2, 3], [2, 1], [3], 1]]) {
    for (let sample = 0; sample < combinations.length ** 3; sample += 1) {
      const treadling = Array.from({length: 3}, (_unused, row) =>
        combinations[Math.floor(sample / combinations.length ** row) % combinations.length]);
      for (const risingShed of [true, false]) {
        const model = makeModel({threading, tieup: [[1], [2], [3]], treadling, risingShed});
        for (const limit of [1, 2, 3]) {
          const expected = independentOneStep(model, limit, 0, model.rows - 1).best;
          const result = suggestTreadlingRepair(model, limit, {maxChanges: 1});
          assert.deepEqual(result.cells, pattern(model, result.treadling));
          const scan = scanWholeDraft({columns: model.columns, rows: model.rows, cells: result.cells}, limit);
          assert.equal(result.afterPenalty, scan.violations.reduce((sum, span) => sum + span.length - limit, 0));
          assert.equal(result.beforePenalty, penalty(model.cells, model.columns, model.rows, limit));
          if (expected) {
            const {afterPenalty, ...change} = expected;
            assert.deepEqual(result.changes, [change]);
            assert.equal(result.afterPenalty, afterPenalty);
          } else {
            assert.equal(result.status, 'unchanged');
            assert.deepEqual(result.changes, []);
            assert.deepEqual(result.cells, model.cells);
          }
        }
      }
    }
  }
});

test('validates dense multi-shaft threading before search and does not execute array accessors', () => {
  const model = sourceDesign();
  const singletonArrays = {...model, threading: model.threading.map(shaft => [shaft])};
  assert.deepEqual(suggestTreadlingRepair(singletonArrays, 2, {maxChanges: 0}).cells, model.cells);
  const extra = [1, 2]; extra.extra = 3;
  const symbol = [1, 2]; symbol[Symbol('extra')] = 3;
  const hidden = [1, 2]; Object.defineProperty(hidden, '0', {enumerable: false});
  for (const entry of [[], [1, 1], [0, 1], [1, 5], ['1', 2], [1, 1.5], [1, NaN], [1, undefined],
    new Array(2), new Uint8Array([1, 2]), null, extra, symbol, hidden, Object.setPrototypeOf([1, 2], null)]) {
    const invalid = structuredClone(model);
    invalid.threading[invalid.columns - 1] = entry;
    assert.throws(() => suggestTreadlingRepair(invalid, 2, {startPick: 0, endPick: 0, maxChanges: 0}));
  }
  let accessed = false;
  const entry = [1, 2];
  Object.defineProperty(entry, '0', {enumerable: true, get() { accessed = true; return 1; }});
  const invalid = structuredClone(model);
  invalid.threading[0] = entry;
  assert.throws(() => suggestTreadlingRepair(invalid, 2, {maxChanges: 0}), /访问器/u);
  assert.equal(accessed, false);
});

test('192 × 386 and 512 × 512 drafts fit the bounded eight-step sweep; liftplan-only forms do not', () => {
  for (const [columns, rows] of [[192, 386], [512, 512]]) {
    const threading = Array.from({length: columns}, (_unused, column) => column % 4 + 1);
    const tieup = [[1, 3], [2, 4], [1, 2, 3, 4], [1, 2]];
    const alternatives = [[1, 2], [1, 3], [2, 4], [3, 4]];
    const treadling = Array.from({length: rows}, (_unused, row) =>
      row < 80 ? [3] : alternatives[(row - 80) % alternatives.length]);
    const model = makeModel({threading, tieup, treadling});
    const result = suggestTreadlingRepair(model, 3, {maxChanges: 8});
    assert.equal(result.status, 'improved');
    assert.equal(result.cells.length, columns * rows);
    assert.equal(result.changes.length, 8);
    assert.ok(result.afterPenalty < result.beforePenalty);
    assert.ok(result.afterPenalty > 0, 'partial improvement does not claim the original is repaired');
    assert.deepEqual(result.cells, pattern(model, result.treadling));
    assert.equal(result.afterPenalty, penalty(result.cells, columns, rows, 3));
    const rejected = suggestTreadlingRepair({...model, tieup: null, treadling: null}, 3);
    assert.equal(rejected.status, 'liftplan-only');
    assert.equal(rejected.treadling, null);
    assert.deepEqual(rejected.changes, []);
    assert.deepEqual(rejected.cells, model.cells);
    assert.equal(rejected.beforePenalty, result.beforePenalty);
    assert.equal(rejected.afterPenalty, result.beforePenalty);
  }
});

test('rejects inconsistent WIF data, malformed ranges and searches exceeding the preflight budget', () => {
  const model = sourceDesign();
  const inconsistent = structuredClone(model);
  inconsistent.cells[0] = 1 - inconsistent.cells[0];
  assert.throws(() => suggestTreadlingRepair(inconsistent, 2), /重建不一致/);
  delete inconsistent.cells[0];
  assert.throws(() => suggestTreadlingRepair(inconsistent, 2), /不能包含空项/);
  assert.throws(() => suggestTreadlingRepair(model, 2, {startPick: 4, endPick: 3}), /最后可改梭号/);
  assert.throws(() => suggestTreadlingRepair(model, 2, {maxChanges: 999}), /最大修改步数/);
  assert.throws(() => suggestTreadlingRepair(model, 2, {maxChanges: 9}), /最大修改步数/);
  assert.throws(() => suggestTreadlingRepair(model, 0), /浮长上限/);
  const wideCandidates = makeModel({threading: [1, 2, 3, 4], tieup: Array.from({length: 256}, (_unused, index) => [index % 4 + 1]),
    treadling: Array.from({length: 256}, (_unused, index) => [index % 256 + 1])});
  assert.equal(WHOLE_REPAIR_MAX_CANDIDATE_EVALUATIONS, 250000);
  assert.throws(() => suggestTreadlingRepair(wideCandidates, 2, {maxChanges: 8}), /候选踏法预算超限/);
});
