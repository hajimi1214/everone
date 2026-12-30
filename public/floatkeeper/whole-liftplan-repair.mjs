import {scanWholeDraft} from './whole-analysis.mjs';
import {WHOLE_WIF_LIMITS, MAX_SHAFTS_AND_TREADLES} from './whole-wif.mjs';
import {protectedCellMask} from './protected-regions.mjs';

export const WHOLE_LIFTPLAN_REPAIR_MAX_CANDIDATE_EVALUATIONS = 250000;
const maximumDimension = WHOLE_WIF_LIMITS.dimension;
const maximumActionCount = MAX_SHAFTS_AND_TREADLES;

function record(value, label) {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(label + ' 必须是普通对象。');
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + ' 不能包含访问器或不可枚举字段。');
    }
  }
}

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 须为 ' + minimum + ' 至 ' + maximum + ' 的整数。');
  }
  return value;
}

function denseCopy(values, length, label, read) {
  if (!Array.isArray(values) || Object.getPrototypeOf(values) !== Array.prototype
    || values.length !== length || Reflect.ownKeys(values).length !== length + 1) {
    throw new TypeError(label + ' 须为长度 ' + length + ' 的稠密数组，不含额外字段。');
  }
  return Array.from({length}, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(values, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + ' 不能包含空项或访问器。');
    }
    return read(descriptor.value, index);
  });
}

function selectionCopy(selection, maximum, label) {
  if (!Array.isArray(selection) || selection.length > maximum) {
    throw new TypeError(label + ' 须为无重复编号列表；空提综使用 []。');
  }
  const unique = new Set();
  return denseCopy(selection, selection.length, label, shaft => {
    integer(shaft, 1, maximum, label + ' 综号');
    if (unique.has(shaft)) throw new TypeError(label + ' 中的综号不得重复。');
    unique.add(shaft);
    return shaft;
  });
}

function validateModel(input) {
  record(input, '织机模型');
  if (input.mode !== 'liftplan' || input.treadling !== null) {
    throw new TypeError('仅支持 parseWholeWif 返回的单一 LIFTPLAN 模型，不改写踏法或双表示。');
  }
  const columns = integer(input.columns, 1, maximumDimension, '经线列数');
  const rows = integer(input.rows, 1, maximumDimension, '纬线行数');
  const shafts = integer(input.shafts, 1, maximumActionCount, '综片数');
  const treadles = integer(input.treadles, 0, maximumActionCount, '踏板数');
  if (typeof input.risingShed !== 'boolean') throw new TypeError('必须明确升综或沉综方向。');
  const threading = denseCopy(input.threading, columns, '穿综', (entry, column) => {
    const label = '第 ' + (column + 1) + ' 列穿综';
    if (!Array.isArray(entry)) return [integer(entry, 1, shafts, label + ' 综号')];
    if (!entry.length) throw new TypeError(label + ' 至少须有一片综。');
    return selectionCopy(entry, shafts, label);
  });
  const liftplan = denseCopy(input.liftplan, rows, '提综', (selection, row) =>
    selectionCopy(selection, shafts, '第 ' + (row + 1) + ' 梭提综'));
  const effectiveLiftplan = denseCopy(input.effectiveLiftplan, rows, '有效提综', (selection, row) =>
    selectionCopy(selection, shafts, '第 ' + (row + 1) + ' 梭有效提综'));
  if (input.tieup !== null) {
    denseCopy(input.tieup, treadles, '未使用系综', (selection, treadle) =>
      selectionCopy(selection, shafts, '第 ' + (treadle + 1) + ' 组系综'));
  }
  const cells = denseCopy(input.cells, columns * rows, '组织图', (value, index) => {
    if (value !== 0 && value !== 1) throw new TypeError('交点 ' + index + ' 必须为 0 或 1。');
    return value;
  });
  for (let row = 0; row < rows; row += 1) {
    const selected = new Set(liftplan[row]);
    if (effectiveLiftplan[row].length !== liftplan[row].length
      || effectiveLiftplan[row].some((shaft, index) => shaft !== liftplan[row][index])) {
      throw new TypeError('第 ' + (row + 1) + ' 梭的原提综与有效提综不一致。');
    }
    for (let column = 0; column < columns; column += 1) {
      const raised = threading[column].some(shaft => selected.has(shaft));
      const value = Number(input.risingShed ? raised : !raised);
      if (cells[row * columns + column] !== value) {
        throw new TypeError('原组织与第 ' + (row + 1) + ' 梭的穿综、提综重建不一致。');
      }
    }
  }
  return {columns, rows, shafts, threading, liftplan, cells};
}

function readOptions(options, rows) {
  record(options, '修补选项');
  const allowed = ['startPick', 'endPick', 'maxChanges', 'lockedPicks', 'protectedRegions'];
  if (Reflect.ownKeys(options).some(key => !allowed.includes(key))) throw new TypeError('修补选项含未知字段。');
  const start = integer(options.startPick === undefined ? 0 : options.startPick, 0, rows - 1, '首个可改梭号');
  const end = integer(options.endPick === undefined ? rows - 1 : options.endPick, start, rows - 1, '最后可改梭号');
  const maxChanges = integer(options.maxChanges === undefined ? 8 : options.maxChanges, 0, 8, '最大修改行数');
  const sourceLocks = options.lockedPicks === undefined ? [] : options.lockedPicks;
  if (!Array.isArray(sourceLocks) || sourceLocks.length > rows) throw new RangeError('保护梭须为不重复的有效梭号。');
  const lockedPicks = denseCopy(sourceLocks, sourceLocks.length, '保护梭', row => integer(row, 0, rows - 1, '保护梭'));
  if (new Set(lockedPicks).size !== lockedPicks.length) throw new RangeError('保护梭须为不重复的有效梭号。');
  return {start, end, maxChanges, lockedPicks};
}

function scoreLine(values, limit) {
  let penalty = 0;
  let length = 0;
  let previous;
  for (const value of values) {
    if (value === previous) length += 1;
    else {
      penalty += Math.max(0, length - limit);
      previous = value;
      length = 1;
    }
  }
  return penalty + Math.max(0, length - limit);
}

function windowsThrough(left, right, limit) {
  return Math.max(0, Math.min(left, limit) - Math.max(0, limit - right) + 1);
}

function flipDeltas(cells, columns, rows, start, end, limit) {
  const above = [new Uint16Array(cells.length), new Uint16Array(cells.length)];
  const below = [new Uint16Array(cells.length), new Uint16Array(cells.length)];
  for (let column = 0; column < columns; column += 1) {
    for (let row = 1; row < rows; row += 1) {
      const index = row * columns + column;
      const previous = index - columns;
      above[cells[previous]][index] = above[cells[previous]][previous] + 1;
    }
    for (let row = rows - 2; row >= 0; row -= 1) {
      const index = row * columns + column;
      const following = index + columns;
      below[cells[following]][index] = below[cells[following]][following] + 1;
    }
  }
  const deltas = new Int16Array((end - start + 1) * columns);
  const first = start * columns;
  for (let index = first; index < first + deltas.length; index += 1) {
    const state = cells[index];
    deltas[index - first] = windowsThrough(above[1 - state][index], below[1 - state][index], limit)
      - windowsThrough(above[state][index], below[state][index], limit);
  }
  return deltas;
}

function toggleSelection(original, shaft) {
  const selection = original.includes(shaft) ? original.filter(value => value !== shaft) : [...original, shaft];
  return selection.sort((first, second) => first - second);
}

function beforeCandidate(first, second) {
  if (first.afterPenalty !== second.afterPenalty) return first.afterPenalty < second.afterPenalty;
  if (first.changedCells !== second.changedCells) return first.changedCells < second.changedCells;
  if (first.row !== second.row) return first.row < second.row;
  const length = Math.min(first.after.length, second.after.length);
  for (let index = 0; index < length; index += 1) {
    if (first.after[index] !== second.after[index]) return first.after[index] < second.after[index];
  }
  return first.after.length < second.after.length;
}

export function suggestLiftplanRepair(model, limit, options = {}) {
  const validated = validateModel(model);
  integer(limit, 1, maximumDimension, '浮长上限');
  const {start, end, maxChanges, lockedPicks} = readOptions(options, validated.rows);
  const protectedCells = protectedCellMask(options.protectedRegions === undefined ? [] : options.protectedRegions,
    validated.columns, validated.rows);
  const unavailable = new Set(lockedPicks);
  let editableCount = 0;
  for (let row = start; row <= end; row += 1) {
    if (!unavailable.has(row)) editableCount += 1;
  }
  const stepCap = Math.min(maxChanges, editableCount);
  const candidateBudget = (2 * editableCount - stepCap + 1) * stepCap / 2 * (validated.shafts + 1);
  if (candidateBudget > WHOLE_LIFTPLAN_REPAIR_MAX_CANDIDATE_EVALUATIONS) {
    throw new RangeError('候选提综预算超限：最多 ' + WHOLE_LIFTPLAN_REPAIR_MAX_CANDIDATE_EVALUATIONS
      + ' 次增量评估；请缩小梭范围、增加保护梭或降低 maxChanges。');
  }
  const {columns, rows, shafts, cells, liftplan} = validated;
  const beforePenalty = scanWholeDraft({columns, rows, cells}, limit).violations
    .reduce((total, span) => total + span.length - limit, 0);
  const shaftColumns = Array.from({length: shafts}, () => []);
  for (let column = 0; column < columns; column += 1) {
    for (const shaft of validated.threading[column]) shaftColumns[shaft - 1].push(column);
  }
  const changes = [];
  let penalty = beforePenalty;
  let candidateEvaluations = 0;
  let stopReason = 'change-limit';
  for (let step = 0; step < stepCap && penalty > 0; step += 1) {
    const deltas = flipDeltas(cells, columns, rows, start, end, limit);
    let best = null;
    for (let row = start; row <= end; row += 1) {
      if (unavailable.has(row)) continue;
      const offset = row * columns;
      const deltaOffset = (row - start) * columns;
      const rowCells = cells.slice(offset, offset + columns);
      const oldRowPenalty = scoreLine(rowCells, limit);
      const selected = new Set(liftplan[row]);
      const affectedCounts = new Uint16Array(columns);
      for (const shaft of selected) {
        for (const column of shaftColumns[shaft - 1]) affectedCounts[column] += 1;
      }
      candidateEvaluations += 1;
      for (let shaft = 1; shaft <= shafts; shaft += 1) {
        candidateEvaluations += 1;
        const changedColumns = shaftColumns[shaft - 1].filter(column =>
          affectedCounts[column] === (selected.has(shaft) ? 1 : 0));
        if (!changedColumns.length || changedColumns.some(column => protectedCells[offset + column])) continue;
        let verticalDelta = 0;
        for (const column of changedColumns) {
          rowCells[column] = 1 - rowCells[column];
          verticalDelta += deltas[deltaOffset + column];
        }
        const afterPenalty = penalty - oldRowPenalty + scoreLine(rowCells, limit) + verticalDelta;
        for (const column of changedColumns) rowCells[column] = 1 - rowCells[column];
        if (afterPenalty >= penalty) continue;
        const candidate = {row, after: toggleSelection(liftplan[row], shaft), changedColumns,
          changedCells: changedColumns.length, afterPenalty};
        if (best === null || beforeCandidate(candidate, best)) best = candidate;
      }
    }
    if (best === null) {
      stopReason = 'local-minimum';
      break;
    }
    const before = liftplan[best.row];
    for (const column of best.changedColumns) {
      const index = best.row * columns + column;
      cells[index] = 1 - cells[index];
    }
    liftplan[best.row] = [...best.after];
    unavailable.add(best.row);
    changes.push({row: best.row, before: [...before], after: [...best.after], changedCells: best.changedCells});
    penalty = best.afterPenalty;
  }
  if (penalty === 0) stopReason = 'penalty-zero';
  else if (!editableCount) stopReason = 'no-editable-picks';
  return {
    status: changes.length ? 'improved' : 'unchanged', treadling: null, liftplan, cells, changes,
    beforePenalty, afterPenalty: penalty,
    search: {method: 'greedy', domain: 'original-row-single-shaft-toggle', periodic: false, optimal: false,
      maxCandidateEvaluations: WHOLE_LIFTPLAN_REPAIR_MAX_CANDIDATE_EVALUATIONS,
      candidateBudget, candidateEvaluations, editablePicks: editableCount, maxChanges, steps: changes.length, stopReason}
  };
}
