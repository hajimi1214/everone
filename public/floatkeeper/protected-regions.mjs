import {WHOLE_WIF_LIMITS} from './whole-wif.mjs';

const maximumDimension = WHOLE_WIF_LIMITS.dimension;
const regionKeys = ['startRow', 'endRow', 'startColumn', 'endColumn'];

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 须为 ' + minimum + ' 至 ' + maximum + ' 的整数。');
  }
  return value;
}

function record(input, keys, label, exact = true) {
  if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype) {
    throw new TypeError(label + ' 必须是普通对象。');
  }
  if (exact && (Reflect.ownKeys(input).length !== keys.length
    || Reflect.ownKeys(input).some(key => !keys.includes(key)))) {
    throw new TypeError(label + ' 字段不完整或包含额外字段。');
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + ' 字段必须是可枚举的数据属性，不能使用访问器。');
    }
  }
}

function denseArray(input, length, label, read) {
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype
    || input.length !== length || Reflect.ownKeys(input).length !== length + 1) {
    throw new TypeError(label + ' 须为不含空项或额外字段的普通稠密数组。');
  }
  return Array.from({length}, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + ' 不能包含空项、访问器或不可枚举项。');
    }
    return read(descriptor.value);
  });
}

export function validateProtectedRegions(input, columns, rows) {
  integer(columns, 1, maximumDimension, '经线列数');
  integer(rows, 1, maximumDimension, '纬线行数');
  if (!Array.isArray(input) || input.length > 64) throw new TypeError('保护组织块须为最多 64 块的数组。');
  return denseArray(input, input.length, '保护组织块', region => {
    record(region, regionKeys, '保护组织块');
    const startRow = integer(region.startRow, 0, rows - 1, '保护组织块首梭');
    const endRow = integer(region.endRow, startRow, rows - 1, '保护组织块末梭');
    const startColumn = integer(region.startColumn, 0, columns - 1, '保护组织块首列');
    const endColumn = integer(region.endColumn, startColumn, columns - 1, '保护组织块末列');
    return {startRow, endRow, startColumn, endColumn};
  });
}

export function protectedCellMask(regions, columns, rows) {
  const validated = validateProtectedRegions(regions, columns, rows);
  const mask = new Uint8Array(columns * rows);
  for (const region of validated) {
    for (let row = region.startRow; row <= region.endRow; row += 1) {
      mask.fill(1, row * columns + region.startColumn, row * columns + region.endColumn + 1);
    }
  }
  return mask;
}

function readModel(input, label) {
  record(input, ['columns', 'rows', 'cells'], label, false);
  const columns = integer(input.columns, 1, maximumDimension, '经线列数');
  const rows = integer(input.rows, 1, maximumDimension, '纬线行数');
  const cells = denseArray(input.cells, columns * rows, label + ' 交点', value => {
    if (value !== 0 && value !== 1) throw new TypeError(label + ' 交点必须为 0 或 1。');
    return value;
  });
  return {columns, rows, cells};
}

export function countProtectedChanges(before, after, regions) {
  const original = readModel(before, '原织稿');
  const current = readModel(after, '候选织稿');
  if (original.columns !== current.columns || original.rows !== current.rows) {
    throw new RangeError('保护组织块比较的前后织稿尺寸必须相同。');
  }
  const mask = protectedCellMask(regions, original.columns, original.rows);
  let count = 0;
  let first = null;
  for (let index = 0; index < mask.length; index += 1) {
    if (!mask[index] || original.cells[index] === current.cells[index]) continue;
    count += 1;
    if (first === null) first = {row: Math.floor(index / original.columns), column: index % original.columns};
  }
  return {count, first};
}
