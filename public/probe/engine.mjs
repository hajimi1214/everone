export const MIN_NODES = 3;
export const MAX_NODES = 7;
export const MAX_EDGES = 12;
export const MAX_PATHS = 64;
export const MAX_TESTS = 5;
export const MAX_SEARCH_CANDIDATES = 250000;
export const MAX_RETURNED_WITNESSES = 100;

function exactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) throw new TypeError(label + '字段不符合定义。');
}
function integer(value, minimum, maximum, label) { if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError(label + '必须是范围内的整数。'); return value; }
function edgeKey(edge) { return edge[0] < edge[1] ? edge.join(':') : [edge[1], edge[0]].join(':'); }
function combinations(size, choose, visit, start = 0, picked = []) { if (picked.length === choose) { visit([...picked]); return; } for (let index = start; index <= size - (choose - picked.length); index += 1) combinations(size, choose, visit, index + 1, [...picked, index]); }

export function validateModel(source) {
  exactKeys(source, ['nodeCount', 'edges', 'source', 'sink', 'maxFaults'], '模型');
  const nodeCount = integer(source.nodeCount, MIN_NODES, MAX_NODES, '点数');
  const sourceNode = integer(source.source, 0, nodeCount - 1, '入口');
  const sink = integer(source.sink, 0, nodeCount - 1, '出口');
  if (sourceNode === sink) throw new TypeError('入口与出口不能相同。');
  const maxFaults = integer(source.maxFaults, 1, 2, '故障数量');
  if (!Array.isArray(source.edges) || source.edges.length < 1 || source.edges.length > MAX_EDGES) throw new RangeError('边数超出有限模型范围。');
  const rawEdges = Array.from({ length: source.edges.length }, (_, index) => source.edges[index]);
  if (rawEdges.some(edge => !Array.isArray(edge))) throw new TypeError('边列表不能有空槽。');
  const seen = new Set();
  const edges = rawEdges.map(edge => {
    if (edge.length !== 2) throw new TypeError('每条边恰有两个端点。');
    const first = integer(edge[0], 0, nodeCount - 1, '边端点'); const second = integer(edge[1], 0, nodeCount - 1, '边端点');
    if (first === second) throw new TypeError('不接受自环。'); const canonical = first < second ? [first, second] : [second, first]; const key = edgeKey(canonical);
    if (seen.has(key)) throw new TypeError('不接受重复边。'); seen.add(key); return canonical;
  }).sort((first, second) => first[0] - second[0] || first[1] - second[1]);
  return { nodeCount, edges, source: sourceNode, sink, maxFaults };
}

export function validateProject(source) {
  exactKeys(source, ['format', 'schemaVersion', 'model'], '线路文件');
  if (source.format !== 'everone-probe' || source.schemaVersion !== 1) throw new TypeError('不是支持的测路线路 JSON。');
  return { format: 'everone-probe', schemaVersion: 1, model: validateModel(source.model) };
}

function enumeratePaths(model) {
  const adjacency = Array.from({ length: model.nodeCount }, () => []);
  model.edges.forEach(([first, second], edgeIndex) => { adjacency[first].push({ node: second, edgeIndex }); adjacency[second].push({ node: first, edgeIndex }); });
  const paths = [];
  function visit(node, visited, nodes, edgeIndices) {
    if (node === model.sink) {
      if (paths.length >= MAX_PATHS) throw new RangeError('可用探路数量超过有限上限。');
      paths.push({ nodes: [...nodes], edges: [...edgeIndices] });
      return;
    }
    for (const next of adjacency[node]) if (!visited.has(next.node)) { visited.add(next.node); visit(next.node, visited, [...nodes, next.node], [...edgeIndices, next.edgeIndex]); visited.delete(next.node); }
  }
  visit(model.source, new Set([model.source]), [model.source], []);
  return paths.sort((first, second) => first.edges.length - second.edges.length || first.nodes.join(',').localeCompare(second.nodes.join(',')));
}
function hypotheses(model) {
  const output = [{ id: 'clear', faults: [] }];
  for (let count = 1; count <= model.maxFaults; count += 1) combinations(model.edges.length, count, indices => output.push({ id: indices.join(','), faults: indices }));
  if (output.length > 512) throw new RangeError('故障假设数量超过有限上限。');
  return output;
}
export function routeAnswer(hypothesis, path) {
  return path.edges.some(edgeIndex => hypothesis.faults.includes(edgeIndex)) ? 1 : 0;
}
function partitions(items, selectedPaths) {
  const groups = new Map();
  items.forEach(item => {
    const key = selectedPaths.map(path => routeAnswer(item, path)).join('');
    const group = groups.get(key) ?? [];
    group.push(item.id);
    groups.set(key, group);
  });
  return [...groups].map(([signature, hypothesisIds]) => ({ signature, hypotheses: hypothesisIds }));
}
function selectedPathsFromIndices(paths, indices) { return indices.map(index => paths[index]); }

function designMinimum(paths, items, fullObservation) {
  const result = {
    status: 'not-found-within-bound', minimumTests: null, count: 0, witnesses: [],
    levels: [], searchedCandidates: 0, maxTests: MAX_TESTS,
    maxCandidates: MAX_SEARCH_CANDIDATES, witnessLimit: MAX_RETURNED_WITNESSES,
    informationLowerBound: Math.ceil(Math.log2(items.length)), obstruction: null
  };
  if (!fullObservation.distinguishable) {
    const group = fullObservation.groups.find(entry => entry.hypotheses.length > 1);
    const hypothesisIds = group.hypotheses.slice(0, 2);
    const pair = hypothesisIds.map(id => items.find(item => item.id === id));
    result.status = 'observationally-impossible';
    result.obstruction = {
      hypothesisIds, signature: group.signature,
      pathIndices: paths.map((_path, index) => index),
      observations: paths.map((path, pathIndex) => ({ pathIndex, first: routeAnswer(pair[0], path), second: routeAnswer(pair[1], path) }))
    };
    return result;
  }
  let pairCount = 0;
  const separations = paths.map(() => 0n);
  for (let first = 0; first < items.length; first += 1) {
    for (let second = first + 1; second < items.length; second += 1) {
      const bit = 1n << BigInt(pairCount);
      paths.forEach((path, index) => {
        if (routeAnswer(items[first], path) !== routeAnswer(items[second], path)) separations[index] |= bit;
      });
      pairCount += 1;
    }
  }
  const complete = (1n << BigInt(pairCount)) - 1n;
  result.levels.push({ tests: 0, candidates: 1, distinguishable: 0 });
  result.searchedCandidates = 1;
  for (let count = 1; count <= Math.min(MAX_TESTS, paths.length); count += 1) {
    const candidates = combinationsCount(paths.length, count);
    if (result.searchedCandidates + candidates > MAX_SEARCH_CANDIDATES) {
      result.status = 'search-limit';
      result.nextLevel = { tests: count, candidates };
      return result;
    }
    let distinguishable = 0;
    const witnesses = [];
    function visit(start, indices, separated) {
      if (indices.length === count) {
        if (separated === complete) {
          distinguishable += 1;
          if (witnesses.length < MAX_RETURNED_WITNESSES) witnesses.push({
            pathIndices: [...indices], paths: indices.map(index => [...paths[index].nodes])
          });
        }
        return;
      }
      for (let index = start; index <= paths.length - (count - indices.length); index += 1) {
        visit(index + 1, [...indices, index], separated | separations[index]);
      }
    }
    visit(0, [], 0n);
    result.levels.push({ tests: count, candidates, distinguishable });
    result.searchedCandidates += candidates;
    if (distinguishable) {
      Object.assign(result, { status: 'found', minimumTests: count, count: distinguishable, witnesses });
      return result;
    }
  }
  return result;
}
function combinationsCount(size, choose) { let result = 1; for (let index = 1; index <= choose; index += 1) result = result * (size - index + 1) / index; return Math.round(result); }

export function analyzeSelection(source, selectedIndices = []) {
  const model = validateModel(source); const paths = enumeratePaths(model); const items = hypotheses(model);
  if (!Array.isArray(selectedIndices)) throw new TypeError('选中的探路必须来自完整候选且不能重复。');
  const indices = Array.from({ length: selectedIndices.length }, (_unused, index) => selectedIndices[index]);
  if (indices.some(index => !Number.isSafeInteger(index) || index < 0 || index >= paths.length) || new Set(indices).size !== indices.length) throw new TypeError('选中的探路必须来自完整候选且不能重复。');
  const selectedPaths = selectedPathsFromIndices(paths, indices); const groups = partitions(items, selectedPaths);
  const fullGroups = partitions(items, paths);
  return {
    model, paths, hypotheses: items,
    selected: { pathIndices: [...indices], paths: selectedPaths.map(path => [...path.nodes]), groups, distinguishable: groups.every(group => group.hypotheses.length === 1) },
    fullObservation: {
      pathIndices: paths.map((_path, index) => index), paths: paths.map(path => [...path.nodes]),
      groups: fullGroups, distinguishable: fullGroups.every(group => group.hypotheses.length === 1)
    }
  };
}

export function analyzeProbes(source, selectedIndices = []) {
  const result = analyzeSelection(source, selectedIndices);
  return { ...result, minimum: designMinimum(result.paths, result.hypotheses, result.fullObservation) };
}

export function solveProbes(source) { const result = analyzeProbes(source, []); return result; }
