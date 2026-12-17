import assert from 'node:assert/strict';
import test from 'node:test';
import { sunPosition } from '../../public/engine/solar.mjs';
import { daylightIntervals } from './daylight-intervals.mjs';
import { daylightIntervalsByExtrema } from './daylight-extrema.mjs';

const fixed = { longitude: -1, utcOffset: 12, date: '2026-06-21' };

function minimumAroundLocalNoon(latitude) {
  const site = { ...fixed, latitude };
  let low = 11;
  let high = 13;
  for (let iteration = 0; iteration < 80; iteration += 1) {
    const first = low + (high - low) / 3;
    const second = high - (high - low) / 3;
    if (sunPosition(site, first).up < sunPosition(site, second).up) high = second;
    else low = first;
  }
  const hour = (low + high) / 2;
  return { hour, up: sunPosition(site, hour).up };
}

function tangentLatitude() {
  let low = 66.4;
  let high = 66.7;
  for (let iteration = 0; iteration < 60; iteration += 1) {
    const latitude = (low + high) / 2;
    if (minimumAroundLocalNoon(latitude).up > 0) high = latitude;
    else low = latitude;
  }
  return (low + high) / 2;
}

function root(site, low, high) {
  let lowUp = sunPosition(site, low).up;
  assert.notEqual(Math.sign(lowUp), Math.sign(sunPosition(site, high).up));
  for (let iteration = 0; iteration < 60; iteration += 1) {
    const middle = (low + high) / 2;
    const middleUp = sunPosition(site, middle).up;
    if (Math.sign(middleUp) === Math.sign(lowUp)) {
      low = middle;
      lowUp = middleUp;
    } else high = middle;
  }
  return (low + high) / 2;
}

test('one-minute sign-change sampling misses a 2.7-second modeled polar-night gap', () => {
  const criticalLatitude = tangentLatitude();
  const site = { ...fixed, latitude: criticalLatitude - 1e-7 };
  const minimum = minimumAroundLocalNoon(site.latitude);
  assert.ok(minimum.up < 0);

  const sunrise = root(site, minimum.hour - 0.1, minimum.hour);
  const sunset = root(site, minimum.hour, minimum.hour + 0.1);
  const gapSeconds = (sunset - sunrise) * 3600;
  assert.ok(gapSeconds > 0 && gapSeconds < 3);

  let signChanges = 0;
  for (let minute = 1; minute <= 1440; minute += 1) {
    const before = sunPosition(site, (minute - 1) / 60).up;
    const after = sunPosition(site, minute / 60).up;
    if (Math.sign(before) !== Math.sign(after)) signChanges += 1;
  }
  assert.equal(signChanges, 0);
  assert.ok(sunPosition(site, Math.floor(sunrise * 60) / 60).up > 0);
  assert.ok(sunPosition(site, (Math.floor(sunset * 60) + 1) / 60).up > 0);
  assert.throws(() => daylightIntervals(site), /latitude.*60/);

  const recovered = daylightIntervalsByExtrema(site);
  assert.deepEqual(recovered.events.map(event => event.direction), ['set', 'rise']);
  assert.equal(recovered.intervals.length, 2);
  assert.ok(Math.abs(recovered.intervals[0].end - sunrise) * 3600 <= 0.01);
  assert.ok(Math.abs(recovered.intervals[1].start - sunset) * 3600 <= 0.01);
  assert.ok(Math.abs((recovered.intervals[1].start - recovered.intervals[0].end) * 3600 - gapSeconds) < 0.01);
});
