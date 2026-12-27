import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzeChronology } from '../public/betweenages/engine.mjs';
import { parseChronologySources } from '../public/betweenages/source.mjs';

function fraction(numerator, denominator = 1n) {
  assert.notEqual(denominator, 0n);
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  let divisor = numerator < 0n ? -numerator : numerator;
  let remainder = denominator;
  while (remainder) [divisor, remainder] = [remainder, divisor % remainder];
  return [numerator / (divisor || 1n), denominator / (divisor || 1n)];
}

function rational(value) {
  const text = String(value);
  if (text.includes('/')) {
    assert.match(text, /^-?\d+\/[1-9]\d*$/);
    const [numerator, denominator] = text.split('/').map(BigInt);
    return fraction(numerator, denominator);
  }
  const [coefficient, exponent = '0'] = text.toLowerCase().split('e');
  const places = coefficient.includes('.') ? coefficient.length - coefficient.indexOf('.') - 1 : 0;
  const power = Number(exponent) - places;
  const integer = BigInt(coefficient.replace('.', ''));
  return power >= 0 ? fraction(integer * 10n ** BigInt(power)) : fraction(integer, 10n ** BigInt(-power));
}

const ZERO = rational(0);
const ONE = rational(1);
const add = (first, second) => fraction(first[0] * second[1] + second[0] * first[1], first[1] * second[1]);
const subtract = (first, second) => fraction(first[0] * second[1] - second[0] * first[1], first[1] * second[1]);
const multiply = (first, second) => fraction(first[0] * second[0], first[1] * second[1]);
const divide = (first, second) => fraction(first[0] * second[1], first[1] * second[0]);
const negate = value => [-value[0], value[1]];
const compare = (first, second) => {
  const difference = first[0] * second[1] - second[0] * first[1];
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
};
const dot = (coefficients, values) => coefficients.reduce((total, coefficient, index) => add(total, multiply(coefficient, values[index])), ZERO);
const memberKey = members => JSON.stringify([...members].sort());

function syntheticModel(controlSpecs, eventDepths) {
  return {
    core: 'synthetic-linear-core',
    controls: controlSpecs.map(([depth, lower, upper, reference], index) => ({
      id: 'control-' + (index + 1), depth, lower, upper, reference, sourceRow: index + 10
    })),
    events: eventDepths.map((depth, index) => ({ id: 'event-' + (index + 1), depth, sourceRow: index + 100 })),
    calibration: 'Synthetic linear-age constraints; no archival or calibrated observations.',
    notes: ['Entirely synthetic fixture.']
  };
}

function controlDepths(model) {
  return [...new Set(model.controls.map(control => control.depth))].sort((first, second) => first - second);
}

function weightsAt(depths, depth) {
  const coefficients = depths.map(() => ZERO);
  const rightIndex = depths.findIndex(controlDepth => controlDepth >= depth);
  assert.ok(rightIndex >= 0);
  if (depths[rightIndex] === depth) coefficients[rightIndex] = ONE;
  else {
    assert.ok(rightIndex > 0);
    const proportion = divide(subtract(rational(depth), rational(depths[rightIndex - 1])), subtract(rational(depths[rightIndex]), rational(depths[rightIndex - 1])));
    coefficients[rightIndex - 1] = subtract(ONE, proportion);
    coefficients[rightIndex] = proportion;
  }
  return coefficients;
}

function solveEqualities(rows, dimension) {
  const matrix = rows.map(row => [...row.coefficients, row.bound]);
  for (let column = 0; column < dimension; column += 1) {
    const pivot = matrix.findIndex((row, index) => index >= column && row[column][0] !== 0n);
    if (pivot < 0) return null;
    [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
    const scale = matrix[column][column];
    matrix[column] = matrix[column].map(value => divide(value, scale));
    for (let rowIndex = 0; rowIndex < dimension; rowIndex += 1) {
      if (rowIndex === column || matrix[rowIndex][column][0] === 0n) continue;
      const factor = matrix[rowIndex][column];
      matrix[rowIndex] = matrix[rowIndex].map((value, index) => subtract(value, multiply(factor, matrix[column][index])));
    }
  }
  return matrix.map(row => row[dimension]);
}

function maximumSlack(constraints, controlCount) {
  const dimension = controlCount + 1;
  const rows = constraints.map(row => ({ coefficients: [...row.coefficients, row.strict ? ONE : ZERO], bound: row.bound }));
  rows.push({ coefficients: [...Array(controlCount).fill(ZERO), ONE], bound: ONE });
  rows.push({ coefficients: [...Array(controlCount).fill(ZERO), negate(ONE)], bound: ZERO });
  let maximum = null;
  const selected = [];
  function enumerate(firstIndex) {
    if (selected.length === dimension) {
      const vertex = solveEqualities(selected.map(index => rows[index]), dimension);
      if (!vertex || rows.some(row => compare(dot(row.coefficients, vertex), row.bound) > 0)) return;
      if (maximum === null || compare(vertex[controlCount], maximum) > 0) maximum = vertex[controlCount];
      return;
    }
    for (let index = firstIndex; index <= rows.length - (dimension - selected.length); index += 1) {
      selected.push(index);
      enumerate(index + 1);
      selected.pop();
    }
  }
  enumerate(0);
  return maximum;
}

function vertexOracle(model, window) {
  const depths = controlDepths(model);
  assert.ok(depths.length >= 2 && depths.length <= 3);
  assert.ok(model.events.length <= 3);
  const base = [];
  for (const control of model.controls) {
    const coefficients = weightsAt(depths, control.depth);
    base.push({ coefficients, bound: rational(control.upper), strict: false });
    base.push({ coefficients: coefficients.map(negate), bound: negate(rational(control.lower)), strict: false });
  }
  for (let index = 1; index < depths.length; index += 1) {
    const coefficients = depths.map(() => ZERO);
    coefficients[index - 1] = ONE;
    coefficients[index] = negate(ONE);
    base.push({ coefficients, bound: ZERO, strict: false });
  }
  const members = new Set();
  let assignments = 0;
  function enumerate(eventIndex, constraints, selected) {
    if (eventIndex === model.events.length) {
      assignments += 1;
      const slack = maximumSlack(constraints, depths.length);
      if (slack !== null && compare(slack, ZERO) > 0) members.add(memberKey(selected));
      return;
    }
    const event = model.events[eventIndex];
    const coefficients = weightsAt(depths, event.depth);
    enumerate(eventIndex + 1, [...constraints, { coefficients, bound: rational(window.start), strict: true }], selected);
    enumerate(eventIndex + 1, [...constraints,
      { coefficients: coefficients.map(negate), bound: negate(rational(window.start)), strict: false },
      { coefficients, bound: rational(window.end), strict: true }
    ], [...selected, event.id]);
    enumerate(eventIndex + 1, [...constraints, { coefficients: coefficients.map(negate), bound: negate(rational(window.end)), strict: false }], selected);
  }
  enumerate(0, base, []);
  assert.equal(assignments, 3 ** model.events.length);
  assert.ok(members.size > 0);
  return { members, counts: [...new Set([...members].map(key => JSON.parse(key).length))].sort((first, second) => first - second) };
}

function replayWorld(world, model, window, linear) {
  const depths = [...new Set([...model.controls, ...model.events].map(row => row.depth))].sort((first, second) => first - second);
  assert.deepEqual(world.knots.map(knot => knot.depth), depths);
  const ages = new Map();
  let previous = null;
  for (const knot of world.knots) {
    assert.equal(typeof knot.ageExact, 'string');
    const age = rational(knot.ageExact);
    assert.equal(knot.age, Number(age[0]) / Number(age[1]));
    if (previous) assert.ok(compare(age, previous) >= 0, 'one nondecreasing exact age curve');
    assert.deepEqual([...knot.controlIds].sort(), model.controls.filter(control => control.depth === knot.depth).map(control => control.id).sort());
    assert.deepEqual([...knot.eventIds].sort(), model.events.filter(event => event.depth === knot.depth).map(event => event.id).sort());
    ages.set(knot.depth, age);
    previous = age;
  }
  for (const control of model.controls) {
    assert.ok(compare(ages.get(control.depth), rational(control.lower)) >= 0);
    assert.ok(compare(ages.get(control.depth), rational(control.upper)) <= 0);
  }
  if (linear) {
    const controlLocations = controlDepths(model);
    const controlAges = controlLocations.map(depth => ages.get(depth));
    for (const knot of world.knots) assert.deepEqual(ages.get(knot.depth), dot(weightsAt(controlLocations, knot.depth), controlAges), 'every event knot must lie exactly on its control segment');
  }
  const members = model.events.filter(event => compare(ages.get(event.depth), rational(window.start)) >= 0 && compare(ages.get(event.depth), rational(window.end)) < 0).map(event => event.id);
  assert.equal(world.count, members.length);
  assert.equal(memberKey(world.members), memberKey(members));
  return ages;
}

function replayAnalysis(result, model, window, interpolation) {
  assert.equal(result.interpolation, interpolation);
  assert.deepEqual(result.window, { start: window.start, end: window.end });
  const referenceAges = replayWorld(result.reference, model, window, true);
  for (const control of model.controls) assert.deepEqual(referenceAges.get(control.depth), rational(control.reference));
  for (const world of [result.minimum, result.maximum, ...result.blocks]) replayWorld(world, model, window, interpolation === 'linear');
  const attained = new Set(result.blocks.map(block => memberKey(block.members)));
  const counts = [...new Set(result.blocks.map(block => block.count))].sort((first, second) => first - second);
  assert.deepEqual(result.feasibleCounts, counts);
  assert.equal(result.minimum.count, counts[0]);
  assert.equal(result.maximum.count, counts.at(-1));
  for (const event of result.events) {
    assert.deepEqual(rational(event.referenceExact), referenceAges.get(event.depth));
    const selectedBlocks = result.blocks.filter(block => block.members.includes(event.id)).length;
    assert.equal(event.status, selectedBlocks === 0 ? 'never' : selectedBlocks === result.blocks.length ? 'always' : 'possible');
  }
  return attained;
}

test('fixed control ages zero and ten give one linear curve while default free events retain their wider domain', () => {
  const model = syntheticModel([[0, 0, 0, 0], [10, 10, 10, 10]], [2, 5, 8]);
  const window = { start: 4, end: 6 };
  const free = analyzeChronology(model, window);
  const explicitFree = analyzeChronology(model, { ...window, interpolation: 'free' });
  const linear = analyzeChronology(model, { ...window, interpolation: 'linear' });
  assert.deepEqual(free, explicitFree);
  replayAnalysis(free, model, window, 'free');
  replayAnalysis(linear, model, window, 'linear');
  assert.deepEqual(free.feasibleCounts, [0, 1, 2, 3]);
  assert.deepEqual(linear.feasibleCounts, [1]);
  assert.deepEqual(linear.reference.members, ['event-2']);
  assert.deepEqual(linear.events.map(event => [event.lower, event.upper]), [[2, 2], [5, 5], [8, 8]]);
  assert.deepEqual(free.events.map(event => [event.lower, event.upper]), [[0, 10], [0, 10], [0, 10]]);
  assert.equal(new Set(linear.blocks.map(block => memberKey(block.members))).size, 1);
});

test('small two- and three-control domains match complete rational LP vertex oracles over all event assignments', () => {
  const cases = [
    { model: syntheticModel([[0, 0, 2, 1], [3, 2, 4, 3]], [1, 2]), window: { start: 1.5, end: 2.5 } },
    { model: syntheticModel([[0, 0, 1, 0.5], [2, 1, 3, 2], [4, 3, 4, 3.5]], [1, 2, 3]), window: { start: 1, end: 3 } },
    { model: syntheticModel([[0, 0, 2, 1], [4, 0, 2, 1]], [1, 1, 3]), window: { start: 1, end: 2 } },
    { model: syntheticModel([[0, 0, 0, 0], [4, 4, 4, 4]], [1, 2, 3]), window: { start: 1, end: 2 } },
    { model: syntheticModel([[0, 0.1, 0.2, 0.15], [0.3, 0.2, 0.3, 0.25]], [0.1, 0.2]), window: { start: 0.15, end: 0.25 } }
  ];
  for (const [index, fixture] of cases.entries()) {
    const oracle = vertexOracle(fixture.model, fixture.window);
    const result = analyzeChronology(fixture.model, { ...fixture.window, interpolation: 'linear' });
    const actual = replayAnalysis(result, fixture.model, fixture.window, 'linear');
    assert.deepEqual([...actual].sort(), [...oracle.members].sort(), 'complete member sets in LP case ' + index);
    assert.deepEqual(result.feasibleCounts, oracle.counts, 'complete counts in LP case ' + index);
  }
});

test('strict endpoints, flat control segments and equal-depth events never create a boundary-only or split-group block', () => {
  const window = { start: 1, end: 2 };
  const plateau = syntheticModel([[0, 1, 2, 1], [2, 1, 2, 1], [4, 1, 2, 1]], [1, 1, 3, 3]);
  const result = analyzeChronology(plateau, { ...window, interpolation: 'linear' });
  replayAnalysis(result, plateau, window, 'linear');
  assert.deepEqual(result.feasibleCounts, [0, 2, 4]);
  for (const block of result.blocks) {
    assert.equal(block.members.includes('event-1'), block.members.includes('event-2'));
    assert.equal(block.members.includes('event-3'), block.members.includes('event-4'));
  }
  for (const age of [window.start, window.end]) {
    const fixed = syntheticModel([[0, age, age, age], [4, age, age, age]], [0, 1, 4]);
    const fixedResult = analyzeChronology(fixed, { ...window, interpolation: 'linear' });
    replayAnalysis(fixedResult, fixed, window, 'linear');
    assert.deepEqual(fixedResult.feasibleCounts, age === window.start ? [3] : [0]);
    assert.ok(fixedResult.events.every(event => event.status === (age === window.start ? 'always' : 'never')));
  }
});

test('exact one-eleventh remains inside even when its floating-point display equals the excluded end', () => {
  const model = syntheticModel([[0, 0, 0, 0], [11, 1, 1, 1]], [1]);
  const window = { start: 0, end: 0.09090909090909091 };
  const result = analyzeChronology(model, { ...window, interpolation: 'linear' });
  replayAnalysis(result, model, window, 'linear');
  assert.deepEqual(result.feasibleCounts, [1]);
  assert.equal(result.events[0].status, 'always');
  for (const world of [result.reference, result.minimum, result.maximum, ...result.blocks]) {
    const knot = world.knots.find(entry => entry.eventIds.includes('event-1'));
    assert.deepEqual(rational(knot.ageExact), fraction(1n, 11n));
    assert.equal(knot.age, window.end);
    assert.ok(compare(rational(knot.ageExact), rational(window.end)) < 0);
    assert.deepEqual(world.members, ['event-1']);
  }
});

test('archived GeoB7138-2 preserves its reference while the linear domain stays inside the free domain', async context => {
  const [ages, events] = await Promise.all([
    readFile(new URL('../public/betweenages/data/ages.tsv', import.meta.url)),
    readFile(new URL('../public/betweenages/data/events.tsv', import.meta.url))
  ]);
  const model = parseChronologySources({ ages, events });
  assert.equal(model.core, 'GeoB7138-2');
  assert.equal(model.controls.length, 10);
  assert.equal(model.events.length, 12);
  const window = { start: 20, end: 25 };
  const free = analyzeChronology(model, { ...window, interpolation: 'free' });
  const linear = analyzeChronology(model, { ...window, interpolation: 'linear' });
  const freeMembers = replayAnalysis(free, model, window, 'free');
  const linearMembers = replayAnalysis(linear, model, window, 'linear');
  assert.deepEqual(linear.reference, free.reference);
  assert.ok(linear.minimum.count >= free.minimum.count);
  assert.ok(linear.maximum.count <= free.maximum.count);
  for (const members of linearMembers) assert.ok(freeMembers.has(members), 'a linear control-only curve must also belong to the free domain');
  context.diagnostic(JSON.stringify({
    core: model.core, window,
    free: { counts: free.feasibleCounts, minimumMembers: free.minimum.members, maximumMembers: free.maximum.members, referenceCount: free.reference.count },
    linear: { counts: linear.feasibleCounts, minimumMembers: linear.minimum.members, maximumMembers: linear.maximum.members, referenceCount: linear.reference.count }
  }));
});
