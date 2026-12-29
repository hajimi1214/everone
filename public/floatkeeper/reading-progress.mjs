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
