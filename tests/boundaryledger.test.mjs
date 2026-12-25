import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_ABSOLUTE_INPUT, MAX_ROWS, NUMBER_SEMANTICS, applyMeasurement, compareLedger, defaultLedger, normalizeLedger } from '../public/boundaryledger/engine.mjs';

function reduced(numerator, denominator = 1) {
  let left = Math.abs(numerator);
  let right = denominator;
  while (right) [left, right] = [right, left % right];
  return { numerator: String(numerator / left), denominator: String(denominator / left) };
}

function assertInterval(actual, minNumerator, maxNumerator, denominator = 1) {
  assert.equal(actual.min, minNumerator / denominator);
  assert.equal(actual.max, maxNumerator / denominator);
  assert.deepEqual(actual.exact, { min: reduced(minNumerator, denominator), max: reduced(maxNumerator, denominator) });
}

function simpleModel(valueA = 0, valueB = 0, uncertainty = 0) {
  return {
    schemaVersion: 1,
    rows: [
      { id: 'A', group: 'A', value: valueA, uncertainty },
      { id: 'B', group: 'B', value: valueB, uncertainty: 0 }
    ],
    sharedOffset: { min: 0, max: 0 },
    threshold: 0
  };
}

function freezeDeep(value) {
  for (const child of Object.values(value)) if (child && typeof child === 'object') freezeDeep(child);
  return Object.freeze(value);
}

function assertJsonData(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value));
    assert.equal(Object.is(value, -0), false);
    return;
  }
  assert.equal(typeof value, 'object');
  for (const child of Object.values(value)) assertJsonData(child);
}

test('default ledger exposes shared-calibration cancellation and unattainable marginal subtraction', () => {
  const model = defaultLedger();
  const result = compareLedger(model);
  assert.deepEqual(result.model, model);
  assert.equal(result.claims.difference.kind, 'A_ABOVE_B');
  assert.equal(result.claims.difference.status, 'robust');
  assertInterval(result.claims.difference.interval, 3, 7, 5);
  assert.equal(result.claims.threshold.kind, 'A_ABOVE_THRESHOLD');
  assert.equal(result.claims.threshold.status, 'ambiguous');
  assertInterval(result.claims.threshold.interval, -15, 29, 10);
  assertInterval(result.groupMeanRanges.A, 40, 62, 5);
  assertInterval(result.groupMeanRanges.B, 35, 57, 5);
  assertInterval(result.naiveDifference, -17, 27, 5);
  assert.equal(result.naiveDifference.attainable, false);
  assert.match(result.naiveDifference.label, /不是可达世界/);
  assert.equal(result.numberSemantics, NUMBER_SEMANTICS);
  assert.match(result.numberSemantics, /String\(number\).*不表示传感器真实值准确/);
});

test('default witnesses are complete feasible worlds, with one shared offset per world', () => {
  const { difference, threshold } = compareLedger(defaultLedger()).claims;
  assert.deepEqual(difference.witnessMin, {
    sharedOffset: -2,
    rows: [
      { id: 'a-1', group: 'A', reported: 10, error: -0.2, actual: 7.8 },
      { id: 'a-2', group: 'A', reported: 10.4, error: -0.2, actual: 8.2 },
      { id: 'b-1', group: 'B', reported: 9, error: 0.2, actual: 7.2 },
      { id: 'b-2', group: 'B', reported: 9.4, error: 0.2, actual: 7.6 }
    ],
    groupMeans: { A: 8, B: 7.4 },
    value: 0.6,
    exactValue: { numerator: '3', denominator: '5' }
  });
  assert.deepEqual(difference.witnessMax.rows.map(row => row.error), [0.2, 0.2, -0.2, -0.2]);
  assert.equal(difference.witnessMax.sharedOffset, -2);
  assert.deepEqual(difference.witnessMax.groupMeans, { A: 8.4, B: 7 });
  assert.deepEqual(difference.witnessMax.exactValue, { numerator: '7', denominator: '5' });
  assert.equal(threshold.witnessMin.sharedOffset, -2);
  assert.equal(threshold.witnessMax.sharedOffset, 2);
  assert.deepEqual(threshold.witnessMin.rows.map(row => row.error), [-0.2, -0.2, 0, 0]);
  assert.deepEqual(threshold.witnessMax.rows.map(row => row.error), [0.2, 0.2, 0, 0]);
  assert.deepEqual(threshold.witnessMin.exactValue, { numerator: '-3', denominator: '2' });
  assert.deepEqual(threshold.witnessMax.exactValue, { numerator: '29', denominator: '10' });
});

test('unequal group sizes use independent arithmetic means and hand-computed linear extrema', () => {
  const model = {
    schemaVersion: 1,
    rows: [
      { id: 'a1', group: 'A', value: 2, uncertainty: 0.1 },
      { id: 'b1', group: 'B', value: 4, uncertainty: 1 },
      { id: 'a2', group: 'A', value: 8, uncertainty: 0.2 },
      { id: 'a3', group: 'A', value: 11, uncertainty: 0.6 },
      { id: 'b2', group: 'B', value: 6, uncertainty: 0 }
    ],
    sharedOffset: { min: -0.4, max: 0.7 },
    threshold: 6.9
  };
  const result = compareLedger(model);
  assertInterval(result.claims.difference.interval, 12, 28, 10);
  assertInterval(result.claims.threshold.interval, -6, 11, 10);
  assertInterval(result.groupMeanRanges.A, 63, 80, 10);
  assertInterval(result.groupMeanRanges.B, 41, 62, 10);
  assertInterval(result.naiveDifference, 1, 39, 10);
  assert.deepEqual(result.claims.difference.witnessMin.groupMeans, { A: 6.3, B: 5.1 });
  assert.deepEqual(result.claims.difference.witnessMax.groupMeans, { A: 6.9, B: 4.1 });
  assert.deepEqual(result.claims.difference.witnessMin.rows.map(row => row.error), [-0.1, 1, -0.2, -0.6, 0]);
  assert.deepEqual(result.claims.difference.witnessMax.rows.map(row => row.error), [0.1, -1, 0.2, 0.6, 0]);
});

test('a changed common offset shifts threshold and both means but never widens the difference', () => {
  const first = compareLedger(defaultLedger());
  const model = defaultLedger();
  model.sharedOffset = { min: -MAX_ABSOLUTE_INPUT, max: MAX_ABSOLUTE_INPUT };
  const wide = compareLedger(model);
  assert.deepEqual(wide.claims.difference.interval, first.claims.difference.interval);
  assert.equal(wide.claims.difference.status, 'robust');
  assert.equal(wide.claims.difference.witnessMin.sharedOffset, -MAX_ABSOLUTE_INPUT);
  assert.equal(wide.claims.threshold.status, 'ambiguous');
  assert.equal(wide.naiveDifference.attainable, false);
  assert.ok(wide.naiveDifference.min < -1e12);
  model.sharedOffset = { min: 5, max: 5 };
  const fixed = compareLedger(model);
  assertInterval(fixed.claims.threshold.interval, 55, 59, 10);
  assert.deepEqual(fixed.naiveDifference.exact, fixed.claims.difference.interval.exact);
  assert.equal(fixed.naiveDifference.attainable, true);
  assert.match(fixed.naiveDifference.label, /共享偏移固定/);
});

test('strict greater-than claims distinguish touching zero, exact ties and positive points', () => {
  const cases = [
    { value: 0, radius: 0, status: 'contradicted' },
    { value: 1, radius: 1, status: 'ambiguous' },
    { value: -1, radius: 1, status: 'contradicted' },
    { value: 1, radius: 0, status: 'robust' },
    { value: -1, radius: 0, status: 'contradicted' },
    { value: 0, radius: 1, status: 'ambiguous' },
    { value: 1e-30, radius: 0, status: 'robust' },
    { value: -1e-30, radius: 0, status: 'contradicted' }
  ];
  for (const entry of cases) {
    const result = compareLedger(simpleModel(entry.value, 0, entry.radius));
    for (const claim of Object.values(result.claims)) assert.equal(claim.status, entry.status);
  }
});

test('decimal cancellation at zero uses exact fractions rather than a floating-point tolerance', () => {
  const model = simpleModel(0.1, 0.15);
  model.rows.splice(1, 0, { id: 'A2', group: 'A', value: 0.2, uncertainty: 0 });
  model.threshold = 0.15;
  const result = compareLedger(model);
  assert.ok((0.1 + 0.2) / 2 > 0.15);
  for (const claim of Object.values(result.claims)) {
    assert.equal(claim.status, 'contradicted');
    assertInterval(claim.interval, 0, 0);
    assert.deepEqual(claim.witnessMin.exactValue, reduced(0));
  }
  model.rows = simpleModel(0.3, 0.1, 0.2).rows;
  assert.equal(compareLedger(model).claims.difference.status, 'ambiguous');
  assert.equal(compareLedger(model).claims.difference.interval.exact.min.numerator, '0');
});

test('String(number) semantics preserve exponent inputs and prior numeric rounding explicitly', () => {
  const model = simpleModel(1e-7, 2e-8, 3e-9);
  model.sharedOffset = { min: -4e-8, max: 5e-8 };
  model.threshold = 7e-8;
  const result = compareLedger(model);
  assertInterval(result.claims.difference.interval, 77, 83, 1e9);
  assertInterval(result.claims.threshold.interval, -13, 83, 1e9);
  const preRounded = simpleModel(0.1 + 0.2, 0.3);
  const difference = compareLedger(preRounded).claims.difference;
  assert.equal(difference.status, 'robust');
  assert.deepEqual(difference.interval.exact.min, { numerator: '1', denominator: '25000000000000000' });
  assert.equal(difference.interval.min, 4e-17);
});

test('subnormal inputs and rational means remain exact even when Number output underflows', () => {
  const model = simpleModel(Number.MIN_VALUE, 0);
  model.rows.push({ id: 'A2', group: 'A', value: 0, uncertainty: 0 });
  model.rows.push({ id: 'A3', group: 'A', value: 0, uncertainty: 0 });
  const result = compareLedger(model);
  const expected = { numerator: '1', denominator: '6' + '0'.repeat(323) };
  for (const claim of Object.values(result.claims)) {
    assert.equal(claim.status, 'robust');
    assert.equal(claim.interval.min, 0);
    assert.deepEqual(claim.interval.exact.min, expected);
    assert.deepEqual(claim.witnessMin.exactValue, expected);
  }
  model.rows[0].value = -Number.MIN_VALUE;
  assert.equal(compareLedger(model).claims.difference.status, 'contradicted');
  assertJsonData(compareLedger(model));
  const tiny = compareLedger(simpleModel(Number.MIN_VALUE, 0));
  assert.equal(tiny.claims.difference.interval.min, Number.MIN_VALUE);
});

test('normalization is strict, canonical and detached, including negative-zero handling', () => {
  const original = simpleModel(-0, 0, -0);
  original.sharedOffset = { min: -0, max: -0 };
  original.threshold = -0;
  const model = normalizeLedger(freezeDeep(original));
  assert.deepEqual(Object.keys(model), ['schemaVersion', 'rows', 'sharedOffset', 'threshold']);
  assert.deepEqual(Object.keys(model.rows[0]), ['id', 'group', 'value', 'uncertainty']);
  assert.notEqual(model, original);
  assert.notEqual(model.rows, original.rows);
  assert.notEqual(model.rows[0], original.rows[0]);
  assert.notEqual(model.sharedOffset, original.sharedOffset);
  assertJsonData(model);
  const reversedKeys = { threshold: 0, sharedOffset: { max: 0, min: 0 }, rows: model.rows, schemaVersion: 1 };
  assert.equal(JSON.stringify(normalizeLedger(reversedKeys)), JSON.stringify(model));
  const prototypeFree = Object.assign(Object.create(null), model);
  assert.deepEqual(normalizeLedger(prototypeFree), model);
});

test('all inputs reject malformed data, reversed bounds and missing or duplicate measurements', () => {
  const badModels = [
    null, [], 'ledger', {},
    { ...defaultLedger(), schemaVersion: 2 },
    { ...defaultLedger(), schemaVersion: '1' },
    { ...defaultLedger(), extra: true },
    { ...defaultLedger(), rows: null },
    { ...defaultLedger(), rows: [] },
    { ...defaultLedger(), rows: defaultLedger().rows.slice(0, 1) },
    { ...defaultLedger(), rows: defaultLedger().rows.map(row => ({ ...row, group: 'A' })) },
    { ...defaultLedger(), rows: defaultLedger().rows.map(row => ({ ...row, group: 'B' })) },
    { ...defaultLedger(), sharedOffset: null },
    { ...defaultLedger(), sharedOffset: { min: 2, max: -2 } },
    { ...defaultLedger(), sharedOffset: { min: 0 } },
    { ...defaultLedger(), sharedOffset: { min: 0, max: 1, extra: 0 } },
    { ...defaultLedger(), sharedOffset: { min: '0', max: 1 } },
    { ...defaultLedger(), sharedOffset: { min: 0, max: Infinity } },
    { ...defaultLedger(), threshold: NaN },
    { ...defaultLedger(), threshold: undefined },
    { ...defaultLedger(), threshold: '9.5' }
  ];
  const invalidRows = [
    null, [], {},
    { ...defaultLedger().rows[0], id: '' },
    { ...defaultLedger().rows[0], id: ' ' },
    { ...defaultLedger().rows[0], id: ' a ' },
    { ...defaultLedger().rows[0], id: 1 },
    { ...defaultLedger().rows[0], id: 'a'.repeat(101) },
    { ...defaultLedger().rows[0], id: 'b-1' },
    { ...defaultLedger().rows[0], group: 'C' },
    { ...defaultLedger().rows[0], value: null },
    { ...defaultLedger().rows[0], value: '10' },
    { ...defaultLedger().rows[0], value: NaN },
    { ...defaultLedger().rows[0], value: Infinity },
    { ...defaultLedger().rows[0], value: 10n },
    { ...defaultLedger().rows[0], uncertainty: -0.1 },
    { ...defaultLedger().rows[0], uncertainty: Infinity },
    { ...defaultLedger().rows[0], uncertainty: '0.2' },
    { ...defaultLedger().rows[0], extra: false }
  ];
  for (const row of invalidRows) badModels.push({ ...defaultLedger(), rows: [row, ...defaultLedger().rows.slice(1)] });
  const missingValue = defaultLedger();
  delete missingValue.rows[0].value;
  badModels.push(missingValue);
  for (const model of badModels) {
    const before = structuredClone(model);
    assert.throws(() => normalizeLedger(model), { name: /^(TypeError|RangeError)$/ });
    assert.throws(() => compareLedger(model), { name: /^(TypeError|RangeError)$/ });
    assert.deepEqual(model, before);
  }
});

test('strict JSON shapes reject sparse arrays, extra properties, prototypes, symbols and accessors', () => {
  const sparse = defaultLedger();
  delete sparse.rows[1];
  assert.throws(() => compareLedger(sparse), /稠密|空槽/);
  const extraArray = defaultLedger();
  extraArray.rows.note = 'extra';
  assert.throws(() => normalizeLedger(extraArray), /额外字段/);
  const symbol = defaultLedger();
  symbol.rows[0][Symbol('hidden')] = 1;
  assert.throws(() => compareLedger(symbol), /字段不符合/);
  const hidden = defaultLedger();
  Object.defineProperty(hidden.rows[0], 'value', { value: 10, enumerable: false });
  assert.throws(() => compareLedger(hidden), /可枚举/);
  const custom = Object.assign(Object.create({ inherited: 1 }), defaultLedger());
  assert.throws(() => compareLedger(custom), /普通对象/);
  let calls = 0;
  const accessor = defaultLedger();
  Object.defineProperty(accessor.rows[0], 'value', { enumerable: true, get() { calls += 1; return 10; } });
  assert.throws(() => compareLedger(accessor), /数据属性/);
  const arrayAccessor = defaultLedger();
  Object.defineProperty(arrayAccessor.rows, '0', { enumerable: true, get() { calls += 1; return defaultLedger().rows[0]; } });
  assert.throws(() => compareLedger(arrayAccessor), /访问器/);
  assert.equal(calls, 0);
});

test('row and magnitude budgets are explicit, with inclusive finite input limits', () => {
  assert.equal(MAX_ROWS, 64);
  const model = defaultLedger();
  model.rows = Array.from({ length: MAX_ROWS }, (_unused, index) => ({ id: String(index), group: index % 2 ? 'A' : 'B', value: MAX_ABSOLUTE_INPUT, uncertainty: MAX_ABSOLUTE_INPUT }));
  model.sharedOffset = { min: -MAX_ABSOLUTE_INPUT, max: MAX_ABSOLUTE_INPUT };
  model.threshold = -MAX_ABSOLUTE_INPUT;
  const result = compareLedger(model);
  assertInterval(result.claims.difference.interval, -2e12, 2e12);
  assertInterval(result.claims.threshold.interval, 0, 4e12);
  assertJsonData(result);
  model.rows.push({ ...model.rows[0], id: 'too-many' });
  assert.throws(() => compareLedger(model), /观测数量/);
  for (const field of ['value', 'uncertainty']) {
    const invalid = defaultLedger();
    invalid.rows[0][field] = MAX_ABSOLUTE_INPUT + 1;
    assert.throws(() => compareLedger(invalid), /绝对值/);
  }
  for (const field of ['min', 'max']) {
    const invalid = defaultLedger();
    invalid.sharedOffset[field] = -(MAX_ABSOLUTE_INPUT + 1);
    assert.throws(() => compareLedger(invalid), /绝对值/);
  }
  assert.throws(() => compareLedger({ ...defaultLedger(), threshold: MAX_ABSOLUTE_INPUT + 1 }), /绝对值/);
});

test('applyMeasurement validates whole replacements and never changes the input or row identity', () => {
  const model = freezeDeep(defaultLedger());
  const before = structuredClone(model);
  const patch = freezeDeep({ value: 20, uncertainty: 0.1, group: 'B' });
  const updated = applyMeasurement(model, 'a-1', patch);
  assert.deepEqual(updated.rows[0], { id: 'a-1', group: 'B', value: 20, uncertainty: 0.1 });
  assert.deepEqual(model, before);
  assert.notEqual(updated.rows[1], model.rows[1]);
  assert.notEqual(updated.sharedOffset, model.sharedOffset);
  assert.deepEqual(normalizeLedger(updated), updated);
  const unchanged = applyMeasurement(model, 'a-1', {});
  assert.deepEqual(unchanged, model);
  assert.notEqual(unchanged.rows[0], model.rows[0]);
  const patches = [null, [], { value: NaN }, { uncertainty: -1 }, { id: 'new' }, { extra: true }, { value: undefined }];
  for (const invalid of patches) assert.throws(() => applyMeasurement(model, 'a-1', invalid));
  assert.throws(() => applyMeasurement(model, 'missing', {}), /找不到/);
  assert.throws(() => applyMeasurement(model, 1, {}), /ID/);
  assert.throws(() => applyMeasurement(simpleModel(), 'A', { group: 'B' }), /两组/);
  const invalidSource = defaultLedger();
  invalidSource.rows[0].uncertainty = -1;
  assert.throws(() => applyMeasurement(invalidSource, 'a-1', { uncertainty: 0 }), /不能为负/);
  assert.deepEqual(model, before);
});

test('every result is detached from inputs, sibling claims, witnesses and repeated calls', () => {
  const model = defaultLedger();
  const before = structuredClone(model);
  const result = compareLedger(freezeDeep(model));
  const stable = JSON.stringify(result);
  assert.equal(JSON.stringify(compareLedger(model)), stable);
  result.model.rows[0].value = 999;
  result.model.sharedOffset.min = -999;
  result.claims.difference.witnessMin.rows[0].actual = 999;
  result.claims.difference.witnessMin.groupMeans.A = 999;
  result.claims.difference.witnessMin.exactValue.numerator = '999';
  result.claims.difference.interval.exact.min.numerator = '999';
  result.groupMeanRanges.A.exact.min.numerator = '999';
  assert.deepEqual(model, before);
  assert.equal(result.claims.difference.witnessMax.rows[0].actual, 8.2);
  assert.equal(result.claims.threshold.witnessMin.rows[0].actual, 7.8);
  assert.equal(result.claims.threshold.witnessMin.groupMeans.A, 8);
  assert.equal(result.claims.threshold.witnessMin.exactValue.numerator, '-3');
  assert.equal(result.groupMeanRanges.B.exact.min.numerator, '7');
  assert.equal(JSON.stringify(compareLedger(model)), stable);
  const anotherDefault = defaultLedger();
  anotherDefault.rows[0].value = 0;
  assert.equal(defaultLedger().rows[0].value, 10);
});

test('stable JSON exports contain only finite numbers and strings, with no BigInt', () => {
  const result = compareLedger(defaultLedger());
  assertJsonData(result);
  const restored = JSON.parse(JSON.stringify(result));
  assert.deepEqual(restored, result);
  assert.deepEqual(compareLedger(restored.model), result);
  assert.deepEqual(Object.keys(result), ['model', 'claims', 'groupMeanRanges', 'naiveDifference', 'numberSemantics']);
  assert.deepEqual(Object.keys(result.claims), ['difference', 'threshold']);
  for (const claim of Object.values(result.claims)) {
    assert.deepEqual(Object.keys(claim), ['kind', 'status', 'interval', 'witnessMin', 'witnessMax']);
    assert.deepEqual(Object.keys(claim.interval), ['min', 'max', 'exact']);
    assert.deepEqual(Object.keys(claim.witnessMin), ['sharedOffset', 'rows', 'groupMeans', 'value', 'exactValue']);
  }
});

function enumerateQuarterWorlds(model) {
  const countA = model.rows.filter(row => row.group === 'A').length;
  const countB = model.rows.length - countA;
  const difference = { min: Infinity, max: -Infinity, denominator: 4 * countA * countB };
  const threshold = { min: Infinity, max: -Infinity, denominator: 4 * countA };
  const groupA = { min: Infinity, max: -Infinity, denominator: 4 * countA };
  const groupB = { min: Infinity, max: -Infinity, denominator: 4 * countB };
  for (const offset of [model.sharedOffset.min, model.sharedOffset.max]) {
    for (let mask = 0; mask < 2 ** model.rows.length; mask += 1) {
      let sumA = 0;
      let sumB = 0;
      model.rows.forEach((row, index) => {
        const actual = 4 * row.value + (mask & (1 << index) ? 4 : -4) * row.uncertainty + 4 * offset;
        if (row.group === 'A') sumA += actual; else sumB += actual;
      });
      const values = [sumA * countB - sumB * countA, sumA - 4 * model.threshold * countA, sumA, sumB];
      [difference, threshold, groupA, groupB].forEach((range, index) => {
        range.min = Math.min(range.min, values[index]);
        range.max = Math.max(range.max, values[index]);
      });
    }
  }
  return { difference, threshold, groupA, groupB };
}

function assertQuarterWitness(world, model, kind, expectedNumerator, denominator) {
  assert.ok(world.sharedOffset >= model.sharedOffset.min && world.sharedOffset <= model.sharedOffset.max);
  assert.equal(world.rows.length, model.rows.length);
  let sumA = 0;
  let sumB = 0;
  let countA = 0;
  let countB = 0;
  world.rows.forEach((row, index) => {
    const source = model.rows[index];
    assert.equal(row.id, source.id);
    assert.equal(row.group, source.group);
    assert.equal(row.reported, source.value);
    assert.ok(Math.abs(row.error) <= source.uncertainty);
    const actual = 4 * source.value + 4 * row.error + 4 * world.sharedOffset;
    assert.equal(row.actual, actual / 4);
    if (row.group === 'A') { sumA += actual; countA += 1; } else { sumB += actual; countB += 1; }
  });
  assert.equal(world.groupMeans.A, sumA / (4 * countA));
  assert.equal(world.groupMeans.B, sumB / (4 * countB));
  const numerator = kind === 'difference' ? sumA * countB - sumB * countA : sumA - 4 * model.threshold * countA;
  assert.equal(numerator, expectedNumerator);
  assert.equal(world.value, numerator / denominator);
  assert.deepEqual(world.exactValue, reduced(numerator, denominator));
}

test('seeded small models match an independent exhaustive integer-lattice oracle and feasible witnesses', () => {
  let seed = 0x6a09e667;
  const integer = maximum => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * maximum);
  };
  const observedStatuses = new Set();
  for (let trial = 0; trial < 160; trial += 1) {
    const count = 2 + integer(5);
    const min = integer(17) - 8;
    const model = {
      schemaVersion: 1,
      rows: Array.from({ length: count }, (_unused, index) => ({
        id: index === 0 ? '__proto__' : String(index),
        group: index === 0 ? 'A' : index === 1 ? 'B' : integer(2) ? 'A' : 'B',
        value: (integer(41) - 20) / 4,
        uncertainty: integer(9) / 4
      })),
      sharedOffset: { min: min / 4, max: (min + integer(13)) / 4 },
      threshold: (integer(41) - 20) / 4
    };
    const expected = enumerateQuarterWorlds(model);
    const result = compareLedger(model);
    for (const kind of ['difference', 'threshold']) {
      const claim = result.claims[kind];
      const reference = expected[kind];
      assertInterval(claim.interval, reference.min, reference.max, reference.denominator);
      const status = reference.min > 0 ? 'robust' : reference.max <= 0 ? 'contradicted' : 'ambiguous';
      assert.equal(claim.status, status);
      observedStatuses.add(status);
      assertQuarterWitness(claim.witnessMin, model, kind, reference.min, reference.denominator);
      assertQuarterWitness(claim.witnessMax, model, kind, reference.max, reference.denominator);
    }
    assertInterval(result.groupMeanRanges.A, expected.groupA.min, expected.groupA.max, expected.groupA.denominator);
    assertInterval(result.groupMeanRanges.B, expected.groupB.min, expected.groupB.max, expected.groupB.denominator);
    const countA = model.rows.filter(row => row.group === 'A').length;
    const countB = count - countA;
    assertInterval(result.naiveDifference, expected.groupA.min * countB - expected.groupB.max * countA, expected.groupA.max * countB - expected.groupB.min * countA, expected.difference.denominator);
    assert.equal(result.naiveDifference.attainable, model.sharedOffset.min === model.sharedOffset.max);
    const reordered = { ...model, rows: [...model.rows].reverse() };
    const orderResult = compareLedger(reordered);
    for (const kind of ['difference', 'threshold']) assert.deepEqual(orderResult.claims[kind].interval, result.claims[kind].interval);
    assertJsonData(result);
  }
  assert.deepEqual([...observedStatuses].sort(), ['ambiguous', 'contradicted', 'robust']);
});
