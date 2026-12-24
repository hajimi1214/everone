import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePairing, solvePairing, validateModel } from '../public/pairing/engine.mjs';

function fixture() {
  return {
    size: 4,
    left: [
      { id: 0, label: '甲', preferences: [0, 1, 2, 3] },
      { id: 1, label: '乙', preferences: [1, 0, 3, 2] },
      { id: 2, label: '丙', preferences: [0, 1, 2, 3] },
      { id: 3, label: '丁', preferences: [1, 0, 3, 2] }
    ],
    right: [
      { id: 0, label: '一', preferences: [1, 0, 2, 3] },
      { id: 1, label: '二', preferences: [0, 1, 3, 2] },
      { id: 2, label: '三', preferences: [2, 3, 0, 1] },
      { id: 3, label: '四', preferences: [3, 2, 1, 0] }
    ],
    target: { left: 0, right: 0 }
  };
}

test('validation returns a detached complete model and rejects unknown or sparse fields', () => {
  const model = fixture();
  const copy = validateModel(model);
  assert.deepEqual(copy, model);
  copy.left[0].preferences[0] = 3;
  assert.equal(model.left[0].preferences[0], 0);
  assert.throws(() => validateModel({ ...model, extra: true }));
  assert.throws(() => validateModel({ ...model, left: Object.assign([], { 0: model.left[0], 2: model.left[2], 3: model.left[3], length: 4 }) }));
});

test('enumeration exposes all stable outcomes and pair status instead of one algorithm result', () => {
  const result = analyzePairing(fixture());
  assert.ok(result.matchings.length >= 1);
  assert.equal(result.matchings.length, result.counts.stable);
  assert.ok(result.leftProposing.leftToRight.every(Number.isInteger));
  assert.ok(result.rightProposing.leftToRight.every(Number.isInteger));
  const statuses = result.pairStates.flat().map(entry => entry.status);
  assert.ok(statuses.includes('forced'));
  assert.ok(statuses.includes('possible'));
  assert.ok(statuses.includes('impossible'));
  assert.deepEqual(result.model.target, { left: 0, right: 0 });
});

test('target report distinguishes forced, possible and impossible pairs', () => {
  const result = analyzePairing(fixture());
  const forced = result.pairStates.flat().filter(entry => entry.forced);
  const possible = result.pairStates.flat().filter(entry => entry.possible && !entry.forced);
  const impossible = result.pairStates.flat().filter(entry => !entry.possible);
  assert.ok(forced.length > 0);
  assert.ok(possible.length > 0);
  assert.ok(impossible.length > 0);
});

test('minimum adjacent preference edits can force a selected pair and stop at first successful layer', () => {
  const result = solvePairing(fixture());
  assert.ok(['found', 'not-found-within-bound', 'already-forced'].includes(result.breaking.status));
  assert.equal(result.breaking.levels[0].candidates, 1);
  assert.equal(result.breaking.searchedCandidates, result.breaking.levels.at(-1).candidates + result.breaking.levels.slice(0, -1).reduce((sum, level) => sum + level.candidates, 0));
  if (result.breaking.status === 'found') {
    assert.ok(result.breaking.minimumEdits >= 1 && result.breaking.minimumEdits <= 2);
    assert.ok(result.breaking.witnesses.every(witness => witness.target.forced));
    assert.equal(result.breaking.count, result.breaking.witnesses.length);
  }
});

test('solution remains detached and does not make layout or labels part of preference mathematics', () => {
  const model = fixture();
  const result = solvePairing(model);
  result.model.left[0].preferences.reverse();
  assert.deepEqual(model.left[0].preferences, [0, 1, 2, 3]);
  const renamed = structuredClone(model);
  renamed.left.forEach((entry, index) => { entry.label = 'x' + index; });
  renamed.right.forEach((entry, index) => { entry.label = 'y' + index; });
  const renamedResult = analyzePairing(renamed);
  assert.deepEqual(renamedResult.matchings, analyzePairing(model).matchings);
});
