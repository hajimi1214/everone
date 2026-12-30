import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {createHandoffPackage, createHandoffReviewPackage, MAX_HANDOFF_BYTES, readHandoffPackage,
  readHandoffReviewPackage} from '../public/floatkeeper/handoff-package.mjs';
import {createHandoffReviewRecord} from '../public/floatkeeper/handoff-record.mjs';
import {createWifHandoffReview} from '../public/floatkeeper/handoff-review.mjs';
import {readFileSync} from 'node:fs';

const options = {
  currentWif: '\ufeff[WIF]\r\nVersion=1.1\r\n; 补纬 🧵\r\n[WEAVING]\r\nShafts=3\r\nRising Shed=true\r\n',
  sheetHtml: '\ufeff<!doctype html>\n<title>逐梭单 e\u0301 🧵</title><script>globalThis.floatkeeperImportedSheetExecuted = true</script>\n',
  risingShed: true
};

function checksum(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return (~value) >>> 0;
}

function inspectArchive(archive) {
  const bytes = Buffer.from(archive);
  const endOffset = bytes.length - 22;
  const centralStart = bytes.readUInt32LE(endOffset + 16);
  let centralOffset = centralStart;
  const entries = [];
  for (let index = 0; index < bytes.readUInt16LE(endOffset + 10); index += 1) {
    const nameLength = bytes.readUInt16LE(centralOffset + 28);
    const localOffset = bytes.readUInt32LE(centralOffset + 42);
    const size = bytes.readUInt32LE(centralOffset + 24);
    const dataStart = localOffset + 30 + nameLength;
    entries.push({name: bytes.toString('utf8', centralOffset + 46, centralOffset + 46 + nameLength),
      data: Buffer.from(bytes.subarray(dataStart, dataStart + size)), localOffset, centralOffset, dataStart, size});
    centralOffset += 46 + nameLength;
  }
  return {bytes, endOffset, centralStart, entries};
}

function packEntries(entries) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = Buffer.from(entry.data);
    const local = Buffer.alloc(30 + name.length);
    const central = Buffer.alloc(46 + name.length);
    local.writeUInt32LE(0x04034b50);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    for (const [offset, value] of [[4, 20], [6, 0x0800], [12, 0x0021], [26, name.length]]) {
      local.writeUInt16LE(value, offset);
      central.writeUInt16LE(value, offset + 2);
    }
    for (const [offset, value] of [[14, checksum(data)], [18, data.length], [22, data.length]]) {
      local.writeUInt32LE(value, offset);
      central.writeUInt32LE(value, offset + 2);
    }
    central.writeUInt32LE(localOffset, 42);
    name.copy(local, 30);
    name.copy(central, 46);
    localParts.push(local, data);
    centralParts.push(central);
    localOffset += local.length + data.length;
  }
  const directory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localParts, directory, end]);
}

function replaceEntry(archive, name, data) {
  return packEntries(inspectArchive(archive).entries.map(entry => entry.name === name ? {...entry, data} : entry));
}

function replaceManifest(archive, manifest) {
  return replaceEntry(archive, 'manifest.json', Buffer.from(JSON.stringify(manifest)));
}

function manifestOf(archive) {
  return JSON.parse(inspectArchive(archive).entries.find(entry => entry.name === 'manifest.json').data);
}

test('round trips legacy UTF-8 payloads exactly, preserving BOMs, line endings and inert HTML', async () => {
  const archive = await createHandoffPackage(options);
  const result = await readHandoffPackage(archive);
  assert.deepEqual(Object.keys(result).sort(), ['currentWif', 'floatLimit', 'manifest', 'risingShed', 'shaftOrder', 'sheetHtml']);
  assert.equal(result.currentWif, options.currentWif);
  assert.equal(result.sheetHtml, options.sheetHtml);
  assert.equal(globalThis.floatkeeperImportedSheetExecuted, undefined);
  assert.equal(result.risingShed, true);
  assert.equal(result.shaftOrder, null);
  assert.equal(result.floatLimit, undefined);
  assert.equal(Object.hasOwn(result.manifest, 'floatLimit'), false);
  assert.deepEqual(result.manifest, manifestOf(archive));
  assert.deepEqual(structuredClone(result), result);
  assert.deepEqual(await createHandoffPackage(result), archive);
  const empty = await readHandoffPackage(await createHandoffPackage({currentWif: '', sheetHtml: '', risingShed: false}));
  assert.equal(empty.currentWif, '');
  assert.equal(empty.sheetHtml, '');
  assert.equal(empty.risingShed, false);
});

test('round trips a complete two-WIF review package and rejects a changed payload', async () => {
  const currentWif = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  const returnedWif = currentWif.replace('[TREADLING]' + String.fromCharCode(10) + '1=1',
    '[TREADLING]' + String.fromCharCode(10) + '1=2');
  const order = [2, 1, 3, 4];
  const review = createWifHandoffReview(currentWif, returnedWif, 3, {returnedShaftOrder: order});
  const recordText = JSON.stringify(await createHandoffReviewRecord({currentWif, returnedWif, floatLimit: 3,
    returnedShaftOrder: order}), null, 2) + String.fromCharCode(10);
  const archive = await createHandoffReviewPackage({currentWif, returnedWif, reviewHtml: review.html,
    recordText, returnedShaftOrder: order});
  const result = await readHandoffReviewPackage(archive);
  assert.equal(result.currentWif, currentWif);
  assert.equal(result.returnedWif, returnedWif);
  assert.deepEqual(result.returnedShaftOrder, order);
  assert.equal(result.review.sameDimensions, true);
  assert.equal(result.review.html, review.html);
  const damaged = Buffer.from(archive);
  const returnedEntry = inspectArchive(archive).entries.find(entry => entry.name === 'returned.wif');
  damaged[returnedEntry.dataStart] ^= 1;
  await assert.rejects(readHandoffReviewPackage(damaged), /CRC32/u);
  const current = inspectArchive(archive);
  const reviewEntry = current.entries.find(entry => entry.name === 'review.html');
  const alteredHtml = Buffer.from(reviewEntry.data.toString().replace('组织相同', '织机适用'));
  const alteredReview = replaceEntry(archive, 'review.html', alteredHtml);
  const manifest = manifestOf(alteredReview);
  manifest.files['review.html'] = {bytes: alteredHtml.length, sha256: createHash('sha256').update(alteredHtml).digest('hex')};
  const changedReport = replaceManifest(alteredReview, manifest);
  await assert.rejects(readHandoffReviewPackage(changedReport), /HTML 与两份 WIF 重算报告不一致/u);
});

test('accepts ArrayBuffer, native Blob, Blob-like and Uint8Array subviews without retaining caller bytes', async () => {
  const archive = await createHandoffPackage(options);
  const padded = new Uint8Array(archive.length + 17);
  padded.set(archive, 9);
  for (const input of [archive.buffer, new Blob([archive]), {arrayBuffer: async () => archive.buffer},
    {size: archive.length, arrayBuffer: () => archive.buffer}, padded.subarray(9, 9 + archive.length)]) {
    const result = await readHandoffPackage(input);
    assert.equal(result.currentWif, options.currentWif);
    assert.equal(result.sheetHtml, options.sheetHtml);
  }
  for (const input of [archive.slice(), archive.slice().buffer]) {
    const pending = readHandoffPackage(input);
    (input instanceof Uint8Array ? input : new Uint8Array(input)).fill(0);
    assert.equal((await pending).currentWif, options.currentWif);
  }
});

test('returns detached shaft permutations, manifests and separate reads with sinking-shed declarations', async () => {
  const archive = await createHandoffPackage({...options, shaftOrder: [3, 1, 2], risingShed: false});
  const result = await readHandoffPackage(archive);
  const another = await readHandoffPackage(archive);
  assert.deepEqual(result.shaftOrder, [3, 1, 2]);
  assert.equal(result.risingShed, false);
  assert.notEqual(result.shaftOrder, result.manifest.shaftOrder);
  result.shaftOrder.reverse();
  assert.deepEqual(result.manifest.shaftOrder, [3, 1, 2]);
  result.manifest.shaftOrder.fill(1);
  result.manifest.files['current.wif'].bytes = 0;
  assert.deepEqual(another.shaftOrder, [3, 1, 2]);
  assert.deepEqual(another.manifest.shaftOrder, [3, 1, 2]);
  assert.equal((await readHandoffPackage(archive)).currentWif, options.currentWif);
});

test('round trips a detached treadle plan and rejects a generated-WIF hash conflict', async () => {
  const generatedWifSha256 = createHash('sha256').update(options.currentWif).digest('hex');
  const treadlePlan = {kind: 'fixed-threading-treadle-plan', version: 1, sourceWifSha256: 'a'.repeat(64),
    generatedWifSha256, maxTreadles: 8, maxPressed: 2, actualTreadles: 4};
  const result = await readHandoffPackage(await createHandoffPackage({...options, treadlePlan}));
  assert.deepEqual(result.treadlePlan, treadlePlan);
  assert.notEqual(result.treadlePlan, result.manifest.treadlePlan);
  result.treadlePlan.actualTreadles = 1;
  assert.equal(result.manifest.treadlePlan.actualTreadles, 4);
  assert.deepEqual((await readHandoffPackage(await createHandoffPackage({...options, treadlePlan}))).treadlePlan, treadlePlan);

  const archive = await createHandoffPackage({...options, treadlePlan});
  const manifest = manifestOf(archive);
  manifest.treadlePlan.generatedWifSha256 = 'b'.repeat(64);
  await assert.rejects(readHandoffPackage(replaceManifest(archive, manifest)), /current\.wif SHA-256/u);
});

test('optionally round trips floatLimit 1..64 without changing legacy version or omitted metadata', async () => {
  const legacy = await createHandoffPackage(options);
  assert.deepEqual(await createHandoffPackage({...options, floatLimit: undefined}), legacy);
  for (const floatLimit of [1, 3, 8, 64]) {
    const result = await readHandoffPackage(await createHandoffPackage({...options, floatLimit}));
    assert.equal(result.floatLimit, floatLimit);
    assert.equal(result.manifest.floatLimit, floatLimit);
    assert.equal(result.manifest.format, 'everone-floatkeeper-handoff');
    assert.equal(result.manifest.version, 1);
  }
  for (const floatLimit of [null, false, '3', 0, -1, 1.5, 65, NaN, Infinity]) {
    await assert.rejects(createHandoffPackage({...options, floatLimit}), /floatLimit/u);
    await assert.rejects(readHandoffPackage(replaceManifest(legacy, {...manifestOf(legacy), floatLimit})), /floatLimit/u);
  }
});

test('enforces 32 MiB before Blob-like reads and after obtaining actual bytes', async () => {
  assert.equal(MAX_HANDOFF_BYTES, 32 * 1024 * 1024);
  let reads = 0;
  await assert.rejects(readHandoffPackage({size: MAX_HANDOFF_BYTES + 1, arrayBuffer() { reads += 1; }}), /32 MiB/u);
  assert.equal(reads, 0);
  const oversized = new Uint8Array(MAX_HANDOFF_BYTES + 1);
  for (const input of [oversized, oversized.buffer, {arrayBuffer: async () => oversized.buffer},
    {size: 1, arrayBuffer: async () => oversized.buffer}]) {
    await assert.rejects(readHandoffPackage(input), /32 MiB/u);
  }
  await assert.rejects(readHandoffPackage(oversized.subarray(0, MAX_HANDOFF_BYTES)), /EOCD/u);
});

test('rejects unsupported inputs, invalid advertised sizes and invalid arrayBuffer results', async () => {
  for (const input of [undefined, null, '', 'PK', 3, [], {}, new DataView(new ArrayBuffer(22)),
    {arrayBuffer: true}, {arrayBuffer: async () => new Uint8Array(22)}, {arrayBuffer: () => null}]) {
    await assert.rejects(readHandoffPackage(input), TypeError);
  }
  for (const size of [-1, 1.5, Infinity, NaN, '22', null]) {
    await assert.rejects(readHandoffPackage({size, arrayBuffer() { assert.fail('invalid size must reject before reading'); }}), RangeError);
  }
  const failure = new Error('file read failed');
  await assert.rejects(readHandoffPackage({arrayBuffer: async () => { throw failure; }}), failure);
});

test('rejects truncation, appended or prepended data and malformed EOCD records', async () => {
  const archive = await createHandoffPackage(options);
  const {endOffset, entries} = inspectArchive(archive);
  const cutoffs = new Set([0, 1, 21, 22, archive.length - 1, ...entries.flatMap(entry =>
    [entry.localOffset, entry.localOffset + 29, entry.dataStart, entry.dataStart + entry.size - 1, entry.centralOffset + 45])]);
  for (const cutoff of cutoffs) await assert.rejects(readHandoffPackage(archive.subarray(0, cutoff)), undefined, 'cutoff ' + cutoff);
  for (const bytes of [Buffer.concat([archive, Buffer.from([0])]), Buffer.concat([Buffer.from([0]), archive])]) {
    await assert.rejects(readHandoffPackage(bytes));
  }
  for (const [offset, width, value] of [[0, 4, 0], [4, 2, 1], [6, 2, 1], [8, 2, 2], [10, 2, 4],
    [12, 4, 1], [16, 4, 0xffffffff], [20, 2, 1]]) {
    const bytes = Buffer.from(archive);
    bytes.writeUIntLE(value, endOffset + offset, width);
    await assert.rejects(readHandoffPackage(bytes), undefined, 'EOCD field ' + offset);
  }
});

test('rejects unsupported ZIP metadata and all mismatched local/central header fields', async () => {
  const archive = await createHandoffPackage(options);
  const {entries} = inspectArchive(archive);
  const {localOffset, centralOffset} = entries[0];
  const unsupported = [[0, 4, 0], [4, 2, 21], [6, 2, 21], [8, 2, 0], [8, 2, 0x0801],
    [8, 2, 0x0808], [10, 2, 8], [12, 2, 1], [14, 2, 0], [20, 4, 0xffffffff],
    [28, 2, 0xffff], [30, 2, 1], [32, 2, 1], [34, 2, 1], [36, 2, 1], [38, 4, 0x10], [42, 4, 1]];
  for (const [offset, width, value] of unsupported) {
    const bytes = Buffer.from(archive);
    bytes.writeUIntLE(value, centralOffset + offset, width);
    if ([6, 8, 10, 12, 14].includes(offset)) bytes.writeUIntLE(value, localOffset + offset - 2, width);
    await assert.rejects(readHandoffPackage(bytes), undefined, 'central field ' + offset);
  }
  for (const offset of [0, 4, 6, 8, 10, 12, 14, 18, 22, 26, 28, 30]) {
    const bytes = Buffer.from(archive);
    bytes[localOffset + offset] ^= 1;
    await assert.rejects(readHandoffPackage(bytes), undefined, 'local field ' + offset);
  }
  const overlap = Buffer.from(archive);
  overlap.writeUInt32LE(0, entries[1].centralOffset + 42);
  await assert.rejects(readHandoffPackage(overlap));
});

test('rejects unused local or central bytes even when the EOCD sizes are adjusted', async () => {
  const archive = await createHandoffPackage(options);
  const {bytes, centralStart, endOffset} = inspectArchive(archive);
  for (const insertion of [centralStart, endOffset]) {
    const changed = Buffer.concat([bytes.subarray(0, insertion), Buffer.from([0]), bytes.subarray(insertion)]);
    const field = insertion === centralStart ? 16 : 12;
    changed.writeUInt32LE(bytes.readUInt32LE(endOffset + field) + 1, endOffset + 1 + field);
    await assert.rejects(readHandoffPackage(changed), /未声明数据|目录长度/u);
  }
});

test('rejects missing, extra, duplicate, path-like and invalid UTF-8 entry names', async () => {
  const archive = await createHandoffPackage(options);
  const {entries} = inspectArchive(archive);
  for (const changed of [entries.slice(0, 2), [...entries, {name: 'extra.txt', data: Buffer.alloc(0)}],
    [entries[0], entries[0], entries[2]]]) await assert.rejects(readHandoffPackage(packEntries(changed)));
  for (const name of ['../current.wif', './current.wif', '/current.wif', 'C:\current.wif', 'folder\current.wif',
    'current.wif/', 'current.wif\0', 'CURRENT.WIF', 'other.wif', '\ufeffcurrent.wif', Buffer.from([0xff, 0xfe])]) {
    await assert.rejects(readHandoffPackage(packEntries([{...entries[0], name}, ...entries.slice(1)])), undefined, String(name));
  }
});

test('checks CRC32 for all three entries and SHA-256 after a payload is changed with a valid new CRC', async () => {
  const archive = await createHandoffPackage(options);
  for (const entry of inspectArchive(archive).entries) {
    const damaged = Buffer.from(archive);
    damaged[entry.dataStart] ^= 1;
    await assert.rejects(readHandoffPackage(damaged), /CRC32/u);
    if (entry.name === 'manifest.json') continue;
    entry.data[0] ^= 1;
    await assert.rejects(readHandoffPackage(replaceEntry(archive, entry.name, entry.data)), /SHA-256/u);
  }
});

test('rejects invalid manifest JSON, format, version and payload declarations', async () => {
  const archive = await createHandoffPackage(options);
  for (const data of [Buffer.from('{'), Buffer.from([0xff])]) {
    await assert.rejects(readHandoffPackage(replaceEntry(archive, 'manifest.json', data)));
  }
  for (const value of [null, [], true, 'manifest', {}, {...manifestOf(archive), format: 'other'},
    {...manifestOf(archive), version: 2}, {...manifestOf(archive), version: '1'}]) {
    await assert.rejects(readHandoffPackage(replaceManifest(archive, value)));
  }
  const mutations = [manifest => { delete manifest.files; }, manifest => { manifest.files = null; },
    manifest => { manifest.files = []; }, manifest => { delete manifest.files['pick-sheet.html']; },
    manifest => { manifest.files.extra = {}; }];
  for (const name of ['current.wif', 'pick-sheet.html']) {
    mutations.push(manifest => { manifest.files[name] = null; }, manifest => { manifest.files[name] = []; },
      manifest => { delete manifest.files[name].bytes; }, manifest => { manifest.files[name].bytes += 1; },
      manifest => { manifest.files[name].bytes = String(manifest.files[name].bytes); },
      manifest => { manifest.files[name].bytes = -1; }, manifest => { delete manifest.files[name].sha256; });
    for (const sha256 of ['0'.repeat(64), 'A'.repeat(64), '0'.repeat(63), 123, null]) {
      mutations.push(manifest => { manifest.files[name].sha256 = sha256; });
    }
  }
  for (const mutate of mutations) {
    const manifest = manifestOf(archive);
    mutate(manifest);
    await assert.rejects(readHandoffPackage(replaceManifest(archive, manifest)));
  }
});

test('rejects missing or invalid shed declarations and incomplete positive-integer permutations', async () => {
  const archive = await createHandoffPackage(options);
  for (const risingShed of [undefined, null, 0, 1, 'true', 'false', [], {}]) {
    await assert.rejects(readHandoffPackage(replaceManifest(archive, {...manifestOf(archive), risingShed})), /risingShed/u);
  }
  for (const shaftOrder of [undefined, [], {}, '1,2', 1, [0], [-1], [2], [1, 1], [1, 3], [2, 3], [1, 2, 4],
    [1.5], ['1'], [true], [null], [Number.MAX_SAFE_INTEGER + 1]]) {
    await assert.rejects(readHandoffPackage(replaceManifest(archive, {...manifestOf(archive), shaftOrder})), /shaftOrder/u);
  }
});

test('rejects invalid UTF-8 payloads even when byte counts, CRC32 and SHA-256 agree', async () => {
  const archive = await createHandoffPackage(options);
  for (const name of ['current.wif', 'pick-sheet.html']) {
    const data = Buffer.from([0xc3, 0x28]);
    const manifest = manifestOf(archive);
    manifest.files[name] = {bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
    await assert.rejects(readHandoffPackage(replaceManifest(replaceEntry(archive, name, data), manifest)), TypeError);
  }
});
