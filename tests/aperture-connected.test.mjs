import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzeAperture, summarizeWindows } from '../public/aperture/photometry.mjs';
import { connectedComponents, connectedFrontier } from '../public/aperture/connected.mjs';

const windows = { event: [2, 3], reference: [[0, 1], [4, 5]], qualityZeroOnly: true };

function makeSummary(width, height, values, status = 'ready') {
  return {
    status, width, height,
    pixels: Array.from({ length: width * height }, (_unused, index) => {
      const value = values[index];
      if (value === undefined || value === null || status !== 'ready') {
        return { index, col: index % width, row: Math.floor(index / width), collected: false, baseline: null, event: null, loss: null };
      }
      return { index, col: index % width, row: Math.floor(index / width), collected: true,
        baseline: value.baseline, event: value.baseline - value.loss, loss: value.loss };
    })
  };
}

function floodConnected(width, selected) {
  if (selected.length === 0) return false;
  const remaining = new Set(selected);
  const queue = [selected[0]];
  remaining.delete(selected[0]);
  for (let head = 0; head < queue.length; head += 1) {
    const index = queue[head];
    const col = index % width;
    const neighbors = [];
    if (col > 0) neighbors.push(index - 1);
    if (col + 1 < width) neighbors.push(index + 1);
    if (index >= width) neighbors.push(index - width);
    neighbors.push(index + width);
    for (const neighbor of neighbors) {
      if (remaining.delete(neighbor)) queue.push(neighbor);
    }
  }
  return remaining.size === 0;
}

function compareIndices(first, second) {
  for (let index = 0; index < first.length; index += 1) {
    if (first[index] !== second[index]) return first[index] - second[index];
  }
  return 0;
}

function bruteConnected(summary) {
  const eligible = summary.pixels.filter((pixel) => pixel.collected && pixel.baseline > 0);
  const results = Array.from({ length: eligible.length + 1 }, () => ({ minimum: null, maximum: null, feasibleCount: 0 }));
  for (let bits = 1; bits < 2 ** eligible.length; bits += 1) {
    const selected = eligible.filter((_pixel, index) => bits & (1 << index));
    if (!floodConnected(summary.width, selected.map((pixel) => pixel.index))) continue;
    const count = selected.length;
    const baseline = selected.reduce((total, pixel) => total + pixel.baseline, 0);
    const event = selected.reduce((total, pixel) => total + pixel.event, 0);
    const loss = selected.reduce((total, pixel) => total + pixel.loss, 0);
    const witness = { indices: selected.map((pixel) => pixel.index), baseline, event, loss, depth: loss / baseline };
    const entry = results[count];
    entry.feasibleCount += 1;
    if (entry.minimum === null || witness.depth < entry.minimum.depth
      || (witness.depth === entry.minimum.depth && compareIndices(witness.indices, entry.minimum.indices) < 0)) {
      entry.minimum = witness;
    }
    if (entry.maximum === null || witness.depth > entry.maximum.depth
      || (witness.depth === entry.maximum.depth && compareIndices(witness.indices, entry.maximum.indices) < 0)) {
      entry.maximum = witness;
    }
  }
  return results;
}

function close(actual, expected) {
  assert.ok(Number.isFinite(actual));
  assert.ok(Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
}

test('components use original detector indices and only four-neighbor edges', () => {
  assert.deepEqual(connectedComponents(5, 2, [7, 0, 5, 2, 0]), [[0, 5], [2, 7]]);
  assert.deepEqual(connectedComponents(3, 2, []), []);
  assert.deepEqual(connectedComponents(3, 2, [0, 4]), [[0], [4]]);
  assert.deepEqual(connectedComponents(3, 2, [2, 5]), [[2, 5]]);
  for (const [width, height, indices] of [[0, 2, []], [3, 0, []], [2, 2, [4]], [1.5, 2, []], [1025, 1, []]]) {
    assert.throws(() => connectedComponents(width, height, indices));
  }
  for (const indices of [null, [NaN], [-1], [0.5], ['0']]) assert.throws(() => connectedComponents(2, 2, indices));
});

test('connected extrema match independent exhaustive enumeration on seeded grids up to eight pixels', () => {
  let state = 0x6e2b79f5;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  }
  for (let trial = 0; trial < 96; trial += 1) {
    const width = trial % 2 === 0 ? 4 : 3;
    const height = 2;
    const values = Array.from({ length: width * height }, () => ({
      baseline: 1 + Math.floor(random() * 50), loss: Math.floor(random() * 81) - 40
    }));
    const summary = makeSummary(width, height, values);
    const result = connectedFrontier(summary);
    const expected = bruteConnected(summary);
    assert.equal(result.evaluatedSubsets, 2 ** values.length - 1);
    assert.equal(result.connectedSubsetCount, expected.reduce((total, entry) => total + entry.feasibleCount, 0));
    assert.equal(result.entries.length, values.length);
    for (const entry of result.entries) {
      const brute = expected[entry.count];
      assert.equal(entry.feasibleCount, brute.feasibleCount);
      for (const key of ['minimum', 'maximum']) {
        assert.deepEqual(entry[key]?.indices ?? null, brute[key]?.indices ?? null);
        if (entry[key]) {
          for (const metric of ['baseline', 'event', 'loss', 'depth']) close(entry[key][metric], brute[key][metric]);
        }
      }
    }
  }
});

test('connected witnesses reject a better disconnected unrestricted mask and preserve signed losses', () => {
  const summary = makeSummary(3, 2, [
    { baseline: 1, loss: 0 }, null, { baseline: 1, loss: 100 },
    null, null, { baseline: 1, loss: -100 }
  ]);
  const result = connectedFrontier(summary);
  const pair = result.entries[1];
  assert.deepEqual(pair.minimum.indices, [2, 5]);
  assert.deepEqual(pair.maximum.indices, [2, 5]);
  assert.equal(pair.minimum.depth, 0);
  assert.equal(pair.maximum.loss, 0);
  assert.equal(pair.feasibleCount, 1);
  assert.equal(result.connectedSubsetCount, 4);
});

test('disconnected eligibility can make larger counts infeasible, and equal extrema choose lexical witnesses', () => {
  const split = connectedFrontier(makeSummary(3, 1, [
    { baseline: 2, loss: -2 }, null, { baseline: 5, loss: 5 }
  ]));
  assert.deepEqual(split.entries.map(({ feasibleCount }) => feasibleCount), [2, 0]);
  assert.equal(split.entries[1].minimum, null);
  assert.equal(split.entries[1].maximum, null);

  const tied = connectedFrontier(makeSummary(3, 1, [1, 2, 3].map((baseline) => ({ baseline, loss: -baseline / 2 }))));
  for (const entry of tied.entries) {
    const expected = Array.from({ length: entry.count }, (_unused, index) => index);
    assert.deepEqual(entry.minimum.indices, expected);
    assert.deepEqual(entry.maximum.indices, expected);
    assert.equal(entry.minimum.depth, -0.5);
    assert.equal(entry.maximum.depth, -0.5);
  }
});

test('validation, progress and frozen inputs are handled without mutation', () => {
  const summary = makeSummary(3, 2, [
    { baseline: 5, loss: 1 }, { baseline: 4, loss: -1 }, null,
    { baseline: 8, loss: 2 }, { baseline: 3, loss: -2 }, null
  ]);
  const frozen = structuredClone(summary);
  summary.pixels.forEach(Object.freeze);
  Object.freeze(summary.pixels);
  Object.freeze(summary);
  const progress = [];
  const result = connectedFrontier(summary, { onProgress: (item) => progress.push(item) });
  assert.deepEqual(progress.at(-1), { evaluatedSubsets: 15, totalSubsets: 15 });
  assert.ok(progress.every((item, index) => index === 0 || item.evaluatedSubsets > progress[index - 1].evaluatedSubsets));
  assert.deepEqual(summary, frozen);
  assert.deepEqual(result.eligibleIndices, [0, 1, 3, 4]);
  assert.throws(() => connectedFrontier(null));
  assert.throws(() => connectedFrontier(summary, null));
  assert.throws(() => connectedFrontier(summary, { onProgress: true }));
  assert.throws(() => connectedFrontier({ ...summary, width: 0 }));
  assert.throws(() => connectedFrontier({ ...summary, pixels: [] }));
  assert.throws(() => connectedFrontier(makeSummary(5, 5, Array.from({ length: 25 }, () => ({ baseline: 1, loss: 0 })))));
  assert.equal(connectedFrontier(makeSummary(2, 2, [null, null, null, null], 'insufficient')).evaluatedSubsets, 0);
});

test('24-pixel Kepler excerpt completes one bounded exhaustive pass with replayable witnesses', async () => {
  const dataset = JSON.parse(await readFile(new URL('../public/aperture/kepler8-excerpt.json', import.meta.url), 'utf8'));
  const summary = summarizeWindows(dataset, {
    event: [357.085, 357.165], reference: [[356.7, 357.04], [357.22, 357.55]], qualityZeroOnly: true
  });
  const progress = [];
  const started = performance.now();
  const result = connectedFrontier(summary, { onProgress: (item) => progress.push(item) });
  const elapsedMilliseconds = performance.now() - started;
  assert.equal(result.eligibleIndices.length, 24);
  assert.equal(result.evaluatedSubsets, 2 ** 24 - 1);
  assert.equal(result.entries.length, 24);
  assert.ok(result.connectedSubsetCount >= 24);
  assert.ok(elapsedMilliseconds < 15_000, `24-pixel exhaustive pass took ${elapsedMilliseconds.toFixed(0)} ms`);
  assert.deepEqual(progress.at(-1), { evaluatedSubsets: result.evaluatedSubsets, totalSubsets: result.evaluatedSubsets });
  assert.ok(progress.length > 1);
  for (const entry of result.entries) {
    assert.ok(entry.feasibleCount > 0);
    for (const witness of [entry.minimum, entry.maximum]) {
      assert.equal(witness.indices.length, entry.count);
      assert.equal(connectedComponents(summary.width, summary.height, witness.indices).length, 1);
      const replay = analyzeAperture(summary, witness.indices);
      for (const key of ['baseline', 'event', 'loss', 'depth']) close(witness[key], replay[key]);
    }
  }
});
