import assert from 'node:assert/strict';
import test from 'node:test';
import { sunPosition } from '../../public/engine/solar.mjs';
import { sampleScene } from '../../public/presets.mjs';
import { analyzeSpatialBrackets } from './polygon-bracket.mjs';

function sceneWith(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'polygon-study',
    title: '多边形积分测试',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 40, depth: 40 },
    objects: [],
    zones: [{
      id: 'rest', label: '休憩', color: '#dd8352',
      x: 20, z: 20, width: 4, depth: 4, people: 4, start: 12, end: 13
    }],
    ...overrides
  };
}

function near(actual, expected, tolerance = 1e-11) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
}

function freezeDeep(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function pointTransmission(point, objects, sun) {
  let transmission = 1;
  for (const object of objects) {
    let blocked;
    if (object.kind === 'building') {
      let entry = 0;
      let exit = object.height / sun.up;
      for (const [axis, dimension, direction] of [
        ['x', 'width', sun.east], ['z', 'depth', -sun.north]
      ]) {
        const minimum = object[axis] - object[dimension] / 2;
        const maximum = object[axis] + object[dimension] / 2;
        if (direction === 0) {
          if (point[axis] < minimum || point[axis] > maximum) exit = -1;
        } else {
          const first = (minimum - point[axis]) / direction;
          const second = (maximum - point[axis]) / direction;
          entry = Math.max(entry, Math.min(first, second));
          exit = Math.min(exit, Math.max(first, second));
        }
      }
      blocked = entry <= exit;
    } else {
      const localX = point.x + object.height * sun.east / sun.up - object.x;
      const localZ = point.z - object.height * sun.north / sun.up - object.z;
      blocked = object.kind === 'tree'
        ? (localX / (object.width / 2)) ** 2 + (localZ / (object.depth / 2)) ** 2 <= 1
        : Math.abs(localX) <= object.width / 2 && Math.abs(localZ) <= object.depth / 2;
    }
    if (blocked) transmission *= object.transmission;
  }
  return transmission;
}

function finePointEstimate(scene, cellSize = 0.125) {
  const zones = scene.zones.map((zone) => {
    let exposureHours = 0;
    for (let slot = 0; slot < 28; slot += 1) {
      const from = Math.max(6 + slot / 2, zone.start);
      const to = Math.min(6 + (slot + 1) / 2, zone.end);
      if (to <= from) continue;
      const sun = sunPosition(scene.site, (from + to) / 2);
      if (sun.up <= 0 || sun.altitude <= 0) continue;
      let directArea = 0;
      const left = zone.x - zone.width / 2;
      const top = zone.z - zone.depth / 2;
      for (let row = 0; row < Math.ceil(zone.depth / cellSize); row += 1) {
        const firstZ = top + row * cellSize;
        const nextZ = Math.min(top + zone.depth, firstZ + cellSize);
        for (let column = 0; column < Math.ceil(zone.width / cellSize); column += 1) {
          const firstX = left + column * cellSize;
          const nextX = Math.min(left + zone.width, firstX + cellSize);
          directArea += pointTransmission({ x: (firstX + nextX) / 2, z: (firstZ + nextZ) / 2 }, scene.objects, sun)
            * (nextX - firstX) * (nextZ - firstZ);
        }
      }
      exposureHours += directArea / (zone.width * zone.depth) * (to - from);
    }
    return { id: zone.id, exposureHours, personHours: exposureHours * zone.people };
  });
  return { zones, totalPersonHours: zones.reduce((sum, zone) => sum + zone.personHours, 0) };
}

test('unobstructed occupancy uses clipped temporal midpoints and never mutates inputs', () => {
  const scene = sceneWith();
  scene.zones[0].start = 12.1;
  scene.zones[0].end = 12.9;
  const original = structuredClone(scene);
  const options = freezeDeep({ treeSegments: 32, stepMinutes: 30 });
  const result = analyzeSpatialBrackets(freezeDeep(scene), options);
  near(result.zones[0].scheduledHours, 0.8);
  near(result.zones[0].lower.exposureHours, 0.8);
  near(result.lower.totalPersonHours, 3.2);
  assert.deepEqual(result.lower, result.upper);
  assert.deepEqual(scene, original);
  assert.equal(result.sampling.spatialPointSamples, 0);
  assert.equal(result.method.certified, false);

  const partial = sceneWith();
  partial.objects.push({
    id: 'partial-sail', kind: 'sail', x: 20, z: 20, width: 4, depth: 4,
    height: 8, transmission: 0.2, added: true
  });
  partial.zones[0].start = 12.01;
  partial.zones[0].end = 12.03;
  const sun = sunPosition(partial.site, 12.02);
  const overlapWidth = Math.max(0, 4 - Math.abs(8 * sun.east / sun.up));
  const overlapDepth = Math.max(0, 4 - Math.abs(8 * sun.north / sun.up));
  near(analyzeSpatialBrackets(partial).zones[0].lower.exposureHours,
    0.02 * (1 - 0.8 * overlapWidth * overlapDepth / 16));
});

test('a complete opaque sail gives zero; overlapping translucent sails multiply', () => {
  const sail = {
    id: 'sail-a', kind: 'sail', x: 20, z: 20, width: 20, depth: 20,
    height: 0.1, transmission: 0, added: true
  };
  const covered = analyzeSpatialBrackets(sceneWith({ objects: [sail] }));
  near(covered.lower.totalPersonHours, 0);
  assert.deepEqual(covered.lower, covered.upper);

  const scene = sceneWith({ objects: [
    { ...sail, transmission: 0.5 },
    { ...sail, id: 'sail-b', transmission: 0.4 },
    { ...sail, id: 'transparent', transmission: 1 }
  ] });
  const overlap = analyzeSpatialBrackets(scene);
  near(overlap.zones[0].lower.exposureHours, 0.2);
  near(overlap.lower.totalPersonHours, 0.8);
  assert.deepEqual(overlap.lower, overlap.upper);
});

test('partially overlapping sails integrate the shared area with its product transmission', () => {
  const scene = sceneWith();
  scene.zones[0] = { ...scene.zones[0], width: 8, depth: 4, end: 12.5 };
  const sun = sunPosition(scene.site, 12.25);
  const height = 1;
  const shiftX = -height * sun.east / sun.up;
  const shiftZ = height * sun.north / sun.up;
  scene.objects = [-1, 1].map((offset, index) => ({
    id: `sail-${index}`, kind: 'sail', x: 20 + offset - shiftX, z: 20 - shiftZ,
    width: 4, depth: 8, height, transmission: index === 0 ? 0.5 : 0.4, added: true
  }));
  const result = analyzeSpatialBrackets(scene);
  const expectedMean = (2 * 1 + 2 * 0.5 + 2 * 0.4 + 2 * 0.5 * 0.4) / 8;
  near(result.zones[0].lower.exposureHours, expectedMean * 0.5);
  assert.deepEqual(result.lower, result.upper);
  const reversed = analyzeSpatialBrackets({ ...scene, objects: [...scene.objects].reverse() });
  near(result.lower.totalPersonHours, reversed.lower.totalPersonHours);
});

test('oblique building shadow includes prism sides, with an analytic central-strip area', () => {
  const scene = sceneWith({
    site: { latitude: 35, longitude: 0, utcOffset: 0, date: '2026-12-21' },
    bounds: { width: 100, depth: 100 }
  });
  const building = {
    id: 'building', kind: 'building', x: 50, z: 50, width: 2, depth: 4,
    height: 6, transmission: 0, added: false
  };
  const sun = sunPosition(scene.site, 9.25);
  const shiftX = -building.height * sun.east / sun.up;
  const shiftZ = building.height * sun.north / sun.up;
  assert.ok(shiftX < -building.width - 0.5);
  const left = building.x + building.width / 2 + shiftX + 0.25;
  const right = building.x - building.width / 2 - 0.25;
  scene.objects = [building];
  scene.zones[0] = {
    ...scene.zones[0], x: (left + right) / 2, z: 50, width: right - left, depth: 60,
    start: 9, end: 9.5
  };
  const shadowDepth = building.depth + Math.abs(shiftZ) * building.width / Math.abs(shiftX);
  const expected = 0.5 * (1 - shadowDepth / scene.zones[0].depth);
  const result = analyzeSpatialBrackets(scene);
  near(result.zones[0].lower.exposureHours, expected);
  assert.deepEqual(result.lower, result.upper);
  near(finePointEstimate(scene).zones[0].exposureHours, expected, 0.002);
});

test('whole elliptical crown matches regular polygon areas and doubling segments tightens the bracket', () => {
  const scene = sceneWith({ objects: [{
    id: 'tree', kind: 'tree', x: 20, z: 20, width: 6, depth: 4,
    height: 1, transmission: 0.2, added: false
  }] });
  scene.zones[0] = { ...scene.zones[0], width: 20, depth: 20, end: 12.5 };
  const trueModelExposure = 0.5 * (1 - 0.8 * Math.PI * 3 * 2 / 400);
  let previous;
  for (const treeSegments of [8, 16, 32, 64]) {
    const result = analyzeSpatialBrackets(scene, { treeSegments });
    const zone = result.zones[0];
    const innerArea = treeSegments / 2 * 3 * 2 * Math.sin(2 * Math.PI / treeSegments);
    const outerArea = treeSegments * 3 * 2 * Math.tan(Math.PI / treeSegments);
    near(zone.lower.exposureHours, 0.5 * (1 - 0.8 * outerArea / 400));
    near(zone.upper.exposureHours, 0.5 * (1 - 0.8 * innerArea / 400));
    assert.ok(zone.lower.exposureHours <= trueModelExposure);
    assert.ok(zone.upper.exposureHours >= trueModelExposure);
    if (previous) {
      assert.ok(zone.lower.exposureHours >= previous.lower.exposureHours);
      assert.ok(zone.upper.exposureHours <= previous.upper.exposureHours);
    }
    previous = zone;
  }
});

test('fictional default courtyard brackets tighten; fine point quadrature is only cross-evidence', (context) => {
  const source = freezeDeep(structuredClone(sampleScene));
  const results = [16, 32, 64].map((treeSegments) => analyzeSpatialBrackets(source, { treeSegments }));
  const fine = finePointEstimate(source);
  for (const [index, result] of results.entries()) {
    assert.ok(result.lower.totalPersonHours <= result.upper.totalPersonHours);
    near(result.lower.totalPersonHours, result.zones.reduce((sum, zone) => sum + zone.lower.personHours, 0));
    near(result.upper.totalPersonHours, result.zones.reduce((sum, zone) => sum + zone.upper.personHours, 0));
    for (const zone of result.zones) {
      assert.ok(zone.lower.exposureHours >= 0);
      assert.ok(zone.lower.exposureHours <= zone.upper.exposureHours);
      assert.ok(zone.upper.exposureHours <= zone.scheduledHours + 1e-12);
      const estimate = fine.zones.find((entry) => entry.id === zone.id);
      near((zone.lower.exposureHours + zone.upper.exposureHours) / 2, estimate.exposureHours, 0.01);
    }
    if (index > 0) {
      assert.ok(result.lower.totalPersonHours >= results[index - 1].lower.totalPersonHours - 1e-10);
      assert.ok(result.upper.totalPersonHours <= results[index - 1].upper.totalPersonHours + 1e-10);
    }
    context.diagnostic(`n=${result.sampling.treeSegments}: ${result.lower.totalPersonHours.toFixed(9)}..${result.upper.totalPersonHours.toFixed(9)} person-hours`);
  }
  near((results[2].lower.totalPersonHours + results[2].upper.totalPersonHours) / 2, fine.totalPersonHours, 0.15);
  context.diagnostic(`0.125 m point quadrature: ${fine.totalPersonHours.toFixed(9)} person-hours; no containment assertion`);
  for (const zone of results[1].zones) {
    context.diagnostic(`${zone.id}: ${zone.lower.exposureHours.toFixed(9)}..${zone.upper.exposureHours.toFixed(9)} hours; ${zone.lower.personHours.toFixed(9)}..${zone.upper.personHours.toFixed(9)} person-hours`);
  }
});

test('polar night and out-of-window occupancy return zero without inventing daylight', () => {
  const scene = sceneWith({ site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' } });
  const night = analyzeSpatialBrackets(scene);
  assert.equal(night.daylightHours, 0);
  assert.equal(night.totalOccupiedPersonHours, 0);
  assert.equal(night.lower.totalPersonHours, 0);
  assert.deepEqual(night.lower, night.upper);
  scene.site.latitude = 0;
  scene.zones[0].start = 1;
  scene.zones[0].end = 2;
  assert.equal(analyzeSpatialBrackets(scene).zones[0].scheduledHours, 0);
});

test('preflight checks every object and all options, including invisible raw data', () => {
  const invalid = sceneWith({ objects: [{
    id: 'bad', kind: 'tree', x: 20, z: 20, width: 6, depth: 4,
    height: 1, transmission: '\u200b', added: false
  }] });
  invalid.zones[0].people = 0;
  assert.throws(() => analyzeSpatialBrackets(invalid, { treeSegments: 2 }), (error) => {
    assert.equal(error.code, 'INVALID_INPUT');
    assert.ok(error.issues.some((entry) => entry.path === 'scene.objects[0].transmission' && entry.raw.includes('\\u200b')));
    assert.ok(error.issues.some((entry) => entry.path === 'options.treeSegments'));
    return true;
  });
  for (const options of [null, [], { treeSegments: 3.5 }, { treeSegments: 257 }, { stepMinutes: 0 },
    { stepMinutes: Number.NaN }, { stepMinutes: 0.0001 }, { includeAdded: false }]) {
    assert.throws(() => analyzeSpatialBrackets(sceneWith(), options), { code: 'INVALID_INPUT' });
  }
  const duplicate = sceneWith();
  duplicate.zones.push({ ...duplicate.zones[0] });
  assert.throws(() => analyzeSpatialBrackets(duplicate), { code: 'INVALID_INPUT' });
});

test('object, geometry, time and fragment-work budgets reject without partial results', () => {
  const crowded = sceneWith({ objects: Array.from({ length: 25 }, (_unused, index) => ({
    id: `tree-${index}`, kind: 'tree', x: 20, z: 20, width: 6, depth: 4,
    height: 1, transmission: 0.2, added: false
  })) });
  assert.throws(() => analyzeSpatialBrackets(crowded), { code: 'WORK_LIMIT' });
  const tooSmall = sceneWith();
  tooSmall.zones[0].width = 1e-8;
  assert.throws(() => analyzeSpatialBrackets(tooSmall), { code: 'WORK_LIMIT' });
  const long = sceneWith();
  long.zones = Array.from({ length: 4 }, (_unused, index) => ({
    ...long.zones[0], id: `zone-${index}`, start: 6, end: 20
  }));
  assert.throws(() => analyzeSpatialBrackets(long, { stepMinutes: 1 }), { code: 'WORK_LIMIT' });
  const expensive = sceneWith({ objects: Array.from({ length: 8 }, (_unused, index) => ({
    id: `tree-${index}`, kind: 'tree', x: 20 + 0.2 * Math.cos(index), z: 20 + 0.2 * Math.sin(index),
    width: 6, depth: 6, height: 0.01, transmission: 0.5, added: false
  })) });
  expensive.zones[0] = { ...expensive.zones[0], width: 20, depth: 20, start: 6, end: 20 };
  assert.throws(() => analyzeSpatialBrackets(expensive, { treeSegments: 256 }), (error) => {
    assert.equal(error.code, 'WORK_LIMIT');
    assert.ok(error.issues.some((entry) => /^work\.(vertexTests|createdPieces|cellsPerPass)$/.test(entry.path)));
    return true;
  });
});
