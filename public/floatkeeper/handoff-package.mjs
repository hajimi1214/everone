const encoder = new TextEncoder();
const utf8Flag = 0x0800;
const dosDate = 0x0021;
const crcTable = Uint32Array.from({length: 256}, (_unused, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return value >>> 0;
});

function crc32(bytes) {
  let checksum = 0xffffffff;
  for (const byte of bytes) checksum = (checksum >>> 8) ^ crcTable[(checksum ^ byte) & 0xff];
  return (checksum ^ 0xffffffff) >>> 0;
}

function readShaftOrder(order) {
  if (order === null) return null;
  if (!Array.isArray(order) || order.length === 0) {
    throw new TypeError('shaftOrder 须为 null 或非空的完整正整数置换数组。');
  }
  const seen = new Set();
  return Array.from({length: order.length}, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(order, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('shaftOrder 须为稠密数据数组，不能含空项或访问器。');
    }
    const shaft = descriptor.value;
    if (!Number.isSafeInteger(shaft) || shaft < 1 || shaft > order.length || seen.has(shaft)) {
      throw new RangeError('shaftOrder 须为 1–' + order.length + ' 的完整置换，不能重复或缺号。');
    }
    seen.add(shaft);
    return shaft;
  });
}

async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function zipStored(payloads) {
  const entries = payloads.map(([name, bytes]) => ({name: encoder.encode(name), bytes, checksum: crc32(bytes)}));
  const localSize = entries.reduce((size, entry) => size + 30 + entry.name.length + entry.bytes.length, 0);
  const centralSize = entries.reduce((size, entry) => size + 46 + entry.name.length, 0);
  const size = localSize + centralSize + 22;
  if (size >= 0xffffffff) throw new RangeError('交接包超出 ZIP32 大小限制。');
  const output = new Uint8Array(size);
  const view = new DataView(output.buffer);
  let localOffset = 0;
  let centralOffset = localSize;
  for (const entry of entries) {
    const {name, bytes, checksum} = entry;
    view.setUint32(localOffset, 0x04034b50, true);
    view.setUint16(localOffset + 4, 20, true);
    view.setUint16(localOffset + 6, utf8Flag, true);
    view.setUint16(localOffset + 10, 0, true);
    view.setUint16(localOffset + 12, dosDate, true);
    view.setUint32(localOffset + 14, checksum, true);
    view.setUint32(localOffset + 18, bytes.length, true);
    view.setUint32(localOffset + 22, bytes.length, true);
    view.setUint16(localOffset + 26, name.length, true);
    output.set(name, localOffset + 30);
    output.set(bytes, localOffset + 30 + name.length);

    view.setUint32(centralOffset, 0x02014b50, true);
    view.setUint16(centralOffset + 4, 20, true);
    view.setUint16(centralOffset + 6, 20, true);
    view.setUint16(centralOffset + 8, utf8Flag, true);
    view.setUint16(centralOffset + 12, 0, true);
    view.setUint16(centralOffset + 14, dosDate, true);
    view.setUint32(centralOffset + 16, checksum, true);
    view.setUint32(centralOffset + 20, bytes.length, true);
    view.setUint32(centralOffset + 24, bytes.length, true);
    view.setUint16(centralOffset + 28, name.length, true);
    view.setUint32(centralOffset + 42, localOffset, true);
    output.set(name, centralOffset + 46);
    localOffset += 30 + name.length + bytes.length;
    centralOffset += 46 + name.length;
  }
  view.setUint32(centralOffset, 0x06054b50, true);
  view.setUint16(centralOffset + 8, entries.length, true);
  view.setUint16(centralOffset + 10, entries.length, true);
  view.setUint32(centralOffset + 12, centralSize, true);
  view.setUint32(centralOffset + 16, localSize, true);
  return output;
}

export async function createHandoffPackage({currentWif, sheetHtml, shaftOrder = null, risingShed}) {
  if (typeof currentWif !== 'string' || typeof sheetHtml !== 'string') {
    throw new TypeError('currentWif 与 sheetHtml 必须是字符串。');
  }
  if (typeof risingShed !== 'boolean') throw new TypeError('risingShed 必须是布尔值。');
  const order = readShaftOrder(shaftOrder);
  const wifBytes = encoder.encode(currentWif);
  const sheetBytes = encoder.encode(sheetHtml);
  const [wifHash, sheetHash] = await Promise.all([sha256(wifBytes), sha256(sheetBytes)]);
  const manifest = {
    format: 'everone-floatkeeper-handoff', version: 1,
    files: {'current.wif': {bytes: wifBytes.length, sha256: wifHash},
      'pick-sheet.html': {bytes: sheetBytes.length, sha256: sheetHash}},
    shaftOrder: order, risingShed,
    semantics: {
      shaftOrder: 'user-declared WIF shaft IDs from weaver side to back beam; null means undeclared',
      risingShed: 'true: listed shafts rise; false: listed shafts sink'
    }
  };
  return zipStored([
    ['current.wif', wifBytes],
    ['pick-sheet.html', sheetBytes],
    ['manifest.json', encoder.encode(JSON.stringify(manifest, null, 2) + '\n')]
  ]);
}
