import {parseWholeWif, WHOLE_WIF_LIMITS} from './whole-wif.mjs';
import {scanWholeDraft} from './whole-analysis.mjs';

const optionKeys = ['every', 'firstAction', 'secondAction', 'order', 'limit'];

function ordinaryRecord(value, label) {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(label + '必须是普通对象。');
  }
  const keys = Reflect.ownKeys(value);
  if (optionKeys.some(key => !Object.hasOwn(value, key))
    || keys.some(key => key !== 'cadence' && !optionKeys.includes(key))) {
    throw new TypeError(label + '字段不完整或包含额外字段。');
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + '字段不能使用访问器或不可枚举属性。');
    }
  }
}

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + '须为 ' + minimum + '–' + maximum + ' 的整数。');
  }
  return value;
}

function actionArray(value, maximum, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || value.length < 1 || Reflect.ownKeys(value).length !== value.length + 1) {
    throw new TypeError(label + '须为非空普通稠密数组。');
  }
  const action = [];
  const seen = new Set();
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + '不能含空项或访问器。');
    }
    const entry = integer(descriptor.value, 1, maximum, label + '编号');
    if (seen.has(entry)) throw new TypeError(label + '不能含重复编号。');
    seen.add(entry);
    action.push(entry);
  }
  return action;
}

function sameAction(first, second) {
  if (first.length !== second.length) return false;
  const other = new Set(second);
  return first.every(entry => other.has(entry));
}

function readOptions(options, model) {
  ordinaryRecord(options, 'tabby 计划选项');
  const every = integer(options.every, 1, 64, 'every');
  const limit = integer(options.limit, 1, 64, 'limit');
  if (options.order !== 'first-second' && options.order !== 'second-first') {
    throw new TypeError('order 须为 first-second 或 second-first。');
  }
  const cadence = Object.hasOwn(options, 'cadence') ? options.cadence : 'pair';
  if (cadence !== 'pair' && cadence !== 'alternating') {
    throw new TypeError('cadence 须为 pair 或 alternating。');
  }
  const maximum = model.mode === 'liftplan' ? model.shafts : model.treadles;
  const firstAction = actionArray(options.firstAction, maximum, 'firstAction');
  const secondAction = actionArray(options.secondAction, maximum, 'secondAction');
  if (sameAction(firstAction, secondAction)) throw new RangeError('firstAction 与 secondAction 不能相同。');
  return {every, firstAction, secondAction, order: options.order, cadence, limit};
}

function liftplanForAction(model, action) {
  if (model.mode === 'liftplan') return [...action];
  return [...new Set(action.flatMap(treadle => model.tieup[treadle - 1]))].sort((left, right) => left - right);
}

function rowCells(model, liftplan) {
  const affected = new Set(liftplan);
  return model.threading.map(entry => {
    const shafts = Array.isArray(entry) ? entry : [entry];
    const raised = shafts.some(shaft => affected.has(shaft));
    return Number(model.risingShed ? raised : !raised);
  });
}

function copyThreading(threading) {
  return threading.map(entry => Array.isArray(entry) ? [...entry] : entry);
}

function makeRow(model, kind, sourceRow, tabbyIndex, action, liftplan) {
  return {kind, sourceRow, tabbyIndex, action: [...action], liftplan: [...liftplan], cells: rowCells(model, liftplan)};
}

export function createTabbyPlan(source, options) {
  const model = parseWholeWif(source);
  if (!['liftplan', 'tieup', 'both'].includes(model.mode)) {
    throw new RangeError('WIF 表示模式不支持 tabby 计划。');
  }
  if (['tieup', 'both'].includes(model.mode) && (model.tieup === null || model.treadling === null)) {
    throw new TypeError('踏板模式需要完整的 TIEUP 与 TREADLING。');
  }
  const settings = readOptions(options, model);
  const groups = Math.floor((model.rows - 1) / settings.every);
  const totalRows = model.rows + groups * (settings.cadence === 'pair' ? 2 : 1);
  if (totalRows > WHOLE_WIF_LIMITS.dimension) {
    throw new RangeError('扩展后为 ' + totalRows + ' 梭，超过全稿工作台 ' + WHOLE_WIF_LIMITS.dimension + ' 梭上限。');
  }
  const actionKind = model.mode === 'liftplan' ? 'shafts' : 'treadles';
  const sourceActions = model.mode === 'liftplan' ? model.liftplan : model.treadling;
  const sourceLiftplans = model.effectiveLiftplan;
  const tabbyLiftplans = [liftplanForAction(model, settings.firstAction),
    liftplanForAction(model, settings.secondAction)];
  const rows = [];
  const cells = [];
  const append = row => { rows.push(row); cells.push(...row.cells); };
  const sequence = settings.order === 'first-second' ? [0, 1] : [1, 0];
  let group = 0;
  for (let sourceRow = 0; sourceRow < model.rows; sourceRow += 1) {
    append(makeRow(model, 'pattern', sourceRow, null, sourceActions[sourceRow], sourceLiftplans[sourceRow]));
    if ((sourceRow + 1) % settings.every !== 0 || sourceRow === model.rows - 1) continue;
    const picks = settings.cadence === 'pair' ? sequence : [sequence[group % 2]];
    for (const tabbyIndex of picks) {
      append(makeRow(model, 'tabby', null, tabbyIndex,
        tabbyIndex === 0 ? settings.firstAction : settings.secondAction, tabbyLiftplans[tabbyIndex]));
    }
    group += 1;
  }
  const analysis = scanWholeDraft({columns: model.columns, rows: totalRows, cells}, settings.limit, {periodic: false});
  return {version: 1, mode: model.mode, actionKind, every: settings.every, order: settings.order,
    cadence: settings.cadence, limit: settings.limit,
    columns: model.columns, sourceRows: model.rows, insertedRows: totalRows - model.rows,
    totalRows, shafts: model.shafts, treadles: model.treadles, risingShed: model.risingShed,
    threading: copyThreading(model.threading), rows, cells, analysis,
    tabbyActions: {first: [...settings.firstAction], second: [...settings.secondAction]}};
}
