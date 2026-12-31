export const BITMAP_PNG_LIMITS = Object.freeze({dimension: 1024, pixels: 1024 * 1024});

const PNG_SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const ADLER_MODULUS = 65521;
const CRC_TABLE = new Uint32Array(256);

for (let index = 0; index < CRC_TABLE.length; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1;
  CRC_TABLE[index] = value >>> 0;
}

function writeUint32BE(target, offset, value) {
  target[offset] = value >>> 24;
  target[offset + 1] = value >>> 16;
  target[offset + 2] = value >>> 8;
  target[offset + 3] = value;
}

function checksum32(type, data) {
  let crc = 0xffffffff;
  for (const source of [type, data]) {
    for (let index = 0; index < source.length; index += 1) {
      crc = CRC_TABLE[(crc ^ source[index]) & 0xff] ^ crc >>> 8;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function storedZlib(data) {
  const blockCount = Math.ceil(data.length / 65535);
  const result = new Uint8Array(6 + data.length + blockCount * 5);
  result[0] = 0x78;
  result[1] = 0x01;
  let outputOffset = 2;
  let inputOffset = 0;
  let adlerA = 1;
  let adlerB = 0;
  while (inputOffset < data.length) {
    const blockLength = Math.min(65535, data.length - inputOffset);
    result[outputOffset++] = inputOffset + blockLength === data.length ? 1 : 0;
    result[outputOffset++] = blockLength;
    result[outputOffset++] = blockLength >>> 8;
    result[outputOffset++] = ~blockLength;
    result[outputOffset++] = ~blockLength >>> 8;
    result.set(data.subarray(inputOffset, inputOffset + blockLength), outputOffset);
    const blockEnd = inputOffset + blockLength;
    for (let index = inputOffset; index < blockEnd; index += 1) {
      adlerA += data[index];
      adlerB += adlerA;
      if ((index - inputOffset) % 5552 === 5551) {
        adlerA %= ADLER_MODULUS;
        adlerB %= ADLER_MODULUS;
      }
    }
    adlerA %= ADLER_MODULUS;
    adlerB %= ADLER_MODULUS;
    outputOffset += blockLength;
    inputOffset = blockEnd;
  }
  writeUint32BE(result, outputOffset, (adlerB << 16 | adlerA) >>> 0);
  return result;
}

export function createBinaryBitmapPng({columns, rows, cells}) {
  if (!Number.isSafeInteger(columns) || columns < 1 || columns > BITMAP_PNG_LIMITS.dimension
    || !Number.isSafeInteger(rows) || rows < 1 || rows > BITMAP_PNG_LIMITS.dimension
    || columns * rows > BITMAP_PNG_LIMITS.pixels) {
    throw new RangeError('PNG 网格尺寸须为 1–1024，每边且总交点不超过 1,048,576。');
  }
  if (!(cells instanceof Uint8Array || Array.isArray(cells)) || cells.length !== columns * rows) {
    throw new RangeError('PNG 二值交点数必须与网格尺寸一致。');
  }
  const scanlines = new Uint8Array(rows * (columns + 1));
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const cell = cells[row * columns + column];
      if (cell !== 0 && cell !== 1) throw new TypeError('PNG 网格只能含 0／1 二值交点。');
      scanlines[row * (columns + 1) + column + 1] = cell ? 0 : 255;
    }
  }

  const imageData = storedZlib(scanlines);
  const output = new Uint8Array(PNG_SIGNATURE.length + 25 + 12 + imageData.length + 12);
  output.set(PNG_SIGNATURE);
  let offset = PNG_SIGNATURE.length;
  function chunk(name, data) {
    const type = Uint8Array.from(name, character => character.charCodeAt(0));
    writeUint32BE(output, offset, data.length);
    output.set(type, offset + 4);
    output.set(data, offset + 8);
    writeUint32BE(output, offset + 8 + data.length, checksum32(type, data));
    offset += 12 + data.length;
  }

  const header = new Uint8Array(13);
  writeUint32BE(header, 0, columns);
  writeUint32BE(header, 4, rows);
  header[8] = 8;
  header[9] = 0;
  chunk('IHDR', header);
  chunk('IDAT', imageData);
  chunk('IEND', new Uint8Array(0));
  return output;
}
