import {parseWholeWif} from './whole-wif.mjs';
import {validateProtectedRegions} from './protected-regions.mjs';
import {readTreadlePlan} from './handoff-package.mjs';

export const MAX_PROJECT_BYTES = 3 * 1024 * 1024;

const MAX_SOURCE_BYTES = 512 * 1024;
const encoder = new TextEncoder();
const stateFields = ['source', 'originalSource', 'limit', 'startPick', 'endPick', 'maxChanges', 'lockedPicks'];
const projectFields = ['format', 'version', ...stateFields];
const legacyFields = projectFields.filter(key => key !== 'originalSource' && key !== 'lockedPicks');
const regionStateFields = [...stateFields, 'protectedRegions'];
const regionProjectFields = [...projectFields, 'protectedRegions'];
const budgetStateFields = [...stateFields, 'maxChangedCells'];
const budgetRegionStateFields = [...regionStateFields, 'maxChangedCells'];
const budgetProjectFields = [...regionProjectFields, 'maxChangedCells'];
const undoStateFields = [...stateFields, 'previousSource'];
const undoRegionStateFields = [...regionStateFields, 'previousSource'];
const undoBudgetStateFields = [...undoStateFields, 'maxChangedCells'];
const undoBudgetRegionStateFields = [...undoRegionStateFields, 'maxChangedCells'];
const undoProjectFields = [...projectFields, 'previousSource'];
const undoRegionProjectFields = [...regionProjectFields, 'previousSource'];
const undoBudgetProjectFields = [...budgetProjectFields, 'previousSource'];
const undoBudgetRegionProjectFields = [...budgetProjectFields, 'previousSource'];

function fields(input, required) {
  if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype
    || Reflect.ownKeys(input).length !== required.length) {
    throw new TypeError('完整 WIF 工程字段不完整或含额外字段；不读取候选答案。');
  }
  const output = {};
  for (const key of required) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('完整 WIF 工程的 ' + key + ' 必须是自有数据字段。');
    }
    output[key] = descriptor.value;
  }
  return output;
}

function projectSize(text) {
  if (text.length > MAX_PROJECT_BYTES || encoder.encode(text).byteLength > MAX_PROJECT_BYTES) {
    throw new RangeError('完整工程 JSON 超过 3 MiB 上限。');
  }
}

function sourceModel(text, label) {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_SOURCE_BYTES
    || encoder.encode(text).byteLength > MAX_SOURCE_BYTES) {
    throw new RangeError(label + ' 须为非空 UTF-8 WIF 文本，且不超过 512 KiB。');
  }
  return parseWholeWif(text);
}

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 必须是 ' + minimum + '–' + maximum + ' 的整数。');
  }
  return value === 0 ? 0 : value;
}

function validatedTreadlePlan(value) {
  const descriptor = value && (typeof value === 'object' || typeof value === 'function')
    ? Object.getOwnPropertyDescriptor(value, 'generatedWifSha256') : undefined;
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
    throw new TypeError('完整工程的 treadlePlan.generatedWifSha256 必须是自有数据字段。');
  }
  return readTreadlePlan(value, descriptor.value);
}

function structureKey(model) {
  return JSON.stringify([model.columns, model.rows, model.shafts, model.treadles, model.threading,
    model.tieup?.map(tie => [...tie].sort((left, right) => left - right)) ?? null, model.risingShed, model.mode]);
}

function protectedPicks(input, rows) {
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype || input.length > rows
    || Reflect.ownKeys(input).length !== input.length + 1) {
    throw new TypeError('lockedPicks 须为无额外字段的稠密保护梭数组。');
  }
  const picks = Array.from({length: input.length}, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('lockedPicks 不能含空项或访问器。');
    }
    return integer(descriptor.value, 0, rows - 1, '保护梭号');
  });
  if (new Set(picks).size !== picks.length) throw new RangeError('lockedPicks 不能含重复保护梭号。');
  return picks.sort((left, right) => left - right);
}

function sameThreading(left, right) {
  return left.length === right.length && left.every((entry, index) => {
    const other = right[index];
    if (typeof entry === 'number' || typeof other === 'number') return entry === other;
    return Array.isArray(entry) && Array.isArray(other) && entry.length === other.length
      && entry.every((shaft, shaftIndex) => shaft === other[shaftIndex]);
  });
}

function samePicks(left, right) {
  return left.length === right.length && left.every((pick, index) => {
    const other = right[index];
    if (pick.length !== other.length) return false;
    const sortedPick = [...pick].sort((first, second) => first - second);
    const sortedOther = [...other].sort((first, second) => first - second);
    return sortedPick.every((shaft, shaftIndex) => shaft === sortedOther[shaftIndex]);
  });
}

function validateTreadleSourceWif(text, baseline) {
  const candidate = sourceModel(text, 'treadleSourceWif');
  if (candidate.columns !== baseline.columns || candidate.rows !== baseline.rows || candidate.shafts !== baseline.shafts
    || candidate.risingShed !== baseline.risingShed || !sameThreading(candidate.threading, baseline.threading)
    || !samePicks(candidate.effectiveLiftplan, baseline.effectiveLiftplan)
    || candidate.cells.length !== baseline.cells.length
    || candidate.cells.some((cell, index) => cell !== baseline.cells[index])) {
    throw new RangeError('treadleSourceWif 的尺寸、综数、升／沉综方向、完整穿综、逐梭受动综片和交点须与 originalSource 一致。');
  }
  return text;
}

function validateState(state, storedVersion) {
  const current = sourceModel(state.source, 'source');
  const original = sourceModel(state.originalSource, 'originalSource');
  if (structureKey(current) !== structureKey(original)) {
    throw new RangeError('当前稿与原稿的尺寸、穿综、系综、升沉综方向和表示模式须一致。');
  }
  const previousSource = Object.hasOwn(state, 'previousSource') ? state.previousSource : null;
  if (previousSource !== null) {
    const previous = sourceModel(previousSource, 'previousSource');
    if (previousSource === state.source || structureKey(current) !== structureKey(previous)) {
      throw new RangeError('上一版 WIF 须与当前稿机制一致，且不能是当前稿本身。');
    }
  }
  const limit = integer(state.limit, 1, 8, '浮长上限');
  const startPick = integer(state.startPick, 0, current.rows - 1, '首个可改梭号');
  const endPick = integer(state.endPick, startPick, current.rows - 1, '最后可改梭号');
  const maxChanges = integer(state.maxChanges, 0, 8, '最大修改步数');
  const lockedPicks = protectedPicks(state.lockedPicks, current.rows);
  const protectedRegions = Object.hasOwn(state, 'protectedRegions')
    ? validateProtectedRegions(state.protectedRegions, current.columns, current.rows) : [];
  const hasCellBudget = Object.hasOwn(state, 'maxChangedCells');
  const maxChangedCells = hasCellBudget
    ? integer(state.maxChangedCells, 0, current.cells.length, '实际净改格上限') : undefined;
  const hasTreadlePlan = Object.hasOwn(state, 'treadlePlan');
  const treadlePlan = hasTreadlePlan ? validatedTreadlePlan(state.treadlePlan) : undefined;
  const hasTreadleSourceWif = Object.hasOwn(state, 'treadleSourceWif');
  if (hasTreadleSourceWif && !hasTreadlePlan) throw new TypeError('treadleSourceWif 只能与 treadlePlan 一起保存。');
  const treadleSourceWif = hasTreadleSourceWif
    ? validateTreadleSourceWif(state.treadleSourceWif, original) : undefined;
  if (hasCellBudget && (current.mode !== 'liftplan' || current.treadling !== null)) {
    throw new RangeError('实际净改格上限只支持单一 [LIFTPLAN]，不支持踏法或双表示。');
  }
  const record = {format: 'everday-full-weave', version: 2, source: state.source, originalSource: state.originalSource,
    limit, startPick, endPick, maxChanges, lockedPicks};
  if (hasCellBudget) {
    record.version = 4;
    record.protectedRegions = protectedRegions;
    record.maxChangedCells = maxChangedCells;
  } else if (protectedRegions.length) {
    record.version = 3;
    record.protectedRegions = protectedRegions;
  }
  if (Object.hasOwn(state, 'previousSource')) {
    record.version = 5;
    record.previousSource = previousSource;
    record.protectedRegions = protectedRegions;
    if (hasCellBudget) record.maxChangedCells = maxChangedCells;
  }
  if (hasTreadlePlan) {
    record.version = storedVersion === 6 ? 6 : 7;
    record.treadlePlan = treadlePlan;
    if (hasTreadleSourceWif) record.treadleSourceWif = treadleSourceWif;
  }
  projectSize(JSON.stringify(record));
  return record;
}

function version6ProjectFields(input) {
  const base = Object.hasOwn(input, 'maxChangedCells') ? Object.hasOwn(input, 'protectedRegions')
    ? Object.hasOwn(input, 'previousSource') ? undoBudgetRegionProjectFields : budgetProjectFields
    : Object.hasOwn(input, 'previousSource') ? undoBudgetProjectFields : budgetProjectFields
    : Object.hasOwn(input, 'protectedRegions') ? Object.hasOwn(input, 'previousSource')
      ? undoRegionProjectFields : regionProjectFields
      : Object.hasOwn(input, 'previousSource') ? undoProjectFields : projectFields;
  return [...base, 'treadlePlan'];
}

function version7ProjectFields(input) {
  const fields = version6ProjectFields(input);
  return Object.hasOwn(input, 'treadleSourceWif') ? [...fields, 'treadleSourceWif'] : fields;
}

export function readFullProject(raw) {
  if (typeof raw === 'string') {
    projectSize(raw);
    raw = JSON.parse(raw);
  }
  const version = raw && typeof raw === 'object' ? Object.getOwnPropertyDescriptor(raw, 'version')?.value : undefined;
  const selectedFields = version === 7 ? version7ProjectFields(raw) : version === 6 ? version6ProjectFields(raw) : version === 1 ? legacyFields
    : version === 3 ? regionProjectFields : version === 4 ? budgetProjectFields : version === 5
      ? Object.hasOwn(raw, 'maxChangedCells') ? Object.hasOwn(raw, 'protectedRegions')
        ? undoBudgetRegionProjectFields : undoBudgetProjectFields
        : Object.hasOwn(raw, 'protectedRegions') ? undoRegionProjectFields : undoProjectFields : projectFields;
  const selectedInput = fields(raw, selectedFields);
  if (selectedInput.format !== 'everday-full-weave' || ![1, 2, 3, 4, 5, 6, 7].includes(selectedInput.version)) {
    throw new TypeError('只接受 everday-full-weave v1、v2、v3、v4、v5、v6 或 v7 完整工程。');
  }
  return validateState(selectedInput.version === 1
    ? {...selectedInput, originalSource: selectedInput.source, lockedPicks: []} : selectedInput, selectedInput.version);
}

export function createFullProject(state) {
  const hasRegions = state && typeof state === 'object' && Object.hasOwn(state, 'protectedRegions');
  const hasCellBudget = state && typeof state === 'object' && Object.hasOwn(state, 'maxChangedCells');
  const hasPrevious = state && typeof state === 'object' && Object.hasOwn(state, 'previousSource');
  const hasTreadlePlan = state && typeof state === 'object' && Object.hasOwn(state, 'treadlePlan');
  const hasTreadleSourceWif = state && typeof state === 'object' && Object.hasOwn(state, 'treadleSourceWif');
  const required = hasPrevious ? hasCellBudget ? hasRegions ? undoBudgetRegionStateFields : undoBudgetStateFields
    : hasRegions ? undoRegionStateFields : undoStateFields
    : hasCellBudget ? hasRegions ? budgetRegionStateFields : budgetStateFields
    : hasRegions ? regionStateFields : stateFields;
  const treadleFields = hasTreadlePlan ? ['treadlePlan', ...(hasTreadleSourceWif ? ['treadleSourceWif'] : [])]
    : hasTreadleSourceWif ? ['treadleSourceWif'] : [];
  return validateState(fields(state, [...required, ...treadleFields]));
}
