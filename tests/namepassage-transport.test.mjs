import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzePassage } from '../public/namepassage/engine.mjs';
import { createHandoffPacket, MAX_PACKET_BYTES, parseHandoffPacket, summarizeHandoffPacket, validateHandoffPacket } from '../public/namepassage/transport.mjs';

const receiverApp = await readFile(new URL('../public/namepassage/receiver.mjs', import.meta.url), 'utf8');
const receiverPage = await readFile(new URL('../public/namepassage/receiver.html', import.meta.url), 'utf8');

const source = { a: 'gödel', b: 'godél', profile: 'mark-strip', repairMode: 'widen' };

test('key-only packets physically exclude sources, stage history, repair evidence and source code points', () => {
  const packet = createHandoffPacket(source);
  assert.deepEqual(packet, { format: 'everone-name-passage', schemaVersion: 1, profile: 'mark-strip', mode: 'key-only', records: [{ id: 'A', searchKey: 'godel' }, { id: 'B', searchKey: 'godel' }] });
  const serialized = JSON.stringify(packet);
  for (const excluded of ['gödel', 'godél', 'sourceCopies', 'original', 'U+0308', 'U+0301', 'stages']) assert.ok(!serialized.includes(excluded));
  const summary = summarizeHandoffPacket(parseHandoffPacket(serialized));
  assert.equal(summary.receivedRecordCount, 2);
  assert.equal(summary.sameSearchKey, true);
  assert.equal(summary.sameOriginal, null);
  assert.equal(summary.missingOriginal, true);
  assert.deepEqual(summary.records.map((record) => record.original), [null, null]);
});

test('different source pairs can produce identical outgoing bytes, so the receiver cannot determine source distinctions', () => {
  const first = createHandoffPacket(source);
  const second = createHandoffPacket({ ...source, a: 'godel', b: 'godel' });
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(analyzePassage(source).collision.sameAtStage, 'strip-marks');
  assert.equal(analyzePassage({ ...source, a: 'godel', b: 'godel' }).collision.sameAtStage, 'source');
  assert.equal(summarizeHandoffPacket(first).sameOriginal, null);
});

test('carrying source values preserves both spellings without turning identical keys into one record', () => {
  const input = { ...source, repairMode: 'carry-original' };
  const packet = createHandoffPacket(input);
  const decoded = parseHandoffPacket(JSON.stringify(packet));
  const summary = summarizeHandoffPacket(decoded);
  assert.equal(summary.mode, 'carry-original');
  assert.equal(summary.sameSearchKey, true);
  assert.equal(summary.sameOriginal, false);
  assert.equal(summary.receivedRecordCount, 2);
  assert.deepEqual(summary.records.map((record) => record.displayValue), ['gödel', 'godél']);
  assert.deepEqual(input, { ...source, repairMode: 'carry-original' });
  packet.records[0].original = 'changed';
  assert.equal(input.a, source.a);
  decoded.records[0].original = 'changed';
  assert.equal(summary.records[0].original, source.a);
});

test('NFC-only handoff is a canonical-equivalence control, not accent stripping', () => {
  const packet = createHandoffPacket({ a: 'José', b: 'Jose\u0301', profile: 'nfc-control', repairMode: 'carry-original' });
  const summary = summarizeHandoffPacket(packet);
  assert.equal(summary.sameSearchKey, true);
  assert.equal(summary.sameOriginal, false);
  assert.equal(packet.records[0].original.normalize('NFC'), packet.records[1].original.normalize('NFC'));
  assert.deepEqual(summary.records.map((record) => record.searchKey), ['José', 'José']);
});

test('an inspection certificate is deliberately not a payload and key-only packages reject hidden originals', () => {
  assert.throws(() => validateHandoffPacket({ input: source, result: analyzePassage(source) }), /字段不符合/);
  const packet = createHandoffPacket(source);
  assert.throws(() => validateHandoffPacket({ ...packet, source }), /字段不符合/);
  assert.throws(() => validateHandoffPacket({ ...packet, records: [{ ...packet.records[0], original: 'hidden' }, packet.records[1]] }), /字段不符合/);
  assert.throws(() => validateHandoffPacket({ ...packet, records: [packet.records[0]] }), /两条/);
  assert.throws(() => validateHandoffPacket({ ...packet, records: [packet.records[0], packet.records[0]] }), /依次为 A、B/);
  assert.throws(() => validateHandoffPacket({ ...packet, schemaVersion: 2 }), /不支持/);
  assert.throws(() => validateHandoffPacket({ ...packet, profile: 'invented' }), /不支持/);
  const carried = createHandoffPacket({ ...source, repairMode: 'carry-original' });
  assert.throws(() => validateHandoffPacket({ ...carried, records: [{ id: 'A', searchKey: 'godel', original: 'gödel', unapproved: 'hidden' }, carried.records[1]] }), /字段不符合/);
  assert.throws(() => validateHandoffPacket({ ...carried, records: [{ id: 'A', searchKey: 'godel', original: 'gödel' }, { id: 'B', searchKey: 'godel' }] }), /字段不符合/);
});

test('carried sources and keys must be functionally consistent, without claiming source authenticity', () => {
  const packet = createHandoffPacket({ ...source, repairMode: 'carry-original' });
  assert.throws(() => validateHandoffPacket({ ...packet, records: [{ ...packet.records[0], searchKey: 'not-matching' }, packet.records[1]] }), /不一致/);
  const other = createHandoffPacket({ ...source, a: '<tag>', b: '另一个', repairMode: 'carry-original' });
  assert.equal(validateHandoffPacket(other).records[0].original, '<tag>');
  const keysOnly = createHandoffPacket(source);
  keysOnly.records[0].searchKey = 'a user supplied field';
  assert.equal(validateHandoffPacket(keysOnly).records[0].searchKey, 'a user supplied field');
});

test('file parsing rejects malformed, oversized and malformed-Unicode packets without side effects', () => {
  const packet = createHandoffPacket(source);
  const before = JSON.stringify(packet);
  assert.throws(() => parseHandoffPacket('{incomplete'), /有效 JSON/);
  assert.throws(() => parseHandoffPacket(' '.repeat(MAX_PACKET_BYTES + 1)), /128 KiB/);
  assert.throws(() => parseHandoffPacket('中'.repeat(MAX_PACKET_BYTES / 3 + 1)), /128 KiB/);
  assert.throws(() => validateHandoffPacket({ ...packet, records: [{ id: 'A', searchKey: '\uD800' }, packet.records[1]] }), /未配对/);
  assert.equal(JSON.stringify(packet), before);
});

test('receiver starts empty and keeps receipt import local with whole-packet replacement', () => {
  for (const id of ['packet-file', 'packet-message', 'packet-summary', 'received-records', 'packet-preview', 'packet-json']) assert.ok(receiverPage.includes('id="' + id + '"'));
  for (const phrase of ['type="file"', '此页没有源文本', '两条记录始终两条', '原文一栏明确为“未知”']) assert.ok(receiverPage.includes(phrase));
  for (const phrase of ["packetFile.addEventListener('change'", 'let latestRequest = 0', 'request !== latestRequest', 'prepareReceipt(packet)', 'packetSummary.replaceChildren(prepared.summaryContent)', 'packetJson.textContent = prepared.preview', '保留上一次成功结果及其包预览。']) assert.ok(receiverApp.includes(phrase), phrase);
  for (const forbidden of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'localStorage', 'sessionStorage', 'innerHTML']) assert.ok(!receiverApp.includes(forbidden));
  assert.ok(receiverPage.includes("connect-src 'none'"));
  assert.ok(!receiverPage.includes('href="https://'));
  assert.ok(!receiverPage.includes('src="https://'));
  assert.ok(!receiverPage.includes(' style='));
});
