import assert from 'node:assert/strict';
import test from 'node:test';
import { compareFactorLedger, defaultFactorLedger } from '../public/factorledger/engine.mjs';
import { MAX_CANDIDATES, conditionProbe, defaultProbeLedger, evaluateProbe, normalizeProbeLedger } from '../public/probeledger/engine.mjs';

function rational(numerator, denominator = 1n) {
  if (denominator < 0n) [numerator, denominator] = [-numerator, -denominator];
  let left = numerator < 0n ? -numerator : numerator;
  let right = denominator;
  while (right) [left, right] = [right, left % right];
  return { numerator: numerator / left, denominator: denominator / left };
}

function decimal(value) {
  const [coefficient, exponent = '0'] = String(value).split('e');
  const digits = coefficient.split('.')[1]?.length ?? 0;
  const power = Number(exponent) - digits;
  const numerator = BigInt(coefficient.replace('.', ''));
  return power >= 0 ? rational(numerator * 10n ** BigInt(power)) : rational(numerator, 10n ** BigInt(-power));
}

function ratio(value) { return rational(BigInt(value.numerator), BigInt(value.denominator)); }
function exact(value) { return { numerator: String(value.numerator), denominator: String(value.denominator) }; }
function add(first, second) { return rational(first.numerator * second.denominator + second.numerator * first.denominator, first.denominator * second.denominator); }
function subtract(first, second) { return rational(first.numerator * second.denominator - second.numerator * first.denominator, first.denominator * second.denominator); }
function multiply(first, second) { return rational(first.numerator * second.numerator, first.denominator * second.denominator); }
function divide(first, second) { return rational(first.numerator * second.denominator, first.denominator * second.numerator); }
function compare(first, second) { const delta = first.numerator * second.denominator - second.numerator * first.denominator; return delta < 0n ? -1 : delta > 0n ? 1 : 0; }
function sum(values) { return values.reduce(add, rational(0n)); }
function mean(values) { return divide(sum(values), rational(BigInt(values.length))); }
function dot(first, second) { return sum(first.map((value, index) => multiply(value, second[index]))); }
function approximate(value) { return Number(value.numerator) / Number(value.denominator); }
function scalar(numerator, denominator = 1n) { const value = rational(BigInt(numerator), BigInt(denominator)); return { value: approximate(value), exact: exact(value) }; }
function width(range) { return subtract(ratio(range.exact.max), ratio(range.exact.min)); }

function freezeDeep(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

function oracleInterval(model, candidate, reading) {
  const base = model.baseModel;
  const axes = base.factors.map(factor => factor.id);
  const strips = base.factors.map((factor, axis) => ({ normal: axes.map((_id, index) => rational(index === axis ? 1n : 0n)), min: decimal(factor.min), max: decimal(factor.max) }));
  for (const constraint of base.constraints) strips.push({ normal: axes.map(axis => decimal(constraint.coefficients[axis] ?? 0)), min: decimal(constraint.min), max: decimal(constraint.max) });
  strips.push({ normal: axes.map(axis => decimal(candidate.coefficients[axis] ?? 0)), min: subtract(reading, decimal(candidate.error)), max: add(reading, decimal(candidate.error)) });
  const lines = strips.flatMap(strip => [strip.min, strip.max].map(limit => ({ normal: strip.normal, limit })));
  const endpoints = [];
  for (let first = 0; first < lines.length; first += 1) {
    for (let second = first + 1; second < lines.length; second += 1) {
      const left = lines[first];
      const right = lines[second];
      const determinant = subtract(multiply(left.normal[0], right.normal[1]), multiply(left.normal[1], right.normal[0]));
      if (determinant.numerator === 0n) continue;
      const factors = [
        divide(subtract(multiply(left.limit, right.normal[1]), multiply(left.normal[1], right.limit)), determinant),
        divide(subtract(multiply(left.normal[0], right.limit), multiply(left.limit, right.normal[0])), determinant)
      ];
      if (!strips.every(strip => { const value = dot(strip.normal, factors); return compare(value, strip.min) >= 0 && compare(value, strip.max) <= 0; })) continue;
      for (const maximize of [false, true]) {
        const groupMean = group => mean(base.rows.filter(row => row.group === group).map(row => {
          const sign = group === 'A' ? 1 : model.target === 'difference' ? -1 : 0;
          const error = multiply(decimal(row.uncertainty), rational(BigInt(sign * (maximize ? 1 : -1))));
          return add(add(decimal(row.value), error), dot(axes.map(axis => decimal(row.loadings[axis] ?? 0)), factors));
        }));
        endpoints.push(subtract(groupMean('A'), model.target === 'difference' ? groupMean('B') : decimal(base.threshold)));
      }
    }
  }
  if (!endpoints.length) return null;
  const sorted = endpoints.sort(compare);
  return { min: exact(sorted[0]), max: exact(sorted[sorted.length - 1]) };
}

function assertWorld(model, candidate, reading, world, endpoint, maximize) {
  const axes = model.baseModel.factors.map(factor => factor.id);
  const factors = axes.map(axis => ratio(world.exactFactorValues[axis]));
  model.baseModel.factors.forEach((factor, index) => {
    assert.ok(compare(factors[index], decimal(factor.min)) >= 0);
    assert.ok(compare(factors[index], decimal(factor.max)) <= 0);
    assert.equal(world.factorValues[factor.id], approximate(factors[index]));
  });
  for (const constraint of model.baseModel.constraints) {
    const value = dot(axes.map(axis => decimal(constraint.coefficients[axis] ?? 0)), factors);
    assert.ok(compare(value, decimal(constraint.min)) >= 0);
    assert.ok(compare(value, decimal(constraint.max)) <= 0);
  }
  const noise = ratio(world.readingNoise.exact);
  assert.ok(compare(noise, decimal(-candidate.error)) >= 0);
  assert.ok(compare(noise, decimal(candidate.error)) <= 0);
  assert.deepEqual(exact(add(dot(axes.map(axis => decimal(candidate.coefficients[axis] ?? 0)), factors), noise)), exact(reading));
  assert.deepEqual(world.reading.exact, exact(reading));
  assert.equal(world.readingNoise.value, approximate(noise));
  assert.equal(world.rows.length, model.baseModel.rows.length);
  const values = world.rows.map((row, index) => {
    const source = model.baseModel.rows[index];
    assert.equal(row.id, source.id);
    assert.equal(row.group, source.group);
    assert.equal(row.value, source.value);
    const sign = source.group === 'A' ? 1 : model.target === 'difference' ? -1 : 0;
    const error = multiply(decimal(source.uncertainty), rational(BigInt(sign * (maximize ? 1 : -1))));
    assert.deepEqual(row.exactError, exact(error));
    assert.equal(row.error, approximate(error));
    const actual = add(add(decimal(source.value), error), dot(axes.map(axis => decimal(source.loadings[axis] ?? 0)), factors));
    assert.deepEqual(row.exactActual, exact(actual));
    assert.equal(row.actual, approximate(actual));
    return actual;
  });
  const groupMean = group => mean(values.filter((_value, index) => model.baseModel.rows[index].group === group));
  for (const group of ['A', 'B']) {
    assert.deepEqual(world.exactGroupMeans[group], exact(groupMean(group)));
    assert.equal(world.groupMeans[group], approximate(groupMean(group)));
  }
  const value = subtract(groupMean('A'), model.target === 'difference' ? groupMean('B') : decimal(model.baseModel.threshold));
  assert.deepEqual(world.exactValue, exact(value));
  assert.deepEqual(world.exactValue, endpoint);
  assert.equal(world.value, approximate(value));
}

function simpleModel() {
  return {
    schemaVersion: 1,
    baseModel: {
      schemaVersion: 1,
      rows: [{ id: 'a', group: 'A', value: 0, uncertainty: 0, loadings: { offset: 1 } }, { id: 'b', group: 'B', value: 0, uncertainty: 0, loadings: {} }],
      factors: [{ id: 'offset', min: 0, max: 1 }, { id: 'slope', min: 0, max: 1 }],
      constraints: [], threshold: 0
    },
    target: 'difference',
    candidates: [{ id: 'sensor', label: '测量', coefficients: { offset: 1 }, error: 0 }]
  };
}

test('default API gives the hand-calculated ex ante minimax widths for both targets', () => {
  const model = defaultProbeLedger();
  assert.deepEqual(model.baseModel, defaultFactorLedger());
  assert.deepEqual(normalizeProbeLedger(model), model);
  const difference = evaluateProbe(model);
  assert.deepEqual(Object.keys(difference), ['status', 'model', 'base', 'target', 'candidates', 'ranking', 'irreducibleWidth']);
  assert.equal(difference.status, 'ready');
  assert.deepEqual(difference.base, compareFactorLedger(model.baseModel));
  assert.deepEqual(difference.base.claims.difference.interval.exact, { min: scalar(-2, 5).exact, max: scalar(12, 5).exact });
  assert.deepEqual(difference.irreducibleWidth, scalar(4, 5));
  assert.deepEqual(difference.candidates.map(candidate => candidate.worstCaseWidth), [scalar(1), scalar(9, 5), scalar(14, 5), scalar(14, 5)]);
  assert.deepEqual(difference.candidates.map(candidate => candidate.widthReduction), [scalar(9, 5), scalar(1), scalar(0), scalar(0)]);
  assert.deepEqual(difference.ranking, ['slope', 'offset', 'noisy-slope', 'reference']);
  assert.deepEqual(Object.keys(difference.candidates[0]), ['id', 'label', 'coefficients', 'error', 'readingRange', 'criticalReadings', 'worstCaseWidth', 'widthReduction', 'worstCaseReading', 'worstCaseInterval']);
  assert.deepEqual(Object.keys(difference.candidates[0].criticalReadings[0]), ['reading', 'exactReading', 'interval', 'width']);
  assert.equal(Object.hasOwn(difference.candidates[0], 'resolves'), false);
  const threshold = evaluateProbe({ ...model, target: 'threshold' });
  assert.deepEqual(threshold.irreducibleWidth, scalar(2, 5));
  assert.deepEqual(threshold.candidates.map(candidate => candidate.worstCaseWidth), [scalar(4, 5), scalar(4, 5), scalar(21, 50), scalar(4, 5)]);
  assert.deepEqual(threshold.candidates.map(candidate => candidate.widthReduction), [scalar(0), scalar(0), scalar(19, 50), scalar(0)]);
  assert.deepEqual(threshold.ranking, ['reference', 'noisy-slope', 'offset', 'slope']);
});

test('all hull breakpoints and the full feasible reading range are exact, with no decisive-sign claim', () => {
  const model = defaultProbeLedger();
  const result = evaluateProbe(model);
  const slope = result.candidates[0];
  assert.deepEqual(slope.readingRange.exact, { min: scalar(-11, 10).exact, max: scalar(11, 10).exact });
  assert.deepEqual(slope.criticalReadings.map(entry => entry.exactReading), [-11, -9, 9, 11].map(value => scalar(value, 10).exact));
  assert.deepEqual(slope.criticalReadings.map(entry => entry.width), [scalar(4, 5), scalar(1), scalar(1), scalar(4, 5)]);
  assert.deepEqual(slope.worstCaseReading, scalar(-9, 10));
  assert.deepEqual(slope.worstCaseInterval.exact, { min: scalar(-2, 5).exact, max: scalar(3, 5).exact });
  assert.ok(slope.worstCaseInterval.min < 0 && slope.worstCaseInterval.max > 0);
  assert.deepEqual(result.candidates.map(candidate => candidate.readingRange.exact), [
    { min: scalar(-11, 10).exact, max: scalar(11, 10).exact },
    { min: scalar(1, 4).exact, max: scalar(7, 4).exact },
    { min: scalar(79, 100).exact, max: scalar(121, 100).exact },
    { min: scalar(-3).exact, max: scalar(3).exact }
  ]);
});

test('critical posteriors independently match Factor Ledger with an explicitly appended decimal strip', () => {
  for (const target of ['difference', 'threshold']) {
    const model = { ...defaultProbeLedger(), target };
    for (const candidate of evaluateProbe(model).candidates) {
      for (const entry of candidate.criticalReadings) {
        const reading = ratio(entry.exactReading);
        const min = subtract(reading, decimal(candidate.error));
        const max = add(reading, decimal(candidate.error));
        assert.deepEqual(decimal(approximate(min)), min);
        assert.deepEqual(decimal(approximate(max)), max);
        const augmented = structuredClone(model.baseModel);
        augmented.constraints.push({ id: 'probe-' + candidate.id, coefficients: structuredClone(candidate.coefficients), min: approximate(min), max: approximate(max) });
        const reference = compareFactorLedger(augmented);
        assert.equal(reference.status, 'ready');
        assert.deepEqual(entry.interval, reference.claims[target].interval);
        const conditioned = conditionProbe(model, candidate.id, entry.exactReading);
        assert.deepEqual(conditioned.interval, entry.interval);
        assert.deepEqual(conditioned.width, entry.width);
        assertWorld(model, candidate, reading, conditioned.witnessMin, entry.interval.exact.min, false);
        assertWorld(model, candidate, reading, conditioned.witnessMax, entry.interval.exact.max, true);
      }
    }
  }
});

test('a dense exact reading mesh matches independent boundary-pair enumeration, only as an oracle', () => {
  for (const target of ['difference', 'threshold']) {
    const model = { ...defaultProbeLedger(), target };
    for (const candidate of evaluateProbe(model).candidates) {
      const min = ratio(candidate.readingRange.exact.min);
      const span = width(candidate.readingRange);
      let largest = rational(0n);
      for (let tick = 0; tick <= 60; tick += 1) {
        const reading = add(min, multiply(span, rational(BigInt(tick), 60n)));
        const expected = oracleInterval(model, candidate, reading);
        assert.ok(expected);
        const conditioned = conditionProbe(model, candidate.id, exact(reading));
        assert.equal(conditioned.status, 'ready');
        assert.deepEqual(conditioned.interval.exact, expected);
        if (tick === 17 || tick === 43) {
          assertWorld(model, candidate, reading, conditioned.witnessMin, conditioned.interval.exact.min, false);
          assertWorld(model, candidate, reading, conditioned.witnessMax, conditioned.interval.exact.max, true);
        }
        const actualWidth = width(conditioned.interval);
        assert.ok(compare(actualWidth, ratio(candidate.worstCaseWidth.exact)) <= 0);
        if (compare(actualWidth, largest) > 0) largest = actualWidth;
      }
      assert.deepEqual(exact(largest), candidate.worstCaseWidth.exact);
      assert.deepEqual(oracleInterval(model, candidate, ratio(candidate.worstCaseReading.exact)), candidate.worstCaseInterval.exact);
    }
  }
});

test('nonterminating g, b, row radius, vertices and an interior worst reading stay exact', () => {
  const model = simpleModel();
  model.baseModel.rows = [
    { id: 'a1', group: 'A', value: 1, uncertainty: 0.1, loadings: { offset: 1 } },
    { id: 'a2', group: 'A', value: 0, uncertainty: 0, loadings: {} },
    { id: 'a3', group: 'A', value: 0, uncertainty: 0, loadings: {} },
    { id: 'b', group: 'B', value: 0, uncertainty: 0.2, loadings: {} }
  ];
  model.baseModel.constraints = [{ id: 'triangle', coefficients: { offset: 3, slope: 1 }, min: 0, max: 1 }];
  model.candidates[0].coefficients = { offset: 1, slope: 1 };
  const result = evaluateProbe(model);
  const candidate = result.candidates[0];
  assert.deepEqual(result.irreducibleWidth, scalar(7, 15));
  assert.deepEqual(candidate.worstCaseReading, scalar(1, 3));
  assert.deepEqual(candidate.worstCaseWidth, scalar(26, 45));
  assert.deepEqual(candidate.criticalReadings.map(entry => entry.exactReading), [scalar(0).exact, scalar(1, 3).exact, scalar(1).exact]);
  const conditioned = conditionProbe(model, candidate.id, candidate.worstCaseReading.exact);
  assert.deepEqual(conditioned.interval.exact, { min: scalar(1, 10).exact, max: scalar(61, 90).exact });
  assert.deepEqual(conditioned.interval.exact, oracleInterval(model, candidate, rational(1n, 3n)));
  assertWorld(model, candidate, rational(1n, 3n), conditioned.witnessMin, conditioned.interval.exact.min, false);
  assertWorld(model, candidate, rational(1n, 3n), conditioned.witnessMax, conditioned.interval.exact.max, true);
  const rounded = conditionProbe(model, candidate.id, 1 / 3);
  assert.notDeepEqual(rounded.reading.exact, candidate.worstCaseReading.exact);
  assert.notDeepEqual(rounded.interval.exact, conditioned.interval.exact);
});

test('zero noise and polygon, line, point, horizontal and vertical hull degeneracies retain valid worlds', () => {
  const line = simpleModel();
  line.baseModel.factors[1].max = 0;
  const vertical = simpleModel();
  vertical.candidates[0].coefficients = {};
  const horizontal = simpleModel();
  horizontal.baseModel.rows[0].loadings = {};
  const point = structuredClone(horizontal);
  point.candidates[0].coefficients = {};
  const fixed = simpleModel();
  fixed.baseModel.factors.forEach(factor => { factor.max = factor.min; });
  fixed.candidates[0].error = 0.2;
  const noisyLine = structuredClone(line);
  noisyLine.candidates[0].error = 0.2;
  const cases = [[line, scalar(0)], [vertical, scalar(1)], [horizontal, scalar(0)], [point, scalar(0)], [fixed, scalar(0)], [noisyLine, scalar(2, 5)]];
  for (const [model, expected] of cases) {
    const candidate = evaluateProbe(model).candidates[0];
    assert.deepEqual(candidate.worstCaseWidth, expected);
    for (const entry of candidate.criticalReadings) {
      const conditioned = conditionProbe(model, candidate.id, entry.exactReading);
      assert.deepEqual(conditioned.interval.exact, oracleInterval(model, candidate, ratio(entry.exactReading)));
      assertWorld(model, candidate, ratio(entry.exactReading), conditioned.witnessMin, conditioned.interval.exact.min, false);
      assertWorld(model, candidate, ratio(entry.exactReading), conditioned.witnessMax, conditioned.interval.exact.max, true);
    }
  }
});

test('negative and oblique directions with asymmetric rows match an independent exact oracle', () => {
  const model = defaultProbeLedger();
  model.baseModel.rows[0].loadings = { offset: -2, slope: 3 };
  model.baseModel.rows[2].loadings = { offset: 1, slope: -1 };
  model.baseModel.rows[1].uncertainty = 0;
  model.candidates = [{ id: 'negative', label: '反向测量', coefficients: { offset: -2, slope: 3 }, error: 0.125 }, { id: 'oblique', label: '斜向测量', coefficients: { offset: 3, slope: 2 }, error: 0 }];
  for (const target of ['difference', 'threshold']) {
    model.target = target;
    for (const candidate of evaluateProbe(model).candidates) {
      for (const entry of candidate.criticalReadings) {
        assert.deepEqual(entry.interval.exact, oracleInterval(model, candidate, ratio(entry.exactReading)));
        const conditioned = conditionProbe(model, candidate.id, entry.exactReading);
        assertWorld(model, candidate, ratio(entry.exactReading), conditioned.witnessMin, entry.interval.exact.min, false);
        assertWorld(model, candidate, ratio(entry.exactReading), conditioned.witnessMax, entry.interval.exact.max, true);
      }
    }
  }
});

test('ranking compares exact widths even when Number widths tie, and breaks exact ties by ID', () => {
  const model = simpleModel();
  model.baseModel.rows[0].uncertainty = 1e12;
  model.candidates = [
    { id: 'a', label: '稍差', coefficients: { offset: 1 }, error: 0.10000000000000002 },
    { id: 'z', label: '稍好', coefficients: { offset: 1 }, error: 0.1 }
  ];
  const result = evaluateProbe(model);
  assert.equal(result.candidates[0].worstCaseWidth.value, result.candidates[1].worstCaseWidth.value);
  assert.deepEqual(result.ranking, ['z', 'a']);
  model.candidates[0].error = 0.1;
  assert.deepEqual(evaluateProbe(model).ranking, ['a', 'z']);
  model.candidates.reverse();
  assert.deepEqual(evaluateProbe(model).ranking, ['a', 'z']);
});

test('subnormal mean loadings retain nonzero exact widths even when the displayed width underflows', () => {
  const model = simpleModel();
  model.baseModel.rows[0].loadings.offset = Number.MIN_VALUE;
  model.baseModel.rows.push({ id: 'a2', group: 'A', value: 0, uncertainty: 0, loadings: {} }, { id: 'a3', group: 'A', value: 0, uncertainty: 0, loadings: {} });
  model.candidates[0].coefficients = {};
  const candidate = evaluateProbe(model).candidates[0];
  const expected = divide(decimal(Number.MIN_VALUE), rational(3n));
  assert.equal(candidate.worstCaseWidth.value, 0);
  assert.deepEqual(candidate.worstCaseWidth.exact, exact(expected));
  const conditioned = conditionProbe(model, candidate.id, 0);
  assert.deepEqual(conditioned.width.exact, exact(expected));
  assert.deepEqual(conditioned.witnessMax.exactValue, exact(expected));
  assert.deepEqual(conditioned.witnessMin.exactValue, scalar(0).exact);
});

test('impossible readings and an infeasible base return no intervals, widths or fictitious witnesses', () => {
  const model = defaultProbeLedger();
  for (const reading of [-1.1000000000000003, 1.1000000000000003, -2, 2]) {
    const result = conditionProbe(model, 'slope', reading);
    assert.deepEqual(result, { status: 'infeasible', reading: { value: reading, exact: exact(decimal(reading)) }, interval: null, width: null });
  }
  assert.equal(conditionProbe(model, 'slope', -1.1).status, 'ready');
  assert.equal(conditionProbe(model, 'slope', 1.1).status, 'ready');
  const justOutside = add(rational(11n, 10n), rational(1n, 10n ** 80n));
  const exactOutside = conditionProbe(model, 'slope', exact(justOutside));
  assert.equal(exactOutside.reading.value, 1.1);
  assert.equal(exactOutside.status, 'infeasible');
  model.baseModel.constraints.push({ id: 'impossible', coefficients: { offset: 1 }, min: -2, max: -2 });
  const result = evaluateProbe(model);
  assert.equal(result.status, 'infeasible');
  assert.equal(result.base.status, 'infeasible');
  assert.deepEqual(result.ranking, []);
  for (const candidate of result.candidates) {
    assert.equal(candidate.readingRange, null);
    assert.deepEqual(candidate.criticalReadings, []);
    for (const field of ['worstCaseWidth', 'widthReduction', 'worstCaseReading', 'worstCaseInterval']) assert.equal(candidate[field], null);
  }
  assert.equal(conditionProbe(model, 'slope', 0).status, 'infeasible');
});

test('schemas validate every candidate, finite error bounds, factor IDs and the eight-candidate budget', () => {
  assert.equal(MAX_CANDIDATES, 8);
  const base = defaultProbeLedger();
  const invalid = [null, [], {}, { ...base, schemaVersion: 2 }, { ...base, target: 'other' }, { ...base, extra: true }, { ...base, candidates: [] }, { ...base, candidates: null }, { ...base, baseModel: { ...base.baseModel, threshold: NaN } }];
  const candidate = base.candidates[0];
  const badCandidates = [
    null, [], {}, { ...candidate, id: '' }, { ...candidate, id: ' bad' }, { ...candidate, id: 1 }, { ...candidate, id: 'a'.repeat(101) },
    { ...candidate, label: '' }, { ...candidate, label: null }, { ...candidate, error: -0.1 }, { ...candidate, error: NaN }, { ...candidate, error: Infinity }, { ...candidate, error: '0.1' }, { ...candidate, error: 1e12 + 1 },
    { ...candidate, min: 0 }, { ...candidate, coefficients: null }, { ...candidate, coefficients: { unknown: 1 } }, { ...candidate, coefficients: { slope: Infinity } }, { ...candidate, coefficients: { slope: 1n } }, { ...candidate, coefficients: { slope: '1' } }, { ...candidate, coefficients: { slope: 1e12 + 1 } }
  ];
  for (const entry of badCandidates) invalid.push({ ...base, candidates: [{ ...candidate, id: 'known' }, entry] });
  invalid.push({ ...base, candidates: [candidate, structuredClone(candidate)] });
  invalid.push({ ...base, candidates: Array.from({ length: 9 }, (_unused, index) => ({ ...candidate, id: String(index) })) });
  for (const model of invalid) {
    const before = structuredClone(model);
    assert.throws(() => normalizeProbeLedger(model), { name: /^(TypeError|RangeError)$/ });
    assert.throws(() => evaluateProbe(model), { name: /^(TypeError|RangeError)$/ });
    assert.throws(() => conditionProbe(model, 'slope', 0), { name: /^(TypeError|RangeError)$/ });
    assert.deepEqual(model, before);
  }
  const maximum = { ...base, candidates: Array.from({ length: 8 }, (_unused, index) => ({ ...candidate, id: String(index) })) };
  assert.equal(evaluateProbe(maximum).candidates.length, 8);
  const zeros = simpleModel();
  zeros.candidates[0].error = -0;
  zeros.candidates[0].coefficients.offset = -0;
  assert.equal(Object.is(normalizeProbeLedger(zeros).candidates[0].error, -0), false);
  assert.equal(Object.is(normalizeProbeLedger(zeros).candidates[0].coefficients.offset, -0), false);
});

test('strict data shapes reject accessors without invoking them, sparse arrays, symbols and prototypes', () => {
  const sparse = defaultProbeLedger();
  delete sparse.candidates[1];
  const extra = defaultProbeLedger();
  extra.candidates.note = true;
  const symbol = defaultProbeLedger();
  symbol.candidates[0].coefficients[Symbol('extra')] = 1;
  const hidden = defaultProbeLedger();
  Object.defineProperty(hidden.candidates[0], 'error', { value: 0.1, enumerable: false });
  const prototype = Object.assign(Object.create({ extra: true }), defaultProbeLedger());
  let calls = 0;
  const accessor = defaultProbeLedger();
  Object.defineProperty(accessor.candidates[0].coefficients, 'slope', { enumerable: true, get() { calls += 1; return 1; } });
  const arrayAccessor = defaultProbeLedger();
  Object.defineProperty(arrayAccessor.candidates, '0', { enumerable: true, get() { calls += 1; return defaultProbeLedger().candidates[0]; } });
  for (const model of [sparse, extra, symbol, hidden, prototype, accessor, arrayAccessor]) assert.throws(() => evaluateProbe(model));
  assert.equal(calls, 0);
  const plain = Object.assign(Object.create(null), defaultProbeLedger());
  assert.deepEqual(normalizeProbeLedger(plain), defaultProbeLedger());
});

test('conditioning validates exact reading records and candidate IDs without rounding rational input', () => {
  const model = defaultProbeLedger();
  for (const reading of [null, [], {}, '0', NaN, Infinity, { numerator: '1', denominator: '0' }, { numerator: '1', denominator: '-2' }, { numerator: '1.1', denominator: '2' }, { numerator: 1, denominator: '2' }, { numerator: '01', denominator: '2' }, { numerator: '1', denominator: '2', extra: true }]) assert.throws(() => conditionProbe(model, 'slope', reading));
  assert.throws(() => conditionProbe(model, 'missing', 0), /ID/);
  assert.throws(() => conditionProbe(model, 1, 0), /ID/);
  assert.deepEqual(conditionProbe(model, 'slope', { numerator: '2', denominator: '6' }).reading.exact, scalar(1, 3).exact);
});

test('conditioning does not consume the base constraint budget or append rounded strips', () => {
  const model = defaultProbeLedger();
  for (let index = 1; index < 8; index += 1) model.baseModel.constraints.push({ id: String(index), coefficients: {}, min: 0, max: 0 });
  const before = structuredClone(model);
  assert.equal(evaluateProbe(model).status, 'ready');
  const conditioned = conditionProbe(model, 'slope', scalar(1, 3).exact);
  assert.equal(conditioned.status, 'ready');
  assert.deepEqual(model, before);
  assert.deepEqual(conditioned.interval.exact, oracleInterval(model, model.candidates[0], rational(1n, 3n)));
});

test('all defaults, normalized models, candidates, critical points and witnesses are completely detached JSON data', () => {
  const model = freezeDeep(defaultProbeLedger());
  const before = JSON.stringify(model);
  const seenInputs = new Set();
  const collect = value => { if (value && typeof value === 'object') { seenInputs.add(value); Object.values(value).forEach(collect); } };
  collect(model);
  const check = value => {
    const seen = new Set(seenInputs);
    const visit = entry => {
      if (entry && typeof entry === 'object') {
        assert.equal(seen.has(entry), false, 'mutable object is shared');
        seen.add(entry);
        Object.values(entry).forEach(visit);
      } else if (typeof entry === 'number') { assert.ok(Number.isFinite(entry)); assert.equal(Object.is(entry, -0), false); }
      else assert.ok(entry === null || ['string', 'boolean'].includes(typeof entry));
    };
    visit(value);
    assert.deepEqual(JSON.parse(JSON.stringify(value)), value);
  };
  const evaluated = evaluateProbe(model);
  const stable = JSON.stringify(evaluated);
  check(evaluated);
  check(normalizeProbeLedger(model));
  const conditioned = conditionProbe(model, 'slope', evaluated.candidates[0].worstCaseReading.exact);
  check(conditioned);
  evaluated.model.baseModel.rows[0].loadings.offset = 999;
  evaluated.candidates[0].coefficients.slope = 999;
  evaluated.candidates[0].worstCaseInterval.exact.min.numerator = '999';
  conditioned.witnessMin.exactFactorValues.slope.numerator = '999';
  conditioned.witnessMin.rows[0].exactError.numerator = '999';
  assert.equal(JSON.stringify(model), before);
  assert.equal(JSON.stringify(evaluateProbe(model)), stable);
  assert.equal(defaultProbeLedger().candidates[0].coefficients.slope, 1);
});
