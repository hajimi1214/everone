import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeTimeline } from '../public/engine/timeline.mjs';
import { comparePlans } from '../public/engine/analysis.mjs';

const equinoxSite = {
  latitude: 0,
  longitude: 0,
  utcOffset: 0,
  date: '2026-03-20'
};

function scene(zones, objects = []) {
  return {
    schemaVersion: 1,
    id: 'timeline-test',
    title: '时间线测试',
    site: equinoxSite,
    bounds: { width: 20, depth: 20 },
    objects,
    zones
  };
}

function zone(id, overrides = {}) {
  return {
    id,
    label: id,
    color: '#6688aa',
    x: 10,
    z: 10,
    width: 4,
    depth: 4,
    people: 4,
    start: 12.17,
    end: 12.92,
    ...overrides
  };
}

function sumSlots(timeline, field) {
  return timeline.zones.reduce((sum, zoneResult) => sum
    + zoneResult.slots.reduce((zoneSum, slot) => zoneSum + slot[field], 0), 0);
}

test('timeline slots preserve partial occupancy and compare person-hours', () => {
  const input = scene([
    zone('occupied', { start: 12.17, end: 12.92, people: 4 }),
    zone('zero-people', { start: 12.17, end: 12.92, people: 0 }),
    zone('outside-window', { start: 5, end: 6 })
  ], [{
    id: 'proposal-sail',
    kind: 'sail',
    x: 10,
    z: 10,
    width: 4,
    depth: 4,
    height: 3,
    transmission: 0,
    added: true
  }]);
  const original = structuredClone(input);
  const timeline = analyzeTimeline(input, { stepMinutes: 30, cellSize: 1 });
  const comparison = comparePlans(input, { stepMinutes: 30, cellSize: 1, grid: false });
  const firstZone = timeline.zones[0];
  const activeSlots = firstZone.slots.filter((slot) => slot.occupied);

  assert.deepEqual(input, original);
  assert.equal(timeline.start, 6);
  assert.equal(timeline.end, 20);
  assert.equal(timeline.slots.length, 28);
  assert.equal(timeline.zones.length, input.zones.length);
  assert.equal(firstZone.id, 'occupied');
  assert.equal(firstZone.slots.length, 28);
  assert.equal(activeSlots.length, 2);
  assert.ok(Math.abs(activeSlots.reduce((sum, slot) => sum + slot.scheduledHours, 0) - 0.75) < 1e-12);
  assert.equal(activeSlots[0].occupied, true);
  assert.equal(activeSlots[0].daylight, true);
  assert.ok(activeSlots[0].shadeFraction >= 0 && activeSlots[0].shadeFraction <= 1);
  assert.equal(timeline.zones[2].slots.every((slot) => !slot.occupied), true);
  assert.equal(timeline.zones[2].slots.every((slot) => slot.baselineExposureHours === null
    && slot.proposalExposureHours === null
    && slot.shadeFraction === null), true);
  assert.equal(timeline.zones[1].slots.filter((slot) => slot.occupied)
    .every((slot) => slot.baselinePersonHours === 0 && slot.proposalPersonHours === 0), true);

  assert.ok(Math.abs(sumSlots(timeline, 'baselinePersonHours') - comparison.baseline.totalPersonHours) < 1e-10);
  assert.ok(Math.abs(sumSlots(timeline, 'proposalPersonHours') - comparison.proposal.totalPersonHours) < 1e-10);
});

test('occupied nighttime slots have no daylight exposure', () => {
  const timeline = analyzeTimeline(scene([
    zone('night', { start: 19, end: 20, people: 2 })
  ]));
  const nightSlots = timeline.zones[0].slots.filter((slot) => slot.occupied);

  assert.equal(nightSlots.length, 2);
  for (const slot of nightSlots) {
    assert.equal(slot.daylight, false);
    assert.equal(slot.scheduledHours, 0);
    assert.equal(slot.baselineExposureHours, 0);
    assert.equal(slot.proposalExposureHours, 0);
    assert.equal(slot.baselinePersonHours, 0);
    assert.equal(slot.proposalPersonHours, 0);
    assert.equal(slot.shadeFraction, null);
  }
});

test('timeline rejects unsupported sampling options', () => {
  assert.throws(() => analyzeTimeline(scene([]), { stepMinutes: 31 }), RangeError);
  assert.throws(() => analyzeTimeline(scene([]), { stepMinutes: 0 }), RangeError);
  assert.throws(() => analyzeTimeline(scene([]), { cellSize: 0 }), RangeError);
  assert.throws(() => analyzeTimeline(scene([]), { grid: false }), TypeError);
});
