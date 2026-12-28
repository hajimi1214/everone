import {parseWholeWif} from './whole-wif.mjs';
import {validateProtectedRegions} from './protected-regions.mjs';

export const SHAFT_REDUCTION_FLOAT_LIMITS = Object.freeze({states: 65536, traceEntries: 8000000,
  transitions: 40000000, wordVisits: 160000000, domainVisits: 80000000, reconstructionVisits: 2000000});

function spend(work, field, amount) {
  if (amount > SHAFT_REDUCTION_FLOAT_LIMITS[field] - work[field]) {
    throw new RangeError('少综浮长求解预算超限（' + field + '）；未截断搜索或返回近似结果。');
  }
  work[field] += amount;
}

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError(label + '须为' + minimum + '–' + maximum + '的整数。');
  return value;
}

function popcount(value) {
  value -= (value >>> 1) & 0x55555555;
  value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
  return (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function horizontalPenalty(row, limit) {
  let penalty = 0; let length = 0; let previous = -1;
  for (const value of row) {
    length = value === previous ? length + 1 : 1;
    if (length > limit) penalty += 1;
    previous = value;
  }
  return penalty;
}

function checkerboard(cells, columns, rows) {
  for (let row = 0; row < rows; row += 1) for (let column = 0; column < columns; column += 1) {
    const value = cells[row * columns + column];
    if (column && value === cells[row * columns + column - 1]) return false;
    if (row && value === cells[(row - 1) * columns + column]) return false;
  }
  return true;
}

function validateResult(source, result) {
  const model = parseWholeWif(source);
  if (!result || result.status !== 'optimal' || result.scope !== 'merge-source-shafts-no-splitting') throw new TypeError('浮长重选只接受已完成的少综结果。');
  if (result.columns !== model.columns || result.rows !== model.rows || result.shaftCount < 1 || result.shaftCount > 8
    || !Array.isArray(result.threading) || result.threading.length !== model.columns) throw new RangeError('少综结果尺寸或穿综不一致。');
  const threading = result.threading.map(shaft => integer(shaft, 1, result.shaftCount, '少综穿综综号'));
  if (new Set(threading).size !== result.shaftCount) throw new RangeError('少综结果必须实际使用全部新综。');
  return {model, threading, shaftCount: result.shaftCount};
}

function makePatterns(columns, threading, shaftCount, risingShed) {
  const patterns = Array.from({length: 1 << shaftCount}, () => new Uint8Array(columns));
  for (let action = 0; action < patterns.length; action += 1) {
    for (let column = 0; column < columns; column += 1) patterns[action][column]
      = Number(Boolean(action & (1 << (threading[column] - 1))) === risingShed);
  }
  return patterns;
}

function rowWords(patterns, columns) {
  const words = Math.ceil(columns / 32);
  return patterns.map(pattern => {
    const packed = new Uint32Array(words);
    for (let column = 0; column < columns; column += 1) if (pattern[column]) packed[column >>> 5] |= 1 << (column & 31);
    return packed;
  });
}

function verticalPenalties(history, actionCount, words, columns, limit, work) {
  const penalties = new Uint16Array(actionCount);
  if (history.length < limit) return penalties;
  const wordCount = words[0].length; spend(work, 'wordVisits', wordCount * (history.length + actionCount));
  for (let action = 0; action < actionCount; action += 1) for (let word = 0; word < wordCount; word += 1) {
    const finalBits = word === wordCount - 1 && columns % 32 ? 2 ** (columns % 32) - 1 : 0xffffffff;
    let ones = finalBits; let zeros = finalBits;
    for (const previous of history) { ones &= words[previous][word]; zeros &= ~words[previous][word]; }
    const current = words[action][word]; penalties[action] += popcount((ones & current) | (zeros & ~current));
  }
  return penalties;
}

function protectedMask(columns, rows, lockedPicks, protectedRegions) {
  const mask = new Uint8Array(columns * rows); const locked = new Set(lockedPicks);
  for (const row of locked) mask.fill(1, row * columns, (row + 1) * columns);
  for (const region of protectedRegions) for (let row = region.startRow; row <= region.endRow; row += 1)
    for (let column = region.startColumn; column <= region.endColumn; column += 1) mask[row * columns + column] = 1;
  return mask;
}

export function optimizeReducedShaftFloats(source, reduction, limit, options = {}) {
  const {model, threading, shaftCount} = validateResult(source, reduction);
  integer(limit, 1, 64, '浮长上限');
  if (!options || Object.getPrototypeOf(options) !== Object.prototype) throw new TypeError('浮长重选选项须为普通对象。');
  const allowed = ['lockedPicks', 'protectedRegions', 'allowPlainWeave'];
  for (const key of Reflect.ownKeys(options)) if (!allowed.includes(key)) throw new TypeError('浮长重选选项含未知字段。');
  if (options.allowPlainWeave !== undefined && typeof options.allowPlainWeave !== 'boolean') {
    throw new TypeError('允许纯平纹选项须为布尔值。');
  }
  const lockedPicks = options.lockedPicks ?? [];
  if (!Array.isArray(lockedPicks) || new Set(lockedPicks).size !== lockedPicks.length
    || lockedPicks.some(row => !Number.isSafeInteger(row) || row < 0 || row >= model.rows)) throw new RangeError('保护梭列表无效。');
  const protectedRegions = validateProtectedRegions(options.protectedRegions ?? [], model.columns, model.rows);
  const work = {states: 0, traceEntries: 0, transitions: 0, wordVisits: 0, domainVisits: 0, reconstructionVisits: 0};
  const patterns = makePatterns(model.columns, threading, shaftCount, model.risingShed);
  const words = rowWords(patterns, model.columns); const actionCount = patterns.length;
  const rowPenalties = patterns.map(pattern => horizontalPenalty(pattern, limit));
  const requireNonPlain = options.allowPlainWeave !== true && !checkerboard(model.cells, model.columns, model.rows);
  const rowHasEqualNeighbor = patterns.map(pattern => {
    for (let column = 1; column < model.columns; column += 1) if (pattern[column] === pattern[column - 1]) return true;
    return false;
  });
  const fullAction = actionCount - 1;
  const locked = protectedMask(model.columns, model.rows, lockedPicks, protectedRegions);
  const domains = [];
  for (let row = 0; row < model.rows; row += 1) {
    const domain = [];
    for (let action = 0; action < actionCount; action += 1) {
      let valid = true; let edits = 0;
      for (let column = 0; column < model.columns; column += 1) {
        spend(work, 'domainVisits', 1);
        const index = row * model.columns + column;
        if (patterns[action][column] !== model.cells[index]) { edits += 1; if (locked[index]) valid = false; }
      }
      if (valid) domain.push({action, edits});
    }
    if (!domain.length) return {status: 'infeasible', scope: 'fixed-rethreaded-threading-all-picks', reason: 'protected-crossing-conflict', work};
    domains.push(domain);
  }
  const floatDepth = limit < model.rows ? limit : 0;
  const depth = requireNonPlain ? Math.max(floatDepth, 1) : floatDepth; const factor = model.cells.length + 1;
  let frontier = new Map([['', {history: [], cost: 0, nonPlain: false}]]); const trace = []; const verticalCache = new Map();
  for (let row = 0; row < model.rows; row += 1) {
    const next = new Map(); const domain = domains[row];
    for (const [key, state] of frontier) {
      spend(work, 'transitions', domain.length);
      let vertical = verticalCache.get(key);
      if (!vertical) { vertical = verticalPenalties(state.history, actionCount, words, model.columns, limit, work); verticalCache.set(key, vertical); }
      for (const choice of domain) {
        const penalty = rowPenalties[choice.action] + vertical[choice.action];
        const cost = state.cost + penalty * factor + choice.edits;
        const previousAction = state.history.at(-1);
        const nonPlain = requireNonPlain && (state.nonPlain || rowHasEqualNeighbor[choice.action]
          || previousAction !== undefined && (previousAction ^ choice.action) !== fullAction);
        const history = depth ? [...state.history, choice.action].slice(-depth) : [];
        const nextKey = (depth ? history.join(',') : '') + (requireNonPlain ? '|' + Number(nonPlain) : '');
        const previous = next.get(nextKey);
        if (previous === undefined || cost < previous.cost) next.set(nextKey, {history, cost, parent: key, action: choice.action, nonPlain});
      }
    }
    if (next.size > SHAFT_REDUCTION_FLOAT_LIMITS.states) throw new RangeError('少综浮长可达状态数超限；未截断。');
    spend(work, 'traceEntries', next.size); work.states = Math.max(work.states, next.size);
    trace.push(next); frontier = next;
  }
  let selectedKey = ''; let best = null;
  for (const [key, state] of frontier) {
    if (requireNonPlain && !state.nonPlain) continue;
    if (best === null || state.cost < best.cost) { best = state; selectedKey = key; }
  }
  if (!best) return {status: 'infeasible', scope: 'fixed-rethreaded-threading-all-picks',
    reason: requireNonPlain ? 'plain-weave-only' : 'empty-domain', work};
  const actions = new Uint16Array(model.rows); spend(work, 'reconstructionVisits', model.rows);
  for (let row = model.rows - 1; row >= 0; row -= 1) {
    const state = trace[row].get(selectedKey); if (!state) throw new Error('少综浮长回溯缺失。');
    actions[row] = state.action; selectedKey = state.parent;
  }
  const cells = new Array(model.cells.length); const liftplan = []; let changedCells = 0; const changedRows = new Uint8Array(model.rows);
  for (let row = 0; row < model.rows; row += 1) {
    const action = actions[row]; const pick = [];
    for (let shaft = 1; shaft <= shaftCount; shaft += 1) if (action & (1 << (shaft - 1))) pick.push(shaft);
    liftplan.push(pick);
    for (let column = 0; column < model.columns; column += 1) {
      const index = row * model.columns + column; cells[index] = patterns[action][column];
      if (cells[index] !== model.cells[index]) { changedCells += 1; changedRows[row] = 1; }
    }
  }
  const penalty = Math.floor(best.cost / factor); const changedPicks = changedRows.reduce((sum, value) => sum + value, 0);
  return {status: 'optimal', scope: 'fixed-rethreaded-threading-all-picks', feasible: penalty === 0,
    columns: model.columns, rows: model.rows, shaftCount, threading, cells, liftplan,
    sourceShafts: [...reduction.sourceShafts], shaftGroups: reduction.shaftGroups.map(group => ({...group,
      sourceShafts: [...group.sourceShafts], warpEnds: [...group.warpEnds]})),
    minimumPenalty: penalty, changedCells, changedPicks, plainWeaveGuard: requireNonPlain,
    minimumChangedCells: changedCells, work};
}
