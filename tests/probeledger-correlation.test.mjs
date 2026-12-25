import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultProbeLedger, evaluateProbePair } from '../public/probeledger/engine.mjs';

function rational(numerator, denominator = 1n) {
  if (denominator < 0n) [numerator, denominator] = [-numerator, -denominator];
  let left = numerator < 0n ? -numerator : numerator;
  let right = denominator;
  while (right) [left, right] = [right, left % right];
  return { numerator: left === 0n ? 0n : numerator / left, denominator: left === 0n ? 1n : denominator / left };
}

function decimal(value) {
  const [coefficient, exponent = '0'] = String(value).split('e');
  const point = coefficient.indexOf('.');
  const power = Number(exponent) - (point < 0 ? 0 : coefficient.length - point - 1);
  const numerator = BigInt(coefficient.replace('.', ''));
  return power >= 0 ? rational(numerator * 10n ** BigInt(power)) : rational(numerator, 10n ** BigInt(-power));
}

function ratio(value) { return rational(BigInt(value.numerator), BigInt(value.denominator)); }
function exact(value) { return { numerator: String(value.numerator), denominator: String(value.denominator) }; }
function add(first, second) { return rational(first.numerator * second.denominator + second.numerator * first.denominator, first.denominator * second.denominator); }
function subtract(first, second) { return rational(first.numerator * second.denominator - second.numerator * first.denominator, first.denominator * second.denominator); }
function multiply(first, second) { return rational(first.numerator * second.numerator, first.denominator * second.denominator); }
function compare(first, second) { const difference = first.numerator * second.denominator - second.numerator * first.denominator; return difference < 0n ? -1 : difference > 0n ? 1 : 0; }
function sum(values) { return values.reduce(add, rational(0n)); }
function dot(first, second) { return sum(first.map((value, index) => multiply(value, second[index]))); }
function cross(first, second, third) { return subtract(multiply(subtract(second[0], first[0]), subtract(third[1], first[1])), multiply(subtract(second[1], first[1]), subtract(third[0], first[0]))); }
function pointKey(point) { return point.map(value => value.numerator + '/' + value.denominator).join(','); }
function pointCompare(first, second) { return compare(first[0], second[0]) || compare(first[1], second[1]); }
function hull(points) {
  const sorted = [...new Map(points.map(point => [pointKey(point), point])).values()].sort(pointCompare);
  if (sorted.length <= 2) return sorted;
  const chain = entries => {
    const result = [];
    for (const point of entries) {
      while (result.length >= 2 && cross(result.at(-2), result.at(-1), point).numerator <= 0n) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  };
  return [...chain(sorted), ...chain([...sorted].reverse())];
}

function squareSource(firstError = 0.25, secondError = 0.25) {
  const source = defaultProbeLedger();
  source.baseModel.factors = [{ id: 'offset', min: -1, max: 1 }, { id: 'slope', min: -1, max: 1 }];
  source.baseModel.constraints = [];
  source.baseModel.rows.forEach(row => {
    row.uncertainty = 0;
    row.loadings = row.group === 'A' ? { offset: 1, slope: 1 } : { offset: 0, slope: 0 };
  });
  source.candidates = [
    { id: 'x', label: 'x', coefficients: { offset: 1, slope: 0 }, error: firstError },
    { id: 'y', label: 'y', coefficients: { offset: 0, slope: 1 }, error: secondError }
  ];
  return source;
}

function exactNoiseVertices(result) {
  return result.noiseRegion.map(point => [point.first.exact, point.second.exact]);
}

function assertNoiseMarginals(result, firstWidth, secondWidth) {
  assert.ok(result.noiseRegion.length > 0);
  const coordinates = result.noiseRegion.map(point => {
    assert.deepEqual(Object.keys(point), ['first', 'second']);
    return [ratio(point.first.exact), ratio(point.second.exact)];
  });
  for (const [axis, width] of [[0, firstWidth], [1, secondWidth]]) {
    const values = coordinates.map(point => point[axis]).sort(compare);
    assert.deepEqual(exact(values[0]), exact(rational(-width.numerator, width.denominator)));
    assert.deepEqual(exact(values.at(-1)), exact(width));
  }
  assert.equal(new Set(coordinates.map(pointKey)).size, coordinates.length);
  assert.equal(coordinates.every(point => pointCompare(coordinates[0], point) <= 0), true);
  if (coordinates.length >= 3) {
    for (let index = 0; index < coordinates.length; index += 1) {
      assert.ok(cross(coordinates[index], coordinates[(index + 1) % coordinates.length], coordinates[(index + 2) % coordinates.length]).numerator > 0n);
    }
  }
}

function verifyCoupledWorld(result, world, sign, sharedFraction = 1) {
  assert.equal(world.readingNoises.length, 2);
  assert.deepEqual(world.noiseVector, world.readingNoises);
  assert.deepEqual(world.readings.map(reading => reading.exact), result.commonReadings.map(reading => reading.exact));
  const firstNoise = ratio(world.noiseVector[0].exact);
  const secondNoise = ratio(world.noiseVector[1].exact);
  const firstWidth = decimal(result.firstCandidate.error);
  const secondWidth = decimal(result.secondCandidate.error);
  for (const [noise, width] of [[firstNoise, firstWidth], [secondNoise, secondWidth]]) {
    assert.ok(compare(noise, rational(-width.numerator, width.denominator)) >= 0);
    assert.ok(compare(noise, width) <= 0);
  }
  const alpha = decimal(sharedFraction);
  if (firstWidth.numerator === 0n && secondWidth.numerator === 0n) {
    assert.deepEqual(exact(firstNoise), exact(rational(0n)));
    assert.deepEqual(exact(secondNoise), exact(rational(0n)));
  } else if (firstWidth.numerator === 0n) {
    assert.deepEqual(exact(firstNoise), exact(rational(0n)));
  } else if (secondWidth.numerator === 0n) {
    assert.deepEqual(exact(secondNoise), exact(rational(0n)));
  } else if (compare(alpha, rational(1n)) === 0) {
    assert.deepEqual(exact(multiply(firstNoise, secondWidth)), exact(multiply(rational(BigInt(sign)), multiply(secondNoise, firstWidth))));
  } else {
    const residual = subtract(rational(1n), alpha);
    const generators = [
      [multiply(alpha, firstWidth), multiply(rational(BigInt(sign)), multiply(alpha, secondWidth))],
      [multiply(residual, firstWidth), rational(0n)],
      [rational(0n), multiply(residual, secondWidth)]
    ];
    const vertices = hull(Array.from({ length: 8 }, (_unused, mask) => generators.reduce((point, generator, index) => {
      const signed = mask & (1 << index) ? generator : generator.map(value => rational(-value.numerator, value.denominator));
      return point.map((coordinate, axis) => add(coordinate, signed[axis]));
    }, [rational(0n), rational(0n)])));
    for (let index = 0; index < vertices.length; index += 1) {
      const start = vertices[index];
      const end = vertices[(index + 1) % vertices.length];
      const edge = end.map((coordinate, axis) => subtract(coordinate, start[axis]));
      const normal = [edge[1], rational(-edge[0].numerator, edge[0].denominator)];
      assert.ok(compare(dot(normal, [firstNoise, secondNoise]), dot(normal, start)) <= 0);
    }
  }
  const factors = ['offset', 'slope'].map(axis => ratio(world.exactFactorValues[axis]));
  for (let index = 0; index < 2; index += 1) {
    const candidate = index === 0 ? result.firstCandidate : result.secondCandidate;
    const normal = ['offset', 'slope'].map(axis => candidate.exactCoefficients?.[axis]
      ? ratio(candidate.exactCoefficients[axis])
      : decimal(candidate.coefficients[axis] ?? 0));
    const reading = add(dot(normal, factors), ratio(world.readingNoises[index].exact));
    assert.deepEqual(exact(reading), world.readings[index].exact);
  }
}

test('square anti-coupling removes shared width while independent and positive retain one', () => {
  const source = squareSource();
  const independent = evaluateProbePair(source, 'x', 'y');
  assert.equal(independent.noiseCoupling, undefined);
  assert.deepEqual(independent.pairWidth, { value: 1, exact: { numerator: '1', denominator: '1' } });

  const explicitIndependent = evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'independent' });
  assert.equal(explicitIndependent.noiseCoupling, 'independent');
  assert.deepEqual(explicitIndependent.pairWidth, independent.pairWidth);

  const positive = evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'positive' });
  assert.equal(positive.noiseCoupling, 'positive');
  assert.deepEqual(positive.pairWidth, { value: 1, exact: { numerator: '1', denominator: '1' } });
  verifyCoupledWorld(positive, positive.worldMin, 1);
  verifyCoupledWorld(positive, positive.worldMax, 1);

  const negative = evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'negative' });
  assert.equal(negative.noiseCoupling, 'negative');
  assert.deepEqual(negative.pairWidth, { value: 0, exact: { numerator: '0', denominator: '1' } });
  assert.deepEqual(negative.worldMin.exactTargetValue, negative.worldMax.exactTargetValue);
  verifyCoupledWorld(negative, negative.worldMin, -1);
  verifyCoupledWorld(negative, negative.worldMax, -1);
});

test('the production threshold model gains width from an explicit anti-correlated offset/slope pair', () => {
  const source = { ...defaultProbeLedger(), target: 'threshold' };
  const independent = evaluateProbePair(source, 'offset', 'slope', { noiseCoupling: 'independent' });
  const positive = evaluateProbePair(source, 'offset', 'slope', { noiseCoupling: 'positive' });
  const negative = evaluateProbePair(source, 'offset', 'slope', { noiseCoupling: 'negative' });
  assert.deepEqual(independent.pairWidth, { value: 0.6, exact: { numerator: '3', denominator: '5' } });
  assert.deepEqual(positive.pairWidth, independent.pairWidth);
  assert.deepEqual(negative.pairWidth, { value: 0.4, exact: { numerator: '2', denominator: '5' } });
  assert.deepEqual(negative.commonReadings.map(reading => reading.exact), negative.worldMin.readings.map(reading => reading.exact));
  assert.deepEqual(negative.worldMin.readings, negative.worldMax.readings);
  verifyCoupledWorld(negative, negative.worldMin, -1);
  verifyCoupledWorld(negative, negative.worldMax, -1);

  for (const [sharedFraction, expectedWidth, exactFraction] of [
    [0, [3n, 5n], ['0', '1']],
    [0.25, [11n, 20n], ['1', '4']],
    [0.5, [1n, 2n], ['1', '2']],
    [0.75, [9n, 20n], ['3', '4']],
    [1, [2n, 5n], ['1', '1']]
  ]) {
    const result = evaluateProbePair(source, 'offset', 'slope', { noiseCoupling: 'negative', sharedFraction });
    assert.deepEqual(result.pairWidth.exact, { numerator: String(expectedWidth[0]), denominator: String(expectedWidth[1]) });
    assert.deepEqual(result.sharedFraction, { value: sharedFraction, exact: { numerator: exactFraction[0], denominator: exactFraction[1] } });
    verifyCoupledWorld(result, result.worldMin, -1, sharedFraction);
    verifyCoupledWorld(result, result.worldMax, -1, sharedFraction);
  }
});

test('unequal correlated noise half-widths satisfy the exact scaled projection equation', () => {
  const source = squareSource(0.25, 0.5);
  const positive = evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'positive' });
  const negative = evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'negative' });
  assert.deepEqual(positive.pairWidth, { value: 1.5, exact: { numerator: '3', denominator: '2' } });
  assert.deepEqual(negative.pairWidth, { value: 0.5, exact: { numerator: '1', denominator: '2' } });
  for (const result of [positive, negative]) {
    const sign = result.noiseCoupling === 'positive' ? 1 : -1;
    verifyCoupledWorld(result, result.worldMin, sign);
    verifyCoupledWorld(result, result.worldMax, sign);
  }
});

test('shared fraction zero and one match the endpoint models, while half gives an intermediate anti-correlated width', () => {
  const source = squareSource();
  const independent = evaluateProbePair(source, 'x', 'y');
  for (const noiseCoupling of ['positive', 'negative']) {
    const alphaZero = evaluateProbePair(source, 'x', 'y', { noiseCoupling, sharedFraction: 0 });
    assert.deepEqual(alphaZero.pairWidth, independent.pairWidth);
    assert.deepEqual(alphaZero.sharedFraction, { value: 0, exact: { numerator: '0', denominator: '1' } });
    verifyCoupledWorld(alphaZero, alphaZero.worldMin, noiseCoupling === 'positive' ? 1 : -1, 0);
    verifyCoupledWorld(alphaZero, alphaZero.worldMax, noiseCoupling === 'positive' ? 1 : -1, 0);

    const alphaOne = evaluateProbePair(source, 'x', 'y', { noiseCoupling, sharedFraction: 1 });
    assert.deepEqual(alphaOne.pairWidth, evaluateProbePair(source, 'x', 'y', { noiseCoupling }).pairWidth);
    assert.deepEqual(alphaOne.sharedFraction, { value: 1, exact: { numerator: '1', denominator: '1' } });

    const alphaHalf = evaluateProbePair(source, 'x', 'y', { noiseCoupling, sharedFraction: 0.5 });
    assert.deepEqual(alphaHalf.sharedFraction, { value: 0.5, exact: { numerator: '1', denominator: '2' } });
    if (noiseCoupling === 'negative') assert.deepEqual(alphaHalf.pairWidth, { value: 0.5, exact: { numerator: '1', denominator: '2' } });
    verifyCoupledWorld(alphaHalf, alphaHalf.worldMin, noiseCoupling === 'positive' ? 1 : -1, 0.5);
    verifyCoupledWorld(alphaHalf, alphaHalf.worldMax, noiseCoupling === 'positive' ? 1 : -1, 0.5);
  }
});

test('intermediate shared fraction respects unequal channel half-widths', () => {
  const source = squareSource(0.25, 0.5);
  for (const noiseCoupling of ['positive', 'negative']) {
    const result = evaluateProbePair(source, 'x', 'y', { noiseCoupling, sharedFraction: 0.5 });
    assert.deepEqual(result.pairWidth, noiseCoupling === 'positive'
      ? { value: 1.5, exact: { numerator: '3', denominator: '2' } }
      : { value: 1, exact: { numerator: '1', denominator: '1' } });
    verifyCoupledWorld(result, result.worldMin, noiseCoupling === 'positive' ? 1 : -1, 0.5);
    verifyCoupledWorld(result, result.worldMax, noiseCoupling === 'positive' ? 1 : -1, 0.5);
  }
});

test('zero-width first, second, and both channels retain correct coupling geometry', () => {
  const firstZero = squareSource(0, 0.25);
  const firstZeroResult = evaluateProbePair(firstZero, 'x', 'y', { noiseCoupling: 'negative' });
  assert.deepEqual(firstZeroResult.pairWidth, { value: 0.5, exact: { numerator: '1', denominator: '2' } });
  verifyCoupledWorld(firstZeroResult, firstZeroResult.worldMin, -1);
  verifyCoupledWorld(firstZeroResult, firstZeroResult.worldMax, -1);

  const secondZero = squareSource(0.25, 0);
  const secondZeroResult = evaluateProbePair(secondZero, 'x', 'y', { noiseCoupling: 'positive' });
  assert.deepEqual(secondZeroResult.pairWidth, { value: 0.5, exact: { numerator: '1', denominator: '2' } });
  verifyCoupledWorld(secondZeroResult, secondZeroResult.worldMin, 1);
  verifyCoupledWorld(secondZeroResult, secondZeroResult.worldMax, 1);

  const bothZero = squareSource(0, 0);
  const bothZeroResult = evaluateProbePair(bothZero, 'x', 'y', { noiseCoupling: 'negative' });
  assert.deepEqual(bothZeroResult.pairWidth, { value: 0, exact: { numerator: '0', denominator: '1' } });
  verifyCoupledWorld(bothZeroResult, bothZeroResult.worldMin, -1);
  verifyCoupledWorld(bothZeroResult, bothZeroResult.worldMax, -1);

  for (const source of [firstZero, secondZero, bothZero]) {
    const intermediate = evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'negative', sharedFraction: 0.5 });
    verifyCoupledWorld(intermediate, intermediate.worldMin, -1, 0.5);
    verifyCoupledWorld(intermediate, intermediate.worldMax, -1, 0.5);
  }
});

test('candidate order is irrelevant and repeated directions remain valid in both coupling modes', () => {
  const source = squareSource(0.25, 0.5);
  for (const noiseCoupling of ['independent', 'positive', 'negative']) {
    const xy = evaluateProbePair(source, 'x', 'y', { noiseCoupling });
    const yx = evaluateProbePair(source, 'y', 'x', { noiseCoupling });
    assert.deepEqual(xy.pairWidth, yx.pairWidth);
    assert.deepEqual(xy.baseWidth, yx.baseWidth);
    if (noiseCoupling !== 'independent') {
      const sign = noiseCoupling === 'positive' ? 1 : -1;
      verifyCoupledWorld(xy, xy.worldMin, sign);
      verifyCoupledWorld(yx, yx.worldMax, sign);
    }
  }
  const repeatedPositive = evaluateProbePair(source, 'x', 'x', { noiseCoupling: 'positive' });
  assert.deepEqual(repeatedPositive.pairWidth, repeatedPositive.firstOnlyWidth);
  verifyCoupledWorld(repeatedPositive, repeatedPositive.worldMin, 1);
  verifyCoupledWorld(repeatedPositive, repeatedPositive.worldMax, 1);

  const repeatedNegative = evaluateProbePair(source, 'x', 'x', { noiseCoupling: 'negative' });
  assert.deepEqual(repeatedNegative.pairWidth, { value: 2, exact: { numerator: '2', denominator: '1' } });
  assert.ok(compare(ratio(repeatedNegative.pairWidth.exact), ratio(repeatedNegative.firstOnlyWidth.exact)) < 0);
  verifyCoupledWorld(repeatedNegative, repeatedNegative.worldMin, -1);
  verifyCoupledWorld(repeatedNegative, repeatedNegative.worldMax, -1);

  for (const sharedFraction of [0, 0.5, 1]) {
    const xy = evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'negative', sharedFraction });
    const yx = evaluateProbePair(source, 'y', 'x', { noiseCoupling: 'negative', sharedFraction });
    assert.deepEqual(xy.pairWidth, yx.pairWidth);
    assert.deepEqual(xy.sharedFraction, yx.sharedFraction);
    verifyCoupledWorld(xy, xy.worldMin, -1, sharedFraction);
    verifyCoupledWorld(yx, yx.worldMax, -1, sharedFraction);
  }
});

test('invalid coupling options reject and empty base domains remain infeasible', () => {
  const source = squareSource();
  for (const options of [null, [], { noiseCoupling: 'partial' }, { extra: true }]) assert.throws(() => evaluateProbePair(source, 'x', 'y', options));
  for (const sharedFraction of [-0.01, 1.01, NaN, Infinity, '0.5']) assert.throws(() => evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'positive', sharedFraction }));
  assert.throws(() => evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'independent', sharedFraction: 0.1 }), /independent/);
  const empty = structuredClone(source);
  empty.baseModel.constraints.push(
    { id: 'low', coefficients: { offset: 1 }, min: -1, max: -1 },
    { id: 'high', coefficients: { offset: 1 }, min: 1, max: 1 }
  );
  for (const noiseCoupling of ['independent', 'positive', 'negative']) {
    const result = evaluateProbePair(empty, 'x', 'y', { noiseCoupling });
    assert.equal(result.status, 'infeasible');
    assert.equal(result.noiseCoupling, noiseCoupling);
    assert.deepEqual(result.commonReadings, []);
    assert.equal(result.worldMin, null);
    assert.equal(result.worldMax, null);
  }
});

test('noiseRegion is the single-world rectangle, hexagon or segment with exact marginal extrema', () => {
  const source = squareSource(0.25, 0.5);
  const firstWidth = rational(1n, 4n);
  const secondWidth = rational(1n, 2n);
  const rectangle = [
    [rational(-1n, 4n), rational(-1n, 2n)],
    [rational(1n, 4n), rational(-1n, 2n)],
    [rational(1n, 4n), rational(1n, 2n)],
    [rational(-1n, 4n), rational(1n, 2n)]
  ].map(point => point.map(exact));
  const independent = evaluateProbePair(source, 'x', 'y');
  assertNoiseMarginals(independent, firstWidth, secondWidth);
  assert.deepEqual(exactNoiseVertices(independent), rectangle);
  assert.deepEqual(evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'independent' }).noiseRegion, independent.noiseRegion);

  for (const noiseCoupling of ['positive', 'negative']) {
    for (const sharedFraction of [0, 0.5, 1]) {
      const result = evaluateProbePair(source, 'x', 'y', { noiseCoupling, sharedFraction });
      assertNoiseMarginals(result, firstWidth, secondWidth);
      assert.equal(result.noiseRegion.length, sharedFraction === 0 ? 4 : sharedFraction === 1 ? 2 : 6);
      if (sharedFraction === 0) assert.deepEqual(exactNoiseVertices(result), rectangle);
      if (sharedFraction === 1) {
        const sign = noiseCoupling === 'positive' ? 1n : -1n;
        assert.deepEqual(exactNoiseVertices(result), [
          [exact(rational(-1n, 4n)), exact(rational(-sign, 2n))],
          [exact(rational(1n, 4n)), exact(rational(sign, 2n))]
        ]);
      }
    }
  }

  const positiveHalf = evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'positive', sharedFraction: 0.5 });
  assert.deepEqual(exactNoiseVertices(positiveHalf), [
    [rational(-1n, 4n), rational(-1n, 2n)],
    [rational(0n), rational(-1n, 2n)],
    [rational(1n, 4n), rational(0n)],
    [rational(1n, 4n), rational(1n, 2n)],
    [rational(0n), rational(1n, 2n)],
    [rational(-1n, 4n), rational(0n)]
  ].map(point => point.map(exact)));
});

test('noiseRegion preserves exact rational half-widths and line and point degeneracies', () => {
  for (const [firstError, secondError] of [[0, 0.5], [0.25, 0], [0, 0]]) {
    const source = squareSource(firstError, secondError);
    for (const noiseCoupling of ['independent', 'positive', 'negative']) {
      for (const sharedFraction of noiseCoupling === 'independent' ? [0] : [0, 0.5, 1]) {
        const result = evaluateProbePair(source, 'x', 'y', { noiseCoupling, sharedFraction });
        assertNoiseMarginals(result, decimal(firstError), decimal(secondError));
        assert.equal(result.noiseRegion.length, firstError === 0 && secondError === 0 ? 1 : 2);
      }
    }
  }

  const source = squareSource(1 / 3, 1 / 7);
  source.candidates[0].exactError = exact(rational(1n, 3n));
  source.candidates[1].exactError = exact(rational(1n, 7n));
  const rationalRegion = evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'negative', sharedFraction: 0.5 });
  assertNoiseMarginals(rationalRegion, rational(1n, 3n), rational(1n, 7n));
  assert.equal(rationalRegion.noiseRegion.length, 6);
});

test('noiseRegion swaps channel axes on reversal and retains subnormal exact corners', () => {
  const source = squareSource(0.25, 0.5);
  for (const noiseCoupling of ['independent', 'positive', 'negative']) {
    for (const sharedFraction of noiseCoupling === 'independent' ? [0] : [0, 0.5, 1]) {
      const xy = evaluateProbePair(source, 'x', 'y', { noiseCoupling, sharedFraction });
      const yx = evaluateProbePair(source, 'y', 'x', { noiseCoupling, sharedFraction });
      const swapped = new Set(xy.noiseRegion.map(point => pointKey([ratio(point.second.exact), ratio(point.first.exact)])));
      assert.deepEqual(new Set(yx.noiseRegion.map(point => pointKey([ratio(point.first.exact), ratio(point.second.exact)]))), swapped);
    }
  }

  const tinySource = squareSource(Number.MIN_VALUE, Number.MIN_VALUE);
  const tiny = evaluateProbePair(tinySource, 'x', 'y', { noiseCoupling: 'positive', sharedFraction: 0.375 });
  assertNoiseMarginals(tiny, decimal(Number.MIN_VALUE), decimal(Number.MIN_VALUE));
  assert.equal(tiny.noiseRegion.length, 6);
  const underflowed = tiny.noiseRegion.flatMap(point => [point.first, point.second])
    .filter(coordinate => coordinate.value === 0 && coordinate.exact.numerator !== '0');
  assert.ok(underflowed.length > 0);
  assert.deepEqual(JSON.parse(JSON.stringify(tiny)), tiny);
});

test('noiseRegion is detached JSON and remains defined for an infeasible factor domain', () => {
  const source = squareSource();
  const options = { noiseCoupling: 'negative', sharedFraction: 0.5 };
  const before = structuredClone(source);
  const result = evaluateProbePair(source, 'x', 'y', options);
  const stable = structuredClone(result);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);

  const seen = new Set();
  const visit = value => {
    if (value && typeof value === 'object') {
      assert.equal(seen.has(value), false);
      seen.add(value);
      Object.values(value).forEach(visit);
    } else if (typeof value === 'number') {
      assert.ok(Number.isFinite(value));
      assert.equal(Object.is(value, -0), false);
    }
  };
  visit(result.noiseRegion);
  result.noiseRegion[0].first.exact.numerator = '999';
  result.noiseRegion[0].second.value = 999;
  assert.deepEqual(source, before);
  assert.deepEqual(result.worldMin, stable.worldMin);
  assert.deepEqual(result.firstCandidate, stable.firstCandidate);
  assert.deepEqual(result.noiseRegion.slice(1), stable.noiseRegion.slice(1));
  assert.deepEqual(evaluateProbePair(source, 'x', 'y', options), stable);

  source.baseModel.constraints = [
    { id: 'outside', coefficients: { offset: 1 }, min: 2, max: 2 }
  ];
  const infeasible = evaluateProbePair(source, 'x', 'y', options);
  assert.equal(infeasible.status, 'infeasible');
  assert.deepEqual(infeasible.noiseRegion, stable.noiseRegion);
});
