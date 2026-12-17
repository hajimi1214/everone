import assert from 'node:assert/strict';
import test from 'node:test';
import { compareAvailableOccupancyWindows } from '../public/engine/availability-windows.mjs';

const polarDaySite = { latitude: 89, longitude: 0, utcOffset: 0, date: '2026-06-21' };

function scene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'availability-test',
    title: '可安排时段测试',
    site: polarDaySite,
    bounds: { width: 20, depth: 20 },
    objects: [],
    zones: [{ id: 'rest', label: '休憩', color: '#dd8352', x: 10, z: 10,
      width: 4, depth: 4, people: 4, start: 12, end: 13 }],
    ...overrides
  };
}

test('defaults preserve the base window comparison and expose the full day', () => {
  const result = compareAvailableOccupancyWindows(scene(), { zoneId: 'rest' });
  assert.equal(result.status, 'ready');
  assert.equal(result.availabilityStart, 6);
  assert.equal(result.availabilityEnd, 20);
  assert.deepEqual(result.choices.map(choice => choice.shiftHours), [-1.5, -1, -0.5, 0, 0.5, 1, 1.5]);
});

test('filters candidates to availability while keeping the current metrics', () => {
  const result = compareAvailableOccupancyWindows(scene(), {
    zoneId: 'rest', maxShiftHours: 1.5, availabilityStart: 12, availabilityEnd: 14
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.choices.map(choice => choice.start), [12, 12.5, 13]);
  assert.equal(result.current.start, 12);
  assert.equal(result.current.end, 13);
});

test('intersects discrete start times with availability and retains the current baseline', () => {
  const result = compareAvailableOccupancyWindows(scene(), {
    zoneId: 'rest', maxShiftHours: 1.5, availabilityStart: 10, availabilityEnd: 17,
    allowedStarts: [15, 13, 12.5]
  });

  assert.equal(result.status, 'ready');
  assert.deepEqual(result.allowedStarts, [12.5, 13, 15]);
  assert.deepEqual(result.choices.map(choice => choice.start), [12, 12.5, 13]);
  assert.deepEqual(result.choices.map(choice => choice.shiftHours), [0, 0.5, 1]);
});

test('reports no fit while retaining the current row when no requested start is reachable', () => {
  const result = compareAvailableOccupancyWindows(scene(), {
    zoneId: 'rest', maxShiftHours: 1.5, availabilityStart: 10, availabilityEnd: 17,
    allowedStarts: [15]
  });

  assert.equal(result.status, 'no-equivalent-window');
  assert.equal(result.choices.length, 1);
  assert.equal(result.choices[0].shiftHours, 0);
});

test('keeps an out-of-availability current window as the baseline', () => {
  const result = compareAvailableOccupancyWindows(scene({
    zones: [{ ...scene().zones[0], start: 10, end: 11 }]
  }), { zoneId: 'rest', maxShiftHours: 1.5, availabilityStart: 10.5, availabilityEnd: 13 });
  assert.equal(result.status, 'ready');
  assert.deepEqual([result.current.start, result.current.end], [10, 11]);
  assert.deepEqual(result.choices.map(choice => choice.start), [10, 10.5, 11, 11.5]);
});

test('rejects invalid availability options and preserves non-ready states', () => {
  const input = scene();
  assert.throws(() => compareAvailableOccupancyWindows(input, { zoneId: 'rest', availabilityStart: 6.25 }), RangeError);
  assert.throws(() => compareAvailableOccupancyWindows(input, { zoneId: 'rest', availabilityStart: 15, availabilityEnd: 14 }), RangeError);
  assert.throws(() => compareAvailableOccupancyWindows(input, { zoneId: 'rest', availabilityStart: 5, availabilityEnd: 20 }), RangeError);
  assert.throws(() => compareAvailableOccupancyWindows(input, { zoneId: 'rest', availabilityStart: 10, availabilityEnd: 14, allowedStarts: [9] }), RangeError);
  assert.throws(() => compareAvailableOccupancyWindows(input, { zoneId: 'rest', allowedStarts: [12, 12] }), RangeError);
  assert.throws(() => compareAvailableOccupancyWindows(input, { zoneId: 'rest', allowedStarts: [12, , 13] }), RangeError);
  const noEquivalent = compareAvailableOccupancyWindows(scene({
    zones: [{ ...scene().zones[0], start: 3, end: 21 }]
  }), { zoneId: 'rest', availabilityStart: 6, availabilityEnd: 20 });
  assert.equal(noEquivalent.status, 'no-equivalent-window');
  assert.deepEqual(noEquivalent.choices, []);
});
