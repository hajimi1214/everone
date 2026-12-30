const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const legacyNames = ['current.wif', 'candidate.wif', 'review.json', 'manifest.json'];
const extendedNames = ['current.wif', 'candidate.wif', 'review.json', 'review.html', 'manifest.json'];
export const MAX_CANDIDATE_PACKAGE_BYTES = 32 * 1024 * 1024;
const utf8Flag = 0x0800;
const dosDate = 0x0021;
const crcTable = Uint32Array.from({length: 256}, (_unused, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value >>> 0;
});

function crc32(bytes) {
  let checksum = 0xffffffff;
  for (const byte of bytes) checksum = (checksum >>> 8) ^ crcTable[(checksum ^ byte) & 0xff];
  return (checksum ^ 0xffffffff) >>> 0;
}

function sizeOf(size) {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_CANDIDATE_PACKAGE_BYTES) {
    throw new RangeError('候选审阅 ZIP 须不超过 32 MiB。');
  }
}

function zipStored(payloads) {
  const entries = payloads.map(([entryName, bytes]) => ({name: encoder.encode(entryName), bytes, checksum: crc32(bytes)}));
  const localSize = entries.reduce((sum, entry) => sum + 30 + entry.name.length + entry.bytes.length, 0);
  const centralSize = entries.reduce((sum, entry) => sum + 46 + entry.name.length, 0);
  const totalSize = localSize + centralSize + 22;
  sizeOf(totalSize);
  const output = new Uint8Array(totalSize); const view = new DataView(output.buffer);
  let localOffset = 0; let centralOffset = localSize;
  for (const entry of entries) {
    const {name, bytes, checksum} = entry;
    view.setUint32(localOffset, 0x04034b50, true); view.setUint16(localOffset + 4, 20, true);
    view.setUint16(localOffset + 6, utf8Flag, true); view.setUint16(localOffset + 12, dosDate, true);
    view.setUint32(localOffset + 14, checksum, true); view.setUint32(localOffset + 18, bytes.length, true);
    view.setUint32(localOffset + 22, bytes.length, true); view.setUint16(localOffset + 26, name.length, true);
    output.set(name, localOffset + 30); output.set(bytes, localOffset + 30 + name.length);
    view.setUint32(centralOffset, 0x02014b50, true); view.setUint16(centralOffset + 4, 20, true);
    view.setUint16(centralOffset + 6, 20, true); view.setUint16(centralOffset + 8, utf8Flag, true);
    view.setUint16(centralOffset + 14, dosDate, true); view.setUint32(centralOffset + 16, checksum, true);
    view.setUint32(centralOffset + 20, bytes.length, true); view.setUint32(centralOffset + 24, bytes.length, true);
    view.setUint16(centralOffset + 28, name.length, true); view.setUint32(centralOffset + 42, localOffset, true);
    output.set(name, centralOffset + 46);
    localOffset += 30 + name.length + bytes.length; centralOffset += 46 + name.length;
  }
  view.setUint32(centralOffset, 0x06054b50, true); view.setUint16(centralOffset + 8, entries.length, true);
  view.setUint16(centralOffset + 10, entries.length, true); view.setUint32(centralOffset + 12, centralSize, true);
  view.setUint32(centralOffset + 16, localSize, true);
  return output;
}

async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function inputBytes(input) {
  if (input instanceof Uint8Array) { sizeOf(input.byteLength); return new Uint8Array(input); }
  if (input instanceof ArrayBuffer) { sizeOf(input.byteLength); return new Uint8Array(input.slice(0)); }
  if (!input || typeof input.arrayBuffer !== 'function') throw new TypeError('候选审阅 ZIP 须为字节或文件对象。');
  if (input.size !== undefined) sizeOf(input.size);
  const buffer = await input.arrayBuffer();
  if (!(buffer instanceof ArrayBuffer)) throw new TypeError('arrayBuffer() 须返回 ArrayBuffer。');
  sizeOf(buffer.byteLength); return new Uint8Array(buffer.slice(0));
}

function readEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); const end = bytes.length - 22;
  const entryCount = end >= 0 ? view.getUint16(end + 8, true) : 0;
  const names = entryCount === legacyNames.length ? legacyNames
    : entryCount === extendedNames.length ? extendedNames : null;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50 || view.getUint16(end + 4, true) !== 0
    || view.getUint16(end + 6, true) !== 0 || !names || view.getUint16(end + 8, true) !== names.length
    || view.getUint16(end + 10, true) !== names.length || view.getUint16(end + 20, true) !== 0) {
    throw new TypeError('候选审阅 ZIP 须为无注释、单磁盘、四个或五个无压缩条目。');
  }
  const centralSize = view.getUint32(end + 12, true); const centralStart = view.getUint32(end + 16, true);
  if (centralStart + centralSize !== end) throw new RangeError('候选审阅 ZIP 目录范围不符。');
  const entries = new Map(); let central = centralStart; let nextLocal = 0;
  for (let index = 0; index < names.length; index += 1) {
    if (central + 46 > end || view.getUint32(central, true) !== 0x02014b50) throw new TypeError('候选审阅 ZIP 目录无效。');
    if (view.getUint16(central + 4, true) !== 20 || view.getUint16(central + 6, true) !== 20
      || view.getUint16(central + 8, true) !== utf8Flag || view.getUint16(central + 10, true) !== 0
      || view.getUint16(central + 12, true) !== 0 || view.getUint16(central + 14, true) !== dosDate
      || view.getUint16(central + 30, true) !== 0 || view.getUint16(central + 32, true) !== 0
      || view.getUint16(central + 34, true) !== 0 || view.getUint16(central + 36, true) !== 0
      || view.getUint32(central + 38, true) !== 0) throw new TypeError('候选审阅 ZIP 条目元数据无效。');
    const nameLength = view.getUint16(central + 28, true);
    if (central + 46 + nameLength > end) throw new RangeError('候选审阅 ZIP 文件名范围不符。');
    const nameBytes = bytes.subarray(central + 46, central + 46 + nameLength); const name = decoder.decode(nameBytes);
    if (name !== names[index] || entries.has(name)) throw new TypeError('候选审阅 ZIP 文件名或顺序不符。');
    const checksum = view.getUint32(central + 16, true); const size = view.getUint32(central + 24, true);
    if (view.getUint32(central + 20, true) !== size) throw new TypeError('候选审阅 ZIP 字节数不符。');
    const local = view.getUint32(central + 42, true);
    if (local !== nextLocal || local + 30 + nameLength + size > centralStart || view.getUint32(local, true) !== 0x04034b50) {
      throw new RangeError('候选审阅 ZIP 条目范围不符。');
    }
    if (view.getUint16(local + 28, true) !== 0 || view.getUint16(local + 26, true) !== nameLength) throw new TypeError('候选审阅 ZIP 本地条目无效。');
    for (let offset = 0; offset < 24; offset += 1) {
      if (bytes[local + 4 + offset] !== bytes[central + 6 + offset]) throw new TypeError('候选审阅 ZIP 本地与目录元数据不一致。');
    }
    for (let offset = 0; offset < nameLength; offset += 1) {
      if (bytes[local + 30 + offset] !== nameBytes[offset]) throw new TypeError('候选审阅 ZIP 文件名不一致。');
    }
    const dataStart = local + 30 + nameLength; const data = bytes.subarray(dataStart, dataStart + size);
    if (crc32(data) !== checksum) throw new TypeError('候选审阅 ZIP CRC32 校验失败。');
    entries.set(name, data); nextLocal = dataStart + size; central += 46 + nameLength;
  }
  if (nextLocal !== centralStart || central !== end) throw new RangeError('候选审阅 ZIP 含未声明数据。');
  return entries;
}

export async function createCandidatePackage({currentWif, candidateWif, reviewText, reviewHtml}) {
  if (typeof currentWif !== 'string' || typeof candidateWif !== 'string' || typeof reviewText !== 'string'
    || (reviewHtml !== undefined && typeof reviewHtml !== 'string')) {
    throw new TypeError('currentWif、candidateWif、reviewText 与可选 reviewHtml 必须是字符串。');
  }
  const currentBytes = encoder.encode(currentWif); const candidateBytes = encoder.encode(candidateWif); const reviewBytes = encoder.encode(reviewText);
  const htmlBytes = reviewHtml === undefined ? null : encoder.encode(reviewHtml);
  sizeOf(currentBytes.length + candidateBytes.length + reviewBytes.length + (htmlBytes?.length ?? 0));
  const manifest = {format: 'everone-floatkeeper-candidate-package', version: htmlBytes ? 2 : 1,
    files: {['current.wif']: {bytes: currentBytes.length, sha256: await sha256(currentBytes)},
      ['candidate.wif']: {bytes: candidateBytes.length, sha256: await sha256(candidateBytes)},
      ['review.json']: {bytes: reviewBytes.length, sha256: await sha256(reviewBytes)}},
    semantics: 'current.wif and candidate.wif are the exact compared drafts; review.json is an unadopted finite review record.'};
  const payloads = [['current.wif', currentBytes], ['candidate.wif', candidateBytes], ['review.json', reviewBytes]];
  if (htmlBytes) {
    manifest.files['review.html'] = {bytes: htmlBytes.length, sha256: await sha256(htmlBytes)};
    manifest.semantics += ' review.html is a static, non-executed human review sheet.';
    payloads.push(['review.html', htmlBytes]);
  }
  payloads.push(['manifest.json', encoder.encode(JSON.stringify(manifest, null, 2) + '\n')]);
  return zipStored(payloads);
}

export async function readCandidatePackage(input) {
  const entries = readEntries(await inputBytes(input)); const manifest = JSON.parse(decoder.decode(entries.get('manifest.json')));
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || manifest.format !== 'everone-floatkeeper-candidate-package' || ![1, 2].includes(manifest.version)) throw new TypeError('候选审阅 ZIP manifest 格式或版本无效。');
  const files = manifest.files;
  const hasHtml = manifest.version === 2;
  if (!files || typeof files !== 'object' || Array.isArray(files) || Object.keys(files).length !== (hasHtml ? 4 : 3)
    || !Object.hasOwn(files, 'current.wif') || !Object.hasOwn(files, 'candidate.wif') || !Object.hasOwn(files, 'review.json')
    || hasHtml !== Object.hasOwn(files, 'review.html')) {
    throw new TypeError('候选审阅 ZIP 须声明 current.wif、candidate.wif、review.json 及版本 2 的 review.html。');
  }
  const fileNames = ['current.wif', 'candidate.wif', 'review.json', ...(hasHtml ? ['review.html'] : [])];
  for (const name of fileNames) {
    const data = entries.get(name); const metadata = files[name];
    if (!metadata || typeof metadata !== 'object' || metadata.bytes !== data.length
      || typeof metadata.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(metadata.sha256)
      || metadata.sha256 !== await sha256(data)) throw new TypeError('候选审阅 ZIP 中的 ' + name + ' 校验失败。');
  }
  return {currentWif: decoder.decode(entries.get('current.wif')), candidateWif: decoder.decode(entries.get('candidate.wif')),
    reviewText: decoder.decode(entries.get('review.json')), ...(hasHtml ? {reviewHtml: decoder.decode(entries.get('review.html'))} : {}), manifest};
}
