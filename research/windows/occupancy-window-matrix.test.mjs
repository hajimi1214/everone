import assert from 'node:assert/strict';
import test from 'node:test';
import { qualifySampling, summarizeCells } from './occupancy-window-matrix.mjs';

function measurement(personHours, scheduledHours = 4) {
  return { baseline: { personHours: personHours + 3, scheduledHours }, proposal: { personHours, scheduledHours } };
}

function cell(date, zoneId, stableImprovement) {
  return {
    id: `${date}/${zoneId}`, date, zoneId, status: 'ready', windows: [],
    best: { stableImprovement, directionStable: true, coarseDirection: stableImprovement ? 'improved' : 'unchanged',
      classification: stableImprovement ? 'stable-improvement' : 'stable-unchanged' }
  };
}

test('each sampling uses its own current window even when absolute exposure changes', () => {
  const coarse = qualifySampling(measurement(9), measurement(10), 9);
  const fine = qualifySampling(measurement(19.5), measurement(20), 9);
  assert.equal(coarse.proposalChangePersonHours, -1);
  assert.equal(fine.proposalChangePersonHours, -0.5);
  assert.equal(fine.proposalDirection, 'improved');
});

test('unequal fine daylight remains present with raw values and an inapplicable delta', () => {
  const input = measurement(8, 4);
  const original = structuredClone(input);
  const fine = qualifySampling(input, measurement(10, 3.75), 6);
  assert.deepEqual(input, original);
  assert.deepEqual(fine.proposal, original.proposal);
  assert.equal(fine.equalDaylightOccupancy, false);
  assert.equal(fine.eligibility, 'not-applicable-unequal-daylight');
  assert.equal(fine.proposalChangePersonHours, null);
  assert.equal(fine.baselineChangePersonHours, null);
  assert.equal(fine.proposalDirection, 'not-applicable');
});

test('both baseline and proposal daylight must match their own current duration', () => {
  const candidate = measurement(8);
  candidate.baseline.scheduledHours = 3.75;
  assert.equal(qualifySampling(candidate, measurement(10), 6).eligibility, 'not-applicable-unequal-daylight');
  assert.equal(qualifySampling(measurement(0, 0), measurement(0, 0), 6).eligibility, 'not-applicable-no-daylight');
  assert.equal(qualifySampling(measurement(0), measurement(0), 0).eligibility, 'not-applicable-inactive-zone');
});

test('the gate requires two groups with shared dates including a non-June date', () => {
  const positive = [
    cell('2026-03-21', 'older-rest', true), cell('2026-06-21', 'older-rest', true),
    cell('2026-03-21', 'child-play', true), cell('2026-06-21', 'child-play', true)
  ];
  assert.equal(summarizeCells(positive).gate.passed, true);
  assert.equal(summarizeCells(positive.slice(0, 3)).gate.passed, false);
  assert.equal(summarizeCells(positive.filter(item => item.date === '2026-06-21')).gate.passed, false);
  assert.equal(summarizeCells(positive.map(item => ({ ...item, best: { ...item.best, stableImprovement: false } }))).gate.passed, false);
});

test('summary retains non-ready cells and all ineligible window records', () => {
  const ready = cell('2026-12-21', 'bus-queue', false);
  ready.windows = [{ role: 'candidate', shiftHours: -0.5,
    coarse: { eligibility: 'eligible' }, fine: { eligibility: 'not-applicable-unequal-daylight' } }];
  const inactive = cell('2026-12-21', 'older-rest', false);
  inactive.status = 'inactive-zone';
  inactive.best = { stableImprovement: false, directionStable: null, coarseDirection: 'not-applicable', classification: 'inactive-zone' };
  const summary = summarizeCells([ready, inactive]);
  assert.equal(summary.cellCount, 2);
  assert.equal(summary.statusCounts['inactive-zone'], 1);
  assert.equal(summary.analyzedWindowRecordCount, 1);
  assert.equal(summary.eligibilityCounts.fine['not-applicable-unequal-daylight'], 1);
});
