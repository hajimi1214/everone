import {WHOLE_WIF_LIMITS} from './whole-wif.mjs';

const maximumDimension = WHOLE_WIF_LIMITS.dimension;
const draftKeys = ['columns', 'rows', 'cells'];

function record(source, label, allowedKeys) {
  if (!source || typeof source !== 'object' || Array.isArray(source) || Object.getPrototypeOf(source) !== Object.prototype) {
    throw new TypeError(label + '必须是普通对象。');
  }
  const keys = Reflect.ownKeys(source);
  if (keys.length !== allowedKeys.length || keys.some(key => !allowedKeys.includes(key))) {
    throw new TypeError(label + '字段不完整或包含额外字段。');
  }
  for (const key of allowedKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + '字段 ' + key + ' 必须是可枚举的数据属性，不能使用访问器。');
    }
  }
}

function readDraft(input, label) {
  record(input, label, draftKeys);
  for (const [name, value] of [['columns', input.columns], ['rows', input.rows]]) {
    if (!Number.isInteger(value) || value < 1 || value > maximumDimension) {
      throw new RangeError(name + ' 必须是 1 至 ' + maximumDimension + ' 的整数。');
    }
  }
  const size = input.columns * input.rows;
  if (!Array.isArray(input.cells) || Object.getPrototypeOf(input.cells) !== Array.prototype || input.cells.length !== size) {
    throw new TypeError(label + ' cells 必须是长度为 ' + size + ' 的普通稠密数组。');
  }
  const keys = Reflect.ownKeys(input.cells);
  if (keys.length !== size + 1 || keys.some(key => key !== 'length'
    && (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= size))) {
    throw new TypeError(label + ' cells 不能含稀疏项或额外字段。');
  }
  const cells = new Array(size);
  for (let index = 0; index < size; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(input.cells, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + ' cells[' + index + '] 必须是可枚举的数据属性，不能使用访问器。');
    }
    if (descriptor.value !== 0 && descriptor.value !== 1) {
      throw new TypeError(label + ' cells[' + index + '] 必须为 0 或 1。');
    }
    cells[index] = descriptor.value;
  }
  return {columns: input.columns, rows: input.rows, cells};
}

function readOptions(options, label, allowChangedRows = false) {
  const keys = allowChangedRows ? ['periodic', 'includeChangedRows'] : ['periodic'];
  if (options === undefined) options = {};
  record(options, label, Reflect.ownKeys(options).filter(key => keys.includes(key)));
  if (Object.hasOwn(options, 'periodic') && typeof options.periodic !== 'boolean') {
    throw new TypeError(label + ' periodic 必须是布尔值。');
  }
  if (allowChangedRows && Object.hasOwn(options, 'includeChangedRows')
    && typeof options.includeChangedRows !== 'boolean') {
    throw new TypeError(label + ' includeChangedRows 必须是布尔值。');
  }
  return {periodic: options.periodic ?? false, includeChangedRows: options.includeChangedRows ?? false};
}

const profileKeys = ['warpFace', 'warpBack', 'weftFace', 'weftBack'];

function readProfile(profile) {
  record(profile, '浮线阈值剖面', profileKeys);
  const result = {};
  for (const key of profileKeys) {
    if (!Number.isSafeInteger(profile[key]) || profile[key] < 1 || profile[key] > 64) {
      throw new RangeError('浮线阈值剖面的 ' + key + ' 须为 1–64 格。');
    }
    result[key] = profile[key];
  }
  return result;
}

function profileKey(axis, value) {
  const face = axis === 'warp' ? value === 1 : value === 0;
  return axis + (face ? 'Face' : 'Back');
}

function scanValidatedDraft(draft, limit, periodic, limits = null) {
  const violations = [];
  const violating = new Uint8Array(draft.cells.length);
  let longestWarp = 0;
  let longestWeft = 0;
  const longestByProfile = limits ? Object.fromEntries(profileKeys.map(key => [key, 0])) : null;
  let unboundedWarp = false;
  let unboundedWeft = false;

  function addSpan(axis, line, start, length, value, indexAt, unbounded = false) {
    if (axis === 'warp') longestWarp = Math.max(longestWarp, length);
    else longestWeft = Math.max(longestWeft, length);
    const key = limits ? profileKey(axis, value) : null;
    const spanLimit = limits ? limits[key] : limit;
    if (limits) longestByProfile[key] = Math.max(longestByProfile[key], length);
    if (length <= spanLimit) return;
    violations.push({axis, line, start, length, value,
      ...(limits ? {profileKey: key, limit: spanLimit} : {}), ...(unbounded ? {unbounded: true} : {})});
    for (let offset = 0; offset < length; offset += 1) violating[indexAt((start + offset) % (axis === 'warp' ? draft.rows : draft.columns))] = 1;
  }

  function scanLine(axis, line, length, indexAt) {
    const read = position => draft.cells[indexAt(position)];
    let start = 0;
    if (periodic) {
      let foundBreak = false;
      for (let position = 0; position < length; position += 1) {
        if (read(position) !== read((position + length - 1) % length)) {
          start = position;
          foundBreak = true;
          break;
        }
      }
      if (!foundBreak) {
        if (axis === 'warp') unboundedWarp = true;
        else unboundedWeft = true;
        addSpan(axis, line, 0, length, read(0), indexAt, true);
        return;
      }
    }
    let scanned = 0;
    while (scanned < length) {
      const runStart = start;
      const value = read(start);
      let runLength = 0;
      while (scanned < length && read(start) === value) {
        start = (start + 1) % length;
        scanned += 1;
        runLength += 1;
      }
      addSpan(axis, line, runStart, runLength, value, indexAt);
    }
  }

  for (let column = 0; column < draft.columns; column += 1) {
    scanLine('warp', column, draft.rows, row => row * draft.columns + column);
  }
  for (let row = 0; row < draft.rows; row += 1) {
    scanLine('weft', row, draft.columns, column => row * draft.columns + column);
  }

  let violatingCellCount = 0;
  for (const cell of violating) violatingCellCount += cell;
  const violationCount = violations.length;
  return {columns: draft.columns, rows: draft.rows, periodic, limit,
    ...(limits ? {limits: {...limits}, longestByProfile} : {}), valid: violationCount === 0,
    longestWarp: unboundedWarp ? null : longestWarp, longestWeft: unboundedWeft ? null : longestWeft,
    violations, violatingCellCount, violationCount};
}

function readLimit(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('浮线长度上限须为正安全整数。');
}

export function scanWholeDraft(input, limit, options = {}) {
  readLimit(limit);
  const {periodic} = readOptions(options, '扫描选项');
  return scanValidatedDraft(readDraft(input, '织稿'), limit, periodic);
}

export function scanWholeDraftProfile(input, profile, options = {}) {
  const limits = readProfile(profile);
  const {periodic} = readOptions(options, '阈值剖面扫描选项');
  return scanValidatedDraft(readDraft(input, '织稿'), null, periodic, limits);
}

export function summarizeFloatProfile(analysis) {
  const counts = Object.fromEntries(profileKeys.map(key => [key, 0]));
  let penalty = 0;
  for (const span of analysis.violations) {
    counts[span.profileKey] += 1;
    penalty += span.length - span.limit;
  }
  return {counts, longest: {...analysis.longestByProfile}, violationCount: analysis.violationCount, penalty};
}

export function compareWholeDraft(beforeInput, afterInput, limit, options = {}) {
  readLimit(limit);
  const {periodic, includeChangedRows} = readOptions(options, '比较选项', true);
  const beforeDraft = readDraft(beforeInput, '原织稿');
  const afterDraft = readDraft(afterInput, '改后织稿');
  if (beforeDraft.columns !== afterDraft.columns || beforeDraft.rows !== afterDraft.rows) {
    throw new RangeError('前后织稿的行列数必须相同。');
  }
  let changedCellCount = 0;
  let changedRowCount = 0;
  const changedRowIndices = includeChangedRows ? [] : null;
  for (let row = 0; row < beforeDraft.rows; row += 1) {
    let changedInRow = false;
    const offset = row * beforeDraft.columns;
    for (let column = 0; column < beforeDraft.columns; column += 1) {
      const index = offset + column;
      if (beforeDraft.cells[index] !== afterDraft.cells[index]) {
        changedCellCount += 1;
        changedInRow = true;
      }
    }
    if (changedInRow) {
      changedRowCount += 1;
      changedRowIndices?.push(row);
    }
  }
  const result = {
    periodic, limit,
    before: scanValidatedDraft(beforeDraft, limit, periodic),
    after: scanValidatedDraft(afterDraft, limit, periodic),
    changedRowCount, changedCellCount,
  };
  if (includeChangedRows) result.changedRowIndices = changedRowIndices;
  return result;
}

export function compareWholeDraftProfile(beforeInput, afterInput, profile, options = {}) {
  const limits = readProfile(profile);
  const {periodic, includeChangedRows} = readOptions(options, '阈值剖面比较选项', true);
  const beforeDraft = readDraft(beforeInput, '原织稿');
  const afterDraft = readDraft(afterInput, '改后织稿');
  if (beforeDraft.columns !== afterDraft.columns || beforeDraft.rows !== afterDraft.rows) {
    throw new RangeError('前后织稿的行列数必须相同。');
  }
  let changedCellCount = 0; let changedRowCount = 0;
  const changedRowIndices = includeChangedRows ? [] : null;
  for (let row = 0; row < beforeDraft.rows; row += 1) {
    let changedInRow = false; const offset = row * beforeDraft.columns;
    for (let column = 0; column < beforeDraft.columns; column += 1) {
      if (beforeDraft.cells[offset + column] !== afterDraft.cells[offset + column]) {
        changedCellCount += 1; changedInRow = true;
      }
    }
    if (changedInRow) { changedRowCount += 1; changedRowIndices?.push(row); }
  }
  const result = {limits, periodic, before: scanValidatedDraft(beforeDraft, null, periodic, limits),
    after: scanValidatedDraft(afterDraft, null, periodic, limits), changedRowCount, changedCellCount};
  if (includeChangedRows) result.changedRowIndices = changedRowIndices;
  return result;
}
