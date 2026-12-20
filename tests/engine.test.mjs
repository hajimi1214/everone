import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePlan, comparePlans, optimizePlan } from '../public/engine/analysis.mjs';
import { shadowPolygon, transmissionAt } from '../public/engine/geometry.mjs';
import { sunPosition } from '../public/engine/solar.mjs';

const equinoxSite = {
  latitude: 0,
  longitude: 0,
  utcOffset: 0,
  date: '2026-03-20'
};

function unitVector(sun) {
  return Math.hypot(sun.east, sun.north, sun.up);
}

function simpleScene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'test-courtyard',
    title: '测试小院',
    site: equinoxSite,
    bounds: { width: 20, depth: 20 },
    objects: [],
    zones: [{
      id: 'rest',
      label: '休憩',
      color: '#dd8352',
      x: 10,
      z: 10,
      width: 2,
      depth: 2,
      people: 4,
      start: 12,
      end: 13
    }],
    ...overrides
  };
}

test('NOAA-style solar vector matches a summer-solstice reference', () => {
  const sun = sunPosition({
    latitude: 40.7128,
    longitude: -74.006,
    utcOffset: -5,
    date: '2026-06-21'
  }, 12.03);

  assert.ok(Math.abs(unitVector(sun) - 1) < 1e-12);
  assert.ok(sun.altitude > 72 && sun.altitude < 74);
  assert.ok(sun.azimuth > 170 && sun.azimuth < 190);
});

test('solar fractional year uses 366 days for leap-year dates', () => {
  const sun = sunPosition({
    latitude: 31.23,
    longitude: 121.47,
    utcOffset: 8,
    date: '2024-12-31'
  }, 12);

  assert.ok(Math.abs(sun.altitude - 35.63373773875416) < 1e-9);
  assert.ok(Math.abs(sun.azimuth - 180.96892240442466) < 1e-9);
});

test('solar vectors face east in the morning and west in the evening', () => {
  const morning = sunPosition(equinoxSite, 6.1);
  const evening = sunPosition(equinoxSite, 18.1);

  assert.ok(morning.east > 0.99);
  assert.ok(evening.east < -0.99);
  assert.ok(Math.abs(morning.north) < 0.03);
  assert.ok(Math.abs(evening.north) < 0.03);
  assert.ok(morning.altitude < 1 && evening.altitude < 1);
});

test('ray geometry respects building height and crown shape', () => {
  const sun = { east: 0, north: -Math.SQRT1_2, up: Math.SQRT1_2, altitude: 45, azimuth: 180 };
  const shortBuilding = { kind: 'building', x: 0, z: 5, width: 2, depth: 2, height: 3 };
  const tallBuilding = { ...shortBuilding, height: 6 };
  const tree = { kind: 'tree', x: 0, z: 0, width: 4, depth: 2, height: 3, transmission: 0.2 };

  assert.equal(transmissionAt(0, 0, [shortBuilding], sun), 1);
  assert.equal(transmissionAt(0, 0, [tallBuilding], sun), 0);
  assert.equal(transmissionAt(0, 0, [tree], { east: 0, north: 0, up: 1, altitude: 90 }), 0.2);
  assert.equal(transmissionAt(2.1, 0, [tree], { east: 0, north: 0, up: 1, altitude: 90 }), 1);

  const shadow = shadowPolygon(tallBuilding, sun);
  assert.ok(shadow.length >= 4);
  assert.ok(Math.min(...shadow.map((point) => point.z)) < 0);
  assert.deepEqual(shadowPolygon(tallBuilding, { ...sun, up: -sun.up, altitude: -45 }), []);
});

test('person-hour integration weights schedule, daylight, and people', () => {
  const scene = simpleScene();
  const result = analyzePlan(scene, { grid: false, stepMinutes: 30, cellSize: 1 });

  assert.equal(result.grid, null);
  assert.equal(result.zones[0].scheduledHours, 1);
  assert.equal(result.zones[0].exposureHours, 1);
  assert.equal(result.zones[0].personHours, 4);
  assert.equal(result.totalPersonHours, 4);
  assert.equal(result.totalOccupiedPersonHours, 4);
  assert.equal(result.protection, 0);
  assert.ok(result.daylightHours > 11 && result.daylightHours < 13);
});

test('analysis rejects pathological sampling before entering non-progressing loops', () => {
  for (const options of [
    { stepMinutes: Number.MIN_VALUE },
    { cellSize: Number.MIN_VALUE },
    { cellSize: 1e-9 },
    { stepMinutes: 1e-6 }
  ]) {
    assert.throws(() => analyzePlan(simpleScene(), { ...options, grid: false }), (error) => {
      assert.equal(error.code, 'WORK_BUDGET_EXCEEDED');
      assert.ok(error.maximum > 0);
      return true;
    });
  }

  const emptyScene = simpleScene({ zones: [] });
  assert.throws(() => analyzePlan(emptyScene, { grid: false, stepMinutes: 1e-6 }), {
    code: 'WORK_BUDGET_EXCEEDED'
  });

  const largeCoordinate = simpleScene({
    bounds: { width: 2e16, depth: 20 },
    zones: [{ ...simpleScene().zones[0], x: 1e16, width: 16 }]
  });
  assert.throws(() => analyzePlan(largeCoordinate, { grid: false, cellSize: 0.5 }), {
    code: 'WORK_BUDGET_EXCEEDED'
  });
});

test('proposal shade cannot increase direct-sun person-hours', () => {
  const scene = simpleScene({
    objects: [{
      id: 'new-sail',
      kind: 'sail',
      x: 10,
      z: 10,
      width: 4,
      depth: 4,
      height: 3,
      transmission: 0,
      added: true
    }]
  });
  const comparison = comparePlans(scene, { grid: false, cellSize: 0.5 });

  assert.ok(comparison.avoidedPersonHours >= 0);
  assert.ok(comparison.avoidedPersonHours > 3.9);
  assert.ok(comparison.proposal.totalPersonHours <= comparison.baseline.totalPersonHours);
  assert.ok(comparison.improvementPercent > 99);
});

test('optimizer is deterministic, bounded, building-safe, and replaces prior additions', () => {
  const scene = simpleScene({
    bounds: { width: 12, depth: 12 },
    zones: [{
      id: 'rest',
      label: '休憩',
      color: '#dd8352',
      x: 9,
      z: 9,
      width: 6,
      depth: 6,
      people: 8,
      start: 12,
      end: 14
    }],
    objects: [
      { id: 'building', kind: 'building', x: 3, z: 3, width: 4, depth: 4, height: 6, transmission: 0, added: false },
      { id: 'old-proposal', kind: 'sail', x: 9, z: 9, width: 4, depth: 4, height: 3, transmission: 0, added: true }
    ]
  });

  const total = optimizePlan(scene, { count: 2, kind: 'sail', objective: 'total' });
  const repeated = optimizePlan(scene, { count: 2, kind: 'sail', objective: 'total' });
  const fair = optimizePlan(scene, { count: 2, kind: 'sail', objective: 'fair' });

  assert.deepEqual(total.objects, repeated.objects);
  assert.equal(total.objective, 'total');
  assert.equal(fair.objective, 'fair');
  assert.ok(total.evaluated > 0);
  assert.ok(total.objects.filter((object) => object.added).length <= 2);
  assert.ok(fair.objects.filter((object) => object.added).length <= 2);
  assert.ok(total.objects.some((object) => object.added));
  assert.ok(total.objects.every((object) => object.id !== 'old-proposal'));
  assert.ok(total.objects.some((object) => object.id === 'building'));
  for (const facility of total.objects.filter((object) => object.added)) {
    assert.ok(facility.x - facility.width / 2 >= 0);
    assert.ok(facility.z - facility.depth / 2 >= 0);
    assert.ok(facility.x + facility.width / 2 <= scene.bounds.width);
    assert.ok(facility.z + facility.depth / 2 <= scene.bounds.depth);
    assert.ok(Math.abs(facility.x - 3) >= (facility.width + 4) / 2
      || Math.abs(facility.z - 3) >= (facility.depth + 4) / 2);
  }
  assert.ok(total.comparison.avoidedPersonHours >= 0);
  assert.match(total.explanation, /粗网格/);
});

test('fair placement protects the weaker group while total placement favors more people', () => {
  const scene = simpleScene({
    bounds: { width: 28, depth: 16 },
    zones: [
      { id: 'many', label: '较多人', color: '#dd8352', x: 20, z: 10, width: 12, depth: 6, people: 20, start: 12, end: 14 },
      { id: 'few', label: '较少人', color: '#6688aa', x: 4, z: 10, width: 6, depth: 6, people: 2, start: 12, end: 14 }
    ],
    objects: [{
      id: 'fixed-sail',
      kind: 'sail',
      x: 20,
      z: 10,
      width: 6,
      depth: 6,
      height: 3.5,
      transmission: 0,
      added: false
    }]
  });
  const total = optimizePlan(scene, { count: 1, kind: 'sail', objective: 'total' });
  const fair = optimizePlan(scene, { count: 1, kind: 'sail', objective: 'fair' });
  const totalAddition = total.objects.find((object) => object.added);
  const fairAddition = fair.objects.find((object) => object.added);

  assert.ok(totalAddition);
  assert.ok(fairAddition);
  assert.ok(totalAddition.x > 10);
  assert.ok(fairAddition.x < 10);
});
