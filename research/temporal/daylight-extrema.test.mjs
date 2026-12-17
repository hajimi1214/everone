import assert from 'node:assert/strict';
import test from 'node:test';
import { sunPosition } from '../../public/engine/solar.mjs';
import { daylightIntervals } from './daylight-intervals.mjs';
import { daylightIntervalsByExtrema, modelUpDerivative } from './daylight-extrema.mjs';

const latitudes = [-90, -89.999, -66.55, -60, -31.23, 0, 31.23, 60, 66.547928, 89.999, 90];
const dates = ['2026-03-20', '2026-06-21', '2026-09-22', '2026-12-21'];
const clocks = [
  { longitude: 0, utcOffset: 0 },
  { longitude: -1, utcOffset: 12 },
  { longitude: 180, utcOffset: -14 },
  { longitude: 121.47, utcOffset: 8 }
];

function assertResult(site, result, start, end) {
  assert.equal(result.status, 'unverified-candidate-scan');
  assert.equal(result.assurance, 'floating-point-research-only');
  assert.equal(result.complete, false);
  assert.equal(result.toleranceSeconds, 0.0001);
  assert.match(result.method, /no guarantee of finding every extremum or event/);
  assert.match(result.method, /not measured sunrise\/sunset/);
  for (const [index, event] of result.events.entries()) {
    assert.ok(start <= event.lower && event.lower <= event.hour);
    assert.ok(event.hour <= event.upper && event.upper <= end);
    assert.ok((event.upper - event.lower) * 3600 <= result.toleranceSeconds + 1e-9);
    assert.ok(Math.abs(sunPosition(site, event.hour).up) < 1e-5);
    if (event.lower < event.upper) {
      assert.notEqual(Math.sign(sunPosition(site, event.lower).up), Math.sign(sunPosition(site, event.upper).up));
    }
    if (index > 0) assert.ok(result.events[index - 1].hour < event.hour);
  }
  for (const [index, interval] of result.intervals.entries()) {
    assert.ok(start <= interval.start && interval.start < interval.end && interval.end <= end);
    assert.ok(sunPosition(site, (interval.start + interval.end) / 2).up > 0);
    if (index > 0) assert.ok(result.intervals[index - 1].end <= interval.start);
  }
  for (let second = 15; start + (second + 0.5) / 3600 < end; second += 30) {
    const hour = start + (second + 0.5) / 3600;
    if (result.events.some(event => Math.abs(hour - event.hour) * 3600 < 2)) continue;
    const expected = sunPosition(site, hour).up > 0;
    const actual = result.intervals.some(interval => interval.start <= hour && hour < interval.end);
    assert.equal(actual, expected, `Model horizon mismatch for ${JSON.stringify(site)} at ${hour}`);
  }
}

test('handles full supported latitudes across seasons and civil-clock offsets', () => {
  let scenarios = 0;
  for (const latitude of latitudes) {
    for (const date of dates) {
      for (const clock of clocks) {
        const site = { latitude, date, ...clock };
        const result = daylightIntervalsByExtrema(site);
        assertResult(site, result, 0, 24);
        scenarios += 1;
      }
    }
  }
  assert.equal(scenarios, latitudes.length * dates.length * clocks.length);
});

test('clips fractional civil windows and handles polar day and night', () => {
  const cases = [
    { site: { latitude: 46, longitude: 172, utcOffset: -14, date: '2026-06-21' }, start: 3.125, end: 20.875 },
    { site: { latitude: -48, longitude: -170, utcOffset: 13.75, date: '2026-12-21' }, start: 5.125, end: 22.75 },
    { site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-06-21' }, start: 6.25, end: 18.75 },
    { site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' }, start: 6.25, end: 18.75 }
  ];
  for (const { site, start, end } of cases) {
    assertResult(site, daylightIntervalsByExtrema(site, { start, end }), start, end);
  }
});

test('agrees with sign-change bracketing within the existing restricted latitude domain', () => {
  for (const latitude of [-60, -45, 0, 45, 60]) {
    for (const date of dates) {
      const site = { latitude, date, longitude: 121.47, utcOffset: 8 };
      const original = daylightIntervals(site);
      const extrema = daylightIntervalsByExtrema(site);
      assert.equal(extrema.events.length, original.events.length);
      assert.equal(extrema.intervals.length, original.intervals.length);
      for (let index = 0; index < original.events.length; index += 1) {
        assert.equal(extrema.events[index].direction, original.events[index].direction);
        assert.ok(Math.abs(extrema.events[index].hour - original.events[index].hour) * 3600 <= 0.01);
      }
      for (let index = 0; index < original.intervals.length; index += 1) {
        assert.ok(Math.abs(extrema.intervals[index].start - original.intervals[index].start) * 3600 <= 0.01);
        assert.ok(Math.abs(extrema.intervals[index].end - original.intervals[index].end) * 3600 <= 0.01);
      }
    }
  }
});

test('retains an extremum within a small fraction of a one-minute scan interval', () => {
  const site = {
    latitude: 66.5479,
    longitude: 0.32901647806962486,
    utcOffset: 12,
    date: '2026-06-21'
  };
  const result = daylightIntervalsByExtrema(site);
  assert.ok(result.stationaryPoints.some(hour => Math.abs(hour - 12) * 3600 <= result.toleranceSeconds));
  assert.deepEqual(result.events.map(event => event.direction), ['set', 'rise']);
  assert.ok(result.events[0].hour < 12 && result.events[1].hour > 12);
});

test('reports exact horizon events at either clipped-window endpoint', () => {
  const exactSet = {
    latitude: 1.5709794697841413,
    longitude: -179,
    utcOffset: 0,
    date: '2026-06-21'
  };
  const exactRise = {
    latitude: 0.7969046445184265,
    longitude: -180,
    utcOffset: 0,
    date: '2026-06-21'
  };
  for (const [site, hour, direction] of [[exactSet, 6, 'set'], [exactRise, 18, 'rise']]) {
    assert.equal(sunPosition(site, hour).up, 0);
    const atStart = daylightIntervalsByExtrema(site, { start: hour, end: hour + 0.5 });
    assert.deepEqual(atStart.events, [{ lower: hour, upper: hour, hour, direction }]);
    assert.deepEqual(atStart.intervals, direction === 'rise' ? [{ start: hour, end: hour + 0.5 }] : []);
    const atEnd = daylightIntervalsByExtrema(site, { start: hour - 0.5, end: hour });
    assert.deepEqual(atEnd.events, [{ lower: hour, upper: hour, hour, direction }]);
    assert.deepEqual(atEnd.intervals, direction === 'set' ? [{ start: hour - 0.5, end: hour }] : []);
  }
});

test('marks a near-tangent clipped endpoint as uncertain when floating up is not exactly zero', () => {
  const site = {
    latitude: 66.5479281745937,
    longitude: -1,
    utcOffset: 12,
    date: '2026-06-21'
  };
  const full = daylightIntervalsByExtrema(site);
  const candidateHour = full.grazingCandidates[0]?.hour;
  assert.ok(Number.isFinite(candidateHour));
  const clipped = daylightIntervalsByExtrema(site, { start: candidateHour, end: candidateHour + 0.5 });
  assert.ok(Math.abs(sunPosition(site, candidateHour).up) <= clipped.grazingCandidateUpThreshold);
  assert.equal(clipped.grazingCandidates.length, 1);
  assert.ok(clipped.grazingCandidates.some(candidate => candidate.hour === candidateHour));
  assert.equal(clipped.events.some(event => event.hour === candidateHour), false);
});

test('reports a near-zero extremum as a grazing candidate instead of deciding tangency', () => {
  const base = { longitude: -1, utcOffset: 12, date: '2026-06-21' };
  const candidate = daylightIntervalsByExtrema({ ...base, latitude: 66.5479281745937 });
  assert.equal(candidate.grazingCandidates.length, 1);
  assert.ok(Math.abs(candidate.grazingCandidates[0].up) <= candidate.grazingCandidateUpThreshold);
  assert.ok(candidate.events.length === 0 || candidate.events.length === 2);
  if (candidate.events.length === 2) {
    assert.deepEqual(candidate.events.map(event => event.direction), ['set', 'rise']);
    assert.ok((candidate.events[1].hour - candidate.events[0].hour) * 3600 < 0.01);
  }

  const low = daylightIntervalsByExtrema({ ...base, latitude: 66.5479280745937 });
  assert.equal(low.events.length, 2);
  assert.equal(low.grazingCandidates.length, 0);

  const high = daylightIntervalsByExtrema({ ...base, latitude: 66.5479282745937 });
  assert.equal(high.events.length, 0);
  assert.equal(high.grazingCandidates.length, 0);

  const millisecondGap = daylightIntervalsByExtrema({
    ...base,
    latitude: 66.5479281745937 - 30 * Number.EPSILON * 66.5479281745937
  });
  assert.equal(millisecondGap.events.length, 2);
  assert.ok((millisecondGap.events[1].hour - millisecondGap.events[0].hour) * 3600 > 0.001);
  assert.ok((millisecondGap.events[1].hour - millisecondGap.events[0].hour) * 3600 < 0.01);
  assert.ok(millisecondGap.grazingCandidates.length > 0);
});

test('analytic derivative matches the current model up component over civil phases', () => {
  let maximumError = 0;
  for (const latitude of [-90, -66.55, -31.23, 0, 31.23, 66.547928, 90]) {
    for (const date of dates) {
      for (const clock of clocks) {
        const site = { latitude, date, ...clock };
        for (const hour of [0.001, 5.123, 12, 12.345, 23.999]) {
          const delta = 0.5 / 3600;
          const numerical = (sunPosition(site, hour + delta).up - sunPosition(site, hour - delta).up) / (2 * delta);
          const analytical = modelUpDerivative(site, hour);
          maximumError = Math.max(maximumError, Math.abs(numerical - analytical));
        }
      }
    }
  }
  assert.ok(maximumError < 1e-9, `Maximum derivative difference was ${maximumError}`);
});
