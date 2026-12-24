export const MIN_NODES = 3;
export const MAX_NODES = 7;
export const MAX_EDGES = 12;
export const MAX_PATHS = 64;
export const MAX_TESTS = 5;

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

function edgeIndexMap(model) { return new Map(model.edges.map((edge, index) => [edgeKey(edge), index])); }
function enumeratePaths(model) {
  const adjacency = Array.from({ length: model.nodeCount }, () => []);
  model.edges.forEach(([first, second], edgeIndex) => { adjacency[first].push({ node: second, edgeIndex }); adjacency[second].push({ node: first, edgeIndex }); });
  const paths = [];
  function visit(node, visited, nodes, edgeIndices) {
    if (paths.length > MAX_PATHS) throw new RangeError('可用探路数量超过有限上限。');
    if (node === model.sink) { paths.push({ nodes: [...nodes], edges: [...edgeIndices] }); return; }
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
function signature(hypothesis, path) { const faults = new Set(hypothesis.faults); return path.edges.map(edgeIndex => faults.has(edgeIndex) ? '1' : '0').join(''); }
function partitions(items, selectedPaths) { const groups = new Map(); items.forEach(item => { const key = selectedPaths.map(path => signature(item, path)).join('|'); const group = groups.get(key) ?? []; group.push(item); groups.set(key, group); }); return [...groups].map(([key, group]) => ({ signature: key, hypotheses: group.map(item => item.id) })); }
function selectedPathsFromIndices(paths, indices) { return indices.map(index => paths[index]); }

function designMinimum(paths, items) {
  const levels = [{ tests: 0, candidates: 1, distinguishable: partitions(items, []).every(group => group.hypotheses.length === 1) ? 1 : 0 }];
  let searchedCandidates = 1;
  for (let count = 1; count <= Math.min(MAX_TESTS, paths.length); count += 1) {
    const witnesses = [];
    combinations(paths.length, count, indices => { const selected = selectedPathsFromIndices(paths, indices); if (partitions(items, selected).every(group => group.hypotheses.length === 1)) witnesses.push(indices); });
    const level = { tests: count, candidates: combinationsCount(paths.length, count), distinguishable: witnesses.length }; levels.push(level); searchedCandidates += level.candidates;
    if (witnesses.length) return { status: 'found', minimumTests: count, count: witnesses.length, witnesses: witnesses.slice(0, 100).map(indices => ({ pathIndices: indices, paths: selectedPathsFromIndices(paths, indices).map(path => path.nodes) })), levels, searchedCandidates };
    if (searchedCandidates > 250000) break;
  }
  return { status: 'not-found-within-bound', minimumTests: null, count: 0, witnesses: [], levels, searchedCandidates };
}
function combinationsCount(size, choose) { let result = 1; for (let index = 1; index <= choose; index += 1) result = result * (size - index + 1) / index; return result; }

export function analyzeProbes(source, selectedIndices = []) {
  const model = validateModel(source); const paths = enumeratePaths(model); const items = hypotheses(model);
  if (!Array.isArray(selectedIndices) || selectedIndices.some(index => !Number.isSafeInteger(index) || index < 0 || index >= paths.length) || new Set(selectedIndices).size !== selectedIndices.length) throw new TypeError('选中的探路必须来自完整候选且不能重复。');
  const selectedPaths = selectedPathsFromIndices(paths, selectedIndices); const groups = partitions(items, selectedPaths);
  return { model, paths, hypotheses: items, selected: { pathIndices: [...selectedIndices], paths: selectedPaths.map(path => path.nodes), groups, distinguishable: groups.every(group => group.hypotheses.length === 1) }, minimum: designMinimum(paths, items) };
}

export function solveProbes(source) { const result = analyzeProbes(source, []); return result; }
