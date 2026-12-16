import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePlans } from '../public/engine/analysis.mjs';
import { optimizeWithShadeFloor } from '../public/engine/floor.mjs';
import { cloneScene, sampleScene } from '../public/presets.mjs';
import { validateProject } from '../public/project.mjs';

function close(actual, expected, tolerance = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function comparisonFor(scene, objects) {
  return comparePlans({ ...scene, objects }, { stepMinutes: 30, cellSize: 2, grid: false });
}

function zoneMetric(comparison, id) {
  const result = comparison.proposal.zones.find(zone => zone.id === id);
  assert.ok(result, `missing proposal zone ${id}`);
  return result;
}

function assertResultShape(result) {
  assert.deepEqual(Object.keys(result).sort(), [
    'comparison', 'count', 'evaluated', 'explanation', 'feasible',
    'maximumAttainableShadeFraction', 'message', 'minimumShadeFraction', 'objects', 'status'
  ]);
  assert.equal(typeof result.feasible, 'boolean');
  assert.equal(typeof result.explanation, 'string');
  assert.equal(typeof result.message, 'string');
}

function tinyScene() {
  return {
    schemaVersion: 1,
    id: 'floor-fixture',
    title: '固定遮荫目标测试',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 12, depth: 12 },
    objects: [],
    zones: [{
      id: 'active', label: '活动区', color: '#6688aa',
      x: 6, z: 6, width: 2, depth: 2, people: 2, start: 12, end: 13
    }]
  };
}

function candidateLimitScene() {
  return {
    schemaVersion: 1,
    id: 'candidate-limit-fixture',
    title: '候选上限测试',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 1000, depth: 1000 },
    objects: [],
    zones: Array.from({ length: 15 }, (_, index) => ({
      id: `zone-${index}`,
      label: `区域 ${index}`,
      color: '#6688aa',
      x: 20 + index * 60,
      z: 20 + index * 60,
      width: 2,
      depth: 2,
      people: 1,
      start: 12,
      end: 13
    }))
  };
}

test('default courtyard exhaustively meets five and seven percent floors with independently matched totals', () => {
  const scene = cloneScene(sampleScene);
  const fivePercent = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: 0.05, count: 2, kind: 'sail'
  });
  const sevenPercent = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: 0.07, count: 2, kind: 'sail'
  });

  assert.equal(fivePercent.status, 'feasible');
  assert.equal(sevenPercent.status, 'feasible');
  for (const result of [fivePercent, sevenPercent]) assertResultShape(result);
  assert.equal(fivePercent.feasible, true);
  assert.equal(sevenPercent.feasible, true);
  assert.equal(fivePercent.count, fivePercent.objects.filter(object => object.added).length);
  assert.ok(fivePercent.count <= 2);
  assert.equal(fivePercent.comparison.proposal.grid, null);
  assert.equal(fivePercent.comparison.proposal.stepMinutes, 30);
  assert.equal(fivePercent.comparison.proposal.cellSize, 2);

  for (const result of [fivePercent, sevenPercent]) {
    const independent = comparisonFor(scene, result.objects);
    assert.deepEqual(result.comparison, independent);
    assert.ok(independent.proposal.zones
      .filter(zone => scene.zones.find(source => source.id === zone.id).people > 0 && zone.scheduledHours > 0)
      .every(zone => zone.shadeFraction >= result.minimumShadeFraction));
  }

  close(fivePercent.comparison.avoidedPersonHours, 47.6703297);
  close(zoneMetric(fivePercent.comparison, 'bus-queue').shadeFraction, 0.063);
  close(sevenPercent.comparison.avoidedPersonHours, 32.9703297);
  close(zoneMetric(sevenPercent.comparison, 'bus-queue').shadeFraction, 0.071333);
});

test('unattainable floor reports the best comparison without an applicable objects layout', () => {
  const scene = cloneScene(sampleScene);
  const result = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: 1, count: 2, kind: 'sail'
  });

  assert.equal(result.status, 'infeasible');
  assertResultShape(result);
  assert.equal(result.feasible, false);
  assert.equal(result.objects, null);
  assert.equal(result.count, 0);
  assert.ok(result.maximumAttainableShadeFraction >= 0);
  assert.ok(result.maximumAttainableShadeFraction < 1);
  const activeShades = scene.zones
    .filter(zone => zone.people > 0)
    .map(zone => zoneMetric(result.comparison, zone.id))
    .filter(zone => zone.scheduledHours > 0)
    .map(zone => zone.shadeFraction);
  close(result.maximumAttainableShadeFraction, Math.min(...activeShades));
  assert.equal(result.comparison.proposal.cellSize, 2);
  assert.ok(Number.isFinite(result.comparison.proposal.totalPersonHours));
  assert.match(result.explanation, /不输出近似布局供应用/);
  assert.match(result.message, /未达到/);
});

test('no active zones and candidate-limit outcomes are explicit and non-applicable', () => {
  const empty = tinyScene();
  empty.zones[0].people = 0;
  const noPeople = optimizeWithShadeFloor(empty, { minimumShadeFraction: 0.5 });
  assert.equal(noPeople.status, 'no-active-zones');
  assertResultShape(noPeople);
  assert.equal(noPeople.feasible, false);
  assert.equal(noPeople.maximumAttainableShadeFraction, null);
  assert.equal(noPeople.objects, null);
  assert.equal(noPeople.comparison, null);
  assert.equal(noPeople.evaluated, 0);

  const polarNight = cloneScene(sampleScene);
  polarNight.site = { ...polarNight.site, latitude: 90, date: '2026-12-21' };
  polarNight.zones.forEach(zone => { zone.start = 6; zone.end = 20; });
  const noDaylight = optimizeWithShadeFloor(polarNight, { minimumShadeFraction: 0 });
  assert.equal(noDaylight.status, 'no-active-zones');

  const tooMany = optimizeWithShadeFloor(candidateLimitScene(), { minimumShadeFraction: 0.2 });
  assert.equal(tooMany.status, 'candidate-limit');
  assertResultShape(tooMany);
  assert.equal(tooMany.feasible, false);
  assert.equal(tooMany.maximumAttainableShadeFraction, null);
  assert.equal(tooMany.objects, null);
  assert.equal(tooMany.comparison, null);
  assert.equal(tooMany.evaluated, 0);
  assert.match(tooMany.explanation, /超过 200 个上限/);
  assert.match(tooMany.message, /未搜索/);
});

test('zero floor, one-facility limit, replacement of old additions and repeated runs are stable', () => {
  const scene = tinyScene();
  scene.objects.push({
    id: 'previous-addition', kind: 'sail', x: 9, z: 9,
    width: 6, depth: 6, height: 3.5, transmission: 0, added: true
  });
  deepFreeze(scene);
  const first = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: 0, count: 1, kind: 'sail'
  });
  const repeated = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: 0, count: 1, kind: 'sail'
  });

  assert.equal(first.status, 'feasible');
  assertResultShape(first);
  assert.deepEqual(first, repeated);
  assert.ok(first.count <= 1);
  assert.equal(first.count, first.objects.filter(object => object.added).length);
  assert.equal(first.objects.some(object => object.id === 'previous-addition'), false);
  assert.deepEqual(first.objects.filter(object => !object.added), []);
  assert.equal(first.comparison.proposal.grid, null);

  const treeResult = optimizeWithShadeFloor(tinyScene(), {
    minimumShadeFraction: 0, count: 1, kind: 'tree'
  });
  assert.equal(treeResult.status, 'feasible');
  assert.ok(treeResult.objects.filter(object => object.added).every(object => object.kind === 'tree'));
});

test('project issues preserve original validation records and options reject invalid limits', () => {
  const invalid = cloneScene(sampleScene);
  invalid.zones[0].people = -1;
  const issues = validateProject(invalid);
    assert.throws(() => optimizeWithShadeFloor(invalid, { minimumShadeFraction: 0.1 }), error => {
    assert.deepEqual(error.issues, issues);
    assert.ok(error.message.includes(issues[0].raw));
    return true;
  });

  const scene = tinyScene();
  for (const minimumShadeFraction of [NaN, Infinity, -0.01, 1.01, '0.5']) {
    assert.throws(() => optimizeWithShadeFloor(scene, { minimumShadeFraction }), /minimumShadeFraction/);
  }
  for (const count of [0, 3, 1.5]) {
    assert.throws(() => optimizeWithShadeFloor(scene, { minimumShadeFraction: 0, count }), /count/);
  }
  assert.throws(() => optimizeWithShadeFloor(scene, { minimumShadeFraction: 0, kind: 'building' }), /kind/);
});
