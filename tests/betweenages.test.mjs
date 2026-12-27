import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeChronology } from '../public/betweenages/engine.mjs';

function syntheticModel(controlSpecs, eventDepths) {
  return {
    core: 'synthetic-core',
    controls: controlSpecs.map(([depth, lower, upper, reference], index) => ({
      id: `control-${index + 1}`, depth, lower, upper, reference, sourceRow: index + 10
    })),
    events: eventDepths.map((depth, index) => ({ id: `event-${index + 1}`, depth, sourceRow: index + 100 })),
    calibration: 'Synthetic ka BP constraints; no archival or calibrated observations.',
    notes: ['Entirely synthetic test fixture.']
  };
}

function uniqueDepths(model) {
  return [...new Set([...model.controls, ...model.events].map(row => row.depth))].sort((first, second) => first - second);
}

function memberKey(members) {
  return JSON.stringify([...members].sort());
}

function integerOracle(model, window) {
  const depths = uniqueDepths(model);
  const firstAge = Math.min(...model.controls.map(control => control.lower));
  const lastAge = Math.max(...model.controls.map(control => control.upper));
  assert.ok([firstAge, lastAge, window.start, window.end].every(Number.isInteger));
  const assigned = new Map();
  const members = new Set();
  const counts = new Set();
  const envelopes = new Map(depths.map(depth => [depth, { lower: Infinity, upper: -Infinity }]));
  const eventHits = new Map(model.events.map(event => [event.id, 0]));
  let worldCount = 0;
  function visit(depthIndex, previousAge) {
    if (depthIndex === depths.length) {
      const selected = model.events.filter(event => assigned.get(event.depth) >= window.start && assigned.get(event.depth) < window.end);
      members.add(memberKey(selected.map(event => event.id)));
      counts.add(selected.length);
      for (const event of selected) eventHits.set(event.id, eventHits.get(event.id) + 1);
      for (const depth of depths) {
        const envelope = envelopes.get(depth);
        envelope.lower = Math.min(envelope.lower, assigned.get(depth));
        envelope.upper = Math.max(envelope.upper, assigned.get(depth));
      }
      worldCount += 1;
      return;
    }
    const depth = depths[depthIndex];
    for (let age = previousAge; age <= lastAge; age += 1) {
      if (model.controls.some(control => control.depth === depth && (age < control.lower || age > control.upper))) continue;
      assigned.set(depth, age);
      visit(depthIndex + 1, age);
    }
    assigned.delete(depth);
  }
  visit(0, firstAge);
  assert.ok(worldCount > 0 && worldCount <= 10000, 'integer fixtures must have a small, nonempty exhaustive domain');
  return { depths, members, counts: [...counts].sort((first, second) => first - second), envelopes, eventHits, worldCount };
}

function assertWorld(world, model, window, label) {
  const depths = uniqueDepths(model);
  assert.deepEqual(world.knots.map(knot => knot.depth), depths, `${label}: one knot per distinct depth`);
  const ageByDepth = new Map();
  let previousAge = -Infinity;
  for (const knot of world.knots) {
    assert.ok(Number.isFinite(knot.age), `${label}: finite knot age`);
    assert.ok(knot.age >= previousAge, `${label}: nondecreasing common age curve`);
    assert.deepEqual([...knot.controlIds].sort(), model.controls.filter(control => control.depth === knot.depth).map(control => control.id).sort());
    assert.deepEqual([...knot.eventIds].sort(), model.events.filter(event => event.depth === knot.depth).map(event => event.id).sort());
    ageByDepth.set(knot.depth, knot.age);
    previousAge = knot.age;
  }
  for (const control of model.controls) {
    const age = ageByDepth.get(control.depth);
    assert.ok(age >= control.lower && age <= control.upper, `${label}: closed control bounds for ${control.id}`);
  }
  const members = model.events.filter(event => ageByDepth.get(event.depth) >= window.start && ageByDepth.get(event.depth) < window.end).map(event => event.id);
  assert.equal(world.count, members.length, `${label}: count must replay from its own knots`);
  assert.equal(memberKey(world.members), memberKey(members), `${label}: members must replay from the same world`);
  return ageByDepth;
}

function assertAnalysis(result, model, window, oracle) {
  assert.deepEqual(result.core, model.core);
  assert.deepEqual(result.window, window);
  assert.equal(result.controls.length, model.controls.length);
  for (const input of model.controls) {
    const returned = result.controls.find(control => control.id === input.id);
    assert.ok(returned);
    for (const [key, value] of Object.entries(input)) assert.deepEqual(returned[key], value);
  }
  const referenceAges = assertWorld(result.reference, model, window, 'reference');
  for (const control of model.controls) assert.equal(referenceAges.get(control.depth), control.reference);
  assertWorld(result.minimum, model, window, 'minimum');
  assertWorld(result.maximum, model, window, 'maximum');
  const blockMembers = new Set();
  for (const [index, block] of result.blocks.entries()) {
    assertWorld(block, model, window, `block ${index}`);
    blockMembers.add(memberKey(block.members));
  }
  assert.equal(result.events.length, model.events.length);
  for (const input of model.events) {
    const returned = result.events.find(event => event.id === input.id);
    assert.ok(returned);
    for (const [key, value] of Object.entries(input)) assert.deepEqual(returned[key], value);
    assert.equal(returned.reference, referenceAges.get(input.depth));
  }
  if (!oracle) return;
  assert.deepEqual(result.feasibleCounts, oracle.counts);
  assert.equal(result.minimum.count, oracle.counts[0]);
  assert.equal(result.maximum.count, oracle.counts.at(-1));
  assert.deepEqual([...blockMembers].sort(), [...oracle.members].sort(), 'blocks must cover exactly the jointly attainable member sets');
  assert.deepEqual(result.envelope.map(row => row.depth), oracle.depths);
  for (const row of result.envelope) {
    assert.equal(row.lower, oracle.envelopes.get(row.depth).lower);
    assert.equal(row.upper, oracle.envelopes.get(row.depth).upper);
  }
  for (const event of result.events) {
    const expected = oracle.envelopes.get(event.depth);
    assert.equal(event.lower, expected.lower);
    assert.equal(event.upper, expected.upper);
    const hits = oracle.eventHits.get(event.id);
    assert.equal(event.status, hits === 0 ? 'never' : hits === oracle.worldCount ? 'always' : 'possible');
  }
}

function freezeDeep(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function objectIdentities(value, identities = new Set()) {
  if (value && typeof value === 'object' && !identities.has(value)) {
    identities.add(value);
    for (const child of Object.values(value)) objectIdentities(child, identities);
  }
  return identities;
}

test('twenty deterministic integer chronologies match exhaustive counts, member sets, envelopes and every returned world', () => {
  const fixtures = [
    syntheticModel([[0, 0, 4, 0], [4, 0, 4, 4]], [1, 2, 3]),
    syntheticModel([[0, 0, 0, 0], [4, 4, 4, 4]], [0, 1, 2, 3, 4]),
    syntheticModel([[0, 2, 2, 2], [4, 2, 2, 2]], [1, 2, 3]),
    syntheticModel([[0, 0, 1, 0], [2, 1, 2, 2], [4, 3, 4, 4]], [0, 1, 2, 3, 4]),
    syntheticModel([[0, 0, 3, 0], [1, 2, 3, 2], [3, 1, 2, 2], [4, 2, 4, 4]], [0, 1, 2, 3, 4]),
    syntheticModel([[0, 0, 4, 0], [4, 0, 4, 4]], [1, 2, 2, 3]),
    syntheticModel([[0, 0, 2, 0], [2, 1, 3, 2], [2, 2, 4, 2], [4, 2, 4, 4]], [1, 2, 3]),
    syntheticModel([[4, 2, 4, 4], [0, 0, 2, 0], [2, 1, 3, 2]], [4, 2, 0, 3, 1]),
    syntheticModel([[0, 0, 0, 0], [0, 0, 1, 0], [4, 3, 4, 4], [4, 4, 4, 4]], [0, 2, 4]),
    syntheticModel([[0, 0, 1, 1], [2, 1, 1, 1], [4, 1, 2, 2]], [0, 1, 2, 3, 4])
  ];
  for (const [index, model] of fixtures.entries()) {
    for (const window of [{ start: 1, end: 3 }, { start: 2, end: 4 }]) {
      const oracle = integerOracle(model, window);
      const result = analyzeChronology(model, window);
      assertAnalysis(result, model, window, oracle);
      assert.ok(oracle.members.has(memberKey(result.reference.members)), `fixture ${index}: reference must be jointly attainable`);
    }
  }
});

test('individually possible events cannot invent disconnected selections or split same-depth event groups', () => {
  const window = { start: 1, end: 3 };
  const distinct = syntheticModel([[0, 0, 4, 0], [4, 0, 4, 4]], [1, 2, 3]);
  const result = analyzeChronology(distinct, window);
  assertAnalysis(result, distinct, window, integerOracle(distinct, window));
  assert.ok(result.events.every(event => event.status === 'possible'));
  assert.equal(result.blocks.some(block => memberKey(block.members) === memberKey(['event-1', 'event-3'])), false);
  assert.equal(new Set(result.blocks.map(block => memberKey(block.members))).size, 7);
  const tied = syntheticModel([[0, 0, 4, 0], [4, 0, 4, 4]], [1, 1, 3, 3]);
  const tiedResult = analyzeChronology(tied, window);
  assertAnalysis(tiedResult, tied, window, integerOracle(tied, window));
  assert.deepEqual(tiedResult.feasibleCounts, [0, 2, 4]);
  for (const world of [tiedResult.reference, tiedResult.minimum, tiedResult.maximum, ...tiedResult.blocks]) {
    assert.equal(world.members.includes('event-1'), world.members.includes('event-2'));
    assert.equal(world.members.includes('event-3'), world.members.includes('event-4'));
  }
});

test('half-open windows include ages exactly at start and exclude ages and plateaus exactly at end', () => {
  const window = { start: 1, end: 2 };
  const fixed = syntheticModel([[0, 0, 0, 0], [1, 1, 1, 1], [2, 2, 2, 2], [3, 3, 3, 3]], [0, 1, 2, 3]);
  const result = analyzeChronology(fixed, window);
  assertAnalysis(result, fixed, window, integerOracle(fixed, window));
  assert.deepEqual(result.feasibleCounts, [1]);
  assert.deepEqual(result.events.map(event => event.status), ['never', 'always', 'never', 'never']);
  for (const age of [window.start, window.end]) {
    const plateau = syntheticModel([[0, age, age, age], [2, age, age, age]], [0, 1, 2]);
    const plateauResult = analyzeChronology(plateau, window);
    assertAnalysis(plateauResult, plateau, window, integerOracle(plateau, window));
    assert.deepEqual(plateauResult.feasibleCounts, age === window.start ? [3] : [0]);
  }
});

test('decimal boundaries retain strict feasibility without rounding a narrow window closed', () => {
  const model = syntheticModel([[0, 0.1, 0.1, 0.1], [1, 0.2, 0.2, 0.2], [2, 0.3, 0.3, 0.3]], [0, 0.5, 1, 1.5, 2]);
  const window = { start: 0.2, end: 0.3 };
  const result = analyzeChronology(model, window);
  assertAnalysis(result, model, window);
  assert.deepEqual(result.feasibleCounts, [1, 2, 3]);
  assert.equal(result.minimum.count, 1);
  assert.equal(result.maximum.count, 3);
  assert.deepEqual(result.events.map(event => [event.lower, event.upper, event.status]), [
    [0.1, 0.1, 'never'], [0.1, 0.2, 'possible'], [0.2, 0.2, 'always'],
    [0.2, 0.3, 'possible'], [0.3, 0.3, 'never']
  ]);
  const narrowWindow = { start: 0.3, end: 0.30000000000000004 };
  const narrow = syntheticModel([[0, narrowWindow.start, narrowWindow.start, narrowWindow.start], [2, narrowWindow.end, narrowWindow.end, narrowWindow.end]], [0, 1, 2]);
  const narrowResult = analyzeChronology(narrow, narrowWindow);
  assertAnalysis(narrowResult, narrow, narrowWindow);
  assert.deepEqual(narrowResult.feasibleCounts, [1, 2]);
  assert.equal(narrowResult.minimum.count, 1);
  assert.equal(narrowResult.maximum.count, 2);
  assert.deepEqual(narrowResult.events.map(event => event.status), ['always', 'possible', 'never']);
});

test('malformed, nonfinite, uncovered and jointly inconsistent domains reject without altering input', () => {
  const base = syntheticModel([[0, 0, 1, 0], [4, 3, 4, 4]], [1, 2, 3]);
  const window = { start: 1, end: 3 };
  const mutations = [
    model => { model.controls = []; },
    model => { model.events = null; },
    model => { model.controls[1].id = model.controls[0].id; },
    model => { model.events[1].id = model.events[0].id; },
    model => { model.controls[0].depth = NaN; },
    model => { model.events[0].depth = Infinity; },
    model => { model.controls[0].lower = 2; model.controls[0].upper = 1; },
    model => { model.controls[0].upper = Infinity; },
    model => { model.controls[0].lower = NaN; },
    model => { model.controls[0].reference = NaN; },
    model => { model.events[0].depth = -1; },
    model => { model.events[0].depth = 5; },
    model => { model.controls.push({ id: 'conflicting-control', depth: 0, lower: 2, upper: 3, reference: 2, sourceRow: 20 }); },
    model => { model.controls[0] = { ...model.controls[0], lower: 3, upper: 4, reference: 3 }; model.controls[1] = { ...model.controls[1], lower: 0, upper: 2, reference: 2 }; }
  ];
  for (const mutation of mutations) {
    const invalid = structuredClone(base);
    mutation(invalid);
    const before = structuredClone(invalid);
    assert.throws(() => analyzeChronology(invalid, window));
    assert.deepEqual(invalid, before);
  }
  for (const invalid of [null, [], {}, { ...base, controls: null }]) assert.throws(() => analyzeChronology(invalid, window));
  for (const invalidWindow of [null, { start: 2, end: 2 }, { start: 3, end: 2 }, { start: NaN, end: 2 }, { start: 0, end: Infinity }, { start: '1', end: 3 }]) {
    assert.throws(() => analyzeChronology(base, invalidWindow));
  }
});

test('analysis accepts frozen models and detaches all returned objects from input and later analyses', () => {
  const input = syntheticModel([[4, 2, 4, 4], [0, 0, 2, 0], [2, 1, 3, 2]], [3, 1, 2, 2]);
  const window = { start: 1, end: 3 };
  const originalInput = structuredClone(input);
  const result = analyzeChronology(input, window);
  assert.deepEqual(input, originalInput);
  const snapshot = structuredClone(result);
  const inputObjects = objectIdentities({ input, window });
  for (const returnedObject of objectIdentities(result)) assert.equal(inputObjects.has(returnedObject), false);
  const frozenInput = freezeDeep(structuredClone(input));
  const frozenWindow = freezeDeep(structuredClone(window));
  const fresh = analyzeChronology(frozenInput, frozenWindow);
  assert.deepEqual(fresh, snapshot);
  const freshObjects = objectIdentities(fresh);
  for (const returnedObject of objectIdentities(result)) assert.equal(freshObjects.has(returnedObject), false);
  input.controls[0].lower = 123;
  input.events[0].sourceRow = 999;
  input.notes.push('Changed input only.');
  window.start = -99;
  assert.deepEqual(result, snapshot);
  assert.deepEqual(fresh, snapshot);
  assert.deepEqual(analyzeChronology(frozenInput, frozenWindow), snapshot);
});
