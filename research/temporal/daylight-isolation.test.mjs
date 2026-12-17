import assert from 'node:assert/strict';
import test from 'node:test';
import { sunPosition } from '../../public/engine/solar.mjs';
import { daylightIntervalsByExtrema, modelUpDerivative } from './daylight-extrema.mjs';
import {
  isolateUpStationaryPoints,
  modelUpSecondDerivative,
  modelUpThirdDerivativeBound
} from './daylight-isolation.mjs';

const latitudes = [-90, -89.999, -66.55, -60, -31.23, 0, 31.23, 60, 66.547928, 66.5479281745937, 89.999, 90];
const dates = ['2026-03-20', '2026-06-21', '2026-09-22', '2026-12-21'];
const clocks = [
  { longitude: 0, utcOffset: 0 },
  { longitude: -1, utcOffset: 12 },
  { longitude: 180, utcOffset: -14 },
  { longitude: 121.47, utcOffset: 8 }
];

test('analytic second derivative tracks the first-derivative model numerically', () => {
  let maximumError = 0;
  for (const latitude of [-90, -66.55, -31.23, 0, 31.23, 66.547928, 90]) {
    for (const date of dates) {
      for (const clock of clocks) {
        const site = { latitude, date, ...clock };
        for (const hour of [0.001, 5.123, 12, 12.345, 18.999, 23.999]) {
          const delta = 0.5 / 3600;
          const numerical = (modelUpDerivative(site, hour + delta) - modelUpDerivative(site, hour - delta)) / (2 * delta);
          const analytical = modelUpSecondDerivative(site, hour);
          maximumError = Math.max(maximumError, Math.abs(numerical - analytical));
        }
      }
    }
  }
  assert.ok(maximumError < 1e-8, `Maximum second-derivative difference was ${maximumError}`);
});

test('latitude-dependent third-derivative envelope bounds sampled curvature changes', () => {
  const latitudeSamples = [-90, -89.999, -66.55, -31.23, 0, 31.23, 66.55, 89.999, 90];
  let checked = 0;
  for (const latitude of latitudeSamples) {
    const bound = modelUpThirdDerivativeBound(latitude);
    assert.ok(bound > 0 && Number.isFinite(bound));
    for (const date of dates) {
      for (const clock of clocks) {
        const site = { latitude, date, ...clock };
        for (let start = 0; start < 24; start += 2) {
          const end = Math.min(24, start + 0.25);
          const midpoint = (start + end) / 2;
          const radius = (end - start) / 2;
          const centerCurvature = modelUpSecondDerivative(site, midpoint);
          const upperBound = Math.abs(centerCurvature) + bound * radius + 2e-12;
          for (let sample = 0; sample <= 8; sample += 1) {
            const hour = start + (end - start) * sample / 8;
            assert.ok(Math.abs(modelUpSecondDerivative(site, hour)) <= upperBound,
              `Curvature bound failed for ${JSON.stringify(site)} at ${hour}`);
            checked += 1;
          }
        }
      }
    }
  }
  assert.equal(checked, latitudeSamples.length * dates.length * clocks.length * 12 * 9);
});

test('isolates extrema across the designed latitude-season-clock matrix', () => {
  let scenarioCount = 0;
  let maximumNodes = 0;
  let maximumRootDifferenceSeconds = 0;
  for (const latitude of latitudes) {
    for (const date of dates) {
      for (const clock of clocks) {
        const site = { latitude, date, ...clock };
        const isolated = isolateUpStationaryPoints(site);
        assert.equal(isolated.status, 'no-unresolved-windows-floating-point');
        assert.equal(isolated.assurance, 'floating-point-coefficient-envelope');
        assert.equal(isolated.complete, false);
        assert.deepEqual(isolated.unresolvedWindows, []);
        const scan = daylightIntervalsByExtrema(site);
        assert.equal(isolated.stationaryPoints.length, scan.stationaryPoints.length);
        for (let index = 0; index < isolated.stationaryPoints.length; index += 1) {
          const root = isolated.stationaryPoints[index];
          assert.ok(root.lower <= root.hour && root.hour <= root.upper);
          assert.ok((root.upper - root.lower) * 3600 <= isolated.diagnostics.toleranceSeconds + 1e-9);
          assert.ok(Math.abs(modelUpDerivative(site, root.hour)) < 1e-8);
          const differenceSeconds = Math.abs(root.hour - scan.stationaryPoints[index]) * 3600;
          maximumRootDifferenceSeconds = Math.max(maximumRootDifferenceSeconds, differenceSeconds);
          assert.ok(differenceSeconds <= 0.01);
        }
        maximumNodes = Math.max(maximumNodes, isolated.diagnostics.intervalNodesVisited);
        scenarioCount += 1;
      }
    }
  }
  assert.equal(scenarioCount, latitudes.length * dates.length * clocks.length);
  assert.ok(maximumNodes < 100);
  assert.ok(maximumRootDifferenceSeconds < 0.01);
});

test('recovers the extremum behind a sub-three-second polar horizon gap', () => {
  const site = {
    latitude: 66.5479280745937,
    longitude: -1,
    utcOffset: 12,
    date: '2026-06-21'
  };
  const isolated = isolateUpStationaryPoints(site);
  const middayExtremum = isolated.stationaryPoints.find(root => root.hour > 12 && root.hour < 13);
  assert.ok(middayExtremum);
  assert.ok(sunPosition(site, middayExtremum.hour).up < 0);
  assert.ok(Math.abs(middayExtremum.hour - 12.0886154) * 3600 < 0.1);
});

test('surfaces a node budget limit instead of claiming an unresolved interval is isolated', () => {
  const site = { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' };
  const result = isolateUpStationaryPoints(site, { maxNodes: 1 });
  assert.equal(result.status, 'node-limit');
  assert.equal(result.complete, false);
  assert.ok(result.unresolvedWindows.length > 0);
  assert.equal(result.diagnostics.intervalNodesVisited, 1);
  assert.equal(result.diagnostics.bisectionEvaluations, 0);
  assert.match(result.diagnostics.budgetScope, /counted separately/);
});

test('validates research options and latitude-specific bounds', () => {
  const site = { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' };
  for (const options of [null, [], { unsupported: true }, { toleranceSeconds: 0 }, { maxNodes: 1.5 }]) {
    assert.throws(() => isolateUpStationaryPoints(site, options));
  }
  for (const latitude of [-90, -60, 0, 60, 90]) {
    assert.ok(modelUpThirdDerivativeBound(latitude) > 0);
  }
  for (const latitude of [-90.01, 90.01, NaN]) {
    assert.throws(() => modelUpThirdDerivativeBound(latitude));
  }
});
