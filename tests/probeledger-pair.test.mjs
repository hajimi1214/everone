import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultProbeLedger, designProbeDirection, evaluateProbePair } from '../public/probeledger/engine.mjs';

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

function ratio(value, denominator = 1n) {
  if (typeof value === 'bigint' || denominator !== 1n) return rational(BigInt(value), BigInt(denominator));
  return rational(BigInt(value.numerator), BigInt(value.denominator));
}
function exactRatio(numerator, denominator = 1n) { return exact(rational(BigInt(numerator), BigInt(denominator))); }
function exact(value) { return { numerator: String(value.numerator), denominator: String(value.denominator) }; }
function add(first, second) { return rational(first.numerator * second.denominator + second.numerator * first.denominator, first.denominator * second.denominator); }
function subtract(first, second) { return rational(first.numerator * second.denominator - second.numerator * first.denominator, first.denominator * second.denominator); }
function multiply(first, second) { return rational(first.numerator * second.numerator, first.denominator * second.denominator); }
function divide(first, second) { return rational(first.numerator * second.denominator, first.denominator * second.numerator); }
function compare(first, second) { const difference = first.numerator * second.denominator - second.numerator * first.denominator; return difference < 0n ? -1 : difference > 0n ? 1 : 0; }
function sum(values) { return values.reduce(add, rational(0n)); }
function mean(values) { return divide(sum(values), rational(BigInt(values.length))); }
function dot(first, second) { return sum(first.map((value, index) => multiply(value, second[index]))); }

function verifyWorld(source, result, world, endpoint, maximize) {
  const axes = source.baseModel.factors.map(factor => factor.id);
  const factors = axes.map(axis => ratio(world.exactFactorValues[axis]));
  assert.deepEqual(world.factorValues, Object.fromEntries(axes.map((axis, index) => [axis, Number(factors[index].numerator) / Number(factors[index].denominator)])));
  for (const factor of source.baseModel.factors) {
    const value = ratio(world.exactFactorValues[factor.id]);
    assert.ok(compare(value, decimal(factor.min)) >= 0);
    assert.ok(compare(value, decimal(factor.max)) <= 0);
  }
  for (const constraint of source.baseModel.constraints) {
    const value = dot(axes.map(axis => decimal(constraint.coefficients[axis] ?? 0)), factors);
    assert.ok(compare(value, decimal(constraint.min)) >= 0);
    assert.ok(compare(value, decimal(constraint.max)) <= 0);
  }

  assert.equal(world.rows.length, source.baseModel.rows.length);
  const actuals = world.rows.map((row, index) => {
    const original = source.baseModel.rows[index];
    assert.deepEqual({ id: row.id, group: row.group, value: row.value }, { id: original.id, group: original.group, value: original.value });
    const sign = original.group === 'A' ? 1 : source.target === 'difference' ? -1 : 0;
    const rowError = multiply(decimal(original.uncertainty), rational(BigInt(sign * (maximize ? 1 : -1))));
    assert.deepEqual(row.exactError, exact(rowError));
    assert.equal(row.error, Number(rowError.numerator) / Number(rowError.denominator));
    const actual = add(add(decimal(original.value), rowError), dot(axes.map(axis => decimal(original.loadings[axis] ?? 0)), factors));
    assert.deepEqual(row.exactActual, exact(actual));
    assert.equal(row.actual, Number(actual.numerator) / Number(actual.denominator));
    return actual;
  });
  const groupMean = group => mean(actuals.filter((_value, index) => source.baseModel.rows[index].group === group));
  const means = { A: groupMean('A'), B: groupMean('B') };
  for (const group of ['A', 'B']) {
    assert.deepEqual(world.exactGroupMeans[group], exact(means[group]));
    assert.equal(world.groupMeans[group], Number(means[group].numerator) / Number(means[group].denominator));
  }
  const target = subtract(means.A, source.target === 'difference' ? means.B : decimal(source.baseModel.threshold));
  assert.deepEqual(world.exactTargetValue, exact(target));
  assert.deepEqual(world.exactTargetValue, endpoint);
  assert.equal(world.targetValue, Number(target.numerator) / Number(target.denominator));

  assert.equal(world.readings.length, 2);
  assert.equal(world.readingNoises.length, 2);
  for (let index = 0; index < 2; index += 1) {
    const candidate = index === 0 ? result.firstCandidate : result.secondCandidate;
    const coefficients = axes.map(axis => candidate.exactCoefficients?.[axis] ? ratio(candidate.exactCoefficients[axis]) : decimal(candidate.coefficients[axis] ?? 0));
    const reading = ratio(world.readings[index].exact);
    const noise = ratio(world.readingNoises[index].exact);
    assert.deepEqual(world.readings[index], result.commonReadings[index]);
    assert.deepEqual(exact(add(dot(coefficients, factors), noise)), exact(reading));
    const measurementError = candidate.exactError ? ratio(candidate.exactError) : decimal(candidate.error);
    assert.ok(compare(noise, rational(-measurementError.numerator, measurementError.denominator)) >= 0);
    assert.ok(compare(noise, measurementError) <= 0);
  }
}

function verifyPair(source, firstId, secondId, result) {
  assert.equal(result.status, 'ready');
  const width = ratio(result.pairWidth.exact);
  const base = ratio(result.baseWidth.exact);
  const firstOnly = ratio(result.firstOnlyWidth.exact);
  const secondOnly = ratio(result.secondOnlyWidth.exact);
  assert.deepEqual(result.firstReduction.exact, exact(subtract(firstOnly, width)));
  assert.deepEqual(result.secondReduction.exact, exact(subtract(secondOnly, width)));
  assert.deepEqual(result.baselineReduction.exact, exact(subtract(base, width)));
  assert.equal(result.firstCandidate.id, firstId);
  assert.equal(result.secondCandidate.id, secondId);
  assert.deepEqual(result.worldMin.readings.map(reading => reading.exact), result.worldMax.readings.map(reading => reading.exact));
  assert.ok(compare(width, rational(0n)) >= 0);
  assert.ok(compare(base, width) >= 0);
  verifyWorld(source, result, result.worldMin, result.worldMin.exactTargetValue, false);
  verifyWorld(source, result, result.worldMax, result.worldMax.exactTargetValue, true);
}

test('default difference slope plus offset has width 1, common readings 0 and 1, and no second gain', () => {
  const source = defaultProbeLedger();
  const result = evaluateProbePair(source, 'slope', 'offset');
  assert.deepEqual(Object.keys(result), ['status', 'model', 'target', 'firstCandidate', 'secondCandidate', 'baseWidth', 'firstOnlyWidth', 'secondOnlyWidth', 'pairWidth', 'firstReduction', 'secondReduction', 'baselineReduction', 'commonReadings', 'worldMin', 'worldMax', 'noiseRegion', 'readingRegion']);
  assert.deepEqual(result.baseWidth.exact, { numerator: '14', denominator: '5' });
  assert.deepEqual(result.firstOnlyWidth, { value: 1, exact: { numerator: '1', denominator: '1' } });
  assert.deepEqual(result.secondOnlyWidth, { value: 1.8, exact: { numerator: '9', denominator: '5' } });
  assert.deepEqual(result.pairWidth, { value: 1, exact: { numerator: '1', denominator: '1' } });
  assert.deepEqual(result.firstReduction, { value: 0, exact: { numerator: '0', denominator: '1' } });
  assert.deepEqual(result.secondReduction, { value: 0.8, exact: { numerator: '4', denominator: '5' } });
  assert.deepEqual(result.baselineReduction, { value: 1.8, exact: { numerator: '9', denominator: '5' } });
  assert.deepEqual(result.commonReadings, [
    { value: 0, exact: { numerator: '0', denominator: '1' } },
    { value: 1, exact: { numerator: '1', denominator: '1' } }
  ]);
  assert.deepEqual(result.worldMin.exactTargetValue, { numerator: '1', denominator: '2' });
  assert.deepEqual(result.worldMax.exactTargetValue, { numerator: '3', denominator: '2' });
  verifyPair(source, 'slope', 'offset', result);
});

test('threshold target retains exact pair widths and reconstructs both shared-reading worlds', () => {
  const source = { ...defaultProbeLedger(), target: 'threshold' };
  const result = evaluateProbePair(source, 'slope', 'offset');
  assert.deepEqual(result.baseWidth, { value: 0.8, exact: { numerator: '4', denominator: '5' } });
  assert.deepEqual(result.firstOnlyWidth, { value: 0.8, exact: { numerator: '4', denominator: '5' } });
  assert.deepEqual(result.secondOnlyWidth, { value: 0.8, exact: { numerator: '4', denominator: '5' } });
  assert.deepEqual(result.pairWidth, { value: 0.6, exact: { numerator: '3', denominator: '5' } });
  assert.deepEqual(result.commonReadings.map(reading => reading.exact), [exactRatio(0n), exactRatio(1n)]);
  verifyPair(source, 'slope', 'offset', result);
});

test('a square domain admits strict second-measurement improvement, and pair order is irrelevant', () => {
  const source = defaultProbeLedger();
  source.baseModel.factors = [{ id: 'offset', min: -1, max: 1 }, { id: 'slope', min: -1, max: 1 }];
  source.baseModel.constraints = [];
  source.baseModel.rows.forEach(row => {
    row.uncertainty = 0;
    row.loadings = row.group === 'A' ? { offset: 1, slope: 1 } : { offset: 0, slope: 0 };
  });
  source.candidates = [
    { id: 'x', label: 'x', coefficients: { offset: 1, slope: 0 }, error: 0.25 },
    { id: 'y', label: 'y', coefficients: { offset: 0, slope: 1 }, error: 0.25 }
  ];
  const xy = evaluateProbePair(source, 'x', 'y');
  const yx = evaluateProbePair(source, 'y', 'x');
  assert.deepEqual(xy.firstOnlyWidth, { value: 2.5, exact: { numerator: '5', denominator: '2' } });
  assert.deepEqual(xy.secondOnlyWidth, { value: 2.5, exact: { numerator: '5', denominator: '2' } });
  assert.deepEqual(xy.pairWidth, { value: 1, exact: { numerator: '1', denominator: '1' } });
  assert.deepEqual(xy.firstReduction, { value: 1.5, exact: { numerator: '3', denominator: '2' } });
  assert.deepEqual(xy.secondReduction, { value: 1.5, exact: { numerator: '3', denominator: '2' } });
  assert.deepEqual(xy.baselineReduction, { value: 3, exact: { numerator: '3', denominator: '1' } });
  for (const field of ['baseWidth', 'firstOnlyWidth', 'secondOnlyWidth', 'pairWidth', 'baselineReduction']) assert.deepEqual(xy[field], yx[field]);
  assert.deepEqual(xy.commonReadings.map(reading => reading.exact), yx.commonReadings.map(reading => reading.exact).reverse());
  verifyPair(source, 'x', 'y', xy);
  verifyPair(source, 'y', 'x', yx);
});

test('repeating one exact direction is allowed and cannot improve over that strip alone', () => {
  const source = defaultProbeLedger();
  const result = evaluateProbePair(source, 'slope', 'slope');
  assert.deepEqual(result.pairWidth, result.firstOnlyWidth);
  assert.deepEqual(result.pairWidth, result.secondOnlyWidth);
  assert.deepEqual(result.firstReduction, { value: 0, exact: { numerator: '0', denominator: '1' } });
  assert.deepEqual(result.secondReduction, { value: 0, exact: { numerator: '0', denominator: '1' } });
  verifyPair(source, 'slope', 'slope', result);
});

test('point and line domains preserve exact common readings and endpoint witnesses', () => {
  const pointSource = defaultProbeLedger();
  pointSource.baseModel.factors = [{ id: 'offset', min: 0, max: 0 }, { id: 'slope', min: 0, max: 0 }];
  pointSource.baseModel.constraints = [];
  const point = evaluateProbePair(pointSource, 'slope', 'offset');
  assert.deepEqual(point.pairWidth, { value: 0.8, exact: { numerator: '4', denominator: '5' } });
  verifyPair(pointSource, 'slope', 'offset', point);

  const lineSource = defaultProbeLedger();
  lineSource.baseModel.factors = [{ id: 'offset', min: -1, max: 1 }, { id: 'slope', min: 0, max: 0 }];
  lineSource.baseModel.constraints = [];
  const line = evaluateProbePair(lineSource, 'slope', 'offset');
  assert.deepEqual(line.pairWidth, { value: 0.8, exact: { numerator: '4', denominator: '5' } });
  verifyPair(lineSource, 'slope', 'offset', line);
});

test('non-decimal exact coefficient and noise metadata survive normalization and witness reconstruction', () => {
  const source = defaultProbeLedger();
  source.candidates.push({
    id: 'rational', label: 'exact rational', coefficients: { offset: 1 / 3, slope: 2 / 3 },
    exactCoefficients: { offset: exactRatio(1n, 3n), slope: exactRatio(2n, 3n) }, error: 1 / 7, exactError: exactRatio(1n, 7n)
  });
  const result = evaluateProbePair(source, 'rational', 'offset');
  assert.deepEqual(result.firstCandidate.exactCoefficients, { offset: exactRatio(1n, 3n), slope: exactRatio(2n, 3n) });
  assert.deepEqual(result.firstCandidate.exactError, exactRatio(1n, 7n));
  verifyPair(source, 'rational', 'offset', result);
});

test('empty regions and unknown or malformed candidate IDs fail closed', () => {
  const source = defaultProbeLedger();
  for (const [first, second] of [['missing', 'slope'], ['slope', 'missing'], [null, 'slope'], ['slope', 1], ['', 'slope']]) assert.throws(() => evaluateProbePair(source, first, second), /ID/);

  const emptySource = structuredClone(source);
  emptySource.baseModel.constraints.push(
    { id: 'offset-low', coefficients: { offset: 1 }, min: -2, max: -2 },
    { id: 'offset-high', coefficients: { offset: 1 }, min: 2, max: 2 }
  );
  const empty = evaluateProbePair(emptySource, 'slope', 'offset');
  assert.equal(empty.status, 'infeasible');
  for (const field of ['baseWidth', 'firstOnlyWidth', 'secondOnlyWidth', 'pairWidth', 'firstReduction', 'secondReduction', 'baselineReduction', 'worldMin', 'worldMax']) assert.equal(empty[field], null);
  assert.deepEqual(empty.commonReadings, []);
});

test('a pair cannot beat the best continuous single direction under the stated noise ratios', () => {
  const source = defaultProbeLedger();
  const single = designProbeDirection(source, 0.1, 1);
  const directions = [
    { offset: 1, slope: 0 },
    { offset: 0, slope: 1 },
    { offset: 0.5, slope: 0.5 },
    { offset: 0.5, slope: -0.5 }
  ];

  for (const firstDirection of directions) {
    for (const secondDirection of directions) {
      const pairSource = structuredClone(source);
      pairSource.candidates = [
        { id: 'first', label: 'first', error: 0.1, coefficients: firstDirection },
        { id: 'second', label: 'second', error: 0.2, coefficients: secondDirection }
      ];
      const pair = evaluateProbePair(pairSource, 'first', 'second');
      assert.ok(compare(ratio(pair.pairWidth.exact), ratio(single.worstCaseWidth.exact)) >= 0);
    }
  }

  const bestSource = structuredClone(source);
  const bestCandidate = structuredClone(single.candidate);
  bestCandidate.id = 'best-single';
  bestSource.candidates = [bestCandidate, {
    id: 'other', label: 'other', error: 0.2, coefficients: { offset: 1, slope: 0 }
  }];
  const pair = evaluateProbePair(bestSource, 'best-single', 'other');
  assert.deepEqual(pair.pairWidth, single.worstCaseWidth);

  const tighterSecond = designProbeDirection(source, 0.05, 0.5);
  for (const direction of directions) {
    const pairSource = structuredClone(source);
    const bestCandidate = structuredClone(tighterSecond.candidate);
    bestCandidate.id = 'best-second';
    pairSource.candidates = [{
      id: 'first', label: 'first', error: 0.2,
      coefficients: { offset: direction.offset, slope: direction.slope }
    }, bestCandidate];
    const pairResult = evaluateProbePair(pairSource, 'first', 'best-second');
    assert.ok(compare(ratio(pairResult.pairWidth.exact), ratio(tighterSecond.worstCaseWidth.exact)) >= 0);
    assert.deepEqual(pairResult.pairWidth, tighterSecond.worstCaseWidth);
  }
});
