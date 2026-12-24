import { analyzePassage } from './engine.mjs';

export const MAX_PACKET_BYTES = 131072;
const profiles = new Set(['mark-strip', 'punctuation-fold', 'nfc-control']);

function requireKeys(value, keys, description) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(description + '必须是对象。');
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(description + '必须是普通对象。');
  const actualKeys = Reflect.ownKeys(value);
  if (actualKeys.length !== keys.length || actualKeys.some((key) => !keys.includes(key))) throw new TypeError(description + '字段不符合交接协议。');
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError(description + '不能包含访问器字段。');
  }
}

function validateText(value, maximum, description) {
  if (typeof value !== 'string') throw new TypeError(description + '必须为字符串。');
  const characters = Array.from(value);
  if (characters.length > maximum) throw new RangeError(description + '超过协议长度。');
  if (characters.some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint >= 0xd800 && codePoint <= 0xdfff;
  })) throw new TypeError(description + '含未配对 UTF-16 代理项。');
  return value;
}

export function createHandoffPacket(source) {
  const result = analyzePassage(source);
  const mode = result.repair.mode === 'carry-original' ? 'carry-original' : 'key-only';
  return {
    format: 'everone-name-passage',
    schemaVersion: 1,
    profile: result.profile,
    mode,
    records: ['a', 'b'].map((key) => {
      const record = { id: key.toUpperCase(), searchKey: result.repair.downstreamValue[key] };
      if (mode === 'carry-original') record.original = result.original[key];
      return record;
    })
  };
}

export function validateHandoffPacket(source) {
  requireKeys(source, ['format', 'schemaVersion', 'profile', 'mode', 'records'], '交接包');
  if (source.format !== 'everone-name-passage' || source.schemaVersion !== 1) throw new TypeError('不支持的交接包格式或版本。');
  if (!profiles.has(source.profile)) throw new TypeError('不支持的字段变换。');
  if (source.mode !== 'key-only' && source.mode !== 'carry-original') throw new TypeError('不支持的交接模式。');
  if (!Array.isArray(source.records) || source.records.length !== 2) throw new TypeError('此实验必须保留 A、B 两条独立记录。');
  const carriesOriginal = source.mode === 'carry-original';
  const records = source.records.map((record, index) => {
    requireKeys(record, carriesOriginal ? ['id', 'searchKey', 'original'] : ['id', 'searchKey'], '记录 ' + (index + 1));
    const id = index === 0 ? 'A' : 'B';
    if (record.id !== id) throw new TypeError('两条记录须依次为 A、B，不能因键相同合并记录。');
    const normalized = { id, searchKey: validateText(record.searchKey, 2048, id + ' 的搜索键') };
    if (carriesOriginal) normalized.original = validateText(record.original, 120, id + ' 的随行原文');
    return normalized;
  });
  if (carriesOriginal) {
    const calculated = analyzePassage({ a: records[0].original, b: records[1].original, profile: source.profile, repairMode: 'carry-original' });
    if (records[0].searchKey !== calculated.repair.searchKey.a || records[1].searchKey !== calculated.repair.searchKey.b) throw new TypeError('随行原文与声明规则算出的搜索键不一致。');
  }
  return { format: source.format, schemaVersion: 1, profile: source.profile, mode: source.mode, records };
}

export function parseHandoffPacket(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_PACKET_BYTES) throw new RangeError('交接包必须是 128 KiB 以内的 JSON 文本。');
  let value;
  try { value = JSON.parse(text); } catch { throw new SyntaxError('交接包不是有效 JSON。'); }
  return validateHandoffPacket(value);
}

export function summarizeHandoffPacket(source) {
  const packet = validateHandoffPacket(source);
  const missingOriginal = packet.mode === 'key-only';
  return {
    mode: packet.mode,
    records: packet.records.map((record) => ({ id: record.id, searchKey: record.searchKey, original: missingOriginal ? null : record.original, displayValue: missingOriginal ? record.searchKey : record.original })),
    sameSearchKey: packet.records[0].searchKey === packet.records[1].searchKey,
    sameOriginal: missingOriginal ? null : packet.records[0].original === packet.records[1].original,
    missingOriginal,
    receivedRecordCount: 2
  };
}
