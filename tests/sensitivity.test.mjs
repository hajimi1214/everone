import assert from 'node:assert/strict';
import test from 'node:test';
import { compareOccupancyRanges } from '../public/engine/sensitivity.mjs';

function scene(zones) {
  return { zones };
}

function optimizerResult(zones) {
  return { comparison: { proposal: { zones } } };
}

function alternatives(fairZones, totalZones) {
  return {
    fair: optimizerResult(fairZones),
    total: optimizerResult(totalZones)
  };
}

function metrics(id, exposureHours) {
  return { id, exposureHours };
}

test('occupancy extrema match brute-force count corners', () => {
  const input = scene([
    { id: 'high-benefit', people: 3 },
    { id: 'tradeoff', people: 2 },
    { id: 'neutral', people: 2 }
  ]);
  const result = compareOccupancyRanges(input, alternatives(
    [metrics('high-benefit', 3), metrics('tradeoff', 1), metrics('neutral', 2)],
    [metrics('high-benefit', 1), metrics('tradeoff', 2), metrics('neutral', 2)]
  ), 50);
  const cornerDifferences = result.ranges.reduce((corners, range) => corners.flatMap((sum) => [
    sum + range.coefficient * range.minimum,
    sum + range.coefficient * range.maximum
  ]), [0]);
  const dotProduct = (counts) => result.ranges.reduce((sum, range) => (
    sum + range.coefficient * counts[range.id]
  ), 0);

  assert.equal(result.nominalDifference, 4);
  assert.equal(result.minimumDifference, Math.min(...cornerDifferences));
  assert.equal(result.maximumDifference, Math.max(...cornerDifferences));
  assert.deepEqual([result.minimumDifference, result.maximumDifference], [-1, 9]);
  assert.deepEqual(result.minimumCounts, { 'high-benefit': 1, tradeoff: 3, neutral: 2 });
  assert.deepEqual(result.maximumCounts, { 'high-benefit': 5, tradeoff: 1, neutral: 2 });
  assert.equal(dotProduct(result.minimumCounts), result.minimumDifference);
  assert.equal(dotProduct(result.maximumCounts), result.maximumDifference);
  assert.deepEqual(result.ranges.map(({ criticalCount }) => criticalCount), [1, 6, null]);
  assert.equal(result.stability, 'sensitive');
});

test('zero-width bounds preserve ties and nominal fractional counts', () => {
  const equal = compareOccupancyRanges(scene([{ id: 'same', people: 4 }]), alternatives(
    [metrics('same', 5)],
    [metrics('same', 5)]
  ), 100);
  const fixed = compareOccupancyRanges(scene([{ id: 'changed', people: 3 }]), alternatives(
    [metrics('changed', 4)],
    [metrics('changed', 1)]
  ), 0);
  const fractional = compareOccupancyRanges(scene([{ id: 'fractional', people: 2.5 }]), alternatives(
    [metrics('fractional', 3)],
    [metrics('fractional', 1)]
  ), 20);
  const fractionalFixed = compareOccupancyRanges(scene([{ id: 'fractional', people: 2.5 }]), alternatives(
    [metrics('fractional', 3)],
    [metrics('fractional', 1)]
  ), 0);

  assert.equal(equal.minimumDifference, 0);
  assert.equal(equal.maximumDifference, 0);
  assert.equal(equal.stability, 'tie');
  assert.equal(equal.ranges[0].criticalCount, null);
  assert.equal(fixed.minimumDifference, 9);
  assert.equal(fixed.maximumDifference, 9);
  assert.equal(fixed.stability, 'total');
  assert.deepEqual(fixed.minimumCounts, { changed: 3 });
  assert.deepEqual(fixed.maximumCounts, { changed: 3 });
  assert.deepEqual(fractional.ranges[0], {
    id: 'fractional',
    nominal: 2.5,
    minimum: 2,
    maximum: 3,
    coefficient: 2,
    criticalCount: 0
  });
  assert.deepEqual([fractional.minimumDifference, fractional.maximumDifference], [4, 6]);
  assert.deepEqual(fractionalFixed.ranges[0], {
    id: 'fractional',
    nominal: 2.5,
    minimum: 2.5,
    maximum: 2.5,
    coefficient: 2,
    criticalCount: 0
  });
  assert.deepEqual(fractionalFixed.minimumCounts, { fractional: 2.5 });
  assert.deepEqual(fractionalFixed.maximumCounts, { fractional: 2.5 });
  assert.equal(fractionalFixed.minimumDifference, 5);
  assert.equal(fractionalFixed.maximumDifference, 5);
});

test('matches reordered alternative IDs and leaves inputs unchanged', () => {
  const input = scene([
    { id: 'first', people: 2 },
    { id: 'second', people: 1 }
  ]);
  const options = alternatives(
    [metrics('second', 7), metrics('first', 4)],
    [metrics('first', 1), metrics('second', 2)]
  );
  const original = structuredClone({ input, options });
  const result = compareOccupancyRanges(input, options, 25);

  assert.deepEqual(result.ranges.map(({ id }) => id), ['first', 'second']);
  assert.deepEqual(result.ranges.map(({ coefficient }) => coefficient), [3, 5]);
  assert.deepEqual(input, original.input);
  assert.deepEqual(options, original.options);

  assert.throws(() => compareOccupancyRanges(input, alternatives(
    [metrics('unknown', 1), metrics('second', 1)],
    [metrics('first', 1), metrics('second', 1)]
  )), /unknown zone/);
  assert.throws(() => compareOccupancyRanges(input, alternatives(
    [metrics('first', 1), metrics('first', 2)],
    [metrics('first', 1), metrics('second', 1)]
  )), /duplicates/);
  assert.throws(() => compareOccupancyRanges(input, alternatives(
    [metrics('first', 1)],
    [metrics('first', 1), metrics('second', 1)]
  )), /missing zone/);
});

test('rejects invalid counts, duplicate scene IDs and nonfinite exposures', () => {
  const validAlternatives = alternatives([metrics('zone', 2)], [metrics('zone', 1)]);
  assert.throws(() => compareOccupancyRanges(scene([{ id: 'zone', people: -1 }]), validAlternatives), /non-negative/);
  assert.throws(() => compareOccupancyRanges(scene([{ id: 'zone', people: Infinity }]), validAlternatives), /finite/);
  assert.throws(() => compareOccupancyRanges(scene([
    { id: 'zone', people: 1 },
    { id: 'zone', people: 2 }
  ]), validAlternatives), /duplicates/);
  assert.throws(() => compareOccupancyRanges(scene([{ id: 'zone', people: 1 }]), alternatives(
    [metrics('zone', Infinity)],
    [metrics('zone', 1)]
  )), /finite/);
  assert.throws(() => compareOccupancyRanges(scene([{ id: 'zone', people: 1 }]), validAlternatives, 101), /0 to 100/);
});
