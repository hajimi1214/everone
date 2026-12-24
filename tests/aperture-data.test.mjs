import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzeAperture, summarizeWindows } from '../public/aperture/photometry.mjs';

const dataset = JSON.parse(await readFile(new URL('../public/aperture/kepler8-excerpt.json', import.meta.url), 'utf8'));
const options = { event: [357.085, 357.165], reference: [[356.7, 357.04], [357.22, 357.55]], qualityZeroOnly: true };

test('checked-in Kepler excerpt retains its source witness and expected common cohort', () => {
  assert.equal(dataset.kind, 'everone-kepler-pixel-excerpt');
  assert.equal(dataset.target, 'KIC 6922244 / Kepler-8');
  assert.equal(dataset.rows.length, 196);
  assert.equal(dataset.width, 5);
  assert.equal(dataset.height, 5);
  assert.equal(dataset.fluxUnit, 'e-/s');
  assert.equal(dataset.timeSystem, 'TDB');
  assert.match(dataset.source.sha256Compressed, /^[a-f0-9]{64}$/);
  assert.equal(dataset.source.sourceRowRange[0], 80);
  assert.equal(dataset.source.sourceRowRange[1], 275);
});

test('the published page witness uses four event rows and thirty reference rows', () => {
  const summary = summarizeWindows(dataset, options);
  assert.equal(summary.status, 'ready');
  assert.equal(summary.eventCount, 4);
  assert.equal(summary.referenceCount, 30);
  assert.equal(summary.acceptedRows.length, 186);
  const result = analyzeAperture(summary, summary.pipelineIndices);
  assert.equal(result.pixelCount, 8);
  assert.ok(result.depth > 0.008 && result.depth < 0.01);
  assert.ok(result.loss > 0);
});
