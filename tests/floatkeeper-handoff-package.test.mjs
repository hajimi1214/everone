import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {createHandoffPackage, readHandoffPackage, createReadingProgressPackage, readReadingProgressPackage,
  createThreadingRepairPackage, readThreadingRepairPackage, readTreadlePlan,
  createThreeWayMergePackage, readThreeWayMergePackage} from '../public/floatkeeper/handoff-package.mjs';
import {createReadingIdentity} from '../public/floatkeeper/reading-bookmark.mjs';
import {createReadingProgress, serializeReadingProgress} from '../public/floatkeeper/reading-progress.mjs';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';
import {createThreeWayMergeRecord} from '../public/floatkeeper/three-way-record.mjs';

const currentWif = '\ufeff[WIF]\r\nVersion=1.1\r\n; 补纬 🧵\r\n[WEAVING]\r\nShafts=3\r\nRising Shed=true\r\n';
const sheetHtml = '<!doctype html>\n<html lang="zh-CN"><meta charset="utf-8"><title>逐梭单</title>\n<p>✓ — 🧵 e\u0301</p></html>\n';
const options = {currentWif, sheetHtml, risingShed: true};

const previousThreadingWif = [
  '\ufeff[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
  'TIEUP=yes', 'TREADLING=yes', 'LIFTPLAN=yes', '[WEAVING]', 'Shafts=4', 'Treadles=4', 'Rising Shed=yes',
  '[WARP]', 'Threads=3', '[WEFT]', 'Threads=6', '[THREADING]', '1=1', '2=3,1', '3=3',
  '[TIEUP]', '1=1', '2=2', '3=3', '4=1', '[TREADLING]', '1=3', '2=0', '3=1', '4=3,1,2', '5=2', '6=3',
  '[LIFTPLAN]', '1=3', '2=0', '3=1', '4=3,1,2', '5=2', '6=3', '[NOTES]', '1=原稿备注'
].join('\r\n');
const currentThreadingWif = previousThreadingWif.replace('2=3,1', '2=3,2');

function mergeBranch(actions, note) {
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', '[WEAVING]', 'Shafts=2', 'Treadles=2',
    'Rising Shed=yes', '[WARP]', 'Threads=2', '[WEFT]', 'Threads=4', '[THREADING]', '1=1', '2=2',
    '[TIEUP]', '1=1', '2=2', '[TREADLING]', ...actions.map((action, row) => (row + 1) + '=' + action),
    '[NOTES]', '1=' + note, ''].join('\n');
}

async function threadingRepairProgress(source, completedThrough = 2, shaftOrder = [3, 1, 4, 2]) {
  const parsed = parseWholeWif(source);
  const identity = await createReadingIdentity(source, {
    columns: parsed.columns, rows: parsed.rows, shafts: parsed.shafts,
    risingShed: parsed.risingShed, machineOrder: shaftOrder
  });
  return serializeReadingProgress(createReadingProgress({wifSha256: identity.wifSha256,
    columns: identity.columns, rows: identity.rows, risingShed: identity.risingShed,
    shaftOrder: identity.shaftOrder}, completedThrough)) + '\n';
}

function replaceStoredEntryByte(archive, name, mutate) {
  const bytes = Buffer.from(archive);
  const endOffset = bytes.length - 22;
  const centralStart = bytes.readUInt32LE(endOffset + 16);
  const count = bytes.readUInt16LE(endOffset + 10);
  let centralOffset = centralStart;
  for (let index = 0; index < count; index += 1) {
    const nameLength = bytes.readUInt16LE(centralOffset + 28);
    const entryName = bytes.toString('utf8', centralOffset + 46, centralOffset + 46 + nameLength);
    const localOffset = bytes.readUInt32LE(centralOffset + 42);
    const size = bytes.readUInt32LE(centralOffset + 24);
    if (entryName === name) {
      const dataStart = localOffset + 30 + nameLength;
      const data = Buffer.from(bytes.subarray(dataStart, dataStart + size));
      mutate(data);
      assert.equal(data.length, size);
      const checksum = independentCrc32(data);
      bytes.writeUInt32LE(checksum, centralOffset + 16);
      bytes.writeUInt32LE(checksum, localOffset + 14);
      data.copy(bytes, dataStart);
      return bytes;
    }
    centralOffset += 46 + nameLength;
  }
  throw new Error('missing entry ' + name);
}

function independentCrc32(bytes) {
  let checksum = 0xffffffff;
  for (const byte of bytes) {
    checksum ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      checksum = (checksum & 1) ? 0xedb88320 ^ (checksum >>> 1) : checksum >>> 1;
    }
  }
  return (~checksum) >>> 0;
}

function parseArchive(archive) {
  assert.ok(archive instanceof Uint8Array);
  const bytes = Buffer.from(archive);
  const endOffset = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(endOffset), 0x06054b50);
  assert.equal(bytes.readUInt16LE(endOffset + 4), 0);
  assert.equal(bytes.readUInt16LE(endOffset + 6), 0);
  assert.equal(bytes.readUInt16LE(endOffset + 20), 0);
  const count = bytes.readUInt16LE(endOffset + 10);
  assert.ok(count === 3 || count === 4 || count === 5 || count === 6);
  assert.equal(bytes.readUInt16LE(endOffset + 8), count);
  const centralSize = bytes.readUInt32LE(endOffset + 12);
  const centralStart = bytes.readUInt32LE(endOffset + 16);
  assert.equal(centralStart + centralSize, endOffset);
  const files = new Map();
  let centralOffset = centralStart;
  let nextLocalOffset = 0;
  for (let index = 0; index < count; index += 1) {
    assert.equal(bytes.readUInt32LE(centralOffset), 0x02014b50);
    assert.equal(bytes.readUInt16LE(centralOffset + 4), 20);
    assert.equal(bytes.readUInt16LE(centralOffset + 6), 20);
    assert.equal(bytes.readUInt16LE(centralOffset + 8), 0x0800);
    assert.equal(bytes.readUInt16LE(centralOffset + 10), 0);
    assert.equal(bytes.readUInt16LE(centralOffset + 12), 0);
    assert.equal(bytes.readUInt16LE(centralOffset + 14), 0x0021);
    const checksum = bytes.readUInt32LE(centralOffset + 16);
    const size = bytes.readUInt32LE(centralOffset + 24);
    assert.equal(bytes.readUInt32LE(centralOffset + 20), size);
    const nameLength = bytes.readUInt16LE(centralOffset + 28);
    assert.equal(bytes.readUInt16LE(centralOffset + 30), 0);
    assert.equal(bytes.readUInt16LE(centralOffset + 32), 0);
    assert.equal(bytes.readUInt16LE(centralOffset + 34), 0);
    assert.equal(bytes.readUInt16LE(centralOffset + 36), 0);
    assert.equal(bytes.readUInt32LE(centralOffset + 38), 0);
    const localOffset = bytes.readUInt32LE(centralOffset + 42);
    assert.equal(localOffset, nextLocalOffset);
    const nameBytes = bytes.subarray(centralOffset + 46, centralOffset + 46 + nameLength);
    assert.equal(nameBytes.length, nameLength);
    const name = new TextDecoder('utf-8', {fatal: true}).decode(nameBytes);
    assert.equal(files.has(name), false);
    assert.equal(bytes.readUInt32LE(localOffset), 0x04034b50);
    assert.equal(bytes.readUInt16LE(localOffset + 4), bytes.readUInt16LE(centralOffset + 6));
    assert.equal(bytes.readUInt16LE(localOffset + 6), 0x0800);
    assert.equal(bytes.readUInt16LE(localOffset + 8), 0);
    assert.equal(bytes.readUInt16LE(localOffset + 10), 0);
    assert.equal(bytes.readUInt16LE(localOffset + 12), 0x0021);
    assert.equal(bytes.readUInt32LE(localOffset + 14), checksum);
    assert.equal(bytes.readUInt32LE(localOffset + 18), size);
    assert.equal(bytes.readUInt32LE(localOffset + 22), size);
    assert.equal(bytes.readUInt16LE(localOffset + 26), nameLength);
    assert.equal(bytes.readUInt16LE(localOffset + 28), 0);
    const dataStart = localOffset + 30 + nameLength;
    assert.deepEqual(bytes.subarray(localOffset + 30, dataStart), nameBytes);
    assert.ok(dataStart + size <= centralStart);
    const data = bytes.subarray(dataStart, dataStart + size);
    assert.equal(data.length, size);
    assert.equal(independentCrc32(data), checksum);
    files.set(name, {data, checksum});
    nextLocalOffset = dataStart + size;
    centralOffset += 46 + nameLength;
  }
  assert.equal(nextLocalOffset, centralStart);
  assert.equal(centralOffset, endOffset);
  return files;
}

function readManifest(files) {
  return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(files.get('manifest.json').data));
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

test('stores exactly three UTF-8 entries with complete ZIP headers, offsets and independent CRC32 checks', async () => {
  const archive = await createHandoffPackage(options);
  const files = parseArchive(archive);
  assert.deepEqual([...files.keys()], ['current.wif', 'pick-sheet.html', 'manifest.json']);
  assert.deepEqual(files.get('current.wif').data, Buffer.from(currentWif, 'utf8'));
  assert.deepEqual(files.get('pick-sheet.html').data, Buffer.from(sheetHtml, 'utf8'));
  const manifest = readManifest(files);
  assert.deepEqual(manifest, {
    format: 'everone-floatkeeper-handoff', version: 1,
    files: {
      'current.wif': {bytes: Buffer.byteLength(currentWif), sha256: sha256(Buffer.from(currentWif, 'utf8'))},
      'pick-sheet.html': {bytes: Buffer.byteLength(sheetHtml), sha256: sha256(Buffer.from(sheetHtml, 'utf8'))}
    },
    shaftOrder: null, risingShed: true,
    semantics: {
      shaftOrder: 'user-declared WIF shaft IDs from weaver side to back beam; null means undeclared',
      risingShed: 'true: listed shafts rise; false: listed shafts sink'
    }
  });
  for (const [name, metadata] of Object.entries(manifest.files)) {
    assert.match(metadata.sha256, /^[0-9a-f]{64}$/u);
    assert.equal(metadata.sha256, sha256(files.get(name).data));
  }
  assert.deepEqual(await createHandoffPackage(options), archive);
  const reopened = await readHandoffPackage(archive);
  assert.equal(reopened.currentWif, currentWif);
  assert.equal(reopened.sheetHtml, sheetHtml);
  assert.equal(reopened.heddleStockHtml, undefined);
});

test('reading progress package binds the WIF, progress record and both continuation sheets', async () => {
  const progressText = JSON.stringify({format: 'everone-floatkeeper-reading-progress', version: 1,
    identity: {wifSha256: 'a'.repeat(64), columns: 3, rows: 8, risingShed: true, shaftOrder: [3, 1, 2]},
    completedThrough: 3, nextPick: 3}) + String.fromCharCode(10);
  const remainingHtml = '<!doctype html><title>待织</title><p>第 4 梭</p>';
  const fullHtml = '<!doctype html><title>续织</title><p>第 1–8 梭</p>';
  const archive = await createReadingProgressPackage({currentWif, progressText, remainingHtml, fullHtml,
    shaftOrder: [3, 1, 2], risingShed: true, mode: 'treadles'});
  const files = parseArchive(archive);
  assert.deepEqual([...files.keys()], ['current.wif', 'reading-progress.json', 'reading-remaining.html', 'reading-continuation.html', 'manifest.json']);
  const reopened = await readReadingProgressPackage(archive);
  assert.equal(reopened.currentWif, currentWif);
  assert.equal(reopened.progressText, progressText);
  assert.equal(reopened.remainingHtml, remainingHtml);
  assert.equal(reopened.fullHtml, fullHtml);
  assert.deepEqual(reopened.shaftOrder, [3, 1, 2]);
  assert.equal(reopened.mode, 'treadles');
  await assert.rejects(createReadingProgressPackage({currentWif, progressText, remainingHtml, fullHtml,
    shaftOrder: [1, 1, 2], risingShed: true, mode: 'treadles'}), /置换/u);
  const forged = await createReadingProgressPackage({currentWif, progressText, remainingHtml, fullHtml,
    shaftOrder: [3, 1, 2], risingShed: true, mode: 'treadles'});
  assert.equal((await readReadingProgressPackage(forged)).manifest.mode, 'treadles');
});

test('threading repair package round trips its exact four entries and detached claims', async () => {
  const progressText = await threadingRepairProgress(previousThreadingWif);
  const archive = await createThreadingRepairPackage({previousWif: previousThreadingWif,
    currentWif: currentThreadingWif, progressText});
  const files = parseArchive(archive);
  assert.deepEqual([...files.keys()], ['previous.wif', 'current.wif', 'reading-progress.json', 'manifest.json']);
  const manifest = readManifest(files);
  assert.equal(manifest.format, 'everone-floatkeeper-threading-repair-package');
  assert.equal(manifest.version, 1);
  assert.deepEqual(Object.keys(manifest.files), ['previous.wif', 'current.wif', 'reading-progress.json']);
  for (const [name, metadata] of Object.entries(manifest.files)) {
    assert.deepEqual(metadata, {bytes: files.get(name).data.length, sha256: sha256(files.get(name).data)});
  }
  assert.ok(manifest.claims.every(claim => typeof claim === 'string'));
  assert.match(manifest.claims.join(' '), /does not prove physical repair/u);
  const reopened = await readThreadingRepairPackage(archive);
  assert.deepEqual(reopened, {previousWif: previousThreadingWif, currentWif: currentThreadingWif,
    progressText, manifest});
});

test('threading repair package rejects payload hash damage, malformed manifest and a changed completed prefix', async () => {
  const progressText = await threadingRepairProgress(previousThreadingWif);
  const archive = await createThreadingRepairPackage({previousWif: previousThreadingWif,
    currentWif: currentThreadingWif, progressText});
  const damaged = replaceStoredEntryByte(archive, 'current.wif', data => { data[0] ^= 1; });
  await assert.rejects(readThreadingRepairPackage(damaged), /字节校验/u);

  const malformedManifest = replaceStoredEntryByte(archive, 'manifest.json', data => {
    const changed = data.toString('utf8').replace('"version": 1', '"version": 2');
    assert.notEqual(changed, data.toString('utf8'));
    data.set(Buffer.from(changed));
  });
  await assert.rejects(readThreadingRepairPackage(malformedManifest), /manifest.*格式或版本/u);

  const wrongPrefix = await threadingRepairProgress(previousThreadingWif, 3);
  await assert.rejects(createThreadingRepairPackage({previousWif: previousThreadingWif,
    currentWif: currentThreadingWif, progressText: wrongPrefix}), /第 3 梭.*第 2 根经线交点发生变化/u);
});

test('Megado handoff stores the requested WIF basename and binds both worksheets', async () => {
  const stockHtml = '<!doctype html><title>现场清点</title><p>明确警告：非机台认证。</p>';
  const megadoFilename = 'Pankratz01.wif';
  const megadoOptions = {...options, heddleStockHtml: stockHtml, megadoFilename};
  const archive = await createHandoffPackage(megadoOptions);
  const files = parseArchive(archive);
  assert.deepEqual([...files.keys()], [megadoFilename, 'pick-sheet.html', 'heddle-stock.html', 'manifest.json']);
  assert.deepEqual(files.get(megadoFilename).data, Buffer.from(currentWif));
  assert.equal(files.get('heddle-stock.html').data.toString('utf8'), stockHtml);
  const manifest = readManifest(files);
  assert.equal(manifest.megadoFilename, megadoFilename);
  assert.deepEqual(manifest.files['heddle-stock.html'], {
    bytes: Buffer.byteLength(stockHtml), sha256: sha256(Buffer.from(stockHtml, 'utf8'))
  });
  const reopened = await readHandoffPackage(archive);
  assert.equal(reopened.currentWif, currentWif);
  assert.equal(reopened.sheetHtml, sheetHtml);
  assert.equal(reopened.heddleStockHtml, stockHtml);
  assert.deepEqual(reopened.manifest, manifest);
  await assert.rejects(createHandoffPackage({...megadoOptions, megadoFilename: '../Pankratz01.wif'}), /Megado/u);
  await assert.rejects(createHandoffPackage({...megadoOptions, shaftOrder: [1, 2, 3]}), /Megado/u);
  await assert.rejects(createHandoffPackage({...megadoOptions, heddleStockHtml: null}), /Megado/u);
});

test('Megado bundle binds its segmented threading check while reopening prior Megado packages', async () => {
  const megadoFilename = 'Pankratz01.wif';
  const older = await createHandoffPackage({...options, heddleStockHtml: '<p>原四文件包。</p>', megadoFilename});
  const oldBundle = await readHandoffPackage(older);
  assert.equal(oldBundle.threadingHtml, undefined);
  const threadingHtml = '<!doctype html><title>第 1–12 根经线</title><p>SHA 逐字节标识。</p>';
  const archive = await createHandoffPackage({...options, heddleStockHtml: '<p>综丝清点。</p>', threadingHtml, megadoFilename});
  const files = parseArchive(archive);
  assert.deepEqual([...files.keys()], [megadoFilename, 'pick-sheet.html', 'heddle-stock.html', 'threading-check.html', 'manifest.json']);
  const manifest = readManifest(files);
  assert.deepEqual(manifest.files['threading-check.html'], {
    bytes: Buffer.byteLength(threadingHtml), sha256: sha256(Buffer.from(threadingHtml))
  });
  const reopened = await readHandoffPackage(archive);
  assert.equal(reopened.threadingHtml, threadingHtml);
  assert.equal(reopened.heddleStockHtml, '<p>综丝清点。</p>');
  assert.deepEqual(reopened.manifest, manifest);
  await assert.rejects(createHandoffPackage({...options, threadingHtml, megadoFilename}), /Megado/u);
  await assert.rejects(createHandoffPackage({...options, heddleStockHtml: '<p>库存</p>', megadoFilename,
    threadingHtml: 1}), /threadingHtml/u);
});

test('Megado bundle can carry the optional warp winding worksheet and still rejects mismatched declarations', async () => {
  const megadoFilename = 'Pankratz01.wif';
  const warpWindingHtml = '<!doctype html><title>整经</title><p>绑定目标 WIF 文本 SHA。</p>';
  const archive = await createHandoffPackage({...options, heddleStockHtml: '<p>库存</p>',
    threadingHtml: '<p>穿综</p>', warpWindingHtml, megadoFilename});
  const files = parseArchive(archive);
  assert.deepEqual([...files.keys()], [megadoFilename, 'pick-sheet.html', 'heddle-stock.html', 'threading-check.html', 'warp-winding.html', 'manifest.json']);
  const manifest = readManifest(files);
  assert.deepEqual(manifest.files['warp-winding.html'], {
    bytes: Buffer.byteLength(warpWindingHtml), sha256: sha256(Buffer.from(warpWindingHtml))
  });
  const reopened = await readHandoffPackage(archive);
  assert.equal(reopened.warpWindingHtml, warpWindingHtml);
  assert.deepEqual(reopened.manifest, manifest);
  await assert.rejects(createHandoffPackage({...options, warpWindingHtml, megadoFilename}), /Megado/u);
});

test('retains a detached user-declared permutation and sinking-shed semantics', async () => {
  const shaftOrder = [3, 1, 2];
  const pending = createHandoffPackage({...options, shaftOrder, risingShed: false});
  assert.deepEqual(shaftOrder, [3, 1, 2]);
  shaftOrder.reverse();
  const files = parseArchive(await pending);
  const manifest = readManifest(files);
  assert.deepEqual(manifest.shaftOrder, [3, 1, 2]);
  assert.equal(manifest.risingShed, false);
  assert.match(manifest.semantics.shaftOrder, /user-declared.*weaver side to back beam/u);
  assert.match(manifest.semantics.risingShed, /false: listed shafts sink/u);
  assert.deepEqual(files.get('current.wif').data, Buffer.from(currentWif));
  assert.deepEqual(files.get('pick-sheet.html').data, Buffer.from(sheetHtml));
  const single = readManifest(parseArchive(await createHandoffPackage({...options, shaftOrder: [1]})));
  assert.deepEqual(single.shaftOrder, [1]);
});

test('three-way merge ZIP binds all three inputs, exact replayed candidate and audit record', async () => {
  const baseWif = mergeBranch(['1', '2', '1', '2'], 'base');
  const localWif = mergeBranch(['2', '2', '1', '2'], 'local');
  const returnedWif = mergeBranch(['0', '2', '1', '1'], 'returned');
  const {record} = await createThreeWayMergeRecord({baseWif, localWif, returnedWif,
    returnedConflictRows: [0], lockedPicks: [3]});
  const recordText = JSON.stringify(record, null, 2) + '\n';
  const archive = await createThreeWayMergePackage({baseWif, localWif, returnedWif, recordText});
  const reopened = await readThreeWayMergePackage(archive);
  assert.equal(reopened.baseWif, baseWif);
  assert.equal(reopened.localWif, localWif);
  assert.equal(reopened.returnedWif, returnedWif);
  assert.equal(reopened.record.candidate.sha256, record.candidate.sha256);
  assert.deepEqual(parseWholeWif(reopened.mergedWif).treadling[0], []);
  assert.equal(reopened.manifest.files['merged.wif'].bytes, Buffer.byteLength(reopened.mergedWif));
  assert.equal(reopened.manifest.files['record.json'].sha256, sha256(Buffer.from(recordText)));
  const altered = replaceStoredEntryByte(archive, 'merged.wif', bytes => { bytes[bytes.length - 1] ^= 1; });
  await assert.rejects(readThreeWayMergePackage(altered), /SHA-256|重放/u);
  const alteredRecord = structuredClone(record);
  alteredRecord.metrics.merged.violationCount += 1;
  const wrongRecord = JSON.stringify(alteredRecord);
  await assert.rejects(createThreeWayMergePackage({baseWif, localWif, returnedWif, recordText: wrongRecord}), /复算不一致/u);
});

test('matches published CRC32 and SHA-256 vectors and accepts empty string payloads', async () => {
  const files = parseArchive(await createHandoffPackage({currentWif: '123456789', sheetHtml: '', risingShed: true, shaftOrder: null}));
  assert.equal(files.get('current.wif').checksum, 0xcbf43926);
  assert.equal(files.get('pick-sheet.html').checksum, 0);
  assert.equal(files.get('pick-sheet.html').data.length, 0);
  assert.deepEqual(readManifest(files).files, {
    'current.wif': {bytes: 9, sha256: '15e2b0d3c33891ebb0f1ef609ec419420c20e320ce94c65fbc8c3312448eb225'},
    'pick-sheet.html': {bytes: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'}
  });
});

test('only serializes approved metadata and preserves payload notes solely in their exact payload', async () => {
  const source = currentWif + '[TEXT]\r\nAuthor=PAYLOAD_AUTHOR\r\n[NOTES]\r\n1=PAYLOAD_NOTE\r\n';
  const files = parseArchive(await createHandoffPackage({
    ...options, currentWif: source, filename: 'PRIVATE_FILENAME.wif', author: 'PRIVATE_AUTHOR', sourceNotes: 'PRIVATE_NOTES'
  }));
  assert.deepEqual(files.get('current.wif').data, Buffer.from(source));
  assert.doesNotMatch(files.get('manifest.json').data.toString('utf8'), /PRIVATE_|PAYLOAD_|filename|author|notes/iu);
  assert.equal(readManifest(files).files['current.wif'].sha256, sha256(Buffer.from(source)));
});

test('adds only a detached fixed-threading treadle plan and rejects invalid constraints or WIF hashes', async () => {
  const plan = {kind: 'fixed-threading-treadle-plan', version: 1, sourceWifSha256: '1'.repeat(64),
    generatedWifSha256: sha256(Buffer.from(currentWif)), maxTreadles: 4, maxPressed: 2, actualTreadles: 3};
  const expected = {...plan};
  const pending = createHandoffPackage({...options, treadlePlan: plan});
  plan.actualTreadles = 4;
  const archive = await pending;
  assert.deepEqual(readManifest(parseArchive(archive)).treadlePlan, expected);
  assert.deepEqual(readManifest(parseArchive(await createHandoffPackage(options))),
    readManifest(parseArchive(await createHandoffPackage({...options, treadlePlan: undefined}))));
  assert.deepEqual(readTreadlePlan({...expected, maxTreadles: 64, actualTreadles: 64}, expected.generatedWifSha256),
    {...expected, maxTreadles: 64, actualTreadles: 64});

  for (const invalid of [
    {...expected, extra: true}, {...expected, maxTreadles: 0}, {...expected, maxTreadles: 65},
    {...expected, maxTreadles: 1.5}, {...expected, maxPressed: 0}, {...expected, actualTreadles: 0},
    {...expected, actualTreadles: 5}, {...expected, sourceWifSha256: 'A'.repeat(64)},
    {...expected, generatedWifSha256: '0'.repeat(64)},
    Object.fromEntries(Object.entries(expected).filter(([key]) => key !== 'maxPressed'))
  ]) {
    assert.throws(() => readTreadlePlan(invalid, sha256(Buffer.from(currentWif))));
    await assert.rejects(createHandoffPackage({...options, treadlePlan: invalid}));
  }
  await assert.rejects(createHandoffPackage({...options, treadlePlan: {...expected, generatedWifSha256: '0'.repeat(64)}}),
    /current\.wif SHA-256/u);
});

test('rejects missing or non-string payloads and non-boolean shed declarations', async () => {
  await assert.rejects(createHandoffPackage(), TypeError);
  await assert.rejects(createHandoffPackage(null), TypeError);
  for (const field of ['currentWif', 'sheetHtml']) {
    for (const value of [undefined, null, true, false, 0, 42, {}, [], new String('text'), new Uint8Array([65])]) {
      await assert.rejects(createHandoffPackage({...options, [field]: value}), TypeError);
    }
  }
  for (const risingShed of [undefined, null, 0, 1, 'true', 'false', {}, [], new Boolean(true)]) {
    await assert.rejects(createHandoffPackage({...options, risingShed}), TypeError);
  }
});

test('rejects empty, incomplete, repeated, sparse or non-integer shaft permutations', async () => {
  const invalidOrders = [
    [], '1,2', 1, true, {}, {0: 1, length: 1}, new Uint8Array([1, 2]),
    [0], [-1], [2], [1, 1], [1, 3], [2, 3], [1, 2, 4], [1.5], ['1'], [true], [null], [undefined],
    [NaN], [Infinity], [Number.MAX_SAFE_INTEGER + 1], new Array(2), [1, , 3]
  ];
  for (const shaftOrder of invalidOrders) {
    await assert.rejects(createHandoffPackage({...options, shaftOrder}), {name: /^(TypeError|RangeError)$/u});
  }
  let getterCalls = 0;
  const accessorOrder = [1];
  Object.defineProperty(accessorOrder, '0', {get() { getterCalls += 1; return 1; }});
  await assert.rejects(createHandoffPackage({...options, shaftOrder: accessorOrder}), TypeError);
  assert.equal(getterCalls, 0);
});
