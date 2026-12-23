import assert from 'node:assert/strict';
import test from 'node:test';
import { apparentSpeedWitness, arrivalWindow, echoPoint, simulateRing } from '../public/oneflash/engine.mjs';

const DAYS_PER_YEAR = 365.25;
const ARCSECONDS_PER_RADIAN = 180 * 3600 / Math.PI;

function assertClose(actual, expected, absoluteTolerance = 1e-10, relativeTolerance = 1e-12) {
  assert.ok(Number.isFinite(actual), `expected a finite number, received ${actual}`);
  const tolerance = Math.max(absoluteTolerance, Math.abs(expected) * relativeTolerance);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected} by more than ${tolerance}`);
}

function cartesianReference({ inclinationDeg, phaseRad, radiusLy, distanceLy }) {
  const inclinationRad = inclinationDeg * Math.PI / 180;
  const xLy = radiusLy * Math.cos(phaseRad);
  const yLy = radiusLy * Math.sin(phaseRad);
  const observerYLy = distanceLy * Math.sin(inclinationRad);
  const observerZLy = distanceLy * Math.cos(inclinationRad);
  const pathLy = Math.hypot(xLy, yLy - observerYLy, observerZLy);
  return {
    xLy, yLy, zLy: 0, pathLy,
    projectedXLy: xLy,
    projectedYLy: yLy * Math.cos(inclinationRad),
    arrivalDelayDays: (Math.hypot(xLy, yLy) + pathLy - distanceLy) * DAYS_PER_YEAR
  };
}

function nearSideReferenceDays(inclinationDeg, radiusLy, distanceLy) {
  const offsetRad = (90 - inclinationDeg) * Math.PI / 180;
  const sourceExcessLy = 2 * radiusLy * Math.sin(offsetRad / 2) ** 2;
  const transverseLy = radiusLy * Math.sin(offsetRad);
  const axialLy = distanceLy - radiusLy * Math.cos(offsetRad);
  const pathLy = Math.hypot(axialLy, transverseLy);
  const observerExcessLy = transverseLy * (transverseLy / (pathLy + axialLy));
  return (sourceExcessLy + observerExcessLy) * DAYS_PER_YEAR;
}

test('finite-distance paths agree with independent Cartesian observer-to-dust distances', () => {
  for (const geometry of [
    { radiusLy: 0.5, distanceLy: 0.75 },
    { radiusLy: 0.5, distanceLy: 2 },
    { radiusLy: 3, distanceLy: 4 }
  ]) {
    for (const inclinationDeg of [0, 17, 60, 90]) {
      for (const phaseRad of [0, Math.PI / 6, Math.PI / 3, Math.PI / 2, Math.PI, 3 * Math.PI / 2, -Math.PI / 3]) {
        const options = { ...geometry, inclinationDeg, phaseRad };
        const expected = cartesianReference(options);
        const point = echoPoint(options);
        for (const field of Object.keys(expected)) assertClose(point[field], expected[field]);
      }
    }
  }
});

test('a three-four-five optical path distinguishes finite geometry from the far-field approximation', () => {
  const point = echoPoint({ inclinationDeg: 0, phaseRad: 0, radiusLy: 3, distanceLy: 4 });
  assert.equal(point.pathLy, 5);
  assert.equal(point.arrivalDelayDays, 4 * DAYS_PER_YEAR);
  assert.notEqual(point.arrivalDelayDays, 3 * DAYS_PER_YEAR);
});

test('changing the observer inclination leaves every dust point in the same stationary plane', () => {
  for (const phaseRad of [0, Math.PI / 6, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
    const faceOn = echoPoint({ inclinationDeg: 0, phaseRad });
    for (const inclinationDeg of [30, 60, 90]) {
      const point = echoPoint({ inclinationDeg, phaseRad });
      assert.equal(point.xLy, faceOn.xLy);
      assert.equal(point.yLy, faceOn.yLy);
      assert.equal(point.zLy, 0);
      assertClose(Math.hypot(point.xLy, point.yLy, point.zLy), 0.5);
      assert.equal(point.projectedXLy, point.xLy);
      assertClose(point.projectedYLy, point.yLy * Math.cos(inclinationDeg * Math.PI / 180));
    }
  }
});

test('projected angles use the stated small-angle arcsecond scale and signed sky coordinates', () => {
  const horizontal = echoPoint({ inclinationDeg: 60, phaseRad: 0 });
  const near = echoPoint({ inclinationDeg: 60, phaseRad: Math.PI / 2 });
  const far = echoPoint({ inclinationDeg: 60, phaseRad: 3 * Math.PI / 2 });
  const halfLightYearArcsec = 0.5 / 168_000 * ARCSECONDS_PER_RADIAN;
  assertClose(horizontal.xArcsec, halfLightYearArcsec);
  assertClose(horizontal.yArcsec, 0);
  assertClose(near.yArcsec, halfLightYearArcsec / 2);
  assertClose(far.yArcsec, -halfLightYearArcsec / 2);
  assert.ok(near.yArcsec > 0);
  assert.ok(far.yArcsec < 0);
  const edgeOn = echoPoint({ inclinationDeg: 90, phaseRad: Math.PI / 2 });
  assertClose(edgeOn.projectedYLy, 0);
  assertClose(edgeOn.yArcsec, 0);
});

test('phase periodicity preserves position, projection, path and arrival time', () => {
  const options = { inclinationDeg: 37, phaseRad: Math.PI / 3, radiusLy: 0.5, distanceLy: 2 };
  const expected = echoPoint(options);
  for (const turns of [-2, -1, 1, 2]) {
    const point = echoPoint({ ...options, phaseRad: options.phaseRad + turns * 2 * Math.PI });
    for (const field of ['xLy', 'yLy', 'zLy', 'projectedXLy', 'projectedYLy', 'xArcsec', 'yArcsec', 'pathLy', 'arrivalDelayDays']) {
      assertClose(point[field], expected[field]);
    }
  }
});

test('the default ring has 96 distinct samples and face-on points all arrive together', () => {
  const ring = simulateRing();
  assert.equal(ring.points.length, 96);
  assert.equal(new Set(ring.points).size, 96);
  const firstDelayDays = ring.points[0].arrivalDelayDays;
  assert.ok(firstDelayDays > 0.5 * DAYS_PER_YEAR);
  for (const point of ring.points) {
    assert.equal(point.pathLy, ring.points[0].pathLy);
    assert.equal(point.arrivalDelayDays, firstDelayDays);
  }
  assert.equal(ring.arrival.earliestDays, firstDelayDays);
  assert.equal(ring.arrival.latestDays, firstDelayDays);
  assert.equal(ring.arrival.spanDays, 0);
  const nearby = simulateRing({ inclinationDeg: 0, radiusLy: 3, distanceLy: 4, segments: 12 });
  assert.deepEqual(nearby.arrival, { earliestDays: 1461, latestDays: 1461, spanDays: 0 });
});

test('sampled arrivals and their extrema agree with independent geometry, including an odd sample count', () => {
  for (const segments of [5, 12, 96]) {
    const options = { inclinationDeg: 60, radiusLy: 0.5, distanceLy: 2, segments };
    const ring = simulateRing(options);
    assert.equal(ring.points.length, segments);
    const expectedDelays = [];
    for (let index = 0; index < segments; index += 1) {
      const expected = cartesianReference({ ...options, phaseRad: index * 2 * Math.PI / segments });
      const point = ring.points[index];
      assertClose(point.xLy, expected.xLy);
      assertClose(point.yLy, expected.yLy);
      assertClose(point.arrivalDelayDays, expected.arrivalDelayDays);
      expectedDelays.push(expected.arrivalDelayDays);
    }
    const earliestDays = Math.min(...expectedDelays);
    const latestDays = Math.max(...expectedDelays);
    assertClose(ring.arrival.earliestDays, earliestDays);
    assertClose(ring.arrival.latestDays, latestDays);
    assertClose(ring.arrival.spanDays, latestDays - earliestDays);
  }
});

test('the sixty-degree witness gives 24.47 and 45.66 days with an apparent chord speed of 4.35 c', () => {
  const witness = apparentSpeedWitness();
  const first = echoPoint({ inclinationDeg: 60, phaseRad: Math.PI / 2 });
  const second = echoPoint({ inclinationDeg: 60, phaseRad: Math.PI / 3 });
  assert.equal(first.arrivalDelayDays.toFixed(2), '24.47');
  assert.equal(second.arrivalDelayDays.toFixed(2), '45.66');
  assert.equal(witness.apparentSpeedC.toFixed(2), '4.35');
  const projectedDistanceLy = Math.hypot(1 / 4, 1 / 4 - Math.sqrt(3) / 8);
  const expectedFirstDays = nearSideReferenceDays(60, 0.5, 168_000);
  const secondAxialLy = 168_000 - 3 / 8;
  const expectedSecondDays = (1 / 8 + (7 / 64)
    / (Math.hypot(secondAxialLy, Math.sqrt(7) / 8) + secondAxialLy)) * DAYS_PER_YEAR;
  assertClose(first.arrivalDelayDays, expectedFirstDays);
  assertClose(second.arrivalDelayDays, expectedSecondDays);
  assertClose(witness.projectedDistanceLy, projectedDistanceLy);
  assertClose(witness.arrivalDifferenceDays, expectedSecondDays - expectedFirstDays);
  assertClose(witness.angularDistanceArcsec, projectedDistanceLy / 168_000 * ARCSECONDS_PER_RADIAN);
  assertClose(witness.apparentSpeedC, projectedDistanceLy * DAYS_PER_YEAR / witness.arrivalDifferenceDays);
  assert.ok(witness.apparentSpeedC > 1);
});

test('custom witness geometry uses projected chord separation and finite arrival differences', () => {
  const options = { inclinationDeg: 60, radiusLy: 0.5, distanceLy: 2, firstPhaseRad: 0, secondPhaseRad: Math.PI / 2 };
  const first = cartesianReference({ ...options, phaseRad: options.firstPhaseRad });
  const second = cartesianReference({ ...options, phaseRad: options.secondPhaseRad });
  const expectedDistanceLy = Math.hypot(first.projectedXLy - second.projectedXLy, first.projectedYLy - second.projectedYLy);
  const expectedDifferenceDays = Math.abs(first.arrivalDelayDays - second.arrivalDelayDays);
  const witness = apparentSpeedWitness(options);
  assertClose(witness.projectedDistanceLy, expectedDistanceLy);
  assertClose(witness.arrivalDifferenceDays, expectedDifferenceDays);
  assertClose(witness.angularDistanceArcsec, expectedDistanceLy / options.distanceLy * ARCSECONDS_PER_RADIAN);
  assertClose(witness.apparentSpeedC, expectedDistanceLy * DAYS_PER_YEAR / expectedDifferenceDays);
  const reversed = apparentSpeedWitness({ ...options, firstPhaseRad: options.secondPhaseRad, secondPhaseRad: options.firstPhaseRad });
  for (const field of ['projectedDistanceLy', 'arrivalDifferenceDays', 'angularDistanceArcsec', 'apparentSpeedC']) {
    assertClose(reversed[field], witness[field]);
  }
});

test('simultaneous distinct points and identical points yield null rather than an infinite speed', () => {
  const simultaneous = apparentSpeedWitness({ inclinationDeg: 0, firstPhaseRad: 0, secondPhaseRad: Math.PI });
  assert.equal(simultaneous.arrivalDifferenceDays, 0);
  assertClose(simultaneous.projectedDistanceLy, 1);
  assert.equal(simultaneous.apparentSpeedC, null);
  const identical = apparentSpeedWitness({ inclinationDeg: 60, firstPhaseRad: Math.PI / 3, secondPhaseRad: Math.PI / 3 });
  assert.equal(identical.projectedDistanceLy, 0);
  assert.equal(identical.arrivalDifferenceDays, 0);
  assert.equal(identical.apparentSpeedC, null);
});

test('an edge-on near-side point has exactly zero excess delay while the far side has two radii', () => {
  for (const distanceLy of [1, 168_000, 1e9]) {
    const near = echoPoint({ inclinationDeg: 90, phaseRad: Math.PI / 2, distanceLy });
    const far = echoPoint({ inclinationDeg: 90, phaseRad: 3 * Math.PI / 2, distanceLy });
    assert.equal(near.arrivalDelayDays, 0);
    assertClose(near.pathLy, distanceLy - 0.5);
    assertClose(far.arrivalDelayDays, DAYS_PER_YEAR);
    assertClose(far.pathLy, distanceLy + 0.5);
  }
  const ring = simulateRing({ inclinationDeg: 90 });
  assert.equal(ring.arrival.earliestDays, 0);
  assertClose(ring.arrival.latestDays, DAYS_PER_YEAR);
  assertClose(ring.arrival.spanDays, DAYS_PER_YEAR);
});

test('small rings at large observer distances retain their positive delays instead of subtracting large paths', () => {
  for (const radiusLy of [1e-8, 1e-12]) {
    for (const inclinationDeg of [0, 37, 60]) {
      const distanceLy = 1e9;
      const point = echoPoint({ inclinationDeg, phaseRad: Math.PI / 2, radiusLy, distanceLy });
      const expectedDays = nearSideReferenceDays(inclinationDeg, radiusLy, distanceLy);
      assert.ok(point.arrivalDelayDays > 0);
      assertClose(point.arrivalDelayDays, expectedDays, 0, 1e-12);
    }
  }
});

test('nearly aligned small-ring delays retain precision against a non-cancelling half-angle reference', () => {
  const options = { inclinationDeg: 89.999999, phaseRad: Math.PI / 2, radiusLy: 1e-8, distanceLy: 1e9 };
  const expectedDays = nearSideReferenceDays(options.inclinationDeg, options.radiusLy, options.distanceLy);
  const point = echoPoint(options);
  assert.ok(expectedDays > 0);
  assertClose(point.arrivalDelayDays, expectedDays, 0, 1e-7);
});

test('the arrival window is start-inclusive and end-exclusive with no light outside its duration', () => {
  const point = Object.freeze({ arrivalDelayDays: 10 });
  assert.equal(arrivalWindow(point, 9.999, 2), false);
  assert.equal(arrivalWindow(point, 10, 2), true);
  assert.equal(arrivalWindow(point, 11, 2), true);
  assert.equal(arrivalWindow(point, 11.999, 2), true);
  assert.equal(arrivalWindow(point, 12, 2), false);
  assert.equal(arrivalWindow(point, 12.001, 2), false);
  assert.equal(arrivalWindow(point, 10), true);
  assert.equal(arrivalWindow(point, 11), false);
  assert.equal(arrivalWindow(point, -1, 2), false);
  for (const elapsedDays of [9, 10, 11]) assert.equal(arrivalWindow(point, elapsedDays, 0), false);
});

test('zero geometric delay still follows the same finite flash-window boundaries', () => {
  const point = echoPoint({ inclinationDeg: 90, phaseRad: Math.PI / 2 });
  assert.equal(point.arrivalDelayDays, 0);
  assert.equal(arrivalWindow(point, -Number.EPSILON, 0.25), false);
  assert.equal(arrivalWindow(point, 0, 0.25), true);
  assert.equal(arrivalWindow(point, 0.125, 0.25), true);
  assert.equal(arrivalWindow(point, 0.25, 0.25), false);
  assert.equal(arrivalWindow(point, 0, 0), false);
});

test('geometry, phase and sampling invalids are rejected before returning results', () => {
  const base = { inclinationDeg: 60, radiusLy: 0.5, distanceLy: 168_000 };
  const invalids = {
    inclinationDeg: [-1, 90.001, NaN, Infinity, -Infinity, null, '60', false, []],
    radiusLy: [0, -0.5, 5.1, NaN, Infinity, -Infinity, null, '0.5', true],
    distanceLy: [0, -1, 0.25, 0.5, 1e9 + 1, NaN, Infinity, -Infinity, null, '168000', true]
  };
  for (const [field, values] of Object.entries(invalids)) {
    for (const value of values) {
      const options = { ...base, [field]: value };
      assert.throws(() => echoPoint({ ...options, phaseRad: Math.PI / 3 }), `${field}: ${String(value)}`);
      assert.throws(() => simulateRing(options), `${field}: ${String(value)}`);
      assert.throws(() => apparentSpeedWitness(options), `${field}: ${String(value)}`);
    }
  }
  assert.throws(() => echoPoint({ ...base, phaseRad: undefined }));
  for (const phaseRad of [null, NaN, Infinity, -Infinity, '0', false, [], {}]) {
    assert.throws(() => echoPoint({ ...base, phaseRad }));
    assert.throws(() => apparentSpeedWitness({ ...base, firstPhaseRad: phaseRad }));
    assert.throws(() => apparentSpeedWitness({ ...base, secondPhaseRad: phaseRad }));
  }
  for (const segments of [0, -1, 3, 513, 4.5, NaN, Infinity, -Infinity, null, '96', true]) {
    assert.throws(() => simulateRing({ ...base, segments }));
  }
  assert.throws(() => echoPoint());
  assert.throws(() => echoPoint({}));
  for (const operation of [echoPoint, simulateRing, apparentSpeedWitness]) assert.throws(() => operation(null));
  assert.equal(simulateRing({ ...base, radiusLy: 5, distanceLy: 1e9, segments: 512 }).points.length, 512);
});

test('omitted and explicitly undefined optional parameters use the same public defaults', () => {
  assert.deepEqual(echoPoint({ inclinationDeg: 60, phaseRad: Math.PI / 3, radiusLy: undefined, distanceLy: undefined }),
    echoPoint({ inclinationDeg: 60, phaseRad: Math.PI / 3, radiusLy: 0.5, distanceLy: 168_000 }));
  assert.deepEqual(simulateRing({ inclinationDeg: undefined, radiusLy: undefined, distanceLy: undefined, segments: undefined }),
    simulateRing());
  assert.deepEqual(apparentSpeedWitness({ inclinationDeg: undefined, radiusLy: undefined, distanceLy: undefined,
    firstPhaseRad: undefined, secondPhaseRad: undefined }), apparentSpeedWitness());
});

test('arrival-window invalid times and durations are rejected without changing a point', () => {
  for (const point of [undefined, null, {}, { arrivalDelayDays: NaN }, { arrivalDelayDays: Infinity },
    { arrivalDelayDays: -Infinity }, { arrivalDelayDays: '10' }]) {
    assert.throws(() => arrivalWindow(point, 10, 1));
  }
  const point = Object.freeze({ arrivalDelayDays: 10 });
  for (const elapsedDays of [undefined, null, NaN, Infinity, -Infinity, '10', false, [], {}]) {
    assert.throws(() => arrivalWindow(point, elapsedDays, 1));
  }
  for (const durationDays of [null, NaN, Infinity, -Infinity, -0.01, 30.01, '1', false, [], {}]) {
    assert.throws(() => arrivalWindow(point, 10, durationDays));
  }
  assert.equal(arrivalWindow(point, 39.999, 30), true);
  assert.equal(arrivalWindow(point, 40, 30), false);
  assert.deepEqual(point, { arrivalDelayDays: 10 });
});

test('ring calls return independent arrays, point records and arrival summaries without mutating options', () => {
  const options = Object.freeze({ inclinationDeg: 60, radiusLy: 0.5, distanceLy: 2, segments: 12 });
  const first = simulateRing(options);
  const sibling = simulateRing(options);
  const siblingBefore = JSON.stringify(sibling);
  assert.deepEqual(first, sibling);
  assert.notStrictEqual(first, sibling);
  assert.notStrictEqual(first.points, sibling.points);
  assert.notStrictEqual(first.arrival, sibling.arrival);
  assert.equal(new Set(first.points).size, options.segments);
  for (let index = 0; index < options.segments; index += 1) {
    assert.notStrictEqual(first.points[index], sibling.points[index]);
  }
  first.points[0].arrivalDelayDays = -999;
  first.points[0].xLy = 999;
  first.points.push({});
  first.arrival.earliestDays = -999;
  assert.equal(JSON.stringify(sibling), siblingBefore);
  assert.equal(JSON.stringify(simulateRing(options)), siblingBefore);
  assert.deepEqual(options, { inclinationDeg: 60, radiusLy: 0.5, distanceLy: 2, segments: 12 });
});

test('point and witness calls return detached records and accept frozen option objects', () => {
  const options = Object.freeze({ inclinationDeg: 60, phaseRad: Math.PI / 3 });
  const point = echoPoint(options);
  const siblingPoint = echoPoint(options);
  assert.deepEqual(point, siblingPoint);
  assert.notStrictEqual(point, siblingPoint);
  const witnessOptions = Object.freeze({ inclinationDeg: 60, firstPhaseRad: Math.PI / 3, secondPhaseRad: Math.PI / 3 });
  const witness = apparentSpeedWitness(witnessOptions);
  const sibling = apparentSpeedWitness(witnessOptions);
  const siblingBefore = JSON.stringify(sibling);
  assert.notStrictEqual(witness, sibling);
  point.xLy = 999;
  witness.projectedDistanceLy = 999;
  witness.arrivalDifferenceDays = -999;
  assert.equal(JSON.stringify(sibling), siblingBefore);
  assert.equal(JSON.stringify(apparentSpeedWitness(witnessOptions)), siblingBefore);
  assert.deepEqual(siblingPoint, echoPoint(options));
});
