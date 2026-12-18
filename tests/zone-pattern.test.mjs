import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePlan, comparePlans } from '../public/engine/analysis.mjs';
import { compareZonePattern } from '../public/engine/zone-pattern.mjs';
import { validateProject } from '../public/project.mjs';

function scene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'zone-pattern-test',
    title: '区域内部日照测试',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 20, depth: 20 },
    objects: [
      { id: 'fixed-tree', kind: 'tree', x: 10, z: 10, width: 4, depth: 4, height: 1, transmission: 0.25, added: false },
      { id: 'added-sail', kind: 'sail', x: 11, z: 10, width: 2, depth: 4, height: 1, transmission: 0.4, added: true }
    ],
    zones: [{
      id: 'rest', label: '休憩区', color: '#6688aa', x: 10, z: 10,
      width: 5, depth: 3, people: 4, start: 11.1, end: 12.9
    }],
    ...overrides
  };
}

function closeTo(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
}

function freezeInput(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeInput);
    Object.freeze(value);
  }
  return value;
}

function throwsIssue(callback, code, path, raw) {
  assert.throws(callback, (error) => {
    assert.equal(error.code, code);
    const found = error.issues.find((item) => item.path === path);
    assert.ok(found, `missing ${path} in ${error.message}`);
    assert.equal(typeof found.raw, 'string');
    assert.ok(error.message.includes(path));
    assert.ok(error.message.includes(found.raw));
    if (raw !== undefined) assert.equal(found.raw, raw);
    return true;
  });
}

function guardAnalysis(input) {
  const site = input.site;
  let reads = 0;
  Object.defineProperty(input, 'site', {
    get() {
      reads += 1;
      if (reads > 1) throw new Error('analysis started before preflight rejection');
      return site;
    }
  });
  return () => reads;
}

test('ordinary analysis retains its shape and values, and details reuse each transmission evaluation', () => {
  const input = scene();
  assert.deepEqual(analyzePlan(input, { grid: false }), {
    grid: null,
    zones: [{
      id: 'rest', exposureHours: 0.4880000000000002, shadeHours: 1.3120000000000005,
      shadeFraction: 0.7288888888888889, personHours: 1.9520000000000008,
      scheduledHours: 1.8000000000000007
    }],
    totalPersonHours: 1.9520000000000008,
    totalOccupiedPersonHours: 7.200000000000003,
    protection: 0.7288888888888889,
    daylightHours: 12,
    stepMinutes: 30,
    cellSize: 2
  });
  const comparison = comparePlans(input, { grid: false });
  assert.equal(comparison.baseline.zones[0].exposureHours, 0.6800000000000003);
  assert.equal(comparison.avoidedPersonHours, 0.7680000000000002);

  input.zones.push({ ...input.zones[0], id: 'other', x: 5, width: 2 });
  let heightReads = 0;
  Object.defineProperty(input.objects[0], 'height', {
    get() {
      heightReads += 1;
      return 1;
    }
  });
  for (const includeAdded of [false, true]) {
    heightReads = 0;
    const ordinary = analyzePlan(input, { includeAdded });
    const ordinaryReads = heightReads;
    heightReads = 0;
    const { zoneSpatial, ...aggregate } = analyzePlan(input, { includeAdded, zoneDetailId: 'rest' });
    assert.deepEqual(aggregate, ordinary);
    assert.equal(heightReads, ordinaryReads);
    assert.ok(ordinaryReads > 0);
    assert.equal(Object.hasOwn(ordinary, 'zoneSpatial'), false);
    assert.equal(zoneSpatial.zoneId, 'rest');
    assert.equal(zoneSpatial.cells.length, 6);
    assert.ok(aggregate.zones.every((zone) => !Object.hasOwn(zone, 'cells')));
  }
});

test('clipped cells reproduce area-weighted exposure and distinguish layouts with equal zone means', () => {
  for (const [width, depth] of [[4, 4], [5, 3], [4.7, 3.2], [1.5, 0.75]]) {
    const input = scene();
    Object.assign(input.zones[0], { width, depth });
    const result = compareZonePattern(input, 'rest');
    const comparison = comparePlans(input, { grid: false });
    assert.equal(result.status, 'ready');
    assert.equal(result.zoneId, 'rest');
    assert.deepEqual(result.sampling, { stepMinutes: 30, cellSize: 2 });
    assert.deepEqual(Object.keys(result), [
      'status', 'zoneId', 'sampling', 'scheduledHours', 'cells', 'baseline', 'proposal'
    ]);
    assert.equal(result.cells.length, Math.ceil(width / 2) * Math.ceil(depth / 2));
    const left = input.zones[0].x - width / 2;
    const top = input.zones[0].z - depth / 2;
    const cols = Math.ceil(width / 2);
    for (const [index, cell] of result.cells.entries()) {
      const col = index % cols;
      const row = Math.floor(index / cols);
      closeTo(cell.width, Math.min(2, width - col * 2));
      closeTo(cell.depth, Math.min(2, depth - row * 2));
      closeTo(cell.x, left + col * 2 + cell.width / 2);
      closeTo(cell.z, top + row * 2 + cell.depth / 2);
      closeTo(cell.area, cell.width * cell.depth);
      assert.ok(cell.proposalExposureHours >= 0);
      assert.ok(cell.proposalExposureHours <= cell.baselineExposureHours + 1e-12);
      assert.ok(cell.baselineExposureHours <= result.scheduledHours);
    }
    const area = result.cells.reduce((sum, cell) => sum + cell.area, 0);
    closeTo(area, width * depth);
    for (const layout of ['baseline', 'proposal']) {
      const mean = result.cells.reduce((sum, cell) => sum + cell.area * cell[`${layout}ExposureHours`], 0) / area;
      closeTo(mean, comparison[layout].zones[0].exposureHours);
      assert.deepEqual(result[layout], { exposureHours: comparison[layout].zones[0].exposureHours });
      assert.equal(result.scheduledHours, comparison[layout].zones[0].scheduledHours);
    }
  }

  const leftLayout = scene({
    objects: [{
      id: 'movable-sail', kind: 'sail', x: 7, z: 10, width: 2, depth: 6,
      height: 1, transmission: 0.25, added: true
    }],
    zones: [{ ...scene().zones[0], width: 8, depth: 2, start: 12, end: 12.5 }]
  });
  const rightLayout = structuredClone(leftLayout);
  rightLayout.objects[0].x = 13;
  const leftPattern = compareZonePattern(leftLayout, 'rest');
  const rightPattern = compareZonePattern(rightLayout, 'rest');
  closeTo(leftPattern.proposal.exposureHours, 0.40625, 1e-12);
  closeTo(leftPattern.proposal.exposureHours, rightPattern.proposal.exposureHours, 1e-12);
  assert.deepEqual(leftPattern.cells.map(({ x, z }) => ({ x, z })), [
    { x: 7, z: 10 }, { x: 9, z: 10 }, { x: 11, z: 10 }, { x: 13, z: 10 }
  ]);
  assert.deepEqual(rightPattern.cells.map(({ x, z }) => ({ x, z })),
    leftPattern.cells.map(({ x, z }) => ({ x, z })));
  const leftExpected = [0.125, 0.5, 0.5, 0.5];
  const rightExpected = [0.5, 0.5, 0.5, 0.125];
  for (let index = 0; index < leftExpected.length; index += 1) {
    closeTo(leftPattern.cells[index].proposalExposureHours, leftExpected[index], 1e-12);
    closeTo(rightPattern.cells[index].proposalExposureHours, rightExpected[index], 1e-12);
  }
});

test('zone details use partial occupancy endpoints rather than the full-day exposure grid', () => {
  const input = scene({ objects: [] });
  Object.assign(input.zones[0], { start: 11.8, end: 12.2 });
  const analysis = analyzePlan(input, { zoneDetailId: 'rest' });
  const pattern = compareZonePattern(input, 'rest');
  closeTo(pattern.scheduledHours, 0.4);
  for (const cell of analysis.zoneSpatial.cells) closeTo(cell.exposureHours, 0.4);
  for (const cell of pattern.cells) {
    closeTo(cell.baselineExposureHours, 0.4);
    closeTo(cell.proposalExposureHours, 0.4);
  }
  assert.ok(analysis.grid.values.every((value) => value > 10));
  assert.equal(analysis.zones[0].scheduledHours, pattern.scheduledHours);
});

test('frozen inputs stay unchanged, unselected zones are not sampled, and results are independent', () => {
  const input = scene({ bounds: { width: 200, depth: 200 } });
  input.zones.push({ ...input.zones[0], id: 'large-other', x: 100, z: 100, width: 200, depth: 200 });
  const original = structuredClone(input);
  freezeInput(input);
  const result = compareZonePattern(input, 'rest');
  const independent = compareZonePattern(input, 'rest');
  const expected = structuredClone(independent);
  assert.equal(result.status, 'ready');
  assert.equal(result.cells.length, 6);
  assert.notStrictEqual(result.baseline, result.proposal);
  assert.notStrictEqual(result.cells[0], result.cells[1]);
  result.baseline.exposureHours = 123;
  assert.equal(result.proposal.exposureHours, expected.proposal.exposureHours);
  result.proposal.exposureHours = 123;
  result.sampling.cellSize = 123;
  result.cells[0].x = 123;
  result.cells[0].baselineExposureHours = 123;
  result.cells.push({});
  assert.deepEqual(independent, expected);
  assert.deepEqual(input, original);
});

test('polar night and schedules outside the analysis window return empty cells and null summaries', () => {
  const polar = scene({ site: { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' } });
  Object.assign(polar.zones[0], { start: 6, end: 20 });
  const early = scene();
  Object.assign(early.zones[0], { start: 0, end: 1 });
  const late = scene();
  Object.assign(late.zones[0], { start: 20, end: 21 });
  for (const input of [polar, early, late]) {
    assert.deepEqual(compareZonePattern(input, 'rest'), {
      status: 'no-daylight', zoneId: 'rest', sampling: { stepMinutes: 30, cellSize: 2 },
      scheduledHours: 0, cells: [], baseline: null, proposal: null
    });
  }
});

test('zero people still produces a ready geometric comparison with multiplicative transmission', () => {
  const input = scene({
    objects: [
      { id: 'fixed', kind: 'sail', x: 10, z: 10, width: 18, depth: 18, height: 1, transmission: 0.5, added: false },
      { id: 'added', kind: 'sail', x: 10, z: 10, width: 18, depth: 18, height: 1, transmission: 0.25, added: true }
    ]
  });
  Object.assign(input.zones[0], { width: 2, depth: 2, people: 0, start: 12, end: 13 });
  const result = compareZonePattern(input, 'rest');
  assert.deepEqual(result, {
    status: 'ready', zoneId: 'rest', sampling: { stepMinutes: 30, cellSize: 2 }, scheduledHours: 1,
    cells: [{ x: 10, z: 10, width: 2, depth: 2, area: 4, baselineExposureHours: 0.5, proposalExposureHours: 0.125 }],
    baseline: { exposureHours: 0.5 }, proposal: { exposureHours: 0.125 }
  });
  assert.equal(comparePlans(input, { grid: false }).proposal.totalPersonHours, 0);
  input.zones[0].people = 7;
  assert.deepEqual(compareZonePattern(input, 'rest'), result);
});

test('full-scene and ID validation precede sampling and preserve structured paths and visible raw values', () => {
  for (const input of [undefined, null, []]) {
    throwsIssue(() => compareZonePattern(input, 'rest'), 'INVALID_SCENE', 'scene');
  }
  const invalid = scene();
  invalid.site.date += '\u00a0';
  invalid.zones.push({ ...invalid.zones[0], id: 'other', label: '\u200b' });
  const expectedIssues = validateProject(invalid);
  assert.throws(() => compareZonePattern(invalid, null), (error) => {
    assert.equal(error.code, 'INVALID_SCENE');
    assert.deepEqual(error.issues, expectedIssues);
    assert.deepEqual(error.issues.map(({ path, raw }) => ({ path, raw })), [
      { path: 'scene.site.date', raw: '"2026-03-20\\u00a0"' },
      { path: 'scene.zones[1].label', raw: '"\\u200b"' }
    ]);
    assert.doesNotMatch(error.message, /[\u00a0\u200b]/u);
    return true;
  });

  const analysisInput = scene();
  Object.defineProperty(analysisInput.objects[0], 'height', {
    get() { throw new Error('occlusion started before ID validation'); }
  });
  for (const zoneId of [undefined, null, 42, {}, [], true, 1n, Symbol('rest'), '', ' \t', '\u200b']) {
    const input = scene();
    const reads = guardAnalysis(input);
    throwsIssue(() => compareZonePattern(input, zoneId), 'INVALID_ARGUMENT', 'zoneId');
    assert.equal(reads(), 1);
    if (zoneId !== undefined) {
      assert.throws(() => analyzePlan(analysisInput, { zoneDetailId: zoneId }), { code: 'INVALID_ARGUMENT' });
    }
  }
  for (const zoneId of ['missing', 'fixed-tree', 'rest\u200b']) {
    const input = scene();
    const reads = guardAnalysis(input);
    throwsIssue(() => compareZonePattern(input, zoneId), 'ZONE_NOT_FOUND', 'zoneId');
    assert.equal(reads(), 1);
    assert.throws(() => analyzePlan(analysisInput, { zoneDetailId: zoneId }), { code: 'ZONE_NOT_FOUND' });
  }
  throwsIssue(() => compareZonePattern(scene(), 'rest\u200b'), 'ZONE_NOT_FOUND', 'zoneId', '"rest\\u200b"');
});

test('cell and work budgets accept their limits and reject excess before analysis, including partial endpoints', () => {
  function largeZone(width, depth) {
    const input = scene({ bounds: { width: Math.max(20, width), depth: Math.max(20, depth) }, objects: [] });
    Object.assign(input.zones[0], { x: width / 2, z: depth / 2, width, depth, start: 0, end: 1 });
    return input;
  }
  function facility(index, added = false) {
    return {
      id: `canopy-${index}`, kind: 'sail', x: 10, z: 10,
      width: 2, depth: 2, height: 1, transmission: 1, added
    };
  }
  function rejectsBeforeAnalysis(input) {
    const reads = guardAnalysis(input);
    throwsIssue(() => compareZonePattern(input, 'rest'), 'WORK_BUDGET_EXCEEDED', 'scene.zones[0]');
    assert.equal(reads(), 1);
  }

  assert.equal(compareZonePattern(largeZone(8192, 2), 'rest').status, 'no-daylight');
  rejectsBeforeAnalysis(largeZone(8192.000001, 2));
  rejectsBeforeAnalysis(largeZone(Number.MAX_VALUE, Number.MAX_VALUE));

  const atBudget = largeZone(160, 100);
  atBudget.objects = Array.from({ length: 625 }, (_unused, index) => facility(index, index >= 623));
  assert.equal(4000 * (623 + 625 + 2), 5_000_000);
  assert.equal(compareZonePattern(atBudget, 'rest').status, 'no-daylight');
  const moreFixed = structuredClone(atBudget);
  moreFixed.objects.at(-1).added = false;
  rejectsBeforeAnalysis(moreFixed);
  const moreAdded = structuredClone(atBudget);
  moreAdded.objects.push(facility(625, true));
  rejectsBeforeAnalysis(moreAdded);

  const partial = largeZone(160, 100);
  partial.site = { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' };
  Object.assign(partial.zones[0], { start: 11.8, end: 12.2 });
  partial.objects = Array.from({ length: 207 }, (_unused, index) => facility(index));
  assert.equal(compareZonePattern(partial, 'rest').status, 'no-daylight');
  partial.objects.push(facility(207, true));
  rejectsBeforeAnalysis(partial);
});
