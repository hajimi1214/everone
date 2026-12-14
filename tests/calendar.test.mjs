import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePlans } from '../public/engine/analysis.mjs';
import { compareDates } from '../public/engine/calendar.mjs';

function scene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'calendar-test',
    title: '日期对照测试',
    site: {
      latitude: 40,
      longitude: 0,
      utcOffset: 0,
      date: '2026-03-20'
    },
    bounds: { width: 20, depth: 20 },
    objects: [],
    zones: [{
      id: 'rest',
      label: '休憩区',
      color: '#6688aa',
      x: 10,
      z: 5,
      width: 2,
      depth: 2,
      people: 4,
      start: 12,
      end: 12.5
    }],
    ...overrides
  };
}

test('each date matches comparePlans and preserves the caller scene', () => {
  const input = scene({
    objects: [
      { id: 'fixed-building', kind: 'building', x: 10, z: 10, width: 2, depth: 2, height: 3, transmission: 0, added: false },
      { id: 'added-sail', kind: 'sail', x: 18, z: 18, width: 2, depth: 2, height: 3, transmission: 0, added: true }
    ]
  });
  const original = structuredClone(input);
  const dates = ['2026-06-21', '2026-03-20'];
  const options = { stepMinutes: 15, cellSize: 0.5 };
  const result = compareDates(input, dates, options);

  assert.deepEqual(result.entries.map(({ date }) => date), dates);
  assert.equal(result.stepMinutes, options.stepMinutes);
  assert.equal(result.cellSize, options.cellSize);
  for (const entry of result.entries) {
    assert.deepEqual(entry.comparison, comparePlans({
      ...input,
      site: { ...input.site, date: entry.date }
    }, { ...options, grid: false }));
    assert.equal(entry.comparison.baseline.grid, null);
    assert.equal(entry.comparison.proposal.grid, null);
  }
  assert.deepEqual(input, original);
});

test('same arrangement changes exposure as solar altitude changes by date', () => {
  const input = scene({
    objects: [
      { id: 'fixed-building', kind: 'building', x: 10, z: 10, width: 2, depth: 2, height: 3, transmission: 0, added: false },
      { id: 'added-sail', kind: 'sail', x: 18, z: 18, width: 2, depth: 2, height: 3, transmission: 0, added: true }
    ]
  });
  const result = compareDates(input, ['2026-06-21', '2026-12-21'], { stepMinutes: 30, cellSize: 0.5 });
  const summer = result.entries[0].comparison.baseline.zones[0].exposureHours;
  const winter = result.entries[1].comparison.baseline.zones[0].exposureHours;

  assert.ok(summer > winter + 0.4, `expected summer exposure (${summer}) to exceed winter (${winter})`);
  assert.notEqual(result.entries[0].comparison.baseline.totalPersonHours,
    result.entries[1].comparison.baseline.totalPersonHours);
});

test('preflights every date, the complete scene, and every option', () => {
  const input = scene({
    site: { latitude: 40, longitude: 0, utcOffset: 100, date: '2026-03-20' },
    zones: [{
      id: 'rest',
      label: '\u200b',
      color: '#6688aa',
      x: 10,
      z: 5,
      width: 2,
      depth: 2,
      people: 4,
      start: 12,
      end: 12.5
    }]
  });
  const dates = ['2026-06-21', '2026-02-30', '2026-06-21', '2026-02-\u200b30'];
  let failure;

  try {
    compareDates(input, dates, { stepMinutes: Infinity, cellSize: 0 });
  } catch (error) {
    failure = error;
  }

  assert.ok(failure);
  assert.match(failure.message, /dates\[1\]/);
  assert.match(failure.message, /dates\[2\]/);
  assert.match(failure.message, /dates\[3\]/);
  assert.match(failure.message, /scene\.site\.utcOffset/);
  assert.match(failure.message, /scene\.zones\[0\]\.label/);
  assert.match(failure.message, /options\.stepMinutes/);
  assert.match(failure.message, /options\.cellSize/);
  assert.equal(failure.issues.find(({ path }) => path === 'dates[1]').raw, '"2026-02-30"');
  assert.match(failure.issues.find(({ path }) => path === 'dates[3]').raw, /\\u200b/);
  assert.match(failure.issues.find(({ path }) => path === 'scene.zones[0].label').raw, /\\u200b/);
  assert.deepEqual(input.site.date, '2026-03-20');
});

test('rejects empty, oversized, malformed, and non-object inputs', () => {
  const input = scene();
  const validDate = '2026-06-21';

  assert.throws(() => compareDates(input, []), /dates: 日期数量/);
  assert.throws(() => compareDates(input, Array(13).fill(validDate)), /dates: 日期数量/);
  assert.throws(() => compareDates(input, [validDate, validDate]), /dates\[1\].*不能重复/);
  assert.throws(() => compareDates(input, ['2026-2-01']), /dates\[0\].*有效的 YYYY-MM-DD/);
  assert.throws(() => compareDates(input, ['2026-02-29']), /dates\[0\].*有效的 YYYY-MM-DD/);
  assert.throws(() => compareDates(input, validDate), /dates: 日期清单/);
  assert.throws(() => compareDates(input, [validDate], null), /options: 采样选项/);
  assert.throws(() => compareDates(input, [validDate], { grid: true }), /options\.grid/);
});

test('polar night has no occupied direct-sun exposure', () => {
  const input = scene({
    site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' },
    objects: [{ id: 'added-sail', kind: 'sail', x: 10, z: 5, width: 2, depth: 2, height: 3, transmission: 0, added: true }],
    zones: [{
      id: 'winter-rest',
      label: '冬季休憩区',
      color: '#6688aa',
      x: 10,
      z: 5,
      width: 2,
      depth: 2,
      people: 6,
      start: 6,
      end: 20
    }]
  });
  const comparison = compareDates(input, ['2026-12-21']).entries[0].comparison;

  assert.equal(comparison.baseline.zones[0].exposureHours, 0);
  assert.equal(comparison.proposal.zones[0].exposureHours, 0);
  assert.equal(comparison.baseline.zones[0].scheduledHours, 0);
  assert.equal(comparison.proposal.zones[0].personHours, 0);
  assert.equal(comparison.baseline.totalPersonHours, 0);
  assert.equal(comparison.proposal.totalPersonHours, 0);
  assert.equal(comparison.avoidedPersonHours, 0);
});
