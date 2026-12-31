import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import test from 'node:test';
import {BITMAP_PNG_LIMITS, createBinaryBitmapPng} from '../public/floatkeeper/bitmap-png.mjs';

const signature = [137, 80, 78, 71, 13, 10, 26, 10];

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ crc >>> 1 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readGrayscalePng(bytes) {
  assert.deepEqual([...bytes.subarray(0, signature.length)], signature);
  const dataChunks = [];
  const chunks = [];
  let columns;
  let rows;
  let offset = signature.length;
  let ended = false;
  while (offset < bytes.length) {
    const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset);
    const name = new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset + 8 + length);
    assert.equal(crc32(bytes.subarray(offset + 4, offset + 8 + length)), expectedCrc, name + ' CRC');
    chunks.push(name);
    if (name === 'IHDR') {
      const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
      columns = header.getUint32(0);
      rows = header.getUint32(4);
      assert.deepEqual([...data.subarray(8, 13)], [8, 0, 0, 0, 0]);
    }
    if (name === 'IDAT') dataChunks.push(Buffer.from(data));
    offset += length + 12;
    if (name === 'IEND') { ended = true; break; }
  }
  assert.equal(ended, true);
  assert.equal(offset, bytes.length);
  assert.deepEqual(chunks, ['IHDR', 'IDAT', 'IEND']);
  const decoded = inflateSync(Buffer.concat(dataChunks));
  const cells = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    const start = row * (columns + 1);
    assert.equal(decoded[start], 0, 'scanline filter is lossless and fixed');
    for (let column = 0; column < columns; column += 1) {
      const value = decoded[start + column + 1];
      assert.ok(value === 0 || value === 255, 'PNG output has binary grayscale only');
      cells[row * columns + column] = value === 0 ? 1 : 0;
    }
  }
  return {columns, rows, cells};
}

test('AdaCAD-upload PNG preserves asymmetric binary preview as black 0 and white 255 crossings', () => {
  const png = createBinaryBitmapPng({columns: 3, rows: 2, cells: [1, 0, 1, 0, 1, 0]});
  const decoded = readGrayscalePng(png);
  assert.equal(decoded.columns, 3);
  assert.equal(decoded.rows, 2);
  assert.deepEqual([...decoded.cells], [1, 0, 1, 0, 1, 0]);
});

test('AdaCAD-upload PNGs above 65,535-byte scanline data cross DEFLATE blocks losslessly', () => {
  const columns = BITMAP_PNG_LIMITS.dimension;
  const rows = BITMAP_PNG_LIMITS.dimension;
  const cells = Uint8Array.from({length: columns * rows}, (_, index) => Number((index * 17 + Math.floor(index / columns)) % 11 < 5));
  const decoded = readGrayscalePng(createBinaryBitmapPng({columns, rows, cells}));
  assert.equal(decoded.columns, columns);
  assert.equal(decoded.rows, rows);
  assert.deepEqual(decoded.cells, cells);
});

test('AdaCAD-upload PNG rejects incomplete, non-binary, and oversized crossing grids', () => {
  assert.throws(() => createBinaryBitmapPng({columns: 0, rows: 2, cells: []}), RangeError);
  assert.throws(() => createBinaryBitmapPng({columns: 2, rows: 2, cells: [0, 1, 0]}), RangeError);
  assert.throws(() => createBinaryBitmapPng({columns: 2, rows: 1, cells: [0, 2]}), TypeError);
  assert.throws(() => createBinaryBitmapPng({columns: 1025, rows: 1, cells: []}), RangeError);
  assert.throws(() => createBinaryBitmapPng({columns: 1024, rows: 1024,
    cells: [0]}), RangeError);
});
