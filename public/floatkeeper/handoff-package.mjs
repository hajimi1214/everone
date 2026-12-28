const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const utf8Flag = 0x0800;
const dosDate = 0x0021;
const handoffNames = ['current.wif', 'pick-sheet.html', 'manifest.json'];

export const MAX_HANDOFF_BYTES = 32 * 1024 * 1024;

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

function readFloatLimit(limit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 8) {
    throw new RangeError('floatLimit 须为 1 至 8 的整数。');
  }
  return limit;
}

const treadlePlanKeys = [
  'kind', 'version', 'sourceWifSha256', 'generatedWifSha256', 'maxTreadles', 'maxPressed', 'actualTreadles'
];

function copyTreadlePlan(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('treadlePlan 须为纯数据对象。');
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== treadlePlanKeys.length || keys.some(key => !treadlePlanKeys.includes(key))) {
    throw new TypeError('treadlePlan 须恰好包含固定踏板方案的七个字段。');
  }
  const plan = {};
  for (const key of treadlePlanKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('treadlePlan 须为稠密数据对象，不能含缺项或访问器。');
    }
    plan[key] = descriptor.value;
  }
  if (plan.kind !== 'fixed-threading-treadle-plan' || plan.version !== 1) {
    throw new TypeError('treadlePlan kind 或 version 无效。');
  }
  for (const key of ['sourceWifSha256', 'generatedWifSha256']) {
    if (typeof plan[key] !== 'string' || !/^[0-9a-f]{64}$/u.test(plan[key])) {
      throw new TypeError('treadlePlan.' + key + ' 须为小写 64 位 SHA-256。');
    }
  }
  if (!Number.isSafeInteger(plan.maxTreadles) || plan.maxTreadles < 1 || plan.maxTreadles > 64) {
    throw new RangeError('treadlePlan.maxTreadles 须为 1 至 64 的安全整数。');
  }
  if (plan.maxPressed !== 1 && plan.maxPressed !== 2) {
    throw new RangeError('treadlePlan.maxPressed 须为 1 或 2。');
  }
  if (!Number.isSafeInteger(plan.actualTreadles) || plan.actualTreadles < 1
    || plan.actualTreadles > plan.maxTreadles) {
    throw new RangeError('treadlePlan.actualTreadles 须为不超过 maxTreadles 的安全正整数。');
  }
  return plan;
}

export function readTreadlePlan(value, generatedWifSha256) {
  if (typeof generatedWifSha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(generatedWifSha256)) {
    throw new TypeError('生成 WIF SHA-256 须为小写 64 位值。');
  }
  const plan = copyTreadlePlan(value);
  if (plan.generatedWifSha256 !== generatedWifSha256) {
    throw new TypeError('treadlePlan.generatedWifSha256 与 current.wif SHA-256 不符。');
  }
  return plan;
}

function checkHandoffSize(size) {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_HANDOFF_BYTES) {
    throw new RangeError('交接包大小须为不超过 32 MiB 的非负整数字节数。');
  }
}

async function readHandoffBytes(input) {
  if (!(input instanceof Uint8Array) && !(input instanceof ArrayBuffer)) {
    if (!input || typeof input.arrayBuffer !== 'function') {
      throw new TypeError('交接包须为 Uint8Array、ArrayBuffer 或提供 arrayBuffer() 的文件对象。');
    }
    const size = input.size;
    if (size !== undefined) checkHandoffSize(size);
    input = await input.arrayBuffer();
    if (!(input instanceof ArrayBuffer)) throw new TypeError('arrayBuffer() 须返回 ArrayBuffer。');
  }
  checkHandoffSize(input.byteLength);
  return new Uint8Array(input instanceof Uint8Array ? input : new Uint8Array(input));
}

function readStoredEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const endOffset = bytes.length - 22;
  if (endOffset < 0 || view.getUint32(endOffset, true) !== 0x06054b50
    || view.getUint16(endOffset + 4, true) !== 0 || view.getUint16(endOffset + 6, true) !== 0
    || view.getUint16(endOffset + 8, true) !== 3 || view.getUint16(endOffset + 10, true) !== 3
    || view.getUint16(endOffset + 20, true) !== 0) {
    throw new TypeError('交接包 ZIP EOCD 无效：须为无注释、单磁盘、恰好三个条目的存储包。');
  }
  const centralSize = view.getUint32(endOffset + 12, true);
  const centralStart = view.getUint32(endOffset + 16, true);
  if (centralStart + centralSize !== endOffset) throw new RangeError('交接包 ZIP 中央目录范围不符。');
  const entries = new Map();
  let centralOffset = centralStart;
  let nextLocalOffset = 0;
  const requireRange = (offset, length, end) => {
    if (offset < 0 || offset + length > end) throw new RangeError('交接包 ZIP 条目截断或范围重叠。');
  };
  for (let index = 0; index < 3; index += 1) {
    requireRange(centralOffset, 46, endOffset);
    if (view.getUint32(centralOffset, true) !== 0x02014b50
      || view.getUint16(centralOffset + 4, true) !== 20
      || view.getUint16(centralOffset + 6, true) !== 20
      || view.getUint16(centralOffset + 8, true) !== utf8Flag
      || view.getUint16(centralOffset + 10, true) !== 0
      || view.getUint16(centralOffset + 12, true) !== 0
      || view.getUint16(centralOffset + 14, true) !== dosDate
      || view.getUint16(centralOffset + 30, true) !== 0
      || view.getUint16(centralOffset + 32, true) !== 0
      || view.getUint16(centralOffset + 34, true) !== 0
      || view.getUint16(centralOffset + 36, true) !== 0
      || view.getUint32(centralOffset + 38, true) !== 0) {
      throw new TypeError('交接包 ZIP 中央条目元数据无效；仅支持原样导出的 UTF-8 无压缩格式。');
    }
    const nameLength = view.getUint16(centralOffset + 28, true);
    requireRange(centralOffset, 46 + nameLength, endOffset);
    const nameBytes = bytes.subarray(centralOffset + 46, centralOffset + 46 + nameLength);
    const name = decoder.decode(nameBytes);
    if (!handoffNames.includes(name) || entries.has(name)) {
      throw new TypeError('交接包 ZIP 文件名不符或重复；仅允许 current.wif、pick-sheet.html、manifest.json。');
    }
    const checksum = view.getUint32(centralOffset + 16, true);
    const size = view.getUint32(centralOffset + 24, true);
    if (view.getUint32(centralOffset + 20, true) !== size) {
      throw new TypeError('交接包 ZIP 存储条目的压缩与原始字节数不符。');
    }
    const localOffset = view.getUint32(centralOffset + 42, true);
    if (localOffset !== nextLocalOffset) throw new RangeError('交接包 ZIP 本地条目偏移不连续或重叠。');
    requireRange(localOffset, 30 + nameLength + size, centralStart);
    if (view.getUint32(localOffset, true) !== 0x04034b50 || view.getUint16(localOffset + 28, true) !== 0) {
      throw new TypeError('交接包 ZIP 本地条目头无效。');
    }
    for (let offset = 0; offset < 24; offset += 1) {
      if (bytes[localOffset + 4 + offset] !== bytes[centralOffset + 6 + offset]) {
        throw new TypeError('交接包 ZIP 本地与中央条目元数据不一致。');
      }
    }
    for (let offset = 0; offset < nameLength; offset += 1) {
      if (bytes[localOffset + 30 + offset] !== nameBytes[offset]) {
        throw new TypeError('交接包 ZIP 本地与中央条目文件名不一致。');
      }
    }
    const dataStart = localOffset + 30 + nameLength;
    const data = bytes.subarray(dataStart, dataStart + size);
    if (crc32(data) !== checksum) throw new TypeError('交接包 ZIP 条目 CRC32 校验失败。');
    entries.set(name, data);
    nextLocalOffset = dataStart + size;
    centralOffset += 46 + nameLength;
  }
  if (nextLocalOffset !== centralStart || centralOffset !== endOffset) {
    throw new RangeError('交接包 ZIP 含未声明数据或目录长度不符。');
  }
  return entries;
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

export async function createHandoffPackage({currentWif, sheetHtml, shaftOrder = null, risingShed, floatLimit, treadlePlan}) {
  if (typeof currentWif !== 'string' || typeof sheetHtml !== 'string') {
    throw new TypeError('currentWif 与 sheetHtml 必须是字符串。');
  }
  if (typeof risingShed !== 'boolean') throw new TypeError('risingShed 必须是布尔值。');
  const order = readShaftOrder(shaftOrder);
  if (floatLimit !== undefined) readFloatLimit(floatLimit);
  const treadlePlanSnapshot = treadlePlan === undefined ? undefined : copyTreadlePlan(treadlePlan);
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
  if (floatLimit !== undefined) manifest.floatLimit = floatLimit;
  if (treadlePlanSnapshot !== undefined) manifest.treadlePlan = readTreadlePlan(treadlePlanSnapshot, wifHash);
  return zipStored([
    ['current.wif', wifBytes],
    ['pick-sheet.html', sheetBytes],
    ['manifest.json', encoder.encode(JSON.stringify(manifest, null, 2) + '\n')]
  ]);
}

export async function readHandoffPackage(input) {
  const entries = readStoredEntries(await readHandoffBytes(input));
  const manifest = JSON.parse(decoder.decode(entries.get('manifest.json')));
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || manifest.format !== 'everone-floatkeeper-handoff' || manifest.version !== 1) {
    throw new TypeError('交接包 manifest 格式或版本无效。');
  }
  if (typeof manifest.risingShed !== 'boolean') throw new TypeError('manifest.risingShed 必须是布尔值。');
  const shaftOrder = readShaftOrder(manifest.shaftOrder);
  const floatLimit = Object.hasOwn(manifest, 'floatLimit') ? readFloatLimit(manifest.floatLimit) : undefined;
  const files = manifest.files;
  if (!files || typeof files !== 'object' || Array.isArray(files) || Object.keys(files).length !== 2
    || !Object.hasOwn(files, 'current.wif') || !Object.hasOwn(files, 'pick-sheet.html')) {
    throw new TypeError('manifest.files 须恰好声明 current.wif 与 pick-sheet.html。');
  }
  await Promise.all(handoffNames.slice(0, 2).map(async name => {
    const metadata = files[name];
    const bytes = entries.get(name);
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
      || !Number.isSafeInteger(metadata.bytes) || metadata.bytes !== bytes.length) {
      throw new TypeError('manifest 中 ' + name + ' 的字节数不符。');
    }
    if (typeof metadata.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(metadata.sha256)
      || metadata.sha256 !== await sha256(bytes)) {
      throw new TypeError('manifest 中 ' + name + ' 的 SHA-256 校验失败。');
    }
  }));
  const treadlePlan = Object.hasOwn(manifest, 'treadlePlan')
    ? readTreadlePlan(manifest.treadlePlan, files['current.wif'].sha256) : undefined;
  const result = {currentWif: decoder.decode(entries.get('current.wif')), sheetHtml: decoder.decode(entries.get('pick-sheet.html')),
    shaftOrder, risingShed: manifest.risingShed, floatLimit, manifest};
  if (treadlePlan !== undefined) result.treadlePlan = treadlePlan;
  return result;
}
