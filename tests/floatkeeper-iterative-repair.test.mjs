import assert from 'node:assert/strict';
import test from 'node:test';
import {improveWholeDraft, replayRepairRound, ITERATIVE_REPAIR_MAX_CANDIDATE_EVALUATIONS}
  from '../public/floatkeeper/iterative-repair.mjs';
import {suggestLiftplanRepair} from '../public/floatkeeper/whole-liftplan-repair.mjs';
import {suggestTreadlingRepair} from '../public/floatkeeper/whole-repair.mjs';
import {parseWholeWif, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

const repeatedPicks = [[3, 4], [3, 4], [2, 3, 4], [1, 2, 3], [3], [2, 4]];

function makeSource({mode = 'liftplan', picks = repeatedPicks, threading = [1, 2, 3, 4, 1, 3],
  shafts = 4, tieup = [[1], [2], [3], [4]], risingShed = true} = {}) {
  const entries = selections => selections.map((selection, index) =>
    (index + 1) + '=' + ([].concat(selection).join(',') || '0')).join('\n');
  const source = '[WIF]\nVersion=1.1\n[CONTENTS]\nWEAVING=yes\nWARP=yes\nWEFT=yes\nTHREADING=yes\n'
    + (mode === 'liftplan' ? 'LIFTPLAN=yes\n' : 'TIEUP=yes\nTREADLING=yes\n' + (mode === 'both' ? 'LIFTPLAN=yes\n' : ''))
    + '[WEAVING]\nShafts=' + shafts + '\nTreadles=' + (mode === 'liftplan' ? 0 : tieup.length)
    + '\nRising Shed=' + (risingShed ? 'yes' : 'no') + '\n[WARP]\nThreads=' + threading.length
    + '\n[WEFT]\nThreads=' + picks.length + '\n[THREADING]\n' + entries(threading)
    + (mode === 'liftplan' ? '\n[LIFTPLAN]\n' : '\n[TIEUP]\n' + entries(tieup) + '\n[TREADLING]\n')
    + entries(picks) + '\n';
  return source + (mode === 'both' ? '[LIFTPLAN]\n' + entries(picks.map(pick =>
    [...new Set(pick.flatMap(treadle => tieup[treadle - 1]))].sort((first, second) => first - second))) + '\n' : '');
}

function fullPenalty(model, cells, limit) {
  let penalty = 0;
  const linePenalty = line => {
    for (let start = 0; start + limit < line.length; start += 1) {
      if (line.slice(start, start + limit + 1).every(value => value === line[start])) penalty += 1;
    }
  };
  for (let row = 0; row < model.rows; row += 1) linePenalty(cells.slice(row * model.columns, (row + 1) * model.columns));
  for (let column = 0; column < model.columns; column += 1) {
    linePenalty(Array.from({length: model.rows}, (_unused, row) => cells[row * model.columns + column]));
  }
  return penalty;
}

function checkResult(source, result, limit) {
  const model = parseWholeWif(source);
  const original = model.mode === 'liftplan' ? model.liftplan : model.treadling;
  const actions = model.mode === 'liftplan' ? result.liftplan : result.treadling;
  if (model.mode === 'both') {
    const affected = actions.map(pick => [...new Set(pick.flatMap(treadle => model.tieup[treadle - 1]))]
      .sort((first, second) => first - second));
    assert.deepEqual(result.liftplan.map(pick => [...pick].sort((first, second) => first - second)), affected);
  }
  const cells = actions.flatMap(pick => {
    const affected = new Set(model.mode === 'liftplan' ? pick : pick.flatMap(treadle => model.tieup[treadle - 1]));
    return model.threading.map(entry => {
      const raised = [].concat(entry).some(shaft => affected.has(shaft));
      return Number(model.risingShed ? raised : !raised);
    });
  });
  assert.deepEqual(result.cells, cells);
  assert.equal(result.beforePenalty, fullPenalty(model, model.cells, limit));
  assert.equal(result.afterPenalty, fullPenalty(model, cells, limit));
  const expected = [];
  for (let row = 0; row < model.rows; row += 1) {
    const offset = row * model.columns;
    const changedCells = cells.slice(offset, offset + model.columns)
      .reduce((sum, value, column) => sum + Number(value !== model.cells[offset + column]), 0);
    if (changedCells || JSON.stringify(original[row]) !== JSON.stringify(actions[row])) {
      expected.push({row, before: original[row], after: actions[row], changedCells});
    }
  }
  assert.deepEqual(result.changes, expected);
  assert.equal(new Set(result.changes.map(change => change.row)).size, result.changes.length);
  assert.equal(result.iterative.trajectory.length, result.iterative.rounds + 1);
  assert.equal(result.iterative.trajectory[0], result.beforePenalty);
  assert.equal(result.iterative.trajectory.at(-1), result.afterPenalty);
  assert.equal(result.iterative.selectedRound, result.iterative.rounds);
  assert.equal(result.iterative.checkpoints.length, result.iterative.rounds + 1);
  assert.deepEqual(result.iterative.checkpoints[0],
    {round: 0, penalty: result.beforePenalty, changedCells: 0, changedPicks: 0, actions: []});
  const checkpoint = result.iterative.checkpoints.at(-1);
  assert.equal(checkpoint.changedCells, result.changes.reduce((sum, change) => sum + change.changedCells, 0));
  assert.equal(checkpoint.changedPicks, result.changes.length);
  for (const completed of result.iterative.checkpoints) assert.ok(completed.actions.length <= 8);
  for (let index = 1; index < result.iterative.trajectory.length; index += 1) {
    assert.ok(result.iterative.trajectory[index] < result.iterative.trajectory[index - 1]);
  }
  assert.ok(result.iterative.candidateEvaluations <= result.iterative.maxCandidateEvaluations);
  assert.equal(result.iterative.optimal, false);
  assert.equal(result.iterative.periodic, false);
}

test('reopening a previously changed pick beats one round and reports only original-to-final net changes', () => {
  const source = makeSource();
  const first = suggestLiftplanRepair(parseWholeWif(source), 1);
  const single = improveWholeDraft(source, 1, {maxRounds: 1});
  assert.deepEqual(single.liftplan, first.liftplan);
  assert.equal(single.afterPenalty, 19);
  assert.equal(single.iterative.stopReason, 'round-limit');
  const progress = [];
  const second = improveWholeDraft(source, 1, {maxRounds: 2}, entry => progress.push(entry));
  assert.deepEqual(second.iterative.trajectory, [31, 19, 12]);
  assert.equal(second.changes.find(change => change.row === 1).before.join(','), '3,4');
  assert.equal(second.changes.find(change => change.row === 1).after.join(','), '1,3');
  assert.equal(second.changes.find(change => change.row === 1).changedCells, 3);
  assert.equal(progress.length, 2);
  assert.deepEqual(progress.map(entry => [entry.rounds, entry.penalty, entry.initialPenalty]), [[1, 19, 31], [2, 12, 31]]);
  assert.equal(progress.at(-1).candidateEvaluations, second.iterative.candidateEvaluations);
  checkResult(source, second, 1);
});

test('restoring an unsorted original action set preserves its source order and does not invent a net edit', () => {
  for (const mode of ['liftplan', 'tieup', 'both']) {
    const source = makeSource({mode, shafts: 3, threading: [2, 3, 1, 3, 3, 3, 1, 2],
      picks: [[3, 2], [3, 1], [2], [2, 1]], tieup: [[1], [2], [3]]});
    const original = parseWholeWif(source);
    const result = improveWholeDraft(source, 1);
    const before = mode === 'liftplan' ? original.liftplan : original.treadling;
    const after = mode === 'liftplan' ? result.liftplan : result.treadling;
    if (mode === 'liftplan') {
      assert.deepEqual(result.iterative.trajectory, [26, 18, 12]);
      assert.deepEqual(after[0], [3, 2]);
      assert.equal(result.changes.some(change => change.row === 0), false);
    }
    for (let row = 0; row < original.rows; row += 1) {
      const sameSet = before[row].length === after[row].length
        && before[row].every(action => after[row].includes(action));
      if (sameSet) {
        assert.deepEqual(after[row], before[row]);
        assert.equal(result.changes.some(change => change.row === row), false);
      }
    }
    checkResult(source, result, 1);
  }
});

test('range, locked picks and protected multi-shaft OR crossings survive every round in both shed directions', () => {
  for (const mode of ['liftplan', 'tieup', 'both']) for (const risingShed of [true, false]) {
    const source = makeSource({mode, risingShed, threading: [[1, 2], 1, 2, [2, 1]],
      picks: [[1, 2], [1, 2], [1, 2], [1], [2]], shafts: 2, tieup: [[1], [2]]});
    const settings = {startPick: 0, endPick: 3, lockedPicks: [1], protectedRegions: [
      {startRow: 0, endRow: 0, startColumn: 0, endColumn: 1},
      {startRow: 0, endRow: 0, startColumn: 3, endColumn: 3}]};
    const saved = structuredClone(settings);
    const before = parseWholeWif(source);
    const result = improveWholeDraft(source, 1, settings);
    assert.equal(result.status, 'improved');
    assert.deepEqual(settings, saved);
    assert.deepEqual(parseWholeWif(source), before);
    const actions = mode === 'liftplan' ? result.liftplan : result.treadling;
    const original = mode === 'liftplan' ? before.liftplan : before.treadling;
    for (const row of [1, 4]) assert.deepEqual(actions[row], original[row]);
    for (const column of [0, 1, 3]) assert.equal(result.cells[column], before.cells[column]);
    checkResult(source, result, 1);
  }
});

test('total budget keeps the best completed candidate and counts treadling sweeps explicitly', () => {
  for (const mode of ['liftplan', 'tieup', 'both']) {
    const source = makeSource({mode});
    const model = parseWholeWif(source);
    const solve = mode === 'liftplan' ? suggestLiftplanRepair : suggestTreadlingRepair;
    const first = solve(model, 1, {maxChanges: 1});
    const visits = model.rows * (mode === 'liftplan' ? model.shafts + 1 : 8);
    const result = improveWholeDraft(source, 1, {maxCandidateEvaluations: visits});
    assert.equal(result.iterative.candidateEvaluations, visits);
    assert.equal(result.iterative.stopReason, 'candidate-budget');
    assert.deepEqual(result.cells, first.cells);
    assert.equal(result.iterative.rounds, 1);
    checkResult(source, result, 1);
    for (const maxCandidateEvaluations of [0, visits - 1]) {
      const stopped = improveWholeDraft(source, 1, {maxCandidateEvaluations});
      assert.equal(stopped.iterative.stopReason, 'candidate-budget');
      assert.equal(stopped.iterative.candidateEvaluations, 0);
      assert.deepEqual(stopped.cells, model.cells);
    }
  }
});

test('terminal reasons distinguish zero penalty, no editable picks and a local greedy stop', () => {
  const source = makeSource();
  const allLocked = improveWholeDraft(source, 1, {lockedPicks: [0, 1, 2, 3, 4, 5]});
  assert.equal(allLocked.iterative.stopReason, 'no-editable-picks');
  assert.deepEqual(allLocked.changes, []);
  const zero = improveWholeDraft(source, 64);
  assert.equal(zero.iterative.stopReason, 'penalty-zero');
  assert.equal(zero.iterative.rounds, 0);
  assert.equal(zero.iterative.candidateEvaluations, 0);
  for (const mode of ['liftplan', 'tieup', 'both']) {
    const fixed = makeSource({mode, shafts: 1, threading: [1, 1, 1, 1], picks: [[1], [1]], tieup: [[1]]});
    const local = improveWholeDraft(fixed, 1, {protectedRegions: [
      {startRow: 0, endRow: 1, startColumn: 0, endColumn: 3}]});
    assert.equal(local.iterative.stopReason, 'local-minimum');
    assert.equal(local.iterative.rounds, 0);
    assert.ok(local.afterPenalty > 0);
    assert.equal(local.iterative.candidateEvaluations, mode === 'liftplan' ? 4 : 2);
    checkResult(fixed, local, 1);
  }
  const complete = improveWholeDraft(source, 1);
  assert.equal(complete.iterative.maxRounds, 64);
  assert.equal(complete.iterative.maxCandidateEvaluations, ITERATIVE_REPAIR_MAX_CANDIDATE_EVALUATIONS);
  checkResult(source, complete, 1);
});

test('plain-weave guard stops before a destructive zero while an explicit override permits it', () => {
  const source = makeSource({mode: 'tieup', shafts: 2, threading: [1, 2],
    picks: Array.from({length: 8}, () => [1]), tieup: [[1], [2]]});
  const saved = parseWholeWif(source);
  const guarded = improveWholeDraft(source, 1);
  assert.equal(guarded.iterative.stopReason, 'plain-weave-guard');
  assert.equal(guarded.iterative.allowPlainWeave, false);
  assert.equal(guarded.iterative.plainWeaveGuard.blockedPenalty, 0);
  assert.equal(guarded.afterPenalty, 14);
  assert.ok(guarded.afterPenalty > 0);
  assert.deepEqual(parseWholeWif(source), saved);
  checkResult(source, guarded, 1);
  const allowed = improveWholeDraft(source, 1, {allowPlainWeave: true});
  assert.equal(allowed.iterative.stopReason, 'penalty-zero');
  assert.equal(allowed.iterative.allowPlainWeave, true);
  assert.equal(allowed.iterative.plainWeaveGuard, undefined);
  assert.equal(allowed.afterPenalty, 0);
  assert.ok(Array.from({length: saved.rows}, (_unused, row) => allowed.cells[row * saved.columns]
    !== allowed.cells[row * saved.columns + 1]).every(Boolean));
  checkResult(source, allowed, 1);
});

test('dual repair rounds replay native actions and bind history to treadling even for shaft-equivalent aliases', () => {
  const source = makeSource({mode: 'both'});
  const result = improveWholeDraft(source, 1, {maxRounds: 2});
  const baseline = improveWholeDraft(makeSource({mode: 'tieup'}), 1, {maxRounds: 2});
  assert.deepEqual(result.iterative.trajectory, baseline.iterative.trajectory);
  assert.equal(result.iterative.candidateEvaluations, baseline.iterative.candidateEvaluations);
  assert.deepEqual(result.treadling, baseline.treadling);
  checkResult(source, result, 1);
  for (let round = 0; round <= result.iterative.rounds; round += 1) {
    const replay = replayRepairRound(source, 1, result.iterative, round);
    const parsed = parseWholeWif(replaceTreadling(source, replay.treadling));
    assert.equal(parsed.mode, 'both');
    assert.deepEqual(parsed.cells, replay.cells);
    assert.deepEqual(parsed.liftplan, replay.liftplan);
    assert.equal(replay.afterPenalty, result.iterative.trajectory[round]);
    assert.equal(replay.iterative.selectedRound, round);
  }
  const aliases = makeSource({mode: 'both', shafts: 2, threading: [1, 2], tieup: [[1], [1], [2]],
    picks: [[2], [2], [3], [3]]});
  const history = improveWholeDraft(aliases, 1).iterative;
  assert.deepEqual(JSON.parse(history.context.draftKey).at(-1), parseWholeWif(aliases).treadling);
  const otherActions = aliases.replace('[TREADLING]\n1=2', '[TREADLING]\n1=1');
  assert.deepEqual(parseWholeWif(aliases).liftplan, parseWholeWif(otherActions).liftplan);
  assert.deepEqual(parseWholeWif(aliases).cells, parseWholeWif(otherActions).cells);
  assert.throws(() => replayRepairRound(otherActions, 1, history, 0), /不属于这份输入稿/u);
});

test('invalid options, contradictory dual representations and late constraints fail without changing the source', () => {
  const source = makeSource();
  const saved = source;
  for (const options of [{maxRounds: 0}, {maxRounds: 65}, {maxRounds: 1.5}, {maxCandidateEvaluations: -1},
    {maxCandidateEvaluations: ITERATIVE_REPAIR_MAX_CANDIDATE_EVALUATIONS + 1}, {allowPlainWeave: 'true'},
    {unknown: 1}, {lockedPicks: [0, 0]}, {startPick: 3, endPick: 2},
    {protectedRegions: [{startRow: 0, endRow: 6, startColumn: 0, endColumn: 0}]}]) {
    assert.throws(() => improveWholeDraft(source, 1, options));
  }
  assert.throws(() => improveWholeDraft(source, 0));
  assert.throws(() => improveWholeDraft(source, 1, {}, null), /回调/u);
  const contradictory = makeSource({mode: 'both'}).replace('[LIFTPLAN]\n1=3,4', '[LIFTPLAN]\n1=2,3,4');
  assert.throws(() => improveWholeDraft(contradictory, 1), /受动综片不一致/u);
  assert.equal(source, saved);
});
