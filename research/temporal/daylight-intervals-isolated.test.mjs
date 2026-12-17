import assert from 'node:assert/strict';
import test from 'node:test';
import { sunPosition } from '../../public/engine/solar.mjs';
import { daylightIntervalsByExtrema } from './daylight-extrema.mjs';
import { daylightIntervalsByIsolation } from './daylight-intervals-isolated.mjs';

const latitudes = [-90, -89.999, -66.55, -60, -31.23, 0, 31.23, 60, 66.547928, 66.5479281745937, 89.999, 90];
const dates = ['2026-03-20', '2026-06-21', '2026-09-22', '2026-12-21'];
const clocks = [
  { longitude: 0, utcOffset: 0 },
  { longitude: -1, utcOffset: 12 },
  { longitude: 180, utcOffset: -14 },
  { longitude: 121.47, utcOffset: 8 }
];

test('isolated intervals agree with sampled candidates and dense model-sign checkpoints', () => {
  let scenarioCount = 0;
  let checkpointCount = 0;
  let maximumEventDifferenceSeconds = 0;
  for (const latitude of latitudes) {
    for (const date of dates) {
      for (const clock of clocks) {
        const site = { latitude, date, ...clock };
        const isolated = daylightIntervalsByIsolation(site);
        const sampled = daylightIntervalsByExtrema(site);
        assert.ok(['candidate-intervals', 'grazing-uncertain'].includes(isolated.status));
        assert.equal(isolated.complete, false);
        assert.deepEqual(isolated.unresolvedWindows, []);
        if (isolated.grazingCandidates.length > 0) assert.deepEqual(isolated.intervals, []);
        if (isolated.events.length !== sampled.events.length) {
          assert.ok(isolated.grazingCandidates.length > 0 || sampled.grazingCandidates.length > 0,
            `Unexplained event-count difference for ${JSON.stringify(site)}`);
        } else {
          for (let index = 0; index < isolated.events.length; index += 1) {
            assert.equal(isolated.events[index].direction, sampled.events[index].direction);
            const differenceSeconds = Math.abs(isolated.events[index].hour - sampled.events[index].hour) * 3600;
            maximumEventDifferenceSeconds = Math.max(maximumEventDifferenceSeconds, differenceSeconds);
            assert.ok(differenceSeconds <= 0.01);
          }
        }
        for (let second = 15; second < 86400; second += 30) {
          const hour = second / 3600;
          if (isolated.events.some(event => Math.abs(hour - event.hour) * 3600 < 2)) continue;
          if (isolated.grazingCandidates.some(candidate => Math.abs(hour - candidate.hour) * 3600 < 2)) continue;
          const expected = sunPosition(site, hour).up > 0;
          const candidateIntervals = isolated.grazingCandidates.length > 0
            ? isolated.candidateIntervals : isolated.intervals;
          const actual = candidateIntervals.some(interval => interval.start <= hour && hour < interval.end);
          assert.equal(actual, expected, `Model interval mismatch at ${JSON.stringify(site)}, ${hour}`);
          checkpointCount += 1;
        }
        scenarioCount += 1;
      }
    }
  }
  assert.equal(scenarioCount, latitudes.length * dates.length * clocks.length);
  assert.ok(checkpointCount > 400_000);
  assert.ok(maximumEventDifferenceSeconds < 0.01);
});

test('recovers the deliberately missed narrow polar horizon gap', () => {
  const site = {
    latitude: 66.5479280745937,
    longitude: -1,
    utcOffset: 12,
    date: '2026-06-21'
  };
  const result = daylightIntervalsByIsolation(site);
  assert.deepEqual(result.events.map(event => event.direction), ['set', 'rise']);
  const gapSeconds = (result.events[1].hour - result.events[0].hour) * 3600;
  assert.ok(gapSeconds > 2.68 && gapSeconds < 2.70);
  assert.equal(result.intervals.length, 2);
  assert.equal(result.grazingCandidates.length, 0);
});

test('retains exact rise/set events at clipped civil-window endpoints', () => {
  const cases = [
    { site: { latitude: 1.5709794697841413, longitude: -179, utcOffset: 0, date: '2026-06-21' }, hour: 6, direction: 'set' },
    { site: { latitude: 0.7969046445184265, longitude: -180, utcOffset: 0, date: '2026-06-21' }, hour: 18, direction: 'rise' }
  ];
  for (const { site, hour, direction } of cases) {
    assert.equal(sunPosition(site, hour).up, 0);
    const from = daylightIntervalsByIsolation(site, { start: hour, end: hour + 0.5 });
    const to = daylightIntervalsByIsolation(site, { start: hour - 0.5, end: hour });
    assert.deepEqual(from.events, [{ lower: hour, upper: hour, hour, direction }]);
    assert.deepEqual(to.events, [{ lower: hour, upper: hour, hour, direction }]);
  }
});

test('preserves grazing ambiguity and explicit node-limit status', () => {
  const tangent = { latitude: 66.5479281745937, longitude: -1, utcOffset: 12, date: '2026-06-21' };
  const nearTangent = daylightIntervalsByIsolation(tangent);
  assert.equal(nearTangent.status, 'grazing-uncertain');
  assert.ok(nearTangent.grazingCandidates.length > 0);
  assert.ok(nearTangent.events.length <= 2);
  assert.deepEqual(nearTangent.intervals, []);
  assert.ok(nearTangent.candidateIntervals.length > 0);
  assert.equal(nearTangent.complete, false);

  const limited = daylightIntervalsByIsolation({ latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    { maxNodes: 1 });
  assert.equal(limited.status, 'unresolved-stationary-isolation');
  assert.ok(limited.unresolvedWindows.length > 0);
  assert.deepEqual(limited.intervals, []);
  assert.deepEqual(limited.events, []);

  const closePair = daylightIntervalsByIsolation({
    latitude: 66.5479281745937 - 30 * Number.EPSILON * 66.5479281745937,
    longitude: -1,
    utcOffset: 12,
    date: '2026-06-21'
  }, { toleranceSeconds: 0.01 });
  assert.ok(['grazing-uncertain', 'unresolved-event-spacing'].includes(closePair.status));
  assert.deepEqual(closePair.intervals, []);

  const polarSite = { latitude: 66.5479280745937, longitude: -1, utcOffset: 12, date: '2026-06-21' };
  for (const toleranceSeconds of [10, 30]) {
    assert.throws(() => daylightIntervalsByIsolation(polarSite, { toleranceSeconds }),
      /Interval event tolerance must be between/);
  }
});

test('validates windows and forwards analysis-budget options', () => {
  const site = { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' };
  const empty = daylightIntervalsByIsolation(site, { start: 12, end: 12 });
  assert.equal(empty.status, 'no-interval');
  assert.deepEqual(empty.intervals, []);
  assert.throws(() => daylightIntervalsByIsolation(site, { start: -1 }), RangeError);
  assert.throws(() => daylightIntervalsByIsolation(site, { end: 25 }), RangeError);
  assert.throws(() => daylightIntervalsByIsolation(site, { toleranceSeconds: 0 }), RangeError);
  assert.throws(() => daylightIntervalsByIsolation(site, { toleranceSeconds: 10 }), RangeError);
  assert.throws(() => daylightIntervalsByIsolation(site, { toleranceSeconds: 30 }), RangeError);
  assert.throws(() => daylightIntervalsByIsolation(site, { maxNodes: 1.5 }), RangeError);
});
