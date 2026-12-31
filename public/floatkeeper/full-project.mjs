import {parseWholeWif, MAX_WIF_BYTES, replaceThreading} from './whole-wif.mjs';
import {validateProtectedRegions} from './protected-regions.mjs';
import {readTreadlePlan} from './handoff-package.mjs';
import {LIFTPLAN_SEQUENCE_LIMITS} from './liftplan-sequence.mjs';

export const MAX_PROJECT_BYTES = 32 * 1024 * 1024;
export const MAX_CHECKPOINTS = 8;
export const MAX_CHECKPOINT_NAME_LENGTH = 80;
export const MAX_SEQUENCE_SUBSET_SHAFTS = LIFTPLAN_SEQUENCE_LIMITS.allShaftSubsetLimit;

const MAX_SOURCE_BYTES = MAX_WIF_BYTES;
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

function checkpointRecords(input, current) {
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype
    || input.length > MAX_CHECKPOINTS || Reflect.ownKeys(input).length !== input.length + 1) {
    throw new TypeError('版本快照须为不超过 ' + MAX_CHECKPOINTS + ' 个的稠密数组。');
  }
  const names = new Set();
  const records = Array.from({length: input.length}, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('版本快照不能含空项或访问器。');
    }
    const value = descriptor.value;
    if (!value || Object.getPrototypeOf(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== 2) throw new TypeError('版本快照字段不完整或含额外字段。');
    const name = Object.getOwnPropertyDescriptor(value, 'name');
    const source = Object.getOwnPropertyDescriptor(value, 'source');
    if (!name?.enumerable || !Object.hasOwn(name, 'value') || typeof name.value !== 'string'
      || name.value.trim().length === 0 || name.value.length > MAX_CHECKPOINT_NAME_LENGTH) {
      throw new RangeError('版本快照名称须为 1–' + MAX_CHECKPOINT_NAME_LENGTH + ' 个字符。');
    }
    if (!source?.enumerable || !Object.hasOwn(source, 'value')) throw new TypeError('版本快照来源须是自有文本字段。');
    if (names.has(name.value)) throw new RangeError('版本快照名称不能重复。');
    names.add(name.value);
    const snapshot = sourceModel(source.value, '版本快照来源');
    if (structureKey(snapshot) !== structureKey(current)) throw new RangeError('版本快照必须与当前稿保持相同 WIF 结构。');
    return {name: name.value, source: source.value};
  });
  return records;
}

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
    throw new RangeError('完整工程 JSON 超过 32 MiB 上限。');
  }
}

function sourceModel(text, label) {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_SOURCE_BYTES
    || encoder.encode(text).byteLength > MAX_SOURCE_BYTES) {
    throw new RangeError(label + ' 须为非空 UTF-8 WIF 文本，且不超过 8 MiB。');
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

function sameCoreStructure(left, right) {
  return left.columns === right.columns && left.shafts === right.shafts && left.treadles === right.treadles
    && left.risingShed === right.risingShed && left.mode === right.mode && sameThreading(left.threading, right.threading)
    && samePicks(left.tieup ?? [], right.tieup ?? []);
}

function structuralPickChange(value, current, previous) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype
    || Reflect.ownKeys(value).length !== 2 || !Object.hasOwn(value, 'kind') || !Object.hasOwn(value, 'pick')) {
    throw new TypeError('结构变更撤销映射必须恰含 kind 和 pick。');
  }
  const kind = Object.getOwnPropertyDescriptor(value, 'kind');
  const pick = Object.getOwnPropertyDescriptor(value, 'pick');
  if (!kind?.enumerable || !Object.hasOwn(kind, 'value') || !pick?.enumerable || !Object.hasOwn(pick, 'value')) {
    throw new TypeError('结构变更撤销映射必须使用自有数据字段。');
  }
  if (!['insertion', 'deletion'].includes(kind.value) || !Number.isSafeInteger(pick.value) || pick.value < 0) {
    throw new RangeError('结构变更撤销映射的 kind 或零基梭号无效。');
  }
  if (!sameCoreStructure(current, previous)) throw new RangeError('结构变更撤销只能增删梭，不能改变其他 WIF 结构。');
  const insertion = kind.value === 'insertion';
  if (current.rows !== previous.rows + (insertion ? 1 : -1)
    || pick.value >= (insertion ? current.rows : previous.rows)) throw new RangeError('结构变更撤销映射与梭数不一致。');
  return {kind: kind.value, pick: pick.value};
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

function validatedThreadingUndo(value, currentSource, current) {
  const undo = fields(value, ['previousSource', 'prefixRows']);
  const {previousSource} = undo;
  if (typeof previousSource !== 'string' || previousSource === currentSource) {
    throw new RangeError('单经穿综撤销须引用一份不同的修前 WIF。');
  }
  const previous = sourceModel(previousSource, 'previousSource');
  integer(undo.prefixRows, 1, current.rows - 1, 'threadingUndo.prefixRows');
  const changedColumns = [];
  for (let column = 0; column < current.columns; column += 1) {
    if (!sameThreading([previous.threading[column]], [current.threading[column]])) changedColumns.push(column);
  }
  if (changedColumns.length !== 1) throw new RangeError('单经撤销只接受一根经线的 THREADING 变化。');
  const column = changedColumns[0];
  if (replaceThreading(previousSource, column + 1, [].concat(current.threading[column])) !== currentSource) {
    throw new RangeError('单经撤销 WIF 必须只在一项 THREADING 赋值上与修前稿不同。');
  }
  for (let index = 0; index < undo.prefixRows * current.columns; index += 1) {
    if (previous.cells[index] !== current.cells[index]) {
      throw new RangeError('单经撤销的已登记前缀在第 ' + (Math.floor(index / current.columns) + 1)
        + ' 梭、第 ' + (index % current.columns + 1) + ' 根经线交点发生变化。');
    }
  }
  return {previousSource, prefixRows: undo.prefixRows};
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
  const hasPreviousSource = Object.hasOwn(state, 'previousSource');
  const hasThreadingUndo = Object.hasOwn(state, 'threadingUndo');
  const hasStructuralPreviousSource = Object.hasOwn(state, 'structuralPreviousSource');
  const hasStructuralPickChange = Object.hasOwn(state, 'structuralPreviousPickChange');
  if (hasStructuralPreviousSource !== hasStructuralPickChange) {
    throw new TypeError('结构变更撤销必须同时提供旧 WIF 与已确认的梭序映射。');
  }
  if (hasPreviousSource && hasThreadingUndo) throw new TypeError('普通 previousSource 撤销与 threadingUndo 不能同时存在。');
  if (hasStructuralPreviousSource && (hasPreviousSource || hasThreadingUndo)) {
    throw new TypeError('结构变更撤销不能与普通撤销或单经穿综撤销同时存在。');
  }
  if (hasThreadingUndo && state.originalSource !== state.source) {
    throw new RangeError('单经修正工程须以当前修正 WIF 为基准。');
  }
  const threadingUndo = hasThreadingUndo ? validatedThreadingUndo(state.threadingUndo, state.source, current) : null;
  const previousSource = hasPreviousSource ? state.previousSource : null;
  if (previousSource !== null) {
    const previous = sourceModel(previousSource, 'previousSource');
    if (previousSource === state.source || structureKey(current) !== structureKey(previous)) {
      throw new RangeError('上一版 WIF 须与当前稿机制一致，且不能是当前稿本身。');
    }
  }
  const structuralPreviousSource = hasStructuralPreviousSource ? state.structuralPreviousSource : null;
  const structuralPreviousPickChange = hasStructuralPickChange
    ? structuralPickChange(state.structuralPreviousPickChange, current, sourceModel(state.structuralPreviousSource, 'structuralPreviousSource'))
    : null;
  if (structuralPreviousSource !== null) {
    const structuralPrevious = sourceModel(structuralPreviousSource, 'structuralPreviousSource');
    if (structuralPreviousSource === state.source || structureKey(current) === structureKey(structuralPrevious)) {
      throw new RangeError('结构变更撤销稿必须与当前稿不同结构，且不能是当前稿本身。');
    }
  }
  const limit = integer(state.limit, 1, 64, '浮长上限');
  const startPick = integer(state.startPick, 0, current.rows - 1, '首个可改梭号');
  const endPick = integer(state.endPick, startPick, current.rows - 1, '最后可改梭号');
  const maxChanges = integer(state.maxChanges, 0, 8, '最大修改步数');
  const lockedPicks = protectedPicks(state.lockedPicks, current.rows);
  const protectedRegions = Object.hasOwn(state, 'protectedRegions')
    ? validateProtectedRegions(state.protectedRegions, current.columns, current.rows) : [];
  const hasCellBudget = Object.hasOwn(state, 'maxChangedCells');
  const maxChangedCells = hasCellBudget
    ? integer(state.maxChangedCells, 0, current.cells.length, '实际净改格上限') : undefined;
  const hasSequenceActionDomain = Object.hasOwn(state, 'sequenceActionDomain');
  const sequenceActionDomain = hasSequenceActionDomain ? state.sequenceActionDomain : undefined;
  if (hasSequenceActionDomain && !['per-pick-single-shaft-toggle', 'per-pick-original-shaft-subsets'].includes(sequenceActionDomain)) {
    throw new RangeError('工程序列动作域无效。');
  }
  if (sequenceActionDomain === 'per-pick-original-shaft-subsets'
    && (current.mode !== 'liftplan' || current.shafts > MAX_SEQUENCE_SUBSET_SHAFTS)) {
    throw new RangeError('任意原综片子集动作域只支持最多 ' + MAX_SEQUENCE_SUBSET_SHAFTS + ' 片综的原生 LIFTPLAN 工程。');
  }
  const hasTreadlePlan = Object.hasOwn(state, 'treadlePlan');
  const treadlePlan = hasTreadlePlan ? validatedTreadlePlan(state.treadlePlan) : undefined;
  const hasTreadleSourceWif = Object.hasOwn(state, 'treadleSourceWif');
  if (hasTreadleSourceWif && !hasTreadlePlan) throw new TypeError('treadleSourceWif 只能与 treadlePlan 一起保存。');
  const treadleSourceWif = hasTreadleSourceWif
    ? validateTreadleSourceWif(state.treadleSourceWif, original) : undefined;
  const hasCheckpoints = Object.hasOwn(state, 'checkpoints');
  const checkpoints = hasCheckpoints ? checkpointRecords(state.checkpoints, current) : undefined;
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
  if (storedVersion === 8 || hasCheckpoints && checkpoints.length) {
    record.version = 8;
    record.checkpoints = checkpoints;
  }
  if (storedVersion === 9 || hasThreadingUndo) {
    record.version = 9;
    record.threadingUndo = threadingUndo;
    record.checkpoints = checkpoints ?? [];
  }
  if (storedVersion === 10 || hasStructuralPreviousSource) {
    record.version = 10;
    record.structuralPreviousSource = structuralPreviousSource;
    record.structuralPreviousPickChange = structuralPreviousPickChange;
  }
  if (storedVersion === 11 || hasSequenceActionDomain) {
    record.version = 11;
    record.sequenceActionDomain = sequenceActionDomain;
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

function version8ProjectFields(input) {
  const base = Object.hasOwn(input, 'maxChangedCells') ? Object.hasOwn(input, 'protectedRegions')
    ? Object.hasOwn(input, 'previousSource') ? undoBudgetRegionProjectFields : budgetProjectFields
    : Object.hasOwn(input, 'previousSource') ? undoBudgetProjectFields : budgetProjectFields
    : Object.hasOwn(input, 'protectedRegions') ? Object.hasOwn(input, 'previousSource')
      ? undoRegionProjectFields : regionProjectFields
      : Object.hasOwn(input, 'previousSource') ? undoProjectFields : projectFields;
  return [...base, ...(Object.hasOwn(input, 'treadlePlan') ? ['treadlePlan'] : []),
    ...(Object.hasOwn(input, 'treadleSourceWif') ? ['treadleSourceWif'] : []), 'checkpoints'];
}

function version9ProjectFields(input) {
  return [...version8ProjectFields(input), 'threadingUndo'];
}

function version10ProjectFields(input, requireStructural = true) {
  const base = version8ProjectFields(input).filter(key => key !== 'checkpoints');
  return [...base, ...(Object.hasOwn(input, 'checkpoints') ? ['checkpoints'] : []),
    ...(Object.hasOwn(input, 'threadingUndo') ? ['threadingUndo'] : []),
    ...(requireStructural || Object.hasOwn(input, 'structuralPreviousSource') || Object.hasOwn(input, 'structuralPreviousPickChange')
      ? ['structuralPreviousSource', 'structuralPreviousPickChange'] : [])];
}

export function readFullProject(raw) {
  if (typeof raw === 'string') {
    projectSize(raw);
    raw = JSON.parse(raw);
  }
  const version = raw && typeof raw === 'object' ? Object.getOwnPropertyDescriptor(raw, 'version')?.value : undefined;
  const selectedFields = version === 11 ? [...version10ProjectFields(raw, false), 'sequenceActionDomain']
    : version === 10 ? version10ProjectFields(raw) : version === 9 ? version9ProjectFields(raw) : version === 8 ? version8ProjectFields(raw) : version === 7 ? version7ProjectFields(raw) : version === 6 ? version6ProjectFields(raw) : version === 1 ? legacyFields
    : version === 3 ? regionProjectFields : version === 4 ? budgetProjectFields : version === 5
      ? Object.hasOwn(raw, 'maxChangedCells') ? Object.hasOwn(raw, 'protectedRegions')
        ? undoBudgetRegionProjectFields : undoBudgetProjectFields
        : Object.hasOwn(raw, 'protectedRegions') ? undoRegionProjectFields : undoProjectFields : projectFields;
  const selectedInput = fields(raw, selectedFields);
  if (selectedInput.format !== 'everday-full-weave' || ![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].includes(selectedInput.version)) {
    throw new TypeError('只接受 everday-full-weave v1–v11 完整工程。');
  }
  return validateState(selectedInput.version === 1
    ? {...selectedInput, originalSource: selectedInput.source, lockedPicks: []} : selectedInput, selectedInput.version);
}

export function createFullProject(state) {
  const hasRegions = state && typeof state === 'object' && Object.hasOwn(state, 'protectedRegions');
  const hasCellBudget = state && typeof state === 'object' && Object.hasOwn(state, 'maxChangedCells');
  const hasSequenceActionDomain = state && typeof state === 'object' && Object.hasOwn(state, 'sequenceActionDomain');
  const hasPrevious = state && typeof state === 'object' && Object.hasOwn(state, 'previousSource');
  const hasThreadingUndo = state && typeof state === 'object' && Object.hasOwn(state, 'threadingUndo');
  const hasStructuralPreviousSource = state && typeof state === 'object' && Object.hasOwn(state, 'structuralPreviousSource');
  const hasStructuralPickChange = state && typeof state === 'object' && Object.hasOwn(state, 'structuralPreviousPickChange');
  const hasTreadlePlan = state && typeof state === 'object' && Object.hasOwn(state, 'treadlePlan');
  const hasTreadleSourceWif = state && typeof state === 'object' && Object.hasOwn(state, 'treadleSourceWif');
  const hasCheckpoints = state && typeof state === 'object' && Object.hasOwn(state, 'checkpoints')
    && Array.isArray(state.checkpoints) && state.checkpoints.length > 0;
  const baseRequired = hasPrevious ? hasCellBudget ? hasRegions ? undoBudgetRegionStateFields : undoBudgetStateFields
    : hasRegions ? undoRegionStateFields : undoStateFields
    : hasCellBudget ? hasRegions ? budgetRegionStateFields : budgetStateFields
    : hasRegions ? regionStateFields : stateFields;
  if (hasStructuralPreviousSource !== hasStructuralPickChange) throw new TypeError('结构变更撤销 WIF 与梭序映射须成对保存。');
  const required = hasStructuralPreviousSource ? [...baseRequired, 'structuralPreviousSource', 'structuralPreviousPickChange']
    : hasThreadingUndo ? [...baseRequired, 'threadingUndo'] : baseRequired;
  const treadleFields = hasTreadlePlan ? ['treadlePlan', ...(hasTreadleSourceWif ? ['treadleSourceWif'] : [])]
    : hasTreadleSourceWif ? ['treadleSourceWif'] : [];
  return validateState(fields(state, [...required, ...treadleFields, ...(hasCheckpoints ? ['checkpoints'] : []),
    ...(hasSequenceActionDomain ? ['sequenceActionDomain'] : [])]));
}
