import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStudy } from './polar-midpoint-sampling-study.mjs';

test('isolates a short polar-winter daylight interval in the real supported occupancy window', async () => {
  const study = await buildStudy();
  assert.equal(study.recordCount, 5);
  assert.equal(study.daylight.intervals.length, 1);
  const interval = study.daylight.intervals[0];
  assert.ok(interval.start > 11.9 && interval.start < 12);
  assert.ok(interval.end > 12.5 && interval.end < 12.6);
  assert.ok(interval.end - interval.start > 0.65 && interval.end - interval.start < 0.66);
  assert.equal(study.daylight.stationaryRoots.length, 1);
  assert.equal(study.daylight.stationaryRoots[0].curvatureSign, -1);
});

test('30-minute midpoint sampling misses daylight inside a 30-minute activity', async () => {
  const study = await buildStudy();
  const record = study.records.find(item => item.schedule.start === 11.5 && item.schedule.end === 12);
  assert.equal(record.production.scheduledHours, 0);
  assert.equal(record.production.exposureHours, 0);
  assert.ok(record.horizonClippedModel.scheduledDaylightHours > 0.079 && record.horizonClippedModel.scheduledDaylightHours < 0.08);
  assert.ok(record.horizonClippedModel.personHours > 1.58 && record.horizonClippedModel.personHours < 1.59);
  assert.ok(record.production.sampleMidpoints.every(sample => !sample.sunUp));
});

test('the three-hour lunch window undercounts model direct-sun person-hours', async () => {
  const study = await buildStudy();
  const record = study.records.find(item => item.schedule.start === 11 && item.schedule.end === 14);
  assert.equal(record.production.scheduledHours, 0.5);
  assert.equal(record.production.personHours, 10);
  assert.ok(record.horizonClippedModel.scheduledDaylightHours > 0.655 && record.horizonClippedModel.scheduledDaylightHours < 0.656);
  assert.ok(record.delta.personHours < -3.1 && record.delta.personHours > -3.11);
});
