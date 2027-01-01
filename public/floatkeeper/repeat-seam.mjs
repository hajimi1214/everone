import {WHOLE_WIF_LIMITS} from './whole-wif.mjs';

function requireInteger(value, min, max, name) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(name + ' 必须是 ' + min + ' 至 ' + max + ' 的整数。');
  }
}

export function scanWarpRepeatSeam(draft, options) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    throw new TypeError('完整织稿必须是包含 rows、columns、cells 的对象。');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('重复段设置必须是包含首尾梭号和经面、经背阈值的对象。');
  }
  const {rows, columns, cells} = draft;
  const {firstRow, lastRow, warpFace, warpBack} = options;
  requireInteger(rows, 1, WHOLE_WIF_LIMITS.dimension, 'rows');
  requireInteger(columns, 1, WHOLE_WIF_LIMITS.dimension, 'columns');
  requireInteger(firstRow, 0, rows - 1, 'firstRow');
  requireInteger(lastRow, firstRow, rows - 1, 'lastRow');
  requireInteger(warpFace, 1, 64, 'warpFace');
  requireInteger(warpBack, 1, 64, 'warpBack');

  const size = rows * columns;
  if (!Array.isArray(cells) || cells.length !== size) {
    throw new TypeError('cells 必须是长度为 ' + size + ' 的二值数组。');
  }
  for (let index = 0; index < size; index += 1) {
    const cell = Object.getOwnPropertyDescriptor(cells, index);
    if (!cell || !Object.hasOwn(cell, 'value') || (cell.value !== 0 && cell.value !== 1)) {
      throw new TypeError('cells[' + index + '] 必须是值为 0 或 1 的数据项。');
    }
  }

  const counts = {warpFace: 0, warpBack: 0};
  let unboundedCount = 0;
  let hiddenCount = 0;
  const violations = [];
  const segmentRows = lastRow - firstRow + 1;

  for (let column = 0; column < columns; column += 1) {
    const head = firstRow * columns + column;
    const tail = lastRow * columns + column;
    const value = cells[head];
    if (cells[tail] !== value) continue;

    let headLength = 1;
    for (let index = head + columns; index <= tail && cells[index] === value; index += columns) {
      headLength += 1;
    }
    const unbounded = headLength === segmentRows;
    let tailLength = unbounded ? segmentRows : 1;
    if (!unbounded) {
      for (let index = tail - columns; index > head && cells[index] === value; index -= columns) {
        tailLength += 1;
      }
    }

    const side = value === 1 ? 'warpFace' : 'warpBack';
    const limit = value === 1 ? warpFace : warpBack;
    const length = unbounded ? null : tailLength + headLength;
    if (!unbounded && length <= limit) continue;

    const hidden = !unbounded && tailLength <= limit && headLength <= limit;
    violations.push({column, value, limit, tailLength, headLength, length, unbounded, hidden});
    counts[side] += 1;
    if (unbounded) unboundedCount += 1;
    if (hidden) hiddenCount += 1;
  }

  return {firstRow, lastRow, warpFace, warpBack, counts, unboundedCount, hiddenCount, violations};
}

export function scanWeftRepeatSeams(draft, options) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    throw new TypeError('完整织稿必须是包含 rows、columns、cells 的对象。');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('重复经线设置必须是包含首尾经号和纬面、纬背阈值的对象。');
  }
  const {rows, columns, cells} = draft;
  const {firstColumn, lastColumn, weftFace, weftBack} = options;
  requireInteger(rows, 1, WHOLE_WIF_LIMITS.dimension, 'rows');
  requireInteger(columns, 1, WHOLE_WIF_LIMITS.dimension, 'columns');
  requireInteger(firstColumn, 0, columns - 1, 'firstColumn');
  requireInteger(lastColumn, firstColumn, columns - 1, 'lastColumn');
  requireInteger(weftFace, 1, 64, 'weftFace');
  requireInteger(weftBack, 1, 64, 'weftBack');
  if (!Array.isArray(cells) || cells.length !== rows * columns) {
    throw new TypeError('cells 必须是长度匹配完整稿尺寸的二值数组。');
  }
  for (let index = 0; index < cells.length; index += 1) {
    const cell = Object.getOwnPropertyDescriptor(cells, index);
    if (!cell || !Object.hasOwn(cell, 'value') || (cell.value !== 0 && cell.value !== 1)) {
      throw new TypeError('cells[' + index + '] 必须是值为 0 或 1 的数据项。');
    }
  }

  const period = lastColumn - firstColumn + 1;
  const boundaries = [];
  const counts = {weftFace: 0, weftBack: 0};
  let unboundedCount = 0;
  let hiddenCount = 0;
  const violations = [];
  for (let boundary = firstColumn + period; boundary + period <= columns; boundary += period) {
    boundaries.push(boundary);
    const previousStart = boundary - period;
    for (let line = 0; line < rows; line += 1) {
      const offset = line * columns;
      const value = cells[offset + boundary - 1];
      if (value !== cells[offset + boundary]) continue;
      let tailLength = 1;
      while (tailLength < period && cells[offset + boundary - tailLength - 1] === value) tailLength += 1;
      let headLength = 1;
      while (headLength < period && cells[offset + boundary + headLength] === value) headLength += 1;
      const unbounded = tailLength === period && headLength === period;
      const face = value === 0;
      const profileKey = face ? 'weftFace' : 'weftBack';
      const limit = face ? weftFace : weftBack;
      const length = unbounded ? null : tailLength + headLength;
      if (!unbounded && length <= limit) continue;
      if (violations.length >= 20_000) {
        throw new RangeError('重复经线接缝诊断超过 20,000 条定位项；缩小经线区间或检查较小范围后重试。');
      }
      const hidden = !unbounded && tailLength <= limit && headLength <= limit;
      violations.push({line, boundary, periodStart: previousStart, value, profileKey, limit,
        tailLength, headLength, length, unbounded, hidden});
      counts[profileKey] += 1;
      if (unbounded) unboundedCount += 1;
      if (hidden) hiddenCount += 1;
    }
  }
  return {firstColumn, lastColumn, weftFace, weftBack, period, boundaries, counts, unboundedCount, hiddenCount, violations};
}

function sameVector(left, right) {
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function minimumPeriod(vectors, minimumRepeats) {
  const prefix = new Uint16Array(vectors.length);
  for (let index = 1, matched = 0; index < vectors.length; index += 1) {
    while (matched && !sameVector(vectors[index], vectors[matched])) matched = prefix[matched - 1];
    if (sameVector(vectors[index], vectors[matched])) matched += 1;
    prefix[index] = matched;
  }
  const period = vectors.length - prefix[vectors.length - 1];
  const fullCopies = Math.floor(vectors.length / period);
  if (period >= vectors.length || fullCopies < minimumRepeats) return null;
  for (let index = period; index < vectors.length; index += 1) {
    if (!sameVector(vectors[index], vectors[index % period])) throw new Error('重复周期复核失败。');
  }
  return {period, fullCopies, remainder: vectors.length % period};
}

export function findDrawdownRepeats(draft, minimumRepeats = 2) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    throw new TypeError('完整织稿必须是包含 rows、columns、cells 的对象。');
  }
  const {rows, columns, cells} = draft;
  requireInteger(rows, 1, WHOLE_WIF_LIMITS.dimension, 'rows');
  requireInteger(columns, 1, WHOLE_WIF_LIMITS.dimension, 'columns');
  requireInteger(minimumRepeats, 2, 64, 'minimumRepeats');
  if (!Array.isArray(cells) || cells.length !== rows * columns) {
    throw new TypeError('cells 必须是长度匹配完整稿尺寸的二值数组。');
  }
  for (let index = 0; index < cells.length; index += 1) {
    const cell = Object.getOwnPropertyDescriptor(cells, index);
    if (!cell || !Object.hasOwn(cell, 'value') || (cell.value !== 0 && cell.value !== 1)) {
      throw new TypeError('cells[' + index + '] 必须是值为 0 或 1 的数据项。');
    }
  }

  function vectorsFor(axis) {
    const lineCount = axis === 'picks' ? rows : columns;
    const lineLength = axis === 'picks' ? columns : rows;
    const words = Math.ceil(lineLength / 32);
    return Array.from({length: lineCount}, (_unused, line) => {
      const vector = new Uint32Array(words);
      for (let position = 0; position < lineLength; position += 1) {
        const row = axis === 'picks' ? line : position;
        const column = axis === 'picks' ? position : line;
        if (cells[row * columns + column]) vector[position >>> 5] |= 1 << (position & 31);
      }
      return vector;
    });
  }

  return {picks: minimumPeriod(vectorsFor('picks'), minimumRepeats),
    ends: minimumPeriod(vectorsFor('ends'), minimumRepeats)};
}
