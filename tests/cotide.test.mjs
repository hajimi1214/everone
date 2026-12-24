import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectTideWindow } from '../public/cotide/extrema.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataset = JSON.parse(await readFile(path.join(projectRoot, 'public/cotide/data.json'), 'utf8'));

test('verified 72-hour excerpt preserves two distinct peaks and the exact timestamp offset', () => {
  const result = inspectTideWindow(dataset.samples, '2023-01-04T00:00Z', '2023-01-06T23:54Z');

  assert.equal(result.sampleCount, 720);
  assert.ok(dataset.samples.every((sample, index, rows) => (
    index === 0 || Date.parse(sample.timeUtc) - Date.parse(rows[index - 1].timeUtc) === 6 * 60_000
  )));
  assert.ok(dataset.samples.every((sample) => sample.qc === 'v'));
  assert.equal(dataset.samples.filter((sample) => sample.flags.split(',').some((flag) => flag !== '0')).length, 1);
  assert.equal(dataset.qualityAudit.verifiedFlagOrder[2], 'R rate-of-change tolerance');
  assert.equal(dataset.qualityAudit.verifiedFlagOrder[3], 'T temperature-difference tolerance');
  assert.deepEqual(
    [result.observedPeak.timeUtc, result.observedPeak.valueM],
    ['2023-01-05T17:54Z', 2.35]
  );
  assert.deepEqual(
    [result.predictedPeak.timeUtc, result.predictedPeak.valueM],
    ['2023-01-04T17:00Z', 1.917]
  );
  assert.equal(result.residualPeak.timeUtc, '2023-01-05T03:42Z');
  assert.ok(Math.abs(result.residualPeak.valueM - 0.58) < 1e-12);
  assert.ok(Math.abs(Number(dataset.witness.maximumPositiveObservedMinusPrediction.residualM) - result.residualPeak.valueM) < 1e-12);
  assert.equal(result.residualPeakOffsetMinutes, -852);
  assert.ok(Math.abs(result.observedPeak.valueM - result.observedPeak.predictionM - 0.449) < 1e-12);
});

test('window changes recompute all extrema from the same inclusive samples', () => {
  const result = inspectTideWindow(dataset.samples, '2023-01-05T00:00Z', '2023-01-05T11:54Z');

  assert.equal(result.sampleCount, 120);
  assert.equal(result.startUtc, '2023-01-05T00:00Z');
  assert.equal(result.endUtc, '2023-01-05T11:54Z');
  assert.equal(result.observedPeak.timeUtc, '2023-01-05T08:00Z');
  assert.equal(result.residualPeak.timeUtc, '2023-01-05T03:42Z');
});

test('keeps flagged verified observations visible and never mutates source samples', () => {
  const samples = structuredClone(dataset.samples);
  const before = structuredClone(samples);
  const result = inspectTideWindow(samples, '2023-01-05T19:12Z', '2023-01-05T19:12Z');

  assert.equal(result.sampleCount, 1);
  assert.equal(result.observedPeak.flags, '0,0,1,0');
  assert.equal(result.observedPeak.qc, 'v');
  assert.deepEqual(samples, before);
});

test('rejects invalid timestamps, duplicated cadence, bad values and empty windows', () => {
  assert.throws(() => inspectTideWindow([], '2023-01-04T00:00Z', '2023-01-05T00:00Z'));
  assert.throws(() => inspectTideWindow([{ ...dataset.samples[0], timeUtc: 'not a time' }], '2023-01-04T00:00Z', '2023-01-05T00:00Z'));
  assert.throws(() => inspectTideWindow([dataset.samples[0], dataset.samples[0]], '2023-01-04T00:00Z', '2023-01-05T00:00Z'));
  assert.throws(() => inspectTideWindow([{ ...dataset.samples[0], observedM: 'NaN' }], '2023-01-04T00:00Z', '2023-01-05T00:00Z'));
  assert.throws(() => inspectTideWindow(dataset.samples, '2024-01-01T00:00Z', '2024-01-02T00:00Z'));
});
