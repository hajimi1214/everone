import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_FEASIBLE, analyzeMix } from '../public/mixshift/engine.mjs';

const sample = {
  total: 100,
  strata: [
    { id: 'center', label: '中心', a: { success: 9, total: 10 }, b: { success: 8, total: 10 }, current: 65, min: 0, max: 100 },
    { id: 'edge', label: '边缘', a: { success: 4, total: 10 }, b: { success: 5, total: 10 }, current: 25, min: 0, max: 100 },
    { id: 'neutral', label: '中性', a: { success: 6, total: 10 }, b: { success: 6, total: 10 }, current: 10, min: 0, max: 30 }
  ]
};

test('exact finite enumeration exposes baseline, extrema and the nearest strict reversal', () => {
  const result = analyzeMix(sample);
  assert.equal(result.feasibleCount, 2666);
  assert.equal(result.baselineDirection, 'a');
  assert.deepEqual(result.baseline.weights, [65, 25, 10]);
  assert.ok(result.baseline.difference > 0);
  assert.equal(result.opposite.found, true);
  assert.equal(result.opposite.moved, 21);
  assert.ok(result.opposite.difference < 0);
  assert.deepEqual(result.opposite.weights, [44, 46, 10]);
  assert.equal(result.tie.moved, 20);
  assert.deepEqual(result.tie.weights, [45, 45, 10]);
  assert.deepEqual(result.tie.exactDifference, { numerator: '0', denominator: '1' });
  assert.ok(result.minimum.difference < 0);
  assert.ok(result.maximum.difference > 0);
});

test('a neutral stratum has no effect on the exact rate difference', () => {
  const result = analyzeMix(sample);
  assert.equal(result.strata[2].rateDifference, 0);
  assert.equal(result.opposite.weights.reduce((sum, value) => sum + value, 0), 100);
  assert.deepEqual(result.baseline.exactDifference, { numerator: '1', denominator: '25' });
});

test('bounded composition can make reversal impossible and reports that honestly', () => {
  const model = structuredClone(sample);
  model.strata[0].min = 60;
  model.strata[1].max = 40;
  const result = analyzeMix(model);
  assert.equal(result.opposite.found, false);
  assert.ok(result.minimum.difference >= 0);
});

test('validation rejects malformed, non-covering and excessive finite models without mutation', () => {
  const before = structuredClone(sample);
  assert.throws(() => analyzeMix({ ...sample, strata: sample.strata.slice(0, 1) }), /2–/);
  assert.throws(() => analyzeMix({ ...sample, strata: sample.strata.map(entry => ({ ...entry, current: 1 })) }), /合计/);
  assert.throws(() => analyzeMix({ ...sample, strata: sample.strata.map(entry => ({ ...entry, a: { success: 11, total: 10 } })) }), /不能超过/);
  assert.throws(() => analyzeMix({ total: 200, strata: Array.from({ length: 6 }, (_, index) => ({ id: String(index), label: String(index), a: { success: 1, total: 2 }, b: { success: 1, total: 2 }, current: index === 0 ? 195 : 1, min: 0, max: 200 })) }), /超过/);
  assert.deepEqual(sample, before);
  assert.ok(MAX_FEASIBLE > 0);
});

test('ties resolve deterministically and zero baseline is not called a reversal', () => {
  const equal = structuredClone(sample);
  equal.strata[0].current = 45; equal.strata[1].current = 45; equal.strata[2].current = 10;
  const result = analyzeMix(equal);
  assert.equal(result.baselineDirection, 'equal');
  assert.equal(result.opposite.found, false);
  assert.deepEqual(result.minimum.weights, [0, 100, 0]);
});

test('a same-direction stratum comparison cannot reverse under any common nonnegative weights', () => {
  const model = structuredClone(sample);
  model.strata[1].a.success = 6;
  const result = analyzeMix(model);
  assert.equal(result.opposite.found, false);
  assert.equal(result.minimum.difference, 0.07);
  assert.deepEqual(result.minimum.weights, [0, 70, 30]);
  assert.deepEqual(result.maximum.weights, [0, 100, 0]);
  assert.deepEqual(result.model, model);
  result.model.strata[0].a.success = 0;
  assert.equal(model.strata[0].a.success, 9);
});

test('exact fractions distinguish a positive comparison hidden by rounded individual rates', () => {
  const largest = Number.MAX_SAFE_INTEGER;
  const model = {
    total: 1,
    strata: [
      { id: 'precise', label: '精确小差', a: { success: largest - 1, total: largest }, b: { success: largest - 2, total: largest - 1 }, current: 1, min: 1, max: 1 },
      { id: 'off', label: '零权重层', a: { success: 0, total: 1 }, b: { success: 0, total: 1 }, current: 0, min: 0, max: 0 }
    ]
  };
  const result = analyzeMix(model);
  assert.equal(result.baselineDirection, 'a');
  assert.deepEqual(result.baseline.exactDifference, { numerator: '1', denominator: String(BigInt(largest) * BigInt(largest - 1)) });
  assert.ok(result.baseline.difference > 0);
  assert.equal(result.feasibleCount, 1);
  assert.throws(() => analyzeMix({ ...model, strata: model.strata.map(row => ({ ...row, a: { success: 1, total: largest + 1 } })) }), /安全整数/);
});

test('nearest reverse and both extrema match an independent integer enumerator on seeded rate tables', () => {
  let seed = 20261224;
  const randomInteger = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % 11; };
  const lexical = (first, second) => {
    for (let index = 0; index < first.length; index += 1) if (first[index] !== second[index]) return first[index] - second[index];
    return 0;
  };
  for (let trial = 0; trial < 40; trial += 1) {
    const model = {
      total: 8,
      strata: [4, 2, 2].map((current, index) => ({ id: String(index), label: '层' + index, a: { success: randomInteger(), total: 10 }, b: { success: randomInteger(), total: 10 }, current, min: 0, max: 8 }))
    };
    const coefficients = model.strata.map(row => row.a.success - row.b.success);
    const baseScore = coefficients.reduce((sum, coefficient, index) => sum + coefficient * model.strata[index].current, 0);
    const all = [];
    for (let first = 0; first <= 8; first += 1) for (let second = 0; second <= 8 - first; second += 1) {
      const weights = [first, second, 8 - first - second];
      const score = weights.reduce((sum, weight, index) => sum + weight * coefficients[index], 0);
      const moved = weights.reduce((sum, weight, index) => sum + Math.abs(weight - model.strata[index].current), 0) / 2;
      all.push({ weights, score, moved });
    }
    const minimum = [...all].sort((first, second) => first.score - second.score || lexical(first.weights, second.weights))[0];
    const maximum = [...all].sort((first, second) => second.score - first.score || lexical(first.weights, second.weights))[0];
    const reverses = all.filter(item => Math.sign(item.score) === -Math.sign(baseScore) && baseScore !== 0 && item.score !== 0)
      .sort((first, second) => first.moved - second.moved || first.score - second.score || lexical(first.weights, second.weights));
    const result = analyzeMix(model);
    assert.equal(result.feasibleCount, all.length);
    assert.deepEqual(result.minimum.weights, minimum.weights);
    assert.deepEqual(result.maximum.weights, maximum.weights);
    assert.equal(result.opposite.found, reverses.length > 0);
    if (reverses.length) { assert.deepEqual(result.opposite.weights, reverses[0].weights); assert.equal(result.opposite.moved, reverses[0].moved); }
  }
});
