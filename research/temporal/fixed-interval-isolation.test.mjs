import assert from 'node:assert/strict';
import test from 'node:test';
import { sunPosition } from '../../public/engine/solar.mjs';
import { isolateIdealModelUpStationaryPoints } from './fixed-interval-isolation.mjs';
import { boundModelSunUp, boundModelSunUpTaylor } from './fixed-interval-trig.mjs';

test('isolates the exact-equation stationary points with strict derivative brackets', () => {
  const cases = [
    { site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' }, expected: 2 },
    { site: { latitude: 66.5479280745937, longitude: -1, utcOffset: 12, date: '2026-06-21' }, expected: 2 },
    { site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-06-21' }, expected: 0 }
  ];
  for (const { site, expected } of cases) {
    const result = isolateIdealModelUpStationaryPoints(site);
    assert.equal(result.status, 'isolated');
    assert.equal(result.complete, true);
    assert.equal(result.assurance, 'outward-rounded-ideal-real-reference');
    assert.equal(result.roots.length, expected);
    assert.deepEqual(result.unresolvedWindows, []);
    for (const root of result.roots) {
      assert.ok(root.lower <= root.hour && root.hour <= root.upper);
      assert.ok((root.upper - root.lower) * 3600 <= result.diagnostics.toleranceSeconds);
      assert.notEqual(root.lowerSign, root.upperSign);
      assert.ok(root.lowerSign !== 0 && root.upperSign !== 0);
    }
  }
});

test('certified stationary brackets locate the short polar horizon gap extremum', () => {
  const site = { latitude: 66.5479280745937, longitude: -1, utcOffset: 12, date: '2026-06-21' };
  const result = isolateIdealModelUpStationaryPoints(site);
  const candidate = result.roots.find(root => root.hour > 12 && root.hour < 13);
  assert.ok(candidate);
  assert.ok(Math.abs(candidate.hour - 12.0886153) * 3600 < 0.1);
  assert.ok(sunPosition(site, candidate.hour).up < 0);
});

test('returns unresolved status when interval or root-refinement budgets end', () => {
  const site = { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' };
  const nodeLimited = isolateIdealModelUpStationaryPoints(site, { maxNodes: 1 });
  assert.equal(nodeLimited.status, 'unresolved');
  assert.equal(nodeLimited.complete, false);
  assert.ok(nodeLimited.unresolvedWindows.length > 0);

  const rootLimited = isolateIdealModelUpStationaryPoints(site, { maxRootEvaluations: 1 });
  assert.equal(rootLimited.status, 'unresolved');
  assert.equal(rootLimited.complete, false);
  assert.ok(rootLimited.unresolvedWindows.length > 0);
  assert.ok(rootLimited.diagnostics.rootEvaluations <= rootLimited.diagnostics.maxRootEvaluations);

  for (const maxRootEvaluations of [1, 2, 3, 4, 10]) {
    const budgeted = isolateIdealModelUpStationaryPoints(site, { maxRootEvaluations });
    assert.ok(budgeted.diagnostics.rootEvaluations <= maxRootEvaluations);
  }
});

test('a zero-width window is complete only when its derivative excludes zero', () => {
  const site = { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' };
  const point = isolateIdealModelUpStationaryPoints(site, { start: 12, end: 12 });
  assert.notEqual(boundModelSunUp(site, 12).upDerivative.sign, 'contains-zero');
  assert.equal(point.status, 'no-interval');
  assert.equal(point.complete, true);
  assert.deepEqual(point.roots, []);
  assert.deepEqual(point.unresolvedWindows, []);
});

test('Taylor bounds resolve adjacent-float signs at a near-tangent horizon', () => {
  const latitude = 66.5479281745937;
  const sites = [
    { latitude, expected: 'negative' },
    { latitude: 66.54792817459371, expected: 'positive' }
  ];
  for (const { latitude: siteLatitude, expected } of sites) {
    const site = {
      latitude: siteLatitude,
      longitude: -1,
      utcOffset: 12,
      date: '2026-06-21'
    };
    const isolated = isolateIdealModelUpStationaryPoints(site, { toleranceSeconds: 1e-6 });
    const minimum = isolated.roots.find(root => root.hour > 12 && root.hour < 13);
    assert.ok(minimum);
    const direct = boundModelSunUp(site, minimum.lower, minimum.upper);
    const taylor = boundModelSunUpTaylor(site, minimum.lower, minimum.upper);
    assert.equal(direct.sign, 'contains-zero');
    assert.equal(taylor.sign, expected);
    assert.ok(BigInt(taylor.boundsFixed.lower) < BigInt(taylor.boundsFixed.upper));
  }
});

test('isolates the extremum but leaves its near-zero horizon value undecided', () => {
  const tangentNeighbor = {
    latitude: 66.5479281745937,
    longitude: -1,
    utcOffset: 12,
    date: '2026-06-21'
  };
  const result = isolateIdealModelUpStationaryPoints(tangentNeighbor, { toleranceSeconds: 0.0001 });
  assert.equal(result.status, 'isolated');
  assert.equal(result.complete, true);
  const grazingCandidate = result.roots.find(root => root.hour > 12 && root.hour < 13);
  assert.ok(grazingCandidate);
  assert.ok((grazingCandidate.upper - grazingCandidate.lower) * 3600 <= 0.0001);
  assert.equal(boundModelSunUp(tangentNeighbor, grazingCandidate.lower, grazingCandidate.upper).sign, 'contains-zero');
});
