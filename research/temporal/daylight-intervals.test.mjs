import assert from 'node:assert/strict';
import test from 'node:test';
import { sunPosition } from '../../public/engine/solar.mjs';
import { daylightIntervals } from './daylight-intervals.mjs';

const equinoxSite = { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' };
const exactSetSite = { latitude: 1.5709794697841413, longitude: -179, utcOffset: 0, date: '2026-06-21' };
const exactRiseSite = { latitude: 0.7969046445184265, longitude: -180, utcOffset: 0, date: '2026-06-21' };

function daylightHours(result) {
  return result.intervals.reduce((total, interval) => total + interval.end - interval.start, 0);
}

function verifyModel(site, options = {}) {
  const { start = 0, end = 24 } = options;
  const result = daylightIntervals(site, options);
  assert.deepEqual(Object.keys(result).sort(), ['events', 'intervals', 'method', 'scanMinutes', 'toleranceSeconds']);
  assert.equal(result.scanMinutes, 1);
  assert.equal(result.toleranceSeconds, 0.01);
  assert.match(result.method, /Research only/);
  assert.match(result.method, /\|latitude\|<=60/);
  assert.match(result.method, /1-minute sign-change scan \+ bisection/);
  assert.match(result.method, /no general no-missed-root guarantee/);

  for (const [index, event] of result.events.entries()) {
    assert.deepEqual(Object.keys(event).sort(), ['direction', 'hour', 'lower', 'upper']);
    assert.ok(event.lower >= start && event.upper <= end);
    assert.ok(event.lower <= event.hour && event.hour <= event.upper);
    assert.ok((event.upper - event.lower) * 3600 <= 0.01);
    assert.equal(event.hour, event.lower + (event.upper - event.lower) / 2);
    if (index > 0) assert.ok(result.events[index - 1].upper < event.lower);
    const lowerUp = sunPosition(site, event.lower).up;
    const upperUp = sunPosition(site, event.upper).up;
    if (event.lower === event.upper) {
      assert.equal(lowerUp, 0);
    } else if (event.direction === 'rise') {
      assert.ok(lowerUp < 0 && upperUp > 0);
    } else {
      assert.equal(event.direction, 'set');
      assert.ok(lowerUp > 0 && upperUp < 0);
    }
    const before = Math.max(0, event.lower - 1 / 3600);
    const after = Math.min(24, event.upper + 1 / 3600);
    if (before < event.lower) {
      assert.equal(Math.sign(sunPosition(site, before).up), event.direction === 'rise' ? -1 : 1);
    }
    if (after > event.upper) {
      assert.equal(Math.sign(sunPosition(site, after).up), event.direction === 'rise' ? 1 : -1);
    }
  }
  for (const [index, interval] of result.intervals.entries()) {
    assert.deepEqual(Object.keys(interval).sort(), ['end', 'start']);
    assert.ok(start <= interval.start && interval.start < interval.end && interval.end <= end);
    if (index > 0) assert.ok(result.intervals[index - 1].end < interval.start);
    assert.ok(sunPosition(site, (interval.start + interval.end) / 2).up > 0);
    assert.ok(interval.start === start || result.events.some(event => event.direction === 'rise' && event.hour === interval.start));
    assert.ok(interval.end === end || result.events.some(event => event.direction === 'set' && event.hour === interval.end));
  }
  for (let sample = 0; start + (sample + 0.5) / 120 < end; sample += 1) {
    const hour = start + (sample + 0.5) / 120;
    if (result.events.some(event => event.lower <= hour && hour <= event.upper)) continue;
    const included = result.intervals.some(interval => interval.start <= hour && hour < interval.end);
    assert.equal(included, sunPosition(site, hour).up > 0, `Model sign disagrees at ${hour}, ${JSON.stringify(site)}, ${JSON.stringify(options)}`);
  }
  return result;
}

test('returns model-horizon intervals and sign-changing root brackets', () => {
  const result = verifyModel(equinoxSite);
  assert.deepEqual(result.events.map(event => event.direction), ['rise', 'set']);
  assert.deepEqual(result.intervals, [{ start: result.events[0].hour, end: result.events[1].hour }]);
});

test('covers northern and southern summer and winter within the latitude domain', () => {
  for (const latitude of [-60, -34, 31.23, 60]) {
    const site = { latitude, longitude: 121.47, utcOffset: 8 };
    const june = verifyModel({ ...site, date: '2026-06-21' });
    const december = verifyModel({ ...site, date: '2026-12-21' });
    assert.equal(daylightHours(june) > daylightHours(december), latitude > 0);
    assert.equal(june.events.length, 2);
    assert.equal(december.events.length, 2);
  }
});

test('uses model civil hours with mismatched longitude and UTC offset, including daylight across midnight', () => {
  for (const site of [
    { ...equinoxSite, longitude: 180 },
    { ...equinoxSite, longitude: -180, utcOffset: 14 },
    { ...equinoxSite, latitude: -45, longitude: 170, utcOffset: -14 },
    { ...equinoxSite, latitude: 45, longitude: -150, utcOffset: 5.75 }
  ]) verifyModel(site);
  const wrapped = verifyModel({ ...equinoxSite, longitude: 180 });
  assert.equal(wrapped.intervals.length, 2);
  assert.equal(wrapped.intervals[0].start, 0);
  assert.equal(wrapped.intervals[1].end, 24);
  assert.deepEqual(wrapped.events.map(event => event.direction), ['set', 'rise']);
});

test('clips to fractional windows, partial scan steps, and intervals shorter than a minute', () => {
  for (const site of [equinoxSite, { ...equinoxSite, latitude: -60, longitude: 170, utcOffset: -3.5 }]) {
    for (const options of [
      { start: 0.013, end: 23.987 },
      { start: 4.123, end: 8.757 },
      { start: 16.31, end: 20.79 },
      { start: 11.123, end: 13.456 },
      { start: 0, end: 0.001 },
      { start: 23.999, end: 24 },
      { start: 5.125 },
      { end: 18.753 }
    ]) verifyModel(site, options);
  }
  const rise = daylightIntervals(equinoxSite).events[0];
  const result = verifyModel(equinoxSite, { start: rise.lower - 0.1 / 3600, end: rise.upper + 0.1 / 3600 });
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].direction, 'rise');
});

test('returns empty or whole-window daylight without inventing events', () => {
  const night = verifyModel(equinoxSite, { start: 0, end: 4 });
  assert.deepEqual(night.intervals, []);
  assert.deepEqual(night.events, []);
  const day = verifyModel(equinoxSite, { start: 10.123, end: 14.567 });
  assert.deepEqual(day.intervals, [{ start: 10.123, end: 14.567 }]);
  assert.deepEqual(day.events, []);
});

test('handles exact model zero at either requested endpoint and at an interior scan sample once', () => {
  for (const [site, hour, direction] of [[exactSetSite, 6, 'set'], [exactRiseSite, 18, 'rise']]) {
    assert.equal(sunPosition(site, hour).up, 0);
    for (const options of [
      { start: hour - 0.5, end: hour },
      { start: hour, end: hour + 0.5 },
      { start: hour - 0.5, end: hour + 0.5 }
    ]) {
      const result = verifyModel(site, options);
      assert.deepEqual(result.events, [{ lower: hour, upper: hour, hour, direction }]);
      const expected = direction === 'rise'
        ? (options.end > hour ? [{ start: hour, end: options.end }] : [])
        : (options.start < hour ? [{ start: options.start, end: hour }] : []);
      assert.deepEqual(result.intervals, expected);
    }
  }
});

test('classifies exact zeros at civil-day boundaries using the available side', () => {
  const midnightSet = { ...equinoxSite, latitude: -59.45389544113123, longitude: -137, date: '2026-06-21' };
  const endSet = { ...midnightSet, latitude: -59.055939500746284, longitude: -136 };
  assert.equal(sunPosition(midnightSet, 0).up, 0);
  assert.equal(sunPosition(endSet, 24).up, 0);
  const atStart = verifyModel(midnightSet, { start: 0, end: 0.5 });
  assert.deepEqual(atStart.events, [{ lower: 0, upper: 0, hour: 0, direction: 'set' }]);
  assert.deepEqual(atStart.intervals, []);
  const atEnd = verifyModel(endSet, { start: 23.5, end: 24 });
  assert.deepEqual(atEnd.events, [{ lower: 24, upper: 24, hour: 24, direction: 'set' }]);
  assert.deepEqual(atEnd.intervals, [{ start: 23.5, end: 24 }]);
});

test('accepts validated zero-length windows as empty, even at an exact model root', () => {
  for (const [site, hour] of [[equinoxSite, 0], [equinoxSite, 12], [equinoxSite, 24], [exactSetSite, 6]]) {
    const result = daylightIntervals(site, { start: hour, end: hour });
    assert.deepEqual(result.intervals, []);
    assert.deepEqual(result.events, []);
  }
});

test('validates options and finite ordered hours without coercion or clamping', () => {
  for (const options of [null, [], 1, true, 'hours']) {
    assert.throws(() => daylightIntervals(equinoxSite, options), TypeError);
  }
  for (const options of [
    { start: -0.001 }, { end: 24.001 }, { start: 25 }, { end: -1 },
    { start: 12, end: 11 }, { start: NaN }, { end: Infinity },
    { start: '6' }, { end: null }, { start: false }
  ]) assert.throws(() => daylightIntervals(equinoxSite, options), RangeError);
  assert.throws(() => daylightIntervals(equinoxSite, { scanMinutes: 5 }), /Unknown option: scanMinutes/);
  assert.throws(() => daylightIntervals(equinoxSite, { toleranceSeconds: 1 }), /Unknown option: toleranceSeconds/);
});

test('delegates site validity to sunPosition and explicitly rejects latitudes outside the research domain', () => {
  for (const site of [
    null, {}, { ...equinoxSite, latitude: NaN }, { ...equinoxSite, latitude: 91 },
    { ...equinoxSite, longitude: 181 }, { ...equinoxSite, utcOffset: -15 },
    { ...equinoxSite, date: '2026-02-29' }, { ...equinoxSite, date: '2026-2-03' }
  ]) {
    let modelError;
    try {
      sunPosition(site, 12);
    } catch (error) {
      modelError = error;
    }
    assert.ok(modelError);
    assert.throws(() => daylightIntervals(site, { start: 12, end: 12 }), {
      name: modelError.name,
      message: modelError.message
    });
  }
  for (const latitude of [-90, -60.000001, 60.000001, 90]) {
    assert.throws(() => daylightIntervals({ ...equinoxSite, latitude }), /Research domain.*60/);
    assert.throws(() => daylightIntervals({ ...equinoxSite, latitude }, { start: 12, end: 12 }), /Research domain.*60/);
  }
  verifyModel({ ...equinoxSite, date: '2028-02-29' });
});

test('does not mutate inputs and returns detached deterministic results', () => {
  const site = Object.freeze({ ...equinoxSite });
  const options = Object.freeze({ start: 4.123, end: 20.456 });
  const originalSite = { ...site };
  const originalOptions = { ...options };
  const first = daylightIntervals(site, options);
  const second = daylightIntervals(site, options);
  assert.deepEqual(first, second);
  first.intervals[0].start = -1;
  first.events[0].lower = -1;
  assert.deepEqual(daylightIntervals(site, options), second);
  assert.deepEqual(site, originalSite);
  assert.deepEqual(options, originalOptions);
});
