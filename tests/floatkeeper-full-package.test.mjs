import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {createFullProjectPackage, readFullProjectPackage, MAX_FULL_PACKAGE_BYTES} from '../public/floatkeeper/full-package.mjs';

const options = {projectText: '{"说明":"补纬 🧵"}\r\n',
  sheetHtml: '<!doctype html><title>逐梭单</title><script>globalThis.importedFullSheetExecuted = true</script>'};

function checksum(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return (~value) >>> 0;
}

function inspect(archive) {
  const bytes = Buffer.from(archive);
  const end = bytes.length - 22;
  let central = bytes.readUInt32LE(end + 16);
  const entries = [];
  for (let index = 0; index < 3; index += 1) {
    const nameLength = bytes.readUInt16LE(central + 28);
    const local = bytes.readUInt32LE(central + 42);
    const size = bytes.readUInt32LE(central + 24);
    const dataStart = local + 30 + nameLength;
    entries.push({name: bytes.toString('utf8', central + 46, central + 46 + nameLength),
      central, local, dataStart, data: bytes.subarray(dataStart, dataStart + size)});
    central += 46 + nameLength;
  }
  return {bytes, entries};
}

function replaceEntry(archive, name, transform) {
  const {bytes, entries} = inspect(archive);
  const entry = entries.find(candidate => candidate.name === name);
  const replacement = Buffer.from(transform(entry.data));
  assert.equal(replacement.length, entry.data.length);
  replacement.copy(bytes, entry.dataStart);
  const crc = checksum(replacement);
  bytes.writeUInt32LE(crc, entry.local + 14);
  bytes.writeUInt32LE(crc, entry.central + 16);
  return bytes;
}

test('complete project ZIP preserves UTF-8 bytes with three fixed entries and independent checksums', async () => {
  const archive = await createFullProjectPackage(options);
  const {bytes, entries} = inspect(archive);
  assert.deepEqual(entries.map(entry => entry.name), ['project.json', 'pick-sheet.html', 'manifest.json']);
  for (const entry of entries) {
    assert.equal(bytes.readUInt32LE(entry.local + 14), checksum(entry.data));
    assert.equal(bytes.readUInt32LE(entry.central + 16), checksum(entry.data));
    assert.equal(bytes.readUInt16LE(entry.local + 8), 0);
  }
  const result = await readFullProjectPackage(archive);
  assert.equal(result.projectText, options.projectText);
  assert.equal(result.sheetHtml, options.sheetHtml);
  assert.equal(result.manifest.format, 'everone-floatkeeper-project-package');
  assert.equal(result.manifest.version, 1);
  for (const entry of entries.slice(0, 2)) {
    assert.deepEqual(result.manifest.files[entry.name], {bytes: entry.data.length,
      sha256: createHash('sha256').update(entry.data).digest('hex')});
  }
  assert.equal(globalThis.importedFullSheetExecuted, undefined);
  assert.deepEqual(await createFullProjectPackage(options), archive);
  assert.deepEqual(await readFullProjectPackage(new Blob([archive])), result);
  assert.deepEqual(await readFullProjectPackage(archive.buffer), result);
});

test('payload or manifest mismatch is rejected even when ZIP CRCs have been recomputed', async () => {
  const archive = await createFullProjectPackage(options);
  const changedPayload = replaceEntry(archive, 'project.json', data => {
    const changed = Buffer.from(data); changed[2] ^= 1; return changed;
  });
  await assert.rejects(readFullProjectPackage(changedPayload), /project[.]json.*校验失败/u);
  for (const change of [
    manifest => { manifest.files['project.json'].bytes += 1; },
    manifest => { manifest.files['pick-sheet.html'].sha256 = '0'.repeat(64); },
    manifest => { manifest.version = 2; }
  ]) {
    const changedManifest = replaceEntry(archive, 'manifest.json', data => {
      const manifest = JSON.parse(data); change(manifest); return JSON.stringify(manifest, null, 2) + '\n';
    });
    await assert.rejects(readFullProjectPackage(changedManifest), /校验失败|版本无效/u);
  }
});

test('corrupt data, mismatched local headers and compressed sizes are rejected', async () => {
  const archive = await createFullProjectPackage(options);
  const {entries} = inspect(archive);
  const entry = entries[0];
  const corrupt = Buffer.from(archive); corrupt[entry.dataStart] ^= 1;
  await assert.rejects(readFullProjectPackage(corrupt), /CRC32/u);
  const wrongLocal = Buffer.from(archive); wrongLocal.writeUInt16LE(8, entry.local + 8);
  await assert.rejects(readFullProjectPackage(wrongLocal), /元数据不一致/u);
  const wrongSize = Buffer.from(archive); wrongSize.writeUInt32LE(entry.data.length + 1, entry.central + 20);
  await assert.rejects(readFullProjectPackage(wrongSize), /字节数不符/u);
});

test('entry names, entry order and undeclared ZIP bytes are not silently accepted', async () => {
  const archive = await createFullProjectPackage(options);
  const {entries} = inspect(archive);
  const renamed = Buffer.from(archive);
  renamed[entries[0].local + 30] = 120; renamed[entries[0].central + 46] = 120;
  await assert.rejects(readFullProjectPackage(renamed), /文件名或顺序/u);
  const swapped = Buffer.from(archive);
  const first = entries[0].central; const second = entries[1].central; const third = entries[2].central;
  Buffer.concat([archive.subarray(second, third), archive.subarray(first, second)]).copy(swapped, first);
  await assert.rejects(readFullProjectPackage(swapped), /文件名或顺序/u);
  await assert.rejects(readFullProjectPackage(Buffer.concat([archive, Buffer.from([0])])), /ZIP/u);
});

test('file size limits and invalid payload types fail before reading or hashing oversized inputs', async () => {
  let read = false;
  await assert.rejects(readFullProjectPackage({size: MAX_FULL_PACKAGE_BYTES + 1,
    async arrayBuffer() { read = true; return new ArrayBuffer(0); }}), /32 MiB/u);
  assert.equal(read, false);
  await assert.rejects(createFullProjectPackage({...options, sheetHtml: 'x'.repeat(MAX_FULL_PACKAGE_BYTES + 1)}), /32 MiB/u);
  await assert.rejects(readFullProjectPackage({arrayBuffer: async () => []}), /ArrayBuffer/u);
  await assert.rejects(createFullProjectPackage({...options, projectText: null}), TypeError);
});

test('import owns its bytes across asynchronous digest checks', async () => {
  const archive = await createFullProjectPackage(options);
  const pending = readFullProjectPackage(archive);
  archive.fill(0);
  assert.equal((await pending).projectText, options.projectText);
});
