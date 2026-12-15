import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePlan, comparePlans } from '../public/engine/analysis.mjs';
import { summarizeDistribution } from '../public/distribution.mjs';
import { cloneScene, sampleScene } from '../public/presets.mjs';

function metrics(id, { exposureHours = 1, shadeFraction = 0, personHours = 2, scheduledHours = 1 } = {}) {
  return { id, exposureHours, shadeFraction, personHours, scheduledHours };
}

function comparison(baseline, proposal) {
  return { baseline: { zones: baseline }, proposal: { zones: proposal } };
}

test('default scene rows add to the comparePlans person-hour reduction', () => {
  const scene = cloneScene();
  const result = summarizeDistribution(scene, comparePlans(scene));
  assert.deepEqual(result.zones.map(({ id }) => id), scene.zones.map(({ id }) => id));
  assert.ok(Math.abs(result.totalAvoidedPersonHours - comparePlans(scene).avoidedPersonHours) < 1e-9);
  assert.ok(Math.abs(result.zones.reduce((sum, zone) => sum + zone.avoidedPersonHours, 0)
    - result.totalAvoidedPersonHours) < 1e-9);
  assert.equal(sampleScene.zones.length, 3);
});

test('comparison rows join by ID while output follows scene order', () => {
  const scene = { zones: [{ id: 'first', people: 2 }, { id: 'second', people: 1 }] };
  const result = summarizeDistribution(scene, comparison(
    [metrics('second', { personHours: 3 }), metrics('first', { personHours: 4 })],
    [metrics('first', { personHours: 1 }), metrics('second', { personHours: 2 })]
  ));
  assert.deepEqual(result.zones.map(({ id, avoidedPersonHours }) => [id, avoidedPersonHours]), [
    ['first', 3], ['second', 1]
  ]);
  assert.deepEqual(result.zones.map(({ baselinePersonHours, proposalPersonHours }) => [baselinePersonHours, proposalPersonHours]), [
    [4, 1], [3, 2]
  ]);
  assert.equal(result.totalAvoidedPersonHours, 4);
});

test('ties use tolerance and zero-person or unoccupied zones are inactive', () => {
  const scene = { zones: [
    { id: 'tie-a', people: 1 }, { id: 'tie-b', people: 2 },
    { id: 'empty', people: 0 }, { id: 'night', people: 4 }
  ] };
  const result = summarizeDistribution(scene, comparison(
    [metrics('tie-a', { shadeFraction: 0.2 }), metrics('tie-b', { shadeFraction: 0.2 }),
      metrics('empty'), metrics('night', { scheduledHours: 0 })],
    [metrics('tie-a', { shadeFraction: 0.2 }), metrics('tie-b', { shadeFraction: 0.2 + 5e-10 }),
      metrics('empty', { shadeFraction: 0 }), metrics('night', { scheduledHours: 0 })]
  ));
  assert.deepEqual(result.leastProtectedIds, ['tie-a', 'tie-b']);
  assert.deepEqual(result.noGainIds, ['tie-a', 'tie-b']);
  assert.deepEqual(result.zones.map(({ active }) => active), [true, true, false, false]);

  const polar = cloneScene();
  polar.site = { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' };
  const polarResult = summarizeDistribution(polar, comparePlans(polar));
  assert.deepEqual(polarResult.leastProtectedIds, []);
  assert.deepEqual(polarResult.noGainIds, []);
  assert.ok(polarResult.zones.every(({ active }) => !active));
});

test('negative local improvement is retained and included in the total', () => {
  const result = summarizeDistribution({ zones: [{ id: 'regressed', people: 3 }] }, comparison(
    [metrics('regressed', { shadeFraction: 0.4, personHours: 1 })],
    [metrics('regressed', { shadeFraction: 0.2, personHours: 1.5 })]
  ));
  assert.equal(result.zones[0].shadeFractionChange, -0.2);
  assert.equal(result.zones[0].avoidedPersonHours, -0.5);
  assert.deepEqual(result.noGainIds, ['regressed']);
  assert.equal(result.totalAvoidedPersonHours, -0.5);
});

test('input scene and comparison are not mutated', () => {
  const scene = { zones: [{ id: 'rest', people: 2 }] };
  const values = comparison([metrics('rest')], [metrics('rest', { shadeFraction: 0.5 })]);
  const original = structuredClone({ scene, values });
  summarizeDistribution(scene, values);
  assert.deepEqual(scene, original.scene);
  assert.deepEqual(values, original.values);
});

test('rejects duplicate, missing and unknown IDs, nonfinite values, and mismatched schedules', () => {
  const scene = { zones: [{ id: 'rest', people: 1 }] };
  const valid = comparison([metrics('rest')], [metrics('rest')]);
  assert.throws(() => summarizeDistribution(scene, comparison(
    [metrics('rest'), metrics('rest')], [metrics('rest')]
  )), /duplicates/);
  assert.throws(() => summarizeDistribution(scene, comparison([], [metrics('rest')])), /missing zone/);
  assert.throws(() => summarizeDistribution(scene, comparison([metrics('rest')], [])), /missing zone/);
  assert.throws(() => summarizeDistribution(scene, comparison(
    [metrics('rest')], [metrics('other')]
  )), /unknown zone/);
  assert.throws(() => summarizeDistribution(scene, comparison(
    [metrics('rest', { exposureHours: Infinity })], [metrics('rest')]
  )), /finite/);
  assert.throws(() => summarizeDistribution(scene, comparison(
    [metrics('rest')], [metrics('rest', { scheduledHours: 0 })]
  )), /inconsistent scheduledHours/);
  assert.throws(() => summarizeDistribution({ zones: [{ id: 'rest', people: Infinity }] }, valid), /finite/);
});
