import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStudy } from './horizon-comparison.mjs';

test('model-horizon clipping fixes the designed winter daylight-duration mismatch only', async () => {
  const study = await buildStudy();
  assert.equal(study.recordCount, 48);
  const winter = study.summaries.find(summary => summary.date === '2026-12-21');
  assert.ok(winter.productionMaximumAbsoluteDaylightHourDifference > 0.14);
  assert.ok(winter.clippedMaximumAbsoluteDaylightHourDifference < 1e-9);
  assert.ok(study.summaries.filter(summary => summary.date !== '2026-12-21')
    .every(summary => summary.productionMaximumAbsoluteDaylightHourDifference < 1e-9));
  assert.ok(study.records.every(record => record.productionDelta.zones.length === 3
    && record.clippedDelta.zones.length === 3));
  assert.match(study.method.daylightEvents, /not measured/);
  assert.match(study.method.reference, /rather than truth/);
});

test('horizon clipping does not erase within-day exposure sampling differences', async () => {
  const study = await buildStudy();
  const winter = study.summaries.find(summary => summary.date === '2026-12-21');
  assert.ok(winter.productionMeanAbsoluteProposalPersonHourDifference > 0.5);
  assert.ok(winter.clippedMeanAbsoluteProposalPersonHourDifference > 0.5);
  assert.ok(Math.abs(winter.productionMeanAbsoluteProposalPersonHourDifference
    - winter.clippedMeanAbsoluteProposalPersonHourDifference) < 1e-9);
});
