import assert from 'node:assert/strict';
import test from 'node:test';
import { simulateObservation } from '../public/stillflow/engine.mjs';
import { flowDomain, inferFlowRange, predictFlowExperiment } from '../public/stillflow/inference.mjs';

function approximately(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
}

function containsFlow(source, flow) {
  return flow > source.min && flow < source.max
    || flow === source.min && source.minInclusive
    || flow === source.max && source.maxInclusive;
}

test('unchanged level observations retain the complete fixed flow domain', () => {
  for (const experimentId of ['watch', 'fine-watch']) {
    for (const precision of [0.1, 0.01, 0.000001]) {
      const reading = simulateObservation('balanced', experimentId, { minutes: 10, precision });
      assert.deepEqual(inferFlowRange([reading]), {
        status: 'compatible',
        range: flowDomain
      });
    }
  }
});

test('a ten-minute 0.8 litre meter reading inverts to a half-open flow interval', () => {
  const reading = simulateObservation('balanced', 'meter', { minutes: 10, precision: 0.1 });
  const result = inferFlowRange([{ ...reading, rawValue: 99, interval: { min: 99, max: 100 } }]);
  assert.deepEqual(result, {
    status: 'compatible',
    range: { min: 0.075, max: 0.085, minInclusive: true, maxInclusive: false }
  });
});

test('a ten-minute 8.7 centimetre isolation reading reverses endpoint openness', () => {
  const reading = simulateObservation('balanced', 'isolate', { minutes: 10, precision: 0.1 });
  assert.deepEqual(inferFlowRange([reading]), {
    status: 'compatible',
    range: { min: 0.075, max: 0.081, minInclusive: false, maxInclusive: true }
  });
});

test('independent meter and isolation readings intersect without accumulating time', () => {
  const meter = simulateObservation('balanced', 'meter', { minutes: 10, precision: 0.1 });
  const isolate = simulateObservation('balanced', 'isolate', { minutes: 10, precision: 0.1 });
  assert.deepEqual(inferFlowRange([meter, isolate]), {
    status: 'compatible',
    range: { min: 0.075, max: 0.081, minInclusive: false, maxInclusive: true }
  });
});

test('tracer observations constrain the source flow analytically', () => {
  const reading = simulateObservation('balanced', 'tracer', { minutes: 10, precision: 1 });
  const result = inferFlowRange([reading]);
  assert.equal(result.status, 'compatible');
  assert.ok(result.range);
  assert.ok(containsFlow(result.range, 0.08));
  assert.ok(result.range.max < 0.09);
  assert.ok(result.range.min > 0.07);
});

test('repeating a deterministic reading leaves the inferred range unchanged', () => {
  const reading = simulateObservation('balanced', 'meter', { minutes: 10, precision: 0.1 });
  const once = inferFlowRange([reading]);
  const repeated = inferFlowRange([reading, { ...reading, rawValue: -1, interval: null }]);
  assert.deepEqual(repeated, once);
});

test('contradictory meter readings produce an empty compatible set', () => {
  const still = simulateObservation('still', 'meter', { minutes: 10, precision: 0.1 });
  const fast = simulateObservation('fast', 'meter', { minutes: 10, precision: 0.1 });
  assert.deepEqual(inferFlowRange([still, fast]), { status: 'incompatible', range: null });
});

test('predictions partition the domain, clip both endpoints, and expose target widths', () => {
  const meterPrediction = predictFlowExperiment(flowDomain, 'meter', { minutes: 20, precision: 0.1 });
  assert.equal(meterPrediction.outcomes[0].range.min, 0);
  assert.equal(meterPrediction.outcomes[0].range.minInclusive, true);
  assert.equal(meterPrediction.outcomes.at(-1).range.max, flowDomain.max);
  assert.equal(meterPrediction.outcomes.at(-1).range.maxInclusive, true);
  for (let index = 1; index < meterPrediction.outcomes.length; index += 1) {
    const previous = meterPrediction.outcomes[index - 1].range;
    const current = meterPrediction.outcomes[index].range;
    approximately(previous.max, current.min);
    assert.equal(previous.maxInclusive, false);
    assert.equal(current.minInclusive, true);
  }
  assert.equal(meterPrediction.outcomes.length, 33);
  approximately(meterPrediction.worstCaseWidth, 0.005);
  approximately(meterPrediction.bestCaseWidth, 0.0025);

  const isolatePrediction = predictFlowExperiment(flowDomain, 'isolate', { minutes: 12, precision: 0.1 });
  assert.equal(isolatePrediction.outcomes[0].value < isolatePrediction.outcomes.at(-1).value, true);
  approximately(isolatePrediction.worstCaseWidth, 0.005);
  approximately(isolatePrediction.bestCaseWidth, 0.0025);
  assert.ok(isolatePrediction.outcomes.some(({ range }) => {
    return Math.abs((range.max - range.min) - 0.005) <= 1e-12;
  }));
});
