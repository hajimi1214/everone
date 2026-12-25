import assert from 'node:assert/strict';
import test from 'node:test';
import { FACTOR_COUNT, MAX_ABSOLUTE_INPUT, MAX_CONSTRAINTS, MAX_ROWS, compareFactorLedger, defaultFactorLedger, normalizeFactorLedger } from '../public/factorledger/engine.mjs';

function gcd(first, second) {
  let left = first < 0n ? -first : first;
  let right = second < 0n ? -second : second;
  while (right) [left, right] = [right, left % right];
  return left || 1n;
}

function rat(numerator, denominator = 1n) {
  if (denominator < 0n) [numerator, denominator] = [-numerator, -denominator];
  if (numerator === 0n) return { numerator: 0n, denominator: 1n };
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function fromNumber(value) {
  const [coefficient, exponent = '0'] = String(value).split('e');
  const point = coefficient.indexOf('.');
  const power = Number(exponent) - (point < 0 ? 0 : coefficient.length - point - 1);
  const numerator = BigInt(coefficient.replace('.', ''));
  return power >= 0 ? rat(numerator * 10n ** BigInt(power)) : rat(numerator, 10n ** BigInt(-power));
}

function add(first, second) { return rat(first.numerator * second.denominator + second.numerator * first.denominator, first.denominator * second.denominator); }
function negate(value) { return { numerator: -value.numerator, denominator: value.denominator }; }
function subtract(first, second) { return add(first, negate(second)); }
function multiply(first, second) { return rat(first.numerator * second.numerator, first.denominator * second.denominator); }
function divide(first, second) { return rat(first.numerator * second.denominator, first.denominator * second.numerator); }
function compare(first, second) { const delta = first.numerator * second.denominator - second.numerator * first.denominator; return delta < 0n ? -1 : delta > 0n ? 1 : 0; }
function dot(first, second) { return first.reduce((total, value, index) => add(total, multiply(value, second[index])), rat(0n)); }
function exact(value) { return { numerator: String(value.numerator), denominator: String(value.denominator) }; }
function key(point) { return point.map(exactValue => exact(exactValue).numerator + '/' + exact(exactValue).denominator).join('|'); }

function assertInterval(actual, min, max, context = '') {
  assert.deepEqual(actual.exact, { min: exact(min), max: exact(max) }, context);
  assert.equal(actual.min, Number(min.numerator) / Number(min.denominator));
  assert.equal(actual.max, Number(max.numerator) / Number(max.denominator));
}

function freezeDeep(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function simpleModel() {
  return {
    schemaVersion: 1,
    rows: [
      { id: 'a', group: 'A', value: 0, uncertainty: 0, loadings: { x: 1, y: 0 } },
      { id: 'b', group: 'B', value: 0, uncertainty: 0, loadings: { x: 0, y: 0 } }
    ],
    factors: [{ id: 'x', min: 0, max: 1 }, { id: 'y', min: 0, max: 1 }],
    constraints: [],
    threshold: 0
  };
}

test('default two-factor ledger exposes cancellation, partial loading and constrained threshold hand calculation', () => {
  const model = defaultFactorLedger();
  const result = compareFactorLedger(model);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.model, model);
  assert.deepEqual(result.factorRegion.axes, ['offset', 'slope']);
  assert.deepEqual(new Set(result.factorRegion.vertices.map(vertex => JSON.stringify(vertex.exactValues))), new Set([
    JSON.stringify({ offset: { numerator: '3', denominator: '10' }, slope: { numerator: '1', denominator: '1' } }),
    JSON.stringify({ offset: { numerator: '13', denominator: '10' }, slope: { numerator: '-1', denominator: '1' } }),
    JSON.stringify({ offset: { numerator: '17', denominator: '10' }, slope: { numerator: '-1', denominator: '1' } }),
    JSON.stringify({ offset: { numerator: '7', denominator: '10' }, slope: { numerator: '1', denominator: '1' } })
  ]));
  assertInterval(result.claims.difference.interval, rat(-2n, 5n), rat(12n, 5n));
  assert.equal(result.claims.difference.status, 'ambiguous');
  assert.deepEqual(result.claims.difference.factorCoefficients, { offset: 0, slope: 1 });
  assertInterval(result.claims.threshold.interval, rat(13n, 10n), rat(21n, 10n));
  assert.equal(result.claims.threshold.status, 'robust');
  assert.deepEqual(result.claims.threshold.factorCoefficients, { offset: 1, slope: 0.5 });
  assert.deepEqual(result.claims.threshold.witnessMin.factorValues, { offset: 0.3, slope: 1 });
  assert.deepEqual(result.claims.threshold.witnessMax.factorValues, { offset: 1.7, slope: -1 });
  assert.deepEqual(result.claims.threshold.witnessMin.rows.map(row => row.error), [-0.2, -0.2, 0, 0]);
  assert.deepEqual(result.claims.threshold.witnessMin.groupMeans, { A: 10.8, B: 9 });
});

test('removing the joint strip preserves the two-factor box extrema', () => {
  const model = defaultFactorLedger();
  model.constraints = [];
  const result = compareFactorLedger(model);
  assert.equal(result.status, 'ready');
  assertInterval(result.claims.difference.interval, rat(-2n, 5n), rat(12n, 5n));
  assert.equal(result.claims.difference.status, 'ambiguous');
  assertInterval(result.claims.threshold.interval, rat(-2n), rat(17n, 5n));
  assert.equal(result.claims.threshold.status, 'ambiguous');
});

test('exact boundaries classify strict greater-than claims and preserve line and point regions', () => {
  const line = simpleModel();
  line.constraints = [{ id: 'x-zero', coefficients: { x: 1 }, min: 0, max: 0 }];
  line.threshold = 0;
  const lineResult = compareFactorLedger(line);
  assert.equal(lineResult.status, 'ready');
  assert.equal(lineResult.factorRegion.vertices.length, 2);
  assert.deepEqual(new Set(lineResult.factorRegion.vertices.map(vertex => JSON.stringify(vertex.values))), new Set([
    JSON.stringify({ x: 0, y: 0 }), JSON.stringify({ x: 0, y: 1 })
  ]));
  assertInterval(lineResult.claims.difference.interval, rat(0n), rat(0n));
  assert.equal(lineResult.claims.difference.status, 'contradicted');
  assertInterval(lineResult.claims.threshold.interval, rat(0n), rat(0n));
  assert.equal(lineResult.claims.threshold.status, 'contradicted');

  const point = simpleModel();
  point.constraints = [
    { id: 'x-zero', coefficients: { x: 1 }, min: 0, max: 0 },
    { id: 'y-one', coefficients: { y: 1 }, min: 1, max: 1 }
  ];
  const pointResult = compareFactorLedger(point);
  assert.equal(pointResult.factorRegion.vertices.length, 1);
  assert.deepEqual(pointResult.factorRegion.vertices[0].exactValues, {
    x: { numerator: '0', denominator: '1' }, y: { numerator: '1', denominator: '1' }
  });

  const positive = simpleModel();
  positive.rows[0].value = 1e-30;
  const positiveResult = compareFactorLedger(positive);
  assert.equal(positiveResult.claims.difference.status, 'robust');
  const spanning = simpleModel();
  spanning.rows[0].loadings = { x: 1, y: 0 };
  const spanningResult = compareFactorLedger(spanning);
  assert.equal(spanningResult.claims.difference.status, 'ambiguous');
});

test('negative loadings choose the correct opposite polygon vertices', () => {
  const model = simpleModel();
  model.rows[0].loadings = { x: -2, y: 3 };
  model.rows[1].loadings = { x: 1, y: -1 };
  const result = compareFactorLedger(model);
  assertInterval(result.claims.difference.interval, rat(-3n), rat(4n));
  assert.deepEqual(result.claims.difference.witnessMin.factorValues, { x: 1, y: 0 });
  assert.deepEqual(result.claims.difference.witnessMax.factorValues, { x: 0, y: 1 });
  assert.deepEqual(result.claims.difference.factorCoefficients, { x: -3, y: 4 });
});

test('infeasible joint strips return no claims instead of a vacuous robust result', () => {
  const model = simpleModel();
  model.constraints = [
    { id: 'too-low', coefficients: { x: 1 }, min: 0, max: 0 },
    { id: 'too-high', coefficients: { x: 1 }, min: 1, max: 1 }
  ];
  const result = compareFactorLedger(model);
  assert.equal(result.status, 'infeasible');
  assert.equal(result.claims, null);
  assert.deepEqual(result.factorRegion.vertices, []);
  assert.equal(result.groupMeanRanges, null);
});

function boundaryLines(model) {
  const lines = [
    [[rat(1n), rat(0n)], fromNumber(model.factors[0].min)],
    [[rat(1n), rat(0n)], fromNumber(model.factors[0].max)],
    [[rat(0n), rat(1n)], fromNumber(model.factors[1].min)],
    [[rat(0n), rat(1n)], fromNumber(model.factors[1].max)]
  ];
  for (const constraint of model.constraints) {
    const normal = [fromNumber(constraint.coefficients.x ?? 0), fromNumber(constraint.coefficients.y ?? 0)];
    lines.push([normal, fromNumber(constraint.min)], [normal, fromNumber(constraint.max)]);
  }
  return lines;
}

function oracleVertices(model) {
  const lines = boundaryLines(model);
  const points = [];
  for (let first = 0; first < lines.length; first += 1) {
    for (let second = first + 1; second < lines.length; second += 1) {
      const [left, leftLimit] = lines[first];
      const [right, rightLimit] = lines[second];
      const determinant = subtract(multiply(left[0], right[1]), multiply(left[1], right[0]));
      if (determinant.numerator === 0n) continue;
      const x = divide(subtract(multiply(leftLimit, right[1]), multiply(left[1], rightLimit)), determinant);
      const y = divide(subtract(multiply(left[0], rightLimit), multiply(leftLimit, right[0])), determinant);
      const point = [x, y];
      const withinBox = compare(x, fromNumber(model.factors[0].min)) >= 0 && compare(x, fromNumber(model.factors[0].max)) <= 0
        && compare(y, fromNumber(model.factors[1].min)) >= 0 && compare(y, fromNumber(model.factors[1].max)) <= 0;
      const withinStrips = model.constraints.every(constraint => {
        const coefficients = [fromNumber(constraint.coefficients.x ?? 0), fromNumber(constraint.coefficients.y ?? 0)];
        const value = dot(coefficients, point);
        return compare(value, fromNumber(constraint.min)) >= 0 && compare(value, fromNumber(constraint.max)) <= 0;
      });
      if (withinBox && withinStrips && !points.some(existing => key(existing) === key(point))) points.push(point);
    }
  }
  return points;
}

function oracleClaim(model, kind, vertices) {
  const claimKind = kind === 'difference' ? 'A_ABOVE_B' : 'A_ABOVE_THRESHOLD';
  const rowsA = model.rows.filter(row => row.group === 'A');
  const rowsB = model.rows.filter(row => row.group === 'B');
  const groupMean = (rows, vertex) => divide(rows.reduce((total, row) => {
    const loadings = model.factors.map(factor => fromNumber(row.loadings[factor.id] ?? 0));
    return add(total, add(fromNumber(row.value), dot(loadings, vertex)));
  }, rat(0n)), rat(BigInt(rows.length)));
  const errorRadius = rows => divide(rows.reduce((total, row) => add(total, fromNumber(row.uncertainty)), rat(0n)), rat(BigInt(rows.length)));
  const radius = claimKind === 'A_ABOVE_B' ? add(errorRadius(rowsA), errorRadius(rowsB)) : errorRadius(rowsA);
  const values = vertices.map(vertex => subtract(groupMean(rowsA, vertex), claimKind === 'A_ABOVE_B' ? groupMean(rowsB, vertex) : fromNumber(model.threshold)));
  return { min: subtract(values.reduce((best, value) => compare(value, best) < 0 ? value : best), radius), max: add(values.reduce((best, value) => compare(value, best) > 0 ? value : best), radius), radius, values, meansA: vertices.map(vertex => groupMean(rowsA, vertex)), meansB: vertices.map(vertex => groupMean(rowsB, vertex)), uncertaintyA: errorRadius(rowsA), uncertaintyB: errorRadius(rowsB) };
}

test('seeded random small models match an independent exact boundary-intersection oracle', () => {
  let seed = 0x9e3779b9;
  const integer = maximum => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * maximum);
  };
  let checked = 0;
  for (let trial = 0; trial < 180; trial += 1) {
    const rows = Array.from({ length: 2 + integer(4) }, (_unused, index) => ({
      id: String(index),
      group: index === 0 ? 'A' : index === 1 ? 'B' : integer(2) ? 'A' : 'B',
      value: (integer(25) - 12) / 4,
      uncertainty: integer(5) / 4,
      loadings: { x: (integer(9) - 4) / 2, y: (integer(9) - 4) / 2 }
    }));
    const constraints = Array.from({ length: integer(5) }, (_unused, index) => {
      const coefficientX = integer(7) - 3;
      const coefficientY = integer(7) - 3;
      return {
        id: 'c' + index,
        coefficients: { x: coefficientX / 2, y: coefficientY / 2 },
        min: (integer(17) - 8) / 4,
        max: (integer(17) - 8) / 4
      };
    }).map(constraint => constraint.min <= constraint.max ? constraint : { ...constraint, min: constraint.max, max: constraint.min });
    const model = {
      schemaVersion: 1, rows, factors: [{ id: 'x', min: -2, max: 2 }, { id: 'y', min: -1, max: 2 }], constraints, threshold: (integer(25) - 12) / 4
    };
    const vertices = oracleVertices(model);
    const result = compareFactorLedger(model);
    if (!vertices.length) {
      assert.equal(result.status, 'infeasible');
      assert.equal(result.claims, null);
      continue;
    }
    checked += 1;
    assert.equal(result.status, 'ready');
    for (const kind of ['difference', 'threshold']) {
      const expected = oracleClaim(model, kind, vertices);
      const claim = result.claims[kind];
      assertInterval(claim.interval, expected.min, expected.max, 'random trial ' + trial + ', ' + kind);
      const expectedStatus = expected.min.numerator > 0n ? 'robust' : expected.max.numerator <= 0n ? 'contradicted' : 'ambiguous';
      assert.equal(claim.status, expectedStatus);
      for (const [world, endpoint, maximize] of [[claim.witnessMin, expected.min, false], [claim.witnessMax, expected.max, true]]) {
        const factorValues = model.factors.map(factor => {
          const exactValue = world.exactFactorValues[factor.id];
          return rat(BigInt(exactValue.numerator), BigInt(exactValue.denominator));
        });
        assert.ok(compare(factorValues[0], fromNumber(model.factors[0].min)) >= 0);
        assert.ok(compare(factorValues[0], fromNumber(model.factors[0].max)) <= 0);
        assert.ok(compare(factorValues[1], fromNumber(model.factors[1].min)) >= 0);
        assert.ok(compare(factorValues[1], fromNumber(model.factors[1].max)) <= 0);
        for (const constraint of model.constraints) {
          const coefficients = model.factors.map(factor => fromNumber(constraint.coefficients[factor.id] ?? 0));
          const value = dot(coefficients, factorValues);
          assert.ok(compare(value, fromNumber(constraint.min)) >= 0, 'witness violates lower strip boundary');
          assert.ok(compare(value, fromNumber(constraint.max)) <= 0, 'witness violates upper strip boundary');
        }
        let sumA = rat(0n);
        let sumB = rat(0n);
        let countA = 0;
        let countB = 0;
        for (const [index, source] of model.rows.entries()) {
          const witnessRow = world.rows[index];
          assert.equal(witnessRow.id, source.id);
          assert.equal(witnessRow.group, source.group);
          const error = fromNumber(witnessRow.error);
          assert.ok(compare(error, negate(fromNumber(source.uncertainty))) >= 0);
          assert.ok(compare(error, fromNumber(source.uncertainty)) <= 0);
          const loadings = model.factors.map(factor => fromNumber(source.loadings[factor.id] ?? 0));
          const actual = add(add(fromNumber(source.value), error), dot(loadings, factorValues));
          assert.equal(witnessRow.actual, Number(actual.numerator) / Number(actual.denominator));
          if (source.group === 'A') { sumA = add(sumA, actual); countA += 1; }
          else { sumB = add(sumB, actual); countB += 1; }
        }
        const meanA = divide(sumA, rat(BigInt(countA)));
        const meanB = divide(sumB, rat(BigInt(countB)));
        const score = subtract(meanA, kind === 'difference' ? meanB : fromNumber(model.threshold));
        assert.deepEqual(world.exactValue, exact(score));
        assert.deepEqual(exact(score), exact(endpoint));
        assert.equal(world.value, Number(score.numerator) / Number(score.denominator));
        assert.equal(world.groupMeans.A, Number(meanA.numerator) / Number(meanA.denominator));
        assert.equal(world.groupMeans.B, Number(meanB.numerator) / Number(meanB.denominator));
        assert.equal(maximize, world === claim.witnessMax);
      }
    }
  }
  assert.ok(checked > 80);
});

test('normalization rejects malformed detached schemas and enforces strict budgets', () => {
  const base = defaultFactorLedger();
  const invalidModels = [
    null, [], {},
    { ...base, schemaVersion: 2 },
    { ...base, factors: [base.factors[0]] },
    { ...base, factors: [...base.factors, { id: 'z', min: 0, max: 1 }] },
    { ...base, rows: base.rows.map(row => ({ ...row, loadings: { ...row.loadings, z: 1 } })) },
    { ...base, constraints: [{ id: 'bad', coefficients: { offset: 1 }, min: 2, max: 1 }] },
    { ...base, constraints: Array.from({ length: MAX_CONSTRAINTS + 1 }, (_unused, index) => ({ id: String(index), coefficients: {}, min: 0, max: 0 })) },
    { ...base, rows: Array.from({ length: MAX_ROWS + 1 }, (_unused, index) => ({ id: String(index), group: index % 2 ? 'A' : 'B', value: 0, uncertainty: 0, loadings: {} })) },
    { ...base, constraints: null },
    { ...base, threshold: MAX_ABSOLUTE_INPUT + 1 },
    { ...base, rows: [{ ...base.rows[0], loadings: null }, base.rows[1]] },
    { ...base, rows: [{ ...base.rows[0], uncertainty: -1 }, base.rows[1]] }
  ];
  for (const model of invalidModels) assert.throws(() => normalizeFactorLedger(model));

  const sparse = defaultFactorLedger();
  delete sparse.rows[1];
  assert.throws(() => compareFactorLedger(sparse));
  const extra = defaultFactorLedger();
  extra.constraints.note = true;
  assert.throws(() => compareFactorLedger(extra));

  const frozen = freezeDeep(defaultFactorLedger());
  const before = structuredClone(frozen);
  const result = compareFactorLedger(frozen);
  assert.deepEqual(frozen, before);
  result.model.rows[0].value = 999;
  result.model.rows[0].loadings.offset = 999;
  result.factorRegion.vertices[0].values.offset = 999;
  result.claims.difference.witnessMin.rows[0].actual = 999;
  result.claims.difference.witnessMin.factorValues.offset = 999;
  assert.equal(result.claims.difference.witnessMax.rows[0].actual, 10.5);
  assert.equal(result.claims.threshold.witnessMin.rows[0].actual, 10.1);
  assert.deepEqual(frozen, before);
});
