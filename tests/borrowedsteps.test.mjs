import assert from 'node:assert/strict';
import test from 'node:test';
import { LEVELS } from '../public/borrowedsteps/levels.mjs';
import { createState, isSolved, legalMoves, makeReplay, solve, step, validateLevel, validateReplay } from '../public/borrowedsteps/engine.mjs';

function reachableWithoutPainting(level) {
  const byAddress = new Map(level.cells.map((cell, index) => [`${cell.x},${cell.y}`, index]));
  const seen = new Set([level.starts.join(',')]);
  const positions = [[...level.starts]];
  for (let cursor = 0; cursor < positions.length; cursor += 1) {
    const current = positions[cursor];
    if (current.every((position, actor) => position === level.goals[actor])) return true;
    for (let actor = 0; actor < 2; actor += 1) {
      const { x: column, y: row } = level.cells[current[actor]];
      for (const [direction, dx, dy] of [['up', 0, -1], ['right', 1, 0], ['down', 0, 1], ['left', -1, 0]]) {
        const target = byAddress.get(`${column + dx},${row + dy}`);
        if (target === undefined || target === current[1 - actor] || ![0, actor + 1].includes(level.floors[target])) continue;
        const next = [...current];
        next[actor] = target;
        const key = next.join(',');
        if (!seen.has(key)) {
          seen.add(key);
          positions.push(next);
        }
      }
    }
  }
  return false;
}

test('every hand-composed garden has a reachable solution within the search budget', () => {
  assert.equal(LEVELS.length, 11);
  for (const level of LEVELS) {
    validateLevel(level);
    assert.ok(level.cells.length <= 16, level.id);
    const result = solve(level);
    assert.equal(result.status, 'solved', level.id);
    assert.ok(result.moves.length > 0, level.id);
    assert.ok(result.visited < 180000, level.id);
    let state = createState(level);
    for (const move of result.moves) {
      state = step(level, state, move.actor, move.direction);
      assert.ok(state, `${level.id}: generated solution contains an illegal step`);
    }
    assert.equal(isSolved(level, state), true, level.id);
    assert.equal(reachableWithoutPainting(level), level.id === 'porch', `${level.id} should need a path left by one traveler`);
  }
});

test('leaving a tile opens it to the other traveler only', () => {
  const level = LEVELS.find(({ id }) => id === 'one-mark');
  const state = createState(level);
  const next = step(level, state, 1, 'up');
  assert.ok(next);
  assert.equal(next.floors[state.positions[1]], 1);
  assert.ok(legalMoves(level, next, 0).some(({ direction }) => direction === 'right'));
  assert.equal(step(level, next, 1, 'down'), null);
});

test('an illegal overlapping move changes no state', () => {
  const source = LEVELS.find(({ id }) => id === 'porch');
  const level = { ...source, starts: [3, 4] };
  const state = createState(level);
  const frozen = structuredClone(state);
  assert.equal(step(level, state, 0, 'right'), null);
  assert.deepEqual(state, frozen);
});

test('arrival does not lock either traveler or the finite garden', () => {
  const level = LEVELS.find(({ id }) => id === 'one-mark');
  const answer = solve(level);
  let state = createState(level);
  for (const move of answer.moves) state = step(level, state, move.actor, move.direction);
  assert.equal(isSolved(level, state), true);
  const nextMove = [0, 1].flatMap((actor) => legalMoves(level, state, actor).map((move) => ({ ...move, actor })))[0];
  assert.ok(nextMove, 'the solved garden still has ordinary legal moves');
  const afterArrival = step(level, state, nextMove.actor, nextMove.direction);
  assert.ok(afterArrival);
  assert.equal(isSolved(level, afterArrival), false);
  const replay = makeReplay(level, [...answer.moves, { actor: nextMove.actor, direction: nextMove.direction }]);
  assert.equal(validateReplay(replay).states.length, answer.moves.length + 2);
});

test('replays are fully re-derived and reject impossible or malformed histories', () => {
  const level = LEVELS.find(({ id }) => id === 'one-mark');
  const solution = solve(level);
  const project = makeReplay(level, solution.moves);
  const verified = validateReplay(JSON.parse(JSON.stringify(project)));
  assert.equal(isSolved(verified.level, verified.states.at(-1)), true);
  assert.throws(() => validateReplay({ ...project, moves: [{ actor: 0, direction: 'diagonal' }] }), /格式无效/);
  assert.throws(() => validateReplay({ ...project, moves: [{ actor: 0, direction: 'left' }] }), /不能从前一步走出/);
  assert.throws(() => validateReplay({ ...project, levelId: 'user-defined-level' }), /关卡不存在/);
});

test('search reports explicit exhaustion without inventing a partial answer', () => {
  const level = LEVELS.find(({ id }) => id === 'long-river');
  assert.deepEqual(solve(level, createState(level), { maxStates: 1 }), { status: 'budget', moves: [], visited: 1 });
  assert.equal(solve(level, createState(level), { maxStates: 100000 }).status, 'solved');
});
