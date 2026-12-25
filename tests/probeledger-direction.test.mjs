import assert from 'node:assert/strict';
import test from 'node:test';
import { conditionProbe, defaultProbeLedger, designProbeDirection, evaluateProbe } from '../public/probeledger/engine.mjs';

function ratio(numerator, denominator = 1n) {
  if (denominator < 0n) [numerator, denominator] = [-numerator, -denominator];
  let left = numerator < 0n ? -numerator : numerator;
  let right = denominator;
  while (right) [left, right] = [right, left % right];
  return { numerator: String(numerator / left), denominator: String(denominator / left) };
}

function scalar(numerator, denominator = 1n) {
  const exact = ratio(BigInt(numerator), BigInt(denominator));
  return { value: Number(exact.numerator) / Number(exact.denominator), exact };
}

function assertCandidateAnalysis(result) {
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.candidate.coefficients, result.coefficients);
  assert.equal(result.candidate.error, result.error);
  assert.deepEqual(result.candidate.exactCoefficients, result.exactCoefficients);
  assert.deepEqual(result.candidate.exactError, result.exactError);
  assert.ok(result.readingRange);
  assert.ok(result.criticalReadings.length > 0);
  assert.ok(result.worstCaseWidth);
  assert.ok(result.widthReduction);
  assert.ok(result.worstCaseReading);
  assert.ok(result.worstCaseInterval);
  assert.equal(result.criticalReadings.some(entry => entry.width.exact.numerator === result.worstCaseWidth.exact.numerator
    && entry.width.exact.denominator === result.worstCaseWidth.exact.denominator), true);
  assert.deepEqual(result.worstCaseWitnessMin.reading, result.worstCaseReading);
  assert.deepEqual(result.worstCaseWitnessMax.reading, result.worstCaseReading);
  assert.deepEqual(result.worstCaseWitnessMin.exactValue, result.worstCaseInterval.exact.min);
  assert.deepEqual(result.worstCaseWitnessMax.exactValue, result.worstCaseInterval.exact.max);
}

function assertMatchesExistingAnalysis(source, result) {
  const evaluated = evaluateProbe({ ...source, candidates: [result.candidate] });
  const candidate = evaluated.candidates[0];
  for (const field of ['id', 'label', 'coefficients', 'error', 'exactCoefficients', 'exactError', 'readingRange', 'criticalReadings', 'worstCaseWidth', 'widthReduction', 'worstCaseReading', 'worstCaseInterval']) {
    assert.deepEqual(result[field], candidate[field], field);
  }
  const conditioned = conditionProbe({ ...source, candidates: [result.candidate] }, result.candidate.id, result.worstCaseReading.exact);
  assert.equal(conditioned.status, 'ready');
  assert.deepEqual(conditioned.interval, result.worstCaseInterval);
  assert.deepEqual(conditioned.width, result.worstCaseWidth);
}

test('default difference and threshold designs return complete exact page candidates', () => {
  const differenceSource = defaultProbeLedger();
  const difference = designProbeDirection(differenceSource, 0.1);
  assertCandidateAnalysis(difference);
  assert.deepEqual(difference.target, 'difference');
  assert.deepEqual(difference.coefficients, { offset: 0, slope: 1 });
  assert.deepEqual(difference.exactCoefficients, { offset: ratio(0n), slope: ratio(1n) });
  assert.deepEqual(difference.exactError, ratio(1n, 10n));
  assert.deepEqual(difference.coefficientBudget, scalar(1));
  assert.deepEqual(difference.boxHalfWidth, scalar(1, 5));
  assert.deepEqual(difference.worstCaseWidth, scalar(1));
  assert.deepEqual(difference.widthReduction, scalar(9, 5));
  assert.equal(difference.boxInactive, false);
  assert.equal(difference.method, 'dual-arrangement');
  assertMatchesExistingAnalysis(differenceSource, difference);

  const thresholdSource = { ...defaultProbeLedger(), target: 'threshold' };
  const threshold = designProbeDirection(thresholdSource, 0.1);
  assertCandidateAnalysis(threshold);
  assert.deepEqual(threshold.target, 'threshold');
  assert.deepEqual(threshold.coefficients, { offset: 2 / 3, slope: 1 / 3 });
  assert.deepEqual(threshold.exactCoefficients, { offset: ratio(2n, 3n), slope: ratio(1n, 3n) });
  assert.deepEqual(threshold.worstCaseWidth, scalar(7, 10));
  assert.deepEqual(threshold.widthReduction, scalar(1, 10));
  assertMatchesExistingAnalysis(thresholdSource, threshold);
});

test('zero noise aligns exactly with the target and scales with the coefficient budget', () => {
  const difference = designProbeDirection(defaultProbeLedger(), 0);
  assertCandidateAnalysis(difference);
  assert.equal(difference.method, 'h-zero-target-aligned');
  assert.deepEqual(difference.exactCoefficients, { offset: ratio(0n), slope: ratio(1n) });
  assert.deepEqual(difference.worstCaseWidth, scalar(4, 5));
  assert.deepEqual(difference.readingRange.exact, { min: ratio(-1n), max: ratio(1n) });

  const thresholdSource = { ...defaultProbeLedger(), target: 'threshold' };
  const threshold = designProbeDirection(thresholdSource, 0);
  assert.equal(threshold.method, 'h-zero-target-aligned');
  assert.deepEqual(threshold.exactCoefficients, { offset: ratio(2n, 3n), slope: ratio(1n, 3n) });
  assert.deepEqual(threshold.worstCaseWidth, scalar(2, 5));

  const budgetTwo = designProbeDirection(defaultProbeLedger(), 0.1, 2);
  assertCandidateAnalysis(budgetTwo);
  assert.deepEqual(budgetTwo.coefficients, { offset: 0, slope: 2 });
  assert.deepEqual(budgetTwo.exactCoefficients, { offset: ratio(0n), slope: ratio(2n) });
  assert.deepEqual(budgetTwo.coefficientBudget, scalar(2));
  assert.deepEqual(budgetTwo.boxHalfWidth, scalar(1, 10));
  assert.deepEqual(budgetTwo.worstCaseWidth, scalar(9, 10));
  assert.deepEqual(budgetTwo.widthReduction, scalar(19, 10));
  assertMatchesExistingAnalysis(defaultProbeLedger(), budgetTwo);

  const halfBudget = designProbeDirection(defaultProbeLedger(), 0.1, 0.5);
  assert.deepEqual(halfBudget.coefficients, { offset: 0, slope: 0.5 });
  assert.deepEqual(halfBudget.exactCoefficients, { offset: ratio(0n), slope: ratio(1n, 2n) });
  assert.deepEqual(halfBudget.worstCaseWidth, scalar(6, 5));
});

test('point and line factor domains remain valid and report inactive boxes', () => {
  const pointSource = structuredClone(defaultProbeLedger());
  pointSource.baseModel.factors = [{ id: 'offset', min: 1, max: 1 }, { id: 'slope', min: 0, max: 0 }];
  const point = designProbeDirection(pointSource, 0.1);
  assertCandidateAnalysis(point);
  assert.equal(point.boxInactive, true);
  assert.deepEqual(point.coefficients, { offset: 0, slope: 0 });
  assert.deepEqual(point.worstCaseWidth, scalar(4, 5));
  assertMatchesExistingAnalysis(pointSource, point);

  const lineSource = structuredClone(defaultProbeLedger());
  lineSource.baseModel.factors = [{ id: 'offset', min: -2, max: 2 }, { id: 'slope', min: 0, max: 0 }];
  const line = designProbeDirection(lineSource, 0.1);
  assertCandidateAnalysis(line);
  assert.equal(line.boxInactive, true);
  assert.deepEqual(line.coefficients, { offset: 0, slope: 0 });
  assert.deepEqual(line.worstCaseWidth, scalar(4, 5));
  assertMatchesExistingAnalysis(lineSource, line);

  const zeroTargetSource = structuredClone(defaultProbeLedger());
  for (const row of zeroTargetSource.baseModel.rows) row.loadings = { offset: 0, slope: 0 };
  const zeroTarget = designProbeDirection(zeroTargetSource, 0);
  assertCandidateAnalysis(zeroTarget);
  assert.equal(zeroTarget.method, 'h-zero-target-aligned');
  assert.deepEqual(zeroTarget.coefficients, { offset: 0, slope: 0 });
  assert.equal(zeroTarget.boxInactive, true);
  assert.deepEqual(zeroTarget.worstCaseWidth, scalar(4, 5));
});

test('empty domains return a detached infeasible analysis without invented readings', () => {
  const source = structuredClone(defaultProbeLedger());
  source.baseModel.constraints.push({ id: 'impossible', coefficients: { offset: 1 }, min: 3, max: 3 });
  const result = designProbeDirection(source, 0.1);
  assert.equal(result.status, 'infeasible');
  assert.equal(result.base.status, 'infeasible');
  assert.equal(result.candidate.id, 'designed-direction');
  assert.deepEqual(result.coefficients, { offset: 0, slope: 0 });
  assert.deepEqual(result.exactCoefficients, { offset: ratio(0n), slope: ratio(0n) });
  assert.deepEqual(result.coefficientBudget, scalar(1));
  assert.equal(result.readingRange, null);
  assert.deepEqual(result.criticalReadings, []);
  assert.equal(result.worstCaseWidth, null);
  assert.equal(result.widthReduction, null);
  assert.equal(result.worstCaseReading, null);
  assert.equal(result.worstCaseInterval, null);
  assert.equal(result.boxHalfWidth, null);
  assert.equal(result.method, 'infeasible-base');
  assert.deepEqual(source.baseModel.constraints.at(-1), { id: 'impossible', coefficients: { offset: 1 }, min: 3, max: 3 });
});

test('error, budget and dimensional inputs are strictly validated', () => {
  const source = defaultProbeLedger();
  for (const error of [-1, NaN, Infinity, '0.1', null]) assert.throws(() => designProbeDirection(source, error), /误差|有限|number|数字/);
  for (const budget of [0, -1, NaN, Infinity, '1', null]) assert.throws(() => designProbeDirection(source, 0.1, budget), /预算|有限|number|数字/);

  const threeFactor = structuredClone(source);
  threeFactor.baseModel.factors.push({ id: 'third', min: 0, max: 1 });
  assert.throws(() => designProbeDirection(threeFactor, 0.1), /共享因子|二维|数量/);

  const before = structuredClone(source);
  const result = designProbeDirection(source, 0.1, 2);
  result.candidate.coefficients.slope = 999;
  result.exactCoefficients.slope.numerator = '999';
  assert.deepEqual(source, before);
});
