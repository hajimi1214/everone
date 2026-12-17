import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStudy } from './seasonal-offgrid-sensitivity.mjs';

test('covers every seasonal date and balanced staggered schedule phase', async () => {
  const study = await buildStudy();
  assert.equal(study.recordCount, 48);
  assert.deepEqual(study.summaries.map(summary => summary.date), [
    '2026-03-21', '2026-06-21', '2026-09-21', '2026-12-21'
  ]);
  for (const date of study.summaries.map(summary => summary.date)) {
    const records = study.records.filter(record => record.date === date);
    assert.equal(records.length, 12);
    for (const zone of study.fixture.zones) {
      const offsets = records.map(record => record.scheduleOffsetsMinutes.find(item => item.id === zone.id).offsetMinutes);
      assert.deepEqual([...offsets].sort((left, right) => left - right), Array.from({ length: 12 }, (_, index) => index * 2.5));
    }
  }
});

test('differences reconcile and winter daylight is explicitly represented', async () => {
  const study = await buildStudy();
  for (const record of study.records) {
    for (const schedule of record.schedules) {
      const source = study.fixture.zones.find(zone => zone.id === schedule.id);
      const offsetMinutes = record.scheduleOffsetsMinutes.find(item => item.id === schedule.id).offsetMinutes;
      assert.ok(Math.abs(schedule.start - (source.start + offsetMinutes / 60)) < 1e-9);
      assert.ok(Math.abs(schedule.end - (source.end + offsetMinutes / 60)) < 1e-9);
    }
    assert.equal(record.difference.proposalPersonHours,
      Number((record.coarse.proposalPersonHours - record.reference.proposalPersonHours).toPrecision(12)));
    assert.equal(record.difference.avoidedPersonHours,
      Number((record.coarse.avoidedPersonHours - record.reference.avoidedPersonHours).toPrecision(12)));
    for (const zone of record.reference.zones) {
      assert.ok(zone.scheduledDaylightHours <= study.fixture.zones.find(item => item.id === zone.id).durationHours + 1e-10);
    }
  }
  const winter = study.summaries.find(summary => summary.date === '2026-12-21');
  assert.ok(winter.modeledOccupiedDaylightHoursRange[0] < 14);
  assert.ok(winter.maximumAbsoluteZoneDaylightHourDifference > 0);
  assert.ok(study.summaries.filter(summary => summary.date !== winter.date)
    .every(summary => summary.maximumAbsoluteZoneDaylightHourDifference === 0));
  assert.match(study.method.reference, /not truth/);
  assert.match(study.method.phaseDesign, /not random/);
});
