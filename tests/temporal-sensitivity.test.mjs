import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePlans } from '../public/engine/analysis.mjs';
import { compareTemporalSensitivity } from '../public/engine/temporal-sensitivity.mjs';
import { validateProject } from '../public/project.mjs';

function scene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'temporal-sensitivity-test',
    title: '时间敏感性测试',
    site: { latitude: 31.23, longitude: 121.47, utcOffset: 8, date: '2026-06-21' },
    bounds: { width: 20, depth: 20 },
    objects: [],
    zones: [{
      id: 'rest',
      label: '休憩区',
      color: '#6688aa',
      x: 10,
      z: 10,
      width: 4,
      depth: 4,
      people: 4,
      start: 11,
      end: 13
    }],
    ...overrides
  };
}

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test('each fixed time step matches comparePlans without mutating the scene', () => {
  const input = freeze(scene({
    objects: [
      { id: 'fixed-tree', kind: 'tree', x: 10, z: 10, width: 4, depth: 4, height: 3, transmission: 0.2, added: false },
      { id: 'added-sail', kind: 'sail', x: 10, z: 10, width: 4, depth: 4, height: 4, transmission: 0, added: true }
    ]
  }));
  const original = structuredClone(input);
  const result = compareTemporalSensitivity(input);

  assert.equal(result.cellSize, 2);
  assert.deepEqual(result.entries.map(({ stepMinutes }) => stepMinutes), [30, 15, 10, 5, 1]);
  for (const entry of result.entries) {
    assert.deepEqual(entry.comparison, comparePlans(input, {
      stepMinutes: entry.stepMinutes,
      cellSize: 2,
      grid: false
    }));
  }
  assert.equal(result.entries[0].comparison.baseline.stepMinutes, 30);
  assert.equal(result.entries[0].comparison.baseline.cellSize, 2);
  assert.deepEqual(input, original);
});

test('short Rovaniemi winter daylight missed at 30 and 15 minutes appears at 5', () => {
  const input = scene({
    site: { latitude: 66.503, longitude: 25.73, utcOffset: 2, date: '2026-12-21' },
    zones: [{
      id: 'winter-rest',
      label: '冬季休憩区',
      color: '#6688aa',
      x: 10,
      z: 10,
      width: 4,
      depth: 4,
      people: 20,
      start: 11.5,
      end: 12
    }]
  });
  const result = compareTemporalSensitivity(input);
  const scheduledHours = new Map(result.entries.map(({ stepMinutes, comparison }) => [
    stepMinutes,
    comparison.proposal.zones[0].scheduledHours
  ]));

  assert.equal(scheduledHours.get(30), 0);
  assert.equal(scheduledHours.get(15), 0);
  assert.ok(scheduledHours.get(5) > 0);
});

test('polar night and inactive zones retain explicit zero exposure and person-hours', () => {
  const polarNight = scene({
    site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' },
    zones: [{
      id: 'winter-rest',
      label: '冬季休憩区',
      color: '#6688aa',
      x: 10,
      z: 10,
      width: 4,
      depth: 4,
      people: 6,
      start: 6,
      end: 20
    }]
  });
  const inactive = scene({ zones: [{ ...scene().zones[0], people: 0 }] });

  for (const { comparison } of compareTemporalSensitivity(polarNight).entries) {
    for (const plan of [comparison.baseline, comparison.proposal]) {
      assert.equal(plan.zones[0].scheduledHours, 0);
      assert.equal(plan.zones[0].exposureHours, 0);
      assert.equal(plan.zones[0].personHours, 0);
      assert.equal(plan.totalPersonHours, 0);
    }
  }
  for (const { comparison } of compareTemporalSensitivity(inactive).entries) {
    for (const plan of [comparison.baseline, comparison.proposal]) {
      assert.ok(plan.zones[0].scheduledHours > 0);
      assert.equal(plan.zones[0].personHours, 0);
      assert.equal(plan.totalPersonHours, 0);
      assert.equal(plan.totalOccupiedPersonHours, 0);
    }
  }
});

test('invalid scenes expose validation issues before work estimation', () => {
  const invalid = scene({ zones: [{ ...scene().zones[0], label: '\u200b' }] });
  const expectedIssues = validateProject(invalid);

  assert.throws(() => compareTemporalSensitivity(invalid), error => {
    assert.deepEqual(error.issues, expectedIssues);
    assert.ok(error.issues.some(issue => issue.path === 'scene.zones[0].label'));
    return true;
  });
});

test('excessive work is rejected before comparePlans runs', () => {
  const input = scene({
    bounds: { width: 202, depth: 102 },
    zones: [{
      id: 'large-zone',
      label: '大区域',
      color: '#6688aa',
      x: 101,
      z: 51,
      width: 201,
      depth: 101,
      people: 4,
      start: 6,
      end: 20
    }]
  });
  const validSite = input.site;
  let siteReads = 0;
  Object.defineProperty(input, 'site', {
    get() {
      siteReads += 1;
      if (siteReads > 1) throw new Error('analysis started before work-limit rejection');
      return validSite;
    }
  });

  assert.throws(() => compareTemporalSensitivity(input), error => {
    assert.ok(error instanceof RangeError);
    assert.ok(error.estimatedWork > error.maximumWork);
    assert.equal(error.maximumWork, 5_000_000);
    assert.match(error.message, new RegExp(error.estimatedWork.toLocaleString('en-US')));
    assert.match(error.message, /5,000,000/);
    return true;
  });
  assert.equal(siteReads, 1);
});
