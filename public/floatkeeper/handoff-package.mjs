import {createWifHandoffReview, renderLegacyHandoffHtml} from './handoff-review.mjs';
import {verifyHandoffReviewRecord} from './handoff-record.mjs';
import {verifyThreeWayMergeRecord} from './three-way-record.mjs';
import {isMegadoFilename} from './megado-handoff.mjs';
import {createReadingIdentity} from './reading-bookmark.mjs';
import {parseReadingProgress, verifyReadingProgressThreadingRepair} from './reading-progress.mjs';
import {parseWholeWif} from './whole-wif.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const utf8Flag = 0x0800;
const dosDate = 0x0021;
const handoffNames = ['current.wif', 'pick-sheet.html', 'manifest.json'];
const megadoNames = ['pick-sheet.html', 'heddle-stock.html', 'manifest.json'];
const megadoExtraName = name => isMegadoFilename(name) || name === 'threading-check.html' || name === 'warp-winding.html';
const reviewPackageNames = ['current.wif', 'returned.wif', 'review.html', 'review.json', 'manifest.json'];
const readingProgressPackageNames = ['current.wif', 'reading-progress.json', 'reading-remaining.html', 'reading-continuation.html', 'manifest.json'];
const threadingRepairPackageNames = ['previous.wif', 'current.wif', 'reading-progress.json', 'manifest.json'];
const threeWayMergePackageNames = ['base.wif', 'local.wif', 'returned.wif', 'merged.wif', 'record.json', 'manifest.json'];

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
  if (!Number.isInteger(limit) || limit < 1 || limit > 64) {
    throw new RangeError('floatLimit 须为 1 至 64 的整数。');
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

export async function readHandoffBytes(input) {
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

export function readStoredEntries(bytes, expectedNames = handoffNames, extraNameAllowed = null, expectedCount = null) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const endOffset = bytes.length - 22;
  expectedCount ??= expectedNames.length + Number(extraNameAllowed !== null);
  if (endOffset < 0 || view.getUint32(endOffset, true) !== 0x06054b50
    || view.getUint16(endOffset + 4, true) !== 0 || view.getUint16(endOffset + 6, true) !== 0
    || view.getUint16(endOffset + 8, true) !== expectedCount
    || view.getUint16(endOffset + 10, true) !== expectedCount
    || view.getUint16(endOffset + 20, true) !== 0) {
    throw new TypeError('交接包 ZIP EOCD 无效：条目数、注释或磁盘数不符。');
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
  for (let index = 0; index < expectedCount; index += 1) {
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
    if ((!expectedNames.includes(name) && !extraNameAllowed?.(name)) || entries.has(name)) {
      throw new TypeError('交接包 ZIP 文件名不符或重复。');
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
  if (nextLocalOffset !== centralStart || centralOffset !== endOffset
    || expectedNames.some(name => !entries.has(name))) {
    throw new RangeError('交接包 ZIP 含未声明数据或目录长度不符。');
  }
  return entries;
}

async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function zipStored(payloads) {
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

export async function createHandoffPackage({currentWif, sheetHtml, heddleStockHtml = null, threadingHtml = null,
  warpWindingHtml = null, megadoFilename = null, shaftOrder = null, risingShed, floatLimit, treadlePlan}) {
  if (typeof currentWif !== 'string' || typeof sheetHtml !== 'string') {
    throw new TypeError('currentWif 与 sheetHtml 必须是字符串。');
  }
  if (heddleStockHtml !== null && typeof heddleStockHtml !== 'string') {
    throw new TypeError('heddleStockHtml 必须为字符串或 null。');
  }
  if (threadingHtml !== null && typeof threadingHtml !== 'string') {
    throw new TypeError('threadingHtml 必须为字符串或 null。');
  }
  if (warpWindingHtml !== null && typeof warpWindingHtml !== 'string') {
    throw new TypeError('warpWindingHtml 必须为字符串或 null。');
  }
  const megado = heddleStockHtml !== null;
  if (megado ? !isMegadoFilename(megadoFilename) || shaftOrder !== null || treadlePlan !== undefined
    : megadoFilename !== null || threadingHtml !== null || warpWindingHtml !== null) {
    throw new TypeError('Megado 交接包须同时提供清点单和有效目标文件名，不混用通用综序或踏板配置。');
  }
  const wifName = megado ? megadoFilename : 'current.wif';
  if (typeof risingShed !== 'boolean') throw new TypeError('risingShed 必须是布尔值。');
  const order = readShaftOrder(shaftOrder);
  if (floatLimit !== undefined) readFloatLimit(floatLimit);
  const treadlePlanSnapshot = treadlePlan === undefined ? undefined : copyTreadlePlan(treadlePlan);
  const wifBytes = encoder.encode(currentWif);
  const sheetBytes = encoder.encode(sheetHtml);
  const stockBytes = heddleStockHtml === null ? null : encoder.encode(heddleStockHtml);
  const threadingBytes = threadingHtml === null ? null : encoder.encode(threadingHtml);
  const warpWindingBytes = warpWindingHtml === null ? null : encoder.encode(warpWindingHtml);
  const [wifHash, sheetHash, stockHash, threadingHash, warpWindingHash] = await Promise.all([sha256(wifBytes), sha256(sheetBytes),
    stockBytes === null ? null : sha256(stockBytes), threadingBytes === null ? null : sha256(threadingBytes),
    warpWindingBytes === null ? null : sha256(warpWindingBytes)]);
  const files = {[wifName]: {bytes: wifBytes.length, sha256: wifHash},
    'pick-sheet.html': {bytes: sheetBytes.length, sha256: sheetHash}};
  if (stockBytes !== null) files['heddle-stock.html'] = {bytes: stockBytes.length, sha256: stockHash};
  if (threadingBytes !== null) files['threading-check.html'] = {bytes: threadingBytes.length, sha256: threadingHash};
  if (warpWindingBytes !== null) files['warp-winding.html'] = {bytes: warpWindingBytes.length, sha256: warpWindingHash};
  const manifest = {
    format: 'everone-floatkeeper-handoff', version: 1,
    files,
    shaftOrder: order, risingShed,
    semantics: {
      shaftOrder: 'user-declared WIF shaft IDs from weaver side to back beam; null means undeclared',
      risingShed: 'true: listed shafts rise; false: listed shafts sink'
    }
  };
  if (megado) manifest.megadoFilename = wifName;
  if (floatLimit !== undefined) manifest.floatLimit = floatLimit;
  if (treadlePlanSnapshot !== undefined) manifest.treadlePlan = readTreadlePlan(treadlePlanSnapshot, wifHash);
  return zipStored([
    [wifName, wifBytes],
    ['pick-sheet.html', sheetBytes],
    ...(stockBytes === null ? [] : [['heddle-stock.html', stockBytes]]),
    ...(threadingBytes === null ? [] : [['threading-check.html', threadingBytes]]),
    ...(warpWindingBytes === null ? [] : [['warp-winding.html', warpWindingBytes]]),
    ['manifest.json', encoder.encode(JSON.stringify(manifest, null, 2) + '\n')]
  ]);
}

export async function readHandoffPackage(input) {
  const bytes = await readHandoffBytes(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entryCount = bytes.length >= 22 ? view.getUint16(bytes.length - 12, true) : 0;
  const megado = entryCount === 4 || entryCount === 5 || entryCount === 6;
  const entries = megado ? readStoredEntries(bytes, megadoNames, megadoExtraName, entryCount) : readStoredEntries(bytes);
  const manifest = JSON.parse(decoder.decode(entries.get('manifest.json')));
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || manifest.format !== 'everone-floatkeeper-handoff' || manifest.version !== 1) {
    throw new TypeError('交接包 manifest 格式或版本无效。');
  }
  if (typeof manifest.risingShed !== 'boolean') throw new TypeError('manifest.risingShed 必须是布尔值。');
  const shaftOrder = readShaftOrder(manifest.shaftOrder);
  const wifName = megado ? manifest.megadoFilename : 'current.wif';
  if (megado ? !isMegadoFilename(wifName) || !entries.has(wifName) || shaftOrder !== null || Object.hasOwn(manifest, 'treadlePlan')
    : Object.hasOwn(manifest, 'megadoFilename')) {
    throw new TypeError('Megado 交接包目标文件名不符或含不适用的通用综序或踏板配置。');
  }
  const floatLimit = Object.hasOwn(manifest, 'floatLimit') ? readFloatLimit(manifest.floatLimit) : undefined;
  const files = manifest.files;
  if (megado && entries.has('threading-check.html') !== Object.hasOwn(files ?? {}, 'threading-check.html')) {
    throw new TypeError('ZIP 中的分段穿综单与 manifest 声明不一致。');
  }
  if (megado && entries.has('warp-winding.html') !== Object.hasOwn(files ?? {}, 'warp-winding.html')) {
    throw new TypeError('ZIP 中的整经分束单与 manifest 声明不一致。');
  }
  const names = [wifName, 'pick-sheet.html', ...(megado ? ['heddle-stock.html'] : []),
    ...(entries.has('threading-check.html') ? ['threading-check.html'] : [])];
  if (entries.has('warp-winding.html')) names.push('warp-winding.html');
  if (!files || typeof files !== 'object' || Array.isArray(files) || Object.keys(files).length !== names.length
    || names.some(name => !Object.hasOwn(files, name))) {
    throw new TypeError('manifest.files 与交接包条目不一致。');
  }
  await Promise.all(names.map(async name => {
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
    ? readTreadlePlan(manifest.treadlePlan, files[wifName].sha256) : undefined;
  const result = {currentWif: decoder.decode(entries.get(wifName)), sheetHtml: decoder.decode(entries.get('pick-sheet.html')),
    shaftOrder, risingShed: manifest.risingShed, floatLimit, manifest};
  if (entries.has('heddle-stock.html')) result.heddleStockHtml = decoder.decode(entries.get('heddle-stock.html'));
  if (entries.has('threading-check.html')) result.threadingHtml = decoder.decode(entries.get('threading-check.html'));
  if (entries.has('warp-winding.html')) result.warpWindingHtml = decoder.decode(entries.get('warp-winding.html'));
  if (treadlePlan !== undefined) result.treadlePlan = treadlePlan;
  return result;
}

export async function createReadingProgressPackage({currentWif, progressText, remainingHtml, fullHtml,
  shaftOrder = null, risingShed, mode}) {
  if (typeof currentWif !== 'string' || typeof progressText !== 'string'
    || typeof remainingHtml !== 'string' || typeof fullHtml !== 'string') {
    throw new TypeError('currentWif、progressText、remainingHtml 与 fullHtml 都必须是字符串。');
  }
  parseReadingProgress(progressText);
  if (typeof risingShed !== 'boolean') throw new TypeError('risingShed 必须是布尔值。');
  if (!['shafts', 'treadles'].includes(mode)) throw new TypeError('mode 必须是 shafts 或 treadles。');
  const order = readShaftOrder(shaftOrder);
  const payloads = [
    ['current.wif', encoder.encode(currentWif)],
    ['reading-progress.json', encoder.encode(progressText)],
    ['reading-remaining.html', encoder.encode(remainingHtml)],
    ['reading-continuation.html', encoder.encode(fullHtml)]
  ];
  const files = {};
  await Promise.all(payloads.map(async ([name, bytes]) => {
    files[name] = {bytes: bytes.length, sha256: await sha256(bytes)};
  }));
  const manifest = {
    format: 'everone-floatkeeper-reading-progress-package', version: 1, files,
    shaftOrder: order, risingShed, mode,
    claims: [
      'The package carries a self-reported sequential progress prefix bound to one exact WIF byte string.',
      'HTML sheets are read-only aids; they do not prove physical weaving, identity, machine state, or safety.',
      'Hashes detect byte disagreement; they do not authenticate authorship or certify CAD or loom compatibility.'
    ]
  };
  const archive = zipStored([...payloads, ['manifest.json', encoder.encode(JSON.stringify(manifest, null, 2) + String.fromCharCode(10))]]);
  checkHandoffSize(archive.length);
  return archive;
}

export async function readReadingProgressPackage(input) {
  const entries = readStoredEntries(await readHandoffBytes(input), readingProgressPackageNames);
  let manifest;
  try { manifest = JSON.parse(decoder.decode(entries.get('manifest.json'))); }
  catch { throw new TypeError('现场续织包 manifest 不是有效 JSON。'); }
  const manifestKeys = ['format', 'version', 'files', 'shaftOrder', 'risingShed', 'mode', 'claims'];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || Reflect.ownKeys(manifest).length !== manifestKeys.length
    || manifestKeys.some(key => !Object.hasOwn(manifest, key))
    || manifest.format !== 'everone-floatkeeper-reading-progress-package' || manifest.version !== 1) {
    throw new TypeError('现场续织包 manifest 格式或版本无效。');
  }
  const order = readShaftOrder(manifest.shaftOrder);
  if (typeof manifest.risingShed !== 'boolean' || !['shafts', 'treadles'].includes(manifest.mode)
    || !Array.isArray(manifest.claims) || manifest.claims.some(claim => typeof claim !== 'string')) {
    throw new TypeError('现场续织包 manifest 的方向、读法或声明无效。');
  }
  const files = manifest.files;
  if (!files || typeof files !== 'object' || Array.isArray(files)
    || Reflect.ownKeys(files).length !== readingProgressPackageNames.length - 1
    || readingProgressPackageNames.slice(0, -1).some(name => !Object.hasOwn(files, name))) {
    throw new TypeError('现场续织包 manifest.files 条目不符。');
  }
  await Promise.all(readingProgressPackageNames.slice(0, -1).map(async name => {
    const metadata = files[name];
    const bytes = entries.get(name);
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
      || Reflect.ownKeys(metadata).length !== 2 || !Number.isSafeInteger(metadata.bytes)
      || metadata.bytes !== bytes.length || typeof metadata.sha256 !== 'string'
      || !/^[0-9a-f]{64}$/u.test(metadata.sha256) || metadata.sha256 !== await sha256(bytes)) {
      throw new TypeError('现场续织包 manifest 中 ' + name + ' 的字节校验失败。');
    }
  }));
  return {
    currentWif: decoder.decode(entries.get('current.wif')),
    progressText: decoder.decode(entries.get('reading-progress.json')),
    remainingHtml: decoder.decode(entries.get('reading-remaining.html')),
    fullHtml: decoder.decode(entries.get('reading-continuation.html')),
    shaftOrder: order, risingShed: manifest.risingShed, mode: manifest.mode, manifest
  };
}

async function readingIdentityForWif(source, shaftOrder) {
  const parsed = parseWholeWif(source);
  const identity = await createReadingIdentity(source, {
    columns: parsed.columns, rows: parsed.rows, shafts: parsed.shafts,
    risingShed: parsed.risingShed, machineOrder: shaftOrder
  });
  return {wifSha256: identity.wifSha256, columns: identity.columns, rows: identity.rows,
    risingShed: identity.risingShed, shaftOrder: identity.shaftOrder};
}

export async function createThreadingRepairPackage({previousWif, currentWif, progressText}) {
  if (typeof previousWif !== 'string' || typeof currentWif !== 'string' || typeof progressText !== 'string') {
    throw new TypeError('previousWif、currentWif 与 progressText 都必须是字符串。');
  }
  const progress = parseReadingProgress(progressText);
  const currentIdentity = await readingIdentityForWif(currentWif, progress.identity.shaftOrder);
  await verifyReadingProgressThreadingRepair(progressText, previousWif, currentWif, currentIdentity);

  const payloads = [
    ['previous.wif', encoder.encode(previousWif)],
    ['current.wif', encoder.encode(currentWif)],
    ['reading-progress.json', encoder.encode(progressText)]
  ];
  const hashes = await Promise.all(payloads.map(([_name, bytes]) => sha256(bytes)));
  const files = Object.fromEntries(payloads.map(([name, bytes], index) => [name,
    {bytes: bytes.length, sha256: hashes[index]}]));
  const manifest = {
    format: 'everone-floatkeeper-threading-repair-package', version: 1, files,
    claims: [
      'The package contains two complete WIF files and a reading-progress record verified for one allowed THREADING change.',
      'The verification covers the finite WIF prefix and interlacement comparison only; it does not prove physical repair, weaving, machine state, or safety.',
      'Hashes detect byte disagreement; they do not authenticate authorship or certify CAD or loom compatibility.'
    ]
  };
  const archive = zipStored([...payloads,
    ['manifest.json', encoder.encode(JSON.stringify(manifest, null, 2) + String.fromCharCode(10))]]);
  checkHandoffSize(archive.length);
  return archive;
}

export async function readThreadingRepairPackage(input) {
  const entries = readStoredEntries(await readHandoffBytes(input), threadingRepairPackageNames);
  let manifest;
  try { manifest = JSON.parse(decoder.decode(entries.get('manifest.json'))); }
  catch { throw new TypeError('单根经线修复交接包 manifest 不是有效 JSON。'); }
  const manifestKeys = ['format', 'version', 'files', 'claims'];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || Reflect.ownKeys(manifest).length !== manifestKeys.length
    || manifestKeys.some(key => !Object.hasOwn(manifest, key))
    || manifest.format !== 'everone-floatkeeper-threading-repair-package' || manifest.version !== 1) {
    throw new TypeError('单根经线修复交接包 manifest 格式或版本无效。');
  }
  if (!Array.isArray(manifest.claims) || manifest.claims.length === 0
    || manifest.claims.some(claim => typeof claim !== 'string')) {
    throw new TypeError('单根经线修复交接包 manifest.claims 须为非空字符串数组。');
  }
  const payloadNames = threadingRepairPackageNames.slice(0, -1);
  const files = manifest.files;
  if (!files || typeof files !== 'object' || Array.isArray(files)
    || Reflect.ownKeys(files).length !== payloadNames.length
    || payloadNames.some(name => !Object.hasOwn(files, name))) {
    throw new TypeError('单根经线修复交接包 manifest.files 条目不符。');
  }
  await Promise.all(payloadNames.map(async name => {
    const metadata = files[name];
    const bytes = entries.get(name);
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
      || Reflect.ownKeys(metadata).length !== 2 || !Number.isSafeInteger(metadata.bytes)
      || metadata.bytes !== bytes.length || typeof metadata.sha256 !== 'string'
      || !/^[0-9a-f]{64}$/u.test(metadata.sha256) || metadata.sha256 !== await sha256(bytes)) {
      throw new TypeError('单根经线修复交接包 manifest 中 ' + name + ' 的字节校验失败。');
    }
  }));
  const previousWif = decoder.decode(entries.get('previous.wif'));
  const currentWif = decoder.decode(entries.get('current.wif'));
  const progressText = decoder.decode(entries.get('reading-progress.json'));
  parseWholeWif(previousWif);
  parseWholeWif(currentWif);
  parseReadingProgress(progressText);
  return {previousWif, currentWif, progressText, manifest};
}

export async function createHandoffReviewPackage({currentWif, returnedWif, reviewHtml, recordText, returnedShaftOrder = null}) {
  if (typeof currentWif !== 'string' || typeof returnedWif !== 'string'
    || typeof reviewHtml !== 'string' || typeof recordText !== 'string') {
    throw new TypeError('currentWif、returnedWif、reviewHtml 与 recordText 都必须是字符串。');
  }
  const order = readShaftOrder(returnedShaftOrder);
  const currentBytes = encoder.encode(currentWif);
  const returnedBytes = encoder.encode(returnedWif);
  const htmlBytes = encoder.encode(reviewHtml);
  const recordBytes = encoder.encode(recordText);
  const record = await verifyHandoffReviewRecord({currentWif, returnedWif, recordText});
  const review = createWifHandoffReview(currentWif, returnedWif, record.record.scope.floatLimit,
    {returnedShaftOrder: order, floatProfile: record.record.scope.floatProfile});
  if (order && review.before.shafts !== review.after.shafts) {
    throw new RangeError('综号映射交接包要求当前稿与回导稿综片数量相同。');
  }
  if (JSON.stringify(record.record.scope.returnedShaftOrder ?? null) !== JSON.stringify(order)
    || review.html !== reviewHtml) {
    throw new TypeError('回导报告、综号映射与 JSON 复核记录不一致。');
  }
  const payloads = [['current.wif', currentBytes], ['returned.wif', returnedBytes],
    ['review.html', htmlBytes], ['review.json', recordBytes]];
  const files = {};
  await Promise.all(payloads.map(async ([name, bytes]) => {
    files[name] = {bytes: bytes.length, sha256: await sha256(bytes)};
  }));
  const manifest = {format: 'everone-floatkeeper-handoff-review-package', version: 1,
    files, returnedShaftOrder: order,
    claims: ['The package contains two complete WIF files, a regenerated local comparison report, and its re-computable JSON record.',
      'Hashes detect byte disagreement; they do not authenticate authorship, CAD behavior, physical shaft positions, or weaving suitability.']};
  const archive = zipStored([...payloads, ['manifest.json', encoder.encode(JSON.stringify(manifest, null, 2) + '\n')]]);
  checkHandoffSize(archive.length);
  return archive;
}

export async function readHandoffReviewPackage(input) {
  const entries = readStoredEntries(await readHandoffBytes(input), reviewPackageNames);
  const manifest = JSON.parse(decoder.decode(entries.get('manifest.json')));
  const manifestKeys = ['format', 'version', 'files', 'returnedShaftOrder', 'claims'];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || Object.keys(manifest).length !== manifestKeys.length || manifestKeys.some(key => !Object.hasOwn(manifest, key))
    || manifest.format !== 'everone-floatkeeper-handoff-review-package' || manifest.version !== 1) {
    throw new TypeError('回导复核包 manifest 格式或版本无效。');
  }
  const order = readShaftOrder(manifest.returnedShaftOrder);
  const payloadNames = reviewPackageNames.slice(0, -1);
  const files = manifest.files;
  if (!files || typeof files !== 'object' || Array.isArray(files)
    || Object.keys(files).length !== payloadNames.length || payloadNames.some(name => !Object.hasOwn(files, name))) {
    throw new TypeError('回导复核包 manifest.files 条目不符。');
  }
  await Promise.all(payloadNames.map(async name => {
    const metadata = files[name];
    const bytes = entries.get(name);
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
      || Object.keys(metadata).length !== 2 || !Number.isSafeInteger(metadata.bytes) || metadata.bytes !== bytes.length) {
      throw new TypeError('manifest 中 ' + name + ' 的条目或字节数不符。');
    }
    if (typeof metadata.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(metadata.sha256)
      || metadata.sha256 !== await sha256(bytes)) {
      throw new TypeError('manifest 中 ' + name + ' 的 SHA-256 校验失败。');
    }
  }));
  const currentWif = decoder.decode(entries.get('current.wif'));
  const returnedWif = decoder.decode(entries.get('returned.wif'));
  const reviewHtml = decoder.decode(entries.get('review.html'));
  const recordText = decoder.decode(entries.get('review.json'));
  const verified = await verifyHandoffReviewRecord({currentWif, returnedWif, recordText});
  const recordedOrder = verified.record.scope.returnedShaftOrder ?? null;
  if (JSON.stringify(recordedOrder) !== JSON.stringify(order)) {
    throw new TypeError('manifest 与 JSON 声明的回导综号映射不一致。');
  }
  const review = createWifHandoffReview(currentWif, returnedWif, verified.record.scope.floatLimit,
    {returnedShaftOrder: order, floatProfile: verified.record.scope.floatProfile});
  if (review.html !== reviewHtml && (verified.record.version === 4 || renderLegacyHandoffHtml(review, order) !== reviewHtml)) {
    throw new TypeError('复核包中的 HTML 与两份 WIF 重算报告不一致。');
  }
  return {currentWif, returnedWif, reviewHtml, recordText, returnedShaftOrder: order, review, record: verified.record, manifest};
}

export async function createThreeWayMergePackage({baseWif, localWif, returnedWif, recordText}) {
  if ([baseWif, localWif, returnedWif, recordText].some(value => typeof value !== 'string' || !value.length)) {
    throw new TypeError('三份 WIF 与三方合并记录须为非空文本。');
  }
  const verified = await verifyThreeWayMergeRecord({baseWif, localWif, returnedWif, recordText});
  const payloads = [['base.wif', encoder.encode(baseWif)], ['local.wif', encoder.encode(localWif)],
    ['returned.wif', encoder.encode(returnedWif)], ['merged.wif', encoder.encode(verified.mergedSource)],
    ['record.json', encoder.encode(recordText)]];
  const files = {};
  await Promise.all(payloads.map(async ([name, bytes]) => {
    files[name] = {bytes: bytes.length, sha256: await sha256(bytes)};
  }));
  const manifest = {format: 'everone-floatkeeper-three-way-merge-package', version: 1, files,
    claims: ['The package binds the common base, both branches, replayed merged WIF and verified record.',
      'SHA-256 and record replay detect byte disagreements but do not authenticate authorship or prove loom compatibility.']};
  const archive = zipStored([...payloads,
    ['manifest.json', encoder.encode(JSON.stringify(manifest, null, 2) + String.fromCharCode(10))]]);
  checkHandoffSize(archive.length);
  return archive;
}

export async function readThreeWayMergePackage(input) {
  const entries = readStoredEntries(await readHandoffBytes(input), threeWayMergePackageNames);
  let manifest;
  try { manifest = JSON.parse(decoder.decode(entries.get('manifest.json'))); }
  catch { throw new TypeError('三方合并包 manifest 不是有效 JSON。'); }
  const manifestKeys = ['format', 'version', 'files', 'claims'];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || Reflect.ownKeys(manifest).length !== manifestKeys.length
    || manifestKeys.some(key => !Object.hasOwn(manifest, key))
    || manifest.format !== 'everone-floatkeeper-three-way-merge-package' || manifest.version !== 1
    || !Array.isArray(manifest.claims) || manifest.claims.length !== 2
    || manifest.claims.some(claim => typeof claim !== 'string')) {
    throw new TypeError('三方合并包 manifest 格式、版本或声明无效。');
  }
  const payloadNames = threeWayMergePackageNames.slice(0, -1);
  const files = manifest.files;
  if (!files || typeof files !== 'object' || Array.isArray(files)
    || Reflect.ownKeys(files).length !== payloadNames.length || payloadNames.some(name => !Object.hasOwn(files, name))) {
    throw new TypeError('三方合并包 manifest.files 条目不符。');
  }
  await Promise.all(payloadNames.map(async name => {
    const metadata = files[name]; const bytes = entries.get(name);
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
      || Reflect.ownKeys(metadata).length !== 2 || !Number.isSafeInteger(metadata.bytes) || metadata.bytes !== bytes.length) {
      throw new TypeError('三方合并包 manifest 中 ' + name + ' 的字节数不符。');
    }
    if (typeof metadata.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(metadata.sha256)
      || metadata.sha256 !== await sha256(bytes)) {
      throw new TypeError('三方合并包 manifest 中 ' + name + ' 的 SHA-256 不符。');
    }
  }));
  const baseWif = decoder.decode(entries.get('base.wif'));
  const localWif = decoder.decode(entries.get('local.wif'));
  const returnedWif = decoder.decode(entries.get('returned.wif'));
  const recordText = decoder.decode(entries.get('record.json'));
  const verified = await verifyThreeWayMergeRecord({baseWif, localWif, returnedWif, recordText});
  const mergedWif = decoder.decode(entries.get('merged.wif'));
  if (mergedWif !== verified.mergedSource) throw new TypeError('包内合并 WIF 与记录重放结果不一致。');
  return {baseWif, localWif, returnedWif, mergedWif, recordText, record: verified.record, manifest};
}
