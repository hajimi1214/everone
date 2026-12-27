import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzeRuleFamily } from '../public/survivaltime/engine.mjs';

function modelFrom(values) {
  const start = Date.UTC(2023, 7, 29);
  return { unit: 'm', datum: 'MLLW', stepMinutes: 6, rows: values.map((millimetres, index) => ({ index, millimetres, timestamp: start + index * 360000, time: new Date(start + index * 360000).toISOString().slice(0, 16).replace('T', ' ') })) };
}

test('archived series has four surviving rules at one time, not 54 detections', async () => {
  const raw = JSON.parse(await readFile(new URL('../public/survivaltime/data/levels.json', import.meta.url), 'utf8'));
  const model = modelFrom(raw.data.map(row => Math.round(Number(row.v) * 1000)));
  const result = analyzeRuleFamily(model);
  assert.deepEqual(result.summary, { total: 54, detected: 4, notReached: 50, unsupported: 0, firstTimes: ['2023-08-30 12:48'] });
  assert.deepEqual(result.rules.filter(rule => rule.first).map(rule => rule.id), ['w1-s1-p0', 'w1-s2-p0', 'w1-s5-p3', 'w1-s10-p8']);
  assert.equal(model.rows[368].millimetres, 3257);
  for (const rule of result.rules) {
    const samples = [];
    for (let index = 0; index < model.rows.length; index += 1) {
      if (index % rule.stride !== rule.phase) continue;
      const neighbours = model.rows.filter(row => Math.abs(row.index - index) <= (rule.width - 1) / 2);
      if (neighbours.length === rule.width) samples.push({ index, sum: neighbours.reduce((sum, row) => sum + row.millimetres, 0) });
    }
    const first = samples.find(sample => sample.sum >= 3250 * rule.width);
    assert.equal(rule.sampleCount, samples.length);
    assert.equal(rule.first?.index ?? null, first?.index ?? null);
    assert.equal(rule.maximum.sumMillimetres, Math.max(...samples.map(sample => sample.sum)));
    assert.equal(rule.maximum.index % rule.stride, rule.phase);
    assert.deepEqual(rule.maximum.support, Array.from({ length: rule.width }, (_, offset) => rule.maximum.index - (rule.width - 1) / 2 + offset));
    if (rule.first) {
      const prefix = samples.filter(sample => sample.index < first.index);
      assert.equal(rule.prefixMaximum.sumMillimetres, Math.max(...prefix.map(sample => sample.sum)));
      assert.ok(rule.prefixMaximum.sumMillimetres < 3250 * rule.width);
      assert.equal(rule.previous.index, first.index - rule.stride);
    } else assert.ok(rule.maximum.sumMillimetres < 3250 * rule.width);
  }
  assert.equal(result.rules.find(rule => rule.id === 'w3-s1-p0').maximum.sumMillimetres, 9739);
});

test('whole-window support keeps the original sampling phase and exact integer comparison', () => {
  const result = analyzeRuleFamily(modelFrom([3249, 3250, 3251, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000]));
  const mean = result.rules.find(rule => rule.id === 'w3-s1-p0');
  assert.equal(mean.state, 'already-above-at-first-supported');
  assert.equal(mean.first.sumMillimetres, 9750);
  assert.equal(mean.first.divisor, 3);
  assert.equal(mean.previous, null);
  assert.equal(mean.prefixMaximum, null);
  assert.equal(result.summary.total, result.summary.detected + result.summary.notReached + result.summary.unsupported);
  const phased = result.rules.find(rule => rule.id === 'w7-s5-p0');
  assert.equal(phased.coverage.firstIndex, 5);
  assert.equal(phased.coverage.lastIndex, 5);
  assert.equal(phased.coverage.edgeExcluded, 6);
  assert.deepEqual(phased.maximum.support, [2, 3, 4, 5, 6, 7, 8]);
});

test('no supported samples is not a non-detection; results do not alter source rows', () => {
  const model = modelFrom([3249, 3249]);
  const original = structuredClone(model);
  const result = analyzeRuleFamily(model);
  assert.equal(result.rules.find(rule => rule.id === 'w7-s1-p0').state, 'no-supported-samples');
  assert.equal(result.rules.find(rule => rule.id === 'w1-s1-p0').state, 'not-reached');
  result.rules[0].maximum.support.push(99);
  assert.deepEqual(model, original);
});
