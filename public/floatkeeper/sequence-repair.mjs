import {parseWholeWif} from './whole-wif.mjs';
import {scanWholeDraft, scanWholeDraftProfile, summarizeFloatProfile} from './whole-analysis.mjs';
import {protectedCellMask} from './protected-regions.mjs';
import {parseWholeWifForSequenceRecord} from './whole-wif.mjs';

export const SEQUENCE_LIMITS = Object.freeze({states: 65536, traceEntries: 2000000, transitions: 40000000, crossingVisits: 128000000});

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError(label + ' 须为 ' + minimum + '–' + maximum + ' 的整数。');
  return value;
}

function optionsFor(input, model) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype) throw new TypeError('整段求解选项须为普通对象。');
  const allowed = ['startPick', 'endPick', 'lockedPicks', 'protectedRegions'];
  for (const key of Reflect.ownKeys(input)) {
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (!allowed.includes(key) || !field.enumerable || !Object.hasOwn(field, 'value')) throw new TypeError('整段求解选项字段无效。');
  }
  const start = integer(input.startPick === undefined ? 0 : input.startPick, 0, model.rows - 1, '首梭');
  const end = integer(input.endPick === undefined ? model.rows - 1 : input.endPick, start, model.rows - 1, '末梭');
  const locks = input.lockedPicks === undefined ? [] : input.lockedPicks;
  if (!Array.isArray(locks) || Object.getPrototypeOf(locks) !== Array.prototype
    || Reflect.ownKeys(locks).length !== locks.length + 1) throw new TypeError('保护梭须为稠密编号数组。');
  const locked = new Set();
  for (let index = 0; index < locks.length; index += 1) {
    const field = Object.getOwnPropertyDescriptor(locks, String(index));
    if (!field?.enumerable || !Object.hasOwn(field, 'value')) throw new TypeError('保护梭不能含空项或访问器。');
    const row = integer(field.value, 0, model.rows - 1, '保护梭');
    if (locked.has(row)) throw new RangeError('保护梭不能重复。');
    locked.add(row);
  }
  const mask = protectedCellMask(input.protectedRegions === undefined ? [] : input.protectedRegions, model.columns, model.rows);
  return {start, end, locked, mask};
}

function actionOrder(first, second) {
  for (let index = 0; index < Math.min(first.length, second.length); index += 1) {
    if (first[index] !== second[index]) return first[index] - second[index];
  }
  return first.length - second.length;
}

function actionDomain(model) {
  const actions = new Map();
  for (let treadle = 1; treadle <= model.treadles; treadle += 1) actions.set(String(treadle), [treadle]);
  for (const selection of model.treadling) {
    const sorted = [...selection].sort((first, second) => first - second); actions.set(sorted.join(','), sorted);
  }
  return [...actions.values()].sort(actionOrder);
}

function patternFor(model, action) {
  const affected = new Uint8Array(model.shafts + 1);
  for (const treadle of action) for (const shaft of model.tieup[treadle - 1]) affected[shaft] = 1;
  return Uint8Array.from(model.threading, entry => {
    const moves = Array.isArray(entry) ? entry.some(shaft => affected[shaft]) : affected[entry];
    return Number(model.risingShed ? Boolean(moves) : !moves);
  });
}

function horizontalPenalty(cells, limit, profile) {
  let penalty = 0; let length = 0; let previous;
  for (const value of cells) {
    length = value === previous ? length + 1 : 1;
    const bound = profile ? (value ? profile.weftBack : profile.weftFace) : limit;
    if (length > bound) penalty += 1;
    previous = value;
  }
  return penalty;
}

function exactPickPeriod(model) {
  const rows = Array.from({length: model.rows}, (_unused, row) =>
    model.cells.slice(row * model.columns, (row + 1) * model.columns).join(''));
  for (let period = 2; period < model.rows; period += 1) {
    if (model.rows % period === 0 && rows.every((pattern, row) => pattern === rows[row % period])) return period;
  }
  return null;
}

function solvePreservedPeriod(model, settings, limits, initial, patterns, period, maxChangedCells) {
  const rowPatterns = Array.from({length: model.rows}, (_unused, row) =>
    model.cells.slice(row * model.columns, (row + 1) * model.columns).join(''));
  const currentIndices = new Map(patterns.map((pattern, index) => [pattern.cells.join(''), index]));
  const phaseOptions = Array.from({length: period}, (_unused, phase) => patterns
    .map((pattern, index) => ({pattern, index}))
    .filter(({pattern, index}) => pattern.horizontal === 0
      && Array.from({length: Math.ceil((model.rows - phase) / period)}, (_unused, cycle) => phase + cycle * period)
        .every(row => {
          const offset = row * model.columns;
          if ((row < settings.start || row > settings.end || settings.locked.has(row))
            && index !== currentIndices.get(rowPatterns[row])) return false;
          for (let column = 0; column < model.columns; column += 1) {
            if (settings.mask[offset + column] && pattern.cells[column] !== model.cells[offset + column]) return false;
          }
          return true;
        })));
  let assignments = 1;
  for (const options of phaseOptions) {
    if (!options.length) { assignments = 0; break; }
    assignments *= options.length;
    if (!Number.isSafeInteger(assignments) || assignments > SEQUENCE_LIMITS.states) {
      throw new RangeError('保留逐梭周期的候选数超限；未降低精度或改动稿件。');
    }
  }
  if (assignments * model.cells.length * 4 > SEQUENCE_LIMITS.crossingVisits) {
    throw new RangeError('保留逐梭周期的完整格网核验超出计算预算；未截断或改变稿件。');
  }
  let best = null;
  let nearest = null;
  for (let code = 0; code < assignments; code += 1) {
    let remainder = code;
    const phases = phaseOptions.map(options => {
      const selected = options[remainder % options.length];
      remainder = Math.floor(remainder / options.length);
      return selected;
    });
    let collapsesPeriod = false;
    for (let shorter = 1; shorter < period; shorter += 1) {
      if (period % shorter === 0 && phases.every((phase, index) =>
        phase.pattern.cells.join('') === phases[index % shorter].pattern.cells.join(''))) {
        collapsesPeriod = true;
        break;
      }
    }
    if (collapsesPeriod) continue;
    const cells = new Array(model.cells.length);
    let edits = 0;
    let changedPicks = 0;
    for (let row = 0; row < model.rows; row += 1) {
      const pattern = phases[row % period].pattern.cells;
      let rowChanged = false;
      for (let column = 0; column < model.columns; column += 1) {
        const index = row * model.columns + column;
        cells[index] = pattern[column];
        if (pattern[column] !== model.cells[index]) { edits += 1; rowChanged = true; }
      }
      changedPicks += Number(rowChanged);
    }
    const after = scanWholeDraftProfile({columns: model.columns, rows: model.rows, cells}, limits);
    const profile = summarizeFloatProfile(after);
    if (!nearest || profile.penalty < nearest.profile.penalty
      || profile.penalty === nearest.profile.penalty && edits < nearest.edits) {
      nearest = {profile, edits, spans: after.violations};
    }
    if (after.valid && (!best || edits < best.edits || edits === best.edits && changedPicks < best.changedPicks)) {
      best = {phases, cells, after, edits, changedPicks};
    }
  }
  const profileEvidence = after => ({limits, before: summarizeFloatProfile(initial),
    ...(after ? {after: summarizeFloatProfile(after)} : {}), preservedPickPeriod: period,
    ...(maxChangedCells === undefined ? {} : {maxChangedCells})});
  const sequence = {complete: true, mode: model.mode, method: 'period-preserving-enumeration',
    patternCount: patterns.length, states: assignments, evaluated: assignments, minimumPenalty: best ? 0 : nearest?.profile.penalty ?? null,
    minimumChangedCells: best?.edits ?? null, minimumChangedPicks: best?.changedPicks ?? null,
    ...(!best && nearest ? {nearestPeriodResult: {minimumPenalty: nearest.profile.penalty,
      minimumChangedCells: nearest.edits, counts: nearest.profile.counts, longest: nearest.profile.longest,
      spans: nearest.spans.slice(0, 24).map(({axis, line, start, length, value, limit, profileKey}) =>
        ({axis, line, start, length, value, limit, profileKey})), omittedSpanCount: Math.max(0, nearest.spans.length - 24)}} : {}),
    preservedPickPeriod: period, startPick: settings.start, endPick: settings.end, profile: profileEvidence(best?.after)};
  if (!best) return {status: 'sequence-infeasible', sequence: {...sequence, profileInfeasible: true}};
  const cells = [...best.cells];
  const treadling = model.treadling.map(action => [...action]);
  const changes = [];
  for (let row = 0; row < model.rows; row += 1) {
    const chosen = best.phases[row % period];
    const previous = model.cells.slice(row * model.columns, (row + 1) * model.columns);
    if (chosen.pattern.cells.every((value, column) => value === previous[column])) continue;
    const changedCells = chosen.pattern.cells.reduce((count, value, column) => count
      + Number(value !== previous[column]), 0);
    treadling[row] = [...chosen.pattern.action];
    changes.push({row, before: [...model.treadling[row]], after: [...chosen.pattern.action], changedCells});
  }
  const verified = scanWholeDraftProfile({columns: model.columns, rows: model.rows, cells}, limits);
  const changedCells = changes.reduce((sum, change) => sum + change.changedCells, 0);
  if (!verified.valid || changedCells !== best.edits || changes.length !== best.changedPicks) {
    throw new Error('逐梭周期候选与全稿重扫不一致，保留当前稿。');
  }
  if (maxChangedCells !== undefined && changedCells > maxChangedCells) {
    return {status: 'sequence-over-budget', sequence};
  }
  return {status: changes.length ? 'sequence-improved' : 'sequence-unchanged', cells, treadling, changes,
    beforePenalty: initial.violations.reduce((sum, span) => sum + span.length - span.limit, 0), afterPenalty: 0,
    sequence: {...sequence, profile: profileEvidence(verified)}};
}

function makeTransitionCosts(patterns, depth, columns, states, profile) {
  const count = patterns.length; const vertical = profile ? new Uint8Array(states * count) : new Uint16Array(states * count);
  if (!depth) return vertical;
  for (let state = 0; state < states; state += 1) {
    let remainder = state; const history = [];
    const warpFaceDepth = profile ? profile.warpFace : depth;
    const warpBackDepth = profile ? profile.warpBack : depth;
    const visitedDepth = Math.max(warpFaceDepth, warpBackDepth);
    for (let distance = 0; distance < visitedDepth; distance += 1) { history.push(remainder % count); remainder = Math.floor(remainder / count); }
    for (let column = 0; column < columns; column += 1) {
      if (profile) {
        for (let action = 0; action < count; action += 1) {
          const value = patterns[action].cells[column];
          const bound = value ? warpFaceDepth : warpBackDepth;
          if (bound && history.slice(0, bound).every(index => patterns[index].cells[column] === value)) {
            vertical[state * count + action] |= value ? 1 : 2;
          }
        }
        continue;
      }
      const value = patterns[history[0]].cells[column];
      if (history.some(index => patterns[index].cells[column] !== value)) continue;
      for (let action = 0; action < count; action += 1) {
        if (patterns[action].cells[column] === value) vertical[state * count + action] += 1;
      }
    }
  }
  return vertical;
}

export function solveTreadlingSequence(source, limit, options = {}) {
  const model = parseWholeWif(source);
  if (!['tieup', 'both'].includes(model.mode)) throw new RangeError('整段踏法求解需要 TIEUP + TREADLING；原生提综另用提综求解。');
  integer(limit, 1, 64, '浮长上限');
  const settings = optionsFor(options, model); const actions = actionDomain(model);
  const threadingLinks = model.threading.reduce((sum, entry) => sum + (Array.isArray(entry) ? entry.length : 1), 0);
  const reconstructionVisits = actions.reduce((sum, action) => sum
    + action.reduce((total, treadle) => total + model.tieup[treadle - 1].length, 0), 0)
    + actions.length * (threadingLinks + model.shafts + model.columns);
  if (reconstructionVisits > SEQUENCE_LIMITS.crossingVisits) throw new RangeError('踏法重建超出整段求解预算，未改变稿件。');
  const patternMap = new Map();
  for (const action of actions) {
    const cells = patternFor(model, action); const key = cells.join('');
    if (!patternMap.has(key)) patternMap.set(key, {action, cells, horizontal: horizontalPenalty(cells, limit)});
  }
  const patterns = [...patternMap.values()]; const count = patterns.length;
  const patternIndices = new Map([...patternMap.keys()].map((key, index) => [key, index]));
  const depth = limit < model.rows ? limit : 0; const states = count ** depth;
  if (!Number.isSafeInteger(states) || states > SEQUENCE_LIMITS.states || states * model.rows > SEQUENCE_LIMITS.traceEntries) {
    throw new RangeError('整段求解状态数超限（' + count + ' 种行模式、记忆 ' + depth + ' 行）；未降精度或改动稿件。');
  }
  const estimatedVisits = reconstructionVisits + model.rows * count * model.columns
    + (depth ? states * model.columns * (depth + count) : 0);
  if (estimatedVisits > SEQUENCE_LIMITS.crossingVisits) throw new RangeError('整段交点计算预算超限，未改变稿件。');
  const currentIndices = []; const choices = []; let choiceCount = 0;
  for (let row = 0; row < model.rows; row += 1) {
    const offset = row * model.columns; const current = model.cells.slice(offset, offset + model.columns);
    const currentIndex = patternIndices.get(current.join('')); currentIndices.push(currentIndex);
    const fixed = row < settings.start || row > settings.end || settings.locked.has(row); const rowChoices = [];
    for (let action = 0; action < count; action += 1) {
      if (fixed && action !== currentIndex) continue;
      let edits = 0; let blocked = false;
      for (let column = 0; column < model.columns; column += 1) {
        if (patterns[action].cells[column] === current[column]) continue;
        if (settings.mask[offset + column]) { blocked = true; break; }
        edits += 1;
      }
      if (!blocked) rowChoices.push({action, edits});
    }
    choices.push(rowChoices); choiceCount += rowChoices.length;
  }
  const estimatedTransitions = states * choiceCount;
  if (estimatedTransitions > SEQUENCE_LIMITS.transitions) throw new RangeError('整段转移预算超限；请缩小首末梭范围或增加保护，未截断搜索。');
  const vertical = makeTransitionCosts(patterns, depth, model.columns, states);
  const predecessors = new Int32Array(model.rows * states).fill(-1);
  const selectedActions = new Uint16Array(model.rows * states);
  const factor = model.rows * model.columns + 1; const tail = depth ? count ** (depth - 1) : 1;
  let costs = new Float64Array(states).fill(Infinity); costs[0] = 0; let evaluated = 0;
  for (let row = 0; row < model.rows; row += 1) {
    const next = new Float64Array(states).fill(Infinity);
    for (let state = 0; state < states; state += 1) {
      if (!Number.isFinite(costs[state])) continue;
      for (const {action, edits} of choices[row]) {
        evaluated += 1;
        const target = depth ? (state % tail) * count + action : 0;
        const penalty = patterns[action].horizontal + (depth && row >= limit ? vertical[state * count + action] : 0);
        const score = costs[state] + penalty * factor + edits;
        if (score >= next[target]) continue;
        next[target] = score; predecessors[row * states + target] = state; selectedActions[row * states + target] = action;
      }
    }
    costs = next;
  }
  let finalState = 0;
  for (let state = 1; state < states; state += 1) if (costs[state] < costs[finalState]) finalState = state;
  const optimalCost = costs[finalState];
  if (!Number.isSafeInteger(optimalCost)) throw new Error('整段求解未得到完整有限路径，保留当前稿。');
  const path = new Uint16Array(model.rows);
  for (let row = model.rows - 1; row >= 0; row -= 1) {
    path[row] = selectedActions[row * states + finalState]; finalState = predecessors[row * states + finalState];
    if (finalState < 0) throw new Error('整段求解回溯缺失，保留当前稿。');
  }
  const cells = [...model.cells]; const treadling = model.treadling.map(action => [...action]); const changes = [];
  for (let row = 0; row < model.rows; row += 1) {
    if (path[row] === currentIndices[row]) continue;
    const chosen = patterns[path[row]]; let changedCells = 0;
    for (let column = 0; column < model.columns; column += 1) {
      const index = row * model.columns + column; changedCells += Number(cells[index] !== chosen.cells[column]); cells[index] = chosen.cells[column];
    }
    treadling[row] = [...chosen.action]; changes.push({row, before: [...model.treadling[row]], after: [...chosen.action], changedCells});
  }
  const before = scanWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells}, limit);
  const after = scanWholeDraft({columns: model.columns, rows: model.rows, cells}, limit);
  const penaltyOf = scan => scan.violations.reduce((sum, span) => sum + span.length - limit, 0);
  const changedCells = changes.reduce((sum, change) => sum + change.changedCells, 0); const afterPenalty = penaltyOf(after);
  if (afterPenalty !== Math.floor(optimalCost / factor) || changedCells !== optimalCost % factor) throw new Error('整段得分与逐格重扫不一致，保留当前稿。');
  return {status: changes.length ? 'sequence-improved' : 'sequence-unchanged', cells, treadling, changes,
    beforePenalty: penaltyOf(before), afterPenalty, sequence: {complete: true, patternCount: count, states, evaluated,
      minimumPenalty: afterPenalty, minimumChangedCells: changedCells, startPick: settings.start, endPick: settings.end}};
}

export function solveStrictTreadlingSequenceProfile(source, profile, options = {}) {
  const model = parseWholeWifForSequenceRecord(source);
  if (!['tieup', 'both'].includes(model.mode) || !Array.isArray(model.treadling) || !Array.isArray(model.tieup)) {
    throw new RangeError('踏板域四类严格求解需要原生 TIEUP + TREADLING；提综稿另用提综求解。');
  }
  const initial = scanWholeDraftProfile({columns: model.columns, rows: model.rows, cells: model.cells}, profile);
  const limits = {...initial.limits};
  const settings = optionsFor({startPick: options.startPick, endPick: options.endPick,
    lockedPicks: options.lockedPicks, protectedRegions: options.protectedRegions}, model);
  if (Object.hasOwn(options, 'maxChangedCells')
    && (!Number.isSafeInteger(options.maxChangedCells) || options.maxChangedCells < 0 || options.maxChangedCells > model.cells.length)) {
    throw new RangeError('实际净改格上限无效。');
  }
  if (Object.hasOwn(options, 'preservePeriod')
    && (!Number.isSafeInteger(options.preservePeriod) || options.preservePeriod < 2
      || options.preservePeriod >= model.rows || options.preservePeriod !== exactPickPeriod(model))) {
    throw new RangeError('逐梭周期必须是输入稿实际存在的精确非平凡周期。');
  }
  const actions = actionDomain(model);
  const patternMap = new Map();
  for (const action of actions) {
    const cells = patternFor(model, action);
    const key = cells.join('');
    if (!patternMap.has(key)) patternMap.set(key, {action, cells, horizontal: horizontalPenalty(cells, null, limits)});
  }
  const patterns = [...patternMap.values()];
  if (options.preservePeriod !== undefined) {
    return solvePreservedPeriod(model, settings, limits, initial, patterns, options.preservePeriod, options.maxChangedCells);
  }
  const patternIndices = new Map(patterns.map((pattern, index) => [pattern.cells.join(''), index]));
  const warpFaceDepth = limits.warpFace < model.rows ? limits.warpFace : 0;
  const warpBackDepth = limits.warpBack < model.rows ? limits.warpBack : 0;
  const depth = Math.max(warpFaceDepth, warpBackDepth);
  const states = patterns.length ** depth;
  if (!Number.isSafeInteger(states) || states > SEQUENCE_LIMITS.states || states * model.rows > SEQUENCE_LIMITS.traceEntries) {
    throw new RangeError('四类踏板严格搜索状态数超限（' + patterns.length + ' 种行模式、记忆 ' + depth + ' 行）；未降精度或改动稿件。');
  }
  const verticalVisits = states * patterns.length * model.columns * depth;
  const estimatedVisits = model.rows * patterns.length * model.columns + verticalVisits;
  if (!Number.isSafeInteger(estimatedVisits) || estimatedVisits > SEQUENCE_LIMITS.crossingVisits) {
    throw new RangeError('四类踏板严格搜索交点预算超限；未截断搜索或改变稿件。');
  }
  const currentIndices = Array.from({length: model.rows}, (_unused, row) =>
    patternIndices.get(model.cells.slice(row * model.columns, (row + 1) * model.columns).join('')));
  const choices = [];
  let choiceCount = 0;
  for (let row = 0; row < model.rows; row += 1) {
    const offset = row * model.columns;
    const fixed = row < settings.start || row > settings.end || settings.locked.has(row);
    const rowChoices = [];
    for (let action = 0; action < patterns.length; action += 1) {
      const candidate = patterns[action];
      if (fixed && action !== currentIndices[row] || candidate.horizontal) continue;
      let edits = 0;
      let blocked = false;
      for (let column = 0; column < model.columns; column += 1) {
        if (candidate.cells[column] === model.cells[offset + column]) continue;
        if (settings.mask[offset + column]) { blocked = true; break; }
        edits += 1;
      }
      if (!blocked) rowChoices.push({action, edits});
    }
    choices.push(rowChoices);
    choiceCount += rowChoices.length;
  }
  const transitionVisits = states * choiceCount;
  if (!Number.isSafeInteger(transitionVisits) || transitionVisits > SEQUENCE_LIMITS.transitions) {
    throw new RangeError('四类踏板严格搜索转移预算超限；未截断搜索或改变稿件。');
  }
  const vertical = makeTransitionCosts(patterns, depth, model.columns, states,
    {...limits, warpFace: warpFaceDepth, warpBack: warpBackDepth});
  const predecessors = new Int32Array(model.rows * states).fill(-1);
  const selectedActions = new Uint16Array(model.rows * states);
  const tail = depth ? patterns.length ** (depth - 1) : 1;
  let costs = new Float64Array(states).fill(Infinity);
  costs[0] = 0;
  let peak = 1;
  let traceEntries = 0;
  let evaluated = 0;
  for (let row = 0; row < model.rows; row += 1) {
    const next = new Float64Array(states).fill(Infinity);
    for (let state = 0; state < states; state += 1) {
      if (!Number.isFinite(costs[state])) continue;
      for (const {action, edits} of choices[row]) {
        evaluated += 1;
        const crossingRuns = vertical[state * patterns.length + action];
        if (depth && ((row >= limits.warpFace && crossingRuns & 1) || (row >= limits.warpBack && crossingRuns & 2))) continue;
        const target = depth ? (state % tail) * patterns.length + action : 0;
        const score = costs[state] + edits;
        if (score >= next[target]) continue;
        next[target] = score;
        predecessors[row * states + target] = state;
        selectedActions[row * states + target] = action;
      }
    }
    peak = Math.max(peak, next.reduce((count, cost) => count + Number(Number.isFinite(cost)), 0));
    traceEntries += next.reduce((count, cost) => count + Number(Number.isFinite(cost)), 0);
    if (traceEntries > SEQUENCE_LIMITS.traceEntries) throw new RangeError('四类踏板严格搜索回溯预算超限；未截断搜索或改变稿件。');
    costs = next;
  }
  let finalState = -1;
  for (let state = 0; state < states; state += 1) {
    if (Number.isFinite(costs[state]) && (finalState < 0 || costs[state] < costs[finalState])) finalState = state;
  }
  const profileEvidence = after => ({limits, before: summarizeFloatProfile(initial), ...(after ? {after: summarizeFloatProfile(after)} : {}),
    ...(options.maxChangedCells === undefined ? {} : {maxChangedCells: options.maxChangedCells})});
  const minimumChangedCells = finalState < 0 ? null : costs[finalState];
  const sequence = {complete: true, mode: model.mode, method: 'zero-window-pruned-dp',
    patternCount: patterns.length, states: peak, evaluated, minimumPenalty: 0,
    minimumChangedCells,
    startPick: settings.start, endPick: settings.end, profile: profileEvidence(null)};
  if (finalState < 0) return {status: 'sequence-infeasible', sequence: {...sequence, minimumChangedCells: null}};
  if (options.maxChangedCells !== undefined && minimumChangedCells > options.maxChangedCells) {
    return {status: 'sequence-over-budget', sequence};
  }
  const path = new Uint16Array(model.rows);
  for (let row = model.rows - 1; row >= 0; row -= 1) {
    path[row] = selectedActions[row * states + finalState];
    finalState = predecessors[row * states + finalState];
    if (finalState < 0 && row > 0) throw new Error('四类踏板严格搜索回溯缺失，保留当前稿。');
  }
  const cells = [...model.cells];
  const treadling = model.treadling.map(action => [...action]);
  const changes = [];
  for (let row = 0; row < model.rows; row += 1) {
    const chosen = patterns[path[row]];
    if (path[row] === currentIndices[row]) continue;
    let changedCells = 0;
    for (let column = 0; column < model.columns; column += 1) {
      const index = row * model.columns + column;
      if (cells[index] !== chosen.cells[column]) changedCells += 1;
      cells[index] = chosen.cells[column];
    }
    treadling[row] = [...chosen.action];
    changes.push({row, before: [...model.treadling[row]], after: [...chosen.action], changedCells});
  }
  const after = scanWholeDraftProfile({columns: model.columns, rows: model.rows, cells}, limits);
  const changedCells = changes.reduce((sum, change) => sum + change.changedCells, 0);
  if (!after.valid || changedCells !== minimumChangedCells) throw new Error('四类踏板严格解与完整稿重扫不一致，保留当前稿。');
  return {status: changes.length ? 'sequence-improved' : 'sequence-unchanged', cells, treadling, changes,
    beforePenalty: initial.violations.reduce((sum, span) => sum + span.length - span.limit, 0), afterPenalty: 0,
    sequence: {...sequence, minimumChangedCells: changedCells, profile: profileEvidence(after)}};
}
