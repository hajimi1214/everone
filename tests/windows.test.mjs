import assert from 'node:assert/strict';
import test from 'node:test';
import { compareOccupancyWindows } from '../public/engine/windows.mjs';

const polarDaySite = {
  latitude: 89,
  longitude: 0,
  utcOffset: 0,
  date: '2026-06-21'
};

function scene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'window-test',
    title: '时段比较测试',
    site: polarDaySite,
    bounds: { width: 20, depth: 20 },
    objects: [],
    zones: [{
      id: 'rest',
      label: '休憩',
      color: '#dd8352',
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

test('compares same-duration windows without mutating the scene', () => {
  const input = scene({
    zones: [{
      id: 'rest',
      label: '休憩',
      color: '#dd8352',
      x: 10,
      z: 10,
      width: 4,
      depth: 4,
      people: 4,
      start: 12.17,
      end: 12.92
    }]
  });
  const original = structuredClone(input);
  const result = compareOccupancyWindows(input, { zoneId: 'rest', maxShiftHours: 1 });

  assert.deepEqual(input, original);
  assert.equal(result.status, 'ready');
  assert.equal(result.slotMinutes, 30);
  assert.equal(result.cellSize, 2);
  assert.equal(result.current.scheduledHours, 0.75);
  assert.deepEqual(result.choices.map(choice => choice.shiftHours), [-1, -0.5, 0, 0.5, 1]);
  for (const choice of result.choices) {
    assert.ok(choice.start >= 6);
    assert.ok(choice.end <= 20);
    assert.ok(Math.abs(choice.end - choice.start - 0.75) < 1e-12);
    assert.equal(choice.scheduledHours, result.current.scheduledHours);
    assert.ok(Math.abs(choice.proposalChangePersonHours
      - (choice.proposalPersonHours - result.current.proposalPersonHours)) < 1e-12);
  }
});

test('includes exact analysis-window endpoints and excludes times outside them', () => {
  const morning = compareOccupancyWindows(scene({
    zones: [{ ...scene().zones[0], start: 6, end: 7 }]
  }), { zoneId: 'rest', maxShiftHours: 0.5 });
  const evening = compareOccupancyWindows(scene({
    zones: [{ ...scene().zones[0], start: 19, end: 20 }]
  }), { zoneId: 'rest', maxShiftHours: 0.5 });

  assert.deepEqual(morning.choices.map(choice => choice.start), [6, 6.5]);
  assert.deepEqual(evening.choices.map(choice => choice.start), [18.5, 19]);
});

test('returns distinct inactive, no-daylight, and no-equivalent-window states', () => {
  const inactive = compareOccupancyWindows(scene({
    zones: [{ ...scene().zones[0], people: 0 }]
  }), { zoneId: 'rest' });
  const noDaylight = compareOccupancyWindows(scene({
    site: { ...polarDaySite, date: '2026-12-21' }
  }), { zoneId: 'rest' });
  const noEquivalent = compareOccupancyWindows(scene({
    zones: [{ ...scene().zones[0], start: 3, end: 21 }]
  }), { zoneId: 'rest' });

  assert.equal(inactive.status, 'inactive-zone');
  assert.equal(noDaylight.status, 'no-daylight');
  assert.equal(noEquivalent.status, 'no-equivalent-window');
  assert.deepEqual(inactive.choices, []);
  assert.deepEqual(noDaylight.choices, []);
  assert.deepEqual(noEquivalent.choices, []);
});

test('rejects unknown zones, unsupported options, and non-half-hour shifts', () => {
  const input = scene();

  assert.throws(() => compareOccupancyWindows(input, { zoneId: 'missing' }), RangeError);
  assert.throws(() => compareOccupancyWindows(input, { zoneId: 'rest', maxShiftHours: 0.75 }), RangeError);
  assert.throws(() => compareOccupancyWindows(input, { zoneId: 'rest', unknown: true }), TypeError);
  assert.throws(() => compareOccupancyWindows(input, null), TypeError);
});
