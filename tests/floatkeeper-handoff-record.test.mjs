import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createHandoffReviewRecord, verifyHandoffReviewRecord,
  MAX_HANDOFF_REVIEW_RECORD_BYTES} from '../public/floatkeeper/handoff-record.mjs';
import {parseWholeWif, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

const currentWif = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');

function returnedDraft() {
  const model = parseWholeWif(currentWif);
  const picks = model.treadling.map(action => [...action]);
  picks[0] = [2];
  return replaceTreadling(currentWif, picks);
}

test('builds a detached, source-bound round-trip record and verifies it against both WIFs', async () => {
  const returnedWif = returnedDraft();
  const record = await createHandoffReviewRecord({currentWif, returnedWif, floatLimit: 3});
  assert.equal(record.format, 'everone-floatkeeper-handoff-review');
  assert.equal(record.identity.columns, 48);
  assert.equal(record.identity.rows, 24);
  assert.equal(record.comparison.changedCells, 24);
  assert.equal(record.comparison.changedRows.length, 1);
  assert.equal(record.comparison.changedRows[0].row, 0);
  assert.equal(record.scope.floatLimit, 3);
  assert.equal(record.version, 3);
  assert.equal(record.comparison.colorComparison.status, 'incomplete');
  assert.deepEqual(record.comparison.colorComparison.counts.warp,
    {changed: 0, unknownCurrent: 48, unknownReturned: 48, known: 0});
  assert.equal(typeof record.identity.currentWifSha256, 'string');
  assert.doesNotMatch(JSON.stringify(record), /\[WIF\]|Source Program|pankratz|PRIVATE|https?:/iu);

  const verified = await verifyHandoffReviewRecord({currentWif, returnedWif, recordText: JSON.stringify(record)});
  assert.equal(verified.verified, true);
  assert.deepEqual(verified.record, record);
});

test('continues to verify legacy v1 records without claiming unavailable per-line evidence', async () => {
  const returnedWif = returnedDraft();
  const record = await createHandoffReviewRecord({currentWif, returnedWif, floatLimit: 3});
  record.version = 1;
  delete record.comparison.colorComparison;
  delete record.comparison.threadSettings;
  record.comparison.structure = record.comparison.structure.filter(item => item.id !== 'thread-settings');
  const verified = await verifyHandoffReviewRecord({currentWif, returnedWif, recordText: JSON.stringify(record)});
  assert.equal(verified.verified, true);
  assert.equal(verified.record.version, 3);
  assert.equal(verified.record.comparison.colorComparison.status, 'incomplete');
});

test('continues to verify legacy v2 records without omitting their original comparison fields', async () => {
  const returnedWif = returnedDraft();
  const record = await createHandoffReviewRecord({currentWif, returnedWif, floatLimit: 3});
  record.version = 2;
  delete record.comparison.threadSettings;
  record.comparison.structure = record.comparison.structure.filter(item => item.id !== 'thread-settings');
  const verified = await verifyHandoffReviewRecord({currentWif, returnedWif, recordText: JSON.stringify(record)});
  assert.equal(verified.verified, true);
  assert.equal(verified.record.version, 3);
  assert.ok(verified.record.comparison.threadSettings);
});

test('rejects a false metric, unknown field, mismatched WIF and oversized report', async () => {
  const returnedWif = returnedDraft();
  const record = await createHandoffReviewRecord({currentWif, returnedWif, floatLimit: 3});
  const falseMetric = structuredClone(record);
  falseMetric.comparison.changedCells += 1;
  await assert.rejects(verifyHandoffReviewRecord({currentWif, returnedWif,
    recordText: JSON.stringify(falseMetric)}), /完整复算不一致/u);
  await assert.rejects(verifyHandoffReviewRecord({currentWif, returnedWif: currentWif,
    recordText: JSON.stringify(record)}), /完整复算不一致/u);
  await assert.rejects(verifyHandoffReviewRecord({currentWif, returnedWif,
    recordText: JSON.stringify({...record, extra: 'unreviewed'})}), /完整复算不一致/u);
  await assert.rejects(verifyHandoffReviewRecord({currentWif, returnedWif,
    recordText: ' '.repeat(MAX_HANDOFF_REVIEW_RECORD_BYTES + 1)}), /1 MiB/u);
  await assert.rejects(verifyHandoffReviewRecord({currentWif: 'x'.repeat(8 * 1024 * 1024 + 1), returnedWif,
    recordText: JSON.stringify(record)}), /8 MiB/u);
});
