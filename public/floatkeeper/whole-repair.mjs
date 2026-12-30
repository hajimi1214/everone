import {protectedCellMask} from './protected-regions.mjs';
import {MAX_SHAFTS_AND_TREADLES, WHOLE_WIF_LIMITS} from './whole-wif.mjs';

export const WHOLE_REPAIR_MAX_CANDIDATE_EVALUATIONS = 250000;
const MAX_DIMENSION = WHOLE_WIF_LIMITS.dimension;
const MAX_SHAFTS = MAX_SHAFTS_AND_TREADLES;
const MAX_TREADLES = MAX_SHAFTS_AND_TREADLES;

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(label + ' 必须是对象。');
}

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 须为 ' + minimum + ' 至 ' + maximum + ' 的整数。');
  }
  return value;
}

function denseCopy(values, length, label, read) {
  if (!Array.isArray(values) || values.length !== length) throw new RangeError(label + ' 长度不符。');
  if (Object.getPrototypeOf(values) !== Array.prototype || Reflect.ownKeys(values).length !== length + 1) {
    throw new TypeError(label + ' 不能包含空项或额外字段。');
  }
  return Array.from({length}, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(values, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + ' 不能包含空项或访问器。');
    }
    return read(descriptor.value, index);
  });
}

function scoreLine(values, limit) {
  let penalty = 0;
  let runLength = 0;
  let previous;
  for (const value of values) {
    if (value === previous) runLength += 1;
    else {
      if (runLength > limit) penalty += runLength - limit;
      previous = value;
      runLength = 1;
    }
  }
  if (runLength > limit) penalty += runLength - limit;
  return penalty;
}

function scoreCells(cells, columns, rows, limit) {
  let penalty = 0;
  for (let row = 0; row < rows; row += 1) {
    penalty += scoreLine(cells.slice(row * columns, (row + 1) * columns), limit);
  }
  for (let column = 0; column < columns; column += 1) {
    let runValue = -1;
    let runLength = 0;
    for (let row = 0; row < rows; row += 1) {
      const value = cells[row * columns + column];
      if (value === runValue) runLength += 1;
      else {
        if (runLength > limit) penalty += runLength - limit;
        runValue = value;
        runLength = 1;
      }
    }
    if (runLength > limit) penalty += runLength - limit;
  }
  return penalty;
}

function windowsThrough(left, right, limit) {
  const windowLength = limit + 1;
  const minimumLeft = Math.max(0, windowLength - 1 - right);
  const maximumLeft = Math.min(left, windowLength - 1);
  return Math.max(0, maximumLeft - minimumLeft + 1);
}

function verticalRuns(cells, columns, rows) {
  const above = [new Uint16Array(cells.length), new Uint16Array(cells.length)];
  const below = [new Uint16Array(cells.length), new Uint16Array(cells.length)];
  for (let column = 0; column < columns; column += 1) {
    for (let row = 1; row < rows; row += 1) {
      const index = row * columns + column;
      const prior = index - columns;
      for (let state = 0; state <= 1; state += 1) {
        above[state][index] = cells[prior] === state ? above[state][prior] + 1 : 0;
      }
    }
    for (let row = rows - 2; row >= 0; row -= 1) {
      const index = row * columns + column;
      const following = index + columns;
      for (let state = 0; state <= 1; state += 1) {
        below[state][index] = cells[following] === state ? below[state][following] + 1 : 0;
      }
    }
  }
  return {above, below};
}

function flipDeltas(cells, columns, rows, start, end, limit) {
  const {above, below} = verticalRuns(cells, columns, rows);
  const deltas = new Int16Array((end - start + 1) * columns);
  const first = start * columns;
  for (let index = first; index < first + deltas.length; index += 1) {
    const state = cells[index];
    deltas[index - first] = windowsThrough(above[1 - state][index], below[1 - state][index], limit)
      - windowsThrough(above[state][index], below[state][index], limit);
  }
  return deltas;
}

function selectionCopy(selection, maximum, label) {
  if (!Array.isArray(selection) || selection.length > maximum) throw new TypeError(label + ' 须为无重复编号列表。');
  const unique = new Set();
  return denseCopy(selection, selection.length, label, value => {
    integer(value, 1, maximum, label + ' 编号');
    if (unique.has(value)) throw new TypeError(label + ' 中的编号不得重复。');
    unique.add(value);
    return value;
  });
}

function drawRow(model, selection) {
  const affected = new Uint8Array(model.shafts + 1);
  for (const treadle of selection) {
    for (const shaft of model.tieup[treadle - 1]) affected[shaft] = 1;
  }
  return Uint8Array.from(model.threading, entry => {
    const raised = entry.some(shaft => affected[shaft]);
    return Number(model.risingShed ? raised : !raised);
  });
}

function validateModel(input) {
  record(input, '织机模型');
  const columns = integer(input.columns, 1, MAX_DIMENSION, '经线列数');
  const rows = integer(input.rows, 1, MAX_DIMENSION, '纬线行数');
  const shafts = integer(input.shafts, 1, MAX_SHAFTS, '综片数');
  const treadles = integer(input.treadles, 0, MAX_TREADLES, '踏板数');
  if (typeof input.risingShed !== 'boolean') throw new TypeError('必须明确升综方向。');
  const threading = denseCopy(input.threading, columns, '穿综', (entry, column) => {
    const label = '第 ' + (column + 1) + ' 列穿综';
    if (!Array.isArray(entry)) return [integer(entry, 1, shafts, label + ' 综号')];
    if (!entry.length) throw new TypeError(label + ' 至少须有一片综。');
    return selectionCopy(entry, shafts, label);
  });
  const cells = denseCopy(input.cells, columns * rows, '组织图', (value, index) => {
    if (value !== 0 && value !== 1) throw new TypeError('交点 ' + index + ' 必须为 0 或 1。');
    return value;
  });
  const tieup = input.tieup === null ? null : denseCopy(input.tieup, treadles, '系综', (selection, index) =>
    selectionCopy(selection, shafts, '第 ' + (index + 1) + ' 组系综'));
  if (input.treadling === null) {
    if (input.mode === 'both') throw new TypeError('双表示需要完整的 TIEUP、TREADLING 与 LIFTPLAN。');
    return {columns, rows, shafts, treadles, risingShed: input.risingShed, threading, cells, tieup, treadling: null};
  }
  if (tieup === null || !treadles) throw new TypeError('需要完整的 TIEUP 与 TREADLING；仅有 LIFTPLAN 时不可改踏法。');
  const treadling = denseCopy(input.treadling, rows, '踏法', (selection, index) =>
    selectionCopy(selection, treadles, '第 ' + (index + 1) + ' 梭踏法'));
  const liftplan = input.mode === 'both' ? denseCopy(input.liftplan, rows, '提综', (selection, index) =>
    selectionCopy(selection, shafts, '第 ' + (index + 1) + ' 梭提综')) : null;
  const model = {columns, rows, shafts, treadles, risingShed: input.risingShed, threading, cells, tieup, treadling};
  for (let row = 0; row < rows; row += 1) {
    if (liftplan !== null) {
      const affected = new Set(treadling[row].flatMap(treadle => tieup[treadle - 1]));
      if (liftplan[row].length !== affected.size || liftplan[row].some(shaft => !affected.has(shaft))) {
        throw new TypeError('第 ' + (row + 1) + ' 梭的 LIFTPLAN 与 TIEUP + TREADLING 受动综片不一致。');
      }
    }
    if (drawRow(model, treadling[row]).some((value, column) => value !== cells[row * columns + column])) {
      throw new TypeError('原组织与第 ' + (row + 1) + ' 梭的穿综、系综重建不一致。');
    }
  }
  return model;
}

function candidateSelections(model) {
  const unique = new Map();
  for (let treadle = 1; treadle <= model.treadles; treadle += 1) {
    const selection = [treadle];
    unique.set(selection.join(','), selection);
  }
  for (const selection of model.treadling) {
    const normalized = [...selection].sort((first, second) => first - second);
    unique.set(normalized.join(','), normalized);
  }
  return [...unique.values()];
}

function beforeCandidate(first, second) {
  if (first.afterPenalty !== second.afterPenalty) return first.afterPenalty < second.afterPenalty;
  if (first.changedCells !== second.changedCells) return first.changedCells < second.changedCells;
  if (first.row !== second.row) return first.row < second.row;
  const length = Math.min(first.selection.treadles.length, second.selection.treadles.length);
  for (let index = 0; index < length; index += 1) {
    if (first.selection.treadles[index] !== second.selection.treadles[index]) {
      return first.selection.treadles[index] < second.selection.treadles[index];
    }
  }
  return first.selection.treadles.length < second.selection.treadles.length;
}

export function suggestTreadlingRepair(model, limit,
  {startPick = 0, endPick, maxChanges = 8, lockedPicks = [], protectedRegions = []} = {}) {
  const validated = validateModel(model);
  integer(limit, 1, MAX_DIMENSION, '浮长上限');
  const start = integer(startPick, 0, validated.rows - 1, '首个可改梭号');
  const end = integer(endPick === undefined ? validated.rows - 1 : endPick, start, validated.rows - 1, '最后可改梭号');
  const changeCap = integer(maxChanges, 0, 8, '最大修改步数');
  if (!Array.isArray(lockedPicks) || Object.keys(lockedPicks).length !== lockedPicks.length
    || lockedPicks.some(row => !Number.isSafeInteger(row) || row < 0 || row >= validated.rows)
    || new Set(lockedPicks).size !== lockedPicks.length) throw new RangeError('保护梭须为不重复的有效梭号。');
  const protectedRows = new Set(lockedPicks);
  const protectedCells = protectedCellMask(protectedRegions, validated.columns, validated.rows);
  const beforePenalty = scoreCells(validated.cells, validated.columns, validated.rows, limit);
  if (validated.treadling === null) {
    return {status: 'liftplan-only', treadling: null, cells: [...validated.cells], changes: [], beforePenalty, afterPenalty: beforePenalty};
  }
  const candidates = candidateSelections(validated);
  const editableCount = Array.from({length: end - start + 1}, (_unused, index) => start + index)
    .filter(row => !protectedRows.has(row)).length;
  const candidateBudget = editableCount * candidates.length * changeCap;
  if (candidateBudget > WHOLE_REPAIR_MAX_CANDIDATE_EVALUATIONS) {
    throw new RangeError('候选踏法预算超限：最多 '
      + WHOLE_REPAIR_MAX_CANDIDATE_EVALUATIONS + ' 次增量评估；请缩小梭范围或 maxChanges。');
  }
  const {cells, treadling, columns, rows} = validated;
  const selections = candidates.map(treadles => {
    const rowCells = drawRow(validated, treadles);
    return {treadles, rowCells, rowPenalty: scoreLine(rowCells, limit)};
  });
  const rowPenalties = Array.from({length: validated.rows}, (_unused, row) =>
    scoreLine(cells.slice(row * validated.columns, (row + 1) * validated.columns), limit));
  const changes = [];
  let penalty = beforePenalty;
  for (let step = 0; step < changeCap && penalty > 0; step += 1) {
    const deltas = flipDeltas(cells, columns, rows, start, end, limit);
    let best = null;
    for (let row = start; row <= end; row += 1) {
      if (protectedRows.has(row)) continue;
      const offset = row * columns;
      const deltaOffset = (row - start) * columns;
      const oldRowPenalty = rowPenalties[row];
      for (const selection of selections) {
        let changedCells = 0;
        let verticalDelta = 0;
        let protectedChange = false;
        for (let column = 0; column < columns; column += 1) {
          if (cells[offset + column] === selection.rowCells[column]) continue;
          if (protectedCells[offset + column]) {
            protectedChange = true;
            break;
          }
          changedCells += 1;
          verticalDelta += deltas[deltaOffset + column];
        }
        if (protectedChange || !changedCells) continue;
        const afterPenalty = penalty - oldRowPenalty + selection.rowPenalty + verticalDelta;
        if (afterPenalty >= penalty) continue;
        const candidate = {row, selection, changedCells, afterPenalty};
        if (best === null || beforeCandidate(candidate, best)) best = candidate;
      }
    }
    if (best === null) break;
    const {rowCells, rowPenalty, treadles} = best.selection;
    const offset = best.row * columns;
    const previous = treadling[best.row];
    for (let column = 0; column < columns; column += 1) cells[offset + column] = rowCells[column];
    treadling[best.row] = [...treadles];
    rowPenalties[best.row] = rowPenalty;
    changes.push({row: best.row, before: previous, after: [...treadles], changedCells: best.changedCells});
    penalty = best.afterPenalty;
  }
  return {
    status: changes.length ? 'improved' : 'unchanged', treadling, cells, changes,
    beforePenalty, afterPenalty: penalty
  };
}
