import assert from 'node:assert/strict';
import test from 'node:test';
import { compareFactorLedger } from '../public/factorledger/engine.mjs';
import { conditionProbe, conditionProbePair, defaultProbeLedger, evaluateProbePair } from '../public/probeledger/engine.mjs';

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
function mean(values) { return rational(sum(values).numerator, sum(values).denominator * BigInt(values.length)); }
function dot(first, second) { return sum(first.map((value, index) => multiply(value, second[index]))); }

function squareSource(error = 0.25) {
  const source = defaultProbeLedger();
  source.baseModel.factors = [{ id: 'offset', min: -1, max: 1 }, { id: 'slope', min: -1, max: 1 }];
  source.baseModel.constraints = [];
  source.baseModel.rows.forEach(row => {
    row.uncertainty = 0;
    row.loadings = row.group === 'A' ? { offset: 1, slope: 1 } : { offset: 0, slope: 0 };
  });
  source.candidates = [
    { id: 'x', label: 'x', coefficients: { offset: 1, slope: 0 }, error },
    { id: 'y', label: 'y', coefficients: { offset: 0, slope: 1 }, error }
  ];
  return source;
}

function verifyWorld(source, result, world, endpoint, maximize) {
  const axes = source.baseModel.factors.map(factor => factor.id);
  const factors = axes.map(axis => ratio(world.exactFactorValues[axis]));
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
  const actuals = world.rows.map((row, index) => {
    const original = source.baseModel.rows[index];
    const sign = original.group === 'A' ? 1 : source.target === 'difference' ? -1 : 0;
    const rowError = multiply(decimal(original.uncertainty), rational(BigInt(sign * (maximize ? 1 : -1))));
    assert.deepEqual(row.exactError, exact(rowError));
    const actual = add(add(decimal(original.value), rowError), dot(axes.map(axis => decimal(original.loadings[axis] ?? 0)), factors));
    assert.deepEqual(row.exactActual, exact(actual));
    return actual;
  });
  const groupMean = group => mean(actuals.filter((_value, index) => source.baseModel.rows[index].group === group));
  const means = { A: groupMean('A'), B: groupMean('B') };
  assert.deepEqual(world.exactGroupMeans, { A: exact(means.A), B: exact(means.B) });
  const target = subtract(means.A, source.target === 'difference' ? means.B : decimal(source.baseModel.threshold));
  assert.deepEqual(world.exactTargetValue, exact(target));
  assert.deepEqual(world.exactTargetValue, endpoint);
  for (let index = 0; index < 2; index += 1) {
    const candidate = index === 0 ? result.firstCandidate : result.secondCandidate;
    const coefficients = axes.map(axis => candidate.exactCoefficients?.[axis]
      ? ratio(candidate.exactCoefficients[axis])
      : decimal(candidate.coefficients[axis] ?? 0));
    const noise = ratio(world.readingNoises[index].exact);
    assert.deepEqual(world.readings[index], result.commonReadings[index]);
    assert.deepEqual(exact(add(dot(coefficients, factors), noise)), result.commonReadings[index].exact);
    assert.ok(compare(noise, rational(-decimal(candidate.error).numerator, decimal(candidate.error).denominator)) >= 0);
    assert.ok(compare(noise, decimal(candidate.error)) <= 0);
  }
}

test('worst ex-ante common readings reproduce pair width and both exact target endpoints', () => {
  const source = defaultProbeLedger();
  const pair = evaluateProbePair(source, 'slope', 'offset', { noiseCoupling: 'independent' });
  const condition = conditionProbePair(source, 'slope', 'offset', pair.commonReadings[0].exact, pair.commonReadings[1].exact, { noiseCoupling: 'independent' });
  assert.equal(condition.status, 'ready');
  assert.deepEqual(condition.commonReadings, pair.commonReadings);
  assert.deepEqual(condition.readingRegion, pair.readingRegion);
  assert.deepEqual(condition.width, pair.pairWidth);
  assert.deepEqual(condition.interval.exact, {
    min: condition.worldMin.exactTargetValue,
    max: condition.worldMax.exactTargetValue
  });
  verifyWorld(source, condition, condition.worldMin, condition.interval.exact.min, false);
  verifyWorld(source, condition, condition.worldMax, condition.interval.exact.max, true);
});

test('identical user readings can yield different exact intervals under independent and anti-correlated noise', () => {
  const source = squareSource();
  const readings = [0, 0];
  const independent = conditionProbePair(source, 'x', 'y', ...readings);
  const negative = conditionProbePair(source, 'x', 'y', ...readings, { noiseCoupling: 'negative' });
  assert.equal(independent.status, 'ready');
  assert.deepEqual(independent.width, { value: 1, exact: { numerator: '1', denominator: '1' } });
  assert.equal(negative.status, 'ready');
  assert.deepEqual(negative.width, { value: 0, exact: { numerator: '0', denominator: '1' } });
  assert.deepEqual(negative.worldMin.exactTargetValue, negative.worldMax.exactTargetValue);
  verifyWorld(source, independent, independent.worldMin, independent.interval.exact.min, false);
  verifyWorld(source, independent, independent.worldMax, independent.interval.exact.max, true);
  verifyWorld(source, negative, negative.worldMin, negative.interval.exact.min, false);
  verifyWorld(source, negative, negative.worldMax, negative.interval.exact.max, true);
});

test('individually feasible default readings can be jointly infeasible under negative coupling', () => {
  const source = { ...defaultProbeLedger(), target: 'threshold' };
  for (const [id, reading] of [['offset', 1.2], ['slope', 0.2]]) assert.equal(conditionProbe(source, id, reading).status, 'ready');
  const independent = conditionProbePair(source, 'offset', 'slope', 1.2, 0.2, { noiseCoupling: 'independent' });
  const negative = conditionProbePair(source, 'offset', 'slope', 1.2, 0.2, { noiseCoupling: 'negative' });
  assert.equal(independent.status, 'ready');
  assert.deepEqual(independent.interval.exact, { min: { numerator: '17', denominator: '10' }, max: { numerator: '21', denominator: '10' } });
  assert.equal(negative.status, 'infeasible');
  assert.deepEqual(negative.factorRegion, []);
  assert.equal(negative.interval, null);
  assert.equal(negative.width, null);
  assert.equal(negative.worldMin, null);
  assert.equal(negative.worldMax, null);
  assert.equal(negative.infeasibilityCause, 'readings-outside-joint-domain');
  assert.ok(negative.readingViolations.length > 0);
  for (const violation of negative.readingViolations) {
    const normal = [ratio(violation.firstCoefficient.exact), ratio(violation.secondCoefficient.exact)];
    const limit = ratio(violation.limit.exact);
    const readingProjection = dot(normal, negative.commonReadings.map(reading => ratio(reading.exact)));
    const excess = subtract(readingProjection, limit);
    assert.ok(compare(excess, rational(0n)) > 0);
    assert.deepEqual(violation.readingProjection.exact, exact(readingProjection));
    assert.deepEqual(violation.excess.exact, exact(excess));
    assert.ok(negative.readingRegion.every(point => compare(dot(normal, [ratio(point.first.exact), ratio(point.second.exact)]), limit) <= 0));
  }
});

test('a pre-existing empty factor domain is distinguished from incompatible readings', () => {
  const source = { ...defaultProbeLedger(), target: 'threshold' };
  source.baseModel.constraints.push({ id: 'excluded-offset', coefficients: { offset: 1 }, min: 5, max: 6 });
  const result = conditionProbePair(source, 'offset', 'slope', 1.2, 0.2, { noiseCoupling: 'negative' });
  assert.equal(result.status, 'infeasible');
  assert.equal(result.infeasibilityCause, 'base-model-infeasible');
  assert.deepEqual(result.readingViolations, []);
  assert.deepEqual(result.readingRegion, []);
  assert.equal(result.worldMin, null);
});

test('zero-width point and line noise regions preserve exact factor-domain degeneracy', () => {
  const source = squareSource(0);
  const pointSource = structuredClone(source);
  pointSource.baseModel.factors = [{ id: 'offset', min: 0, max: 0 }, { id: 'slope', min: 0, max: 0 }];
  const point = conditionProbePair(pointSource, 'x', 'y', 0, 0, { noiseCoupling: 'negative' });
  assert.equal(point.status, 'ready');
  assert.equal(point.factorRegion.length, 1);
  assert.deepEqual(point.noiseRegion.map(vertex => [vertex.first.exact, vertex.second.exact]), [[
    { numerator: '0', denominator: '1' }, { numerator: '0', denominator: '1' }
  ]]);

  const lineSource = structuredClone(source);
  lineSource.baseModel.factors = [{ id: 'offset', min: -1, max: 1 }, { id: 'slope', min: 0, max: 0 }];
  lineSource.candidates = [
    { id: 'x', label: 'zero-direction', coefficients: {}, error: 0 },
    { id: 'y', label: 'zero-direction-again', coefficients: {}, error: 0 }
  ];
  const line = conditionProbePair(lineSource, 'x', 'y', 0, 0, { noiseCoupling: 'positive' });
  assert.equal(line.status, 'ready');
  assert.equal(line.factorRegion.length, 2);
  assert.deepEqual(line.interval.exact, { min: { numerator: '0', denominator: '1' }, max: { numerator: '2', denominator: '1' } });

  const noisyPointSource = structuredClone(pointSource);
  noisyPointSource.candidates.forEach(candidate => { candidate.error = 0.25; });
  const noisyPoint = conditionProbePair(noisyPointSource, 'x', 'y', 0.1, -0.2, { noiseCoupling: 'independent' });
  assert.equal(noisyPoint.status, 'ready');
  assert.equal(noisyPoint.factorRegion.length, 1);
});

test('nonterminating readings stay exact and match a Factor Ledger strip oracle', () => {
  const source = { ...defaultProbeLedger(), target: 'threshold' };
  const firstReading = { numerator: '1', denominator: '3' };
  const secondReading = { numerator: '1', denominator: '1' };
  const result = conditionProbePair(source, 'slope', 'offset', firstReading, secondReading);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.commonReadings, [
    { value: 1 / 3, exact: firstReading },
    { value: 1, exact: secondReading }
  ]);
  verifyWorld(source, result, result.worldMin, result.interval.exact.min, false);
  verifyWorld(source, result, result.worldMax, result.interval.exact.max, true);

  const oracleModel = { ...defaultProbeLedger(), target: 'threshold' };
  const oracleCondition = conditionProbePair(oracleModel, 'slope', 'offset', 0.5, 1);
  const oracle = structuredClone(oracleModel.baseModel);
  oracle.constraints.push(
    { id: 'observed-slope', coefficients: { offset: 0, slope: 1 }, min: 0.4, max: 0.6 },
    { id: 'observed-offset', coefficients: { offset: 1, slope: 0 }, min: 0.95, max: 1.05 }
  );
  const comparison = compareFactorLedger(oracle);
  assert.equal(comparison.status, 'ready');
  assert.deepEqual(oracleCondition.interval, comparison.claims.threshold.interval);
});

test('results detach model, exact region and witnesses, and inputs remain untouched', () => {
  const source = structuredClone(defaultProbeLedger());
  const before = structuredClone(source);
  const result = conditionProbePair(source, 'slope', 'offset', 0.5, 0.75, { noiseCoupling: 'negative' });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  result.model.baseModel.rows[0].value = 999;
  result.noiseRegion[0].first.exact.numerator = '999';
  result.factorRegion[0].exactValues.offset.numerator = '999';
  result.worldMin.rows[0].exactActual.numerator = '999';
  assert.deepEqual(source, before);
  assert.deepEqual(conditionProbePair(source, 'slope', 'offset', 0.5, 0.75, { noiseCoupling: 'negative' }), conditionProbePair(structuredClone(source), 'slope', 'offset', 0.5, 0.75, { noiseCoupling: 'negative' }));
});

test('invalid IDs, readings and options reject before returning a partial condition', () => {
  const source = defaultProbeLedger();
  for (const [firstId, secondId] of [['missing', 'slope'], ['slope', 'missing'], ['', 'slope'], [1, 'slope']]) {
    assert.throws(() => conditionProbePair(source, firstId, secondId, 0, 0), /ID/);
  }
  for (const reading of [NaN, Infinity, '1/3', null, { numerator: '1', denominator: '0' }, { numerator: '01', denominator: '2' }, { numerator: 1, denominator: '2' }]) {
    assert.throws(() => conditionProbePair(source, 'slope', 'offset', reading, 0));
    assert.throws(() => conditionProbePair(source, 'slope', 'offset', 0, reading));
  }
  for (const options of [null, [], { extra: true }, { noiseCoupling: 'partial' }, { noiseCoupling: 'independent', sharedFraction: 0.1 }, { noiseCoupling: 'positive', sharedFraction: 1.1 }]) {
    assert.throws(() => conditionProbePair(source, 'slope', 'offset', 0, 0, options));
  }
});
