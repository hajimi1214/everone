import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bearingPoint, circularDifference, normalizeDegrees, summarizeDirections
} from '../public/skyturn/circular.mjs';

function assertClose(actual, expected, tolerance = 1e-12) {
  assert.ok(Number.isFinite(actual), `expected a finite number, received ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
}

test('normalization wraps positive and negative degrees into [0, 360)', () => {
  for (const [degrees, expected] of [
    [0, 0], [-0, 0], [360, 0], [-720, 0], [725, 5], [-10, 350], [359.5, 359.5]
  ]) {
    assert.equal(normalizeDegrees(degrees), expected);
  }
  for (const degrees of [Number.MAX_VALUE, -Number.MAX_VALUE, Number.MIN_VALUE, -Number.MIN_VALUE]) {
    const normalized = normalizeDegrees(degrees);
    assert.ok(Number.isFinite(normalized));
    assert.ok(normalized >= 0 && normalized < 360);
  }
});

test('differences take the shortest signed turn with -180 for a half-turn tie', () => {
  for (const [to, from, expected] of [
    [10, 350, 20], [350, 10, -20], [90, 0, 90], [0, 90, -90],
    [180, 0, -180], [0, 180, -180], [540, 0, -180], [720, -360, 0]
  ]) {
    assert.equal(circularDifference(to, from), expected);
  }
  const largeDifference = circularDifference(Number.MAX_VALUE, -Number.MAX_VALUE);
  assert.ok(Number.isFinite(largeDifference));
  assert.ok(largeDifference >= -180 && largeDifference < 180);
});

test('the mean wraps across north rather than averaging across the circle', () => {
  const summary = summarizeDirections([350, 10]);
  assert.equal(summary.count, 2);
  assertClose(circularDifference(summary.meanDegrees, 0), 0);
  assertClose(summary.resultantLength, Math.cos(10 * Math.PI / 180));
});

test('singleton and aligned directions have a unit resultant', () => {
  for (const directions of [[-90], [45, 405, -315], [720, 0, -360]]) {
    const summary = summarizeDirections(directions);
    assert.equal(summary.count, directions.length);
    assertClose(circularDifference(summary.meanDegrees, directions[0]), 0);
    assertClose(summary.resultantLength, 1);
    assert.ok(summary.resultantLength >= 0 && summary.resultantLength <= 1);
  }
  const orthogonal = summarizeDirections([0, 90]);
  assertClose(orthogonal.meanDegrees, 45);
  assertClose(orthogonal.resultantLength, Math.SQRT1_2);
});

test('antipodal pairs and balanced cardinals have no defined mean', () => {
  for (const directions of [[0, 180], [90, 270], [37, 217], [0, 90, 180, 270]]) {
    const summary = summarizeDirections(directions);
    assert.equal(summary.count, directions.length);
    assert.equal(summary.meanDegrees, null);
    assert.ok(summary.resultantLength >= 0 && summary.resultantLength < 1e-12);
  }
});

test('the resultant threshold suppresses only means below 1e-12', () => {
  const below = summarizeDirections([0, 180 - 5e-11]);
  assert.ok(below.resultantLength < 1e-12);
  assert.equal(below.meanDegrees, null);
  const above = summarizeDirections([0, 180 - 2e-10]);
  assert.ok(above.resultantLength > 1e-12);
  assert.ok(Number.isFinite(above.meanDegrees));
});

test('rotation preserves resultant length and differences while rotating the mean', () => {
  const directions = Object.freeze([-20, 5, 40, 90, 370]);
  const baseline = summarizeDirections(directions);
  for (const rotation of [-725, -180, 0, 37.5, 360, 1080]) {
    const rotated = summarizeDirections(directions.map(degrees => degrees + rotation));
    assert.equal(rotated.count, baseline.count);
    assertClose(rotated.resultantLength, baseline.resultantLength);
    assertClose(circularDifference(rotated.meanDegrees, baseline.meanDegrees + rotation), 0);
    assertClose(
      circularDifference(directions[0] + rotation, directions[1] + rotation),
      circularDifference(directions[0], directions[1])
    );
    assert.equal(summarizeDirections([rotation, rotation + 180]).meanDegrees, null);
  }
});

test('bearings map north, east, south and west clockwise in screen coordinates', () => {
  for (const [degrees, expectedX, expectedY] of [
    [0, 0, -1], [90, 1, 0], [180, 0, 1], [270, -1, 0], [450, 1, 0], [-90, -1, 0]
  ]) {
    const point = bearingPoint(degrees);
    assertClose(point.x, expectedX);
    assertClose(point.y, expectedY);
  }
  const diagonal = bearingPoint(45, 2);
  assertClose(diagonal.x, Math.SQRT2);
  assertClose(diagonal.y, -Math.SQRT2);
  assert.deepEqual(bearingPoint(237, 0), { x: 0, y: 0 });
  assert.deepEqual(bearingPoint(237, -0), { x: 0, y: 0 });
});

test('bearing rotation preserves radius and agrees with screen-coordinate rotation', () => {
  const radius = 3.5;
  for (const degrees of [-721, 0, 25, 90, 270, 720, Number.MAX_VALUE]) {
    const point = bearingPoint(degrees, radius);
    assertClose(Math.hypot(point.x, point.y), radius);
  }
  const point = bearingPoint(25, radius);
  const rotation = 37 * Math.PI / 180;
  const rotated = bearingPoint(62, radius);
  assertClose(rotated.x, point.x * Math.cos(rotation) - point.y * Math.sin(rotation));
  assertClose(rotated.y, point.x * Math.sin(rotation) + point.y * Math.cos(rotation));
  const large = bearingPoint(Number.MAX_VALUE, Number.MAX_VALUE);
  assert.ok(Number.isFinite(large.x) && Number.isFinite(large.y));
});

test('all angle inputs reject nonfinite values and nonnumeric coercions', () => {
  for (const value of [NaN, Infinity, -Infinity, undefined, null, '90', true, {}, [], 90n, Symbol('angle')]) {
    assert.throws(() => normalizeDegrees(value), RangeError);
    assert.throws(() => circularDifference(value, 0), RangeError);
    assert.throws(() => circularDifference(0, value), RangeError);
    assert.throws(() => summarizeDirections([0, value]), RangeError);
    assert.throws(() => bearingPoint(value), RangeError);
    assert.throws(() => bearingPoint(value, 0), RangeError);
  }
});

test('direction summaries reject empty, sparse and non-array collections', () => {
  for (const value of [undefined, null, 0, '0', {}, new Set([0]), new Float64Array([0])]) {
    assert.throws(() => summarizeDirections(value), TypeError);
  }
  assert.throws(() => summarizeDirections([]), RangeError);
  assert.throws(() => summarizeDirections(Array(2)), RangeError);
  assert.throws(() => summarizeDirections([0, , 90]), RangeError);
});

test('bearing radii reject negative, nonfinite and nonnumeric values', () => {
  for (const radius of [-1, -Number.MIN_VALUE, NaN, Infinity, -Infinity, null, '2', true, {}, [], 2n, Symbol('radius')]) {
    assert.throws(() => bearingPoint(90, radius), RangeError);
  }
});
