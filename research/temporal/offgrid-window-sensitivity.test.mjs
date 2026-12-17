import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePlans, optimizePlan } from '../../public/engine/analysis.mjs';
import { cloneScene, sampleScene } from '../../public/presets.mjs';
import { buildStudy } from './offgrid-window-sensitivity.mjs';

test('covers all predeclared off-grid phases and time resolutions', async () => {
  const study = await buildStudy();
  assert.equal(study.phaseCount, 12);
  assert.equal(study.recordCount, 60);
  assert.deepEqual(study.records.map(row => row.offsetMinutes).filter((value, index, values) =>
    values.indexOf(value) === index), Array.from({ length: 12 }, (_, index) => index * 2.5));
  assert.deepEqual(study.summaries.map(summary => summary.stepMinutes), [30, 15, 5, 1, 0.25]);
  assert.ok(study.records.every(row => row.metrics.zones.length === 3));
});

test('holds durations and spatial basis fixed and compares reference to itself', async () => {
  const study = await buildStudy();
  const referenceRows = study.records.filter(row => row.stepMinutes === 0.25);
  assert.equal(referenceRows.length, 12);
  for (const row of study.records) {
    for (const schedule of row.schedules) {
      const source = study.fixture.zones.find(zone => zone.id === schedule.id);
      assert.ok(Math.abs(schedule.start - (source.start + row.offsetMinutes / 60)) < 1e-9);
      assert.ok(Math.abs(schedule.end - (source.end + row.offsetMinutes / 60)) < 1e-9);
    }
    for (const zone of row.metrics.zones) {
      assert.equal(zone.scheduledHours, study.fixture.zones.find(item => item.id === zone.id).durationHours);
    }
    if (row.stepMinutes === 0.25) {
      assert.equal(row.deltaFromQuarterMinuteReference.avoidedPersonHours, 0);
      assert.ok(row.deltaFromQuarterMinuteReference.zones.every(zone => zone.avoidedPersonHours === 0));
    }
  }
  assert.match(study.method.spatialIntegration, /2-metre/);
  assert.match(study.method.reference, /not truth/);
});

test('recorded metrics use the declared fixed layout and actual two-metre engine sampling', async () => {
  const study = await buildStudy();
  const source = cloneScene(sampleScene);
  const optimized = optimizePlan(source, { count: 1, kind: 'sail', objective: 'fair' });
  assert.deepEqual(study.fixture.addedFacilities, optimized.objects.filter(object => object.added));
  const record = study.records.find(row => row.offsetMinutes === 7.5 && row.stepMinutes === 15);
  const scene = {
    ...source,
    objects: optimized.objects,
    zones: source.zones.map(zone => ({ ...zone, start: zone.start + 7.5 / 60, end: zone.end + 7.5 / 60 }))
  };
  const actual = comparePlans(scene, { stepMinutes: 15, cellSize: 2, grid: false });
  assert.equal(record.metrics.proposalPersonHours, Number(actual.proposal.totalPersonHours.toPrecision(12)));
  assert.equal(record.metrics.baselinePersonHours, Number(actual.baseline.totalPersonHours.toPrecision(12)));
});
