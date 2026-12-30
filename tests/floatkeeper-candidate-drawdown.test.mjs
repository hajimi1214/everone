import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import test from 'node:test';
import {createDrawdownPngDataUrl} from '../public/floatkeeper/candidate-drawdown.mjs';

function checksum(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}

test('exact PNG preserves every binary crossing and exposes only a script-free data URL', async () => {
  const model = {columns: 3, rows: 2, cells: Uint8Array.from([1, 0, 1, 0, 1, 0])};
  const dataUrl = await createDrawdownPngDataUrl(model);
  assert.match(dataUrl, /^data:image\/png;base64,iVBORw0KGgo/u);
  const bytes = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
  const chunks = [];
  let offset = 8;
  let width;
  let height;
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    const actualChecksum = bytes.readUInt32BE(offset + 8 + length);
    assert.equal(checksum(bytes.subarray(offset + 4, offset + 8 + length)), actualChecksum);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      assert.equal(body[8], 8);
      assert.equal(body[9], 6);
    } else if (type === 'IDAT') chunks.push(body);
    offset += 12 + length;
    if (type === 'IEND') break;
  }
  assert.equal(width, model.columns);
  assert.equal(height, model.rows);
  const pixels = inflateSync(Buffer.concat(chunks));
  for (let row = 0; row < model.rows; row += 1) {
    assert.equal(pixels[row * 13], 0);
    for (let column = 0; column < model.columns; column += 1) {
      const expected = model.cells[row * model.columns + column] === 1 ? [35, 51, 44, 255] : [241, 234, 219, 255];
      const actual = [...pixels.subarray(row * 13 + 1 + column * 4, row * 13 + 5 + column * 4)];
      assert.deepEqual(actual, expected);
    }
  }
});

test('PNG rendering rejects malformed or non-binary matrices', async () => {
  await assert.rejects(createDrawdownPngDataUrl({columns: 2, rows: 2, cells: [0, 1, 0]}), /完整二值/u);
  await assert.rejects(createDrawdownPngDataUrl({columns: 1, rows: 1, cells: [2]}), /完整二值/u);
});
