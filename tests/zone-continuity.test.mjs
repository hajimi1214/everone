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

test('returns explicit no-daylight and never mutates input', () => {
  const input = scene({ site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' } });
  const before = structuredClone(input);
  assert.deepEqual(compareZoneContinuity(input, 'queue'), {
    status: 'no-daylight', zoneId: 'queue', sampling: { stepMinutes: 30, cellSize: 2 }, scheduledHours: 0, slots: [], cells: []
  });
  assert.deepEqual(input, before);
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
