import assert from 'node:assert/strict';
import test from 'node:test';
import { captureLayout, checkLayoutCompatibility, compareLayouts } from '../public/layouts.mjs';
import { comparePlans, optimizePlan } from '../public/engine/analysis.mjs';
import { cloneScene } from '../public/presets.mjs';

const analysisOptions = { stepMinutes: 30, cellSize: 2, grid: false };

function scene() {
  return {
    schemaVersion: 1,
    id: 'manual-layout-test',
    title: '手动布局对照',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 30, depth: 20 },
    objects: [
      { id: 'fixed-tree', kind: 'tree', x: 16, z: 13, width: 4, depth: 4, height: 5, transmission: 0.2, added: false },
      { id: 'fixed-building', kind: 'building', x: 2, z: 18, width: 2, depth: 2, height: 4, transmission: 0, added: false },
      { id: 'sail-a', kind: 'sail', x: 8, z: 8, width: 6, depth: 4, height: 3.5, transmission: 0, added: true },
      { id: 'sail-b', kind: 'sail', x: 22, z: 8, width: 6, depth: 4, height: 3.5, transmission: 0, added: true },
      { id: 'tree-a', kind: 'tree', x: 16, z: 4, width: 4, depth: 4, height: 5, transmission: 0.15, added: true }
    ],
    zones: [
      { id: 'rest', label: '休憩区', color: '#6688aa', x: 8, z: 8, width: 4, depth: 4, people: 2, start: 10, end: 14 },
      { id: 'queue', label: '候车区', color: '#dd8352', x: 22, z: 8, width: 4, depth: 4, people: 10, start: 12, end: 15 }
    ]
  };
}

function freezeInput(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeInput);
    Object.freeze(value);
  }
  return value;
}

function reverseKeys(value) {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).reverse()
      .map(([key, entry]) => [key, reverseKeys(entry)]));
  }
  return value;
}

function setField(value, path, replacement) {
  let parent = value;
  for (const key of path.slice(0, -1)) parent = parent[key];
  parent[path.at(-1)] = replacement;
}

function indexZones(analysis) {
  return new Map(analysis.zones.map((zone) => [zone.id, zone]));
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should equal ${expected}`);
}

function assertComparison(result, first, second) {
  assert.equal(result.stepMinutes, 30);
  assert.equal(result.cellSize, 2);
  assert.deepEqual(result.a.scene, first);
  assert.deepEqual(result.b.scene, second);
  assert.deepEqual(result.a.comparison, comparePlans(first, analysisOptions));
  assert.deepEqual(result.b.comparison, comparePlans(second, analysisOptions));
  for (const entry of [result.a, result.b]) {
    for (const analysis of [entry.comparison.baseline, entry.comparison.proposal]) {
      assert.equal(analysis.grid, null);
      assert.equal(analysis.stepMinutes, 30);
      assert.equal(analysis.cellSize, 2);
      close(analysis.totalPersonHours, analysis.zones.reduce((sum, zone) => sum + zone.personHours, 0));
    }
  }
  const baseline = indexZones(result.a.comparison.baseline);
  const secondBaseline = indexZones(result.b.comparison.baseline);
  const proposalA = indexZones(result.a.comparison.proposal);
  const proposalB = indexZones(result.b.comparison.proposal);
  assert.deepEqual(result.zones.map(({ id }) => id), first.zones.map(({ id }) => id));
  for (const [index, zone] of first.zones.entries()) {
    const before = baseline.get(zone.id);
    const afterA = proposalA.get(zone.id);
    const afterB = proposalB.get(zone.id);
    assert.deepEqual(before, secondBaseline.get(zone.id));
    assert.deepEqual(result.zones[index], {
      id: zone.id,
      active: zone.people > 0 && before.scheduledHours > 0,
      baselineShadeFraction: before.shadeFraction,
      baselinePersonHours: before.personHours,
      aShadeFraction: afterA.shadeFraction,
      bShadeFraction: afterB.shadeFraction,
      aPersonHours: afterA.personHours,
      bPersonHours: afterB.personHours,
      shadeFractionChange: afterB.shadeFraction - afterA.shadeFraction,
      personHoursChange: afterB.personHours - afterA.personHours
    });
  }
  assert.equal(result.totalPersonHoursChange,
    result.b.comparison.proposal.totalPersonHours - result.a.comparison.proposal.totalPersonHours);
  close(result.totalPersonHoursChange, result.zones.reduce((sum, zone) => sum + zone.personHoursChange, 0));
}

test('canonical inputs accept object keys and scene arrays in different orders', () => {
  const first = freezeInput(scene());
  const second = reverseKeys(first);
  second.objects.reverse();
  second.zones.reverse();
  const original = structuredClone(second);
  const result = checkLayoutCompatibility(first, second);

  assert.equal(result.compatible, true);
  assert.match(result.reason, /[\u4e00-\u9fff]/u);
  assert.deepEqual(second, original);
  assert.equal(checkLayoutCompatibility(second, first).compatible, true);
});

test('added facility IDs and positions can change with the same configuration multiset', () => {
  const first = scene();
  const second = scene();
  second.objects.forEach((object, index) => {
    if (!object.added) return;
    object.id = `moved-${index}`;
    object.x = second.bounds.width - object.x;
    object.z = second.bounds.depth - object.z;
  });
  second.objects.reverse();

  assert.equal(checkLayoutCompatibility(first, second).compatible, true);
  assert.equal(checkLayoutCompatibility(second, first).compatible, true);
});

test('each defined common-assumption field is compared without trimming or case normalization', () => {
  const changes = [
    [['id'], 'manual-layout-test '],
    [['title'], '手动布局对照 '],
    [['site', 'latitude'], 1],
    [['site', 'longitude'], 1],
    [['site', 'utcOffset'], 1],
    [['site', 'date'], '2026-03-21'],
    [['bounds', 'width'], 32],
    [['bounds', 'depth'], 22],
    [['zones', 0, 'id'], 'rest '],
    [['zones', 0, 'label'], '休憩区 '],
    [['zones', 0, 'color'], '#6688AA'],
    [['zones', 0, 'x'], 9],
    [['zones', 0, 'z'], 9],
    [['zones', 0, 'width'], 5],
    [['zones', 0, 'depth'], 5],
    [['zones', 0, 'people'], 3],
    [['zones', 0, 'start'], 10.25],
    [['zones', 0, 'end'], 14.25],
    [['objects', 0, 'id'], 'fixed-tree '],
    [['objects', 0, 'kind'], 'sail'],
    [['objects', 0, 'x'], 17],
    [['objects', 0, 'z'], 14],
    [['objects', 0, 'width'], 5],
    [['objects', 0, 'depth'], 5],
    [['objects', 0, 'height'], 6],
    [['objects', 0, 'transmission'], 0.25],
    [['objects', 0, 'added'], true]
  ];
  const first = freezeInput(scene());

  for (const [path, value] of changes) {
    const second = scene();
    setField(second, path, value);
    for (const pair of [[first, second], [second, first]]) {
      const result = checkLayoutCompatibility(...pair);
      assert.equal(result.compatible, false, path.join('.'));
      assert.match(result.reason, /[\u4e00-\u9fff]/u);
    }
  }
});

test('adding or removing a fixed object or activity changes the common assumptions', () => {
  const first = scene();
  for (const collection of ['objects', 'zones']) {
    const removed = scene();
    removed[collection].shift();
    assert.equal(checkLayoutCompatibility(first, removed).compatible, false);
    const extended = scene();
    extended[collection].push({ ...extended[collection][0], id: `extra-${collection}` });
    assert.equal(checkLayoutCompatibility(first, extended).compatible, false);
  }
});

test('added kind, dimensions, height, transmission, count and multiplicities must match', () => {
  const first = scene();
  const changes = [
    ['kind', 'tree'], ['width', 7], ['depth', 5], ['height', 4], ['transmission', 0.1]
  ];
  for (const [field, value] of changes) {
    const second = scene();
    second.objects[2][field] = value;
    const result = checkLayoutCompatibility(first, second);
    assert.equal(result.compatible, false, field);
    assert.match(result.reason, /[\u4e00-\u9fff]/u);
  }
  const removed = scene();
  removed.objects.splice(2, 1);
  assert.equal(checkLayoutCompatibility(first, removed).compatible, false);
  const changedMultiplicity = scene();
  changedMultiplicity.objects[3] = { ...changedMultiplicity.objects[4], id: 'another-tree' };
  assert.equal(checkLayoutCompatibility(first, changedMultiplicity).compatible, false);
});

test('captureLayout returns a full copy detached from the original and other captures', () => {
  const input = scene();
  const original = structuredClone(input);
  const first = captureLayout(input);
  const second = captureLayout(freezeInput(structuredClone(input)));
  assert.deepEqual(first, original);
  assert.deepEqual(second, original);

  first.site.date = '2026-03-21';
  first.bounds.width = 32;
  first.objects[0].height = 6;
  first.zones[0].people = 5;
  first.objects.pop();
  first.zones.reverse();
  assert.deepEqual(input, original);
  assert.deepEqual(second, original);

  input.objects[0].transmission = 0.5;
  input.zones[0].label = '已更名';
  input.site.latitude = 20;
  input.objects.reverse();
  assert.deepEqual(second, original);
});

test('both full scenes are validated before returning an incompatibility', () => {
  const first = scene();
  const second = scene();
  first.title = '不同项目';
  first.site.date = '2026-02-30';
  second.objects.at(-1).transmission = Infinity;
  second.zones.at(-1).label = '\u200b';

  for (const operation of [checkLayoutCompatibility, compareLayouts]) {
    assert.throws(() => operation(first, second), (error) => {
      assert.ok(error.issues.some(({ path }) => path === 'first.site.date'));
      assert.ok(error.issues.some(({ path }) => path === 'second.objects[4].transmission'));
      assert.ok(error.issues.some(({ path }) => path === 'second.zones[1].label'));
      assert.match(error.message, /\\u200b/);
      return true;
    });
  }
});

test('invalid complete scenes, including sparse arrays, are rejected at every entry point', () => {
  const invalidScenes = [null, [], {}, ...[
    (value) => { value.schemaVersion = 2; },
    (value) => { value.site.utcOffset = '0'; },
    (value) => { value.bounds.width = NaN; },
    (value) => { value.objects.at(-1).id = value.zones[0].id; },
    (value) => { value.objects[1].transmission = 0.1; },
    (value) => { value.objects[2].x = -1; },
    (value) => { value.zones[0].people = 0.5; },
    (value) => { value.zones[0].end = value.zones[0].start; },
    (value) => { value.zones[0].x = 2; value.zones[0].z = 18; },
    (value) => { value.objects[0] = undefined; },
    (value) => { value.zones[0] = null; },
    (value) => { delete value.objects[0]; },
    (value) => { delete value.zones[0]; },
    (value) => { value.objects = new Array(2); },
    (value) => { value.zones = new Array(2); }
  ].map((invalidate) => {
    const value = scene();
    invalidate(value);
    return value;
  })];

  for (const [index, invalid] of invalidScenes.entries()) {
    const rejectsValidation = (error) => Array.isArray(error.issues) && error.issues.length > 0;
    assert.throws(() => captureLayout(invalid), rejectsValidation, `capture ${index}`);
    for (const operation of [checkLayoutCompatibility, compareLayouts]) {
      assert.throws(() => operation(invalid, scene()), rejectsValidation, `first ${index}`);
      assert.throws(() => operation(scene(), invalid), rejectsValidation, `second ${index}`);
    }
  }
});

test('compareLayouts rejects valid but incompatible assumptions and facility configurations', () => {
  const first = freezeInput(scene());
  for (const path of [['zones', 0, 'people'], ['objects', 2, 'height']]) {
    const second = scene();
    setField(second, path, 7);
    const original = structuredClone(second);
    const { reason } = checkLayoutCompatibility(first, second);
    assert.throws(() => compareLayouts(first, second), { message: reason });
    assert.deepEqual(second, original);
  }
});

test('comparison joins reordered zones by ID and recomputes both plans without grids', () => {
  const first = freezeInput(scene());
  const second = scene();
  second.objects[2].x = 13;
  second.objects[3].x = 17;
  second.objects.reverse();
  second.zones.reverse();
  freezeInput(second);
  const result = compareLayouts(first, second);
  assertComparison(result, first, second);
  assert.ok(result.totalPersonHoursChange > 0);

  const reversed = compareLayouts(second, first);
  const reversedZones = new Map(reversed.zones.map((zone) => [zone.id, zone]));
  close(reversed.totalPersonHoursChange, -result.totalPersonHoursChange);
  for (const zone of result.zones) {
    close(reversedZones.get(zone.id).personHoursChange, -zone.personHoursChange);
    close(reversedZones.get(zone.id).shadeFractionChange, -zone.shadeFractionChange);
  }
});

test('comparison scenes are detached even when both arguments are the same scene', () => {
  const input = scene();
  const original = structuredClone(input);
  const result = compareLayouts(input, input);
  assert.equal(result.totalPersonHoursChange, 0);
  assert.ok(result.zones.every((zone) => zone.personHoursChange === 0 && zone.shadeFractionChange === 0));
  assert.notStrictEqual(result.a.scene, result.b.scene);
  result.a.scene.site.date = '2026-03-21';
  result.a.scene.bounds.width = 32;
  result.a.scene.objects[0].height = 7;
  result.a.scene.zones[0].people = 5;
  assert.deepEqual(input, original);
  assert.deepEqual(result.b.scene, original);
  input.objects[0].height = 10;
  input.zones[0].people = 10;
  assert.equal(result.a.scene.objects[0].height, 7);
  assert.deepEqual(result.b.scene, original);
});

test('real one-sail fair and total layouts share a baseline and retain signed, reproducible tradeoffs', (context) => {
  const input = freezeInput(cloneScene());
  const fair = optimizePlan(input, { count: 1, kind: 'sail', objective: 'fair' });
  const total = optimizePlan(input, { count: 1, kind: 'sail', objective: 'total' });
  const first = { ...input, objects: fair.objects };
  const second = { ...input, objects: [...total.objects].reverse(), zones: [...input.zones].reverse() };
  assert.equal(first.objects.filter((object) => object.added).length, 1);
  assert.equal(second.objects.filter((object) => object.added).length, 1);
  assert.equal(checkLayoutCompatibility(first, second).compatible, true);

  const result = compareLayouts(first, second);
  assertComparison(result, first, second);
  assert.equal(result.a.comparison.proposal.totalPersonHours, fair.comparison.proposal.totalPersonHours);
  close(result.b.comparison.proposal.totalPersonHours, total.comparison.proposal.totalPersonHours);
  assert.ok(result.totalPersonHoursChange < 0);
  const zones = new Map(result.zones.map((zone) => [zone.id, zone]));
  assert.ok(zones.get('older-rest').shadeFractionChange < 0);
  assert.ok(zones.get('older-rest').personHoursChange > 0);
  assert.ok(zones.get('child-play').shadeFractionChange > 0);
  assert.ok(zones.get('child-play').personHoursChange < 0);
  assert.deepEqual(input, cloneScene());
  context.diagnostic(JSON.stringify({
    baselinePersonHours: result.a.comparison.baseline.totalPersonHours,
    fairPersonHours: result.a.comparison.proposal.totalPersonHours,
    totalPersonHours: result.b.comparison.proposal.totalPersonHours,
    changeBMinusA: result.totalPersonHoursChange
  }));
});

test('zero-person daylight groups and positive-person night groups remain inactive', () => {
  const first = scene();
  first.zones[0].people = 0;
  first.zones[1].start = 19;
  first.zones[1].end = 20;
  const second = structuredClone(first);
  second.objects[2].x = 13;
  const result = compareLayouts(first, second);

  assertComparison(result, first, second);
  assert.ok(result.a.comparison.proposal.zones[0].scheduledHours > 0);
  assert.equal(result.a.comparison.proposal.zones[1].scheduledHours, 0);
  assert.ok(result.zones.every((zone) => !zone.active));
  assert.ok(result.zones.every((zone) => zone.baselinePersonHours === 0
    && zone.aPersonHours === 0 && zone.bPersonHours === 0 && zone.personHoursChange === 0));
  assert.equal(result.totalPersonHoursChange, 0);
});

test('empty valid scenes and scenes without additions compare without inventing a difference', () => {
  for (const input of [cloneScene(), { ...scene(), objects: [], zones: [] }]) {
    const second = structuredClone(input);
    second.objects.reverse();
    second.zones.reverse();
    assert.equal(checkLayoutCompatibility(input, second).compatible, true);
    const result = compareLayouts(input, second);
    assertComparison(result, input, second);
    close(result.totalPersonHoursChange, 0);
    assert.ok(result.zones.every((zone) => zone.personHoursChange === 0 && zone.shadeFractionChange === 0));
  }
});
