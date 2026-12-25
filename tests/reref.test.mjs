import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseReref, parseRerefVerified, REREF_SOURCE } from '../public/reref/edf.mjs';
import { compareReference, referenceSelections } from '../public/reref/analysis.mjs';

const sourceBytes = await readFile(new URL('../public/reref/data/S001R04.edf', import.meta.url));
const recording = await parseReref(sourceBytes);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const round = value => Number(value.toFixed(3));

function replaceText(bytes, offset, width, value) {
  bytes.set(new TextEncoder().encode(value.padEnd(width, ' ')), offset);
}

async function parseModified(bytes) {
  return parseReref(bytes, { expectedSource: { byteLength: bytes.length, sha256: digest(bytes) } });
}

test('the fixed EDF archive binds its exact bytes to 64 channels and 30 annotations', () => {
  assert.equal(sourceBytes.length, REREF_SOURCE.byteLength);
  assert.equal(digest(sourceBytes), REREF_SOURCE.sha256);
  assert.deepEqual(recording.sampling, { rateHz: 160, durationSeconds: 125, sampleCount: 20000, unit: 'uV' });
  assert.equal(recording.metadata.channels.length, 65);
  assert.equal(recording.metadata.c3Index >= 0, true);
  assert.equal(recording.metadata.c4Index >= 0, true);
  assert.equal(recording.signals.length, 64);
  assert.deepEqual(recording.signals[8], {
    label: 'C3',
    transducer: 'BCI2000',
    unit: 'uV',
    physicalMin: -8092,
    physicalMax: 8092,
    digitalMin: -8092,
    digitalMax: 8092,
    samplesPerRecord: 160,
    prefilter: 'HP:0Hz LP:0Hz N:0Hz'
  });
  assert.deepEqual(['T0', 'T1', 'T2'].map(type => recording.annotations.filter(event => event.type === type).length), [15, 8, 7]);
  assert.deepEqual(recording.annotations.slice(0, 3).map(event => [event.type, event.onsetSeconds, event.durationSeconds]), [['T0', 0, 4.2], ['T2', 4.2, 4.1], ['T0', 8.3, 4.2]]);
  assert.equal(recording.annotations.at(-1).endSeconds, 124.5);
  assert.equal(recording.header.headerBytes, 16896);
});

test('calibrated source samples and shared-reference subtraction preserve every bipolar sample', () => {
  assert.deepEqual(Array.from(recording.channels.C3.samples.slice(0, 3)), [4, -27, -71]);
  assert.deepEqual(Array.from(recording.channels.C4.samples.slice(0, 3)), [-8, -49, -61]);
  assert.deepEqual(Array.from(recording.referenceMean.slice(0, 3)), [-13.703125, -58.0625, -63.34375]);
  assert.deepEqual(Array.from(recording.bipolar.samples.slice(0, 3)), [12, 22, -10]);
  let worst = 0;
  for (let index = 0; index < 20000; index += 1) {
    assert.equal(recording.channels.C3.rereferenced[index], recording.channels.C3.samples[index] - recording.referenceMean[index]);
    worst = Math.max(worst, Math.abs(recording.channels.C3.rereferenced[index] - recording.channels.C4.rereferenced[index] - recording.bipolar.samples[index]));
  }
  assert.equal(worst, 0);
  assert.equal(recording.bipolarInvariant.maxAbsDifference, 0);
});

test('trimmed pooled windows reproduce amplitude changes without inventing contiguous samples', () => {
  const rest = compareReference(recording, 'rest');
  const imagery = compareReference(recording, 'imagery');
  assert.equal(rest.windows.length, 15);
  assert.equal(imagery.windows.length, 15);
  assert.equal(rest.sampleCount, 7680);
  assert.equal(imagery.sampleCount, 7440);
  assert.deepEqual(rest.windows[0], { startSample: 80, endSample: 592 });
  assert.ok(rest.windows[1].startSample > rest.windows[0].endSample);
  assert.deepEqual([rest.statistics.C3.sd, rest.statistics.rerefC3.sd, rest.statistics.C4.sd, rest.statistics.rerefC4.sd].map(round), [50.449, 20.063, 43.511, 20.094]);
  assert.deepEqual([imagery.statistics.C3.sd, imagery.statistics.rerefC3.sd, imagery.statistics.C4.sd, imagery.statistics.rerefC4.sd].map(round), [54.134, 18.9, 47.24, 18.223]);
  assert.deepEqual([rest.statistics.bipolarOriginal.sd, imagery.statistics.bipolarOriginal.sd].map(round), [29.049, 26.533]);
  assert.equal(rest.invariant.maximumAbsoluteDifference, 0);
  assert.equal(imagery.invariant.maximumAbsoluteDifference, 0);
  assert.equal(referenceSelections(recording).length, 32);
  const indices = rest.windows.flatMap(window => Array.from({ length: window.endSample - window.startSample }, (_, index) => window.startSample + index));
  const average = indices.reduce((total, index) => total + recording.channels.C3.samples[index], 0) / indices.length;
  const variance = indices.reduce((total, index) => total + (recording.channels.C3.samples[index] - average) ** 2, 0) / indices.length;
  assert.ok(Math.abs(rest.statistics.C3.sd - Math.sqrt(variance)) < 1e-10);
  assert.throws(() => compareReference(recording, 'not-an-event'), /未知/);
});

test('parse output carries raw event windows, descriptive statistics and invariant counts', () => {
  const first = recording.windows.find(window => window.type === 'T0' && window.onsetSeconds === 0);
  assert.ok(first);
  assert.deepEqual({
    startSample: first.startSample,
    endSample: first.endSample,
    sampleCount: first.sampleCount
  }, { startSample: 0, endSample: 672, sampleCount: 672 });
  assert.deepEqual(Object.keys(first.statistics).sort(), ['C3', 'C4', 'bipolarOriginal', 'bipolarReref', 'mean64', 'rerefC3', 'rerefC4'].sort());
  for (const statistics of Object.values(first.statistics)) {
    assert.ok(Number.isFinite(statistics.mean));
    assert.ok(Number.isFinite(statistics.sd));
    assert.ok(statistics.min <= statistics.max);
  }
  assert.deepEqual([
    first.statistics.C3.sd,
    first.statistics.rerefC3.sd,
    first.statistics.bipolarOriginal.sd,
    first.statistics.bipolarReref.sd
  ].map(round), [53.903, 17.6, 30.975, 30.975]);
  assert.equal(first.invariant.sampleCount, 672);
  assert.equal(first.invariant.maximumAbsoluteDifference, 0);
  assert.equal(recording.bipolarInvariant.sampleCount, recording.sampling.sampleCount);
  assert.equal(recording.bipolarInvariant.maximumAbsoluteDifference, 0);
});

test('source failures never become an apparently valid alternative EDF', async () => {
  assert.throws(() => parseReref(sourceBytes.subarray(0, sourceBytes.length - 1)), /length mismatch|截断/);
  const changed = new Uint8Array(sourceBytes);
  changed[changed.length - 500] ^= 1;
  await assert.rejects(parseRerefVerified(changed), /SHA-256|固定/);
  const invalid = new Uint8Array(sourceBytes);
  replaceText(invalid, 0, 8, '1');
  await assert.rejects(parseModified(invalid), /版本|version/);
  replaceText(invalid, 0, 8, '0');
  replaceText(invalid, 252, 4, '64');
  await assert.rejects(parseModified(invalid), /64 路|64 EEG/);
});

test('malformed TAL and inconsistent calibration fail after explicit test-source rebinding', async () => {
  const badAnnotation = new Uint8Array(sourceBytes);
  const annotationOffset = 16896 + 64 * 160 * 2;
  badAnnotation[annotationOffset + 1] = 'x'.charCodeAt(0);
  await assert.rejects(parseModified(badAnnotation), /标记|时钟|TAL|annotation/);
  const badCalibration = new Uint8Array(sourceBytes);
  const physicalMaximumOffset = 256 + 65 * (16 + 80 + 8 + 8);
  replaceText(badCalibration, physicalMaximumOffset, 8, '-999999');
  await assert.rejects(parseModified(badCalibration), /校准/);
});
