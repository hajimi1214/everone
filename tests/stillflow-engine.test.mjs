import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hypotheses,
  experimentTypes,
  simulateObservation,
  predictExperiment,
  compatibleHypotheses,
  sampleSeries
} from '../public/stillflow/engine.mjs';

const allIds = hypotheses.map(({ id }) => id);

function approximately(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

test('watching level leaves all four mechanisms indistinguishable at every supported duration', () => {
  for (const minutes of [1, 10, 30]) {
    for (const precision of [0.1, 0.000001]) {
      assert.deepEqual(predictExperiment(allIds, 'watch', { minutes, precision }), [
        { value: 10, unit: 'cm', precision, hypothesisIds: allIds }
      ]);
      for (const hypothesis of hypotheses) {
        const reading = simulateObservation(hypothesis.id, 'watch', { minutes, precision });
        assert.equal(reading.rawValue, 10);
        assert.equal(reading.retainedLitres, 6);
        assert.deepEqual(compatibleHypotheses([reading]), allIds);
      }
    }
  }
});

test('fine-watch improves displayed precision without revealing balanced flow', () => {
  for (const minutes of [1, 10, 30]) {
    const standard = predictExperiment(allIds, 'watch', { minutes });
    const finer = predictExperiment(allIds, 'fine-watch', { minutes });
    assert.equal(standard.length, 1);
    assert.equal(finer.length, 1);
    assert.deepEqual(finer[0], {
      value: 10, unit: 'cm', precision: 0.01, hypothesisIds: allIds
    });
    for (const hypothesis of hypotheses) {
      const standardReading = simulateObservation(hypothesis.id, 'watch', { minutes });
      const fineReading = simulateObservation(hypothesis.id, 'fine-watch', { minutes });
      assert.equal(fineReading.rawValue, standardReading.rawValue);
      assert.deepEqual(compatibleHypotheses([fineReading]), allIds);
    }
  }
});

test('a short coarse isolation reading cannot rule out slow flow, but finer or longer readings can', () => {
  const coarse = simulateObservation('slow', 'isolate', { minutes: 1 });
  assert.equal(coarse.value, 10);
  assert.ok(coarse.rawValue < 10);
  assert.deepEqual(compatibleHypotheses([coarse]), ['still', 'slow']);
  assert.deepEqual(compatibleHypotheses([
    simulateObservation('slow', 'isolate', { minutes: 1, precision: 0.01 })
  ]), ['slow']);
  assert.deepEqual(compatibleHypotheses([
    simulateObservation('slow', 'isolate', { minutes: 10 })
  ]), ['slow']);
  assert.deepEqual(compatibleHypotheses([
    simulateObservation('slow', 'meter', { minutes: 1 })
  ]), ['still', 'slow']);
});

test('isolation and supply-meter readings separate hypotheses while conserving water on independent runs', () => {
  for (const experimentId of ['isolate', 'meter']) {
    assert.equal(predictExperiment(allIds, experimentId).length, 4);
    for (const hypothesis of hypotheses) {
      const reading = simulateObservation(hypothesis.id, experimentId);
      assert.deepEqual(compatibleHypotheses([reading]), [hypothesis.id]);
    }
  }
  for (const hypothesis of hypotheses) {
    for (const minutes of [1, 10, 30]) {
      const isolated = simulateObservation(hypothesis.id, 'isolate', { minutes });
      approximately(isolated.retainedLitres + isolated.throughputLitres, 6);
      approximately(isolated.rawValue, (6 - hypothesis.flow * minutes) / 0.6);
      for (const experimentId of ['watch', 'tracer', 'meter']) {
        const reading = simulateObservation(hypothesis.id, experimentId, { minutes });
        const suppliedLitres = hypothesis.flow * minutes;
        approximately(6 + suppliedLitres - reading.throughputLitres, reading.retainedLitres);
        assert.equal(reading.retainedLitres, 6);
        approximately(reading.throughputLitres, hypothesis.flow * minutes);
      }
      approximately(simulateObservation(hypothesis.id, 'meter', { minutes }).rawValue,
        hypothesis.flow * minutes);
      assert.deepEqual(simulateObservation(hypothesis.id, 'isolate', { minutes }), isolated);
    }
  }
});

test('tracer series obey perfect-mixing mass balance including zero time and zero flow', () => {
  for (const hypothesis of hypotheses) {
    const series = sampleSeries(hypothesis.id, 'tracer', { minutes: 30 });
    assert.equal(series.length, 61);
    assert.equal(series[0].minutes, 0);
    assert.equal(series[0].rawValue, 0);
    assert.equal(series[0].throughputLitres, 0);
    assert.deepEqual(series.at(-1), simulateObservation(hypothesis.id, 'tracer', { minutes: 30 }));
    for (const [index, reading] of series.entries()) {
      const remainingDyeFraction = Math.exp(-hypothesis.flow * reading.minutes / 6);
      const escapedDyeFraction = reading.rawValue / 100;
      approximately(remainingDyeFraction + escapedDyeFraction, 1);
      assert.equal(reading.retainedLitres, 6);
      assert.ok(reading.rawValue >= 0 && reading.rawValue <= 100);
      if (hypothesis.flow === 0) assert.equal(reading.rawValue, 0);
      if (index > 0) {
        assert.ok(reading.minutes > series[index - 1].minutes);
        assert.ok(reading.rawValue >= series[index - 1].rawValue);
      }
    }
  }
  assert.deepEqual(compatibleHypotheses([sampleSeries('still', 'watch')[0]]), allIds);
  approximately(simulateObservation('fast', 'tracer', { minutes: 30 }).rawValue,
    100 * (1 - Math.exp(-0.8)));
});

test('a ledger intersects coarse prediction sets without treating independent experiments as cumulative time', () => {
  const meter = simulateObservation('balanced', 'meter', { minutes: 10, precision: 2 });
  const isolate = simulateObservation('balanced', 'isolate', { minutes: 10, precision: 2 });
  assert.deepEqual(compatibleHypotheses([meter]), ['still', 'slow', 'balanced']);
  assert.deepEqual(compatibleHypotheses([isolate]), ['balanced', 'fast']);
  assert.deepEqual(compatibleHypotheses([meter, isolate]), ['balanced']);
  assert.deepEqual(compatibleHypotheses([isolate, meter, isolate]), ['balanced']);
  assert.deepEqual(compatibleHypotheses([meter, isolate], ['fast', 'balanced']), ['balanced']);
  assert.deepEqual(compatibleHypotheses([
    simulateObservation('still', 'meter'), simulateObservation('fast', 'meter')
  ]), []);
  const displayedOnly = { ...meter, rawValue: 1000, interval: { min: 999, max: 1001 } };
  assert.deepEqual(compatibleHypotheses([displayedOnly]), ['still', 'slow', 'balanced']);
  assert.deepEqual(compatibleHypotheses([]), allIds);
});

test('readings use Math.round with nonnegative half-open bins and fractional-duration series', () => {
  const tie = simulateObservation('slow', 'meter', { minutes: 5, precision: 0.2 });
  assert.equal(tie.rawValue, 0.1);
  assert.equal(tie.value, 0.2);
  assert.equal(tie.interval.min, 0.1);
  approximately(tie.interval.max, 0.3);
  const zero = simulateObservation('still', 'meter');
  assert.deepEqual(zero.interval, { min: 0, max: 0.05 });
  for (const hypothesis of hypotheses) {
    for (const experiment of experimentTypes) {
      for (const precision of [0.000001, 0.01, 0.1, 1, 2, 100]) {
        const reading = simulateObservation(hypothesis.id, experiment.id, { minutes: 7.25, precision });
        assert.equal(reading.value, Math.round(reading.rawValue / precision) * precision);
        assert.ok(reading.interval.min <= reading.rawValue);
        assert.ok(reading.rawValue < reading.interval.max);
        assert.ok(compatibleHypotheses([reading]).includes(hypothesis.id));
      }
      const series = sampleSeries(hypothesis.id, experiment.id, { minutes: 7.25 });
      assert.equal(series.length, 61);
      assert.equal(series.at(-1).minutes, 7.25);
      assert.deepEqual(series.at(-1), simulateObservation(hypothesis.id, experiment.id, { minutes: 7.25 }));
    }
  }
});

test('metadata and caller inputs stay immutable while returned groups, intervals and series are detached', () => {
  assert.ok(Object.isFrozen(hypotheses));
  assert.ok(Object.isFrozen(experimentTypes));
  for (const entry of [...hypotheses, ...experimentTypes]) assert.ok(Object.isFrozen(entry));
  assert.throws(() => { hypotheses[1].flow = 99; }, TypeError);
  assert.throws(() => experimentTypes.push({ id: 'other' }), TypeError);
  const candidates = deepFreeze([...allIds]);
  const options = deepFreeze({ minutes: 10, precision: 0.1 });
  const ledger = deepFreeze([simulateObservation('slow', 'meter', options)]);
  const before = JSON.stringify({ candidates, options, ledger });
  const groups = predictExperiment(candidates, 'watch', options);
  groups[0].hypothesisIds.pop();
  groups[0].value = 0;
  assert.deepEqual(predictExperiment(candidates, 'watch', options)[0].hypothesisIds, allIds);
  const retained = compatibleHypotheses(ledger, candidates);
  retained.push('fast');
  assert.deepEqual(compatibleHypotheses(ledger, candidates), ['slow']);
  const reading = simulateObservation('slow', 'meter', options);
  reading.interval.min = -100;
  assert.ok(simulateObservation('slow', 'meter', options).interval.min >= 0);
  const series = sampleSeries('slow', 'watch', options);
  series[0].interval.min = -100;
  series[0].retainedLitres = 0;
  assert.ok(series[1].interval.min >= 0);
  assert.equal(sampleSeries('slow', 'watch', options)[0].retainedLitres, 6);
  assert.equal(JSON.stringify({ candidates, options, ledger }), before);
});

test('all entry points reject malformed IDs, times, precision, candidates and ledger readings', () => {
  for (const id of ['unknown', '__proto__', null, undefined, 0]) {
    assert.throws(() => simulateObservation(id, 'watch'));
    assert.throws(() => sampleSeries(id, 'watch'));
    assert.throws(() => predictExperiment([id], 'watch'));
    assert.throws(() => compatibleHypotheses([], [id]));
    assert.throws(() => simulateObservation('still', id));
    assert.throws(() => sampleSeries('still', id));
    assert.throws(() => predictExperiment(allIds, id));
  }
  for (const minutes of [NaN, Infinity, -Infinity, 0, -1, 30.01, '10', null]) {
    assert.throws(() => simulateObservation('still', 'watch', { minutes }));
    assert.throws(() => sampleSeries('still', 'watch', { minutes }));
    assert.throws(() => predictExperiment(allIds, 'watch', { minutes }));
  }
  for (const precision of [NaN, Infinity, -Infinity, 0, -1, 0.0000001, Number.MIN_VALUE, '0.1', null]) {
    assert.throws(() => simulateObservation('slow', 'meter', { precision }));
    assert.throws(() => sampleSeries('slow', 'meter', { precision }));
    assert.throws(() => predictExperiment(allIds, 'meter', { precision }));
  }
  for (const options of [null, [], 10, 'options']) {
    assert.throws(() => simulateObservation('slow', 'meter', options));
    assert.throws(() => sampleSeries('slow', 'meter', options));
    assert.throws(() => predictExperiment(allIds, 'meter', options));
  }
  for (const candidates of [null, 'still', {}, ['slow', 'slow']]) {
    assert.throws(() => predictExperiment(candidates, 'watch'));
    assert.throws(() => compatibleHypotheses([], candidates));
  }
  const valid = simulateObservation('slow', 'meter');
  for (const invalid of [
    null, [], {},
    { ...valid, experimentId: 'unknown' },
    { ...valid, minutes: undefined },
    { ...valid, precision: undefined },
    { ...valid, precision: NaN },
    { ...valid, unit: 'cm' },
    { ...valid, value: NaN },
    { ...valid, value: Infinity },
    { ...valid, value: -0.1 },
    { ...valid, value: 0.23 }
  ]) {
    assert.throws(() => compatibleHypotheses([invalid]));
    assert.throws(() => compatibleHypotheses([invalid], []));
  }
  assert.deepEqual(compatibleHypotheses([sampleSeries('slow', 'watch')[0]]), allIds);
  assert.throws(() => compatibleHypotheses([{ ...valid, minutes: 30.01 }]));
  assert.throws(() => compatibleHypotheses(null));
  assert.deepEqual(predictExperiment([], 'watch'), []);
  assert.deepEqual(compatibleHypotheses([], []), []);
});
