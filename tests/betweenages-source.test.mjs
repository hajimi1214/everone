import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseChronologySources } from '../public/betweenages/source.mjs';
import { analyzeChronology } from '../public/betweenages/engine.mjs';

const manifest = JSON.parse(await readFile(new URL('../public/betweenages/data.json', import.meta.url), 'utf8'));
const agesBytes = await readFile(new URL('../public/betweenages/data/ages.tsv', import.meta.url));
const eventsBytes = await readFile(new URL('../public/betweenages/data/events.tsv', import.meta.url));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('the real paired archive gives four reference events and complete two-to-seven witnesses', () => {
  const model = parseChronologySources({ ages: agesBytes, events: eventsBytes });
  const result = analyzeChronology(model, { start: 20, end: 25 });
  assert.equal(result.reference.count, 4);
  assert.deepEqual(result.minimum.members, ['T7', 'T8']);
  assert.deepEqual(result.maximum.members, ['T4', 'T5', 'T6 A', 'T6B', 'T7', 'T8', 'T9']);
  assert.deepEqual(result.feasibleCounts, [2, 3, 4, 5, 6, 7]);
  for (const witness of [result.minimum, result.maximum]) {
    assert.equal(witness.knots.length, 22);
    for (const control of model.controls) {
      const knot = witness.knots.find(row => row.depth === control.depth);
      assert.ok(knot.age >= control.lower && knot.age <= control.upper);
    }
    assert.ok(witness.knots.every((knot, index) => index === 0 || knot.age >= witness.knots[index - 1].age));
  }
});

test('PANGAEA source archives preserve their pinned UTF-8 byte counts, hashes and licences', () => {
  assert.equal(agesBytes.byteLength, manifest.datasets.ages.bytes);
  assert.equal(digest(agesBytes), manifest.datasets.ages.sha256);
  assert.equal(eventsBytes.byteLength, manifest.datasets.events.bytes);
  assert.equal(digest(eventsBytes), manifest.datasets.events.sha256);
  assert.equal(manifest.datasets.ages.dataPoints, 626);
  assert.equal(manifest.datasets.events.dataPoints, 80);
  assert.equal(manifest.license.identifier, 'CC-BY-3.0');
});

test('complete TSVs extract exactly ten measured 95.4% controls and twelve named core events', () => {
  const result = parseChronologySources({ ages: agesBytes, events: eventsBytes });
  assert.equal(result.core, 'GeoB7138-2');
  assert.deepEqual(result.controls.map(({ id, depth, lower, upper, reference, sourceRow }) =>
    ({ id, depth, lower, upper, reference, sourceRow })), [
    { id: 'ages.tsv:48', depth: 1.05, lower: 12.952, upper: 13.35, reference: 13.174, sourceRow: 48 },
    { id: 'ages.tsv:49', depth: 1.19, lower: 13.476, upper: 14.078, reference: 13.784, sourceRow: 49 },
    { id: 'ages.tsv:50', depth: 1.95, lower: 18.09, upper: 18.606, reference: 18.369, sourceRow: 50 },
    { id: 'ages.tsv:51', depth: 2.64, lower: 21.548, upper: 22.286, reference: 21.906, sourceRow: 51 },
    { id: 'ages.tsv:52', depth: 3.22, lower: 23.928, upper: 24.8, reference: 24.313, sourceRow: 52 },
    { id: 'ages.tsv:53', depth: 3.45, lower: 25.517, upper: 26.198, reference: 25.87, sourceRow: 53 },
    { id: 'ages.tsv:54', depth: 4.16, lower: 28.562, upper: 29.838, reference: 29.168, sourceRow: 54 },
    { id: 'ages.tsv:55', depth: 4.38, lower: 28.897, upper: 31.015, reference: 30.039, sourceRow: 55 },
    { id: 'ages.tsv:56', depth: 5.05, lower: 34.583, upper: 36.844, reference: 35.672, sourceRow: 56 },
    { id: 'ages.tsv:57', depth: 5.75, lower: 40.986, upper: 48.116, reference: 44.249, sourceRow: 57 },
  ]);
  assert.deepEqual(result.events.map(({ id, depth, sourceRow }) => ({ id, depth, sourceRow })), [
    { id: 'T1', depth: 1.18, sourceRow: 33 },
    { id: 'T2', depth: 1.675, sourceRow: 34 },
    { id: 'T3', depth: 1.865, sourceRow: 35 },
    { id: 'T4', depth: 2.1, sourceRow: 36 },
    { id: 'T5', depth: 2.22, sourceRow: 37 },
    { id: 'T6 A', depth: 2.53, sourceRow: 38 },
    { id: 'T6B', depth: 2.605, sourceRow: 39 },
    { id: 'T7', depth: 2.805, sourceRow: 40 },
    { id: 'T8', depth: 3.2, sourceRow: 41 },
    { id: 'T9', depth: 3.44, sourceRow: 42 },
    { id: 'T10', depth: 4.135, sourceRow: 43 },
    { id: 'T11', depth: 4.5, sourceRow: 44 },
  ]);
  assert.equal(result.calibration.curve, 'Marine13');
  assert.equal(result.calibration.software, 'CALIB 7.0');
  assert.equal(result.calibration.reservoirCorrection.deltaR, 61);
  assert.equal(result.calibration.reservoirCorrection.uncertainty, 50);
  assert.ok(result.calibration.sourceStatement.includes('Ingram and Southon (1996)'));
});

test('a malformed row outside the selected core and a missing selected event both fail closed', () => {
  const ageText = new TextDecoder('utf-8', { fatal: true }).decode(agesBytes);
  const ageLines = ageText.split('\n');
  const unrelatedFinalRow = ageLines.findIndex((line) => line.startsWith('SO161/5_113SL\t'));
  assert.ok(unrelatedFinalRow > 0);
  ageLines[unrelatedFinalRow] += '\textra-field';
  assert.throws(() => parseChronologySources({ ages: ageLines.join('\n'), events: eventsBytes }), /row width differs/);

  const eventLines = new TextDecoder('utf-8', { fatal: true }).decode(eventsBytes).split('\n');
  const t11Index = eventLines.indexOf('GeoB7138-2\t4.500\tT11\tx');
  assert.ok(t11Index > 0);
  const withoutT11 = eventLines.filter((_line, index) => index !== t11Index).join('\n');
  assert.notEqual(withoutT11, eventLines.join('\n'));
  assert.throws(() => parseChronologySources({ ages: agesBytes, events: withoutT11 }), /Expected 12 published event rows/);
});
