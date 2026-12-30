import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createActionNormalizationRecord, verifyActionNormalizationRecord} from '../public/floatkeeper/action-normalization-record.mjs';
import {normalizeExplicitEmptyActions} from '../public/floatkeeper/whole-wif.mjs';

const publishedWif = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
const sourceWif = publishedWif.replace(/(\[TREADLING\]\r?\n1=[^\r\n]*\r?\n)2=[^\r\n]*\r?\n/u, '$1');
const normalizedWif = normalizeExplicitEmptyActions(sourceWif);
assert.notEqual(sourceWif, publishedWif);
assert.notEqual(normalizedWif, sourceWif);

test('normalization record binds both WIF files and independently replays row-level semantics', async () => {
  const record = await createActionNormalizationRecord({sourceWif, normalizedWif});
  assert.deepEqual(record.sections.TREADLING.insertedRows, [2]);
  assert.deepEqual(record.sections.TREADLING.outputRows, [2]);
  assert.equal(record.semantic.unchanged, true);
  assert.doesNotMatch(JSON.stringify(record), /Version=1\.1|\[TREADLING\]/u);
  const replay = await verifyActionNormalizationRecord({record: JSON.stringify(record), sourceWif, normalizedWif});
  assert.equal(replay.verified, true);
  assert.deepEqual(replay.record, record);
});

test('normalization replay rejects a wrong source, wrong output and altered row evidence', async () => {
  const record = await createActionNormalizationRecord({sourceWif, normalizedWif});
  await assert.rejects(verifyActionNormalizationRecord({record, sourceWif: normalizedWif, normalizedWif}), /没有显式空值或缺失动作行/u);
  await assert.rejects(verifyActionNormalizationRecord({record, sourceWif, normalizedWif: sourceWif}), /重算的零动作副本/u);
  const altered = structuredClone(record);
  altered.sections.TREADLING.insertedRows = [3];
  await assert.rejects(verifyActionNormalizationRecord({record: altered, sourceWif, normalizedWif}), /指纹、补零行或重解析语义不符/u);
});

test('normalization record rejects unsupported fields and oversized input before replay', async () => {
  const record = await createActionNormalizationRecord({sourceWif, normalizedWif});
  const altered = {...record, unexpected: true};
  await assert.rejects(verifyActionNormalizationRecord({record: altered, sourceWif, normalizedWif}), /格式、版本或字段不符/u);
  await assert.rejects(verifyActionNormalizationRecord({record: ' '.repeat(1024 * 1024 + 1), sourceWif, normalizedWif}), /超过 1 MiB/u);
});
