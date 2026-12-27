const MAX_BLOCKS = 16;
const COORDINATE_LIMIT = 100_000;
const ALGORITHM = 'subset-dp-fixed-endpoints';
const BOUNDARY = '有限子集 DP 在普通 IEEE-754 双精度欧氏距离下的数值最优，不是代数精确距离。只计 origin 入首块及块间空移，不计块内针迹、不回起点、不反向或拆块。调用方须先验证同色 manual_stitch M/L 路径与固定端点；本模块不解析针迹、不认证机台或绣制结果。states 为可达的非空（已完成集合，末块）状态数。';

function point(value, label) {
  if (!Array.isArray(value) || value.length !== 2
    || ![value[0], value[1]].every((coordinate) => Number.isFinite(coordinate) && Math.abs(coordinate) <= COORDINATE_LIMIT)) {
    throw new RangeError(`${label} 必须是两个有限毫米坐标，范围 ±100000。`);
  }
  return [value[0], value[1]];
}

function validateInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('需要路径排序输入对象。');
  if (!Array.isArray(input.blocks) || input.blocks.length < 1 || input.blocks.length > MAX_BLOCKS) {
    throw new RangeError('块数必须是 1–16。');
  }
  const indices = new Map();
  const blocks = input.blocks.map((block, index) => {
    if (!block || typeof block !== 'object' || Array.isArray(block)
      || typeof block.id !== 'string' || !block.id.trim() || indices.has(block.id)) {
      throw new TypeError('每块须有唯一、非空的字符串 ID。');
    }
    indices.set(block.id, index);
    return { id: block.id, entry: point(block.entry, `${block.id}.entry`), exit: point(block.exit, `${block.id}.exit`) };
  });
  const origin = point(input.origin, 'origin');
  if (!Array.isArray(input.before)) throw new TypeError('before 必须是前置关系数组。');
  const predecessors = new Uint16Array(blocks.length);
  const successors = Array.from({ length: blocks.length }, () => []);
  let baselineFeasible = true;
  for (const pair of input.before) {
    if (!Array.isArray(pair) || pair.length !== 2 || !indices.has(pair[0]) || !indices.has(pair[1])) {
      throw new TypeError('每条 before 必须引用两个已知块 ID。');
    }
    const earlier = indices.get(pair[0]);
    const later = indices.get(pair[1]);
    if (earlier === later) throw new TypeError('before 不允许自环。');
    if (predecessors[later] & (1 << earlier)) throw new TypeError('before 不允许重复关系。');
    predecessors[later] |= 1 << earlier;
    successors[earlier].push(later);
    if (earlier > later) baselineFeasible = false;
  }
  return { blocks, origin, predecessors, successors, baselineFeasible };
}

function findCycle(successors) {
  const colors = new Uint8Array(successors.length);
  const path = [];
  function visit(vertex) {
    colors[vertex] = 1;
    path.push(vertex);
    for (const next of successors[vertex]) {
      if (colors[next] === 1) return [...path.slice(path.indexOf(next)), next];
      if (colors[next] === 0) {
        const cycle = visit(next);
        if (cycle) return cycle;
      }
    }
    path.pop();
    colors[vertex] = 2;
    return null;
  }
  for (let vertex = 0; vertex < successors.length; vertex += 1) {
    if (colors[vertex] !== 0) continue;
    const cycle = visit(vertex);
    if (cycle) return cycle;
  }
  return null;
}

function distanceBetween(from, to) {
  return Math.hypot(to[0] - from[0], to[1] - from[1]);
}

function routeSegments(blocks, origin, order) {
  let from = origin;
  let fromId = null;
  return order.map((index) => {
    const block = blocks[index];
    const segment = { fromId, toId: block.id, from: [...from], to: [...block.entry], distance: distanceBetween(from, block.entry) };
    from = block.exit;
    fromId = block.id;
    return segment;
  });
}

export function optimizeOrder(input) {
  const { blocks, origin, predecessors, successors, baselineFeasible } = validateInput(input);
  const count = blocks.length;
  const baseline = routeSegments(blocks, origin, blocks.map((block, index) => index));
  const baselineDistance = baseline.reduce((sum, segment) => sum + segment.distance, 0);
  const shared = { baselineDistance, baselineFeasible, algorithm: ALGORITHM, boundary: BOUNDARY };
  const cycle = findCycle(successors);
  if (cycle) {
    return {
      status: 'infeasible', order: [], distance: null, ...shared, segments: [], states: 0,
      conflictCycle: cycle.map((index) => blocks[index].id),
    };
  }
  const maskCount = 1 << count;
  const costs = new Float64Array(maskCount * count).fill(Infinity);
  const parents = new Int8Array(maskCount * count).fill(-1);
  const travel = blocks.map((block) => blocks.map((next) => distanceBetween(block.exit, next.entry)));
  let states = 0;
  for (let first = 0; first < count; first += 1) {
    if (predecessors[first] !== 0) continue;
    costs[(1 << first) * count + first] = distanceBetween(origin, blocks[first].entry);
    states += 1;
  }
  for (let mask = 1; mask < maskCount; mask += 1) {
    const offset = mask * count;
    for (let last = 0; last < count; last += 1) {
      const cost = costs[offset + last];
      if (cost === Infinity) continue;
      for (let next = 0; next < count; next += 1) {
        const bit = 1 << next;
        if ((mask & bit) || (mask & predecessors[next]) !== predecessors[next]) continue;
        const target = (mask | bit) * count + next;
        const candidate = cost + travel[last][next];
        if (candidate < costs[target]) {
          if (costs[target] === Infinity) states += 1;
          costs[target] = candidate;
          parents[target] = last;
        }
      }
    }
  }
  const fullMask = maskCount - 1;
  let last = 0;
  for (let candidate = 1; candidate < count; candidate += 1) {
    if (costs[fullMask * count + candidate] < costs[fullMask * count + last]) last = candidate;
  }
  const distance = costs[fullMask * count + last];
  const indices = [];
  let mask = fullMask;
  while (last !== -1) {
    indices.push(last);
    const previous = parents[mask * count + last];
    mask ^= 1 << last;
    last = previous;
  }
  indices.reverse();
  return {
    status: 'optimal', order: indices.map((index) => blocks[index].id), distance, ...shared,
    segments: routeSegments(blocks, origin, indices), states,
  };
}
