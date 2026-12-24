const MIN_STATES = 2;
const MAX_STATES = 8;
const MIN_SYMBOLS = 1;
const MAX_SYMBOLS = 3;
const MAX_ID_LENGTH = 64;
const MAX_LABEL_LENGTH = 80;

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label}必须是对象。`);
  }
}

function exactKeys(value, keys, label) {
  requireRecord(value, label);
  if (Object.keys(value).length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) {
    throw new TypeError(`${label}的字段必须恰好是 ${keys.join('、')}。`);
  }
}

function validateText(value, maximum, label) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maximum) {
    throw new TypeError(`${label}必须是 1 到 ${maximum} 字符的非空字符串。`);
  }
}

function validateUniqueText(value, maximum, label, seen) {
  validateText(value, maximum, label);
  if (seen.has(value)) throw new TypeError(`${label}不能重复。`);
  seen.add(value);
}

function validateModel(source) {
  exactKeys(source, ['states', 'alphabet', 'transitions'], '自动机');
  if (!Array.isArray(source.states) || source.states.length < MIN_STATES || source.states.length > MAX_STATES) {
    throw new RangeError(`状态数必须是 ${MIN_STATES} 到 ${MAX_STATES}。`);
  }
  if (!Array.isArray(source.alphabet) || source.alphabet.length < MIN_SYMBOLS || source.alphabet.length > MAX_SYMBOLS) {
    throw new RangeError(`字母表大小必须是 ${MIN_SYMBOLS} 到 ${MAX_SYMBOLS}。`);
  }

  const stateIds = new Set();
  const stateLabels = new Set();
  const states = source.states.map((state) => {
    exactKeys(state, ['id', 'label'], '状态');
    validateUniqueText(state.id, MAX_ID_LENGTH, '状态 ID', stateIds);
    validateUniqueText(state.label, MAX_LABEL_LENGTH, '状态名称', stateLabels);
    return { id: state.id, label: state.label };
  });
  const symbolIds = new Set();
  const symbolLabels = new Set();
  const alphabet = source.alphabet.map((symbol) => {
    exactKeys(symbol, ['id', 'label'], '符号');
    validateUniqueText(symbol.id, MAX_ID_LENGTH, '符号 ID', symbolIds);
    validateUniqueText(symbol.label, MAX_LABEL_LENGTH, '符号名称', symbolLabels);
    return { id: symbol.id, label: symbol.label };
  });

  const expectedTransitionCount = states.length * alphabet.length;
  if (!Array.isArray(source.transitions) || source.transitions.length !== expectedTransitionCount) {
    throw new RangeError(`转移表必须恰好有 ${expectedTransitionCount} 条记录。`);
  }
  const transitionKeys = new Set();
  const transitions = source.transitions.map((transition) => {
    exactKeys(transition, ['stateId', 'symbolId', 'nextStateId'], '转移');
    if (!stateIds.has(transition.stateId) || !symbolIds.has(transition.symbolId) || !stateIds.has(transition.nextStateId)) {
      throw new RangeError('转移必须引用已声明的状态和符号。');
    }
    const key = JSON.stringify([transition.stateId, transition.symbolId]);
    if (transitionKeys.has(key)) throw new TypeError('同一状态和符号的转移不能重复。');
    transitionKeys.add(key);
    return { stateId: transition.stateId, symbolId: transition.symbolId, nextStateId: transition.nextStateId };
  });
  if (transitionKeys.size !== expectedTransitionCount) throw new RangeError('转移表必须覆盖每个状态和符号组合。');
  return { states, alphabet, transitions };
}

function pairKey(first, second) {
  return `${first},${second}`;
}

function nextSubset(subset, symbolIndex, transitionTable) {
  const next = new Set();
  for (const stateIndex of subset) next.add(transitionTable[stateIndex][symbolIndex]);
  return [...next].sort((first, second) => first - second);
}

function nextPair(pair, symbolIndex, transitionTable) {
  const first = transitionTable[pair[0]][symbolIndex];
  const second = transitionTable[pair[1]][symbolIndex];
  if (first === second) return null;
  return first < second ? [first, second] : [second, first];
}

function canReachDiagonal(start, symbolCount, transitionTable, pairCount) {
  const queue = [start];
  const visited = new Set([pairKey(start[0], start[1])]);
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    for (let symbolIndex = 0; symbolIndex < symbolCount; symbolIndex += 1) {
      const next = nextPair(current, symbolIndex, transitionTable);
      if (next === null) return true;
      const key = pairKey(next[0], next[1]);
      if (visited.has(key)) continue;
      visited.add(key);
      if (visited.size > pairCount) throw new Error('状态对搜索超出有限上界。');
      queue.push(next);
    }
  }
  return false;
}

function reachablePairs(start, symbolCount, transitionTable, stateIds, symbolIds, pairCount) {
  const queue = [{ pair: start, word: [] }];
  const visited = new Set([pairKey(start[0], start[1])]);
  const result = [];
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    result.push({
      pair: current.pair.map((stateIndex) => stateIds[stateIndex]),
      reachedBy: [...current.word]
    });
    for (let symbolIndex = 0; symbolIndex < symbolCount; symbolIndex += 1) {
      const next = nextPair(current.pair, symbolIndex, transitionTable);
      if (next === null) throw new Error('不可合并状态对意外到达对角线。');
      const key = pairKey(next[0], next[1]);
      if (visited.has(key)) continue;
      visited.add(key);
      if (visited.size > pairCount) throw new Error('状态对搜索超出有限上界。');
      queue.push({ pair: next, word: [...current.word, symbolIds[symbolIndex]] });
    }
  }
  return result;
}

export function analyzeAutomaton(source) {
  const model = validateModel(source);
  const stateIds = model.states.map(({ id }) => id);
  const symbolIds = model.alphabet.map(({ id }) => id);
  const stateIndex = new Map(stateIds.map((id, index) => [id, index]));
  const symbolIndex = new Map(symbolIds.map((id, index) => [id, index]));
  const transitionTable = Array.from({ length: stateIds.length }, () => Array(symbolIds.length));
  for (const transition of model.transitions) {
    transitionTable[stateIndex.get(transition.stateId)][symbolIndex.get(transition.symbolId)] = stateIndex.get(transition.nextStateId);
  }

  const initialSubset = Array.from({ length: stateIds.length }, (_unused, index) => index);
  const subsetQueue = [{ subset: initialSubset, word: [], sets: [stateIds.slice()] }];
  const subsetVisited = new Set([initialSubset.join(',')]);
  let shortest = null;
  for (let head = 0; head < subsetQueue.length; head += 1) {
    const current = subsetQueue[head];
    for (let symbolIndexValue = 0; symbolIndexValue < symbolIds.length; symbolIndexValue += 1) {
      const next = nextSubset(current.subset, symbolIndexValue, transitionTable);
      const key = next.join(',');
      if (!subsetVisited.has(key)) {
        const word = [...current.word, symbolIds[symbolIndexValue]];
        const sets = [...current.sets, next.map((stateIndexValue) => stateIds[stateIndexValue])];
        subsetVisited.add(key);
        subsetQueue.push({ subset: next, word, sets });
        if (next.length === 1 && shortest === null) shortest = { found: true, word, steps: word.length, sets };
      }
    }
  }

  const pairs = [];
  for (let first = 0; first < stateIds.length; first += 1) {
    for (let second = first + 1; second < stateIds.length; second += 1) pairs.push([first, second]);
  }
  const obstruction = pairs.find((pair) => !canReachDiagonal(pair, symbolIds.length, transitionTable, pairs.length));
  const pairWitness = obstruction === undefined
    ? { found: false, states: [], reachablePairs: [] }
    : {
      found: true,
      states: obstruction.map((stateIndexValue) => stateIds[stateIndexValue]),
      reachablePairs: reachablePairs(obstruction, symbolIds.length, transitionTable, stateIds, symbolIds, pairs.length)
    };

  return {
    model,
    initialSet: stateIds.slice(),
    reachableSubsetCount: subsetVisited.size,
    shortest: shortest ?? { found: false, word: [], steps: -1, sets: [] },
    pairWitness
  };
}
