import assert from 'node:assert/strict';
import test from 'node:test';
import {compareThreadingImpact, createThreadingImpactHtml} from '../public/floatkeeper/threading-impact.mjs';

test('compares a one-shaft threading observation against every pick action', () => {
  const result = compareThreadingImpact({
    threading: [1, 2], effectiveLiftplan: [[1], [2], [1, 2], []], risingShed: true,
    column: 0, observedShafts: [2]
  });
  assert.deepEqual(result.expectedShafts, [1]);
  assert.deepEqual(result.observedShafts, [2]);
  assert.deepEqual(result.rows.map(row => [row.pick, row.before, row.after, row.changed]),
    [[1, 1, 0, true], [2, 0, 1, true], [3, 1, 1, false], [4, 0, 0, false]]);
  assert.equal(result.changedPicks, 2);
  assert.equal(result.changedCrossings, 2);
});

test('preserves sinking-shed semantics and creates a static escaped impact card', () => {
  const result = compareThreadingImpact({threading: [[1, 2], 3], effectiveLiftplan: [[1], [3]], risingShed: false,
    column: 0, observedShafts: [3]});
  assert.deepEqual(result.rows.map(row => [row.before, row.after]), [[0, 1], [1, 0]]);
  const html = createThreadingImpactHtml({sourceSha256: 'a'.repeat(64), columns: 2, rows: 2, result});
  assert.match(html, /单根经线影响核对卡/u);
  assert.match(html, /沉综：受动综片在经线下方/u);
  assert.match(html, /WIF SHA-256/u);
  assert.doesNotMatch(html, /Version=1.1|THREADING/u);
});

test('rejects malformed observed threading', () => {
  assert.throws(() => compareThreadingImpact({threading: [1], effectiveLiftplan: [[1]], risingShed: true,
    column: 0, observedShafts: []}), /现场观测/u);
  assert.throws(() => compareThreadingImpact({threading: [1], effectiveLiftplan: [[1]], risingShed: true,
    column: 2, observedShafts: [1]}), /column/u);
});

test('accepts an unused but declared high-numbered shaft from the WIF domain', () => {
  const result = compareThreadingImpact({threading: [1], effectiveLiftplan: [[1]], risingShed: true,
    column: 0, observedShafts: [4], shaftCount: 4});
  assert.deepEqual(result.observedShafts, [4]);
  assert.equal(result.changedPicks, 1);
});
