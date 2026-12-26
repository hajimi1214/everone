import { validateDraft, validateThreading } from './engine.mjs';
import { deriveTreadleChoices } from './loom.mjs';

function fields(input, required, label) {
  if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype
    || Reflect.ownKeys(input).length !== required.length) {
    throw new TypeError(`${label} 字段不完整或含额外字段。`);
  }
  const output = {};
  for (const key of required) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(`${label}.${key} 必须是自有数据字段。`);
    }
    output[key] = descriptor.value;
  }
  return output;
}

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${label} 必须是 ${minimum}–${maximum} 的整数。`);
  }
  return value;
}

function boolean(value, label) {
  if (typeof value !== 'boolean') throw new TypeError(`${label} 必须是布尔值。`);
  return value;
}

function dense(input, minimum, maximum, label, read) {
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype
    || input.length < minimum || input.length > maximum || Reflect.ownKeys(input).length !== input.length + 1) {
    throw new TypeError(`${label} 必须是长度 ${minimum}–${maximum} 的稠密数组。`);
  }
  return Array.from({ length: input.length }, (_, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError(`${label} 不能含空项或访问器。`);
    return read(descriptor.value);
  });
}

function fixedTieup(input, columns) {
  if (input === null) return null;
  const source = fields(input, ['shafts', 'risingShed', 'threading', 'ties'], '来源系综');
  const shafts = integer(source.shafts, 1, 256, '来源系综综片数');
  const readShaft = value => integer(value, 1, shafts, '来源综片编号');
  const threading = dense(source.threading, columns, columns, '来源原始穿综编号', readShaft);
  const ties = dense(source.ties, 1, 256, '来源踏板绑法', tie => {
    const result = dense(tie, 0, shafts, '单块踏板绑法', readShaft);
    if (new Set(result).size !== result.length) throw new TypeError('同块踏板不能重复绑同片综。');
    return result;
  });
  return { shafts, risingShed: boolean(source.risingShed, '升／沉综方向'), threading, ties };
}

function sourceWeaving(input, draft) {
  if (input === null) return null;
  const source = fields(input, ['columns', 'rows', 'threading', 'fixedTieup'], '来源织机关系');
  if (source.columns !== draft.columns || source.rows !== draft.rows) throw new RangeError('来源织机关系与当前组织图尺寸不一致。');
  const sourceThreading = dense(source.threading, draft.columns, draft.columns, '来源同综关系',
    value => integer(value, 1, draft.columns, '同综组号'));
  const threading = validateThreading(sourceThreading, draft.columns);
  if (sourceThreading.some((shaft, index) => shaft !== threading[index])) {
    throw new RangeError('工程中的同综关系须已按首次出现顺序编号；不能在读取时默默改号。');
  }
  const tieup = fixedTieup(source.fixedTieup, draft.columns);
  if (tieup !== null) {
    const originalGroups = validateThreading(tieup.threading, draft.columns);
    if (threading.some((shaft, index) => shaft !== originalGroups[index])) {
      throw new RangeError('来源同综关系与原系综穿综编号不相容。');
    }
  }
  return { columns: draft.columns, rows: draft.rows, threading, fixedTieup: tieup };
}

function repeatRecord(input, draft) {
  if (input === null) return null;
  const record = fields(input, ['sourceColumns', 'sourceRows', 'columns', 'rows', 'columnCopies', 'rowCopies'], '周期单元记录');
  const sourceColumns = integer(record.sourceColumns, 4, 256, '来源经线数记录');
  const sourceRows = integer(record.sourceRows, 4, 256, '来源梭数记录');
  const columnCopies = integer(record.columnCopies, 1, 64, '经向重复次数记录');
  const rowCopies = integer(record.rowCopies, 1, 64, '纬向重复次数记录');
  if (record.columns !== draft.columns || record.rows !== draft.rows
    || sourceColumns !== columnCopies * draft.columns || sourceRows !== rowCopies * draft.rows) {
    throw new RangeError('周期单元记录的来源尺寸、次数和当前尺寸不相符。');
  }
  return { sourceColumns, sourceRows, columns: draft.columns, rows: draft.rows, columnCopies, rowCopies };
}

export function validateWeavingProject(input) {
  const source = fields(input, ['format', 'schemaVersion', 'draft', 'sourceWeaving', 'repeat', 'settings', 'originalDraft'], '修补工程');
  if (source.format !== 'everone-floatkeeper-project' || source.schemaVersion !== 1) {
    throw new TypeError('只接受 Floatkeeper 修补工程版本 1。');
  }
  const draft = validateDraft(source.draft);
  const weaving = sourceWeaving(source.sourceWeaving, draft);
  const repeat = repeatRecord(source.repeat, draft);
  const options = fields(source.settings, ['maxShafts', 'keepThreading', 'keepTieup', 'maxPresses', 'requireInterlaced', 'maxNodes'], '修补条件');
  const settings = {
    maxShafts: options.maxShafts === null ? null : integer(options.maxShafts, 1, draft.columns, '综片上限'),
    keepThreading: boolean(options.keepThreading, '保留同综关系'),
    keepTieup: boolean(options.keepTieup, '保留原系综'),
    maxPresses: integer(options.maxPresses, 1, 2, '每梭踏板上限'),
    requireInterlaced: boolean(options.requireInterlaced, '整线抽离条件'),
    maxNodes: integer(options.maxNodes, 2000, 240000, '搜索节点预算')
  };
  if (![2000, 12000, 60000, 240000].includes(settings.maxNodes)) throw new RangeError('工程搜索预算须是页面提供的四个选项之一。');
  if (settings.keepThreading && weaving === null) throw new RangeError('保留穿综条件缺少来源同综关系。');
  if (settings.keepTieup) {
    if (!settings.keepThreading || weaving?.fixedTieup === null || weaving === null) {
      throw new RangeError('固定原系综必须同时保留其来源穿综。');
    }
    deriveTreadleChoices(weaving.fixedTieup, settings.maxPresses);
  }
  const originalDraft = source.originalDraft === null ? null : validateDraft(source.originalDraft);
  if (originalDraft !== null && (originalDraft.columns !== draft.columns || originalDraft.rows !== draft.rows)) {
    throw new RangeError('未修改原稿与当前修补工程尺寸须一致。');
  }
  return { format: source.format, schemaVersion: 1, draft, sourceWeaving: weaving, repeat, settings, originalDraft };
}
