import assert from 'node:assert/strict';
import test from 'node:test';
import { dataset } from '../public/manyrings/data.mjs';
import { inspectYear, validateDataset } from '../public/manyrings/engine.mjs';

function closeTo(actual, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
}

function fixture({ site: siteUpdates = {}, ...updates } = {}) {
  return {
    format: 'everone-manyrings',
    version: 1,
    site: {
      name: 'Fixture',
      locality: 'Test',
      code: 'TEST',
      species: 'PIPO',
      latitude: 34,
      longitude: -110,
      elevationMetres: 1_798,
      comparisonYear: 1930,
      previousYear: 1929,
      contributors: [{ id: 'A', before: 10, after: 20 }],
      chronology: [
        { year: 1929, index: 1, sampleCount: 1 },
        { year: 1930, index: 1.1, sampleCount: 1 }
      ],
      ...siteUpdates
    },
    note: 'A paired-year fixture.',
    sources: [{ label: 'Fixture source', href: 'https://example.test/data' }],
    ...updates
  };
}

test('validates and inspects the verified 1930 AZ523 reversal witness', () => {
  assert.equal(validateDataset(dataset), true);
  const result = inspectYear(dataset);

  assert.equal(result.year, 1930);
  assert.equal(result.previousYear, 1929);
  assert.equal(result.pairCount, 26);
  assert.equal(result.increasedCount, 12);
  assert.equal(result.decreasedCount, 14);
  assert.equal(result.unchangedCount, 0);
  assert.equal(result.unpairedCount, 0);
  closeTo(result.raw.beforeMeanMm, 1.0557692307692308);
  closeTo(result.raw.afterMeanMm, 1.0784615384615384);
  closeTo(result.raw.meanDeltaMm, 0.02269230769230757);
  closeTo(result.raw.meanRelativeChangePercent, 2.149362477231318);
  closeTo(result.raw.meanPercentChange, 0.9369090047, 1e-9);
  closeTo(result.raw.medianPercentChange, -1.7292899408, 1e-9);
  assert.deepEqual(result.chronology.before, { year: 1929, index: 1.209, sampleCount: 26 });
  assert.deepEqual(result.chronology.after, { year: 1930, index: 1.219, sampleCount: 26 });
  closeTo(result.chronology.relativeChangePercent, ((1.219 - 1.209) / 1.209) * 100);
});

test('calculates raw means and per-contributor percentages from the same fixed pairs', () => {
  const result = inspectYear(fixture({
    site: {
      contributors: [
        { id: 'growth', before: 10, after: 20 },
        { id: 'steady', before: 100, after: 100 },
        { id: 'zero-start', before: 0, after: 5 }
      ],
      chronology: [
        { year: 1929, index: 1, sampleCount: 3 },
        { year: 1930, index: 1.1, sampleCount: 3 }
      ]
    }
  }));

  assert.equal(result.pairCount, 3);
  assert.equal(result.unpairedCount, 0);
  assert.equal(result.increasedCount, 2);
  assert.equal(result.decreasedCount, 0);
  assert.equal(result.unchangedCount, 1);
  closeTo(result.raw.beforeMeanMm, 11 / 30);
  closeTo(result.raw.afterMeanMm, 5 / 12);
  closeTo(result.raw.meanDeltaMm, 1 / 20);
  closeTo(result.raw.meanRelativeChangePercent, (1 / 20) / (11 / 30) * 100);
  assert.equal(result.raw.meanPercentChange, 50);
  assert.equal(result.raw.medianPercentChange, 50);
  assert.deepEqual(result.rows[2], {
    id: 'zero-start', beforeUnits: 0, afterUnits: 5, deltaUnits: 5, percentChange: null
  });
});

test('returns null percentage summaries when every paired baseline is zero', () => {
  const result = inspectYear(fixture({
    site: {
      contributors: [{ id: 'zero-start', before: 0, after: 5 }],
      chronology: [
        { year: 1929, index: 0, sampleCount: 1 },
        { year: 1930, index: 1, sampleCount: 1 }
      ]
    }
  }));

  assert.equal(result.pairCount, 1);
  assert.equal(result.increasedCount, 1);
  assert.equal(result.raw.beforeMeanMm, 0);
  assert.equal(result.raw.afterMeanMm, 0.05);
  assert.equal(result.raw.meanRelativeChangePercent, null);
  assert.equal(result.raw.meanPercentChange, null);
  assert.equal(result.raw.medianPercentChange, null);
});

test('rejects malformed site metadata, units, source records, contributors and years', () => {
  assert.throws(() => validateDataset(fixture({ site: { latitude: 91 } })));
  assert.throws(() => validateDataset(fixture({ site: { comparisonYear: 1931 } })));
  assert.throws(() => validateDataset(fixture({ site: { contributors: [
    { id: 'duplicate', before: 10, after: 20 },
    { id: 'duplicate', before: 20, after: 30 }
  ] } })));
  assert.throws(() => validateDataset(fixture({ site: { contributors: [{ id: 'fraction', before: 1.5, after: 2 }] } })));
  assert.throws(() => validateDataset(fixture({ site: { contributors: [{ id: 'negative', before: -1, after: 2 }] } })));
  assert.throws(() => validateDataset(fixture({ site: { contributors: [{ id: 'stop-code', before: 999, after: 2 }] } })));
  assert.throws(() => validateDataset(fixture({ site: { contributors: [{ id: 'missing', before: 1, after: null }] } })));
  assert.throws(() => validateDataset(fixture({ site: { chronology: [
    { year: 1929, index: 1, sampleCount: 1 },
    { year: 1929, index: 1.1, sampleCount: 1 }
  ] } })));
  assert.throws(() => validateDataset(fixture({ sources: [] })));
  assert.throws(() => validateDataset(fixture({ sources: [{ label: 'missing link', href: '' }] })));
});

test('does not mutate the witness when a result chronology row is edited', () => {
  const result = inspectYear(dataset);
  const before = structuredClone(dataset.site.chronology);

  result.chronology.before.index = -10;

  assert.deepEqual(dataset.site.chronology, before);
});
