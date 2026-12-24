const MAX_MINUTES = 1440;
const MAX_NODES = 32;
const MAX_EDGES = 64;

function demand(condition, message) { if (!condition) throw new Error(message); }

function exactKeys(value, keys, message) {
  demand(value !== null && typeof value === 'object' && !Array.isArray(value), message);
  demand(Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)), message);
}

export function validateNetwork(scenario) {
  exactKeys(scenario, ['durationMinutes', 'source', 'target', 'nodes', 'edges'], '场景必须包含时长、两个端点、节点与设备列表。');
  demand(Number.isInteger(scenario.durationMinutes) && scenario.durationMinutes >= 1 && scenario.durationMinutes <= MAX_MINUTES, '观察时长必须是 1–1440 的整数分钟。');
  demand(Array.isArray(scenario.nodes) && scenario.nodes.length >= 2 && scenario.nodes.length <= MAX_NODES, '节点必须在 2–32 个之间。');
  demand(Array.isArray(scenario.edges) && scenario.edges.length <= MAX_EDGES, '设备边必须在 0–64 条之间。');
  const ids = new Set();
  for (const node of scenario.nodes) {
    exactKeys(node, ['id', 'label', 'x', 'y'], '每个节点须且仅须有 id、label、x、y。');
    demand(typeof node.id === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(node.id) && !ids.has(node.id), '节点 ID 必须唯一。');
    demand(typeof node.label === 'string' && node.label.length >= 1 && node.label.length <= 48, '节点名称须为 1–48 个字符。');
    demand(Number.isInteger(node.x) && node.x >= 0 && node.x <= 100 && Number.isInteger(node.y) && node.y >= 0 && node.y <= 100, '节点坐标须为 0–100 的整数百分比。');
    ids.add(node.id);
  }
  demand(typeof scenario.source === 'string' && ids.has(scenario.source), '起点必须指向现有节点。');
  demand(typeof scenario.target === 'string' && ids.has(scenario.target) && scenario.target !== scenario.source, '终点须指向另一个现有节点。');
  const edgeIds = new Set();
  for (const edge of scenario.edges) {
    exactKeys(edge, ['id', 'from', 'to', 'upMinutes'], '每条设备边须且仅须有 id、from、to、upMinutes。');
    demand(typeof edge.id === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(edge.id) && !edgeIds.has(edge.id), '设备边 ID 必须唯一。');
    demand(ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to, '设备边必须连接两个不同的现有节点。');
    demand(Number.isInteger(edge.upMinutes) && edge.upMinutes >= 0 && edge.upMinutes <= scenario.durationMinutes, '设备可用分钟超出共同观察窗口。');
    edgeIds.add(edge.id);
  }
  return JSON.parse(JSON.stringify(scenario));
}

function shortestDowntimePath(scenario) {
  const distance = new Map(scenario.nodes.map(({ id }) => [id, Infinity]));
  const previous = new Map();
  const settled = new Set();
  distance.set(scenario.source, 0);
  while (settled.size < scenario.nodes.length) {
    let current;
    let best = Infinity;
    for (const [id, value] of distance) if (!settled.has(id) && value < best) { current = id; best = value; }
    if (current === undefined || current === scenario.target) break;
    settled.add(current);
    for (const edge of scenario.edges) {
      if (edge.from !== current) continue;
      const candidate = best + scenario.durationMinutes - edge.upMinutes;
      if (candidate < distance.get(edge.to)) { distance.set(edge.to, candidate); previous.set(edge.to, edge); }
    }
  }
  if (!Number.isFinite(distance.get(scenario.target))) return { distance: Infinity, edges: [], distances: distance };
  const edges = [];
  let cursor = scenario.target;
  while (cursor !== scenario.source) {
    const edge = previous.get(cursor);
    demand(edge, '无法还原离线界见证路径。');
    edges.unshift(edge);
    cursor = edge.from;
  }
  return { distance: distance.get(scenario.target), edges, distances: distance };
}

function maximumPathFlow(scenario) {
  const graph = new Map(scenario.nodes.map(({ id }) => [id, []]));
  for (const edge of scenario.edges) {
    graph.get(edge.from).push({ to: edge.to, reverseIndex: graph.get(edge.to).length, capacity: edge.upMinutes, original: edge, initialCapacity: edge.upMinutes });
    graph.get(edge.to).push({ to: edge.from, reverseIndex: graph.get(edge.from).length - 1, capacity: 0, original: null, initialCapacity: 0 });
  }
  let value = 0;
  const duration = scenario.durationMinutes;
  while (value < duration) {
    const previous = new Map([[scenario.source, null]]);
    const queue = [scenario.source];
    for (let head = 0; head < queue.length && !previous.has(scenario.target); head += 1) {
      const node = queue[head];
      for (const [index, edge] of graph.get(node).entries()) {
        if (edge.capacity <= 0 || previous.has(edge.to)) continue;
        previous.set(edge.to, { node, index }); queue.push(edge.to);
        if (edge.to === scenario.target) break;
      }
    }
    if (!previous.has(scenario.target)) break;
    let amount = duration - value;
    for (let cursor = scenario.target; cursor !== scenario.source;) { const step = previous.get(cursor); amount = Math.min(amount, graph.get(step.node)[step.index].capacity); cursor = step.node; }
    for (let cursor = scenario.target; cursor !== scenario.source;) {
      const step = previous.get(cursor); const edge = graph.get(step.node)[step.index]; edge.capacity -= amount;
      graph.get(edge.to)[edge.reverseIndex].capacity += amount; cursor = step.node;
    }
    value += amount;
  }
  const remaining = new Map();
  for (const node of scenario.nodes) for (const edge of graph.get(node.id)) if (edge.original && edge.initialCapacity > edge.capacity) remaining.set(edge.original.id, edge.initialCapacity - edge.capacity);
  const paths = [];
  for (;;) {
    const previous = new Map([[scenario.source, null]]);
    const queue = [scenario.source];
    for (let head = 0; head < queue.length && !previous.has(scenario.target); head += 1) {
      const node = queue[head];
      for (const edge of scenario.edges) {
        if (edge.from !== node || (remaining.get(edge.id) ?? 0) <= 0 || previous.has(edge.to)) continue;
        previous.set(edge.to, edge); queue.push(edge.to);
        if (edge.to === scenario.target) break;
      }
    }
    if (!previous.has(scenario.target)) break;
    const path = []; let cursor = scenario.target;
    while (cursor !== scenario.source) { const edge = previous.get(cursor); path.unshift(edge); cursor = edge.from; }
    const minutes = Math.min(...path.map(({ id }) => remaining.get(id)));
    for (const edge of path) remaining.set(edge.id, remaining.get(edge.id) - minutes);
    paths.push({ edgeIds: path.map(({ id }) => id), minutes });
  }
  demand(paths.reduce((sum, path) => sum + path.minutes, 0) === value, '无法还原离线可达上界见证。');
  return { value, paths };
}

function compressAvailability(availability) {
  const intervals = [];
  for (let minute = 0; minute < availability.length;) {
    const up = availability[minute]; let end = minute + 1;
    while (end < availability.length && availability[end] === up) end += 1;
    intervals.push({ startMinute: minute, endMinute: end, up }); minute = end;
  }
  return intervals;
}

function canReach(scenario, available, minute) {
  const seen = new Set([scenario.source]); const queue = [scenario.source];
  for (let head = 0; head < queue.length; head += 1) {
    for (const edge of scenario.edges) {
      if (!available.get(edge.id)[minute] || edge.from !== queue[head] || seen.has(edge.to)) continue;
      if (edge.to === scenario.target) return true;
      seen.add(edge.to); queue.push(edge.to);
    }
  }
  return false;
}

function completeWitness(scenario, availability, expected, label, evidence) {
  const reachable = Array.from({ length: scenario.durationMinutes }, (_, minute) => canReach(scenario, availability, minute));
  const connectedMinutes = reachable.filter(Boolean).length;
  demand(connectedMinutes === expected, label + '应为 ' + expected + ' 分钟，但复算得到 ' + connectedMinutes + ' 分钟。');
  const devices = scenario.edges.map((edge) => {
    const slots = availability.get(edge.id);
    demand(slots.filter(Boolean).length === edge.upMinutes, '见证没有保留设备「' + edge.id + '」的准确可用分钟数。');
    return { id: edge.id, upMinutes: edge.upMinutes, intervals: compressAvailability(slots) };
  });
  return { connectedMinutes, connectedIntervals: compressAvailability(reachable).filter(({ up }) => up), evidence, devices };
}

export function analyzeNetwork(input) {
  const scenario = validateNetwork(input);
  const lowerPath = shortestDowntimePath(scenario);
  const lower = Math.max(0, scenario.durationMinutes - lowerPath.distance);
  const cutLimit = Math.min(scenario.durationMinutes, lowerPath.distance);
  const lowerAvailability = new Map(scenario.edges.map((edge) => [edge.id, Array(scenario.durationMinutes).fill(true)]));
  for (const edge of scenario.edges) {
    const start = Math.min(cutLimit, lowerPath.distances.get(edge.from));
    const end = Math.min(cutLimit, lowerPath.distances.get(edge.to));
    for (let minute = start; minute < end; minute += 1) lowerAvailability.get(edge.id)[minute] = false;
  }
  for (const edge of scenario.edges) {
    const slots = lowerAvailability.get(edge.id);
    let remainingDowntime = scenario.durationMinutes - edge.upMinutes - slots.filter((up) => !up).length;
    for (let minute = 0; minute < slots.length && remainingDowntime > 0; minute += 1) {
      if (slots[minute]) { slots[minute] = false; remainingDowntime -= 1; }
    }
    demand(remainingDowntime === 0, '无法补齐设备「' + edge.id + '」的停机总分钟。');
  }
  const flow = maximumPathFlow(scenario);
  const upperAvailability = new Map(scenario.edges.map((edge) => [edge.id, Array(scenario.durationMinutes).fill(false)]));
  let clock = 0;
  for (const path of flow.paths) {
    for (const edgeId of path.edgeIds) for (let minute = clock; minute < clock + path.minutes; minute += 1) upperAvailability.get(edgeId)[minute] = true;
    clock += path.minutes;
  }
  for (const edge of scenario.edges) {
    const slots = upperAvailability.get(edge.id); let missing = edge.upMinutes - slots.filter(Boolean).length;
    for (let minute = 0; minute < slots.length && missing > 0; minute += 1) if (!slots[minute]) { slots[minute] = true; missing -= 1; }
    demand(missing === 0, '无法补齐设备「' + edge.id + '」的准确可用时长。');
  }
  const lowerWitness = completeWitness(scenario, lowerAvailability, lower, '最低边界', { pathEdgeIds: lowerPath.edges.map(({ id }) => id), pathDowntimeMinutes: Number.isFinite(lowerPath.distance) ? lowerPath.distance : null });
  const upperWitness = completeWitness(scenario, upperAvailability, flow.value, '最高边界', { maximumIntegerPathFlow: flow.value, pathAllocations: flow.paths.map((path) => ({ edgeIds: path.edgeIds, minutes: path.minutes })) });
  return { scenario, result: { durationMinutes: scenario.durationMinutes, minimumReachableMinutes: lowerWitness.connectedMinutes, maximumReachableMinutes: upperWitness.connectedMinutes, minimumPercent: lowerWitness.connectedMinutes * 100 / scenario.durationMinutes, maximumPercent: upperWitness.connectedMinutes * 100 / scenario.durationMinutes, boundsAreAttainable: true, scheduleResolutionMinutes: 1 }, witnesses: { minimum: lowerWitness, maximum: upperWitness } };
}

export function replayMinute(analysis, mode, minute) {
  demand(mode === 'minimum' || mode === 'maximum', '请选择最低或最高边界见证。');
  const { scenario } = analysis;
  demand(Number.isInteger(minute) && minute >= 0 && minute < scenario.durationMinutes, '回放分钟须处在共同观察窗口内。');
  const witness = analysis.witnesses[mode];
  const edgeStates = witness.devices.map(({ id, intervals }) => {
    const interval = intervals.find(({ startMinute, endMinute }) => startMinute <= minute && minute < endMinute);
    demand(interval, '见证时间线缺少这一分钟。');
    return { id, up: interval.up };
  });
  const openEdges = new Set(edgeStates.filter(({ up }) => up).map(({ id }) => id));
  const previous = new Map([[scenario.source, null]]);
  const queue = [scenario.source];
  for (let head = 0; head < queue.length; head += 1) {
    for (const edge of scenario.edges) {
      if (edge.from !== queue[head] || !openEdges.has(edge.id) || previous.has(edge.to)) continue;
      previous.set(edge.to, edge);
      queue.push(edge.to);
    }
  }
  const reachable = previous.has(scenario.target);
  const pathEdgeIds = [];
  if (reachable) {
    let node = scenario.target;
    while (node !== scenario.source) {
      const edge = previous.get(node);
      pathEdgeIds.unshift(edge.id);
      node = edge.from;
    }
  }
  return { startMinute: minute, endMinute: minute + 1, reachable, edgeStates, reachableNodeIds: queue, pathEdgeIds };
}
