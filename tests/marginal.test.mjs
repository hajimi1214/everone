import assert from 'node:assert/strict';
import test from 'node:test';
import { compareFacilityRemovalEffects } from '../public/engine/marginal.mjs';
import { optimizePlan } from '../public/engine/analysis.mjs';
import { cloneScene, sampleScene } from '../public/presets.mjs';

function close(actual, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
}

function freezeInput(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeInput);
    Object.freeze(value);
  }
  return value;
}

function fixtureScene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'marginal-test',
    title: '边际影响测试',
    site: { latitude: 40, longitude: 0, utcOffset: 0, date: '2026-06-21' },
    bounds: { width: 20, depth: 20 },
    objects: [],
    zones: [{
      id: 'rest',
      label: '休憩区',
      color: '#6688aa',
      x: 10,
      z: 10,
      width: 4,
      depth: 4,
      people: 4,
      start: 12,
      end: 13
    }],
    ...overrides
  };
}

test('default fair proposal reports per-facility conditional effects at default sampling', () => {
  const source = cloneScene(sampleScene);
  const scene = { ...source, objects: optimizePlan(source, { count: 2, kind: 'sail', objective: 'fair' }).objects };
  const before = structuredClone(scene);
  const result = compareFacilityRemovalEffects(scene);

  assert.equal(result.status, 'ready');
  assert.deepEqual(Object.keys(result).sort(), [
    'baselineTotalPersonHours', 'facilities', 'note', 'proposalTotalPersonHours',
    'sampling', 'status', 'totalAvoidedPersonHours'
  ]);
  assert.deepEqual(result.sampling, { stepMinutes: 30, cellSize: 2 });
  assert.deepEqual(scene, before);
  assert.equal(result.facilities.length, 2);
  assert.match(result.note, /固定其余当前干预/);
  assert.match(result.note, /通常不可相加/);
  close(result.totalAvoidedPersonHours,
    result.baselineTotalPersonHours - result.proposalTotalPersonHours);

  const first = result.facilities[0];
  const second = result.facilities[1];
  assert.deepEqual(Object.keys(first).sort(), [
    'conditionalAvoidedPersonHours', 'depth', 'height', 'kind', 'objectId',
    'transmission', 'width', 'withoutFacilityProposalPersonHours', 'x', 'z', 'zones'
  ]);
  assert.deepEqual(Object.keys(first.zones[0]).sort(), [
    'active', 'conditionalAvoidedPersonHours', 'conditionalShadePoints',
    'proposalPersonHours', 'proposalShadeFraction', 'withoutFacilityPersonHours',
    'withoutFacilityShadeFraction', 'zoneId'
  ]);
  assert.equal(first.objectId, 'commonshade-sail-1');
  assert.equal(second.objectId, 'commonshade-sail-2');
  close(first.conditionalAvoidedPersonHours, 3.3);
  close(first.zones.find((zone) => zone.zoneId === 'older-rest').conditionalAvoidedPersonHours, 3);
  close(first.zones.find((zone) => zone.zoneId === 'older-rest').conditionalShadePoints, 100 / 12);
  close(second.conditionalAvoidedPersonHours, 29.6703296703);
  close(second.zones.find((zone) => zone.zoneId === 'child-play').conditionalAvoidedPersonHours, 29.6703296703);
  close(second.zones.find((zone) => zone.zoneId === 'child-play').conditionalShadePoints,
    100 * 0.41208791208791207);
  assert.equal(first.withoutFacilityProposalPersonHours,
    first.zones.reduce((sum, zone) => sum + zone.withoutFacilityPersonHours, 0));
});

test('no-added state returns validated sampling and no facility rows', () => {
  const scene = cloneScene(sampleScene);
  const before = structuredClone(scene);
  const result = compareFacilityRemovalEffects(scene, { cellSize: 1 });

  assert.deepEqual(Object.keys(result).sort(), ['facilities', 'note', 'sampling', 'status']);
  assert.equal(result.status, 'no-added-facilities');
  assert.deepEqual(result.sampling, { stepMinutes: 30, cellSize: 1 });
  assert.deepEqual(result.facilities, []);
  assert.match(result.note, /其余当前干预/);
  assert.deepEqual(scene, before);
});

test('identical overlapping sails have positive total benefit and zero individual conditional effects', () => {
  const scene = cloneScene(sampleScene);
  scene.objects.push(
    { id: 'overlap-a', kind: 'sail', x: 20, z: 17, width: 6, depth: 6, height: 3.5, transmission: 0, added: true },
    { id: 'overlap-b', kind: 'sail', x: 20, z: 17, width: 6, depth: 6, height: 3.5, transmission: 0, added: true }
  );
  const result = compareFacilityRemovalEffects(scene);

  assert.ok(result.totalAvoidedPersonHours > 0);
  assert.equal(result.facilities.length, 2);
  for (const facility of result.facilities) close(facility.conditionalAvoidedPersonHours, 0);
  close(result.facilities.reduce((sum, facility) => sum + facility.conditionalAvoidedPersonHours, 0), 0);
  assert.notEqual(result.totalAvoidedPersonHours,
    result.facilities.reduce((sum, facility) => sum + facility.conditionalAvoidedPersonHours, 0));
});

test('whole-scene and every sampling option are preflighted before analysis', () => {
  const scene = cloneScene(sampleScene);
  scene.site.utcOffset = 99;
  scene.objects[0].transmission = 2;
  scene.zones[2].label = '\u200b';

  assert.throws(() => compareFacilityRemovalEffects(scene, {
    stepMinutes: Infinity,
    cellSize: 0,
    grid: true
  }), (error) => {
    const paths = error.issues.map(({ path }) => path);
    assert.ok(paths.includes('scene.site.utcOffset'));
    assert.ok(paths.includes('scene.objects[0].transmission'));
    assert.ok(paths.includes('scene.zones[2].label'));
    assert.ok(paths.includes('options.stepMinutes'));
    assert.ok(paths.includes('options.cellSize'));
    assert.ok(paths.includes('options.grid'));
    assert.ok(error.issues.find(({ path }) => path === 'scene.zones[2].label').raw.includes('\\u200b'));
    return true;
  });

  const valid = fixtureScene({ objects: [{
    id: 'added-sail', kind: 'sail', x: 10, z: 10, width: 4, depth: 4, height: 3,
    transmission: 0, added: true
  }] });
  for (const options of [
    null,
    [],
    new Date(),
    { stepMinutes: '30' },
    { stepMinutes: NaN },
    { stepMinutes: 0 },
    { stepMinutes: Number.MIN_VALUE },
    { stepMinutes: null },
    { cellSize: -1 },
    { cellSize: Number.MIN_VALUE },
    { cellSize: Infinity },
    { cellSize: null },
    { extra: 1 }
  ]) {
    assert.throws(() => compareFacilityRemovalEffects(valid, options), (error) => error.issues.length > 0);
  }
});

test('frozen inputs stay unchanged and returned rows are detached', () => {
  const scene = fixtureScene({
    objects: [{
      id: 'added-sail', kind: 'sail', x: 10, z: 10, width: 4, depth: 4, height: 3,
      transmission: 0, added: true
    }]
  });
  const options = { stepMinutes: 30, cellSize: 2 };
  const before = structuredClone({ scene, options });
  freezeInput(scene);
  freezeInput(options);
  const result = compareFacilityRemovalEffects(scene, options);

  assert.deepEqual({ scene, options }, before);
  result.facilities[0].x = 999;
  result.facilities[0].zones[0].zoneId = 'changed';
  assert.deepEqual({ scene, options }, before);
});

test('inactive zones and polar night keep status and shade applicability explicit', () => {
  const inactive = fixtureScene({
    objects: [{
      id: 'added-sail', kind: 'sail', x: 10, z: 10, width: 4, depth: 4, height: 3,
      transmission: 0, added: true
    }],
    zones: [{ ...fixtureScene().zones[0], people: 0 }]
  });
  const inactiveZone = compareFacilityRemovalEffects(inactive).facilities[0].zones[0];
  assert.equal(inactiveZone.active, false);
  assert.equal(inactiveZone.proposalPersonHours, 0);
  assert.equal(typeof inactiveZone.proposalShadeFraction, 'number');

  const polarNight = fixtureScene({
    site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' },
    objects: [{
      id: 'added-sail', kind: 'sail', x: 10, z: 10, width: 4, depth: 4, height: 3,
      transmission: 0, added: true
    }]
  });
  const darkZone = compareFacilityRemovalEffects(polarNight).facilities[0].zones[0];
  assert.equal(darkZone.active, false);
  assert.equal(darkZone.proposalPersonHours, 0);
  assert.equal(darkZone.withoutFacilityPersonHours, 0);
  assert.equal(darkZone.proposalShadeFraction, null);
  assert.equal(darkZone.withoutFacilityShadeFraction, null);
  assert.equal(darkZone.conditionalShadePoints, null);
});
