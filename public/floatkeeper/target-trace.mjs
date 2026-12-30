import {WHOLE_WIF_LIMITS} from './whole-wif.mjs';

const maximumDimension = WHOLE_WIF_LIMITS.dimension;

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 须为 ' + minimum + ' 至 ' + maximum + ' 的整数。');
  }
  return value;
}

export function traceFloatTarget(model, target) {
  if (!model || typeof model !== 'object' || Array.isArray(model)) {
    throw new TypeError('织稿须为含 columns、rows、cells 的对象。');
  }
  const columns = integer(model.columns, 1, maximumDimension, '经线列数');
  const rows = integer(model.rows, 1, maximumDimension, '纬线行数');
  if (!Array.isArray(model.cells) || model.cells.length !== columns * rows) {
    throw new TypeError('组织图 cells 长度须与织稿尺寸一致。');
  }
  if (!target || typeof target !== 'object' || Array.isArray(target)) {
    throw new TypeError('目标须为含 axis、line、start、length、value 的对象。');
  }
  const {axis, value} = target;
  if (axis !== 'warp' && axis !== 'weft') throw new TypeError('目标轴须为 warp 或 weft。');
  if (value !== 0 && value !== 1) throw new RangeError('目标组织值须为 0 或 1。');
  const warp = axis === 'warp';
  const lineLength = warp ? rows : columns;
  const line = integer(target.line, 0, (warp ? columns : rows) - 1, '目标线号');
  const targetStart = integer(target.start, 0, lineLength - 1, '目标起点');
  const targetEnd = targetStart + integer(target.length, 1, lineLength - targetStart, '目标段长度');
  const segments = [];
  let longest = 0;
  let runStart = null;

  for (let position = 0; position <= lineLength; position += 1) {
    const cell = position < lineLength
      ? model.cells[warp ? position * columns + line : line * columns + position] : null;
    if (position < lineLength && cell !== 0 && cell !== 1) {
      throw new TypeError('目标线第 ' + (position + 1) + ' 格须为 0 或 1。');
    }
    if (cell === value) {
      if (runStart === null) runStart = position;
    } else if (runStart !== null) {
      if (runStart < targetEnd && position > targetStart) {
        const length = position - runStart;
        segments.push({axis, line, start: runStart, length, value});
        longest = Math.max(longest, length);
      }
      runStart = null;
    }
  }
  return {segments, longest};
}
