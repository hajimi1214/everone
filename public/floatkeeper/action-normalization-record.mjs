import {normalizeExplicitEmptyActions, parseWholeWif as parseWholeWif} from './whole-wif.mjs';

export const ACTION_NORMALIZATION_FORMAT = 'everone-floatkeeper-action-normalization';
export const ACTION_NORMALIZATION_VERSION = 1;
const MAX_RECORD_BYTES = 1024 * 1024;
const encoder = new TextEncoder();
const recordKeys = ['format', 'version', 'sourceWifSha256', 'normalizedWifSha256', 'sections', 'semantic', 'claims'];

async function digestText(value) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function sameSemantic(left, right) {
  return left.mode === right.mode && left.columns === right.columns && left.rows === right.rows
    && left.shafts === right.shafts && left.treadles === right.treadles
    && left.crossingCells === right.crossingCells
    && JSON.stringify(left.threading) === JSON.stringify(right.threading)
    && JSON.stringify(left.tieup) === JSON.stringify(right.tieup)
    && JSON.stringify(left.treadling) === JSON.stringify(right.treadling)
    && JSON.stringify(left.liftplan) === JSON.stringify(right.liftplan)
    && JSON.stringify(left.cells) === JSON.stringify(right.cells);
}

export async function createActionNormalizationRecord({sourceWif, normalizedWif}) {
  if (typeof sourceWif !== 'string' || typeof normalizedWif !== 'string'
    || encoder.encode(sourceWif).byteLength > 512 * 1024 || encoder.encode(normalizedWif).byteLength > 512 * 1024) {
    throw new RangeError('原稿与兼容化 WIF 均须为不超过 512 KiB 的 UTF-8 文本。');
  }
  const original = parseWholeWif(sourceWif);
  const expectedWif = normalizeExplicitEmptyActions(sourceWif);
  if (expectedWif === sourceWif) throw new TypeError('源 WIF 没有显式空值或缺失动作行。');
  if (expectedWif !== normalizedWif) throw new TypeError('兼容化 WIF 与从原稿重算的零动作副本不完全一致。');
  const repaired = parseWholeWif(normalizedWif);
  const unchanged = sameSemantic(original, repaired);
  if (!unchanged) throw new TypeError('兼容化前后 WIF 的完整组织语义不一致。');
  const sections = {};
  for (const name of ['TIEUP', 'TREADLING', 'LIFTPLAN']) {
    const diagnostics = original.actionRowDiagnostics?.[name];
    if (!diagnostics) continue;
    const zeroedRows = [...diagnostics.explicitEmptyRows];
    const insertedRows = [...diagnostics.missingRows];
    sections[name] = {zeroedRows, insertedRows,
      outputRows: [...zeroedRows, ...insertedRows].sort((left, right) => left - right)};
  }
  return {
    format: ACTION_NORMALIZATION_FORMAT,
    version: ACTION_NORMALIZATION_VERSION,
    sourceWifSha256: await digestText(sourceWif),
    normalizedWifSha256: await digestText(normalizedWif),
    sections,
    semantic: {mode: repaired.mode, columns: repaired.columns, rows: repaired.rows,
      shafts: repaired.shafts, treadles: repaired.treadles, crossingCells: repaired.cells.length,
      unchanged},
    claims: [
      'The normalized WIF is a separate local output; the source WIF was not replaced.',
      'Zeroed and inserted rows are numeric zero actions, not inferred design intent.',
      'SHA-256 values identify file bytes but do not authenticate source, author, CAD, or loom compatibility.'
    ]
  };
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError('兼容化记录只能包含普通 JSON 对象。');
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean'
    || typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  throw new TypeError('兼容化记录含不支持的 JSON 值。');
}

export async function verifyActionNormalizationRecord({record, sourceWif, normalizedWif}) {
  if (typeof record === 'string') {
    if (encoder.encode(record).byteLength > MAX_RECORD_BYTES) throw new RangeError('兼容化记录超过 1 MiB。');
    record = JSON.parse(record);
  }
  if (!record || typeof record !== 'object' || Array.isArray(record) || Object.getPrototypeOf(record) !== Object.prototype
    || Object.keys(record).length !== recordKeys.length || recordKeys.some(key => !Object.hasOwn(record, key))
    || record.format !== ACTION_NORMALIZATION_FORMAT || record.version !== ACTION_NORMALIZATION_VERSION) {
    throw new TypeError('兼容化记录格式、版本或字段不符。');
  }
  const expected = await createActionNormalizationRecord({sourceWif, normalizedWif});
  if (canonical(record) !== canonical(expected)) {
    throw new TypeError('记录与所选两份 WIF 的指纹、补零行或重解析语义不符。');
  }
  return {verified: true, record: expected};
}
