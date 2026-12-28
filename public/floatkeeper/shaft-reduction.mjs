import {parseWholeWif} from './whole-wif.mjs';
import {validateProtectedRegions} from './protected-regions.mjs';

export const SHAFT_REDUCTION_LIMITS = Object.freeze({sourceShafts: 12, targetShafts: 8,
  groupRowVisits: 3000000, partitionTransitions: 8000000, forcedMaskVisits: 3000000});

const scope = 'merge-source-shafts-no-splitting';
const impossible = 0xffffffff;

function spend(work, field, amount) {
  if (amount > SHAFT_REDUCTION_LIMITS[field] - work[field]) {
    throw new RangeError('降综工作预算超限（' + field + '）；未截断搜索或返回近似结果。');
  }
  work[field] += amount;
}

function readOptions(input, columns, rows) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype) throw new TypeError('降综选项须为普通对象。');
  const allowed = ['lockedPicks', 'protectedRegions'];
  const options = {};
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!allowed.includes(key) || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('降综选项含未知字段、访问器或不可枚举字段。');
    }
    options[key] = descriptor.value;
  }
  const picks = options.lockedPicks === undefined ? [] : options.lockedPicks;
  if (!Array.isArray(picks) || Object.getPrototypeOf(picks) !== Array.prototype || picks.length > rows
    || Reflect.ownKeys(picks).length !== picks.length + 1) throw new TypeError('保护梭须为普通稠密编号数组。');
  const locked = new Set();
  for (let index = 0; index < picks.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(picks, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError('保护梭不能含空项或访问器。');
    const row = descriptor.value;
    if (!Number.isSafeInteger(row) || row < 0 || row >= rows || locked.has(row)) {
      throw new RangeError('保护梭须为不重复的 0-based 有效梭号。');
    }
    locked.add(row);
  }
  const regions = validateProtectedRegions(options.protectedRegions === undefined ? [] : options.protectedRegions, columns, rows);
  return {locked, regions};
}

function sourceGroups(model, work) {
  if (model.threading.some(entry => !Number.isSafeInteger(entry))) {
    throw new TypeError('降综只支持每根经线单综穿综，不拆分或猜测多综穿综。');
  }
  const sourceShafts = [...new Set(model.threading)].sort((first, second) => first - second);
  if (sourceShafts.length > SHAFT_REDUCTION_LIMITS.sourceShafts) {
    throw new RangeError('降综最多支持 12 片实际穿经的原综，不按声明中的空综计数。');
  }
  const indices = new Map(sourceShafts.map((shaft, index) => [shaft, index]));
  const columnGroups = model.threading.map(shaft => indices.get(shaft));
  const warpEnds = sourceShafts.map(() => []);
  columnGroups.forEach((group, column) => warpEnds[group].push(column));
  const histories = warpEnds.map(ends => {
    spend(work, 'groupRowVisits', model.rows);
    return Uint8Array.from({length: model.rows}, (_unused, row) => model.cells[row * model.columns + ends[0]]);
  });
  return {sourceShafts, columnGroups, warpEnds, histories};
}

function forcedValues(model, groups, settings, work) {
  const stride = model.columns + 1;
  const edges = new Int16Array(model.rows * stride);
  for (const region of settings.regions) {
    for (let row = region.startRow; row <= region.endRow; row += 1) {
      spend(work, 'forcedMaskVisits', 2);
      edges[row * stride + region.startColumn] += 1;
      edges[row * stride + region.endColumn + 1] -= 1;
    }
  }
  const ones = new Uint16Array(model.rows); const zeros = new Uint16Array(model.rows);
  for (let row = 0; row < model.rows; row += 1) {
    spend(work, 'forcedMaskVisits', model.columns);
    let coverage = 0;
    for (let column = 0; column < model.columns; column += 1) {
      coverage += edges[row * stride + column];
      if (!coverage && !settings.locked.has(row)) continue;
      const bit = 1 << groups.columnGroups[column];
      if (model.cells[row * model.columns + column]) ones[row] |= bit;
      else zeros[row] |= bit;
    }
  }
  return {ones, zeros};
}

function identicalHistoryGroups(histories) {
  const groups = new Map();
  histories.forEach((history, index) => {
    const key = history.join('');
    groups.set(key, (groups.get(key) ?? 0) | (1 << index));
  });
  return [...groups.values()];
}

function subsetScores(model, groups, forced, work) {
  const size = 1 << groups.sourceShafts.length;
  const weights = new Uint16Array(size); const populations = new Uint8Array(size);
  const firstIndices = new Uint8Array(size); const costs = new Uint32Array(size);
  const values = new Uint8Array(size * model.rows);
  for (let subset = 1; subset < size; subset += 1) {
    const bit = subset & -subset; const rest = subset ^ bit;
    const first = 31 - Math.clz32(bit);
    firstIndices[subset] = first;
    weights[subset] = weights[rest] + groups.warpEnds[first].length;
    populations[subset] = populations[rest] + 1;
  }
  const onesWeights = new Uint16Array(size);
  for (let row = 0; row < model.rows; row += 1) {
    spend(work, 'groupRowVisits', size - 1);
    for (let subset = 1; subset < size; subset += 1) {
      const first = firstIndices[subset]; const rest = subset ^ (1 << first);
      const original = groups.histories[first][row];
      const ones = onesWeights[rest] + original * groups.warpEnds[first].length;
      onesWeights[subset] = ones;
      if (costs[subset] === impossible) continue;
      const forceOne = Boolean(forced.ones[row] & subset); const forceZero = Boolean(forced.zeros[row] & subset);
      if (forceOne && forceZero) { costs[subset] = impossible; continue; }
      const zeros = weights[subset] - ones;
      const value = forceOne ? 1 : forceZero ? 0 : ones === zeros ? original : Number(ones > zeros);
      values[row * size + subset] = value;
      costs[subset] += value ? zeros : ones;
    }
  }
  return {size, costs, values, populations};
}

function partitionSubsets(scores, targetShafts, work) {
  const full = scores.size - 1;
  const totals = [null, scores.costs.slice()];
  const choices = [null, Uint16Array.from({length: scores.size}, (_unused, subset) => subset)];
  spend(work, 'partitionTransitions', full);
  for (let count = 2; count <= targetShafts; count += 1) {
    const current = new Uint32Array(scores.size).fill(impossible);
    const selected = new Uint16Array(scores.size);
    const previous = totals[count - 1];
    for (let mask = 1; mask <= full; mask += 1) {
      if (scores.populations[mask] < count) continue;
      const first = mask & -mask; const rest = mask ^ first;
      let tail = rest;
      while (true) {
        spend(work, 'partitionTransitions', 1);
        const group = tail | first; const remaining = mask ^ group;
        if (scores.populations[remaining] >= count - 1
          && scores.costs[group] !== impossible && previous[remaining] !== impossible) {
          const cost = scores.costs[group] + previous[remaining];
          if (cost < current[mask] || cost === current[mask] && group < selected[mask]) {
            current[mask] = cost; selected[mask] = group;
          }
        }
        if (!tail) break;
        tail = (tail - 1) & rest;
      }
    }
    totals.push(current); choices.push(selected);
  }
  let minimum = impossible; let count = 0;
  for (let candidate = 1; candidate <= targetShafts; candidate += 1) {
    if (totals[candidate][full] < minimum) { minimum = totals[candidate][full]; count = candidate; }
  }
  if (!count) return null;
  const masks = []; let remaining = full;
  for (let groupsLeft = count; groupsLeft > 0; groupsLeft -= 1) {
    const group = choices[groupsLeft][remaining];
    if (!group || (group & remaining) !== group) throw new Error('降综分组回溯不完整。');
    masks.push(group); remaining ^= group;
  }
  if (remaining) throw new Error('降综分组回溯遗漏原综。');
  return {masks, minimum};
}

function materialize(model, groups, forced, masks, minimum, targetShafts, work, scores = null) {
  const cells = new Array(model.cells.length); const threading = new Array(model.columns);
  const liftplan = Array.from({length: model.rows}, () => []);
  const changedRows = new Uint8Array(model.rows);
  const shaftGroups = []; let changedCells = 0;
  for (const [index, mask] of masks.entries()) {
    const shaft = index + 1; const sourceShafts = []; const warpEnds = [];
    const first = 31 - Math.clz32(mask & -mask);
    for (let source = 0; source < groups.sourceShafts.length; source += 1) {
      if (!(mask & (1 << source))) continue;
      sourceShafts.push(groups.sourceShafts[source]); warpEnds.push(...groups.warpEnds[source]);
    }
    warpEnds.sort((left, right) => left - right);
    for (const column of warpEnds) threading[column] = shaft;
    shaftGroups.push({shaft, sourceShafts, warpEnds});
    spend(work, 'groupRowVisits', model.rows);
    for (let row = 0; row < model.rows; row += 1) {
      const value = scores === null ? groups.histories[first][row] : scores.values[row * scores.size + mask];
      if (value ? forced.zeros[row] & mask : forced.ones[row] & mask) throw new Error('降综回溯改变了当前稿的保护交点。');
      if (value === Number(model.risingShed)) liftplan[row].push(shaft);
      for (const column of warpEnds) {
        const position = row * model.columns + column;
        cells[position] = value;
        if (value === model.cells[position]) continue;
        changedCells += 1; changedRows[row] = 1;
      }
    }
  }
  if (changedCells !== minimum) throw new Error('降综回溯实际改格与精确分组代价不一致。');
  return {columns: model.columns, rows: model.rows, cells, threading, liftplan,
    shaftCount: masks.length, sourceShafts: [...groups.sourceShafts], targetShafts, shaftGroups,
    changedCells, changedPicks: changedRows.reduce((sum, changed) => sum + changed, 0), minimumChangedCells: minimum,
    status: 'optimal', work: {...work}, scope};
}

export function reduceWholeDraftShafts(source, targetShafts, options = {}) {
  const model = parseWholeWif(source);
  if (!Number.isSafeInteger(targetShafts) || targetShafts < 1 || targetShafts > SHAFT_REDUCTION_LIMITS.targetShafts) {
    throw new RangeError('目标综数须为 1–8 的整数。');
  }
  const work = {groupRowVisits: 0, partitionTransitions: 0, forcedMaskVisits: 0};
  const settings = readOptions(options, model.columns, model.rows);
  const groups = sourceGroups(model, work);
  const forced = forcedValues(model, groups, settings, work);
  const unchanged = identicalHistoryGroups(groups.histories);
  if (unchanged.length <= targetShafts) return materialize(model, groups, forced, unchanged, 0, targetShafts, work);
  const scores = subsetScores(model, groups, forced, work);
  const solution = partitionSubsets(scores, targetShafts, work);
  if (solution === null) return {status: 'infeasible', scope, sourceShafts: [...groups.sourceShafts], targetShafts, work: {...work}};
  return materialize(model, groups, forced, solution.masks, solution.minimum, targetShafts, work, scores);
}
