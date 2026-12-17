import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStudy } from './polar-midpoint-sampling-study.mjs';

test('isolates a short polar-winter daylight interval in the real supported occupancy window', async () => {
  const study = await buildStudy();
  assert.equal(study.recordCount, 10);
  assert.equal(study.daylightBySite.rovaniemiLike.intervals.length, 1);
  const interval = study.daylightBySite.rovaniemiLike.intervals[0];
  assert.ok(interval.start > 11.9 && interval.start < 12);
  assert.ok(interval.end > 12.5 && interval.end < 12.6);
  assert.ok(interval.end - interval.start > 0.65 && interval.end - interval.start < 0.66);
  assert.equal(study.daylightBySite.rovaniemiLike.stationaryRoots.length, 1);
  assert.equal(study.daylightBySite.rovaniemiLike.stationaryRoots[0].curvatureSign, -1);
});

test('30-minute midpoint sampling misses daylight inside a 30-minute activity', async () => {
  const study = await buildStudy();
  const record = study.records.find(item => item.siteId === 'rovaniemiLike'
    && item.schedule.start === 11.5 && item.schedule.end === 12);
  assert.equal(record.production.scheduledHours, 0);
  assert.equal(record.production.exposureHours, 0);
  assert.ok(record.horizonClippedModel.scheduledDaylightHours > 0.079 && record.horizonClippedModel.scheduledDaylightHours < 0.08);
  assert.ok(record.horizonClippedModel.personHours > 1.58 && record.horizonClippedModel.personHours < 1.59);
  assert.ok(record.production.sampleMidpoints.every(sample => !sample.sunUp));
});

test('the three-hour lunch window undercounts model direct-sun person-hours', async () => {
  const study = await buildStudy();
  const record = study.records.find(item => item.siteId === 'rovaniemiLike'
    && item.schedule.start === 11 && item.schedule.end === 14);
  assert.equal(record.production.scheduledHours, 0.5);
  assert.equal(record.production.personHours, 10);
  assert.ok(record.horizonClippedModel.scheduledDaylightHours > 0.655 && record.horizonClippedModel.scheduledDaylightHours < 0.656);
  assert.ok(record.delta.personHours < -3.1 && record.delta.personHours > -3.11);
});

test('reducing the time step does not monotonically approach clipped daylight', async () => {
  const study = await buildStudy();
  const record = study.records.find(item => item.siteId === 'rovaniemiLike'
    && item.schedule.start === 11.5 && item.schedule.end === 12);
  const personHours = new Map(record.temporalStepSensitivity.map(sample => [sample.stepMinutes, sample.personHours]));
  assert.equal(personHours.get(30), 0);
  assert.equal(personHours.get(15), 0);
  assert.equal(personHours.get(10), 0);
  assert.ok(Math.abs(personHours.get(5) - 20 / 12) < 1e-10);
  assert.ok(Math.abs(personHours.get(2) - 4 * 20 / 60) < 1e-10);
  assert.ok(Math.abs(personHours.get(1) - 5 * 20 / 60) < 1e-10);
  assert.ok(Math.abs(personHours.get(0.25) - record.horizonClippedModel.personHours) < 0.004);
});

test('ordinary-latitude dawn and dusk windows can also shift person-hour totals', async () => {
  const study = await buildStudy();
  const morning = study.records.find(item => item.siteId === 'shanghai'
    && item.schedule.start === 6 && item.schedule.end === 8);
  const evening = study.records.find(item => item.siteId === 'shanghai'
    && item.schedule.start === 16 && item.schedule.end === 18);
  assert.equal(morning.production.personHours, 20);
  assert.ok(morning.delta.personHours < -2.4 && morning.delta.personHours > -2.5);
  assert.equal(evening.production.personHours, 20);
  assert.ok(evening.delta.personHours > 2.9 && evening.delta.personHours < 3);
});
