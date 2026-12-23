const geometryEpsilon = 1e-9;
const maximumGridNodes = 45_000;
const fixedBlocker = 1 << 14;
const directions = [
  [-1, -1], [0, -1], [1, -1], [1, 0],
  [1, 1], [0, 1], [-1, 1], [-1, 0]
];
const reservedIds = new Set(['__proto__', 'prototype', 'constructor']);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function throwIssues(code, issues) {
  const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
  error.code = code;
  error.issues = issues;
  throw error;
}

function validatePoint(point, path, issues, room) {
  if (!isRecord(point)) {
    issues.push({ path, message: '坐标必须是包含 x、y 米数的对象。' });
    return;
  }
  for (const [axis, dimension] of [['x', 'width'], ['y', 'height']]) {
    if (!Number.isFinite(point[axis])) {
      issues.push({ path: `${path}.${axis}`, message: '坐标必须是有限米数。' });
    } else if (room && Number.isFinite(room[dimension])
      && (point[axis] < 0 || point[axis] > room[dimension])) {
      issues.push({ path: `${path}.${axis}`, message: '坐标必须位于房间边界以内。' });
    }
  }
}

function validateRectangle(object, path, issues, room) {
  let valid = true;
  for (const field of ['x', 'y', 'width', 'height']) {
    if (!Number.isFinite(object[field])
      || ((field === 'width' || field === 'height') && object[field] <= 0)) {
      valid = false;
      issues.push({ path: `${path}.${field}`, message: '位置必须是有限米数，尺寸必须是大于零的有限米数。' });
    }
  }
  if (valid && room && ((Number.isFinite(room.width)
    && (object.x - object.width / 2 < 0 || object.x + object.width / 2 > room.width))
    || (Number.isFinite(room.height)
      && (object.y - object.height / 2 < 0 || object.y + object.height / 2 > room.height)))) {
    issues.push({ path, message: '中心锚定矩形必须完整位于房间以内。' });
  }
}

export function validateScene(scene) {
  if (!isRecord(scene)) return [{ path: 'scene', message: '场景必须是对象。' }];
  const issues = [];
  if (scene.schemaVersion !== 1) {
    issues.push({ path: 'scene.schemaVersion', message: '只支持场景版本 1。' });
  }
  if (typeof scene.title !== 'string') {
    issues.push({ path: 'scene.title', message: '标题必须是文本。' });
  }
  let room;
  if (!isRecord(scene.room)) {
    issues.push({ path: 'scene.room', message: '房间必须包含 width、height。' });
  } else {
    room = scene.room;
    for (const dimension of ['width', 'height']) {
      if (!Number.isFinite(scene.room[dimension]) || scene.room[dimension] < 2 || scene.room[dimension] > 20) {
        issues.push({ path: `scene.room.${dimension}`, message: '房间边长必须是 2 到 20 米之间的有限数值。' });
      }
    }
  }
  validatePoint(scene.start, 'scene.start', issues, room);
  validatePoint(scene.goal, 'scene.goal', issues, room);
  if (!Array.isArray(scene.objects)) {
    issues.push({ path: 'scene.objects', message: '物体清单必须是数组。' });
    return issues;
  }
  if (scene.objects.length > 14) {
    issues.push({ path: 'scene.objects', message: '物体不能超过 14 件。' });
  }
  const ids = new Set();
  let movableCount = 0;
  for (const [index, object] of scene.objects.entries()) {
    const path = `scene.objects[${index}]`;
    if (!isRecord(object)) {
      issues.push({ path, message: '物体必须是矩形对象。' });
      continue;
    }
    if (typeof object.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(object.id) || reservedIds.has(object.id)) {
      issues.push({ path: `${path}.id`, message: 'ID 只能包含英文字母、数字、下划线或连字符，且不能是原型保留名。' });
    } else if (ids.has(object.id)) {
      issues.push({ path: `${path}.id`, message: '物体 ID 必须唯一。' });
    } else {
      ids.add(object.id);
    }
    if (typeof object.label !== 'string') {
      issues.push({ path: `${path}.label`, message: '物体名称必须是文本。' });
    }
    if (typeof object.movable !== 'boolean') {
      issues.push({ path: `${path}.movable`, message: 'movable 必须是布尔值。' });
    } else if (object.movable) {
      movableCount += 1;
    }
    validateRectangle(object, path, issues, room);
  }
  if (movableCount > 8) {
    issues.push({ path: 'scene.objects', message: '可移动物体不能超过 8 件。' });
  }
  return issues;
}

function rectangleBounds(object) {
  return {
    left: object.x - object.width / 2,
    right: object.x + object.width / 2,
    top: object.y - object.height / 2,
    bottom: object.y + object.height / 2
  };
}

function pointRectangleDistance(point, bounds) {
  return Math.hypot(
    Math.max(bounds.left - point.x, 0, point.x - bounds.right),
    Math.max(bounds.top - point.y, 0, point.y - bounds.bottom)
  );
}

function pointSegmentDistance(x, y, start, end) {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  const squaredLength = deltaX * deltaX + deltaY * deltaY;
  const fraction = squaredLength === 0 ? 0 : Math.max(0, Math.min(1,
    ((x - start.x) * deltaX + (y - start.y) * deltaY) / squaredLength));
  return Math.hypot(x - start.x - fraction * deltaX, y - start.y - fraction * deltaY);
}

function segmentBoundsDistance(start, end, bounds) {
  let entry = 0;
  let exit = 1;
  for (const [axis, minimum, maximum] of [
    ['x', bounds.left, bounds.right], ['y', bounds.top, bounds.bottom]
  ]) {
    const direction = end[axis] - start[axis];
    if (direction === 0) {
      if (start[axis] < minimum || start[axis] > maximum) {
        entry = Infinity;
        break;
      }
    } else {
      const first = (minimum - start[axis]) / direction;
      const second = (maximum - start[axis]) / direction;
      entry = Math.max(entry, Math.min(first, second));
      exit = Math.min(exit, Math.max(first, second));
    }
  }
  if (entry <= exit) return 0;
  return Math.min(
    pointRectangleDistance(start, bounds), pointRectangleDistance(end, bounds),
    pointSegmentDistance(bounds.left, bounds.top, start, end),
    pointSegmentDistance(bounds.right, bounds.top, start, end),
    pointSegmentDistance(bounds.left, bounds.bottom, start, end),
    pointSegmentDistance(bounds.right, bounds.bottom, start, end)
  );
}

export function segmentRectangleDistance(start, end, object) {
  const issues = [];
  validatePoint(start, 'start', issues);
  validatePoint(end, 'end', issues);
  if (!isRecord(object)) issues.push({ path: 'object', message: '矩形必须是对象。' });
  else validateRectangle(object, 'object', issues);
  if (issues.length > 0) throwIssues('INVALID_INPUT', issues);
  return segmentBoundsDistance(start, end, rectangleBounds(object));
}

function boundaryClearance(room, point) {
  return Math.min(point.x, point.y, room.width - point.x, room.height - point.y);
}

export function pathClearance(scene, path, options = {}) {
  const issues = validateScene(scene);
  if (!Array.isArray(path) || path.length === 0) {
    issues.push({ path: 'path', message: '路线必须至少包含一个坐标点。' });
  } else {
    for (const [index, point] of path.entries()) validatePoint(point, `path[${index}]`, issues);
  }
  if (!isRecord(options)) issues.push({ path: 'options', message: '选项必须是对象。' });
  const removedIds = isRecord(options) && options.removedIds !== undefined ? options.removedIds : [];
  const removed = new Set();
  if (!Array.isArray(removedIds)) {
    issues.push({ path: 'removedIds', message: '移出 ID 必须是数组。' });
  } else {
    const objects = new Map((Array.isArray(scene?.objects) ? scene.objects : [])
      .filter(isRecord).map((object) => [object.id, object]));
    for (const [index, id] of removedIds.entries()) {
      if (!objects.has(id) || objects.get(id).movable !== true || removed.has(id)) {
        issues.push({ path: `removedIds[${index}]`, message: '只能移出场景中存在的可移动物体，ID 不能重复。' });
      }
      removed.add(id);
    }
  }
  if (issues.length > 0) throwIssues('INVALID_INPUT', issues);
  const obstacles = scene.objects.filter((object) => !removed.has(object.id)).map(rectangleBounds);
  let clearance = Infinity;
  for (let index = 0; index < path.length; index += 1) {
    const start = path[index];
    const end = path[Math.min(index + 1, path.length - 1)];
    clearance = Math.min(clearance, boundaryClearance(scene.room, start));
    for (const obstacle of obstacles) {
      clearance = Math.min(clearance, segmentBoundsDistance(start, end, obstacle));
    }
  }
  return Math.max(0, clearance);
}

function coordinateCount(extent, cellSize) {
  const quotient = extent / cellSize;
  const nearestInteger = Math.round(quotient);
  const intervals = Math.abs(quotient - nearestInteger) <= 4 * Number.EPSILON * Math.max(1, quotient)
    ? nearestInteger : Math.floor(quotient) + 1;
  return intervals + 1;
}

function coordinates(extent, cellSize, count) {
  return Array.from({ length: count }, (_unused, index) => (
    index === count - 1 ? extent : index * cellSize
  ));
}

function segmentBoundaryClear(room, start, end, radius) {
  return Math.min(boundaryClearance(room, start), boundaryClearance(room, end))
    + geometryEpsilon >= radius;
}

function segmentObstructionMask(start, end, obstacles, radius) {
  let mask = 0;
  for (const obstacle of obstacles) {
    const { bounds } = obstacle;
    if (Math.max(start.x, end.x) <= bounds.left - radius
      || Math.min(start.x, end.x) >= bounds.right + radius
      || Math.max(start.y, end.y) <= bounds.top - radius
      || Math.min(start.y, end.y) >= bounds.bottom + radius) continue;
    if (segmentBoundsDistance(start, end, bounds) + geometryEpsilon < radius) {
      mask |= obstacle.bit;
    }
  }
  return mask;
}

function buildGraph(scene, radius, cellSize, columns, rows, nodeCount) {
  const xs = coordinates(scene.room.width, cellSize, columns);
  const ys = coordinates(scene.room.height, cellSize, rows);
  const obstacles = scene.objects.map((object, index) => ({
    bounds: rectangleBounds(object),
    bit: 1 << index
  }));
  const neighborIndices = new Int32Array(nodeCount * 8);
  neighborIndices.fill(-1);
  const edgeMasks = new Uint16Array(nodeCount * 8);
  edgeMasks.fill(fixedBlocker);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const index = row * columns + column;
      const start = { x: xs[column], y: ys[row] };
      for (const [direction, [stepX, stepY]] of directions.entries()) {
        const neighborColumn = column + stepX;
        const neighborRow = row + stepY;
        if (neighborColumn < 0 || neighborColumn >= columns || neighborRow < 0 || neighborRow >= rows) continue;
        const neighbor = neighborRow * columns + neighborColumn;
        const end = { x: xs[neighborColumn], y: ys[neighborRow] };
        const edgeIndex = index * 8 + direction;
        neighborIndices[edgeIndex] = neighbor;
        if (neighbor < index) {
          edgeMasks[edgeIndex] = edgeMasks[neighbor * 8 + (direction + 4) % 8];
          continue;
        }
        if (!segmentBoundaryClear(scene.room, start, end, radius)) continue;
        edgeMasks[edgeIndex] = segmentObstructionMask(start, end, obstacles, radius);
      }
    }
  }

  const endpoints = [scene.start, scene.goal];
  const connectorRadius = 2 * Math.SQRT2 * cellSize;
  const connectorRadiusSquared = (connectorRadius + 8 * Number.EPSILON * Math.max(1, connectorRadius)) ** 2;
  const connectors = endpoints.map(() => ({
    masks: new Uint16Array(nodeCount).fill(fixedBlocker),
    indices: []
  }));
  for (let index = 0; index < nodeCount; index += 1) {
    const point = { x: xs[index % columns], y: ys[Math.floor(index / columns)] };
    if (boundaryClearance(scene.room, point) + geometryEpsilon < radius) continue;
    for (const [endpointIndex, endpoint] of endpoints.entries()) {
      if (!segmentBoundaryClear(scene.room, endpoint, point, radius)) continue;
      const deltaX = point.x - endpoint.x;
      const deltaY = point.y - endpoint.y;
      if (deltaX * deltaX + deltaY * deltaY > connectorRadiusSquared) continue;
      const mask = segmentObstructionMask(endpoint, point, obstacles, radius);
      connectors[endpointIndex].masks[index] = mask;
      connectors[endpointIndex].indices.push(index);
    }
  }
  const directMask = segmentBoundaryClear(scene.room, scene.start, scene.goal, radius)
    ? segmentObstructionMask(scene.start, scene.goal, obstacles, radius) : fixedBlocker;
  return { xs, ys, columns, nodeCount, neighborIndices, edgeMasks, connectors, directMask };
}

function compareHeapEntries(first, second) {
  return first.priority - second.priority || second.cost - first.cost || first.index - second.index;
}

function heapPush(heap, entry) {
  let index = heap.length;
  heap.push(entry);
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (compareHeapEntries(heap[parent], entry) <= 0) break;
    heap[index] = heap[parent];
    index = parent;
  }
  heap[index] = entry;
}

function heapPop(heap) {
  const first = heap[0];
  const last = heap.pop();
  if (heap.length > 0) {
    let index = 0;
    while (index * 2 + 1 < heap.length) {
      let child = index * 2 + 1;
      if (child + 1 < heap.length && compareHeapEntries(heap[child + 1], heap[child]) < 0) child += 1;
      if (compareHeapEntries(last, heap[child]) <= 0) break;
      heap[index] = heap[child];
      index = child;
    }
    heap[index] = last;
  }
  return first;
}

function findShortestPath(scene, graph, radius, removedMask) {
  if (!segmentBoundaryClear(scene.room, scene.start, scene.goal, radius)) {
    return { found: false, path: [], length: null };
  }
  const { nodeCount, columns, xs, ys, neighborIndices, edgeMasks, connectors } = graph;
  const startIndex = nodeCount;
  const goalIndex = nodeCount + 1;
  const activeMask = (((1 << scene.objects.length) - 1) & ~removedMask) | fixedBlocker;
  if ((graph.directMask & activeMask) === 0) {
    const samePoint = scene.start.x === scene.goal.x && scene.start.y === scene.goal.y;
    return {
      found: true,
      path: samePoint ? [{ ...scene.start }] : [{ ...scene.start }, { ...scene.goal }],
      length: Math.hypot(scene.goal.x - scene.start.x, scene.goal.y - scene.start.y)
    };
  }
  const distances = new Float64Array(nodeCount + 2);
  distances.fill(Infinity);
  distances[startIndex] = 0;
  const parents = new Int32Array(nodeCount + 2);
  parents.fill(-2);
  parents[startIndex] = -1;
  const heuristic = (index) => {
    if (index === goalIndex) return 0;
    if (index === startIndex) return Math.hypot(scene.goal.x - scene.start.x, scene.goal.y - scene.start.y);
    return Math.hypot(xs[index % columns] - scene.goal.x, ys[Math.floor(index / columns)] - scene.goal.y);
  };
  const heap = [];
  heapPush(heap, { index: startIndex, cost: 0, priority: heuristic(startIndex) });
  while (heap.length > 0) {
    const current = heapPop(heap);
    if (current.cost !== distances[current.index]) continue;
    if (current.index === goalIndex) {
      const indices = [];
      for (let index = goalIndex; index >= 0; index = parents[index]) indices.push(index);
      indices.reverse();
      const path = indices.map((index) => {
        if (index === startIndex) return { x: scene.start.x, y: scene.start.y };
        if (index === goalIndex) return { x: scene.goal.x, y: scene.goal.y };
        return { x: xs[index % columns], y: ys[Math.floor(index / columns)] };
      });
      const compactPath = path.filter((point, index) => index === 0
        || point.x !== path[index - 1].x || point.y !== path[index - 1].y);
      return { found: true, path: compactPath, length: current.cost };
    }

    function relax(index, edgeLength, edgeMask) {
      if ((edgeMask & activeMask) !== 0) return;
      const nextCost = current.cost + edgeLength;
      if (nextCost >= distances[index]) return;
      distances[index] = nextCost;
      parents[index] = current.index;
      heapPush(heap, { index, cost: nextCost, priority: nextCost + heuristic(index) });
    }

    if (current.index === startIndex) {
      if ((graph.directMask & activeMask) === 0) {
        relax(goalIndex, Math.hypot(scene.goal.x - scene.start.x, scene.goal.y - scene.start.y), graph.directMask);
      }
      for (const index of connectors[0].indices) {
        const point = { x: xs[index % columns], y: ys[Math.floor(index / columns)] };
        relax(index, Math.hypot(point.x - scene.start.x, point.y - scene.start.y), connectors[0].masks[index]);
      }
      continue;
    }

    const point = { x: xs[current.index % columns], y: ys[Math.floor(current.index / columns)] };
    const edgeOffset = current.index * 8;
    for (let direction = 0; direction < 8; direction += 1) {
      const index = neighborIndices[edgeOffset + direction];
      if (index < 0) continue;
      const nextPoint = { x: xs[index % columns], y: ys[Math.floor(index / columns)] };
      relax(index, Math.hypot(nextPoint.x - point.x, nextPoint.y - point.y), edgeMasks[edgeOffset + direction]);
    }
    for (const [endpointIndex, endpoint] of [[startIndex, scene.start], [goalIndex, scene.goal]]) {
      const mask = connectors[endpointIndex === startIndex ? 0 : 1].masks[current.index];
      if (mask === fixedBlocker) continue;
      relax(endpointIndex, Math.hypot(endpoint.x - point.x, endpoint.y - point.y), mask);
    }
  }
  return { found: false, path: [], length: null };
}

function compareIdLists(first, second) {
  for (let index = 0; index < first.length; index += 1) {
    if (first[index] === second[index]) continue;
    return first[index] < second[index] ? -1 : 1;
  }
  return 0;
}

function combinations(items, size, callback) {
  const selected = [];
  function visit(nextIndex) {
    if (selected.length === size) {
      callback(selected);
      return;
    }
    const remaining = size - selected.length;
    for (let index = nextIndex; index <= items.length - remaining; index += 1) {
      selected.push(items[index]);
      visit(index + 1);
      selected.pop();
    }
  }
  visit(0);
}

function resultForPath(scene, route, diameter, removedIds = []) {
  if (!route.found) return { found: false, path: [], length: null, clearance: null };
  const clearance = pathClearance(scene, route.path, { removedIds });
  if (clearance + geometryEpsilon < diameter / 2) {
    throwIssues('INTERNAL_WITNESS_INVALID', [{ path: 'path', message: '路线未通过独立的精确净空核验。' }]);
  }
  return { found: true, path: route.path.map(({ x, y }) => ({ x, y })), length: route.length, clearance };
}

export function analyzeSpace(scene, options = {}) {
  const issues = validateScene(scene);
  if (!isRecord(options)) {
    issues.push({ path: 'options', message: '选项必须是对象。' });
  }
  const diameter = isRecord(options) && options.diameter !== undefined ? options.diameter : 0.85;
  const cellSize = isRecord(options) && options.cellSize !== undefined ? options.cellSize : 0.1;
  if (!Number.isFinite(diameter) || diameter < 0.3 || diameter > 1.8) {
    issues.push({ path: 'diameter', message: '圆形通行包络直径必须是 0.3 到 1.8 米之间的有限数值。' });
  }
  if (!Number.isFinite(cellSize) || cellSize < 0.05 || cellSize > 0.4) {
    issues.push({ path: 'cellSize', message: '网格间距必须是 0.05 到 0.4 米之间的有限数值。' });
  }
  if (issues.length > 0) throwIssues('INVALID_INPUT', issues);

  const columns = coordinateCount(scene.room.width, cellSize);
  const rows = coordinateCount(scene.room.height, cellSize);
  const nodeCount = columns * rows;
  if (nodeCount > maximumGridNodes) {
    throwIssues('GRID_BUDGET_EXCEEDED', [{
      path: 'cellSize',
      message: `${columns} × ${rows} = ${nodeCount} 个格点，超过 ${maximumGridNodes} 个节点上限；不会自动降低分辨率。`
    }]);
  }

  const movableObjects = scene.objects.filter((object) => object.movable)
    .sort((first, second) => (first.id < second.id ? -1 : first.id > second.id ? 1 : 0));
  const radius = diameter / 2;
  const graph = buildGraph(scene, radius, cellSize, columns, rows, nodeCount);
  let subsetsEvaluated = 0;
  let originalRoute = null;
  let winningRoute = null;
  let winningIds = null;
  let minimalRemovalCount = null;
  for (let count = 0; count <= movableObjects.length; count += 1) {
    let bestRoute = null;
    let bestIds = null;
    combinations(movableObjects, count, (subset) => {
      const removedMask = subset.reduce((mask, object) => (
        mask | (1 << scene.objects.indexOf(object))
      ), 0);
      const route = findShortestPath(scene, graph, radius, removedMask);
      subsetsEvaluated += 1;
      if (count === 0) originalRoute = route;
      if (!route.found) return;
      const ids = subset.map((object) => object.id);
      const tieTolerance = 8 * Number.EPSILON * Math.max(1, route.length, bestRoute?.length ?? 0);
      if (!bestRoute || route.length < bestRoute.length - tieTolerance
        || (Math.abs(route.length - bestRoute.length) <= tieTolerance
          && compareIdLists(ids, bestIds) < 0)) {
        bestRoute = route;
        bestIds = ids;
      }
    });
    if (bestRoute) {
      minimalRemovalCount = count;
      winningRoute = bestRoute;
      winningIds = bestIds;
      break;
    }
  }

  const original = resultForPath(scene, originalRoute, diameter);
  const proposal = winningRoute
    ? { ...resultForPath(scene, winningRoute, diameter, winningIds), removedIds: winningIds }
    : { found: false, path: [], length: null, clearance: null, removedIds: [] };
  const status = minimalRemovalCount === null
    ? 'unresolved' : minimalRemovalCount === 0 ? 'open' : 'repairable';
  const explanation = status === 'open'
    ? '当前布局存在满足圆形包络直径与房间边界净空要求的网格路线；无需移出物体。'
    : status === 'repairable'
      ? `在本次有限网格与精确整段碰撞检查下，至少移出 ${minimalRemovalCount} 件可移动物体后存在路线；建议路线为图上较短的可行路线。`
      : '在已检查的网格、圆形包络与全部允许移出组合中没有可行路线；这不证明连续空间中不存在路线。';
  return {
    status,
    diameter,
    cellSize,
    original,
    proposal,
    minimalRemovalCount,
    subsetsEvaluated,
    nodeCount,
    explanation,
    limitations: [
      '正向路线证据仅针对包含房间边界点的有限格点与端点连接图；不能证明连续平面上的路线全局最短或不存在。',
      '圆形包络直径只是平面尺度假设；不评估法规、轮椅通行、坡度、旋转空间或门扇摆动。',
      '矩形物体为静态轴对齐占地；提案按临时移出房间处理可移动物体，不模拟移动、搬运或临时存放过程。',
      `端点会连接至距离不超过 ${2 * Math.SQRT2 * cellSize} 米的所有格点，并另检查起点到终点的直连边；不会将端点吸附到单一格点。`,
      `接触判定允许 ${geometryEpsilon} 米的浮点容差；结果只描述输入假设下的平面几何，不是安全或工程结论。`
    ]
  };
}
