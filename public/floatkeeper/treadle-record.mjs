import {parseWholeWif} from './whole-wif.mjs';
import {readTreadlePlan} from './handoff-package.mjs';

const MAX_WIF_BYTES = 512 * 1024;
const encoder = new TextEncoder();
const recordKind = 'fixed-threading-treadle-plan';

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 必须在 ' + minimum + '–' + maximum + ' 以内。');
  }
  return value;
}

function readLimits(maxTreadles, maxPressed) {
  integer(maxTreadles, 1, 64, '可用踏板上限');
  if (maxPressed !== 1 && maxPressed !== 2) throw new RangeError('每梭同时踩踏上限只能为 1 或 2。');
  return {maxTreadles, maxPressed};
}

function readWifText(value, label) {
  if (typeof value !== 'string' || value.length === 0) throw new TypeError(label + ' 必须为非空文本。');
  const bytes = encoder.encode(value);
  if (bytes.byteLength > MAX_WIF_BYTES) throw new RangeError(label + ' 超过 512 KiB 上限。');
  return bytes;
}

async function sha256(bytes) {
  if (!globalThis.crypto?.subtle || typeof globalThis.crypto.subtle.digest !== 'function') {
    throw new TypeError('当前环境不支持 WebCrypto SHA-256。');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function copyPicks(picks) {
  return picks.map(pick => [...pick]);
}

function samePicks(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length
    && left.every((pick, index) => {
      if (!Array.isArray(pick) || !Array.isArray(right[index]) || pick.length !== right[index].length) return false;
      const leftPick = [...pick].sort((first, second) => first - second);
      const rightPick = [...right[index]].sort((first, second) => first - second);
      return leftPick.every((shaft, shaftIndex) => shaft === rightPick[shaftIndex]);
    });
}

function sameThreading(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length
    && left.every((entry, index) => {
      const other = right[index];
      if (typeof entry === 'number' || typeof other === 'number') return entry === other;
      return Array.isArray(entry) && Array.isArray(other) && entry.length === other.length
        && entry.every((shaft, shaftIndex) => shaft === other[shaftIndex]);
    });
}

function sameCells(left, right) {
  return left.length === right.length && left.every((cell, index) => cell === right[index]);
}

function compareDrafts(source, generated) {
  if (source.columns !== generated.columns || source.rows !== generated.rows || source.shafts !== generated.shafts) {
    throw new TypeError('踏板计划不得改变 WIF 经线数、梭数或综片数。');
  }
  if (source.risingShed !== generated.risingShed) throw new TypeError('踏板计划不得改变升／沉综方向。');
  if (!sameThreading(source.threading, generated.threading)) throw new TypeError('踏板计划不得改变原 THREADING 及其综片编号。');
  if (!samePicks(source.effectiveLiftplan, generated.effectiveLiftplan)) {
    throw new TypeError('踏板计划不得改变逐梭 effectiveLiftplan。');
  }
  if (!sameCells(source.cells, generated.cells)) throw new TypeError('踏板计划不得改变任何交点。');
}

function requireTreadleRepresentation(model) {
  if (model.tieup === null || model.treadling === null) {
    throw new TypeError('生成 WIF 必须包含 [TIEUP] 和 [TREADLING]。');
  }
}

function validateGeneratedPlan(model, maxTreadles, maxPressed) {
  requireTreadleRepresentation(model);
  integer(model.treadles, 1, maxTreadles, '生成 WIF 实际踏板数');
  if (model.tieup.length !== model.treadles || model.treadling.length !== model.rows) {
    throw new TypeError('生成 WIF 的实际踏板数或逐梭踏序长度不一致。');
  }
  for (const [index, pick] of model.treadling.entries()) {
    if (pick.length > maxPressed) throw new RangeError('第 ' + (index + 1) + ' 梭超过每梭同时踩踏上限。');
  }
}

export async function createTreadlePlanRecord({sourceWif, generatedWif, maxTreadles, maxPressed}) {
  const limits = readLimits(maxTreadles, maxPressed);
  const sourceBytes = readWifText(sourceWif, '来源 WIF');
  const generatedBytes = readWifText(generatedWif, '生成 WIF');
  const source = parseWholeWif(sourceWif);
  const generated = parseWholeWif(generatedWif);
  compareDrafts(source, generated);
  validateGeneratedPlan(generated, limits.maxTreadles, limits.maxPressed);
  const [sourceWifSha256, generatedWifSha256] = await Promise.all([sha256(sourceBytes), sha256(generatedBytes)]);
  return {kind: recordKind, version: 1, sourceWifSha256, generatedWifSha256, ...limits,
    actualTreadles: generated.treadles};
}

export async function inspectTreadlePlan({currentWif, record: inputRecord}) {
  const hashDescriptor = inputRecord && (typeof inputRecord === 'object' || typeof inputRecord === 'function')
    ? Object.getOwnPropertyDescriptor(inputRecord, 'generatedWifSha256') : undefined;
  const record = readTreadlePlan(inputRecord, hashDescriptor?.value);
  const currentBytes = readWifText(currentWif, '当前 WIF');
  const currentHash = await sha256(currentBytes);
  if (currentHash !== record.generatedWifSha256) throw new TypeError('当前 WIF 与踏板计划的 generatedWifSha256 不符。');
  const model = parseWholeWif(currentWif);
  validateGeneratedPlan(model, record.maxTreadles, record.maxPressed);
  if (model.treadles !== record.actualTreadles) throw new TypeError('记录的 actualTreadles 与当前 WIF 实际踏板数不符。');
  return {record: {...record}, columns: model.columns, rows: model.rows, shafts: model.shafts,
    risingShed: model.risingShed, tieup: copyPicks(model.tieup), treadling: copyPicks(model.treadling),
    picks: copyPicks(model.effectiveLiftplan)};
}

export async function verifyTreadlePlanSource({currentWif, sourceWif, record}) {
  const inspected = await inspectTreadlePlan({currentWif, record});
  const sourceBytes = readWifText(sourceWif, '来源 WIF');
  const sourceWifSha256 = await sha256(sourceBytes);
  if (sourceWifSha256 !== inspected.record.sourceWifSha256) {
    throw new TypeError('来源 WIF 与踏板计划的 sourceWifSha256 不符。');
  }
  const source = parseWholeWif(sourceWif);
  const generated = parseWholeWif(currentWif);
  compareDrafts(source, generated);
  return {verified: true, sourceWifSha256, generatedWifSha256: inspected.record.generatedWifSha256,
    columns: inspected.columns, rows: inspected.rows, shafts: inspected.shafts, crossings: inspected.rows * inspected.columns};
}
