import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createHandoffReviewRecord, verifyHandoffReviewRecord,
  MAX_HANDOFF_REVIEW_RECORD_BYTES} from '../public/floatkeeper/handoff-record.mjs';
import {parseWholeWif, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

const currentWif = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
const floatProfile = {warpFace: 3, warpBack: 2, weftFace: 1, weftBack: 4};

function returnedDraft({solidLastPick = false} = {}) {
  const model = parseWholeWif(currentWif);
  const picks = model.treadling.map(action => [...action]);
  picks[0] = [2];
  if (solidLastPick) picks[picks.length - 1] = [1, 3];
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
  assert.ok(!Object.hasOwn(record.scope, 'floatProfile'));
  assert.ok(!Object.hasOwn(record.comparison, 'profileComparison'));
  assert.equal(record.comparison.colorComparison.status, 'incomplete');
  assert.deepEqual(record.comparison.colorComparison.counts.warp,
    {changed: 0, unknownCurrent: 48, unknownReturned: 48, known: 0});
  assert.equal(typeof record.identity.currentWifSha256, 'string');
  assert.doesNotMatch(JSON.stringify(record), /\[WIF\]|Source Program|pankratz|PRIVATE|https?:/iu);

  const verified = await verifyHandoffReviewRecord({currentWif, returnedWif, recordText: JSON.stringify(record)});
  assert.equal(verified.verified, true);
  assert.deepEqual(verified.record, record);
});

test('v4 只记录显式剖面的实扫证据，并与独立的全局 F 复算', async () => {
  const returnedWif = returnedDraft({solidLastPick: true});
  const record = await createHandoffReviewRecord({currentWif, returnedWif, floatLimit: 64, floatProfile});
  assert.equal(record.version, 4);
  assert.deepEqual(record.scope.floatProfile, floatProfile);
  assert.equal(record.comparison.floatComparison.returned.violationCount, 0);
  const profile = record.comparison.profileComparison;
  assert.deepEqual(profile.limits, floatProfile);
  assert.notEqual(profile.limits, record.scope.floatProfile);
  assert.deepEqual(profile.before.counts, {warpFace: 0, warpBack: 0, weftFace: 252, weftBack: 0});
  assert.deepEqual(profile.returned, {
    counts: {warpFace: 0, warpBack: 12, weftFace: 240, weftBack: 1},
    longest: {warpFace: 3, warpBack: 3, weftFace: 2, weftBack: 48}, violationCount: 253, penalty: 296,
    firstViolations: {warpFace: null, warpBack: {line: 1, start: 1, length: 3},
      weftFace: {line: 1, start: 4, length: 2}, weftBack: {line: 24, start: 1, length: 48}},
  });
  const recordText = JSON.stringify(record);
  assert.deepEqual(await verifyHandoffReviewRecord({currentWif, returnedWif, recordText}), {verified: true, record});
  await assert.rejects(verifyHandoffReviewRecord({currentWif, returnedWif: returnedWif + '\n; changed text\n', recordText}),
    /完整复算不一致/u);
});

test('v4 拒绝伪造或删除四类证据，旧版本不能携带未复算的剖面', async () => {
  const returnedWif = returnedDraft({solidLastPick: true});
  const record = await createHandoffReviewRecord({currentWif, returnedWif, floatLimit: 64, floatProfile});
  const verify = candidate => verifyHandoffReviewRecord({currentWif, returnedWif, recordText: JSON.stringify(candidate)});
  const mutations = [
    candidate => { candidate.scope.floatProfile.warpBack = 3; },
    candidate => { candidate.comparison.profileComparison.limits.weftBack = 5; },
    candidate => { candidate.comparison.profileComparison.before.counts.weftFace += 1; },
    candidate => { candidate.comparison.profileComparison.returned.longest.weftBack -= 1; },
    candidate => { candidate.comparison.profileComparison.returned.firstViolations.warpBack.start += 1; },
    candidate => { delete candidate.comparison.profileComparison.before.firstViolations.warpBack; },
    candidate => { delete candidate.comparison.profileComparison.returned; },
    candidate => { delete candidate.comparison.profileComparison; },
    candidate => { delete candidate.scope.floatProfile; },
    candidate => { candidate.version = 3; },
  ];
  for (const mutate of mutations) {
    const candidate = structuredClone(record);
    mutate(candidate);
    await assert.rejects(verify(candidate), /完整复算不一致/u);
  }
  const withoutThreshold = structuredClone(record);
  delete withoutThreshold.scope.floatProfile.weftBack;
  await assert.rejects(verify(withoutThreshold), /浮线阈值剖面/u);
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
