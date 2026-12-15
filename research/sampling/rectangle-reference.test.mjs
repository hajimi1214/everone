import assert from 'node:assert/strict';
import test from 'node:test';
import { sunPosition } from '../../public/engine/solar.mjs';
import { analyzeRectangles, rectangleTransmission } from './rectangle-reference.mjs';

const zone = { id: 'rest', x: 0, z: 0, width: 4, depth: 4, people: 3, start: 12, end: 13 };
const site = { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);
const sail = (overrides = {}) => ({ id: 'sail', kind: 'sail', ...zone, height: 2, transmission: 0, ...overrides });
const scene = (objects = [], zones = [zone]) => ({ site, objects, zones });

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test('single rectangle covers one quarter of the zone', () => {
  close(rectangleTransmission(zone, [{ x: 0, z: 0, width: 2, depth: 2, transmission: 0 }]), 0.75);
});

test('unequal overlapping transmissions multiply over their exact areas', () => {
  const rectangles = [
    { x: -0.5, z: 0, width: 3, depth: 4, transmission: 0.2 },
    { x: 0.5, z: 0, width: 3, depth: 4, transmission: 0.5 }
  ];
  // Widths 1, 2, 1 transmit 0.2, 0.2 * 0.5, 0.5 respectively.
  close(rectangleTransmission(zone, rectangles), (0.2 + 2 * 0.1 + 0.5) / 4);
  close(rectangleTransmission(zone, rectangles.toReversed()), 0.225);
});

test('rectangles are clipped to the zone, including both axes', () => {
  close(rectangleTransmission(zone, [{ x: 2, z: 2, width: 4, depth: 4, transmission: 0.4 }]), 0.85);
  close(rectangleTransmission(zone, [{ x: 0, z: 0, width: 20, depth: 20, transmission: 0.3 }]), 0.3);
});

test('empty, transparent, edge-touching and corner-touching rectangles preserve full transmission', () => {
  assert.equal(rectangleTransmission(zone, []), 1);
  assert.equal(rectangleTransmission(zone, [
    { ...zone, transmission: 1 },
    { ...zone, x: 4, transmission: 0 },
    { ...zone, x: 4, z: 4, transmission: 0 }
  ]), 1);
});

test('known noon solar vector shifts a sail north by its height', () => {
  const sun = { east: 0, north: -Math.SQRT1_2, up: Math.SQRT1_2 };
  const object = sail();
  const projection = {
    ...object,
    x: object.x - sun.east * object.height / sun.up,
    z: object.z + sun.north * object.height / sun.up
  };
  close(projection.z, -2);
  close(rectangleTransmission(zone, [projection]), 0.5);
});

test('no intervention integrates exposure and occupied person-hours', () => {
  const result = analyzeRectangles(scene());
  close(result.zones[0].exposureHours, 1);
  close(result.zones[0].scheduledHours, 1);
  assert.equal(result.zones[0].shadeFraction, 0);
  close(result.zones[0].personHours, 3);
  close(result.totalPersonHours, 3);
  close(result.totalOccupiedPersonHours, 3);
});

test('time bins align to 06:00 and use occupancy-clipped midpoints', () => {
  const occupied = { ...zone, start: 12.1, end: 12.9 };
  const object = sail({ width: 2, depth: 2, height: 6, transmission: 0.2 });
  const intervals = [[12.1, 12.5], [12.5, 12.9]];
  let expected = 0;
  for (const [from, to] of intervals) {
    const sun = sunPosition(site, (from + to) / 2);
    const x = object.x - sun.east * object.height / sun.up;
    const z = object.z + sun.north * object.height / sun.up;
    const width = Math.max(0, Math.min(2, x + 1) - Math.max(-2, x - 1));
    const depth = Math.max(0, Math.min(2, z + 1) - Math.max(-2, z - 1));
    expected += (1 - 0.8 * width * depth / 16) * (to - from);
  }
  const result = analyzeRectangles(scene([object], [occupied]), { stepMinutes: 30 });
  close(result.zones[0].exposureHours, expected);
  close(result.zones[0].scheduledHours, 0.8);
  close(result.zones[0].shadeFraction, 1 - expected / 0.8);
  close(result.totalPersonHours, expected * 3);
});

test('analysis clips to 06:00–20:00 and ignores below-horizon intervals', () => {
  const polar = { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-06-21' };
  const allDay = { ...zone, start: 0, end: 24 };
  close(analyzeRectangles({ ...scene([], [allDay]), site: polar }).zones[0].scheduledHours, 14);
  const winter = analyzeRectangles({ ...scene(), site: { ...polar, date: '2026-12-21' } });
  assert.deepEqual(winter.zones[0], { id: 'rest', exposureHours: 0, shadeFraction: 0, scheduledHours: 0, personHours: 0 });
  assert.equal(winter.totalPersonHours, 0);
  assert.equal(winter.totalOccupiedPersonHours, 0);
});

test('deep-frozen scene and rectangles remain unchanged', () => {
  const input = freeze(scene([sail({ transmission: 0.4 })]));
  const before = structuredClone(input);
  rectangleTransmission(input.zones[0], input.objects);
  analyzeRectangles(input);
  assert.deepEqual(input, before);
});

test('unsupported kinds and invalid integration steps fail explicitly', () => {
  for (const kind of ['tree', 'building']) {
    assert.throws(() => analyzeRectangles(scene([sail({ kind })])), /only kind: sail/);
  }
  for (const stepMinutes of [0, -5, NaN, Infinity, Number.MIN_VALUE]) {
    assert.throws(() => analyzeRectangles(scene(), { stepMinutes }), /stepMinutes/);
  }
});
