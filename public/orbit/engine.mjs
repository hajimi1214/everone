export const MAX_NODES = 8;
export const MAX_EDITS = 2;

function exactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(label + '字段不符合定义。');
  }
}

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError(label + '必须是范围内的整数。');
  return value;
}

export function validateModel(source) {
  exactKeys(source, ['nodeCount', 'target', 'edges'], '图');
  const nodeCount = integer(source.nodeCount, 2, MAX_NODES, '点数');
  const target = integer(source.target, 0, nodeCount - 1, '目标点');
  if (!Array.isArray(source.edges) || source.edges.length > nodeCount * (nodeCount - 1) / 2) throw new RangeError('边数无效。');
  const rawEdges = Array.from({ length: source.edges.length }, (_, index) => source.edges[index]);
  if (rawEdges.some(edge => !Array.isArray(edge))) throw new RangeError('边数无效。');
  const seen = new Set();
  const edges = rawEdges.map(edge => {
    if (!Array.isArray(edge) || edge.length !== 2) throw new TypeError('每条边恰有两个端点。');
    const first = integer(edge[0], 0, nodeCount - 1, '边端点');
    const second = integer(edge[1], 0, nodeCount - 1, '边端点');
    if (first === second) throw new TypeError('不接受自环。');
    const pair = first < second ? [first, second] : [second, first];
    const key = pair.join(':');
    if (seen.has(key)) throw new TypeError('不接受重复边，包括反向重复。');
    seen.add(key);
    return pair;
  }).sort((first, second) => first[0] - second[0] || first[1] - second[1]);
  return { nodeCount, target, edges };
}

function symmetryFor(model, includeWitnesses) {
  const { nodeCount, target, edges } = model;
  const adjacency = Array.from({ length: nodeCount }, () => Array(nodeCount).fill(false));
  const degrees = Array(nodeCount).fill(0);
  edges.forEach(([first, second]) => {
    adjacency[first][second] = true;
    adjacency[second][first] = true;
    degrees[first] += 1;
    degrees[second] += 1;
  });
  const order = Array.from({ length: nodeCount }, (_, index) => index).sort((first, second) => degrees[second] - degrees[first] || first - second);
  const candidates = degrees.map(degree => degrees.flatMap((other, index) => other === degree ? [index] : []));
  const permutation = Array(nodeCount).fill(-1);
  const images = Array(nodeCount).fill(0);
  const witnessByTarget = new Map();
  if (includeWitnesses) witnessByTarget.set(target, Array.from({ length: nodeCount }, (_, index) => index));
  let automorphismCount = 0;

  function visit(depth, used) {
    if (depth === nodeCount) {
      automorphismCount += 1;
      permutation.forEach((image, index) => { images[index] |= 1 << image; });
      if (includeWitnesses && !witnessByTarget.has(permutation[target])) witnessByTarget.set(permutation[target], [...permutation]);
      return;
    }
    const source = order[depth];
    for (const destination of candidates[source]) {
      if (used & (1 << destination)) continue;
      let compatible = true;
      for (let previous = 0; previous < depth; previous += 1) {
        const assigned = order[previous];
        if (adjacency[source][assigned] !== adjacency[destination][permutation[assigned]]) { compatible = false; break; }
      }
      if (!compatible) continue;
      permutation[source] = destination;
      visit(depth + 1, used | (1 << destination));
    }
    permutation[source] = -1;
  }

  visit(0, 0);
  const members = mask => Array.from({ length: nodeCount }, (_, index) => index).filter(index => mask & (1 << index));
  const orbitMasks = [...new Set(images)];
  const orbits = orbitMasks.map(members).sort((first, second) => first[0] - second[0]);
  return {
    automorphismCount, orbits, targetOrbit: members(images[target]),
    witnesses: includeWitnesses ? [...witnessByTarget].sort((first, second) => first[0] - second[0]).map(([to, image]) => ({ to, permutation: image })) : []
  };
}

export function analyzeSymmetry(source) { return symmetryFor(validateModel(source), true); }

export function toggleEdges(source, toggles) {
  const model = validateModel(source);
  const changes = validateModel({ ...model, edges: toggles }).edges;
  const edges = new Map(model.edges.map(edge => [edge.join(':'), edge]));
  changes.forEach(edge => {
    const key = edge.join(':');
    if (edges.has(key)) edges.delete(key);
    else edges.set(key, edge);
  });
  return validateModel({ ...model, edges: [...edges.values()] });
}

export function solveOrbit(source) {
  const model = validateModel(source);
  const symmetry = symmetryFor(model, true);
  const currentSize = symmetry.targetOrbit.length;
  const levels = [{ edits: 0, candidates: 1, bestOrbitSize: currentSize, singletonCount: currentSize === 1 ? 1 : 0 }];
  const breaking = { status: 'not-found-within-bound', maxEdits: MAX_EDITS, minimumEdits: null, count: 0, witnesses: [], levels, searchedCandidates: 1 };
  if (currentSize === 1) {
    Object.assign(breaking, { status: 'already-unique', minimumEdits: 0, count: 1, witnesses: [{ toggles: [], targetOrbit: [model.target] }] });
    return { model, symmetry, breaking };
  }
  const pairs = [];
  for (let first = 0; first < model.nodeCount; first += 1) {
    for (let second = first + 1; second < model.nodeCount; second += 1) pairs.push([first, second]);
  }
  const original = new Map(model.edges.map(edge => [edge.join(':'), edge]));
  for (let edits = 1; edits <= MAX_EDITS; edits += 1) {
    const level = { edits, candidates: 0, bestOrbitSize: model.nodeCount, singletonCount: 0 };
    const witnesses = [];
    function evaluate(indices) {
      const changed = new Map(original);
      const toggles = indices.map(index => [...pairs[index]]);
      toggles.forEach(edge => {
        const key = edge.join(':');
        if (changed.has(key)) changed.delete(key);
        else changed.set(key, edge);
      });
      const candidate = { ...model, edges: [...changed.values()] };
      const targetOrbit = symmetryFor(candidate, false).targetOrbit;
      level.candidates += 1;
      level.bestOrbitSize = Math.min(level.bestOrbitSize, targetOrbit.length);
      if (targetOrbit.length === 1) { level.singletonCount += 1; witnesses.push({ toggles, targetOrbit }); }
    }
    for (let first = 0; first < pairs.length; first += 1) {
      if (edits === 1) evaluate([first]);
      else for (let second = first + 1; second < pairs.length; second += 1) evaluate([first, second]);
    }
    if (level.candidates === 0) level.bestOrbitSize = null;
    levels.push(level);
    breaking.searchedCandidates += level.candidates;
    if (witnesses.length) {
      Object.assign(breaking, { status: 'found', minimumEdits: edits, count: witnesses.length, witnesses });
      break;
    }
  }
  return { model, symmetry, breaking };
}
