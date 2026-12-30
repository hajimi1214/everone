import {validateProtectedRegions} from './protected-regions.mjs';
import {WHOLE_WIF_LIMITS} from './whole-wif.mjs';

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 须为 ' + minimum + ' 至 ' + maximum + ' 的整数。');
  }
  return value;
}

function readModel(input, spend) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype) {
    throw new TypeError('织稿必须是普通对象。');
  }
  const fields = {};
  for (const key of ['columns', 'rows', 'cells']) {
    spend();
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('织稿字段必须是可枚举的数据属性，不能使用访问器。');
    }
    fields[key] = descriptor.value;
  }
  const columns = integer(fields.columns, 1, WHOLE_WIF_LIMITS.dimension, '经线列数');
  const rows = integer(fields.rows, 1, WHOLE_WIF_LIMITS.dimension, '纬线行数');
  const source = fields.cells;
  const length = columns * rows;
  if (!Array.isArray(source) || Object.getPrototypeOf(source) !== Array.prototype || source.length !== length) {
    throw new TypeError('交点须为尺寸相符的普通稠密数组。');
  }
  spend(length + 1);
  if (Reflect.ownKeys(source).length !== length + 1) {
    throw new TypeError('交点数组不能包含空项或额外字段。');
  }
  const cells = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) {
    spend(4);
    const descriptor = Object.getOwnPropertyDescriptor(source, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('交点数组不能包含空项、访问器或不可枚举项。');
    }
    const value = descriptor.value;
    if (value !== 0 && value !== 1) throw new TypeError('交点必须为 0 或 1。');
    cells[index] = value;
  }
  return {columns, rows, cells};
}

function colorValue(input, key, spend) {
  spend(3);
  const descriptor = Object.getOwnPropertyDescriptor(input, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
    throw new TypeError('颜色字段须为可枚举的数据属性，不能缺项或使用访问器。');
  }
  return descriptor.value;
}

function colorArray(input, length, spend) {
  spend(3);
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype || input.length !== length) {
    throw new TypeError('颜色须为尺寸相符的普通稠密数组。');
  }
  spend(length + 1);
  if (Reflect.ownKeys(input).length !== length + 1) {
    throw new TypeError('颜色数组不能包含空项或额外字段。');
  }
}

function readColors(input, columns, rows, spend) {
  spend(2);
  if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype) {
    throw new TypeError('颜色记录必须是普通对象。');
  }
  if (colorValue(input, 'complete', spend) !== true) {
    throw new TypeError('颜色匹配须有完整的经纬 RGB 颜色，不能将未知色当作匹配。');
  }
  const packed = {};
  for (const [direction, length] of [['warp', columns], ['weft', rows]]) {
    const source = colorValue(input, direction, spend);
    colorArray(source, length, spend);
    spend();
    const values = new Uint32Array(length);
    for (let index = 0; index < length; index += 1) {
      const channels = colorValue(source, String(index), spend);
      colorArray(channels, 3, spend);
      let rgb = 0;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = colorValue(channels, String(channel), spend);
        spend(4);
        if (!Number.isInteger(value) || value < 0 || value > 255) {
          throw new TypeError('RGB 颜色须为三个 0 至 255 的整数。');
        }
        rgb = (rgb << 8) | value;
      }
      spend();
      values[index] = rgb;
    }
    spend();
    packed[direction] = values;
  }
  return packed;
}

export function findMotifMatches(model, region, {workBudget = 8000000, maxMatches = 512,
  includeColors = false, colors = null} = {}) {
  integer(workBudget, 0, Number.MAX_SAFE_INTEGER, '匹配计算预算');
  integer(maxMatches, 1, 4096, '最多返回匹配数');
  if (typeof includeColors !== 'boolean') throw new TypeError('颜色匹配开关须为布尔值。');
  let operations = 0;
  function spend(amount = 1) {
    if (amount > workBudget - operations) {
      const error = new RangeError('花块匹配超过计算预算，未返回部分结果。');
      error.code = 'WORK_BUDGET_EXCEEDED';
      throw error;
    }
    operations += amount;
  }
  const {columns, rows, cells} = readModel(model, spend);
  spend(16);
  const selected = validateProtectedRegions([region], columns, rows)[0];
  const width = selected.endColumn - selected.startColumn + 1;
  const height = selected.endRow - selected.startRow + 1;
  const packedColors = includeColors ? readColors(colors, columns, rows, spend) : null;
  let warpWindows = null;
  let templateWarpColors = null;
  if (includeColors) {
    spend(4);
    const retainedColors = (1n << BigInt(24 * (width - 1))) - 1n;
    warpWindows = new Array(columns - width + 1);
    let window = 0n;
    for (let column = 0; column < columns; column += 1) {
      spend(7);
      window = ((window & retainedColors) << 24n) | BigInt(packedColors.warp[column]);
      if (column < width - 1) continue;
      spend(2);
      warpWindows[column - width + 1] = window;
    }
    spend();
    templateWarpColors = warpWindows[selected.startColumn];
  }
  const rowIds = new Map();
  let nextRowId = 0;
  const pattern = new Uint16Array(height);
  for (let row = 0; row < height; row += 1) {
    const offset = (selected.startRow + row) * columns + selected.startColumn;
    let window = 0n;
    for (let column = 0; column < width; column += 1) {
      spend(3);
      window = (window << 1n) | BigInt(cells[offset + column]);
    }
    let tokenIds = rowIds;
    let tokenKey = window;
    if (includeColors) {
      spend();
      let warpColorIds = rowIds.get(window);
      if (warpColorIds === undefined) {
        spend(2);
        warpColorIds = new Map();
        rowIds.set(window, warpColorIds);
      }
      spend();
      let weftColorIds = warpColorIds.get(templateWarpColors);
      if (weftColorIds === undefined) {
        spend(2);
        weftColorIds = new Map();
        warpColorIds.set(templateWarpColors, weftColorIds);
      }
      spend(2);
      tokenIds = weftColorIds;
      tokenKey = packedColors.weft[selected.startRow + row];
    }
    spend();
    let rowId = tokenIds.get(tokenKey);
    if (rowId === undefined) {
      spend();
      rowId = includeColors ? nextRowId : rowIds.size;
      if (includeColors) {
        spend();
        nextRowId += 1;
      }
      tokenIds.set(tokenKey, rowId);
    }
    spend();
    pattern[row] = rowId;
  }
  const prefix = new Uint16Array(height);
  function advanceMatch(token, matched) {
    while (true) {
      spend(2);
      if (token === pattern[matched]) return matched + 1;
      spend();
      if (matched === 0) return 0;
      spend();
      matched = prefix[matched - 1];
    }
  }
  for (let row = 1; row < height; row += 1) {
    spend(3);
    prefix[row] = advanceMatch(pattern[row], prefix[row - 1]);
  }
  spend(2);
  const retainedMask = (1n << BigInt(width - 1)) - 1n;
  const states = new Uint16Array(columns - width + 1);
  const matches = [];
  let totalMatches = 0;
  for (let row = 0; row < rows; row += 1) {
    let window = 0n;
    const offset = row * columns;
    for (let column = 0; column < columns; column += 1) {
      spend(5);
      window = ((window & retainedMask) << 1n) | BigInt(cells[offset + column]);
      if (column < width - 1) continue;
      const startColumn = column - width + 1;
      spend(2);
      let rowId = rowIds.get(window);
      if (includeColors) {
        spend(4);
        rowId = rowId?.get(warpWindows[startColumn])?.get(packedColors.weft[row]);
      }
      let matched = advanceMatch(rowId, states[startColumn]);
      spend();
      if (matched === height) {
        spend();
        totalMatches += 1;
        if (matches.length < maxMatches) {
          spend(4);
          matches.push({startRow: row - height + 1, endRow: row, startColumn, endColumn: column});
        }
        spend();
        matched = prefix[height - 1];
      }
      spend();
      states[startColumn] = matched;
    }
  }
  return {region: selected, matches, totalMatches, operations, truncated: totalMatches > matches.length, includeColors};
}
