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

function verifyCoupledWorld(result, world, sign) {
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
  if (firstWidth.numerator === 0n && secondWidth.numerator === 0n) {
    assert.deepEqual(exact(firstNoise), exact(rational(0n)));
    assert.deepEqual(exact(secondNoise), exact(rational(0n)));
  } else if (firstWidth.numerator === 0n) {
    assert.deepEqual(exact(firstNoise), exact(rational(0n)));
  } else if (secondWidth.numerator === 0n) {
    assert.deepEqual(exact(secondNoise), exact(rational(0n)));
  } else {
    assert.deepEqual(exact(multiply(firstNoise, secondWidth)), exact(multiply(rational(BigInt(sign)), multiply(secondNoise, firstWidth))));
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
});

test('invalid coupling options reject and empty base domains remain infeasible', () => {
  const source = squareSource();
  for (const options of [null, [], { noiseCoupling: 'partial' }, { extra: true }]) assert.throws(() => evaluateProbePair(source, 'x', 'y', options));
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
