import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createActionNormalizationRecord, verifyActionNormalizationRecord, createActionNormalizationPackage,
  readActionNormalizationPackage} from '../public/floatkeeper/action-normalization-record.mjs';
import {readStoredEntries, zipStored} from '../public/floatkeeper/handoff-package.mjs';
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

test('normalization package round-trips the two WIFs, record, and manifest', async () => {
  const archive = await createActionNormalizationPackage({sourceWif, normalizedWif});
  const bundle = await readActionNormalizationPackage(archive);
  assert.equal(bundle.sourceWif, sourceWif);
  assert.equal(bundle.normalizedWif, normalizedWif);
  assert.equal(bundle.manifest.format, 'everone-floatkeeper-action-normalization-package');
  assert.equal(bundle.record.semantic.unchanged, true);
});

test('normalization package rejects a changed ZIP byte or manifest identity', async () => {
  const archive = await createActionNormalizationPackage({sourceWif, normalizedWif});
  const altered = Uint8Array.from(archive);
  altered[altered.length - 24] ^= 1;
  await assert.rejects(readActionNormalizationPackage(altered), /CRC32|manifest|指纹|文件名/u);
});

test('normalization package hashes raw BOM-bearing WIF bytes and rejects rewritten claims', async () => {
  const bomSource = '\ufeff' + sourceWif;
  const bomNormalized = normalizeExplicitEmptyActions(bomSource);
  const archive = await createActionNormalizationPackage({sourceWif: bomSource, normalizedWif: bomNormalized});
  const bundle = await readActionNormalizationPackage(archive);
  assert.equal(bundle.sourceWif, bomSource);
  assert.equal(bundle.normalizedWif, bomNormalized);

  const names = ['source.wif', 'normalized.wif', 'normalization.json', 'manifest.json'];
  const entries = readStoredEntries(archive, names, null, names.length);
  const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')));
  manifest.claims[0] = 'All downstream CAD applications were proven compatible.';
  const altered = zipStored([...names.slice(0, -1).map(name => [name, entries.get(name)]),
    ['manifest.json', new TextEncoder().encode(JSON.stringify(manifest) + '\n')]]);
  await assert.rejects(readActionNormalizationPackage(altered), /能力声明被改写/u);
});
