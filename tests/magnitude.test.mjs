import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import manifest from '../public/magnitude/data.json' with { type: 'json' };
import { compareThresholds, summarizeThreshold, validateAndAnalyze } from '../public/magnitude/engine.mjs';

const raw = JSON.parse(await readFile(new URL('../public/magnitude/catalog.geojson', import.meta.url), 'utf8'));

test('the frozen USGS catalog binds to its manifest and reproduces threshold witnesses', async () => {
  const bytes = await readFile(new URL('../public/magnitude/catalog.geojson', import.meta.url));
  assert.equal(bytes.byteLength, manifest.bytesUtf8);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
  const result = validateAndAnalyze(raw, manifest);
  assert.equal(result.events.length, 2546);
  const counts = result.summaries.map(summary => summary.count);
  assert.deepEqual(counts, [2546, 1402, 683, 285, 145, 60, 20, 5]);
  assert.equal(Number(result.summaries[0].bValue.toFixed(3)), 0.550);
  assert.equal(Number(result.summaries[4].bValue.toFixed(3)), 0.747);
  assert.equal(Number(result.summaries[6].bValue.toFixed(3)), 0.965);
  assert.ok(result.summaries[0].bootstrap.low < result.summaries[0].bValue);
  assert.ok(result.summaries[0].bootstrap.high > result.summaries[0].bValue);
  assert.equal(result.summaries[0].bootstrap.samples, 300);
  assert.deepEqual(compareThresholds(result.events, [1, 1.5])[0].bootstrap, result.summaries[0].bootstrap, 'fixed seeds make the descriptive range replayable');
});

test('the estimator is explicit about small samples and rejects malformed catalogs', () => {
  const tiny = [{ id: 'a', magnitude: 5, time: 1, longitude: 0, latitude: 0, depth: 1, place: '' }];
  assert.equal(summarizeThreshold(tiny, 6).bValue, null);
  assert.equal(summarizeThreshold(tiny, 10).count, 0);
  assert.equal(summarizeThreshold(tiny, 5).bootstrap, null);
  assert.throws(() => validateAndAnalyze({ type: 'FeatureCollection', features: [] }, manifest), /count/);
  assert.throws(() => compareThresholds(tiny, [1]), /thresholds/);
});
