const pngSignature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const crcTable = Uint32Array.from({length: 256}, (_unused, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value >>> 0;
});

const warpRaised = Uint8Array.of(35, 51, 44, 255);
const weftRaised = Uint8Array.of(241, 234, 219, 255);

function crc32(bytes) {
  let checksum = 0xffffffff;
  for (const byte of bytes) checksum = (checksum >>> 8) ^ crcTable[(checksum ^ byte) & 0xff];
  return (checksum ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = new TextEncoder().encode(type);
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length, false);
  bytes.set(name, 4);
  bytes.set(data, 8);
  const checksumInput = new Uint8Array(name.length + data.length);
  checksumInput.set(name);
  checksumInput.set(data, name.length);
  view.setUint32(8 + data.length, crc32(checksumInput), false);
  return bytes;
}

function toBase64(bytes) {
  let encoded = '';
  for (let start = 0; start < bytes.length; start += 24576) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(start, start + 24576)));
  }
  return encoded;
}

export async function createDrawdownPngDataUrl(model) {
  if (!model || !Number.isSafeInteger(model.columns) || !Number.isSafeInteger(model.rows)
    || model.columns < 1 || model.rows < 1 || model.columns > 1024 || model.rows > 1024
    || !model.cells || model.cells.length !== model.columns * model.rows) {
    throw new TypeError('打印组织图需要 1–1024 的完整二值交织矩阵。');
  }
  const rowSize = 1 + model.columns * 4;
  const raw = new Uint8Array(rowSize * model.rows);
  for (let row = 0; row < model.rows; row += 1) {
    const offset = row * rowSize;
    for (let column = 0; column < model.columns; column += 1) {
      const value = model.cells[row * model.columns + column];
      if (value !== 0 && value !== 1) throw new TypeError('打印组织图需要完整二值交织矩阵。');
      const color = value === 1 ? warpRaised : weftRaised;
      raw.set(color, offset + 1 + column * 4);
    }
  }
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, model.columns, false);
  view.setUint32(4, model.rows, false);
  header[8] = 8;
  header[9] = 6;
  const idat = [];
  const bytesPerChunk = 65536;
  for (let offset = 0; offset < compressed.length; offset += bytesPerChunk) {
    idat.push(chunk('IDAT', compressed.subarray(offset, offset + bytesPerChunk)));
  }
  const parts = [pngSignature, chunk('IHDR', header), ...idat, chunk('IEND', new Uint8Array())];
  const output = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return 'data:image/png;base64,' + toBase64(output);
}
