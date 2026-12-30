import {protectedCellMask} from './protected-regions.mjs';
import {MAX_SHAFTS_AND_TREADLES, WHOLE_WIF_LIMITS} from './whole-wif.mjs';

export const TARGET_REPAIR_MAX_CANDIDATE_EVALUATIONS = 250000;
export const TARGET_REPAIR_MAX_CROSSING_VISITS = 128000000;

const maximumDimension = WHOLE_WIF_LIMITS.dimension;
const maximumActionCount = MAX_SHAFTS_AND_TREADLES;

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 须为 ' + minimum + ' 至 ' + maximum + ' 的整数。');
  }
  return value;
}

function record(value, label) {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(label + ' 必须是普通对象。');
  }
}

function denseArray(values, length, label, read) {
  if (!Array.isArray(values) || values.length !== length) {
    throw new TypeError(label + ' 须为长度 ' + length + ' 的稠密数组。');
  }
  return Array.from({length}, (_unused, index) => {
    if (!Object.hasOwn(values, index)) throw new TypeError(label + ' 不能包含空项。');
    return read(values[index], index);
  });
}

function selection(values, maximum, label) {
  if (!Array.isArray(values) || values.length > maximum) throw new TypeError(label + ' 须为有效编号数组。');
  const unique = new Set();
  return denseArray(values, values.length, label, value => {
    integer(value, 1, maximum, label + ' 编号');
    if (unique.has(value)) throw new TypeError(label + ' 不能包含重复编号。');
    unique.add(value);
    return value;
  });
}

function readModel(input) {
  record(input, '织机模型');
  const columns = integer(input.columns, 1, maximumDimension, '经线列数');
  const rows = integer(input.rows, 1, maximumDimension, '纬线行数');
  const shafts = integer(input.shafts, 1, maximumActionCount, '综片数');
  if (typeof input.risingShed !== 'boolean') throw new TypeError('必须明确升综或沉综方向。');
  if (!['tieup', 'both', 'liftplan'].includes(input.mode)) {
    throw new TypeError('定向搜索需要原生踏法或提综表示。');
  }
  const threading = denseArray(input.threading, columns, '穿综', (value, column) => {
    const label = '第 ' + (column + 1) + ' 根经线穿综';
    if (Array.isArray(value) && !value.length) throw new TypeError(label + ' 至少需要一片综。');
    return Array.isArray(value) ? selection(value, shafts, label) : [integer(value, 1, shafts, label + ' 综号')];
  });
  const cells = input.cells;
  if (!Array.isArray(cells) || cells.length !== columns * rows) throw new TypeError('组织图长度与织稿尺寸不符。');
  if (input.mode !== 'liftplan') {
    const treadles = integer(input.treadles, 1, maximumActionCount, '踏板数');
    const tieup = denseArray(input.tieup, treadles, '系综', (value, index) =>
      selection(value, shafts, '第 ' + (index + 1) + ' 组系综'));
    const treadling = denseArray(input.treadling, rows, '踏法', (value, index) =>
      selection(value, treadles, '第 ' + (index + 1) + ' 梭踏法'));
    const model = {mode: input.mode, columns, rows, shafts, treadles, risingShed: input.risingShed, threading, cells, tieup, treadling};
    if (input.mode === 'both') {
      const liftplan = denseArray(input.liftplan, rows, '提综', (value, index) =>
        selection(value, shafts, '第 ' + (index + 1) + ' 梭提综'));
      for (let row = 0; row < rows; row += 1) {
        const affected = new Set(treadling[row].flatMap(treadle => tieup[treadle - 1]));
        if (liftplan[row].length !== affected.size || liftplan[row].some(shaft => !affected.has(shaft))) {
          throw new TypeError('第 ' + (row + 1) + ' 梭的 LIFTPLAN 与 TIEUP + TREADLING 受动综片不一致。');
        }
        if (drawRow(model, treadling[row], false).some((value, column) => value !== cells[row * columns + column])) {
          throw new TypeError('原组织与第 ' + (row + 1) + ' 梭的穿综、系综重建不一致。');
        }
      }
    }
    return model;
  }
  const liftplan = denseArray(input.liftplan, rows, '提综', (value, index) =>
    selection(value, shafts, '第 ' + (index + 1) + ' 梭提综'));
  return {mode: 'liftplan', columns, rows, shafts, treadles: integer(input.treadles, 0, maximumDimension, '踏板数'),
    risingShed: input.risingShed, threading, cells, liftplan};
}

function readTarget(input, model, analysis) {
  record(input, '目标浮段');
  const keys = ['axis', 'line', 'start', 'length', 'value'];
  if (Reflect.ownKeys(input).length !== keys.length || Reflect.ownKeys(input).some(key => !keys.includes(key))) {
    throw new TypeError('目标浮段必须且只能包含 axis、line、start、length、value。');
  }
  if (input.axis !== 'warp' && input.axis !== 'weft') throw new TypeError('目标轴须为 warp 或 weft。');
  if (input.value !== 0 && input.value !== 1) throw new RangeError('目标组织值须为 0 或 1。');
  const lineCount = input.axis === 'warp' ? model.columns : model.rows;
  const spanLength = input.axis === 'warp' ? model.rows : model.columns;
  const line = integer(input.line, 0, lineCount - 1, '目标线号');
  const start = integer(input.start, 0, spanLength - 1, '目标起点');
  const length = integer(input.length, 1, spanLength - start, '目标段长度');
  if (analysis.columns !== model.columns || analysis.rows !== model.rows || analysis.periodic !== false
    || !Number.isSafeInteger(analysis.limit) || analysis.limit < 1) {
    throw new RangeError('整稿分析与当前非回绕织稿尺寸不符。');
  }
  const limit = analysis.limit;
  if (analysis.violationCount !== analysis.violations.length || analysis.valid !== (analysis.violationCount === 0)) {
    throw new TypeError('整稿分析的浮段记录不完整或不一致。');
  }
  const target = {axis: input.axis, line, start, length, value: input.value};
  const matches = analysis.violations.filter(span => span && span.axis === target.axis && span.line === line
    && span.start === start && span.length === length && span.value === target.value);
  if (length <= limit || matches.length !== 1 || matches[0].unbounded) {
    throw new RangeError('目标不是当前分析中的唯一超限有限浮段。');
  }
  function cell(position) {
    return target.axis === 'warp' ? model.cells[position * model.columns + line]
      : model.cells[line * model.columns + position];
  }
  for (let position = start; position < start + length; position += 1) {
    if (cell(position) !== target.value) throw new RangeError('目标浮段已过期，与当前组织图不符。');
  }
  if ((start > 0 && cell(start - 1) === target.value)
    || (start + length < spanLength && cell(start + length) === target.value)) {
    throw new RangeError('目标浮段已过期，不再是完整的极大浮段。');
  }
  let beforePenalty = 0;
  for (const span of analysis.violations) {
    if (!span || (span.axis !== 'warp' && span.axis !== 'weft') || !Number.isSafeInteger(span.line)
      || !Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.length)
      || span.length <= limit || (span.value !== 0 && span.value !== 1)
      || span.unbounded === true) {
      throw new TypeError('整稿分析含无效或回绕浮段，不能定向搜索。');
    }
    beforePenalty += span.length - limit;
  }
  return {target, limit, beforePenalty, spanLength};
}

function readOptions(input, rows) {
  record(input, '搜索选项');
  const allowed = ['startPick', 'endPick', 'lockedPicks', 'protectedRegions'];
  if (Reflect.ownKeys(input).some(key => !allowed.includes(key))) throw new TypeError('搜索选项含未知字段。');
  const start = integer(input.startPick === undefined ? 0 : input.startPick, 0, rows - 1, '首个可改梭号');
  const end = integer(input.endPick === undefined ? rows - 1 : input.endPick, start, rows - 1, '最后可改梭号');
  const sourceLocks = input.lockedPicks === undefined ? [] : input.lockedPicks;
  if (!Array.isArray(sourceLocks) || sourceLocks.length > rows) throw new TypeError('保护梭须为不重复的有效梭号列表。');
  const lockedPicks = denseArray(sourceLocks, sourceLocks.length, '保护梭', value => integer(value, 0, rows - 1, '保护梭号'));
  if (new Set(lockedPicks).size !== lockedPicks.length) throw new TypeError('保护梭不能包含重复梭号。');
  return {start, end, lockedPicks};
}

function windowsThrough(left, right, limit) {
  const minimumLeft = Math.max(0, limit - right);
  const maximumLeft = Math.min(left, limit);
  return Math.max(0, maximumLeft - minimumLeft + 1);
}

function verticalDeltas(model, limit) {
  const {columns, rows, cells} = model;
  const above = new Uint16Array(cells.length);
  for (let column = 0; column < columns; column += 1) {
    for (let row = 1; row < rows; row += 1) {
      const index = row * columns + column;
      const previous = index - columns;
      above[index] = cells[index - columns] === cells[index] ? above[previous] + 1 : 0;
    }
  }
  const deltas = new Int16Array(cells.length);
  for (let column = 0; column < columns; column += 1) {
    let followingValue = -1;
    let followingLength = 0;
    for (let row = rows - 1; row >= 0; row -= 1) {
      const index = row * columns + column;
      const value = cells[index];
      const aboveSame = above[index];
      const aboveOther = row > 0 && cells[index - columns] !== value ? above[index - columns] + 1 : 0;
      const belowSame = followingValue === value ? followingLength : 0;
      const belowOther = followingValue === 1 - value ? followingLength : 0;
      deltas[index] = windowsThrough(aboveOther, belowOther, limit)
        - windowsThrough(aboveSame, belowSame, limit);
      if (followingValue === value) followingLength += 1;
      else {
        followingValue = value;
        followingLength = 1;
      }
    }
  }
  return deltas;
}

function drawRow(model, picks, liftplan) {
  const affected = new Uint8Array(model.shafts + 1);
  if (liftplan) {
    for (const shaft of picks) affected[shaft] = 1;
  } else {
    for (const treadle of picks) {
      for (const shaft of model.tieup[treadle - 1]) affected[shaft] = 1;
    }
  }
  const values = new Uint8Array(model.columns);
  for (let column = 0; column < model.columns; column += 1) {
    const raised = model.threading[column].some(shaft => affected[shaft]);
    values[column] = Number(model.risingShed ? raised : !raised);
  }
  return values;
}

function scoreRow(values, limit, selectedStart, selectedEnd, selectedValue) {
  let penalty = 0;
  let remaining = 0;
  let runStart = 0;
  let runValue = values[0];
  for (let position = 1; position <= values.length; position += 1) {
    if (position < values.length && values[position] === runValue) continue;
    const runLength = position - runStart;
    penalty += Math.max(0, runLength - limit);
    if (runValue === selectedValue && runStart < selectedEnd && position > selectedStart) {
      remaining = Math.max(remaining, runLength);
    }
    if (position < values.length) {
      runStart = position;
      runValue = values[position];
    }
  }
  return {penalty, remaining};
}

function normalizePicks(values) {
  return [...values].sort((first, second) => first - second);
}

function comparePicks(first, second) {
  for (let index = 0; index < Math.min(first.length, second.length); index += 1) {
    if (first[index] !== second[index]) return first[index] - second[index];
  }
  return first.length - second.length;
}

function compareStable(first, second) {
  return first.row - second.row || comparePicks(first.picks, second.picks);
}

function compareShortest(first, second) {
  return first.remaining - second.remaining || first.afterPenalty - second.afterPenalty
    || first.changedCells - second.changedCells || compareStable(first, second);
}

function compareLeastChange(first, second, limit) {
  const firstReaches = first.remaining <= limit;
  const secondReaches = second.remaining <= limit;
  return Number(secondReaches) - Number(firstReaches)
    || (!firstReaches && first.remaining !== second.remaining ? first.remaining - second.remaining : 0)
    || first.changedCells - second.changedCells || first.afterPenalty - second.afterPenalty
    || compareStable(first, second);
}

function tieupCandidates(model) {
  const candidates = new Map();
  for (let treadle = 1; treadle <= model.tieup.length; treadle += 1) {
    const picks = [treadle];
    candidates.set(String(treadle), picks);
  }
  for (const source of model.treadling) {
    const picks = normalizePicks(source);
    candidates.set(picks.join(','), picks);
  }
  return [...candidates.values()].sort(comparePicks);
}

function liftplanCandidates(model, row) {
  const source = model.liftplan[row];
  const selected = new Set(source);
  const candidates = [];
  for (let shaft = 1; shaft <= model.shafts; shaft += 1) {
    const next = selected.has(shaft) ? source.filter(value => value !== shaft) : [...source, shaft];
    candidates.push(normalizePicks(next));
  }
  return candidates.sort(comparePicks);
}

export function findTargetRepairs(modelInput, analysisInput, targetInput, optionsInput = {}) {
  record(analysisInput, '整稿分析');
  const model = readModel(modelInput);
  if (!Array.isArray(analysisInput.violations)) throw new TypeError('整稿分析缺少稠密浮段列表。');
  const {target, limit, beforePenalty} = readTarget(targetInput, model, analysisInput);
  const {start, end, lockedPicks} = readOptions(optionsInput, model.rows);
  const protectedCells = protectedCellMask(optionsInput.protectedRegions === undefined ? [] : optionsInput.protectedRegions,
    model.columns, model.rows);
  const locked = new Set(lockedPicks);
  const firstRow = target.axis === 'warp' ? Math.max(start, target.start) : Math.max(start, target.line);
  const lastRow = target.axis === 'warp' ? Math.min(end, target.start + target.length - 1) : Math.min(end, target.line);
  const editableRows = [];
  for (let row = firstRow; row <= lastRow; row += 1) {
    if (target.axis === 'weft' && row !== target.line) continue;
    if (!locked.has(row)) editableRows.push(row);
  }
  const lifting = model.mode === 'liftplan';
  const candidates = lifting ? null : tieupCandidates(model);
  const evaluationsBudget = !lifting ? editableRows.length * candidates.length
    : editableRows.length * model.shafts;
  const crossingVisits = model.columns * model.rows * 4 + evaluationsBudget * model.columns * 3;
  if (evaluationsBudget > TARGET_REPAIR_MAX_CANDIDATE_EVALUATIONS) {
    throw new RangeError('单梭候选评估预算超限：最多 ' + TARGET_REPAIR_MAX_CANDIDATE_EVALUATIONS + ' 次候选评估。');
  }
  if (crossingVisits > TARGET_REPAIR_MAX_CROSSING_VISITS) {
    throw new RangeError('单梭交点访问预算超限：最多 ' + TARGET_REPAIR_MAX_CROSSING_VISITS + ' 次交点访问。');
  }
  const deltas = verticalDeltas(model, limit);
  const winners = {shortest: null, 'least-change': null, 'non-worsening': null};
  let evaluations = 0;
  let shorteningCount = 0;
  for (const row of editableRows) {
    const actions = lifting ? liftplanCandidates(model, row) : candidates;
    const offset = row * model.columns;
    const sourceRowValues = model.cells.slice(offset, offset + model.columns);
    const sourceRowPenalty = scoreRow(sourceRowValues, limit, 0, 0, target.value).penalty;
    for (const picks of actions) {
      evaluations += 1;
      const nextRow = drawRow(model, picks, lifting);
      let changedCells = 0;
      let verticalDelta = 0;
      let protectedChange = false;
      for (let column = 0; column < model.columns; column += 1) {
        if (nextRow[column] === model.cells[offset + column]) continue;
        if (protectedCells[offset + column]) {
          protectedChange = true;
          break;
        }
        changedCells += 1;
        verticalDelta += deltas[offset + column];
      }
      if (protectedChange || !changedCells) continue;
      if (target.axis === 'warp' && nextRow[target.line] === target.value) continue;
      const scored = scoreRow(nextRow, limit, target.axis === 'weft' ? target.start : 0,
        target.axis === 'weft' ? target.start + target.length : 0, target.value);
      const remaining = target.axis === 'weft' ? scored.remaining
        : Math.max(row - target.start, target.start + target.length - 1 - row);
      if (remaining >= target.length) continue;
      shorteningCount += 1;
      const candidate = {row, picks, changedCells, remaining, afterPenalty: beforePenalty - sourceRowPenalty
        + scored.penalty + verticalDelta};
      if (winners.shortest === null || compareShortest(candidate, winners.shortest) < 0) winners.shortest = candidate;
      if (winners['least-change'] === null
        || compareLeastChange(candidate, winners['least-change'], limit) < 0) winners['least-change'] = candidate;
      if (candidate.afterPenalty <= beforePenalty && (winners['non-worsening'] === null
        || compareShortest(candidate, winners['non-worsening']) < 0)) winners['non-worsening'] = candidate;
    }
  }
  const options = [];
  const seen = new Set();
  for (const kind of ['shortest', 'least-change', 'non-worsening']) {
    const candidate = winners[kind];
    if (candidate === null) continue;
    const key = candidate.row + ':' + candidate.picks.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({row: candidate.row, picks: [...candidate.picks], changedCells: candidate.changedCells,
      remaining: candidate.remaining, afterPenalty: candidate.afterPenalty, kind});
  }
  return {target, limit, beforePenalty, evaluations, editablePicks: editableRows.length, shorteningCount, options};
}
