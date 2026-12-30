export const MAX_READING_BOOKMARK_BYTES = 32768;

import {MAX_SHAFTS_AND_TREADLES, MAX_WIF_BYTES, WHOLE_WIF_LIMITS} from './whole-wif.mjs';

const MAX_SOURCE_BYTES = MAX_WIF_BYTES;
const MAX_DIMENSION = WHOLE_WIF_LIMITS.dimension;
const MAX_SHAFTS = MAX_SHAFTS_AND_TREADLES;
const encoder = new TextEncoder();
const schema = 'everone-floatkeeper-reading-bookmark';
const identityFields = ['wifSha256', 'columns', 'rows', 'shafts', 'risingShed', 'shaftOrder'];
const bookmarkFields = ['schema', 'version', 'identity', 'pick'];

function fields(input, required, label, exact = true) {
  if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype
    || (exact && Reflect.ownKeys(input).length !== required.length)) {
    throw new TypeError(label + ' 须为字段完整、无额外字段的普通对象。');
  }
  const output = {};
  for (const key of required) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + ' 的 ' + key + ' 必须是可枚举的自有数据字段，不能使用访问器。');
    }
    output[key] = descriptor.value;
  }
  return output;
}

function integer(value, maximum, label) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new RangeError(label + ' 必须是 1–' + maximum + ' 的整数。');
  }
  return value;
}

function shaftOrder(input, shafts) {
  if (input === null) return null;
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype
    || input.length !== shafts || Reflect.ownKeys(input).length !== shafts + 1) {
    throw new TypeError('综位映射须为 null 或无额外字段的完整稠密置换数组。');
  }
  const seen = new Set();
  return Array.from({length: shafts}, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('综位映射不能含空项、访问器或不可枚举项。');
    }
    const shaft = integer(descriptor.value, shafts, '映射中的原 WIF 综号');
    if (seen.has(shaft)) throw new TypeError('综位映射必须是完整置换，不能重复综号。');
    seen.add(shaft);
    return shaft;
  });
}

function layout(source) {
  const columns = integer(source.columns, MAX_DIMENSION, '经线数');
  const rows = integer(source.rows, MAX_DIMENSION, '梭数');
  const shafts = integer(source.shafts, MAX_SHAFTS, '综片数');
  if (typeof source.risingShed !== 'boolean') throw new TypeError('升／沉综方向必须是布尔值。');
  return {columns, rows, shafts, risingShed: source.risingShed, shaftOrder: shaftOrder(source.shaftOrder, shafts)};
}

function readIdentity(input) {
  const source = fields(input, identityFields, '阅读身份');
  if (typeof source.wifSha256 !== 'string' || source.wifSha256.length !== 64
    || !/^[0-9a-f]{64}$/u.test(source.wifSha256)) {
    throw new TypeError('阅读身份的 WIF SHA-256 必须是 64 位小写十六进制字符串。');
  }
  return {wifSha256: source.wifSha256, ...layout(source)};
}

export async function createReadingIdentity(source, sheet) {
  if (typeof source !== 'string' || source.length === 0) {
    throw new TypeError('原始 WIF 须为非空文本。');
  }
  if (source.length > MAX_SOURCE_BYTES) throw new RangeError('原始 WIF 超过 8 MiB 上限。');
  const bytes = encoder.encode(source);
  if (bytes.byteLength > MAX_SOURCE_BYTES) throw new RangeError('原始 WIF 超过 8 MiB 上限。');
  const reading = fields(sheet, ['columns', 'rows', 'shafts', 'risingShed', 'machineOrder'], '阅读单', false);
  const dimensions = layout({...reading, shaftOrder: reading.machineOrder});
  if (!globalThis.crypto?.subtle) throw new TypeError('当前环境不支持原始 WIF 的 SHA-256 校验。');
  let digest;
  try {
    digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  } catch {
    throw new TypeError('无法计算原始 WIF 的 SHA-256。');
  }
  const wifSha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return {wifSha256, ...dimensions};
}

export function createReadingBookmark(identity, pick) {
  const reading = readIdentity(identity);
  return {schema, version: 1, identity: reading, pick: integer(pick, reading.rows, '阅读梭号')};
}

export function readReadingBookmark(data, identity) {
  if (typeof data === 'string') {
    if (data.length > MAX_READING_BOOKMARK_BYTES || encoder.encode(data).byteLength > MAX_READING_BOOKMARK_BYTES) {
      throw new RangeError('阅读书签 JSON 超过 32 KiB 上限。');
    }
    try {
      data = JSON.parse(data);
    } catch {
      throw new TypeError('阅读书签必须是有效的 JSON。');
    }
  }
  const record = fields(data, bookmarkFields, '阅读书签');
  if (record.schema !== schema || record.version !== 1) {
    throw new TypeError('不支持的阅读书签格式或版本。');
  }
  const bookmark = createReadingBookmark(record.identity, record.pick);
  const current = readIdentity(identity);
  if (JSON.stringify(bookmark.identity) !== JSON.stringify(current)) {
    throw new TypeError('阅读书签与当前 WIF 原文、尺寸、升沉综方向或综位映射不一致。');
  }
  return bookmark.pick;
}
