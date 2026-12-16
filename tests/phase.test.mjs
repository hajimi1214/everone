import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePlan } from '../public/engine/analysis.mjs';
import { compareSpatialPhases } from '../public/engine/phase.mjs';

const site = {
  latitude: 0,
  longitude: 0,
  utcOffset: 0,
  date: '2026-03-20'
};

function scene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'phase-test',
    title: '空间相位测试',
    site,
    bounds: { width: 20, depth: 20 },
    objects: [],
    zones: [{
      id: 'rest',
      label: '休憩区',
      color: '#6688aa',
      x: 10,
      z: 10,
      width: 3,
      depth: 2,
      people: 4,
      start: 12,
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

test('phase zero matches analyzePlan zone results and preserves full proposal totals', () => {
  const input = scene({
    objects: [{
      id: 'fixed-sail',
      kind: 'sail',
      x: 10,
      z: 10,
      width: 2,
      depth: 2,
      height: 3,
      transmission: 0,
      added: false
    }],
    zones: [
      {
        id: 'rest',
        label: '休憩区',
        color: '#6688aa',
        x: 10,
        z: 10,
        width: 3,
        depth: 2,
        people: 4,
        start: 12,
        end: 13
      },
      {
        id: 'quiet',
        label: '安静区',
        color: '#dd8352',
        x: 5,
        z: 5,
        width: 1,
        depth: 3,
        people: 2,
        start: 11.5,
        end: 12.5
      }
    ]
  });
  const expected = analyzePlan(input, { grid: false, cellSize: 1, stepMinutes: 30 });
  const result = compareSpatialPhases(input, { cellSize: 1, stepMinutes: 30, phases: [0] });

  assert.equal(result.phaseCount, 1);
  assert.deepEqual(result.phases[0].proposal.zones, expected.zones);
  assert.equal(result.phases[0].proposal.totalPersonHours, expected.totalPersonHours);
  assert.equal(result.phases[0].phaseXFraction, 0);
  assert.equal(result.phases[0].phaseZFraction, 0);
  assert.deepEqual(result.zoneRanges.map(({ id }) => id), ['rest', 'quiet']);
  assert.equal(result.zoneRanges[0].phaseCount, 1);
});

test('unobstructed zone is invariant across area-preserving phases, including extreme phase', () => {
  const result = compareSpatialPhases(scene(), {
    cellSize: 1,
    stepMinutes: 15,
    phases: [0, 0.25, 0.5, 0.75, 0.999999]
  });

  assert.equal(result.phaseCount, 25);
  for (const phase of result.phases) {
    assert.equal(phase.proposal.zones[0].scheduledHours, 1);
    assert.equal(phase.proposal.zones[0].exposureHours, 1);
    assert.equal(phase.proposal.zones[0].shadeFraction, 0);
    assert.equal(phase.proposal.totalPersonHours, 4);
    assert.equal(phase.minimumShadeFraction, 0);
    assert.equal(phase.meetsFloor, null);
    assert.deepEqual(phase.failedZoneIds, []);
  }
  assert.deepEqual(result.zoneRanges, [{
    id: 'rest',
    minShadeFraction: 0,
    maxShadeFraction: 0,
    meanShadeFraction: 0,
    phasesMeetingFloor: null,
    phaseCount: 25,
    evaluatedPhaseCount: 25
  }]);
});

test('floor fields use only active zones and count phase-level failures', () => {
  const input = scene({
    zones: [
      {
        id: 'active',
        label: '活动区',
        color: '#6688aa',
        x: 10,
        z: 10,
        width: 3,
        depth: 2,
        people: 4,
        start: 12,
        end: 13
      },
      {
        id: 'empty',
        label: '空区',
        color: '#dd8352',
        x: 4,
        z: 4,
        width: 2,
        depth: 2,
        people: 0,
        start: 12,
        end: 13
      },
      {
        id: 'night',
        label: '无日照区',
        color: '#88aa66',
        x: 16,
        z: 16,
        width: 2,
        depth: 2,
        people: 3,
        start: 0,
        end: 5
      }
    ]
  });
  const result = compareSpatialPhases(input, {
    cellSize: 2,
    phases: [0, 0.5],
    minimumShadeFraction: 0.1
  });

  assert.equal(result.phaseCount, 4);
  for (const phase of result.phases) {
    assert.equal(phase.minimumShadeFraction, 0);
    assert.equal(phase.meetsFloor, false);
    assert.deepEqual(phase.failedZoneIds, ['active']);
  }
  assert.deepEqual(result.zoneRanges.map(({ id, phasesMeetingFloor, phaseCount, evaluatedPhaseCount }) => ({
    id, phasesMeetingFloor, phaseCount, evaluatedPhaseCount
  })), [
    { id: 'active', phasesMeetingFloor: 0, phaseCount: 4, evaluatedPhaseCount: 4 },
    { id: 'empty', phasesMeetingFloor: 0, phaseCount: 4, evaluatedPhaseCount: 4 },
    { id: 'night', phasesMeetingFloor: 0, phaseCount: 4, evaluatedPhaseCount: 0 }
  ]);
  assert.ok(result.zoneRanges[1].minShadeFraction >= 0);
  assert.ok(result.zoneRanges[1].meanShadeFraction >= 0);
  assert.equal(result.zoneRanges[2].maxShadeFraction, null);
});

test('phase offsets change estimates when a fixed sail splits the activity zone', () => {
  const input = scene({
    objects: [{
      id: 'sail', kind: 'sail', x: 10, z: 10, width: 3, depth: 3,
      height: 5, transmission: 0, added: false
    }],
    zones: [{
      id: 'rest', label: '休憩区', color: '#6688aa', x: 10, z: 10,
      width: 4, depth: 4, people: 4, start: 9, end: 11
    }]
  });
  const result = compareSpatialPhases(input, {
    cellSize: 1,
    stepMinutes: 30,
    phases: [0, 0.25, 0.5, 0.75]
  });

  assert.equal(result.phaseCount, 16);
  assert.notEqual(result.phases[0].proposal.zones[0].shadeFraction,
    result.phases[8].proposal.zones[0].shadeFraction);
  assert.ok(result.zoneRanges[0].minShadeFraction < result.zoneRanges[0].maxShadeFraction);
  assert.equal(result.zoneRanges[0].evaluatedPhaseCount, 16);
});

test('preflight rejects invalid, duplicate, and nonfinite phases before calculation', () => {
  const invalidCases = [
    { phases: [], pattern: /options\.phases.*非空数组/ },
    { phases: [0, 0], pattern: /options\.phases\[1\].*不能重复/ },
    { phases: [NaN], pattern: /options\.phases\[0\].*有限数值/ },
    { phases: [Infinity], pattern: /options\.phases\[0\].*有限数值/ },
    { phases: [-0.01], pattern: /options\.phases\[0\].*\[0, 1\)/ },
    { phases: [1], pattern: /options\.phases\[0\].*\[0, 1\)/ }
  ];

  for (const { phases, pattern } of invalidCases) {
    assert.throws(() => compareSpatialPhases(scene(), { phases }), pattern);
  }
  assert.throws(() => compareSpatialPhases(scene(), { cellSize: 0 }), /options\.cellSize/);
  assert.throws(() => compareSpatialPhases(scene(), { stepMinutes: Infinity }), /options\.stepMinutes/);
  assert.throws(() => compareSpatialPhases(scene(), { stepMinutes: Number.MIN_VALUE }), /options\.stepMinutes/);
  assert.throws(() => compareSpatialPhases(scene(), { stepMinutes: 0.000001 }), /估算工作量超过上限/);
  assert.throws(() => compareSpatialPhases(scene(), { phases: Array.from({ length: 17 }, (_, index) => index / 20) }), /最多允许 16 个 phase 值/);
  assert.throws(() => compareSpatialPhases(scene(), { minimumShadeFraction: 1.01 }), /options\.minimumShadeFraction/);
});

test('frozen input is accepted and remains unchanged', () => {
  const input = freeze(scene({
    objects: [{
      id: 'tree',
      kind: 'tree',
      x: 10,
      z: 10,
      width: 4,
      depth: 4,
      height: 4,
      transmission: 0.2,
      added: true
    }]
  }));
  const before = structuredClone(input);
  const result = compareSpatialPhases(input, { phases: [0, 0.75], cellSize: 1 });

  assert.equal(result.phaseCount, 4);
  assert.deepEqual(input, before);
});
