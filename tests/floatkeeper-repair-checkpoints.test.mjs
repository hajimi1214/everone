import assert from 'node:assert/strict';
import test from 'node:test';
import {improveWholeDraft, replayRepairRound} from '../public/floatkeeper/iterative-repair.mjs';
import {parseWholeWif, replaceLiftplan, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

function makeSource({mode = 'liftplan', risingShed = true, threading = [2, 3, 1, 3, 3, 3, 1, 2],
  picks = [[3, 2], [3, 1], [2], [2, 1]], tieup = [[1], [2], [3]], shafts = 3} = {}) {
  const entries = selections => selections.map((selection, index) =>
    (index + 1) + '=' + ([].concat(selection).join(',') || '0'));
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
    ...(mode === 'liftplan' ? ['LIFTPLAN=yes'] : ['TIEUP=yes', 'TREADLING=yes']), '[WEAVING]',
    'Shafts=' + shafts, 'Treadles=' + (mode === 'liftplan' ? 0 : tieup.length),
    'Rising Shed=' + (risingShed ? 'yes' : 'no'), '[WARP]', 'Threads=' + threading.length,
    '[WEFT]', 'Threads=' + picks.length, '[THREADING]', ...entries(threading),
    ...(mode === 'liftplan' ? ['[LIFTPLAN]'] : ['[TIEUP]', ...entries(tieup), '[TREADLING]']),
    ...entries(picks), ''].join('\n');
}

function penalty(model, limit) {
  let total = 0;
  const count = line => {
    for (let start = 0; start + limit < line.length; start += 1) {
      total += Number(line.slice(start, start + limit + 1).every(value => value === line[start]));
    }
  };
  for (let row = 0; row < model.rows; row += 1) count(model.cells.slice(row * model.columns, (row + 1) * model.columns));
  for (let column = 0; column < model.columns; column += 1) {
    count(Array.from({length: model.rows}, (_unused, row) => model.cells[row * model.columns + column]));
  }
  return total;
}

function checkHistory(source, limit, history, options = {}) {
  const saved = structuredClone(history);
  const original = parseWholeWif(source);
  const lifting = original.mode === 'liftplan';
  const picks = (original.liftplan ?? original.treadling).map(selection => [...selection]);
  const replace = lifting ? replaceLiftplan : replaceTreadling;
  for (const checkpoint of history.checkpoints) {
    assert.ok(checkpoint.actions.length <= 8);
    assert.equal(new Set(checkpoint.actions.map(action => action.row)).size, checkpoint.actions.length);
    for (const action of checkpoint.actions) picks[action.row] = [...action.after];
    const expected = parseWholeWif(replace(source, picks));
    const actual = replayRepairRound(source, limit, history, checkpoint.round, options);
    assert.deepEqual(actual.cells, expected.cells);
    assert.deepEqual(actual.liftplan ?? actual.treadling, picks);
    assert.equal(actual.beforePenalty, penalty(original, limit));
    assert.equal(actual.afterPenalty, penalty(expected, limit));
    assert.equal(actual.iterative.selectedRound, checkpoint.round);
    assert.deepEqual(actual.iterative, {...saved, selectedRound: checkpoint.round});
    assert.equal(checkpoint.changedCells, expected.cells.reduce((sum, value, index) =>
      sum + Number(value !== original.cells[index]), 0));
    const originalPicks = original.liftplan ?? original.treadling;
    const changedPicks = picks.filter((pick, row) => pick.length !== originalPicks[row].length
      || pick.some(action => !originalPicks[row].includes(action))).length;
    assert.equal(checkpoint.changedPicks, changedPicks);
    assert.equal(actual.changes.length, changedPicks);
    if (checkpoint.round === 0) {
      assert.equal(actual.status, 'unchanged');
      assert.deepEqual(actual.changes, []);
      assert.deepEqual(actual.cells, original.cells);
      const final = replayRepairRound(source, limit, actual.iterative, history.rounds, options);
      assert.equal(final.iterative.selectedRound, history.rounds);
    }
    actual.iterative.checkpoints[0].actions.push({row: 0, after: []});
    (actual.liftplan ?? actual.treadling)[0].push(999);
  }
  assert.deepEqual(history, saved);
}

test('all sparse checkpoints replay independently with native numbering in both lanes and shed directions', () => {
  for (const mode of ['liftplan', 'tieup']) for (const risingShed of [true, false]) {
    const source = makeSource({mode, risingShed});
    const result = improveWholeDraft(source, 1, {maxRounds: 2});
    assert.equal(result.iterative.selectedRound, result.iterative.rounds);
    assert.ok(result.iterative.rounds > 0);
    checkHistory(source, 1, result.iterative);
    const final = replayRepairRound(source, 1, result.iterative, result.iterative.rounds);
    assert.deepEqual(final, result);
  }
});

test('net changes can fall while penalties fall and a pick returns to its original unsorted action', () => {
  const source = makeSource();
  const result = improveWholeDraft(source, 1);
  assert.deepEqual(result.iterative.checkpoints.map(entry =>
    [entry.round, entry.penalty, entry.changedCells, entry.changedPicks]), [[0, 26, 0, 0], [1, 18, 14, 4], [2, 12, 10, 3]]);
  assert.deepEqual(result.iterative.checkpoints[2].actions, [{row: 0, after: [3, 2]}]);
  assert.equal(replayRepairRound(source, 1, result.iterative, 1).changes.some(change => change.row === 0), true);
  assert.equal(replayRepairRound(source, 1, result.iterative, 2).changes.some(change => change.row === 0), false);
  checkHistory(source, 1, result.iterative);
});

test('multi-shaft OR, scope, locks and protected crossings remain bound to every checkpoint', () => {
  for (const mode of ['liftplan', 'tieup']) for (const risingShed of [true, false]) {
    const source = makeSource({mode, risingShed, threading: [[1, 2], 1, 2, [2, 1]],
      picks: [[1, 2], [1, 2], [1, 2], [1], [2]], shafts: 2, tieup: [[1], [2]]});
    const options = {startPick: 0, endPick: 3, lockedPicks: [1], protectedRegions: [
      {startRow: 0, endRow: 0, startColumn: 0, endColumn: 1},
      {startRow: 0, endRow: 0, startColumn: 3, endColumn: 3}]};
    const saved = structuredClone(options);
    const result = improveWholeDraft(source, 1, options);
    checkHistory(source, 1, result.iterative, options);
    checkHistory(source, 1, result.iterative);
    assert.deepEqual(options, saved);
    assert.throws(() => replayRepairRound(source, 1, result.iterative, 0, {lockedPicks: []}), /不一致/u);
    assert.throws(() => replayRepairRound(source, 1, result.iterative, 0, {protectedRegions: []}), /不一致/u);
  }
});

test('bad metrics, actions, binding, future rounds and search metadata are rejected without changing inputs', () => {
  const source = makeSource();
  const history = improveWholeDraft(source, 1).iterative;
  const mutations = [
    changed => { changed.rounds = 65; },
    changed => { changed.selectedRound = 65; },
    changed => { changed.maxRounds = 65; },
    changed => { changed.optimal = true; },
    changed => { changed.periodic = true; },
    changed => { changed.stopReason = 'global-infeasible'; },
    changed => { changed.candidateEvaluations = changed.maxCandidateEvaluations + 1; },
    changed => { changed.candidateEvaluationsSource = 'unverified'; },
    changed => { changed.trajectory[1] = changed.trajectory[0]; },
    changed => { changed.checkpoints.pop(); },
    changed => { changed.checkpoints[0].changedCells = 1; },
    changed => { changed.checkpoints[0].actions = [{row: 0, after: [2]}]; },
    changed => { changed.checkpoints[1].round = 2; },
    changed => { changed.checkpoints[1].penalty += 1; },
    changed => { changed.checkpoints[1].changedCells += 1; },
    changed => { changed.checkpoints[1].changedPicks -= 1; },
    changed => { changed.checkpoints[1].actions[0].after = [999]; },
    changed => { changed.checkpoints[1].actions[0].after = [2, 2]; },
    changed => { changed.checkpoints[1].actions.push(structuredClone(changed.checkpoints[1].actions[0])); },
    changed => { changed.checkpoints[1].actions = Array.from({length: 9}, () => ({row: 0, after: [2]})); },
    changed => { changed.checkpoints[2].actions[0].after = []; },
    changed => { changed.context.limit = 2; },
    changed => { changed.context.draftKey += 'x'; },
    changed => { changed.context.lockedPicks = [0]; },
    changed => { changed.context.startPick = 1; },
    changed => { changed.context.startPick = undefined; },
    changed => { changed.context.protectedRegions = undefined; },
    changed => { changed.context.protectedRegions = [{startRow: 0, endRow: 0, startColumn: 1, endColumn: 1}]; },
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(history);
    mutate(changed);
    const saved = structuredClone(changed);
    assert.throws(() => replayRepairRound(source, 1, changed, 0));
    assert.deepEqual(changed, saved);
  }
  assert.throws(() => replayRepairRound(source.replace('Rising Shed=yes', 'Rising Shed=no'), 1, history, 0), /输入稿/u);
  assert.throws(() => replayRepairRound(source, 2, history, 0), /浮长上限/u);
  for (const round of [-1, 3, 1.5, '1']) assert.throws(() => replayRepairRound(source, 1, history, round));
  const accessor = structuredClone(history);
  Object.defineProperty(accessor.checkpoints[1].actions[0], 'after', {enumerable: true, get() { throw new Error('unexpected getter'); }});
  assert.throws(() => replayRepairRound(source, 1, accessor, 0), /访问器/u);
  checkHistory(source, 1, history);
});

test('zero-round, budget-limited and guarded histories replay without manufacturing a new search', () => {
  const source = makeSource();
  for (const options of [{maxCandidateEvaluations: 0}, {maxCandidateEvaluations: 16},
    {maxRounds: 1}, {lockedPicks: [0, 1, 2, 3]}]) {
    checkHistory(source, 1, improveWholeDraft(source, 1, options).iterative);
  }
  checkHistory(source, 64, improveWholeDraft(source, 64).iterative);
  const guardedSource = makeSource({mode: 'tieup', shafts: 2, threading: [1, 2],
    picks: Array.from({length: 8}, () => [1]), tieup: [[1], [2]]});
  const guarded = improveWholeDraft(guardedSource, 1);
  assert.equal(guarded.iterative.stopReason, 'plain-weave-guard');
  checkHistory(guardedSource, 1, guarded.iterative);
  const allowed = improveWholeDraft(guardedSource, 1, {allowPlainWeave: true});
  checkHistory(guardedSource, 1, allowed.iterative);
  const tampered = structuredClone(allowed.iterative);
  tampered.allowPlainWeave = false;
  assert.throws(() => replayRepairRound(guardedSource, 1, tampered, 0), /平纹保护/u);
});
