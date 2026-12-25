import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { MARKER_IDS, analyzeSample, buildEvidence, summarizeRankAcrossSamples, validateCorpus } from '../public/samebottle/engine.mjs';

const dataBytes = await readFile(new URL('../public/samebottle/data.json', import.meta.url));
const corpus = JSON.parse(dataBytes);
validateCorpus(corpus);
const bottle = corpus.samples.find(sample => sample.sampleId === 'EX2301_D01_01W');

test('pinned source and extracted sample payload are self-consistent', () => {
  const fingerprint = createHash('sha256').update(JSON.stringify(corpus.samples)).digest('hex');

  assert.equal(corpus.source.version, '1.4');
  assert.equal(corpus.source.license, 'CC0-1.0');
  assert.match(corpus.source.sourceFiles.emlSha256, /^[a-f0-9]{64}$/);
  assert.equal(corpus.samples.length, 39);
  assert.equal(corpus.samplesSha256, fingerprint);
  assert.doesNotMatch(JSON.stringify(corpus), /organismQuantity|sampleSizeValue|DNA_sequence/);
  assert.ok(corpus.samples.every(sample => sample.sampleCollectionDevice === 'ROV'));
  assert.ok(corpus.samples.every(sample => sample.markers.map(marker => marker.markerId).join('|') === MARKER_IDS.join('|')));
  assert.ok(corpus.samples.every(sample => new Set(sample.markers.map(marker => marker.eventId)).size === 3));
});

test('one physical sample keeps three assay-specific archive IDs and exact name intersections', () => {
  const analysis = analyzeSample(bottle, 'Species');

  assert.equal(bottle.date, '2023-04-15T18:10:05Z');
  assert.equal(bottle.depthMeters, 558.1539917);
  assert.equal(bottle.extractedWaterVolume, '1 L');
  assert.equal(analysis.totalLabels, 101);
  assert.equal(analysis.sharedLabels, 4);
  assert.equal(analysis.exclusiveVisibleLabels, 97);
  assert.equal(analysis.sharedAcrossAll, 0);
});

test('omitting a marker only removes labels unique to that marker from view', () => {
  const without12S = analyzeSample(bottle, 'Species', ['18S', 'COI']);
  const without18S = analyzeSample(bottle, 'Species', ['12S', 'COI']);
  const withoutCOI = analyzeSample(bottle, 'Species', ['12S', '18S']);

  assert.deepEqual([without12S.visibleLabels, without12S.lostLabels], [95, 6]);
  assert.deepEqual([without18S.visibleLabels, without18S.lostLabels], [14, 87]);
  assert.deepEqual([withoutCOI.visibleLabels, withoutCOI.lostLabels], [97, 4]);
});

test('rank change alters exact label overlap across the 39 triple-marker samples', () => {
  const summaries = ['Species', 'Genus', 'Family', 'Order', 'Class'].map(rank => summarizeRankAcrossSamples(corpus, rank));

  assert.deepEqual(summaries.map(item => [item.labelSampleIncidences, item.sharedSampleLabelIncidences, item.tripleSampleLabelIncidences]), [
    [3449, 42, 0],
    [3189, 157, 0],
    [1906, 116, 2],
    [1263, 57, 0],
    [766, 119, 3]
  ]);
});

test('export is a detached label witness without read counts or sequence payloads', () => {
  const evidence = buildEvidence(corpus, bottle.sampleId, 'Species', ['18S', 'COI']);
  const serialized = JSON.stringify(evidence);

  assert.deepEqual(evidence.sample, {
    sampleId: bottle.sampleId,
    date: bottle.date,
    sampleCollectionDevice: 'ROV',
    extractedWaterVolume: '1 L',
    depthMeters: bottle.depthMeters,
    latitude: bottle.latitude,
    longitude: bottle.longitude
  });
  assert.deepEqual(evidence.markerEventIds, Object.fromEntries(bottle.markers.map(marker => [marker.markerId, marker.eventId])));
  assert.equal(evidence.result.visibleLabels, 95);
  assert.equal(evidence.result.lostLabels, 6);
  assert.doesNotMatch(serialized, /organismQuantity|sampleSizeValue|DNA_sequence|reads/i);
  assert.match(serialized, /not biological absence/);
  evidence.result.taxa[0].markers.push('test-only');
  assert.ok(!analyzeSample(bottle, 'Species', ['18S', 'COI']).taxa.some(taxon => taxon.markers.includes('test-only')));
});

test('invalid marker selections and unsupported ranks are rejected', () => {
  assert.throws(() => analyzeSample(bottle, 'Species', ['12S', '12S']), /Invalid active marker selection/);
  assert.throws(() => analyzeSample(bottle, 'Kingdom'), /Unsupported rank/);
  assert.throws(() => buildEvidence(corpus, 'unknown', 'Species', MARKER_IDS), /Unknown sample ID/);
});

test('page explains the narrow view and only requests same-origin data', async () => {
  const page = await readFile(new URL('../public/samebottle/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../public/samebottle/app.mjs', import.meta.url), 'utf8');
  const home = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

  assert.match(page, /同瓶/);
  assert.match(page, /消失的是输出标签，不是海里的生物/);
  assert.match(page, /不同标记与参考库不相同/);
  assert.match(page, /sampleSizeValue/);
  assert.match(home, /href="\.\/samebottle\/index\.html"/);
  assert.match(app, /fetch\('\.\/data\.json'/);
  assert.doesNotMatch(app, /fetch\(['"]https?:/);
});
