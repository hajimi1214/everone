import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import test from 'node:test';
import {createAdaCadRecoveryPackage, estimateAdaCadRecoveryPackageBytes,
  readAdaCadRecoveryPackage} from '../public/floatkeeper/adacad-recovery.mjs';
import {readStoredEntries, zipStored} from '../public/floatkeeper/handoff-package.mjs';

function decodePng(bytes, columns, rows) {
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [columns, rows]);
  const imageLength = bytes.readUInt32BE(33);
  const scanlines = inflateSync(bytes.subarray(41, 41 + imageLength));
  const cells = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    const offset = row * (columns + 1);
    assert.equal(scanlines[offset], 0);
    for (let column = 0; column < columns; column += 1) {
      cells[offset - row + column] = scanlines[offset + column + 1] === 0 ? 1 : 0;
    }
  }
  return cells;
}

test('AdaCAD filtered recovery package preserves each grid and verifies the SHA-256 manifest', async () => {
  const drafts = [
    {nodeId: 17, draftId: 17, name: 'seed / layer', columns: 3, rows: 2,
      cells: new Uint8Array([1, 0, 0, 0, 1, 1])},
    {nodeId: 25, draftId: 25, name: 'logo', columns: 2, rows: 3,
      cells: new Uint8Array([0, 1, 1, 0, 1, 0])}
  ];
  const estimate = estimateAdaCadRecoveryPackageBytes(drafts);
  const archive = await createAdaCadRecoveryPackage(drafts);
  assert.ok(archive.bytes.byteLength <= estimate);
  assert.equal(archive.count, 2);
  assert.equal(archive.totalCrossings, 12);
  const source = Buffer.from(archive.bytes);
  const manifestOffset = source.indexOf(Buffer.from('manifest.json'));
  assert.notEqual(manifestOffset, -1);
  const central = source.readUInt32LE(source.length - 22 + 16);
  const manifestCentral = source.indexOf(Buffer.from('manifest.json'), central) - 46;
  const manifestLength = source.readUInt32LE(manifestCentral + 24);
  const manifestLocal = source.readUInt32LE(manifestCentral + 42);
  const manifestStart = manifestLocal + 30 + source.readUInt16LE(manifestLocal + 26);
  const manifest = JSON.parse(source.toString('utf8', manifestStart, manifestStart + manifestLength));
  const entries = readStoredEntries(archive.bytes,
    ['README.txt', ...manifest.items.map(item => item.file), 'manifest.json'], null,
    manifest.items.length + 2);
  assert.equal(manifest.format, 'everday-adacad-saved-drawdowns');
  assert.equal(manifest.totalCrossings, 12);
  for (const [index, item] of manifest.items.entries()) {
    const bytes = entries.get(item.file);
    assert.equal(bytes.byteLength, item.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), item.sha256);
    assert.deepEqual(decodePng(Buffer.from(bytes), item.columns, item.rows), drafts[index].cells);
  }
  const reopened = await readAdaCadRecoveryPackage(archive.bytes);
  assert.deepEqual(reopened.recoverable.map(item => [item.nodeId, item.name, [...item.cells]]), [
    [17, 'seed / layer', [1, 0, 0, 0, 1, 1]], [25, 'logo', [0, 1, 1, 0, 1, 0]]
  ]);
  const editedPixel = new Uint8Array(entries.get(manifest.items[0].file));
  editedPixel[49] ^= 255;
  const changedPng = zipStored([...entries].map(([name, value]) =>
    [name, name === manifest.items[0].file ? editedPixel : value]));
  await assert.rejects(readAdaCadRecoveryPackage(changedPng), /SHA-256/u);
  assert.equal(Buffer.from(entries.get('README.txt')).toString().includes('不是来源签名'), true);
  assert.equal(entries.get('manifest.json').toString().includes('private WIF content'), false);

  const changed = new Uint8Array(archive.bytes);
  const png = manifest.items[0].file;
  const fileCentral = source.indexOf(Buffer.from(png), central) - 46;
  const fileLocal = source.readUInt32LE(fileCentral + 42);
  const pixelOffset = fileLocal + 30 + source.readUInt16LE(fileLocal + 26) + 41 + 8;
  changed[pixelOffset] ^= 1;
  assert.throws(() => readStoredEntries(changed,
    ['README.txt', ...manifest.items.map(item => item.file), 'manifest.json'], null,
    manifest.items.length + 2), /CRC32/u);
  await assert.rejects(readAdaCadRecoveryPackage(changed), /CRC32/u);
});

test('AdaCAD recovery package preflight bounds the complete filtered set before generating images', () => {
  const cells = new Uint8Array(1024 * 1024);
  const draft = {nodeId: 1, name: 'large', columns: 1024, rows: 1024, cells};
  assert.doesNotThrow(() => estimateAdaCadRecoveryPackageBytes([draft]));
  assert.throws(() => estimateAdaCadRecoveryPackageBytes(Array.from({length: 33}, () => draft)), /32 MiB/u);
  assert.throws(() => estimateAdaCadRecoveryPackageBytes([{...draft, cells: new Uint8Array([2])}]), /尺寸或二值/u);
  assert.throws(() => estimateAdaCadRecoveryPackageBytes([]), /1–4096/u);
});
