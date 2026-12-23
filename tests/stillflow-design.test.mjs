import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultInstruments, designExperiments } from '../public/stillflow/design.mjs';
import { experimentTypes } from '../public/stillflow/engine.mjs';
import { flowDomain, inferFlowRange, predictFlowExperiment } from '../public/stillflow/inference.mjs';

function approximately(actual, expected, tolerance = 1e-14) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
}

function meterReading(value, precision = 0.1, minutes = 10) {
  return { experimentId: 'meter', minutes, value, precision, unit: 'L' };
}

test('default design evaluates the full range analytically and reaches the requested width', () => {
  const result = designExperiments([]);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.range, flowDomain);
  assert.notStrictEqual(result.range, flowDomain);
  assert.equal(result.targetWidth, 0.005);
  assert.equal(result.maxMinutes, 30);
  assert.equal(result.alreadySatisfied, false);
  assert.deepEqual(defaultInstruments, [
    { experimentId: 'watch', precision: 0.1 },
    { experimentId: 'isolate', precision: 0.1 },
    { experimentId: 'tracer', precision: 1 },
    { experimentId: 'meter', precision: 0.1 }
  ]);
  assert.ok(Object.isFrozen(defaultInstruments));
  assert.ok(defaultInstruments.every(Object.isFrozen));
  assert.deepEqual(result.series.map(({ experimentId }) => experimentId),
    defaultInstruments.map(({ experimentId }) => experimentId));
  for (const series of result.series) {
    assert.equal(series.unit, experimentTypes.find(({ id }) => id === series.experimentId).unit);
    assert.equal(series.samples.length, 30);
    for (const [index, sample] of series.samples.entries()) {
      const minutes = index + 1;
      const prediction = predictFlowExperiment(flowDomain, series.experimentId, {
        minutes, precision: series.precision
      });
      assert.deepEqual(sample, {
        minutes,
        worstCaseWidth: prediction.worstCaseWidth,
        bestCaseWidth: prediction.bestCaseWidth,
        outcomeCount: prediction.outcomes.length
      });
    }
    assert.deepEqual(series.best, series.samples[series.best.minutes - 1]);
    assert.equal(series.best.worstCaseWidth, Math.min(...series.samples.map(({ worstCaseWidth }) => worstCaseWidth)));
  }
  const byId = new Map(result.series.map((series) => [series.experimentId, series]));
  assert.equal(byId.get('isolate').earliest.minutes, 12);
  assert.equal(byId.get('meter').earliest.minutes, 20);
  assert.equal(byId.get('watch').earliest, null);
  assert.equal(byId.get('watch').best.minutes, 1);
  const tighter = designExperiments([], {
    targetWidth: 0.005 - 1e-13, maxMinutes: 21,
    instruments: [{ experimentId: 'isolate', precision: 0.1 }, { experimentId: 'meter', precision: 0.1 }]
  });
  assert.deepEqual(tighter.series.map(({ earliest }) => earliest.minutes), [13, 21]);
  result.series[0].precision = 9;
  result.series[0].unit = 'changed';
  assert.equal(defaultInstruments[0].precision, 0.1);
  assert.equal(experimentTypes[0].unit, 'cm');
});

test('an already satisfied target still evaluates positive-time trials without mutating inputs', () => {
  const observations = Object.freeze([Object.freeze(meterReading(0.8, 0.01))]);
  const instruments = Object.freeze([
    Object.freeze({ experimentId: 'fine-watch', precision: 1e-6, metadata: { note: 'retained' } }),
    ...defaultInstruments
  ]);
  const options = Object.freeze({ instruments, maxMinutes: 3 });
  const originalObservations = structuredClone(observations);
  const originalOptions = structuredClone(options);
  const result = designExperiments(observations, options);
  assert.equal(result.alreadySatisfied, true);
  assert.deepEqual(result.range, inferFlowRange(observations).range);
  assert.equal(result.series.length, 5);
  for (const series of result.series) {
    assert.deepEqual(Object.keys(series), ['experimentId', 'precision', 'unit', 'samples', 'earliest', 'best']);
    assert.deepEqual(series.samples.map(({ minutes }) => minutes), [1, 2, 3]);
    assert.deepEqual(series.earliest, series.samples[0]);
  }
  assert.equal(result.series[0].best.minutes, 1);
  result.range.min = 0;
  result.series[0].precision = 1;
  result.series[0].samples[0].worstCaseWidth = 9;
  assert.deepEqual(observations, originalObservations);
  assert.deepEqual(options, originalOptions);
  const repeated = designExperiments(observations, options);
  assert.ok(repeated.range.min > 0);
  assert.equal(repeated.series[0].precision, 1e-6);
  assert.ok(repeated.series[0].samples[0].worstCaseWidth < 0.005);
});

test('a repeated meter ledger preserves nonmonotonic worst-case widths and the earlier optimum', () => {
  const reading = meterReading(0.8);
  const options = {
    targetWidth: 0.007, maxMinutes: 10, instruments: [{ experimentId: 'meter', precision: 0.1 }]
  };
  const result = designExperiments([reading, { ...reading }], options);
  assert.deepEqual(result, designExperiments([reading], options));
  assert.equal(result.alreadySatisfied, false);
  assert.deepEqual(result.range, { min: 0.075, max: 0.085, minInclusive: true, maxInclusive: false });
  const [series] = result.series;
  approximately(series.samples[7].worstCaseWidth, 0.00625);
  approximately(series.samples[9].worstCaseWidth, 0.01);
  assert.ok(series.samples[7].worstCaseWidth < series.samples[9].worstCaseWidth);
  assert.equal(series.samples[7].outcomeCount, 2);
  assert.equal(series.samples[9].outcomeCount, 1);
  assert.deepEqual(series.earliest, series.samples[6]);
  assert.deepEqual(series.best, series.samples[7]);
});

test('no instruments returns the inferred range and target state without a trial', () => {
  for (const targetWidth of [0.005, 0.16]) {
    assert.deepEqual(designExperiments([], { instruments: [], targetWidth, maxMinutes: 1 }), {
      status: 'ready', range: flowDomain, targetWidth, maxMinutes: 1,
      alreadySatisfied: targetWidth === 0.16, series: []
    });
  }
});

test('malformed options are rejected even with an incompatible ledger and bin limits propagate', () => {
  const invalidOptions = [
    null, [], 1, 'options',
    ...[0, -1, 0.17, NaN, Infinity, '0.005', null].map((targetWidth) => ({ targetWidth })),
    ...[0, 31, 1.5, NaN, Infinity, '10', null].map((maxMinutes) => ({ maxMinutes })),
    ...[null, {}, 'meter', [null], [[]], [{}], new Array(1),
      [{ experimentId: 'unknown', precision: 0.1 }],
      [{ experimentId: 'watch' }],
      [{ experimentId: 'watch', precision: 0.1 }, { experimentId: 'watch', precision: 1 }],
      Array.from({ length: 6 }, () => ({ experimentId: 'watch', precision: 0.1 }))
    ].map((instruments) => ({ instruments })),
    ...[0, -1, 0.5e-6, NaN, Infinity, '0.1', null].map((precision) => ({
      instruments: [{ experimentId: 'watch', precision }]
    }))
  ];
  for (const observations of [[], [meterReading(0), meterReading(1.6)]]) {
    for (const options of invalidOptions) {
      assert.throws(() => designExperiments(observations, options));
    }
  }
  for (const observations of [undefined, null, {}, [{}], [meterReading(0), meterReading(1.6), {}]]) {
    assert.throws(() => designExperiments(observations, { instruments: [] }));
  }
  for (const { precision, maxMinutes } of [
    { precision: 1e-6, maxMinutes: 1 }, { precision: 0.001, maxMinutes: 26 }
  ]) {
    assert.throws(() => designExperiments([], {
      targetWidth: 0.16, maxMinutes, instruments: [{ experimentId: 'meter', precision }]
    }), { name: 'RangeError', message: /4096/ });
  }
});

test('an inconsistent ledger returns an incompatible result with no fabricated trials', () => {
  const observations = Object.freeze([Object.freeze(meterReading(0)), Object.freeze(meterReading(1.6))]);
  assert.deepEqual(designExperiments(observations), {
    status: 'incompatible', range: null, targetWidth: 0.005, maxMinutes: 30,
    alreadySatisfied: false, series: []
  });
  assert.deepEqual(designExperiments(observations, {
    targetWidth: 0.01, maxMinutes: 2, instruments: []
  }), {
    status: 'incompatible', range: null, targetWidth: 0.01, maxMinutes: 2,
    alreadySatisfied: false, series: []
  });
});
