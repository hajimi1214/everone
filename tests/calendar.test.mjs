import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePlans } from '../public/engine/analysis.mjs';
import { compareDates } from '../public/engine/calendar.mjs';

function scene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'calendar-test',
    title: '日期对照测试',
    site: {
      latitude: 40,
      longitude: 0,
      utcOffset: 0,
      date: '2026-03-20'
    },
    bounds: { width: 20, depth: 20 },
    objects: [],
    zones: [{
      id: 'rest',
      label: '休憩区',
      color: '#6688aa',
      x: 10,
      z: 5,
      width: 2,
      depth: 2,
      people: 4,
      start: 12,
      end: 12.5
    }],
    ...overrides
  };
}

function treeScene() {
  return scene({
    objects: [
      { id: 'fixed-building', kind: 'building', x: 2, z: 18, width: 2, depth: 2, height: 1, transmission: 0, added: false },
      { id: 'mature-tree', kind: 'tree', x: 10, z: 5, width: 8, depth: 8, height: 1, transmission: 0.2, added: false },
      { id: 'added-sail', kind: 'sail', x: 18, z: 18, width: 2, depth: 2, height: 1, transmission: 0.3, added: true },
      { id: 'added-tree', kind: 'tree', x: 10, z: 5, width: 8, depth: 8, height: 1, transmission: 0.4, added: true }
    ]
  });
}

function freezeInput(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeInput);
    Object.freeze(value);
  }
  return value;
}

test('each date matches comparePlans and preserves the caller scene', () => {
  const input = scene({
    objects: [
      { id: 'fixed-building', kind: 'building', x: 10, z: 10, width: 2, depth: 2, height: 3, transmission: 0, added: false },
      { id: 'added-sail', kind: 'sail', x: 18, z: 18, width: 2, depth: 2, height: 3, transmission: 0, added: true }
    ]
  });
  const original = structuredClone(input);
  const dates = ['2026-06-21', '2026-03-20'];
  const options = { stepMinutes: 15, cellSize: 0.5 };
  const result = compareDates(input, dates, options);

  assert.deepEqual(result.entries.map(({ date }) => date), dates);
  assert.equal(result.stepMinutes, options.stepMinutes);
  assert.equal(result.cellSize, options.cellSize);
  for (const entry of result.entries) {
    assert.deepEqual(entry.comparison, comparePlans({
      ...input,
      site: { ...input.site, date: entry.date }
    }, { ...options, grid: false }));
    assert.equal(entry.comparison.baseline.grid, null);
    assert.equal(entry.comparison.proposal.grid, null);
    assert.deepEqual(entry.treeTransmissions, {});
  }
  assert.deepEqual(input, original);
});

test('manual seasonal tree transmissions change direct-sun exposure in the fixed layout', () => {
  const input = treeScene();
  const dates = ['2026-06-21', '2026-12-21'];
  const result = compareDates(input, dates, {
    stepMinutes: 15,
    cellSize: 0.5,
    treeTransmissions: {
      '2026-06-21': { 'mature-tree': 0.1, 'added-tree': 0.3 },
      '2026-12-21': { 'mature-tree': 0.8, 'added-tree': 0.9 }
    }
  });
  const [summer, winter] = result.entries;
  const defaults = compareDates(input, dates, { stepMinutes: 15, cellSize: 0.5 });

  assert.ok(Math.abs(summer.comparison.baseline.totalPersonHours - 0.2) < 1e-10);
  assert.ok(Math.abs(summer.comparison.proposal.totalPersonHours - 0.06) < 1e-10);
  assert.ok(Math.abs(winter.comparison.baseline.totalPersonHours - 1.6) < 1e-10);
  assert.ok(Math.abs(winter.comparison.proposal.totalPersonHours - 1.44) < 1e-10);
  assert.ok(summer.comparison.proposal.totalPersonHours < defaults.entries[0].comparison.proposal.totalPersonHours);
  assert.ok(winter.comparison.proposal.totalPersonHours > defaults.entries[1].comparison.proposal.totalPersonHours);
  assert.deepEqual(summer.treeTransmissions, { 'mature-tree': 0.1, 'added-tree': 0.3 });
  assert.deepEqual(winter.treeTransmissions, { 'mature-tree': 0.8, 'added-tree': 0.9 });
  for (const { comparison } of result.entries) {
    for (const plan of [comparison.baseline, comparison.proposal]) {
      assert.equal(plan.grid, null);
      assert.equal(plan.stepMinutes, 15);
      assert.equal(plan.cellSize, 0.5);
      assert.equal(plan.totalOccupiedPersonHours, 2);
    }
  }
});

test('missing, empty and partial overrides retain the original transmission for each date and tree', () => {
  const input = treeScene();
  const dates = ['2026-06-21', '2026-12-21'];
  const expected = { 'mature-tree': 0.2, 'added-tree': 0.4 };
  const defaultOptions = [
    {},
    { treeTransmissions: undefined },
    { treeTransmissions: {} },
    { treeTransmissions: { '2026-06-21': {} } },
    { treeTransmissions: { '2026-06-21': {}, '2026-12-21': {} } }
  ];

  for (const options of defaultOptions) {
    const result = compareDates(input, dates, options);
    for (const entry of result.entries) {
      assert.deepEqual(entry.treeTransmissions, expected);
      assert.deepEqual(entry.comparison, comparePlans({
        ...input,
        site: { ...input.site, date: entry.date }
      }, { stepMinutes: 30, cellSize: 2, grid: false }));
    }
  }

  const partial = compareDates(input, dates, {
    treeTransmissions: { '2026-06-21': { 'added-tree': 0.42 } }
  });
  const defaults = compareDates(input, dates);
  assert.deepEqual(partial.entries[0].treeTransmissions, { 'mature-tree': 0.2, 'added-tree': 0.42 });
  assert.deepEqual(partial.entries[0].comparison.baseline, defaults.entries[0].comparison.baseline);
  assert.ok(partial.entries[0].comparison.proposal.totalPersonHours > defaults.entries[0].comparison.proposal.totalPersonHours);
  assert.deepEqual(partial.entries[1], defaults.entries[1]);
});

test('zero and one transmission remain valid opaque and transparent endpoints', () => {
  const result = compareDates(treeScene(), ['2026-06-21', '2026-12-21'], {
    treeTransmissions: {
      '2026-06-21': { 'mature-tree': 0, 'added-tree': 0 },
      '2026-12-21': { 'mature-tree': 1, 'added-tree': 1 }
    }
  });

  for (const plan of [result.entries[0].comparison.baseline, result.entries[0].comparison.proposal]) {
    assert.equal(plan.totalPersonHours, 0);
  }
  for (const plan of [result.entries[1].comparison.baseline, result.entries[1].comparison.proposal]) {
    assert.equal(plan.totalPersonHours, plan.totalOccupiedPersonHours);
    assert.equal(plan.totalPersonHours, 2);
  }
});

test('pairs dates and tree IDs independently of object or map order, including prototype property names', () => {
  const input = treeScene();
  input.objects[1].id = '__proto__';
  input.objects[3].id = 'toString';
  const dates = ['2026-12-21', '2026-06-21'];
  const options = {
    treeTransmissions: {
      '2026-06-21': { toString: 0.5, ['__proto__']: 0.75 },
      '2026-12-21': { ['__proto__']: 0.25 }
    }
  };
  const result = compareDates(input, dates, options);
  const reordered = compareDates({ ...input, objects: [...input.objects].reverse() }, dates, options);
  const [winter, summer] = result.entries;

  assert.deepEqual(reordered, result);
  assert.deepEqual(result.entries.map(({ date }) => date), dates);
  assert.deepEqual(winter.treeTransmissions, { ['__proto__']: 0.25, toString: 0.4 });
  assert.deepEqual(summer.treeTransmissions, { ['__proto__']: 0.75, toString: 0.5 });
  assert.equal(Object.hasOwn(winter.treeTransmissions, '__proto__'), true);
  assert.ok(Math.abs(winter.comparison.baseline.totalPersonHours - 0.5) < 1e-10);
  assert.ok(Math.abs(winter.comparison.proposal.totalPersonHours - 0.2) < 1e-10);
  assert.ok(Math.abs(summer.comparison.baseline.totalPersonHours - 1.5) < 1e-10);
  assert.ok(Math.abs(summer.comparison.proposal.totalPersonHours - 0.75) < 1e-10);

  const duplicateIds = treeScene();
  duplicateIds.objects[3].id = 'mature-tree';
  assert.throws(() => compareDates(duplicateIds, dates, {
    treeTransmissions: { '2026-06-21': { 'mature-tree': 0.3 } }
  }), /scene\.objects\[3\]\.id.*全局唯一/);
});

test('leaves frozen scene, dates and overrides unchanged on success and failed preflight', () => {
  const input = treeScene();
  const dates = ['2026-06-21', '2026-12-21'];
  const options = { treeTransmissions: { '2026-06-21': { 'mature-tree': 0.42 } } };
  const original = structuredClone({ input, dates, options });
  freezeInput(input);
  freezeInput(dates);
  freezeInput(options);
  const result = compareDates(input, dates, options);

  assert.deepEqual({ input, dates, options }, original);
  assert.notStrictEqual(result.entries[0].treeTransmissions, options.treeTransmissions['2026-06-21']);
  result.entries[0].treeTransmissions['mature-tree'] = 0.99;
  assert.deepEqual({ input, dates, options }, original);
  assert.equal(result.entries[1].treeTransmissions['mature-tree'], 0.2);

  const invalid = freezeInput({
    treeTransmissions: {
      '2026-06-21': { 'mature-tree': 0.42 },
      '2026-12-21': { 'added-tree': Infinity }
    }
  });
  const invalidOriginal = structuredClone(invalid);
  assert.throws(() => compareDates(input, dates, invalid), /options\.treeTransmissions/);
  assert.deepEqual(invalid, invalidOriginal);
  assert.deepEqual({ input, dates, options }, original);
});

test('rejects malformed map records at both nesting levels and accepts records without a prototype', () => {
  const input = treeScene();
  const date = '2026-06-21';
  const malformed = [null, [], 0, false, '0.5', new Date('2026-06-21'), new Map(), new Set()];

  for (const value of malformed) {
    assert.throws(() => compareDates(input, [date], { treeTransmissions: value }), (error) => {
      assert.equal(error.issues[0].path, 'options.treeTransmissions');
      assert.match(error.issues[0].message, /清单必须是对象/);
      assert.ok(error.issues[0].raw);
      return true;
    });
  }
  for (const value of [...malformed, undefined]) {
    assert.throws(() => compareDates(input, [date], {
      treeTransmissions: { [date]: value }
    }), (error) => {
      assert.equal(error.issues[0].path, 'options.treeTransmissions["2026-06-21"]');
      assert.match(error.issues[0].message, /清单必须是对象/);
      return true;
    });
  }

  const treeTransmissions = Object.create(null);
  treeTransmissions[date] = Object.create(null);
  treeTransmissions[date]['mature-tree'] = 0.42;
  const entry = compareDates(input, [date], { treeTransmissions }).entries[0];
  assert.deepEqual(entry.treeTransmissions, { 'mature-tree': 0.42, 'added-tree': 0.4 });
});

test('rejects out-of-range, nonfinite and nonnumeric transmissions with visible raw values', () => {
  const invalid = [
    [-0.01, '-0.01'],
    [1.01, '1.01'],
    [NaN, '"NaN"'],
    [Infinity, '"Infinity"'],
    [-Infinity, '"-Infinity"'],
    [null, 'null'],
    [undefined, '"undefined"'],
    ['0.5', '"0.5"'],
    [true, 'true'],
    [[], '[]'],
    [{}, '{}'],
    ['\u200b0.5\u00a0\n', '"\\u200b0.5\\u00a0\\n"']
  ];

  for (const [value, raw] of invalid) {
    assert.throws(() => compareDates(treeScene(), ['2026-06-21'], {
      treeTransmissions: { '2026-06-21': { 'mature-tree': value } }
    }), (error) => {
      assert.equal(error.issues.length, 1);
      assert.equal(error.issues[0].path, 'options.treeTransmissions["2026-06-21"]["mature-tree"]');
      assert.equal(error.issues[0].raw, raw);
      assert.ok(error.message.includes(`原值 ${raw}`));
      assert.match(error.message, /0 到 1/);
      return true;
    });
  }
});

test('preflights all date and ID keys and their nested values before calculation', () => {
  const input = treeScene();
  const treeTransmissions = {
    '2026-06-21': { 'fixed-building': 0.2, 'added-sail': 0.3, rest: 0.4, 'unknown\u200b': Infinity },
    '2026-12-21': { 'mature-tree': -1 },
    '2026-02-30': { 'added-tree': '0.5' },
    '2026-6-21': {},
    '2026-06-2\u200b1': null
  };

  assert.throws(() => compareDates(input, ['2026-06-21', '2026-02-30'], {
    stepMinutes: 0,
    treeTransmissions
  }), (error) => {
    const paths = error.issues.map(({ path }) => path);
    for (const path of [
      'dates[1]',
      'options.stepMinutes',
      'options.treeTransmissions["2026-06-21"]["fixed-building"]',
      'options.treeTransmissions["2026-06-21"]["added-sail"]',
      'options.treeTransmissions["2026-06-21"]["rest"]',
      'options.treeTransmissions["2026-06-21"]["unknown\\u200b"]',
      'options.treeTransmissions["2026-12-21"]',
      'options.treeTransmissions["2026-12-21"]["mature-tree"]',
      'options.treeTransmissions["2026-02-30"]',
      'options.treeTransmissions["2026-02-30"]["added-tree"]',
      'options.treeTransmissions["2026-6-21"]',
      'options.treeTransmissions["2026-06-2\\u200b1"]'
    ]) {
      assert.ok(paths.includes(path), `missing issue at ${path}`);
    }
    assert.ok(error.issues.some(({ raw }) => raw === '"unknown\\u200b"'));
    assert.ok(error.issues.some(({ raw }) => raw === '"2026-06-2\\u200b1"'));
    assert.ok(error.issues.some(({ raw }) => raw === '"Infinity"'));
    assert.ok(!error.message.includes('\u200b'));
    return true;
  });

  assert.throws(() => compareDates(null, null, {
    treeTransmissions: { '2026-06-21': { 'mature-tree': -1 } }
  }), (error) => {
    assert.ok(error.issues.some(({ path }) => path === 'dates'));
    assert.ok(error.issues.some(({ path }) => path === 'scene'));
    assert.ok(error.issues.some(({ path }) => path === 'options.treeTransmissions["2026-06-21"]["mature-tree"]'));
    return true;
  });
});

test('same arrangement changes exposure as solar altitude changes by date', () => {
  const input = scene({
    objects: [
      { id: 'fixed-building', kind: 'building', x: 10, z: 10, width: 2, depth: 2, height: 3, transmission: 0, added: false },
      { id: 'added-sail', kind: 'sail', x: 18, z: 18, width: 2, depth: 2, height: 3, transmission: 0, added: true }
    ]
  });
  const result = compareDates(input, ['2026-06-21', '2026-12-21'], { stepMinutes: 30, cellSize: 0.5 });
  const summer = result.entries[0].comparison.baseline.zones[0].exposureHours;
  const winter = result.entries[1].comparison.baseline.zones[0].exposureHours;

  assert.ok(summer > winter + 0.4, `expected summer exposure (${summer}) to exceed winter (${winter})`);
  assert.notEqual(result.entries[0].comparison.baseline.totalPersonHours,
    result.entries[1].comparison.baseline.totalPersonHours);
});

test('preflights every date, the complete scene, and every option', () => {
  const input = scene({
    site: { latitude: 40, longitude: 0, utcOffset: 100, date: '2026-03-20' },
    zones: [{
      id: 'rest',
      label: '\u200b',
      color: '#6688aa',
      x: 10,
      z: 5,
      width: 2,
      depth: 2,
      people: 4,
      start: 12,
      end: 12.5
    }]
  });
  const dates = ['2026-06-21', '2026-02-30', '2026-06-21', '2026-02-\u200b30'];
  let failure;

  try {
    compareDates(input, dates, { stepMinutes: Infinity, cellSize: 0 });
  } catch (error) {
    failure = error;
  }

  assert.ok(failure);
  assert.match(failure.message, /dates\[1\]/);
  assert.match(failure.message, /dates\[2\]/);
  assert.match(failure.message, /dates\[3\]/);
  assert.match(failure.message, /scene\.site\.utcOffset/);
  assert.match(failure.message, /scene\.zones\[0\]\.label/);
  assert.match(failure.message, /options\.stepMinutes/);
  assert.match(failure.message, /options\.cellSize/);
  assert.equal(failure.issues.find(({ path }) => path === 'dates[1]').raw, '"2026-02-30"');
  assert.match(failure.issues.find(({ path }) => path === 'dates[3]').raw, /\\u200b/);
  assert.match(failure.issues.find(({ path }) => path === 'scene.zones[0].label').raw, /\\u200b/);
  assert.deepEqual(input.site.date, '2026-03-20');
});

test('rejects empty, oversized, malformed, and non-object inputs', () => {
  const input = scene();
  const validDate = '2026-06-21';

  assert.throws(() => compareDates(input, []), /dates: 日期数量/);
  assert.throws(() => compareDates(input, Array(13).fill(validDate)), /dates: 日期数量/);
  assert.throws(() => compareDates(input, [validDate, validDate]), /dates\[1\].*不能重复/);
  assert.throws(() => compareDates(input, ['2026-2-01']), /dates\[0\].*有效的 YYYY-MM-DD/);
  assert.throws(() => compareDates(input, ['2026-02-29']), /dates\[0\].*有效的 YYYY-MM-DD/);
  assert.throws(() => compareDates(input, validDate), /dates: 日期清单/);
  assert.throws(() => compareDates(input, [validDate], null), /options: 采样选项/);
  assert.throws(() => compareDates(input, [validDate], { grid: true }), /options\.grid/);
});

test('polar night has no occupied direct-sun exposure', () => {
  const input = scene({
    site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' },
    objects: [{ id: 'added-sail', kind: 'sail', x: 10, z: 5, width: 2, depth: 2, height: 3, transmission: 0, added: true }],
    zones: [{
      id: 'winter-rest',
      label: '冬季休憩区',
      color: '#6688aa',
      x: 10,
      z: 5,
      width: 2,
      depth: 2,
      people: 6,
      start: 6,
      end: 20
    }]
  });
  const comparison = compareDates(input, ['2026-12-21']).entries[0].comparison;

  assert.equal(comparison.baseline.zones[0].exposureHours, 0);
  assert.equal(comparison.proposal.zones[0].exposureHours, 0);
  assert.equal(comparison.baseline.zones[0].scheduledHours, 0);
  assert.equal(comparison.proposal.zones[0].personHours, 0);
  assert.equal(comparison.baseline.totalPersonHours, 0);
  assert.equal(comparison.proposal.totalPersonHours, 0);
  assert.equal(comparison.avoidedPersonHours, 0);
});
