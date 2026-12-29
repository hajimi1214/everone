import {createReadingIdentity} from './reading-bookmark.mjs';
import {parseWholeWif, replaceLiftplan, replaceThreading, replaceTreadling} from './whole-wif.mjs';

const FORMAT = 'everone-floatkeeper-reading-progress';
const VERSION = 1;
const identityFields = ['wifSha256', 'columns', 'rows', 'risingShed', 'shaftOrder'];
const progressFields = ['format', 'version', 'identity', 'completedThrough', 'nextPick'];

function readDataObject(value, fields, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype || Reflect.ownKeys(value).length !== fields.length
    || fields.some(field => !Object.hasOwn(value, field))) {
    throw new TypeError(label + ' 须为字段完整、无额外字段的普通对象。');
  }
  const output = {};
  for (const field of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + ' 的 ' + field + ' 必须是可枚举的自有数据字段，不能使用访问器。');
    }
    output[field] = descriptor.value;
  }
  return output;
}

function readPositiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(label + ' 必须是正的安全整数。');
  }
  return value;
}

function readShaftOrder(value) {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length < 1 || Reflect.ownKeys(value).length !== value.length + 1) {
    throw new TypeError('shaftOrder 须为 null 或无额外字段的完整稠密置换数组。');
  }
  const seen = new Set();
  const order = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('shaftOrder 不能含空项、访问器或不可枚举项。');
    }
    const shaft = descriptor.value;
    if (!Number.isSafeInteger(shaft) || shaft < 1 || shaft > value.length || seen.has(shaft)) {
      throw new RangeError('shaftOrder 须为 1–' + value.length + ' 的完整置换，不能重复或缺号。');
    }
    seen.add(shaft);
    order.push(shaft);
  }
  return order;
}

function readIdentity(value, label = 'WIF 身份') {
  const source = readDataObject(value, identityFields, label);
  if (typeof source.wifSha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(source.wifSha256)) {
    throw new TypeError(label + ' 的原始 WIF SHA-256 必须是 64 位小写十六进制字符串。');
  }
  const columns = readPositiveInteger(source.columns, label + '的 columns');
  const rows = readPositiveInteger(source.rows, label + '的 rows');
  if (typeof source.risingShed !== 'boolean') {
    throw new TypeError(label + '的 risingShed 必须是布尔值。');
  }
  return {
    wifSha256: source.wifSha256,
    columns,
    rows,
    risingShed: source.risingShed,
    shaftOrder: readShaftOrder(source.shaftOrder)
  };
}

function sameIdentity(left, right) {
  if (left.wifSha256 !== right.wifSha256 || left.columns !== right.columns || left.rows !== right.rows
    || left.risingShed !== right.risingShed) return false;
  if (left.shaftOrder === null || right.shaftOrder === null) return left.shaftOrder === right.shaftOrder;
  return left.shaftOrder.length === right.shaftOrder.length
    && left.shaftOrder.every((shaft, index) => shaft === right.shaftOrder[index]);
}

function readCompletedThrough(value, rows) {
  if (!Number.isSafeInteger(value) || value < 0 || value > rows) {
    throw new RangeError('completedThrough 必须是 0–' + rows + ' 的整数。');
  }
  return value;
}

function copyProgress(identity, completedThrough) {
  const copiedIdentity = { ...identity, shaftOrder: identity.shaftOrder === null ? null : [...identity.shaftOrder] };
  return {
    format: FORMAT,
    version: VERSION,
    identity: copiedIdentity,
    completedThrough,
    nextPick: completedThrough
  };
}

function samePick(left, right) {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every(number => rightSet.has(number));
}

function samePickList(left, right, setSemantics = false) {
  if (left === null || right === null) return left === right;
  return left.length === right.length && left.every((pick, index) =>
    setSemantics ? samePick(pick, right[index]) : pick.length === right[index].length
      && pick.every((number, item) => number === right[index][item]));
}

function progressSheet(parsed, shaftOrder) {
  return {columns: parsed.columns, rows: parsed.rows, shafts: parsed.shafts,
    risingShed: parsed.risingShed, machineOrder: shaftOrder};
}

function progressIdentity(identity) {
  return {wifSha256: identity.wifSha256, columns: identity.columns, rows: identity.rows,
    risingShed: identity.risingShed, shaftOrder: identity.shaftOrder === null ? null : [...identity.shaftOrder]};
}

function rejectContinuation(message) {
  throw new TypeError('不能续接阅读进度：' + message);
}

function normalizedProgress(value, expectedIdentity) {
  const source = readDataObject(value, progressFields, '阅读进度');
  if (source.format !== FORMAT || source.version !== VERSION) {
    throw new TypeError('不支持的阅读进度格式或版本。');
  }
  const identity = readIdentity(source.identity, '阅读进度身份');
  const expected = expectedIdentity === undefined ? null : readIdentity(expectedIdentity, '当前 WIF 身份');
  if (expected !== null && !sameIdentity(identity, expected)) {
    throw new TypeError('阅读进度与当前 WIF 的原文 SHA-256、尺寸、升沉综方向或综位顺序不一致。');
  }
  const completedThrough = readCompletedThrough(source.completedThrough, identity.rows);
  if (!Number.isSafeInteger(source.nextPick) || source.nextPick !== completedThrough) {
    throw new TypeError('nextPick 必须由 completedThrough 推导，不能被单独改写。');
  }
  return copyProgress(identity, completedThrough);
}

export {FORMAT as READING_PROGRESS_FORMAT, VERSION as READING_PROGRESS_VERSION};

export function createReadingProgress(identity, completedThrough = 0) {
  const normalizedIdentity = readIdentity(identity);
  return copyProgress(normalizedIdentity, readCompletedThrough(completedThrough, normalizedIdentity.rows));
}

export function validateReadingProgress(progress, currentIdentity) {
  return normalizedProgress(progress, currentIdentity);
}

export function serializeReadingProgress(progress) {
  return JSON.stringify(normalizedProgress(progress));
}

export function parseReadingProgress(text, currentIdentity) {
  if (typeof text !== 'string') throw new TypeError('阅读进度 JSON 必须是文本。');
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new SyntaxError('阅读进度不是有效 JSON。');
  }
  return normalizedProgress(value, currentIdentity);
}

function continuationError(error) {
  const message = error instanceof Error && typeof error.message === 'string'
    ? error.message : '输入包含无法识别的数据。';
  if (message.startsWith('不能续接阅读进度：')) return error;
  const ErrorType = error instanceof RangeError ? RangeError : error instanceof SyntaxError ? SyntaxError : TypeError;
  return new ErrorType('不能续接阅读进度：' + message);
}

async function readContinuationInputs(text, previousSource, currentSource, currentIdentity) {
  if (typeof previousSource !== 'string' || typeof currentSource !== 'string') {
    rejectContinuation('previousSource 和 currentSource 都必须是原始 WIF 文本。');
  }
  if (previousSource === currentSource) {
    rejectContinuation('previousSource 和 currentSource 完全相同，没有可验证的稿件变化。');
  }

  const normalizedCurrentIdentity = createReadingProgress(currentIdentity, 0).identity;
  const previous = parseWholeWif(previousSource);
  const current = parseWholeWif(currentSource);
  const previousSheet = progressSheet(previous, normalizedCurrentIdentity.shaftOrder);
  const currentSheet = progressSheet(current, normalizedCurrentIdentity.shaftOrder);
  const [previousDigest, currentDigest] = await Promise.all([
    createReadingIdentity(previousSource, previousSheet),
    createReadingIdentity(currentSource, currentSheet)
  ]);
  const previousIdentity = progressIdentity(previousDigest);
  const digestedCurrentIdentity = progressIdentity(currentDigest);
  if (!sameIdentity(digestedCurrentIdentity, normalizedCurrentIdentity)) {
    rejectContinuation('传入的当前身份与 currentSource 的 WIF SHA-256、尺寸、升沉综方向或综位映射不一致。');
  }
  const progress = parseReadingProgress(text, previousIdentity);
  if (progress.completedThrough === 0) {
    rejectContinuation('旧阅读进度仍为零，未登记任何已完成梭，不能续接。');
  }
  if (progress.completedThrough === previous.rows) {
    rejectContinuation('旧阅读进度已经登记到全稿末尾，没有未完成的续接范围。');
  }
  return {previous, current, identity: normalizedCurrentIdentity, count: progress.completedThrough};
}

function requireSameDraftStructure(previous, current, allowedChange) {
  for (const [field, label] of [['columns', '经线数'], ['rows', '梭数'], ['shafts', '综片数'],
    ['treadles', '踏板数'], ['risingShed', '升沉综方向']]) {
    if (previous[field] !== current[field]) {
      rejectContinuation('两份 WIF 的' + label + '发生变化；续接只允许' + allowedChange + '。');
    }
  }
  if (previous.mode !== current.mode) {
    rejectContinuation('两份 WIF 的动作表示结构发生变化，不能在踏板表示、双表示和原生 LIFTPLAN 之间续接。');
  }
}

async function verifyContinuation(text, previousSource, currentSource, currentIdentity) {
  const {previous, current, identity, count} = await readContinuationInputs(text, previousSource, currentSource, currentIdentity);
  requireSameDraftStructure(previous, current, '逐梭动作变化');
  if (JSON.stringify(previous.threading) !== JSON.stringify(current.threading)) {
    rejectContinuation('两份 WIF 的 THREADING 穿综结构发生变化；续接不接受穿综改动。');
  }
  if (previous.mode !== 'liftplan' && !samePickList(previous.tieup, current.tieup)) {
    rejectContinuation('两份 WIF 的 TIEUP 系综结构发生变化；续接不接受系综改动。');
  }

  const previousActions = previous.mode === 'liftplan' ? previous.liftplan : previous.treadling;
  const currentActions = current.mode === 'liftplan' ? current.liftplan : current.treadling;
  if (!samePickList(previousActions.slice(0, count), currentActions.slice(0, count))) {
    rejectContinuation('已登记前 ' + count + ' 梭的原始动作发生变化；不能改写已完成前缀。');
  }
  if (!samePickList(previous.effectiveLiftplan.slice(0, count), current.effectiveLiftplan.slice(0, count), true)) {
    rejectContinuation('已登记前 ' + count + ' 梭对应的有效提综计划发生变化；不能改写已完成前缀。');
  }

  const regenerated = previous.mode === 'liftplan'
    ? replaceLiftplan(previousSource, current.liftplan)
    : replaceTreadling(previousSource, current.treadling);
  if (regenerated !== currentSource) {
    rejectContinuation('currentSource 不能由 previousSource 仅替换逐梭动作精确生成；元数据、颜色、穿综、系综或格式字节发生了不允许的变化。');
  }
  return createReadingProgress(identity, count);
}

export async function verifyReadingProgressContinuation(text, previousSource, currentSource, currentIdentity) {
  try {
    return await verifyContinuation(text, previousSource, currentSource, currentIdentity);
  } catch (error) {
    throw continuationError(error);
  }
}

export async function verifyReadingProgressThreadingRepair(text, previousSource, currentSource, currentIdentity) {
  try {
    const {previous, current, identity, count} = await readContinuationInputs(text, previousSource, currentSource, currentIdentity);
    requireSameDraftStructure(previous, current, '单根经线的穿综变化');
    const {columns, rows} = current;
    for (let index = 0; index < count * columns; index += 1) {
      if (previous.cells[index] !== current.cells[index]) {
        rejectContinuation('已登记前 ' + count + ' 梭中的第 ' + (Math.floor(index / columns) + 1)
          + ' 梭、第 ' + (index % columns + 1) + ' 根经线交点发生变化。');
      }
    }
    for (const [field, label] of [['tieup', 'TIEUP 系综'], ['treadling', 'TREADLING 踏法'],
      ['liftplan', 'LIFTPLAN 提综'], ['effectiveLiftplan', '有效提综计划']]) {
      if (!samePickList(previous[field], current[field])) {
        rejectContinuation('两份 WIF 的 ' + label + ' 发生变化；单根经线修复必须保留所有逐梭动作和系综。');
      }
    }

    let repair = null;
    for (let index = 0; index < previous.columns; index += 1) {
      const previousShafts = [].concat(previous.threading[index]);
      const repairedShafts = [].concat(current.threading[index]);
      if (samePick(previousShafts, repairedShafts)) continue;
      if (repair !== null) rejectContinuation('THREADING 穿综只允许一根经线发生变化。');
      repair = {column: index + 1, previousShafts, repairedShafts};
    }
    if (repair === null) rejectContinuation('THREADING 穿综没有任何一根经线的综片集合发生变化。');
    const {column, repairedShafts} = repair;
    if (replaceThreading(previousSource, column, repairedShafts) !== currentSource) {
      rejectContinuation('currentSource 不能由 previousSource 仅替换第 ' + column
        + ' 根经线的 THREADING 赋值精确生成；其他字节或赋值格式发生了不允许的变化。');
    }

    const changedPicks = [];
    for (let row = count; row < rows; row += 1) {
      const index = row * columns + column - 1;
      if (previous.cells[index] !== current.cells[index]) changedPicks.push(row + 1);
    }
    return {progress: createReadingProgress(identity, count), ...repair, changedPicks};
  } catch (error) {
    throw continuationError(error);
  }
}

export function registerNextPick(progress, pick = undefined) {
  const current = normalizedProgress(progress);
  if (current.completedThrough >= current.identity.rows) {
    throw new RangeError('全稿已经完成，没有下一梭可登记。');
  }
  if (pick !== undefined && (!Number.isSafeInteger(pick) || pick !== current.nextPick)) {
    throw new RangeError('登记的梭号必须正好是当前 nextPick（0-based）。');
  }
  return copyProgress(current.identity, current.completedThrough + 1);
}

export function returnPreviousPick(progress) {
  const current = normalizedProgress(progress);
  if (current.completedThrough === 0) {
    throw new RangeError('尚未完成任何梭，不能退回上一梭。');
  }
  return copyProgress(current.identity, current.completedThrough - 1);
}
