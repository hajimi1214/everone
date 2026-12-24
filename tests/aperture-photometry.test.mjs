import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeAperture, frontier, summarizeWindows } from '../public/aperture/photometry.mjs';

const windows = { event: [2, 3], reference: [[0, 1], [4, 5]], qualityZeroOnly: true };

function sample(time, flux, quality = 0, cadence = 100) {
  return { time, flux, quality, cadence };
}

function fixture(baselines, losses, apertureBits = baselines.map(() => 1)) {
  return {
    width: baselines.length, height: 1, apertureBits,
    rows: [sample(0, baselines.slice()), sample(2, baselines.map((baseline, index) => baseline - losses[index])),
      sample(4, baselines.slice())]
  };
}

function close(actual, expected, tolerance = 1e-12) {
  assert.ok(Number.isFinite(actual));
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
}

function freezeDeep(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function enumerateExtrema(pixels, count) {
  let minimum = Infinity;
  let maximum = -Infinity;
  const subsets = [];
  for (let bits = 1; bits < 2 ** pixels.length; bits += 1) {
    const selected = pixels.filter((_pixel, index) => bits & (1 << index));
    if (selected.length !== count) continue;
    const baseline = selected.reduce((total, pixel) => total + pixel.baseline, 0);
    const loss = selected.reduce((total, pixel) => total + pixel.loss, 0);
    const depth = loss / baseline;
    minimum = Math.min(minimum, depth);
    maximum = Math.max(maximum, depth);
    subsets.push({ depth, indices: selected.map((pixel) => pixel.index) });
  }
  return { minimum, maximum, subsets };
}

function assertReplay(summary, result, count) {
  for (const bound of [result.minimum, result.maximum]) {
    assert.equal(bound.indices.length, count);
    assert.deepEqual(bound.indices, bound.indices.slice().sort((first, second) => first - second));
    assert.deepEqual(bound.replayIndices, bound.indices);
    assert.notStrictEqual(bound.replayIndices, bound.indices);
    const replay = analyzeAperture(summary, bound.indices);
    for (const key of ['baseline', 'event', 'loss', 'depth']) close(bound[key], replay[key]);
    assert.ok(bound.iterations >= 2);
    assert.ok(Math.abs(bound.residual) <= bound.residualTolerance);
    const ranked = summary.pixels.filter((pixel) => pixel.collected && pixel.baseline > 0)
      .map((pixel) => ({ index: pixel.index, score: pixel.loss - bound.depth * pixel.baseline }))
      .sort((first, second) => {
        if (first.score === second.score) return first.index - second.index;
        const order = first.score < second.score ? -1 : 1;
        return bound === result.minimum ? order : -order;
      });
    const replayIndices = ranked.slice(0, count).map(({ index }) => index).sort((first, second) => first - second);
    assert.deepEqual(bound.replayIndices, replayIndices);
    close(bound.residual, ranked.slice(0, count).reduce((total, item) => total + item.score, 0));
  }
}

test('all apertures share finite-time, all-collected-finite cohorts with inclusive gates and optional zero-quality filtering', () => {
  const finite = [10, 20, null, null, 30, null];
  const dataset = { width: 3, height: 2, apertureBits: [3, 1, 2, 0, 1, 0], rows: [
    sample(0, finite.slice()),
    sample(1, [14, 24, Infinity, null, 34, null]),
    sample(2, [8, 18, null, NaN, 28, null]),
    sample(3, [6, 16, null, null, 26, null]),
    sample(4, [12, 22, null, null, 32, null], 2),
    sample(5, [16, 26, null, null, 36, null]),
    sample(2.5, [9, null, null, null, 29, null]),
    sample(null, finite.slice()), sample(NaN, finite.slice()), sample(Infinity, finite.slice()),
    sample(10, finite.slice()),
    sample(2.2, [NaN, 18, null, null, 28, null]),
    sample(2.6, [8, 18, null, null, Infinity, null]),
    sample(2.7, [4, 14, null, null, 24, null], 1)
  ] };
  freezeDeep(dataset);
  const summary = summarizeWindows(dataset, windows);
  assert.equal(summary.status, 'ready');
  assert.deepEqual(summary.acceptedRows, [0, 1, 2, 3, 5, 10]);
  assert.deepEqual(summary.eventIndices, [2, 3]);
  assert.deepEqual(summary.referenceIndices, [0, 1, 5]);
  assert.equal(summary.eventCount, 2);
  assert.equal(summary.referenceCount, 3);
  assert.deepEqual(summary.collectedIndices, [0, 1, 4]);
  assert.deepEqual(summary.pipelineIndices, [0, 2]);
  assert.deepEqual(summary.pixels.map(({ index, col, row }) => [index, col, row]),
    [[0, 0, 0], [1, 1, 0], [2, 2, 0], [3, 0, 1], [4, 1, 1], [5, 2, 1]]);
  close(summary.pixels[0].baseline, 40 / 3);
  close(summary.pixels[1].baseline, 70 / 3);
  close(summary.pixels[4].baseline, 100 / 3);
  assert.equal(summary.pixels[0].event, 7);
  assert.equal(summary.pixels[1].event, 17);
  assert.equal(summary.pixels[4].event, 27);
  for (const index of [2, 3, 5]) {
    assert.equal(summary.pixels[index].collected, false);
    assert.deepEqual([summary.pixels[index].baseline, summary.pixels[index].event, summary.pixels[index].loss], [null, null, null]);
  }
  const single = analyzeAperture(summary, [0]);
  close(single.baseline, 40 / 3);
  assert.equal(single.event, 7);
  const allQuality = summarizeWindows(dataset, { ...windows, qualityZeroOnly: false });
  assert.deepEqual(allQuality.acceptedRows, [0, 1, 2, 3, 4, 5, 10, 13]);
  assert.deepEqual(allQuality.eventIndices, [2, 3, 13]);
  assert.deepEqual(allQuality.referenceIndices, [0, 1, 4, 5]);
  assert.deepEqual([allQuality.pixels[0].baseline, allQuality.pixels[0].event, allQuality.pixels[0].loss], [13, 6, 7]);
});

test('masks sum selected collected pixels once, retain signed losses, and handle empty or nonpositive baselines', () => {
  const summary = summarizeWindows(fixture([100, 25, -5, 0, 7], [2, -3, 1, -1, 4], [3, 1, 1, 1, 0]), windows);
  freezeDeep(summary);
  const mask = Object.freeze([1, 0, 1, 4]);
  const result = analyzeAperture(summary, mask);
  assert.deepEqual(result, {
    status: 'ready', pixelCount: 2, indices: [0, 1], ignoredIndices: [4],
    baseline: 125, event: 126, loss: -1, depth: -1 / 125
  });
  assert.equal(analyzeAperture(summary, [2]).depth, null);
  assert.equal(analyzeAperture(summary, [3]).depth, null);
  assert.equal(analyzeAperture(summary, [3]).loss, -1);
  assert.deepEqual(analyzeAperture(summary, []), {
    status: 'ready', pixelCount: 0, indices: [], ignoredIndices: [], baseline: 0, event: 0, loss: 0, depth: null
  });
  const cancellation = summarizeWindows(fixture([100, 25, 7], [2, -2, 0]), windows);
  assert.equal(analyzeAperture(cancellation, [0, 1, 2]).loss, 0);
  assert.equal(analyzeAperture(cancellation, [0, 1, 2]).depth, 0);
  for (const invalid of [null, [NaN], [Infinity], [-1], [5], [0.5], ['0']]) {
    assert.throws(() => analyzeAperture(summary, invalid));
  }
});

test('compensated aggregation preserves cancellation and means avoid intermediate overflow', () => {
  const summary = summarizeWindows(fixture([1e16, 1, -1e16], [1e16, 1, -1e16]), windows);
  const result = analyzeAperture(summary, [0, 1, 2]);
  assert.equal(result.baseline, 1);
  assert.equal(result.event, 0);
  assert.equal(result.loss, 1);
  assert.equal(result.depth, 1);
  const dataset = { width: 1, height: 1, apertureBits: [1], rows: [
    sample(0, [Number.MAX_VALUE]), sample(1, [Number.MAX_VALUE]), sample(2, [Number.MAX_VALUE])
  ] };
  const huge = summarizeWindows(dataset, windows);
  assert.equal(huge.pixels[0].baseline, Number.MAX_VALUE);
  assert.equal(huge.pixels[0].loss, 0);
  dataset.rows[2].flux[0] = -Number.MAX_VALUE;
  assert.throws(() => summarizeWindows(dataset, windows), RangeError);
});

test('an empty event or combined reference cohort returns insufficient with null photometry throughout', () => {
  for (const times of [[0, 4], [2], []]) {
    const dataset = { width: 2, height: 1, apertureBits: [3, 0], rows: times.map((time) => sample(time, [10, null])) };
    const summary = summarizeWindows(dataset, windows);
    assert.equal(summary.status, 'insufficient');
    assert.equal(summary.eventCount, times.filter((time) => time === 2).length);
    assert.equal(summary.referenceCount, times.filter((time) => time !== 2).length);
    for (const pixel of summary.pixels) assert.deepEqual([pixel.baseline, pixel.event, pixel.loss], [null, null, null]);
    const aperture = analyzeAperture(summary, [0]);
    assert.equal(aperture.status, 'insufficient');
    assert.equal(aperture.pixelCount, 1);
    assert.deepEqual([aperture.baseline, aperture.event, aperture.loss, aperture.depth], [null, null, null, null]);
    assert.deepEqual(frontier(summary), {
      status: 'insufficient', eligibleIndices: [], excludedIndices: [0, 1], entries: [], scoreEvaluations: 0
    });
  }
  const onlyOneReference = summarizeWindows({ width: 1, height: 1, apertureBits: [1],
    rows: [sample(0, [10]), sample(2, [9])] }, windows);
  assert.equal(onlyOneReference.status, 'ready');
  assert.equal(onlyOneReference.referenceCount, 1);
});

test('fractional top-k extrema require aggregate ratios and expose stable residual-checked witnesses', () => {
  const summary = summarizeWindows(fixture([1, 100, 1, 0, -2, 10], [1, 90, 0.89, -2, 1, 5], [1, 3, 1, 1, 1, 0]), windows);
  freezeDeep(summary);
  const result = frontier(summary);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.eligibleIndices, [0, 1, 2]);
  assert.deepEqual(result.excludedIndices, [3, 4, 5]);
  assert.equal(result.entries.length, 3);
  const pair = result.entries[1];
  assert.deepEqual(pair.maximum.indices, [0, 2]);
  assert.deepEqual(pair.minimum.indices, [1, 2]);
  close(pair.maximum.depth, 0.945);
  assert.ok(pair.maximum.iterations >= 3);
  for (const entry of result.entries) assertReplay(summary, entry, entry.count);
  assert.ok(result.scoreEvaluations > 0);
});

test('all k-subset extrema match exhaustive enumeration for 128 seeded positive-baseline fixtures of 5 to 8 pixels', () => {
  let state = 0x4a17c0de;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  }
  for (let size = 5; size <= 8; size += 1) {
    for (let trial = 0; trial < 32; trial += 1) {
      const baselines = Array.from({ length: size }, () => 1 + Math.floor(random() * 200));
      const losses = Array.from({ length: size }, () => Math.floor(random() * 201) - 100);
      const summary = summarizeWindows(fixture(baselines, losses), windows);
      const result = frontier(summary);
      assert.equal(result.entries.length, size);
      for (const entry of result.entries) {
        const brute = enumerateExtrema(summary.pixels, entry.count);
        close(entry.minimum.depth, brute.minimum);
        close(entry.maximum.depth, brute.maximum);
        for (const bound of [entry.minimum, entry.maximum]) {
          assert.ok(brute.subsets.some(({ depth, indices }) => depth === bound.depth
            && indices.every((index, position) => index === bound.indices[position])));
        }
        assertReplay(summary, entry, entry.count);
      }
    }
  }
});

test('equal scores use ascending pixel indices deterministically, including zero and negative depths', () => {
  for (const fraction of [0, 0.25, -0.5]) {
    const baselines = [1, 2, 4, 8, 16];
    const summary = summarizeWindows(fixture(baselines, baselines.map((baseline) => baseline * fraction)), windows);
    const result = frontier(summary);
    assert.deepEqual(frontier(summary), result);
    for (const entry of result.entries) {
      const expected = Array.from({ length: entry.count }, (_unused, index) => index);
      assert.deepEqual(entry.minimum.indices, expected);
      assert.deepEqual(entry.maximum.indices, expected);
      assert.equal(entry.minimum.depth, fraction);
      assert.equal(entry.maximum.depth, fraction);
      assertReplay(summary, entry, entry.count);
    }
  }
  const summary = summarizeWindows(fixture([0, -1, 7], [0, -2, 1], [1, 1, 0]), windows);
  assert.deepEqual(frontier(summary), { status: 'ready', eligibleIndices: [], excludedIndices: [0, 1, 2], entries: [], scoreEvaluations: 0 });
});

test('gates are finite, strictly increasing and pairwise disjoint even at touching endpoints', () => {
  const dataset = fixture([10], [1]);
  for (const options of [undefined, null, {}, { ...windows, event: [2, 2] }, { ...windows, event: [3, 2] },
    { ...windows, event: [2, Infinity] }, { ...windows, event: [NaN, 3] },
    { ...windows, event: [null, 3] }, { ...windows, event: [2, 3, 3.5] },
    { ...windows, event: [1, 3] }, { ...windows, event: [2, 4] }, { ...windows, event: [-1, 6] },
    { ...windows, reference: [[0, 1], [1, 1.5]] }, { ...windows, reference: [[0, 1], [0.5, 1.5]] },
    { ...windows, reference: [[0, 1]] }, { ...windows, qualityZeroOnly: 1 }]) {
    assert.throws(() => summarizeWindows(dataset, options));
  }
  const reversedReferences = summarizeWindows(dataset, { event: [2, 3], reference: [[4, 5], [0, 1]] });
  assert.equal(reversedReferences.status, 'ready');
  assert.equal(reversedReferences.qualityZeroOnly, true);
});

test('datasets and summaries reject malformed shapes, nonnumeric fields and excessive work without mutating inputs', () => {
  for (const dataset of [null, {}, { ...fixture([10], [1]), width: 0 }, { ...fixture([10], [1]), height: 0.5 },
    { ...fixture([10], [1]), width: 1025 }, { ...fixture([10], [1]), apertureBits: [] },
    { ...fixture([10], [1]), apertureBits: [0.5] }, { ...fixture([10], [1]), apertureBits: [-1] },
    { ...fixture([10], [1]), rows: null }, { ...fixture([10], [1]), rows: [null] },
    { ...fixture([10], [1]), rows: [sample('0', [10])] },
    { ...fixture([10], [1]), rows: [sample(0, [10], 0.5)] },
    { ...fixture([10], [1]), rows: [sample(0, [10], 0, null)] },
    { ...fixture([10], [1]), rows: [sample(0, [])] },
    { ...fixture([10], [1]), rows: [sample(0, ['10'])] }]) {
    assert.throws(() => summarizeWindows(dataset, windows));
  }
  assert.throws(() => summarizeWindows({ width: 1024, height: 1, apertureBits: Array(1024).fill(1),
    rows: Array(5000).fill(sample(0, Array(1024).fill(10))) }, windows), /5000000/);
  const dataset = fixture([10], [1]);
  const options = structuredClone(windows);
  const summary = summarizeWindows(dataset, options);
  dataset.rows[0].flux[0] = 999;
  dataset.apertureBits[0] = 0;
  options.event[0] = -100;
  assert.equal(summary.pixels[0].baseline, 10);
  assert.equal(summary.windows.event[0], 2);
  const expected = structuredClone(summary);
  const aperture = analyzeAperture(summary, [0]);
  const envelope = frontier(summary);
  aperture.indices[0] = 99;
  envelope.eligibleIndices[0] = 99;
  envelope.entries[0].minimum.indices[0] = 99;
  assert.deepEqual(summary, expected);
  assert.deepEqual(envelope.entries[0].maximum.indices, [0]);
  for (const invalid of [null, { ...summary, status: 'unknown' }, { ...summary, pixels: [] },
    { ...summary, pixels: [{ ...summary.pixels[0], index: 1 }] },
    { ...summary, pixels: [{ ...summary.pixels[0], loss: NaN }] }]) {
    assert.throws(() => frontier(invalid));
    assert.throws(() => analyzeAperture(invalid, []));
  }
});
