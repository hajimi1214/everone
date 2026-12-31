import {parseWholeWif} from './whole-wif.mjs';
import {scanWholeDraft, scanWholeDraftProfile, summarizeFloatProfile} from './whole-analysis.mjs';
import {protectedCellMask} from './protected-regions.mjs';

export const LIFTPLAN_SEQUENCE_LIMITS = Object.freeze({states: 65536, traceEntries: 8000000,
  transitions: 40000000, wordVisits: 128000000, reconstructionVisits: 128000000,
  paretoLabels: 262144, labelVisits: 160000000, allShaftSubsetLimit: 12});

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError(label + ' 须为 ' + minimum + '–' + maximum + ' 的整数。');
  return value;
}

function optionsFor(input, model) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype) throw new TypeError('整段提综选项须为普通对象。');
  const allowed = ['startPick', 'endPick', 'lockedPicks', 'protectedRegions', 'maxChangedCells', 'actionDomain'];
  for (const key of Reflect.ownKeys(input)) {
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (!allowed.includes(key) || !field.enumerable || !Object.hasOwn(field, 'value')) throw new TypeError('整段提综选项字段无效。');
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
  const maxChangedCells = input.maxChangedCells === undefined ? undefined
    : integer(input.maxChangedCells, 0, model.cells.length, '实际净改格上限');
  const actionDomain = input.actionDomain === undefined ? 'per-pick-single-shaft-toggle' : input.actionDomain;
  if (!['per-pick-single-shaft-toggle', 'per-pick-original-shaft-subsets'].includes(actionDomain)) {
    throw new TypeError('整段提综动作域无效。');
  }
  if (actionDomain === 'per-pick-original-shaft-subsets' && model.shafts > LIFTPLAN_SEQUENCE_LIMITS.allShaftSubsetLimit) {
    throw new RangeError('任意原综片组合最多支持 12 片综；未开始搜索。请改用单综片动作域，或减少当前 WIF 的综片数。');
  }
  return {start, end, locked, mask, maxChangedCells, actionDomain};
}

function spend(work, field, amount, label) {
  if (amount > LIFTPLAN_SEQUENCE_LIMITS[field] - work[field]) throw new RangeError(label + '超出整段提综预算；未截断搜索或改变稿件。');
  work[field] += amount;
}

function popcount(value) {
  value -= (value >>> 1) & 0x55555555;
  value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
  return (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function packRow(cells, offset, columns, work) {
  const wordCount = Math.ceil(columns / 32);
  spend(work, 'reconstructionVisits', columns, '交点重建');
  spend(work, 'wordVisits', wordCount, '位集访问');
  const words = new Uint32Array(wordCount);
  for (let word = 0; word < wordCount; word += 1) {
    let bits = 0;
    for (let column = word * 32; column < Math.min(columns, word * 32 + 32); column += 1) {
      if (cells[offset + column]) bits |= 1 << (column & 31);
    }
    words[word] = bits;
  }
  return words;
}

function horizontalPenalty(words, columns, limit, work, profile) {
  spend(work, 'reconstructionVisits', columns, '行模式重建');
  spend(work, 'wordVisits', words.length, '位集访问');
  let penalty = 0; let length = 0; let previous;
  for (let word = 0; word < words.length; word += 1) {
    const bits = words[word];
    for (let bit = 0; bit < Math.min(32, columns - word * 32); bit += 1) {
      const value = (bits >>> bit) & 1;
      length = value === previous ? length + 1 : 1;
      if (length > (profile ? (value === 0 ? profile.weftFace : profile.weftBack) : limit)) penalty += 1;
      previous = value;
    }
  }
  return penalty;
}

function makeDomains(model, settings, limit, work, profile) {
  const shaftColumns = Array.from({length: model.shafts + 1}, () => []);
  let threadingLinks = 0;
  for (let column = 0; column < model.columns; column += 1) {
    const shafts = [].concat(model.threading[column]);
    spend(work, 'reconstructionVisits', shafts.length, '穿综重建');
    threadingLinks += shafts.length;
    for (const shaft of shafts) shaftColumns[shaft].push(column);
  }
  const patterns = []; const patternMap = new Map(); const domains = [];
  function intern(words) {
    spend(work, 'wordVisits', words.length, '位集访问');
    const key = words.join(',');
    if (patternMap.has(key)) return patternMap.get(key);
    const index = patterns.length;
    patterns.push({words, horizontal: horizontalPenalty(words, model.columns, limit, work, profile)});
    patternMap.set(key, index);
    return index;
  }
  for (let row = 0; row < model.rows; row += 1) {
    const offset = row * model.columns; const original = packRow(model.cells, offset, model.columns, work);
    const originalPattern = intern(original);
    const domain = [{pattern: originalPattern, edits: 0, toggle: 0}];
    domains.push(domain);
    if (row < settings.start || row > settings.end || settings.locked.has(row)) continue;
    const protectedWords = packRow(settings.mask, offset, model.columns, work);
    const active = new Set(model.liftplan[row]); const counts = new Uint16Array(model.columns);
    for (const shaft of active) {
      spend(work, 'reconstructionVisits', shaftColumns[shaft].length, '提综重建');
      for (const column of shaftColumns[shaft]) counts[column] += 1;
    }
    const seen = new Set([originalPattern]);
    const actionCount = settings.actionDomain === 'per-pick-single-shaft-toggle' ? model.shafts : 2 ** model.shafts - 1;
    for (let actionIndex = 0; actionIndex < actionCount; actionIndex += 1) {
      const toggleMask = settings.actionDomain === 'per-pick-single-shaft-toggle' ? 2 ** actionIndex : actionIndex + 1;
      const toggles = [];
      for (let shaft = 1; shaft <= model.shafts; shaft += 1) {
        if (Math.floor(toggleMask / 2 ** (shaft - 1)) % 2) toggles.push(shaft);
      }
      const nextCounts = counts.slice();
      const affectedColumns = new Set();
      for (const shaft of toggles) {
        const change = active.has(shaft) ? -1 : 1;
        spend(work, 'reconstructionVisits', shaftColumns[shaft].length, '提综动作重建');
        for (const column of shaftColumns[shaft]) { nextCounts[column] += change; affectedColumns.add(column); }
      }
      const words = original.slice();
      spend(work, 'wordVisits', original.length * 2, '位集访问');
      for (const column of affectedColumns) {
        spend(work, 'reconstructionVisits', 1, '提综交点变化识别');
        if ((counts[column] > 0) === (nextCounts[column] > 0)) continue;
        spend(work, 'wordVisits', 2, '位集访问');
        words[column >>> 5] ^= 1 << (column & 31);
      }
      let edits = 0; let blocked = false;
      spend(work, 'wordVisits', words.length * 3, '位集访问');
      for (let word = 0; word < words.length; word += 1) {
        const delta = words[word] ^ original[word];
        if (delta & protectedWords[word]) blocked = true;
        edits += popcount(delta);
      }
      if (blocked || !edits) continue;
      const pattern = intern(words);
      if (seen.has(pattern)) continue;
      seen.add(pattern);
      domain.push({pattern, edits, toggles});
    }
  }
  return {patterns, domains, threadingLinks};
}

function historyEncoding(count, depth) {
  let power = 1;
  for (let index = 0; index < depth; index += 1) {
    if (power > Number.MAX_SAFE_INTEGER / count) return {numeric: false, tail: 0};
    power *= count;
  }
  return {numeric: true, tail: depth ? power / count : 1};
}

function minimumSequence(model, limit, patterns, domains, work, strict = false, profile = null) {
  const warpFace = profile ? profile.warpFace : limit;
  const warpBack = profile ? profile.warpBack : limit;
  const depth = Math.max(warpFace < model.rows ? warpFace : 0, warpBack < model.rows ? warpBack : 0);
  const count = patterns.length;
  const {numeric, tail} = historyEncoding(count, depth); const factor = model.cells.length + 1;
  const wordCount = Math.ceil(model.columns / 32); const remainder = model.columns % 32;
  const finalMask = remainder ? 2 ** remainder - 1 : 0xffffffff;
  const vertical = new Uint16Array(Math.max(...domains.map(domain => domain.length)));
  const history = new Array(depth); const trace = [];
  let frontier = [{key: numeric ? 0 : '', cost: 0}]; let peak = 1; let traceEntries = 0;
  for (let row = 0; row < model.rows; row += 1) {
    const domain = domains[row]; const domainCount = domain.length;
    spend(work, 'wordVisits', wordCount * domainCount * 2, '位集访问');
    const rowWords = new Uint32Array(wordCount * domainCount);
    for (let word = 0; word < wordCount; word += 1) {
      for (let action = 0; action < domainCount; action += 1) rowWords[word * domainCount + action] = patterns[domain[action].pattern].words[word];
    }
    const next = []; const indices = new Map();
    for (let parent = 0; parent < frontier.length; parent += 1) {
      const state = frontier[parent];
      spend(work, 'transitions', domainCount, '状态转移');
      vertical.fill(0, 0, domainCount);
      const onesDepth = row >= warpFace ? warpFace : 0;
      const zerosDepth = row >= warpBack ? warpBack : 0;
      const visitedDepth = Math.max(onesDepth, zerosDepth);
      if (visitedDepth) {
        if (numeric) {
          let value = state.key;
          for (let distance = 0; distance < visitedDepth; distance += 1) { history[distance] = value % count; value = Math.floor(value / count); }
        } else {
          const values = state.key.split(',');
          for (let distance = 0; distance < visitedDepth; distance += 1) history[distance] = Number(values[values.length - 1 - distance]);
        }
        spend(work, 'wordVisits', wordCount * (visitedDepth + domainCount), '经向位集访问');
        for (let word = 0; word < wordCount; word += 1) {
          const mask = word === wordCount - 1 ? finalMask : 0xffffffff;
          let ones = onesDepth ? mask : 0; let zeros = zerosDepth ? mask : 0;
          for (let distance = 0; distance < visitedDepth; distance += 1) {
            const bits = patterns[history[distance]].words[word];
            if (distance < onesDepth) ones &= bits;
            if (distance < zerosDepth) zeros &= ~bits;
          }
          for (let action = 0; action < domainCount; action += 1) {
            const bits = rowWords[word * domainCount + action];
            vertical[action] += popcount((ones & bits) | (zeros & ~bits));
          }
        }
      }
      let prefix;
      if (numeric) prefix = depth ? (state.key % tail) * count : 0;
      else { prefix = row < depth ? state.key : state.key.slice(state.key.indexOf(',') + 1); if (prefix) prefix += ','; }
      for (let action = 0; action < domainCount; action += 1) {
        if (strict && vertical[action]) continue;
        const choice = domain[action]; const pattern = patterns[choice.pattern];
        const key = !depth ? 0 : prefix + choice.pattern;
        const cost = state.cost + (pattern.horizontal + vertical[action]) * factor + choice.edits;
        const existing = indices.get(key);
        if (existing !== undefined) {
          if (cost < next[existing].cost) { next[existing].cost = cost; next[existing].parent = parent; next[existing].action = action; }
          continue;
        }
        if (next.length >= LIFTPLAN_SEQUENCE_LIMITS.states) throw new RangeError('整段提综可达状态数超限，未截断搜索或改变稿件。');
        if (traceEntries + next.length >= LIFTPLAN_SEQUENCE_LIMITS.traceEntries) throw new RangeError('整段提综回溯条目超限，未截断搜索或改变稿件。');
        indices.set(key, next.length); next.push({key, cost, parent, action});
      }
    }
    if (strict && !next.length) return null;
    peak = Math.max(peak, next.length); traceEntries += next.length;
    const parents = new Int32Array(next.length); const actions = new Uint16Array(next.length);
    for (let index = 0; index < next.length; index += 1) { parents[index] = next[index].parent; actions[index] = next[index].action; }
    trace.push({parents, actions}); frontier = next;
  }
  let selected = 0;
  for (let index = 1; index < frontier.length; index += 1) if (frontier[index].cost < frontier[selected].cost) selected = index;
  const cost = frontier[selected].cost;
  if (!Number.isSafeInteger(cost)) throw new Error('整段提综未得到完整有限路径，保留当前稿。');
  spend(work, 'reconstructionVisits', model.rows, '回溯重建');
  const path = new Uint16Array(model.rows);
  for (let row = model.rows - 1; row >= 0; row -= 1) {
    if (selected < 0 || selected >= trace[row].parents.length) throw new Error('整段提综回溯缺失，保留当前稿。');
    path[row] = trace[row].actions[selected]; selected = trace[row].parents[selected];
  }
  if (selected !== 0) throw new Error('整段提综回溯起点无效，保留当前稿。');
  return {path, cost, factor, peak, traceEntries};
}

function insertParetoLabel(labels, candidate, counts, work) {
  let low = 0; let high = labels.length;
  while (low < high) {
    spend(work, 'labelVisits', 1, 'Pareto 标签访问');
    const middle = Math.floor((low + high) / 2);
    if (labels[middle].edits < candidate.edits) low = middle + 1;
    else high = middle;
  }
  if (low > 0) {
    spend(work, 'labelVisits', 1, 'Pareto 标签访问');
    if (labels[low - 1].penalty <= candidate.penalty) return;
  }
  if (low < labels.length) {
    spend(work, 'labelVisits', 1, 'Pareto 标签访问');
    if (labels[low].edits === candidate.edits && labels[low].penalty <= candidate.penalty) return;
  }
  let end = low;
  while (end < labels.length) {
    spend(work, 'labelVisits', 1, 'Pareto 标签访问');
    if (labels[end].penalty < candidate.penalty) break;
    end += 1;
  }
  const nextCount = counts.next + 1 - (end - low);
  if (counts.frontier + nextCount > LIFTPLAN_SEQUENCE_LIMITS.paretoLabels) {
    throw new RangeError('整段提综 Pareto 同时存活标签数超限，未截断搜索或改变稿件。');
  }
  if (counts.trace + nextCount > LIFTPLAN_SEQUENCE_LIMITS.traceEntries) {
    throw new RangeError('整段提综回溯条目超限，未截断搜索或改变稿件。');
  }
  spend(work, 'labelVisits', labels.length - end + 1, 'Pareto 标签移动');
  labels.splice(low, end - low, candidate);
  counts.next = nextCount;
  counts.peak = Math.max(counts.peak, counts.frontier + nextCount);
}

function throughWindows(left, right, limit) {
  return Math.max(0, Math.min(left, limit) - Math.max(0, limit - right) + 1);
}

function certifySeparatedSequence(model, limit, patterns, domains, maxChangedCells, work) {
  if (!maxChangedCells) return null;
  const width = maxChangedCells + 1; const gap = limit < model.rows ? limit + 1 : 1;
  const ringSize = Math.min(gap + 1, model.rows + 1);
  const boundCells = (ringSize + 2) * width; const traceEntries = model.rows * width;
  let estimatedTransitions = model.rows * width * 2;
  for (const domain of domains) for (const choice of domain) {
    if (choice.edits > 0 && choice.edits < width) estimatedTransitions += (width - choice.edits) * 2;
  }
  const workspaceBytes = boundCells * 4 + traceEntries * 2 + model.cells.length * 4;
  if (boundCells > LIFTPLAN_SEQUENCE_LIMITS.paretoLabels || traceEntries > LIFTPLAN_SEQUENCE_LIMITS.traceEntries
    || workspaceBytes > LIFTPLAN_SEQUENCE_LIMITS.traceEntries * 6
    || estimatedTransitions > LIFTPLAN_SEQUENCE_LIMITS.transitions - work.transitions) return null;
  spend(work, 'reconstructionVisits', model.cells.length * 2, '界限连续段重建');
  const above = new Uint16Array(model.cells.length); const below = new Uint16Array(model.cells.length);
  let originalPenalty = 0;
  for (let column = 0; column < model.columns; column += 1) {
    for (let row = 0; row < model.rows; row += 1) {
      const index = row * model.columns + column;
      above[index] = row && model.cells[index] === model.cells[index - model.columns] ? above[index - model.columns] + 1 : 1;
      if (above[index] > limit) originalPenalty += 1;
    }
    for (let row = model.rows - 1; row >= 0; row -= 1) {
      const index = row * model.columns + column;
      below[index] = row + 1 < model.rows && model.cells[index] === model.cells[index + model.columns]
        ? below[index + model.columns] + 1 : 1;
    }
  }
  let upper = new Int32Array(width); let upperNext = new Int32Array(width);
  const ring = Array.from({length: ringSize}, () => new Int32Array(width)); const trace = [];
  for (let row = 0; row < model.rows; row += 1) {
    const domain = domains[row]; const original = patterns[domain[0].pattern];
    originalPenalty += original.horizontal;
    const lower = ring[(row + 1) % ringSize]; const from = ring[Math.max(0, row + 1 - gap) % ringSize];
    spend(work, 'transitions', width * 2, '状态转移');
    spend(work, 'labelVisits', width * 4, '预算证明标签访问');
    upperNext.set(upper); lower.set(ring[row % ringSize]);
    const actions = new Uint16Array(width); trace.push(actions);
    for (let action = 1; action < domain.length; action += 1) {
      const choice = domain[action];
      if (choice.edits > maxChangedCells) continue;
      const pattern = patterns[choice.pattern];
      let optimisticGain = original.horizontal - pattern.horizontal; let exactGain = optimisticGain;
      spend(work, 'wordVisits', original.words.length * 2, '界限位集访问');
      for (let word = 0; word < original.words.length; word += 1) {
        let delta = (original.words[word] ^ pattern.words[word]) >>> 0;
        while (delta) {
          const bit = 31 - Math.clz32((delta & -delta) >>> 0); const column = word * 32 + bit;
          const index = row * model.columns + column; const value = model.cells[index];
          spend(work, 'reconstructionVisits', 8, '界限交点访问');
          const oldWindows = throughWindows(above[index] - 1, below[index] - 1, limit);
          const left = row && model.cells[index - model.columns] !== value ? above[index - model.columns] : 0;
          const right = row + 1 < model.rows && model.cells[index + model.columns] !== value ? below[index + model.columns] : 0;
          optimisticGain += oldWindows; exactGain += oldWindows - throughWindows(left, right, limit);
          delta = (delta & (delta - 1)) >>> 0;
        }
      }
      const visits = width - choice.edits;
      if (optimisticGain > 0) {
        spend(work, 'transitions', visits, '状态转移');
        spend(work, 'labelVisits', visits * 3, '预算证明标签访问');
        for (let budget = choice.edits; budget < width; budget += 1) {
          const gain = upper[budget - choice.edits] + optimisticGain;
          if (gain > upperNext[budget]) upperNext[budget] = gain;
        }
      }
      if (exactGain > 0) {
        spend(work, 'transitions', visits, '状态转移');
        spend(work, 'labelVisits', visits * 3, '预算证明标签访问');
        for (let budget = choice.edits; budget < width; budget += 1) {
          const gain = from[budget - choice.edits] + exactGain;
          if (gain > lower[budget]) { lower[budget] = gain; actions[budget] = action; }
        }
      }
    }
    const swap = upper; upper = upperNext; upperNext = swap;
  }
  const lower = ring[model.rows % ringSize];
  spend(work, 'labelVisits', width * 2, '预算证明标签核对');
  for (let budget = 0; budget < width; budget += 1) if (upper[budget] !== lower[budget]) return null;
  const tradeoffs = [{changedCells: 0, minimumPenalty: originalPenalty}];
  for (let budget = 1; budget < width; budget += 1) {
    if (upper[budget] > upper[budget - 1]) tradeoffs.push({changedCells: budget, minimumPenalty: originalPenalty - upper[budget]});
  }
  const best = tradeoffs.at(-1); let budget = best.changedCells;
  spend(work, 'reconstructionVisits', model.rows, '回溯重建');
  const path = new Uint16Array(model.rows);
  for (let row = model.rows - 1; row >= 0;) {
    const action = trace[row][budget];
    if (!action) { row -= 1; continue; }
    path[row] = action; budget -= domains[row][action].edits; row -= gap;
  }
  if (budget !== 0) throw new Error('预算证明回溯改格数不一致，保留当前稿。');
  return {path, penalty: best.minimumPenalty, edits: best.changedCells, peak: 0, traceEntries, labels: 0,
    tradeoffs, method: 'separated-window-bound-certificate', boundCertified: true, certifiedBudgets: width, boundCells, separation: gap};
}

function globalTradeoffs(frontier, counts, work) {
  const byEdits = new Map();
  for (const state of frontier) for (const label of state.labels) {
    spend(work, 'labelVisits', 1, 'Pareto 全局标签归并');
    const previous = byEdits.get(label.edits);
    if (previous === undefined && counts.frontier + byEdits.size + 1 > LIFTPLAN_SEQUENCE_LIMITS.paretoLabels) {
      throw new RangeError('整段提综 Pareto 同时存活标签数超限，未截断搜索或改变稿件。');
    }
    if (previous === undefined || label.penalty < previous.minimumPenalty) {
      byEdits.set(label.edits, {changedCells: label.edits, minimumPenalty: label.penalty});
    }
  }
  counts.peak = Math.max(counts.peak, counts.frontier + byEdits.size);
  const ordered = [...byEdits.values()].sort((first, second) => {
    spend(work, 'labelVisits', 1, 'Pareto 全局标签排序');
    return first.changedCells - second.changedCells;
  });
  const tradeoffs = []; let minimum = Infinity;
  for (const entry of ordered) {
    spend(work, 'labelVisits', 1, 'Pareto 全局标签归并');
    if (entry.minimumPenalty < minimum) { tradeoffs.push(entry); minimum = entry.minimumPenalty; }
  }
  return tradeoffs;
}

function minimumBudgetedSequence(model, limit, patterns, domains, maxChangedCells, work) {
  const certificate = certifySeparatedSequence(model, limit, patterns, domains, maxChangedCells, work);
  if (certificate) return certificate;
  const depth = limit < model.rows ? limit : 0; const count = patterns.length;
  const {numeric, tail} = historyEncoding(count, depth);
  const wordCount = Math.ceil(model.columns / 32); const remainder = model.columns % 32;
  const finalMask = remainder ? 2 ** remainder - 1 : 0xffffffff;
  const vertical = new Uint16Array(Math.max(...domains.map(domain => domain.length)));
  const history = new Array(depth); const trace = [];
  let frontier = [{key: numeric ? 0 : '', labels: [{edits: 0, penalty: 0, index: 0}]}];
  const counts = {frontier: 1, next: 0, trace: 0, peak: 1};
  let peak = 1;
  for (let row = 0; row < model.rows; row += 1) {
    const domain = domains[row]; const domainCount = domain.length;
    spend(work, 'wordVisits', wordCount * domainCount * 2, '位集访问');
    const rowWords = new Uint32Array(wordCount * domainCount);
    for (let word = 0; word < wordCount; word += 1) {
      for (let action = 0; action < domainCount; action += 1) rowWords[word * domainCount + action] = patterns[domain[action].pattern].words[word];
    }
    const next = []; const indices = new Map(); counts.next = 0;
    for (const state of frontier) {
      spend(work, 'transitions', state.labels.length * domainCount, '状态转移');
      vertical.fill(0, 0, domainCount);
      if (depth && row >= limit) {
        if (numeric) {
          let value = state.key;
          for (let distance = 0; distance < depth; distance += 1) { history[distance] = value % count; value = Math.floor(value / count); }
        } else {
          const values = state.key.split(',');
          for (let distance = 0; distance < depth; distance += 1) history[distance] = Number(values[distance]);
        }
        spend(work, 'wordVisits', wordCount * (depth + domainCount), '经向位集访问');
        for (let word = 0; word < wordCount; word += 1) {
          let ones = word === wordCount - 1 ? finalMask : 0xffffffff; let zeros = ones;
          for (let distance = 0; distance < depth; distance += 1) {
            const bits = patterns[history[distance]].words[word];
            ones &= bits; zeros &= ~bits;
          }
          for (let action = 0; action < domainCount; action += 1) {
            const bits = rowWords[word * domainCount + action];
            vertical[action] += popcount((ones & bits) | (zeros & ~bits));
          }
        }
      }
      let prefix;
      if (numeric) prefix = depth ? (state.key % tail) * count : 0;
      else { prefix = row < depth ? state.key : state.key.slice(state.key.indexOf(',') + 1); if (prefix) prefix += ','; }
      for (const label of state.labels) {
        for (let action = 0; action < domainCount; action += 1) {
          const choice = domain[action]; const edits = label.edits + choice.edits;
          if (edits > maxChangedCells) continue;
          const key = !depth ? 0 : prefix + choice.pattern;
          let index = indices.get(key);
          if (index === undefined) {
            if (next.length >= LIFTPLAN_SEQUENCE_LIMITS.states) throw new RangeError('整段提综可达状态数超限，未截断搜索或改变稿件。');
            index = next.length; indices.set(key, index); next.push({key, labels: []});
          }
          insertParetoLabel(next[index].labels, {edits, penalty: label.penalty + patterns[choice.pattern].horizontal
            + vertical[action], parent: label.index, action}, counts, work);
        }
      }
    }
    peak = Math.max(peak, next.length);
    const parents = new Int32Array(counts.next); const actions = new Uint16Array(counts.next);
    let index = 0;
    for (const state of next) for (const label of state.labels) {
      parents[index] = label.parent; actions[index] = label.action; label.index = index; index += 1;
    }
    trace.push({parents, actions}); counts.trace += counts.next; counts.frontier = counts.next; frontier = next;
  }
  const tradeoffs = globalTradeoffs(frontier, counts, work);
  let best = null;
  for (const state of frontier) for (const label of state.labels) {
    if (best === null || label.penalty < best.penalty || label.penalty === best.penalty && label.edits < best.edits) best = label;
  }
  if (best === null) throw new Error('整段提综预算内未得到完整有限路径，保留当前稿。');
  let selected = best.index;
  spend(work, 'reconstructionVisits', model.rows, '回溯重建');
  const path = new Uint16Array(model.rows);
  for (let row = model.rows - 1; row >= 0; row -= 1) {
    if (selected < 0 || selected >= trace[row].parents.length) throw new Error('整段提综回溯缺失，保留当前稿。');
    path[row] = trace[row].actions[selected]; selected = trace[row].parents[selected];
  }
  if (selected !== 0) throw new Error('整段提综回溯起点无效，保留当前稿。');
  return {path, penalty: best.penalty, edits: best.edits, peak, traceEntries: counts.trace, labels: counts.peak,
    tradeoffs, method: 'pareto-tail-dp', boundCertified: false};
}

function reconstruct(model, settings, patterns, domains, solution, threadingLinks, work) {
  spend(work, 'reconstructionVisits', model.cells.length, '完整交点分配');
  const cells = new Array(model.cells.length); const liftplan = []; const changes = [];
  for (let row = 0; row < model.rows; row += 1) {
    const choice = domains[row][solution.path[row]]; const original = model.liftplan[row];
    spend(work, 'reconstructionVisits', original.length + model.shafts + threadingLinks + model.columns, '全稿提综重建');
    const toggles = choice.toggles ?? [];
    const action = original.filter(shaft => !toggles.includes(shaft));
    for (const shaft of toggles) if (!original.includes(shaft)) action.push(shaft);
    if (toggles.length) action.sort((first, second) => first - second);
    liftplan.push(action);
    const active = new Uint8Array(model.shafts + 1);
    for (const shaft of action) active[shaft] = 1;
    let changedCells = 0; const words = patterns[choice.pattern].words;
    spend(work, 'wordVisits', words.length, '回溯位集访问');
    for (let word = 0; word < words.length; word += 1) {
      const bits = words[word];
      for (let column = word * 32; column < Math.min(model.columns, word * 32 + 32); column += 1) {
        let affected = false;
        for (const shaft of [].concat(model.threading[column])) if (active[shaft]) affected = true;
        const value = Number(model.risingShed ? affected : !affected); const index = row * model.columns + column;
        if (value !== ((bits >>> (column & 31)) & 1)) throw new Error('提综动作与回溯交点不一致，保留当前稿。');
        cells[index] = value;
        if (value === model.cells[index]) continue;
        if (settings.mask[index] || row < settings.start || row > settings.end || settings.locked.has(row)) throw new Error('整段提综改变了受保护交点，保留当前稿。');
        changedCells += 1;
      }
    }
    if (changedCells !== choice.edits || Boolean(changedCells) !== Boolean(toggles.length)) throw new Error('提综改格与回溯不一致，保留当前稿。');
    if (changedCells) changes.push({row, before: [...original], after: [...action], changedCells});
  }
  return {cells, liftplan, changes};
}

function solve(source, limit, options, strict, profile = null) {
  const model = parseWholeWif(source);
  if (model.mode !== 'liftplan' || model.treadling !== null) throw new RangeError('整段提综精确求解只支持单一 LIFTPLAN，不支持 TIEUP + TREADLING 或双表示。');
  if (!profile) integer(limit, 1, 64, '浮长上限');
  const settings = optionsFor(options, model); const work = {wordVisits: 0, reconstructionVisits: 0, transitions: 0};
  const budgetConstrained = !profile && settings.maxChangedCells !== undefined;
  if (strict && budgetConstrained) throw new RangeError('严格提综快速求解不接受改格上限。');
  const scan = cells => profile ? scanWholeDraftProfile({columns: model.columns, rows: model.rows, cells}, profile)
    : scanWholeDraft({columns: model.columns, rows: model.rows, cells}, limit);
  const readInput = () => scan(model.cells);
  if (strict) spend(work, 'reconstructionVisits', model.cells.length * 3, '原稿重扫');
  const strictInput = strict ? readInput() : null;
  const profileEvidence = after => profile ? {profile: {limits: {...strictInput.limits},
    before: summarizeFloatProfile(strictInput), ...(after ? {after: summarizeFloatProfile(after)} : {}),
    ...(settings.maxChangedCells === undefined ? {} : {maxChangedCells: settings.maxChangedCells})}} : {};
  const maxTogglesPerPick = settings.actionDomain === 'per-pick-single-shaft-toggle' ? 1 : model.shafts;
  if (strictInput?.violationCount === 0) return {status: 'sequence-unchanged', cells: model.cells, liftplan: model.liftplan,
    changes: [], beforePenalty: 0, afterPenalty: 0, sequence: {complete: true, mode: 'liftplan',
      method: 'zero-window-pruned-dp', domain: settings.actionDomain, maxTogglesPerPick,
      patternCount: 0, states: 0, traceEntries: 0, evaluated: 0, wordVisits: 0,
      startPick: settings.start, endPick: settings.end, minimumPenalty: 0, minimumChangedCells: 0,
      rowDomainCounts: [], ...profileEvidence(strictInput)}};
  const {patterns, domains, threadingLinks} = makeDomains(model, settings, limit, work, profile);
  if (budgetConstrained) work.labelVisits = 0;
  const searchDomains = strict ? domains.map(domain => domain.filter(choice => patterns[choice.pattern].horizontal === 0)) : domains;
  const solution = budgetConstrained
    ? minimumBudgetedSequence(model, limit, patterns, domains, settings.maxChangedCells, work)
    : strict && searchDomains.some(domain => !domain.length) ? null
      : minimumSequence(model, limit, patterns, searchDomains, work, strict, profile);
  if (solution === null) return {status: 'sequence-infeasible', sequence: {complete: true, mode: 'liftplan',
    method: 'zero-window-pruned-dp', domain: settings.actionDomain,
    evaluated: work.transitions, minimumPenalty: null,
    startPick: settings.start, endPick: settings.end, ...profileEvidence(null)}};
  if (profile && settings.maxChangedCells !== undefined && solution.cost > settings.maxChangedCells) {
    return {status: 'sequence-over-budget', sequence: {complete: true, mode: 'liftplan',
      method: 'zero-window-pruned-dp', domain: settings.actionDomain,
      evaluated: work.transitions, minimumPenalty: 0, minimumChangedCells: solution.cost,
      startPick: settings.start, endPick: settings.end, ...profileEvidence(null)}};
  }
  const {cells, liftplan, changes} = reconstruct(model, settings, patterns, searchDomains, solution, threadingLinks, work);
  spend(work, 'reconstructionVisits', model.cells.length * (strict ? 3 : 6), '全稿重扫');
  const before = strictInput ?? readInput();
  const after = scan(cells);
  const penaltyOf = scan => scan.violations.reduce((sum, span) => sum + span.length - (profile ? span.limit : limit), 0);
  const afterPenalty = penaltyOf(after); const changedCells = changes.reduce((sum, change) => sum + change.changedCells, 0);
  const expectedPenalty = budgetConstrained ? solution.penalty : Math.floor(solution.cost / solution.factor);
  const expectedEdits = budgetConstrained ? solution.edits : solution.cost % solution.factor;
  if (afterPenalty !== expectedPenalty || strict && afterPenalty !== 0 || changedCells !== expectedEdits
    || budgetConstrained && changedCells > settings.maxChangedCells) throw new Error('整段提综得分与全稿重扫不一致，保留当前稿。');
  if (budgetConstrained && (solution.tradeoffs[0]?.changedCells !== 0
    || solution.tradeoffs[0].minimumPenalty !== penaltyOf(before)
    || solution.tradeoffs.at(-1).changedCells !== changedCells
    || solution.tradeoffs.at(-1).minimumPenalty !== afterPenalty)) throw new Error('预算前沿与完整稿重扫不一致，保留当前稿。');
  return {status: changes.length ? 'sequence-improved' : 'sequence-unchanged', cells, liftplan, changes,
    beforePenalty: penaltyOf(before), afterPenalty, sequence: {complete: true, mode: 'liftplan',
      domain: settings.actionDomain, maxTogglesPerPick,
      patternCount: patterns.length,
      states: solution.peak, traceEntries: solution.traceEntries, evaluated: work.transitions, wordVisits: work.wordVisits,
      startPick: settings.start, endPick: settings.end, minimumPenalty: afterPenalty, minimumChangedCells: changedCells,
      rowDomainCounts: domains.map(domain => domain.length),
      ...(strict ? {method: 'zero-window-pruned-dp'} : {}),
      ...profileEvidence(after),
      ...(budgetConstrained ? {maxChangedCells: settings.maxChangedCells, budgetConstrained: true,
        labels: solution.labels, labelVisits: work.labelVisits, reconstructionVisits: work.reconstructionVisits,
        tradeoffs: solution.tradeoffs, method: solution.method, boundCertified: solution.boundCertified,
        ...(solution.boundCertified ? {certifiedBudgets: solution.certifiedBudgets, boundCells: solution.boundCells,
          separation: solution.separation} : {})} : {})}};
}

export function solveLiftplanSequence(source, limit, options = {}) {
  return solve(source, limit, options, false);
}

export function solveStrictLiftplanSequence(source, limit, options = {}) {
  return solve(source, limit, options, true);
}

export function solveStrictLiftplanSequenceProfile(source, profile, options = {}) {
  if (!profile) throw new TypeError('四类浮长上限不可为空。');
  return solve(source, null, options, true, profile);
}
