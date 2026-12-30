import assert from 'node:assert/strict';
import test from 'node:test';
import {scanWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {suggestLiftplanRepair, WHOLE_LIFTPLAN_REPAIR_MAX_CANDIDATE_EVALUATIONS}
  from '../public/floatkeeper/whole-liftplan-repair.mjs';
import {parseWholeWif, replaceLiftplan} from '../public/floatkeeper/whole-wif.mjs';

function makeWif({threading, liftplan, risingShed = true, shafts = 4, tieup = null}) {
  const entries = selections => selections.map((selection, index) =>
    (index + 1) + '=' + (selection.length ? selection.join(',') : '0')).join('\n');
  return '[WIF]\nVersion=1.1\n[CONTENTS]\nWEAVING=yes\nWARP=yes\nWEFT=yes\nTHREADING=yes\nLIFTPLAN=yes\n'
    + (tieup === null ? '' : 'TIEUP=yes\n')
    + '[WEAVING]\nShafts=' + shafts + '\nTreadles=' + (tieup?.length ?? 0)
    + '\nRising Shed=' + (risingShed ? 'yes' : 'no')
    + '\n[WARP]\nThreads=' + threading.length + '\n[WEFT]\nThreads=' + liftplan.length
    + '\n[THREADING]\n' + threading.map((entry, index) =>
      (index + 1) + '=' + (Array.isArray(entry) ? entry.join(',') : entry)).join('\n')
    + (tieup === null ? '' : '\n[TIEUP]\n' + entries(tieup))
    + '\n[LIFTPLAN]\n' + entries(liftplan) + '\n';
}

function makeModel(options) {
  return parseWholeWif(makeWif(options));
}

function sourceDesign(risingShed = true) {
  return makeModel({threading: [1, 2, 3, 4],
    liftplan: [[4, 3, 2, 1], [1, 2, 3, 4], [1, 2, 3, 4], [1, 3], [2, 4], [1, 2, 3, 4]], risingShed});
}

test('AdaCAD #25 cross-axis counterexample is repaired in one whole-draft pick edit', () => {
  const source = makeWif({threading: [1, 2, 3], shafts: 3, liftplan: [[2, 3], [1, 3], [3]]});
  const model = parseWholeWif(source);
  assert.deepEqual(model.cells, [0, 1, 1, 1, 0, 1, 0, 0, 1]);
  assert.equal(scannedPenalty(model, model.cells, 2), 1);
  const initial = scanWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells}, 2);
  assert.deepEqual(initial.violations.map(({axis, line, length}) => ({axis, line, length})),
    [{axis: 'warp', line: 2, length: 3}]);

  const result = suggestLiftplanRepair(model, 2, {maxChanges: 1});
  assert.equal(result.beforePenalty, 1);
  assert.equal(result.afterPenalty, 0);
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].changedCells, 1);
  assert.deepEqual(result.changes[0], {row: 0, before: [2, 3], after: [2], changedCells: 1});
  assert.deepEqual(model.cells, [0, 1, 1, 1, 0, 1, 0, 0, 1]);

  const repaired = parseWholeWif(replaceLiftplan(source, result.liftplan));
  assert.deepEqual(repaired.cells, [0, 1, 0, 1, 0, 1, 0, 0, 1]);
  assert.deepEqual(scanWholeDraft({columns: repaired.columns, rows: repaired.rows, cells: repaired.cells}, 2).violations, []);
});

function pattern(model, liftplan) {
  return liftplan.flatMap(selection => {
    const selected = new Set(selection);
    return model.threading.map(entry => {
      const raised = [].concat(entry).some(shaft => selected.has(shaft));
      return Number(model.risingShed ? raised : !raised);
    });
  });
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

function scannedPenalty(model, cells, limit) {
  const result = scanWholeDraft({columns: model.columns, rows: model.rows, cells}, limit);
  assert.equal(result.periodic, false);
  const total = result.violations.reduce((sum, span) => sum + span.length - limit, 0);
  assert.equal(total, penalty(cells, model.columns, model.rows, limit));
  return total;
}

function selections(original, shafts) {
  const result = [[...original]];
  for (let shaft = 1; shaft <= shafts; shaft += 1) {
    const toggled = new Set(original);
    if (toggled.has(shaft)) toggled.delete(shaft);
    else toggled.add(shaft);
    result.push([...toggled].sort((first, second) => first - second));
  }
  return result;
}

function compareCandidates(first, second) {
  if (first.afterPenalty !== second.afterPenalty) return first.afterPenalty - second.afterPenalty;
  if (first.changedCells !== second.changedCells) return first.changedCells - second.changedCells;
  if (first.row !== second.row) return first.row - second.row;
  for (let index = 0; index < Math.min(first.after.length, second.after.length); index += 1) {
    if (first.after[index] !== second.after[index]) return first.after[index] - second.after[index];
  }
  return first.after.length - second.after.length;
}

function independentGreedy(model, limit, {startPick = 0, endPick = model.rows - 1, maxChanges = 8, lockedPicks = []} = {}) {
  const liftplan = model.liftplan.map(selection => [...selection]);
  const unavailable = new Set(lockedPicks);
  const changes = [];
  let cells = [...model.cells];
  let currentPenalty = scannedPenalty(model, cells, limit);
  for (let step = 0; step < maxChanges && currentPenalty > 0; step += 1) {
    const candidates = [];
    for (let row = startPick; row <= endPick; row += 1) {
      if (unavailable.has(row)) continue;
      for (const after of selections(model.liftplan[row], model.shafts)) {
        const candidatePicks = liftplan.map(selection => [...selection]);
        candidatePicks[row] = after;
        const candidateCells = pattern(model, candidatePicks);
        const changedCells = cells.reduce((sum, value, index) => sum + Number(value !== candidateCells[index]), 0);
        const afterPenalty = scannedPenalty(model, candidateCells, limit);
        if (changedCells && afterPenalty < currentPenalty) candidates.push({row, after, changedCells, afterPenalty});
      }
    }
    candidates.sort(compareCandidates);
    if (!candidates.length) break;
    const best = candidates[0];
    changes.push({row: best.row, before: [...liftplan[best.row]], after: [...best.after], changedCells: best.changedCells});
    liftplan[best.row] = [...best.after];
    unavailable.add(best.row);
    cells = pattern(model, liftplan);
    currentPenalty = best.afterPenalty;
  }
  return {liftplan, cells, changes, afterPenalty: currentPenalty};
}

function checkCandidate(model, result, limit) {
  assert.equal(result.treadling, null);
  assert.equal(Object.hasOwn(result, 'tieup'), false);
  assert.deepEqual(result.cells, pattern(model, result.liftplan));
  assert.equal(result.beforePenalty, scannedPenalty(model, model.cells, limit));
  assert.equal(result.afterPenalty, scannedPenalty(model, result.cells, limit));
  assert.equal(result.status, result.changes.length ? 'improved' : 'unchanged');
  assert.equal(result.search.periodic, false);
  assert.equal(result.search.optimal, false);
  assert.equal(result.search.steps, result.changes.length);
  assert.ok(result.search.candidateEvaluations <= result.search.candidateBudget);
  assert.ok(result.search.candidateBudget <= WHOLE_LIFTPLAN_REPAIR_MAX_CANDIDATE_EVALUATIONS);
  const picks = model.liftplan.map(selection => [...selection]);
  let previousCells = [...model.cells];
  let previousPenalty = result.beforePenalty;
  const changedRows = new Set();
  for (const change of result.changes) {
    assert.equal(changedRows.has(change.row), false);
    changedRows.add(change.row);
    assert.deepEqual(change.before, model.liftplan[change.row]);
    const difference = new Set([...change.before, ...change.after]);
    assert.equal([...difference].filter(shaft => change.before.includes(shaft) !== change.after.includes(shaft)).length, 1);
    picks[change.row] = [...change.after];
    const nextCells = pattern(model, picks);
    const nextPenalty = scannedPenalty(model, nextCells, limit);
    assert.ok(nextPenalty < previousPenalty);
    assert.equal(change.changedCells, nextCells.reduce((sum, value, index) => sum + Number(value !== previousCells[index]), 0));
    previousCells = nextCells;
    previousPenalty = nextPenalty;
  }
  assert.deepEqual(result.liftplan, picks);
}

test('rising-shed local liftplan repair matches full-scan greedy choices without changing its source', () => {
  const model = sourceDesign();
  const saved = structuredClone(model);
  const result = suggestLiftplanRepair(model, 2, {maxChanges: 3});
  const expected = independentGreedy(model, 2, {maxChanges: 3});
  assert.equal(result.status, 'improved');
  assert.ok(result.changes.length >= 2);
  assert.ok(result.changes.length <= 3);
  for (const key of ['liftplan', 'cells', 'changes', 'afterPenalty']) assert.deepEqual(result[key], expected[key]);
  checkCandidate(model, result, 2);
  assert.deepEqual(model, saved);
  const reparsed = makeModel({...saved, liftplan: result.liftplan});
  assert.deepEqual(reparsed.cells, result.cells);
  assert.equal(reparsed.tieup, null);
  assert.equal(reparsed.treadling, null);
  assert.deepEqual(reparsed.threading, saved.threading);
  assert.equal(reparsed.risingShed, saved.risingShed);
});

test('sinking-shed candidates complement rising cells and preserve the same deterministic decisions', () => {
  const rising = suggestLiftplanRepair(sourceDesign(), 2, {maxChanges: 3});
  const model = sourceDesign(false);
  const result = suggestLiftplanRepair(model, 2, {maxChanges: 3});
  assert.deepEqual(result.cells, rising.cells.map(value => 1 - value));
  assert.deepEqual(result.liftplan, rising.liftplan);
  assert.deepEqual(result.changes, rising.changes);
  checkCandidate(model, result, 2);
  const reparsed = makeModel({...model, liftplan: result.liftplan});
  assert.equal(reparsed.risingShed, false);
  assert.deepEqual(reparsed.cells, result.cells);
});

test('multi-shaft toggles change only crossings not masked by another affected shaft', () => {
  for (const risingShed of [true, false]) {
    const remove = makeModel({threading: [[1, 2], 1, 2, [2, 1]],
      liftplan: [[1, 2], [1, 2], [1, 2], [1], [2]], shafts: 2, risingShed});
    const removed = suggestLiftplanRepair(remove, 1, {startPick: 0, endPick: 0, maxChanges: 1});
    assert.deepEqual(removed.changes, [{row: 0, before: [1, 2], after: [1], changedCells: 1}]);
    assert.equal(removed.cells[0], remove.cells[0]);
    assert.equal(removed.cells[3], remove.cells[3]);
    checkCandidate(remove, removed, 1);
    const add = makeModel({threading: [[1, 2], 2, 3, 3, 1], liftplan: [[1]], shafts: 3, risingShed});
    const added = suggestLiftplanRepair(add, 2, {maxChanges: 1});
    assert.deepEqual(added.changes, [{row: 0, before: [1], after: [1, 2], changedCells: 1}]);
    assert.equal(added.cells[0], add.cells[0]);
    checkCandidate(add, added, 2);
    for (const [model, result] of [[remove, removed], [add, added]]) {
      const source = makeWif(model);
      const saved = structuredClone(model);
      const output = replaceLiftplan(source, result.liftplan);
      const reparsed = parseWholeWif(output);
      assert.deepEqual(reparsed.cells, result.cells);
      assert.deepEqual(reparsed.threading, model.threading);
      assert.equal(reparsed.risingShed, risingShed);
      assert.equal(output.slice(0, output.indexOf('[LIFTPLAN]')), source.slice(0, source.indexOf('[LIFTPLAN]')));
      assert.deepEqual(model, saved);
    }
  }
});

test('fully masked shaft removals are unchanged cells and cannot manufacture an improvement', () => {
  for (const risingShed of [true, false]) {
    const model = makeModel({threading: [[1, 2], [2, 1]], liftplan: [[1], [1, 2], [2]], shafts: 2, risingShed});
    const result = suggestLiftplanRepair(model, 1, {startPick: 1, endPick: 1, maxChanges: 1});
    assert.equal(result.status, 'unchanged');
    assert.equal(result.search.stopReason, 'local-minimum');
    assert.deepEqual(result.changes, []);
    assert.deepEqual(result.cells, model.cells);
    assert.deepEqual(result.liftplan, model.liftplan);
    assert.ok(result.beforePenalty > 0);
    checkCandidate(model, result, 1);
  }
});

test('protected blocks allow actual unprotected shaft changes despite multi-shaft overlap on the same pick', () => {
  for (const risingShed of [true, false]) {
    const model = makeModel({threading: [[1, 2], 1, 2, [2, 1]],
      liftplan: [[1, 2], [1, 2], [1, 2], [1], [2]], shafts: 2, risingShed});
    const protectedRegions = [{startRow: 0, endRow: 0, startColumn: 0, endColumn: 1},
      {startRow: 0, endRow: 0, startColumn: 3, endColumn: 3}];
    const settings = {startPick: 0, endPick: 0, maxChanges: 1};
    const result = suggestLiftplanRepair(model, 1, {...settings, protectedRegions});
    assert.deepEqual(result.changes, [{row: 0, before: [1, 2], after: [1], changedCells: 1}]);
    assert.equal(result.cells[2], 1 - model.cells[2]);
    for (const column of [0, 1, 3]) assert.equal(result.cells[column], model.cells[column]);
    checkCandidate(model, result, 1);
    const blocked = suggestLiftplanRepair(model, 1, {...settings, protectedRegions: [...protectedRegions,
      {startRow: 0, endRow: 0, startColumn: 2, endColumn: 2}]});
    assert.equal(blocked.status, 'unchanged');
    assert.deepEqual(blocked.cells, model.cells);
    const add = makeModel({threading: [[1, 2], 2, 3, 3, 1], liftplan: [[1]], shafts: 3, risingShed});
    const added = suggestLiftplanRepair(add, 2, {maxChanges: 1, protectedRegions: [
      {startRow: 0, endRow: 0, startColumn: 0, endColumn: 0}]});
    assert.deepEqual(added.changes, [{row: 0, before: [1], after: [1, 2], changedCells: 1}]);
    assert.equal(added.cells[0], add.cells[0]);
    checkCandidate(add, added, 2);
    assert.deepEqual(suggestLiftplanRepair(model, 1, {...settings, protectedRegions: []}),
      suggestLiftplanRepair(model, 1, settings));
  }
});

test('liftplan protection validates every rectangle before a zero-step return', () => {
  const model = sourceDesign();
  for (const protectedRegions of [null, [{startRow: 0, endRow: model.rows, startColumn: 0, endColumn: 0}],
    [{startRow: 0, endRow: 0, startColumn: 0, endColumn: model.columns}]]) {
    assert.throws(() => suggestLiftplanRepair(model, 2, {maxChanges: 0, protectedRegions}), /保护组织块/u);
  }
});

test('empty liftplans are valid source rows and valid shaft-removal candidates in either shed direction', () => {
  for (const risingShed of [true, false]) {
    const add = makeModel({threading: [1, 2, 1, 2], liftplan: [[1], [], [1]], shafts: 2, risingShed});
    const added = suggestLiftplanRepair(add, 1, {startPick: 1, endPick: 1, maxChanges: 1});
    assert.deepEqual(added.changes, [{row: 1, before: [], after: [2], changedCells: 2}]);
    assert.equal(added.afterPenalty, 0);
    checkCandidate(add, added, 1);
    const remove = makeModel({threading: [1], liftplan: [[1], [1], [1], [1], [1]], shafts: 1, risingShed});
    const removed = suggestLiftplanRepair(remove, 2, {maxChanges: 1});
    assert.deepEqual(removed.changes, [{row: 2, before: [1], after: [], changedCells: 1}]);
    assert.equal(removed.afterPenalty, 0);
    checkCandidate(remove, removed, 2);
    assert.deepEqual(makeModel({...remove, liftplan: removed.liftplan}).cells, removed.cells);
  }
});

test('candidates stay one shaft from each original row and each row can be adopted at most once', () => {
  const model = sourceDesign();
  const result = suggestLiftplanRepair(model, 1, {maxChanges: 8});
  assert.ok(result.changes.length > 1);
  assert.ok(result.changes.length <= model.rows);
  checkCandidate(model, result, 1);
  for (let row = 0; row < model.rows; row += 1) {
    const candidates = selections(model.liftplan[row], model.shafts);
    assert.ok(candidates.some(selection => selection.length === result.liftplan[row].length
      && selection.every((shaft, index) => shaft === result.liftplan[row][index])));
  }
});

test('inclusive zero-based ranges and protected rows retain exact original row order', () => {
  const model = sourceDesign();
  const options = {startPick: 1, endPick: 4, maxChanges: 8, lockedPicks: [2, 0]};
  const savedOptions = structuredClone(options);
  const result = suggestLiftplanRepair(model, 2, options);
  assert.ok(result.changes.length > 0);
  assert.ok(result.changes.every(({row}) => [1, 3, 4].includes(row)));
  for (const row of [0, 2, 5]) assert.deepEqual(result.liftplan[row], model.liftplan[row]);
  assert.deepEqual(result.changes, independentGreedy(model, 2, options).changes);
  assert.deepEqual(options, savedOptions);
  checkCandidate(model, result, 2);
  const allLocked = suggestLiftplanRepair(model, 2, {lockedPicks: [5, 4, 3, 2, 1, 0]});
  assert.equal(allLocked.status, 'unchanged');
  assert.equal(allLocked.search.stopReason, 'no-editable-picks');
  assert.equal(allLocked.search.candidateBudget, 0);
  assert.equal(allLocked.search.candidateEvaluations, 0);
  assert.deepEqual(allLocked.liftplan, model.liftplan);
});

test('ties prefer fewer changed cells, then the earlier row, then numeric liftplan lexicographic order', () => {
  const fewer = makeModel({threading: [3, 2, 3, 1], liftplan: [[1, 2, 3]], shafts: 3});
  const fewerResult = suggestLiftplanRepair(fewer, 2, {maxChanges: 1});
  assert.deepEqual(fewerResult.changes, [{row: 0, before: [1, 2, 3], after: [1, 3], changedCells: 1}]);
  const earlier = makeModel({threading: [1, 2], liftplan: [[1, 2], [1, 2]], shafts: 2});
  const earlierResult = suggestLiftplanRepair(earlier, 1, {maxChanges: 1});
  assert.deepEqual(earlierResult.changes, [{row: 0, before: [1, 2], after: [1], changedCells: 1}]);
  const numeric = makeModel({threading: [2, 10, 2, 10], liftplan: [[10, 2]], shafts: 10});
  const numericResult = suggestLiftplanRepair(numeric, 2, {maxChanges: 1});
  assert.deepEqual(numericResult.changes, [{row: 0, before: [10, 2], after: [2], changedCells: 2}]);
  for (const [model, result, limit] of [[fewer, fewerResult, 2], [earlier, earlierResult, 1], [numeric, numericResult, 2]]) {
    assert.deepEqual(result.changes, independentGreedy(model, limit, {maxChanges: 1}).changes);
    checkCandidate(model, result, limit);
  }
});

test('the score is nonperiodic and includes the whole draft beyond the editable row range', () => {
  const openEdges = makeModel({threading: [1, 1, 2, 1], liftplan: [[1]], shafts: 2});
  const unchanged = suggestLiftplanRepair(openEdges, 2);
  assert.equal(unchanged.beforePenalty, 0);
  assert.equal(unchanged.status, 'unchanged');
  assert.equal(unchanged.search.stopReason, 'penalty-zero');
  assert.equal(unchanged.search.candidateEvaluations, 0);
  const whole = makeModel({threading: [1], liftplan: Array.from({length: 7}, () => [1]), shafts: 1});
  const result = suggestLiftplanRepair(whole, 2, {startPick: 2, endPick: 2, maxChanges: 1});
  assert.equal(result.beforePenalty, 5);
  assert.equal(result.afterPenalty, 2);
  assert.deepEqual(result.changes, [{row: 2, before: [1], after: [], changedCells: 1}]);
  checkCandidate(whole, result, 2);
});

test('local minima and zero changes return unchanged drafts without an optimality claim', () => {
  const model = makeModel({threading: [1, 1, 1], liftplan: [[1], [], [1]], shafts: 1});
  const result = suggestLiftplanRepair(model, 1);
  assert.equal(result.status, 'unchanged');
  assert.equal(result.beforePenalty, 6);
  assert.equal(result.afterPenalty, 6);
  assert.equal(result.search.stopReason, 'local-minimum');
  assert.equal(result.search.candidateEvaluations, 6);
  checkCandidate(model, result, 1);
  const noChanges = suggestLiftplanRepair(sourceDesign(), 2, {maxChanges: 0});
  assert.equal(noChanges.search.stopReason, 'change-limit');
  assert.equal(noChanges.search.candidateBudget, 0);
  assert.equal(noChanges.search.candidateEvaluations, 0);
  assert.deepEqual(noChanges.liftplan, sourceDesign().liftplan);
});

test('every small original-row neighbour reconstructs the same cells and full-scan score as its candidate', () => {
  const originals = [[], [3, 1], [3, 2, 1], [2]];
  for (let sample = 0; sample < originals.length ** 3; sample += 1) {
    const liftplan = Array.from({length: 3}, (_unused, row) =>
      originals[Math.floor(sample / originals.length ** row) % originals.length]);
    for (const risingShed of [true, false]) {
      const model = makeModel({threading: [1, 2, 1, 3], liftplan, risingShed});
      for (let row = 0; row < model.rows; row += 1) {
        for (const after of selections(model.liftplan[row], model.shafts)) {
          const candidate = model.liftplan.map(selection => [...selection]);
          candidate[row] = after;
          const cells = pattern(model, candidate);
          const reparsed = makeModel({...model, liftplan: candidate});
          assert.deepEqual(reparsed.cells, cells);
          assert.deepEqual(reparsed.liftplan, candidate);
          for (const limit of [1, 2, 3]) scannedPenalty(model, cells, limit);
        }
      }
      for (const limit of [1, 2, 3]) {
        const options = {maxChanges: 2, lockedPicks: sample % 2 ? [0] : []};
        const expected = independentGreedy(model, limit, options);
        const result = suggestLiftplanRepair(model, limit, options);
        for (const key of ['liftplan', 'cells', 'changes', 'afterPenalty']) assert.deepEqual(result[key], expected[key]);
        checkCandidate(model, result, limit);
      }
    }
  }
});

test('multi-shaft incremental liftplan scoring matches full-scan greedy neighbours in both shed directions', () => {
  const originals = [[], [2, 1], [3, 2, 1], [2]];
  for (const threading of [[[1, 2], 2, [1, 3], 3], [[1, 2, 3], [2, 1], [3], 1]]) {
    for (let sample = 0; sample < originals.length ** 3; sample += 1) {
      const liftplan = Array.from({length: 3}, (_unused, row) =>
        originals[Math.floor(sample / originals.length ** row) % originals.length]);
      for (const risingShed of [true, false]) {
        const model = makeModel({threading, liftplan, risingShed});
        const saved = structuredClone(model);
        for (const limit of [1, 2, 3]) {
          const options = {maxChanges: 2, lockedPicks: sample % 2 ? [0] : []};
          const expected = independentGreedy(model, limit, options);
          const result = suggestLiftplanRepair(model, limit, options);
          for (const key of ['liftplan', 'cells', 'changes', 'afterPenalty']) assert.deepEqual(result[key], expected[key]);
          checkCandidate(model, result, limit);
          assert.deepEqual(makeModel({...model, liftplan: result.liftplan}).cells, result.cells);
        }
        assert.deepEqual(model, saved);
      }
    }
  }
});

test('the exact 250000-candidate boundary is allowed and excess budgets reject before search', () => {
  assert.equal(WHOLE_LIFTPLAN_REPAIR_MAX_CANDIDATE_EVALUATIONS, 250000);
  const within = makeModel({threading: [1], liftplan: Array.from({length: 500}, () => [1]), shafts: 499});
  const result = suggestLiftplanRepair(within, 1, {maxChanges: 1});
  assert.equal(result.search.maxCandidateEvaluations, 250000);
  assert.equal(result.search.candidateBudget, 250000);
  assert.equal(result.search.candidateEvaluations, 250000);
  checkCandidate(within, result, 1);
  const over = makeModel({threading: [1], liftplan: Array.from({length: 501}, () => [1]), shafts: 499});
  const saved = structuredClone(over);
  assert.throws(() => suggestLiftplanRepair(over, 1, {maxChanges: 1}), /候选提综预算超限/u);
  assert.deepEqual(over, saved);
  const locked = suggestLiftplanRepair(over, 1, {maxChanges: 1, lockedPicks: [0]});
  assert.equal(locked.search.candidateBudget, 250000);
  assert.ok(locked.changes.every(({row}) => row !== 0));
  const narrow = suggestLiftplanRepair(over, 1, {startPick: 10, endPick: 11, maxChanges: 8});
  assert.equal(narrow.search.candidateBudget, 1500);
  assert.equal(narrow.search.candidateEvaluations, 1500);
  assert.equal(narrow.changes.length, 1);
  assert.equal(narrow.search.stopReason, 'local-minimum');
  checkCandidate(over, narrow, 1);
  const largest = makeModel({threading: [1], liftplan: Array.from({length: 512}, () => [1]), shafts: 512});
  assert.throws(() => suggestLiftplanRepair(largest, 1), /候选提综预算超限/u);
  assert.equal(suggestLiftplanRepair(largest, 1, {maxChanges: 0}).search.candidateBudget, 0);
  assert.equal(suggestLiftplanRepair(largest, 1, {lockedPicks: Array.from({length: 512}, (_unused, row) => row)})
    .search.candidateEvaluations, 0);
});

test('valid unused tie-up metadata is preserved in its source and never synthesized in the result', () => {
  const model = makeModel({threading: [1, 2], liftplan: [[1, 2], [1, 2]], shafts: 2, tieup: [[2, 1], []]});
  const saved = structuredClone(model);
  const result = suggestLiftplanRepair(model, 1, {maxChanges: 1});
  checkCandidate(model, result, 1);
  assert.deepEqual(model, saved);
  const reparsed = makeModel({...model, liftplan: result.liftplan});
  assert.deepEqual(reparsed.tieup, model.tieup);
  assert.equal(reparsed.treadling, null);
});

test('rejects inconsistent or malformed liftplan-only models even outside the editable range', () => {
  const model = sourceDesign();
  const mutations = [
    source => { source.mode = 'both'; },
    source => { source.mode = 'tieup'; },
    source => { source.treadling = []; },
    source => { source.risingShed = 1; },
    source => { source.columns = 0; },
    source => { source.rows = 513; },
    source => { source.shafts = 513; },
    source => { source.treadles = -1; },
    source => { source.threading[0] = [1, 2]; },
    source => { source.threading[0] = 0; },
    source => { source.threading[0] = 5; },
    source => { delete source.threading[0]; },
    source => { source.liftplan = null; },
    source => { source.liftplan.pop(); },
    source => { source.liftplan[0] = [1, 1]; },
    source => { source.liftplan[0] = [0]; },
    source => { source.liftplan[0] = [5]; },
    source => { delete source.liftplan[0][0]; },
    source => { source.effectiveLiftplan[5] = []; },
    source => { delete source.effectiveLiftplan; },
    source => { source.cells[source.cells.length - 1] ^= 1; },
    source => { source.cells[0] = 2; },
    source => { delete source.cells[0]; },
    source => { source.cells.extra = 0; },
    source => { source.tieup = [[1]]; }
  ];
  for (const mutate of mutations) {
    const invalid = structuredClone(model);
    mutate(invalid);
    assert.throws(() => suggestLiftplanRepair(invalid, 2, {startPick: 0, endPick: 0, maxChanges: 0, lockedPicks: [5]}));
  }
  for (const invalid of [null, [], Object.create(model)]) assert.throws(() => suggestLiftplanRepair(invalid, 2));
  let accessed = false;
  const invalid = structuredClone(model);
  Object.defineProperty(invalid.cells, '0', {enumerable: true, get() { accessed = true; return 1; }});
  assert.throws(() => suggestLiftplanRepair(invalid, 2), /访问器/u);
  assert.equal(accessed, false);
  Object.defineProperty(invalid, 'mode', {enumerable: true, get() { accessed = true; return 'liftplan'; }});
  assert.throws(() => suggestLiftplanRepair(invalid, 2), /访问器/u);
  assert.equal(accessed, false);
});

test('validates dense multi-shaft threading before searching and rejects accessors without reading them', () => {
  const model = sourceDesign();
  const singletonArrays = {...model, threading: model.threading.map(shaft => [shaft])};
  assert.deepEqual(suggestLiftplanRepair(singletonArrays, 2, {maxChanges: 0}).cells, model.cells);
  const extra = [1, 2]; extra.extra = 3;
  const symbol = [1, 2]; symbol[Symbol('extra')] = 3;
  const hidden = [1, 2]; Object.defineProperty(hidden, '0', {enumerable: false});
  for (const entry of [[], [1, 1], [0, 1], [1, 5], ['1', 2], [1, 1.5], [1, NaN], [1, undefined],
    new Array(2), new Uint8Array([1, 2]), null, extra, symbol, hidden, Object.setPrototypeOf([1, 2], null)]) {
    const invalid = structuredClone(model);
    invalid.threading[invalid.columns - 1] = entry;
    assert.throws(() => suggestLiftplanRepair(invalid, 2, {startPick: 0, endPick: 0, maxChanges: 0}));
  }
  let accessed = false;
  const entry = [1, 2];
  Object.defineProperty(entry, '0', {enumerable: true, get() { accessed = true; return 1; }});
  const invalid = structuredClone(model);
  invalid.threading[0] = entry;
  assert.throws(() => suggestLiftplanRepair(invalid, 2, {maxChanges: 0}), /访问器/u);
  assert.equal(accessed, false);
});

test('rejects malformed options, row protection lists and noninteger limits', () => {
  const model = sourceDesign();
  for (const limit of [0, -1, 1.5, 1025, NaN, Infinity, '2']) assert.throws(() => suggestLiftplanRepair(model, limit), /浮长上限/u);
  const invalidOptions = [null, [], {startPick: -1}, {startPick: 6}, {startPick: 4, endPick: 3},
    {endPick: 6}, {endPick: 1.5}, {maxChanges: -1}, {maxChanges: 9}, {maxChanges: 513}, {maxChanges: 1.5},
    {lockedPicks: null}, {lockedPicks: [0, 0]}, {lockedPicks: [-1]}, {lockedPicks: [6]},
    {lockedPicks: [1.5]}, {lockedPicks: ['1']}, {lockedPicks: new Array(1)}, {unknown: true}];
  for (const options of invalidOptions) assert.throws(() => suggestLiftplanRepair(model, 2, options));
  const extra = [0];
  extra.extra = 1;
  assert.throws(() => suggestLiftplanRepair(model, 2, {lockedPicks: extra}), /保护梭/u);
  let accessed = false;
  const accessor = [0];
  Object.defineProperty(accessor, '0', {enumerable: true, get() { accessed = true; return 0; }});
  assert.throws(() => suggestLiftplanRepair(model, 2, {lockedPicks: accessor}), /保护梭/u);
  assert.equal(accessed, false);
});

test('returned rows, change records and cells are detached from source data and one another', () => {
  const model = sourceDesign();
  const saved = structuredClone(model);
  const result = suggestLiftplanRepair(model, 2, {maxChanges: 1, lockedPicks: [0]});
  assert.equal(result.changes.length, 1);
  const change = result.changes[0];
  const after = [...result.liftplan[change.row]];
  change.after.push(99);
  change.before.push(99);
  assert.deepEqual(result.liftplan[change.row], after);
  result.liftplan[0].push(99);
  result.cells[0] ^= 1;
  assert.deepEqual(model, saved);
});
