import {WHOLE_WIF_LIMITS} from './whole-wif.mjs';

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
    || !Number.isSafeInteger(model.rows) || model.rows < 1 || model.rows > WHOLE_WIF_LIMITS.dimension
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
  const known = new Set(targets);
  const masks = [...targets];
  let operations = 0;
  for (let cursor = 0; cursor < masks.length; cursor += 1) {
    for (const target of targets) {
      operations += 1;
      if (operations > MAX_PATTERN_ENUMERATIONS) return {status: 'unknown', reason: 'intersection-enumeration-budget', patterns: known.size};
      const pattern = masks[cursor] & target;
      if (pattern === 0n || known.has(pattern)) continue;
      if (known.size >= MAX_INTERSECTION_PATTERNS) {
        return {status: 'unknown', reason: 'treadle-pattern-limit', patterns: known.size};
      }
      known.add(pattern);
      masks.push(pattern);
    }
  }
  return {status: 'complete', masks: masks.sort(compareMasks), operations};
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
      if (work.operations > work.maxOperations) { work.exhausted = true; return false; }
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

function searchBasis(targets, options, candidates, maximum, maxStates, maxOperations = MAX_SEARCH_OPERATIONS) {
  const order = [...targets].sort((left, right) => options.get(left).length - options.get(right).length || compareMasks(left, right));
  const selected = new Set();
  const visited = new Set();
  let states = 0;
  let exhausted = false;
  let exhaustionReason = null;
  const work = {operations: 0, maxOperations, exhausted: false};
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

function minimumCapacityBound(patternCount) {
  let treadles = 1;
  while (treadles * (treadles + 1) / 2 < patternCount) treadles += 1;
  return treadles;
}

function feasibleResult(rowMasks, candidates, selected, maxTreadles, maxPressed, distinctPatterns,
  minimumProven, states, operations, minimumSearchReason) {
  return {status: 'feasible', ...buildPlan(rowMasks, selected, candidates, maxPressed), maxTreadles, maxPressed,
    distinctPatterns, minimumProven, minimumTreadles: selected.length, states, operations,
    ...(minimumSearchReason ? {minimumSearchReason} : {})};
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
    return feasibleResult(rowMasks, candidates, candidates.map((_mask, index) => index), maxTreadles, maxPressed,
      targets.length, targets.length > 0, 0, 0, targets.length ? null : 'WIF-no-op-treadle-required');
  }
  const capacity = maxTreadles * (maxTreadles + 1) / 2;
  if (targets.length > capacity) return {status: 'infeasible', maxTreadles, maxPressed, distinctPatterns: targets.length,
    maximumEncodablePatterns: capacity, proof: 'one-and-two-treadle-union-capacity'};
  if (targets.length === 0) {
    const plan = buildPlan(rowMasks, [0], [0n], maxPressed);
    return {status: 'feasible', ...plan, maxTreadles, maxPressed, distinctPatterns: 0, minimumProven: false,
      minimumTreadles: 1, states: 0, operations: 0, minimumSearchReason: 'WIF-no-op-treadle-required'};
  }
  const lowerBound = minimumCapacityBound(targets.length);
  const usePatternWitness = targets.length <= maxTreadles;
  const initialCandidates = usePatternWitness ? targets : null;
  const initialSelected = usePatternWitness ? targets.map((_target, index) => index) : null;
  let upperCandidates = initialCandidates;
  let upperSelected = initialSelected;
  let statesUsed = 0;
  let operationsUsed = 0;
  const needPairSearch = !usePatternWitness || lowerBound < targets.length;
  if (!needPairSearch) return feasibleResult(rowMasks, upperCandidates, upperSelected, maxTreadles, maxPressed,
    targets.length, true, 0, 0, null);
  const closure = treadlePatternClosure(targets);
  if (closure.status !== 'complete') {
    if (!usePatternWitness) return {status: 'unknown', maxTreadles, maxPressed, distinctPatterns: targets.length, ...closure};
    return feasibleResult(rowMasks, upperCandidates, upperSelected, maxTreadles, maxPressed, targets.length,
      false, 0, 0, closure.reason);
  }
  if (closure.masks.length * (closure.masks.length - 1) / 2 > MAX_PAIR_COMBINATIONS) {
    if (!usePatternWitness) return {status: 'unknown', maxTreadles, maxPressed, distinctPatterns: targets.length,
      reason: 'pair-combination-limit', patterns: closure.masks.length};
    return feasibleResult(rowMasks, upperCandidates, upperSelected, maxTreadles, maxPressed, targets.length,
      false, 0, 0, 'pair-combination-limit');
  }
  const options = createOptions(targets, closure.masks);
  const candidateIndex = new Map(closure.masks.map((mask, index) => [mask, index]));
  if (usePatternWitness) {
    upperCandidates = closure.masks;
    upperSelected = targets.map(target => candidateIndex.get(target));
  }
  else {
    const witness = searchBasis(targets, options, closure.masks, maxTreadles, maxStates);
    statesUsed = witness.states; operationsUsed = witness.operations;
    if (!witness.found) return {status: witness.exhausted ? 'unknown' : 'infeasible', maxTreadles, maxPressed,
      distinctPatterns: targets.length, states: statesUsed, operations: operationsUsed,
      proof: witness.exhausted ? witness.exhaustionReason : 'finite-treadle-pattern-pair-search-complete'};
    upperCandidates = closure.masks; upperSelected = witness.selected;
  }
  const upperCount = upperSelected.length;
  if (lowerBound >= upperCount) return feasibleResult(rowMasks, upperCandidates, upperSelected, maxTreadles,
    maxPressed, targets.length, true, statesUsed, operationsUsed, null);
  for (let treadleCount = lowerBound; treadleCount < upperCount; treadleCount += 1) {
    const remainingStates = maxStates - statesUsed;
    const remainingOperations = MAX_SEARCH_OPERATIONS - operationsUsed;
    if (remainingStates < 1 || remainingOperations < 1) {
      return feasibleResult(rowMasks, upperCandidates, upperSelected, maxTreadles, maxPressed, targets.length,
        false, statesUsed, operationsUsed, remainingStates < 1 ? 'search-state-limit' : 'search-operation-limit');
    }
    const search = searchBasis(targets, options, closure.masks, treadleCount, remainingStates, remainingOperations);
    statesUsed += search.states; operationsUsed += search.operations;
    if (search.found) return feasibleResult(rowMasks, closure.masks, search.selected, maxTreadles, maxPressed,
      targets.length, true, statesUsed, operationsUsed, null);
    if (search.exhausted) return feasibleResult(rowMasks, upperCandidates, upperSelected, maxTreadles, maxPressed,
      targets.length, false, statesUsed, operationsUsed, search.exhaustionReason);
  }
  return feasibleResult(rowMasks, upperCandidates, upperSelected, maxTreadles, maxPressed, targets.length,
    true, statesUsed, operationsUsed, null);
}
