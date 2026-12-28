const MAX_INTERSECTION_PATTERNS = 1024;
const MAX_PATTERN_ENUMERATIONS = 600000;
const MAX_PAIR_COMBINATIONS = 100000;
const MAX_SEARCH_STATES = 50000;
const MAX_SEARCH_OPERATIONS = 5000000;

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError(label + ' 必须在 ' + minimum + '–' + maximum + ' 之间。');
  return value;
}

function compareMasks(left, right) { return left < right ? -1 : left > right ? 1 : 0; }

function readPatterns(model) {
  if (!model || typeof model !== 'object' || !Number.isSafeInteger(model.shafts) || model.shafts < 1 || model.shafts > 256
    || !Number.isSafeInteger(model.rows) || model.rows < 1 || model.rows > 512
    || !Array.isArray(model.effectiveLiftplan) || model.effectiveLiftplan.length !== model.rows) {
    throw new TypeError('完整 WIF 模型无效，不能重组成踏板。');
  }
  return model.effectiveLiftplan.map((pick, row) => {
    if (!Array.isArray(pick) || new Set(pick).size !== pick.length
      || pick.some(shaft => !Number.isSafeInteger(shaft) || shaft < 1 || shaft > model.shafts)) {
      throw new TypeError('第 ' + (row + 1) + ' 梭的受动综片无效，不能压缩踏板。');
    }
    return pick.reduce((mask, shaft) => mask | (1n << BigInt(shaft - 1)), 0n);
  });
}

function treadlePatternClosure(targets) {
  const known = new Set();
  let operations = 0;
  for (const target of targets) {
    let pattern = target;
    while (pattern !== 0n) {
      operations += 1;
      if (operations > MAX_PATTERN_ENUMERATIONS) return {status: 'unknown', reason: 'subset-enumeration-budget', patterns: known.size};
      if (!known.has(pattern) && known.size >= MAX_INTERSECTION_PATTERNS) {
        return {status: 'unknown', reason: 'treadle-pattern-limit', patterns: known.size};
      }
      known.add(pattern);
      pattern = (pattern - 1n) & target;
    }
  }
  return {status: 'complete', masks: [...known].sort(compareMasks), operations};
}

function createOptions(targets, candidates) {
  const candidateIndex = new Map(candidates.map((mask, index) => [mask, index]));
  const options = new Map(targets.map(target => [target, [{ids: [candidateIndex.get(target)], score: 0}]]));
  const support = Array(candidates.length).fill(0);
  const possible = new Map(targets.map(target => [target, new Set()]));
  for (let left = 0; left < candidates.length; left += 1) {
    for (let right = left + 1; right < candidates.length; right += 1) {
      const target = candidates[left] | candidates[right];
      if (!options.has(target)) continue;
      options.get(target).push({ids: [left, right], score: 0});
      possible.get(target).add(left);
      possible.get(target).add(right);
    }
  }
  for (const ids of possible.values()) for (const id of ids) support[id] += 1;
  for (const values of options.values()) {
    for (const option of values) option.score = option.ids.reduce((sum, id) => sum + support[id], 0);
    values.sort((left, right) => right.score - left.score || left.ids.length - right.ids.length
      || left.ids[0] - right.ids[0] || (left.ids[1] ?? -1) - (right.ids[1] ?? -1));
  }
  return options;
}

function covers(target, selected, candidates, work) {
  const ids = [...selected];
  for (let left = 0; left < ids.length; left += 1) {
    const first = candidates[ids[left]];
    if (first === target) return true;
    for (let right = left + 1; right < ids.length; right += 1) {
      work.operations += 1;
      if (work.operations > MAX_SEARCH_OPERATIONS) { work.exhausted = true; return false; }
      if ((first | candidates[ids[right]]) === target) return true;
    }
  }
  return false;
}

function minimumAdditional(uncovered, selectedCount) {
  for (let added = 0; added <= MAX_INTERSECTION_PATTERNS; added += 1) {
    if (added * selectedCount + added * (added + 1) / 2 >= uncovered) return added;
  }
  return Infinity;
}

function searchBasis(targets, options, candidates, maximum, maxStates) {
  const order = [...targets].sort((left, right) => options.get(left).length - options.get(right).length || compareMasks(left, right));
  const selected = new Set();
  const visited = new Set();
  let states = 0;
  let exhausted = false;
  let exhaustionReason = null;
  const work = {operations: 0, exhausted: false};
  function search() {
    states += 1;
    if (states > maxStates) { exhausted = true; exhaustionReason = 'search-state-limit'; return false; }
    const key = [...selected].sort((left, right) => left - right).join(',');
    if (visited.has(key)) return false;
    visited.add(key);
    let next = null;
    let uncovered = 0;
    for (const target of order) {
      if (covers(target, selected, candidates, work)) continue;
      if (work.exhausted) { exhausted = true; exhaustionReason = 'search-operation-limit'; return false; }
      uncovered += 1;
      if (next === null) next = target;
    }
    if (next === null) return true;
    if (selected.size + minimumAdditional(uncovered, selected.size) > maximum) return false;
    for (const option of options.get(next)) {
      const added = option.ids.filter(id => !selected.has(id));
      if (!added.length || selected.size + added.length > maximum) continue;
      for (const id of added) selected.add(id);
      if (search()) return true;
      for (const id of added) selected.delete(id);
      if (exhausted) return false;
    }
    return false;
  }
  const found = search();
  return {found, exhausted, exhaustionReason, states, operations: work.operations, selected: found ? [...selected] : []};
}

function buildPlan(rowMasks, selected, candidates, maxPressed) {
  const basis = selected.map(id => candidates[id]).sort(compareMasks);
  const tieup = basis.map(mask => {
    const shafts = [];
    for (let shaft = 1; shaft <= 256; shaft += 1) if (mask & (1n << BigInt(shaft - 1))) shafts.push(shaft);
    return shafts;
  });
  const treadling = rowMasks.map(target => {
    if (target === 0n) return [];
    const single = basis.findIndex(mask => mask === target);
    if (single >= 0) return [single + 1];
    for (let left = 0; left < basis.length; left += 1) {
      for (let right = left + 1; right < basis.length; right += 1) {
        if ((basis[left] | basis[right]) === target) return [left + 1, right + 1];
      }
    }
    throw new Error('选出的踏板基底不能重建一梭原受动综片。');
  });
  if (treadling.some(pick => pick.length > maxPressed)) throw new Error('生成踏序超过用户声明的同时踩踏上限。');
  return {tieup, treadling};
}

export function solveTreadleReduction(model, {maxTreadles, maxPressed, maxStates = MAX_SEARCH_STATES} = {}) {
  integer(maxTreadles, 1, 64, '可用踏板上限');
  integer(maxPressed, 1, 2, '每梭同时踩踏上限');
  integer(maxStates, 1, MAX_SEARCH_STATES, '搜索状态上限');
  const rowMasks = readPatterns(model);
  const targets = [...new Set(rowMasks.filter(mask => mask !== 0n))].sort(compareMasks);
  if (maxPressed === 1) {
    if (targets.length > maxTreadles) return {status: 'infeasible', maxTreadles, maxPressed, distinctPatterns: targets.length, proof: 'one-treadle-per-distinct-lift-set'};
    const candidates = targets.length ? targets : [0n];
    const plan = buildPlan(rowMasks, candidates.map((_mask, index) => index), candidates, maxPressed);
    return {status: 'feasible', ...plan, maxTreadles, maxPressed, distinctPatterns: targets.length,
      minimumProven: targets.length > 0, states: 0};
  }
  const capacity = maxTreadles * (maxTreadles + 1) / 2;
  if (targets.length > capacity) return {status: 'infeasible', maxTreadles, maxPressed, distinctPatterns: targets.length,
    maximumEncodablePatterns: capacity, proof: 'one-and-two-treadle-union-capacity'};
  if (targets.length <= maxTreadles) {
    const candidates = targets.length ? targets : [0n];
    const plan = buildPlan(rowMasks, candidates.map((_mask, index) => index), candidates, maxPressed);
    return {status: 'feasible', ...plan, maxTreadles, maxPressed, distinctPatterns: targets.length, minimumProven: false, states: 0};
  }
  const closure = treadlePatternClosure(targets);
  if (closure.status !== 'complete') return {status: 'unknown', maxTreadles, maxPressed, distinctPatterns: targets.length, ...closure};
  if (closure.masks.length * (closure.masks.length - 1) / 2 > MAX_PAIR_COMBINATIONS) {
    return {status: 'unknown', maxTreadles, maxPressed, distinctPatterns: targets.length,
      reason: 'pair-combination-limit', patterns: closure.masks.length};
  }
  const options = createOptions(targets, closure.masks);
  const search = searchBasis(targets, options, closure.masks, maxTreadles, maxStates);
  if (!search.found) return {status: search.exhausted ? 'unknown' : 'infeasible', maxTreadles, maxPressed,
    distinctPatterns: targets.length, states: search.states, operations: search.operations,
    proof: search.exhausted ? search.exhaustionReason : 'finite-treadle-pattern-pair-search-complete'};
  const plan = buildPlan(rowMasks, search.selected, closure.masks, maxPressed);
  return {status: 'feasible', ...plan, maxTreadles, maxPressed, distinctPatterns: targets.length, minimumProven: false, states: search.states};
}
