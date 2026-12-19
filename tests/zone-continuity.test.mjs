import assert from 'node:assert/strict';
import test from 'node:test';
import { compareZoneContinuity } from '../public/engine/zone-continuity.mjs';
import { summarizeContinuity } from '../public/engine/zone-continuity.mjs';

function scene(overrides = {}) {
  return {
    schemaVersion: 1, id: 'continuity-test', title: '连续性测试',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 30, depth: 30 }, objects: [],
    zones: [{ id: 'queue', label: '候车区', color: '#6688aa', x: 15, z: 15, width: 4, depth: 2, people: 4, start: 10, end: 14 }],
    ...overrides
  };
}

function withSpatialSampleLimit(limit, callback) {
  const originalPush = Array.prototype.push;
  let samples = 0;
  Array.prototype.push = function (...values) {
    for (const value of values) {
      if (value && typeof value === 'object' && Object.hasOwn(value, 'area')
        && Object.hasOwn(value, 'x') && Object.hasOwn(value, 'z')) {
        samples += 1;
        if (samples > limit) throw new Error('spatial sampling exceeded the bounded test limit');
      }
    }
    return originalPush.apply(this, values);
  };
  try {
    return callback();
  } finally {
    Array.prototype.push = originalPush;
  }
}

test('reports fixed-position direct exposure and continuity without facilities', () => {
  const result = compareZoneContinuity(scene(), 'queue');
  assert.equal(result.status, 'ready');
  assert.equal(result.scheduledHours, 4);
  assert.equal(result.slots.length, 8);
  assert.equal(result.cells.length, 2);
  for (const cell of result.cells) {
    assert.equal(cell.timeline.length, 8);
    assert.equal(cell.timeline.every((slot) => slot.daylight), true);
    assert.equal(cell.baseline.exposureHours, 4);
    assert.equal(cell.proposal.exposureHours, 4);
    assert.equal(cell.baseline.longestReducedDirectRunHours, 0);
    assert.equal(cell.baseline.longestUnblockedDirectRunHours, 4);
  }
});

test('shows a full-period fixed shade intervention separately from cumulative exposure', () => {
  const result = compareZoneContinuity(scene({ objects: [{
    id: 'cover', kind: 'sail', x: 15, z: 15, width: 20, depth: 20, height: 8, transmission: 0, added: true
  }] }), 'queue');
  assert.equal(result.status, 'ready');
  for (const cell of result.cells) {
    assert.equal(cell.baseline.exposureHours, 4);
    assert.equal(cell.proposal.exposureHours, 0);
    assert.equal(cell.proposal.longestReducedDirectRunHours, 4);
    assert.equal(cell.proposal.longestUnblockedDirectRunHours, 0);
  }
});

test('preserves partial schedule endpoints and rejects unsupported options', () => {
  const input = scene();
  input.zones[0].start = 10.2;
  input.zones[0].end = 11.1;
  const result = compareZoneContinuity(input, 'queue', { stepMinutes: 15, cellSize: 1 });
  assert.ok(Math.abs(result.scheduledHours - 0.9) < 1e-9);
  assert.equal(result.sampling.stepMinutes, 15);
  assert.equal(result.cells.length, 8);
  assert.throws(() => compareZoneContinuity(input, 'queue', { stepMinutes: 31 }), /options.stepMinutes/);
  assert.throws(() => compareZoneContinuity(input, 'queue', { unknown: true }), /options.unknown/);
});

test('rejects an unrepresentably fine spatial sample before allocating cells', () => {
  assert.throws(() => compareZoneContinuity(scene(), 'queue', { cellSize: Number.MIN_VALUE }), (error) => {
    assert.equal(error.code, 'WORK_BUDGET_EXCEEDED');
    assert.match(error.message, /空间单元|不会自动降低分辨率/);
    return true;
  });
});

test('returns explicit no-daylight and never mutates input', () => {
  const input = scene({ site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' } });
  const before = structuredClone(input);
  assert.deepEqual(compareZoneContinuity(input, 'queue'), {
    status: 'no-daylight', zoneId: 'queue', sampling: { stepMinutes: 30, cellSize: 2 }, scheduledHours: 0, slots: [], cells: []
  });
  assert.deepEqual(input, before);
});

test('rejects excessive cell counts and tiny positive cell sizes before spatial allocation', () => {
  for (const cellSize of [0.04, Number.EPSILON, Number.MIN_VALUE]) {
    const input = scene();
    const before = structuredClone(input);
    assert.throws(() => withSpatialSampleLimit(0, () => compareZoneContinuity(input, 'queue', { cellSize })), (error) => {
      assert.equal(error.code, 'WORK_BUDGET_EXCEEDED');
      assert.equal(error.issues[0].path, 'scene.zones[0]');
      return true;
    });
    assert.deepEqual(input, before);
  }
});

test('accepts the cell limit and rejects the next column before spatial allocation', () => {
  const input = scene({ bounds: { width: 65, depth: 64 } });
  Object.assign(input.zones[0], { x: 32, z: 32, width: 64, depth: 64, start: 12, end: 12.5 });
  const result = withSpatialSampleLimit(4096, () => compareZoneContinuity(input, 'queue', { cellSize: 1 }));
  assert.equal(result.status, 'ready');
  assert.equal(result.cells.length, 4096);
  Object.assign(input.zones[0], { x: 32.5, width: 65 });
  assert.throws(() => withSpatialSampleLimit(0, () => compareZoneContinuity(input, 'queue', { cellSize: 1 })), {
    code: 'WORK_BUDGET_EXCEEDED'
  });
});

test('checks the work limit before allocation and includes partial occupancy endpoints', () => {
  const input = scene({
    site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' },
    bounds: { width: 128, depth: 125 },
    objects: Array.from({ length: 20 }, (_unused, index) => ({
      id: `cover-${index}`, kind: 'sail', x: 15, z: 15, width: 2, depth: 2,
      height: 1, transmission: 1, added: index % 2 === 0
    }))
  });
  Object.assign(input.zones[0], { x: 64, z: 62.5, width: 128, depth: 125, start: 11, end: 12 });
  assert.equal(4000 * 3 * 40, 480_000);
  input.objects = Array.from({ length: 124 }, (_unused, index) => ({
    ...input.objects[0], id: `cover-${index}`, added: index % 2 === 0
  }));
  Object.assign(input.zones[0], { start: 11, end: 13 });
  const cells = Math.ceil(input.zones[0].width / 2) * Math.ceil(input.zones[0].depth / 2);
  assert.equal(cells * 5 * 248, 4_999_680);
  assert.equal(withSpatialSampleLimit(cells, () => compareZoneContinuity(input, 'queue')).status, 'no-daylight');
  input.objects.push({ ...input.objects[0], id: 'extra-cover' });
  assert.throws(() => withSpatialSampleLimit(0, () => compareZoneContinuity(input, 'queue')), {
    code: 'WORK_BUDGET_EXCEEDED'
  });
  input.objects.pop();
  Object.assign(input.zones[0], { start: 10.9, end: 13 });
  assert.throws(() => withSpatialSampleLimit(0, () => compareZoneContinuity(input, 'queue')), {
    code: 'WORK_BUDGET_EXCEEDED'
  });
});

test('bounds decimal and non-advancing coordinate sampling by preflight cell counts', () => {
  for (const { input, cellSize } of [
    { input: scene({ zones: [{ ...scene().zones[0], width: 4.7, depth: 3.2 }] }), cellSize: 0.3 },
    { input: scene({
      bounds: { width: 2 ** 53 + 32, depth: 2 ** 53 + 32 },
      zones: [{ ...scene().zones[0], x: 2 ** 53, z: 2 ** 53, width: 4, depth: 4 }]
    }), cellSize: 0.25 }
  ]) {
    Object.assign(input.zones[0], { start: 12, end: 12.5 });
    const zone = input.zones[0];
    const columns = Math.ceil(zone.width / cellSize);
    const rows = Math.ceil(zone.depth / cellSize);
    const result = withSpatialSampleLimit(columns * rows, () => compareZoneContinuity(input, 'queue', { cellSize }));
    assert.equal(result.status, 'ready');
    assert.equal(result.cells.length, columns * rows);
    assert.ok(Math.abs(result.cells.reduce((sum, cell) => sum + cell.area, 0) - zone.width * zone.depth) < 1e-9);
    for (const [index, cell] of result.cells.entries()) {
      assert.ok(cell.width > 0 && cell.width <= cellSize);
      assert.ok(cell.depth > 0 && cell.depth <= cellSize);
      assert.ok(Math.abs(cell.width - Math.min(cellSize, zone.width - index % columns * cellSize)) < 1e-12);
      assert.ok(Math.abs(cell.depth - Math.min(cellSize, zone.depth - Math.floor(index / columns) * cellSize)) < 1e-12);
      assert.equal(cell.proposal.exposureHours, 0.5);
    }
  }
});

test('skips sampling when occupancy is entirely outside the analysis window', () => {
  for (const [start, end] of [[0, 1], [5, 6], [20, 21], [23, 24]]) {
    const input = scene();
    Object.assign(input.zones[0], { start, end });
    const before = structuredClone(input);
    const result = withSpatialSampleLimit(0, () => compareZoneContinuity(input, 'queue', { stepMinutes: 1 }));
    assert.deepEqual(result, {
      status: 'no-daylight', zoneId: 'queue', sampling: { stepMinutes: 1, cellSize: 2 },
      scheduledHours: 0, slots: [], cells: []
    });
    assert.deepEqual(input, before);
  }
});

test('distinguishes equal cumulative exposure from continuous interruption', () => {
  const interval = (transmission) => ({ daylight: true, duration: 0.5, transmission });
  const blockBlockClearClear = summarizeContinuity([0, 0, 1, 1].map(interval));
  const blockClearBlockClear = summarizeContinuity([0, 1, 0, 1].map(interval));
  assert.equal(blockBlockClearClear.exposureHours, blockClearBlockClear.exposureHours);
  assert.equal(blockBlockClearClear.longestReducedDirectRunHours, 1);
  assert.equal(blockClearBlockClear.longestReducedDirectRunHours, 0.5);
  assert.equal(blockBlockClearClear.longestUnblockedDirectRunHours, 1);
  assert.equal(blockClearBlockClear.longestUnblockedDirectRunHours, 0.5);
});
