import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePairCouplingCompatibility, conditionProbePair, defaultProbeLedger } from '../public/probeledger/engine.mjs';

function exact(numerator, denominator = '1') { return { numerator, denominator }; }

function pointModel(firstHalfWidth = 0.25, secondHalfWidth = 0.25) {
  const source = defaultProbeLedger();
  source.baseModel.factors = [{ id: 'offset', min: 0, max: 0 }, { id: 'slope', min: 0, max: 0 }];
  source.baseModel.constraints = [];
  source.candidates = [
    { id: 'first', label: 'first', coefficients: { offset: 1 }, error: firstHalfWidth },
    { id: 'second', label: 'second', coefficients: { slope: 1 }, error: secondHalfWidth }
  ];
  return source;
}

test('shared-fraction compatibility is a continuous identified interval, not an alpha estimate', () => {
  const source = pointModel();
  const readings = [{ numerator: '1', denominator: '10' }, { numerator: '1', denominator: '10' }];
  const result = analyzePairCouplingCompatibility(source, 'first', 'second', ...readings);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.positive.sharedFractionRange.exact, { min: exact('0'), max: exact('1') });
  assert.deepEqual(result.negative.sharedFractionRange.exact, { min: exact('0'), max: exact('3', '5') });
  assert.deepEqual(result.positive.witnesses.maximum.sharedFraction.exact, exact('1'));
  assert.deepEqual(result.negative.witnesses.maximum.sharedFraction.exact, exact('3', '5'));
  for (const branch of [result.positive, result.negative]) {
    for (const endpoint of [branch.witnesses.minimum, branch.witnesses.maximum]) {
      assert.deepEqual(endpoint.world.readings.map(reading => reading.exact), result.commonReadings.map(reading => reading.exact));
      assert.equal(endpoint.sharedFraction.exact.denominator !== '0', true);
    }
  }
});

test('boundary readouts can pin one coupling direction and leave the opposite unidentified', () => {
  const source = pointModel();
  const result = analyzePairCouplingCompatibility(source, 'first', 'second',
    { numerator: '1', denominator: '4' }, { numerator: '-1', denominator: '4' });
  assert.deepEqual(result.positive.sharedFractionRange.exact, { min: exact('0'), max: exact('0') });
  assert.deepEqual(result.negative.sharedFractionRange.exact, { min: exact('0'), max: exact('1') });
});

test('a degenerate base line preserves its exact factor witnesses at both alpha boundaries', () => {
  const source = pointModel();
  source.baseModel.factors = [{ id: 'offset', min: -1, max: 1 }, { id: 'slope', min: 0, max: 0 }];
  const result = analyzePairCouplingCompatibility(source, 'first', 'second', 0.5, 0.05);
  for (const branch of [result.positive, result.negative]) {
    assert.deepEqual(branch.sharedFractionRange.exact, { min: exact('0'), max: exact('1') });
    const endpoint = branch.witnesses.maximum;
    const exactCondition = conditionProbePair(source, 'first', 'second', 0.5, 0.05, {
      noiseCoupling: branch.noiseCoupling, sharedFraction: endpoint.sharedFraction.value
    });
    assert.equal(exactCondition.status, 'ready');
  }
});

test('unequal half-widths preserve scaled exact facets rather than a correlation coefficient', () => {
  const source = pointModel(0.5, 0.25);
  const result = analyzePairCouplingCompatibility(source, 'first', 'second', 0.5, 0);
  assert.deepEqual(result.positive.sharedFractionRange.exact, { min: exact('0'), max: exact('1', '2') });
  assert.deepEqual(result.negative.sharedFractionRange.exact, { min: exact('0'), max: exact('1', '2') });
});

test('a non-square noise scale gives asymmetric exact ranges for opposite shared directions', () => {
  const source = pointModel(2, 1);
  const result = analyzePairCouplingCompatibility(source, 'first', 'second', 1, 0.5);
  assert.deepEqual(result.positive.sharedFractionRange.exact, { min: exact('0'), max: exact('1') });
  assert.deepEqual(result.negative.sharedFractionRange.exact, { min: exact('0'), max: exact('1', '2') });
  assert.equal(conditionProbePair(source, 'first', 'second', 1, 0.5, {
    noiseCoupling: 'negative', sharedFraction: 0.5
  }).status, 'ready');
  assert.equal(conditionProbePair(source, 'first', 'second', 1, 0.5, {
    noiseCoupling: 'negative', sharedFraction: 0.75
  }).status, 'infeasible');
});

test('default production readouts expose a feasible signed family rather than a fitted coefficient', () => {
  const source = { ...defaultProbeLedger(), target: 'threshold' };
  const result = analyzePairCouplingCompatibility(source, 'offset', 'slope', 1.2, 0.2);
  assert.deepEqual(result.positive.sharedFractionRange.exact, { min: exact('0'), max: exact('1') });
  assert.deepEqual(result.negative.sharedFractionRange.exact, { min: exact('0'), max: exact('0') });
  for (const noiseCoupling of ['positive', 'negative']) {
    const alpha = noiseCoupling === 'positive' ? 1 : 0;
    assert.equal(conditionProbePair(source, 'offset', 'slope', 1.2, 0.2, { noiseCoupling, sharedFraction: alpha }).status, 'ready');
  }
  assert.equal(conditionProbePair(source, 'offset', 'slope', 1.2, 0.2, {
    noiseCoupling: 'negative', sharedFraction: 0.01
  }).status, 'infeasible');
});

test('zero-width channels and an empty base domain do not invent a compatible fraction', () => {
  const oneZeroChannel = pointModel(0, 0.25);
  const lineNoise = analyzePairCouplingCompatibility(oneZeroChannel, 'first', 'second', 0, 0.25);
  assert.deepEqual(lineNoise.positive.sharedFractionRange.exact, { min: exact('0'), max: exact('1') });
  assert.deepEqual(lineNoise.negative.sharedFractionRange.exact, { min: exact('0'), max: exact('1') });
  assert.equal(analyzePairCouplingCompatibility(oneZeroChannel, 'first', 'second', 0, 0.26).positive.status, 'infeasible');

  const zeroNoise = pointModel(0, 0);
  const all = analyzePairCouplingCompatibility(zeroNoise, 'first', 'second', 0, 0);
  assert.deepEqual(all.positive.sharedFractionRange.exact, { min: exact('0'), max: exact('1') });
  assert.deepEqual(all.negative.sharedFractionRange.exact, { min: exact('0'), max: exact('1') });
  const none = analyzePairCouplingCompatibility(zeroNoise, 'first', 'second', 0.01, -0.01);
  assert.equal(none.positive.status, 'infeasible');
  assert.equal(none.negative.status, 'infeasible');
  const empty = pointModel();
  empty.baseModel.constraints.push({ id: 'empty', coefficients: { offset: 1 }, min: 3, max: 4 });
  const invalid = analyzePairCouplingCompatibility(empty, 'first', 'second', 0, 0);
  assert.equal(invalid.status, 'infeasible');
  assert.equal(invalid.positive.reason, 'base-model-infeasible');
  assert.equal(invalid.negative.reason, 'base-model-infeasible');
});
