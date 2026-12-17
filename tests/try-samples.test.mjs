import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { compareFacilityRemovalEffects } from '../public/engine/marginal.mjs';
import { parseProject } from '../public/project.mjs';

async function loadScene(name) {
  const path = new URL(`../public/examples/${name}.json`, import.meta.url);
  return parseProject(await readFile(path, 'utf8'));
}

test('separate-sail trial sample has the documented reproducible removal effects', async () => {
  const scene = await loadScene('removal-two-sails');
  const result = compareFacilityRemovalEffects(scene);

  assert.equal(result.facilities.length, 2);
  assert.equal(scene.zones.length, 3);
  assert.ok(Math.abs(result.totalAvoidedPersonHours - 32.97032967032966) < 1e-9);
  assert.ok(Math.abs(result.facilities[0].conditionalAvoidedPersonHours - 3.3) < 1e-9);
  assert.ok(Math.abs(result.facilities[1].conditionalAvoidedPersonHours - 29.67032967032968) < 1e-9);
  assert.ok(Math.abs(result.facilities.reduce((sum, row) => sum + row.conditionalAvoidedPersonHours, 0)
    - result.totalAvoidedPersonHours) < 1e-9);
});

test('overlap trial sample keeps a positive total while both one-at-a-time effects are zero', async () => {
  const scene = await loadScene('removal-overlap');
  const result = compareFacilityRemovalEffects(scene);

  assert.equal(result.facilities.length, 2);
  assert.ok(result.totalAvoidedPersonHours > 3.29);
  assert.deepEqual(result.facilities.map((row) => row.conditionalAvoidedPersonHours), [0, 0]);
  assert.notEqual(result.facilities.reduce((sum, row) => sum + row.conditionalAvoidedPersonHours, 0),
    result.totalAvoidedPersonHours);
});
