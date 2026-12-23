import { analyzeSpace, pathClearance, segmentRectangleDistance, validateScene } from './engine.mjs';

const epsilon = 1e-9;
const maxNodes = 45_000;
const maxStates = 12_000;
const maxVisitedNodes = 1_200_000;
const beamWidth = 12;
const directions = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];

function fail(issues) {
  const error = new Error(issues.map((issue) => issue.path + ': ' + issue.message).join('\n'));
  error.code = 'INVALID_INPUT';
  error.issues = issues;
  throw error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function bounds(object) {
  return { left: object.x - object.width / 2, right: object.x + object.width / 2,
    top: object.y - object.height / 2, bottom: object.y + object.height / 2 };
}

function overlaps(first, second) {
  const a = bounds(first);
  const b = bounds(second);
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > epsilon
    && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > epsilon;
}

function clearMove(scene, mover, path) {
  const xHalf = mover.width / 2;
  const yHalf = mover.height / 2;
  for (const point of path) {
    if (point.x < xHalf - epsilon || point.x > scene.room.width - xHalf + epsilon
      || point.y < yHalf - epsilon || point.y > scene.room.height - yHalf + epsilon) return false;
  }
  const obstacles = scene.objects.filter((other) => other.id !== mover.id).map((other) => ({
    x: other.x, y: other.y, width: other.width + mover.width - 2 * epsilon,
    height: other.height + mover.height - 2 * epsilon
  }));
  for (let index = 1; index < path.length; index += 1) {
    for (const obstacle of obstacles) {
      if (segmentRectangleDistance(path[index - 1], path[index], obstacle) === 0) return false;
    }
  }
  return true;
}

export function translationIsClear(scene, objectId, path) {
  const issues = validateScene(scene);
  const mover = isRecord(scene) && Array.isArray(scene.objects)
    ? scene.objects.find((object) => object && object.id === objectId) : null;
  if (!mover || mover.movable !== true) issues.push({ path: 'objectId', message: '只能检查已存在的可移动物件。' });
  if (!Array.isArray(path) || path.length === 0) {
    issues.push({ path: 'path', message: '平移路线至少包含一个坐标点。' });
  } else {
    path.forEach((point, index) => {
      if (!isRecord(point) || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        issues.push({ path: 'path[' + index + ']', message: '坐标必须为有限米数。' });
      }
    });
    if (mover && path.length > 0 && isRecord(path[0])
      && (Math.abs(path[0].x - mover.x) > epsilon || Math.abs(path[0].y - mover.y) > epsilon)) {
      issues.push({ path: 'path[0]', message: '平移路线必须从物件当前中心开始。' });
    }
  }
  if (issues.length) fail(issues);
  return clearMove(scene, mover, path);
}

function axis(min, max, spacing) {
  const intervals = Math.floor((max - min) / spacing + 4 * Number.EPSILON * Math.max(1, max / spacing));
  const values = Array.from({ length: intervals + 1 }, (_unused, index) => Number((min + index * spacing).toFixed(9)));
  if (values.length === 0 || max - values.at(-1) > epsilon) values.push(max);
  return values;
}

function push(heap, item) {
  let index = heap.length;
  heap.push(item);
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (heap[parent].distance <= item.distance) break;
    heap[index] = heap[parent];
    index = parent;
  }
  heap[index] = item;
}

function pop(heap) {
  const first = heap[0];
  const last = heap.pop();
  if (heap.length) {
    let index = 0;
    while (index * 2 + 1 < heap.length) {
      let child = index * 2 + 1;
      if (child + 1 < heap.length && heap[child + 1].distance < heap[child].distance) child += 1;
      if (last.distance <= heap[child].distance) break;
      heap[index] = heap[child];
      index = child;
    }
    heap[index] = last;
  }
  return first;
}

function candidateMoves(scene, mover, humanPath, diameter, spacing, nodeBudget) {
  const xs = axis(mover.width / 2, scene.room.width - mover.width / 2, spacing);
  const ys = axis(mover.height / 2, scene.room.height - mover.height / 2, spacing);
  const count = xs.length * ys.length;
  if (count > nodeBudget) return { moves: [], nodeCount: count, overBudget: true };
  const point = (index) => ({ x: xs[index % xs.length], y: ys[Math.floor(index / xs.length)] });
  const distance = new Float64Array(count);
  distance.fill(Infinity);
  const parent = new Int32Array(count);
  parent.fill(-2);
  const heap = [];
  const origin = { x: mover.x, y: mover.y };
  const maxAttach = 2 * Math.SQRT2 * spacing + epsilon;
  for (let index = 0; index < count; index += 1) {
    const next = point(index);
    const length = Math.hypot(next.x - origin.x, next.y - origin.y);
    if (length > maxAttach || !clearMove(scene, mover, [origin, next])) continue;
    distance[index] = length;
    parent[index] = -1;
    push(heap, { index, distance: length });
  }
  while (heap.length) {
    const current = pop(heap);
    if (current.distance !== distance[current.index]) continue;
    const xIndex = current.index % xs.length;
    const yIndex = Math.floor(current.index / xs.length);
    const start = point(current.index);
    for (const [dx, dy] of directions) {
      const nx = xIndex + dx;
      const ny = yIndex + dy;
      if (nx < 0 || nx >= xs.length || ny < 0 || ny >= ys.length) continue;
      const index = ny * xs.length + nx;
      const end = point(index);
      const nextDistance = current.distance + Math.hypot(end.x - start.x, end.y - start.y);
      if (nextDistance >= distance[index] || !clearMove(scene, mover, [start, end])) continue;
      distance[index] = nextDistance;
      parent[index] = current.index;
      push(heap, { index, distance: nextDistance });
    }
  }
  const viable = [];
  for (let index = 0; index < count; index += 1) {
    if (!Number.isFinite(distance[index])) continue;
    const destination = point(index);
    let routeClear = true;
    for (let routeIndex = 1; routeIndex < humanPath.length; routeIndex += 1) {
      if (segmentRectangleDistance(humanPath[routeIndex - 1], humanPath[routeIndex],
        { ...mover, x: destination.x, y: destination.y }) + epsilon < diameter / 2) {
        routeClear = false;
        break;
      }
    }
    if (!routeClear) continue;
    const path = [];
    for (let cursor = index; cursor >= 0; cursor = parent[cursor]) path.push(point(cursor));
    path.reverse();
    path.unshift(origin);
    const compact = path.filter((item, pathIndex) => pathIndex === 0
      || item.x !== path[pathIndex - 1].x || item.y !== path[pathIndex - 1].y);
    viable.push({ destination, path: compact, length: distance[index] });
  }
  viable.sort((a, b) => a.length - b.length || a.destination.y - b.destination.y || a.destination.x - b.destination.x);
  const moves = [];
  const regions = new Set();
  for (const candidate of viable) {
    const key = Math.round(candidate.destination.x / (spacing * 4)) + ':'
      + Math.round(candidate.destination.y / (spacing * 4));
    if (regions.has(key)) continue;
    regions.add(key);
    moves.push(candidate);
    if (moves.length === 16) break;
  }
  return { moves, nodeCount: count, overBudget: false };
}

function getRoute(scene, candidate, diameter, removedIds) {
  if (!candidate || candidate.found !== true || !Array.isArray(candidate.path) || !candidate.path.length
    || candidate.path[0].x !== scene.start.x || candidate.path[0].y !== scene.start.y
    || candidate.path.at(-1).x !== scene.goal.x || candidate.path.at(-1).y !== scene.goal.y) return null;
  const clearance = pathClearance(scene, candidate.path, { removedIds });
  if (clearance + epsilon < diameter / 2) return null;
  let length = 0;
  for (let index = 1; index < candidate.path.length; index += 1) {
    length += Math.hypot(candidate.path[index].x - candidate.path[index - 1].x,
      candidate.path[index].y - candidate.path[index - 1].y);
  }
  return { found: true, path: candidate.path.map((item) => ({ x: item.x, y: item.y })), length, clearance };
}

function empty(status, explanation, diameter, placementStep, exploredStates = 0) {
  return { status, explanation, steps: [], scene: null, route: null, totalDistance: null,
    exploredStates, diameter, placementStep, limitations: [] };
}

export function rearrangeSpace(scene, options = {}) {
  const issues = validateScene(scene);
  if (!isRecord(options)) issues.push({ path: 'options', message: '选项必须是对象。' });
  const diameter = isRecord(options) && options.diameter !== undefined ? options.diameter : 0.85;
  const cellSize = isRecord(options) && options.cellSize !== undefined ? options.cellSize : 0.1;
  const placementStep = isRecord(options) && options.placementStep !== undefined ? options.placementStep : 0.1;
  if (!Number.isFinite(diameter) || diameter < 0.3 || diameter > 1.8) {
    issues.push({ path: 'diameter', message: '通行包络直径必须在 0.3 到 1.8 米之间。' });
  }
  if (!Number.isFinite(cellSize) || cellSize < 0.05 || cellSize > 0.4) {
    issues.push({ path: 'cellSize', message: '路线网格必须在 0.05 到 0.4 米之间。' });
  }
  if (!Number.isFinite(placementStep) || placementStep < 0.05 || placementStep > 0.4) {
    issues.push({ path: 'placementStep', message: '摆放网格必须在 0.05 到 0.4 米之间。' });
  }
  if (issues.length) fail(issues);
  const original = structuredClone(scene);
  if (scene.objects.some((object, index) => scene.objects.slice(index + 1).some((other) => overlaps(object, other)))) {
    return empty('unsupported', '输入物件已有矩形重叠；本实验不推测堆叠物件的起始搬运动作。', diameter, placementStep);
  }
  const analysis = options.analysis === undefined ? analyzeSpace(scene, { diameter, cellSize }) : options.analysis;
  const proposal = analysis && analysis.proposal;
  if (!isRecord(proposal) || !Array.isArray(proposal.removedIds)) {
    fail([{ path: 'analysis', message: '需要有效的移出提案与物件 ID 清单。' }]);
  }
  if (!proposal.found) return empty('not-found', '当前分析没有找到可保留的正向人行路线见证。', diameter, placementStep);
  if (!proposal.removedIds.length) {
    const route = getRoute(scene, proposal, diameter, []);
    if (!route) fail([{ path: 'analysis.proposal.path', message: '已有路线未通过圆盘净空复核。' }]);
    return { ...empty('already-open', '原布局已有符合当前圆盘尺度的路线，不需要重摆。', diameter, placementStep),
      scene: original, route, totalDistance: 0 };
  }
  if (proposal.removedIds.length > 3) {
    return empty('unsupported', '室内重摆最多探索三件物体；本次提案超过此范围。', diameter, placementStep);
  }
  const selected = new Set();
  for (const id of proposal.removedIds) {
    const object = scene.objects.find((item) => item.id === id);
    if (!object || !object.movable || selected.has(id)) {
      fail([{ path: 'analysis.proposal.removedIds', message: '提案只能含互不重复的可移动物件 ID。' }]);
    }
    selected.add(id);
  }
  const route = getRoute(scene, proposal, diameter, proposal.removedIds);
  if (!route) fail([{ path: 'analysis.proposal.path', message: '提案路线未通过圆盘净空复核。' }]);
  const ids = [...selected].sort();
  const perSearchNodes = Math.floor(maxNodes / ids.length);
  let exploredStates = 0;
  let visitedGridNodes = 0;
  let reachedBudget = false;
  let frontier = [{ scene: original, steps: [], remaining: ids, totalDistance: 0 }];
  for (let depth = 0; depth < ids.length && frontier.length; depth += 1) {
    const nextStates = [];
    for (const state of frontier) {
      for (const objectId of state.remaining) {
        const mover = state.scene.objects.find((object) => object.id === objectId);
        const search = candidateMoves(state.scene, mover, route.path, diameter, placementStep, perSearchNodes);
        if (search.overBudget) {
          reachedBudget = true;
          continue;
        }
        if (visitedGridNodes + search.nodeCount > maxVisitedNodes) {
          reachedBudget = true;
          continue;
        }
        visitedGridNodes += search.nodeCount;
        for (const candidate of search.moves) {
          exploredStates += 1;
          if (exploredStates > maxStates) {
            reachedBudget = true;
            break;
          }
          const next = structuredClone(state.scene);
          const moved = next.objects.find((object) => object.id === objectId);
          const from = { x: moved.x, y: moved.y };
          moved.x = candidate.destination.x;
          moved.y = candidate.destination.y;
          nextStates.push({ scene: next, remaining: state.remaining.filter((id) => id !== objectId),
            steps: [...state.steps, { id: objectId, from, to: { ...candidate.destination },
              path: candidate.path.map((item) => ({ ...item })), length: candidate.length }],
            totalDistance: state.totalDistance + candidate.length });
        }
        if (reachedBudget && exploredStates > maxStates) break;
      }
      if (reachedBudget && exploredStates > maxStates) break;
    }
    nextStates.sort((a, b) => a.totalDistance - b.totalDistance
      || a.steps.map((step) => step.id + ':' + step.to.y + ':' + step.to.x).join('|')
        .localeCompare(b.steps.map((step) => step.id + ':' + step.to.y + ':' + step.to.x).join('|')));
    const unique = new Map();
    for (const state of nextStates) {
      const key = state.scene.objects.filter((object) => selected.has(object.id))
        .map((object) => object.id + ':' + object.x.toFixed(6) + ':' + object.y.toFixed(6)).join('|');
      if (unique.has(key)) continue;
      unique.set(key, state);
      if (unique.size >= beamWidth) break;
    }
    frontier = [...unique.values()];
  }
  const winner = frontier.find((state) => state.remaining.length === 0
    && pathClearance(state.scene, route.path) + epsilon >= diameter / 2);
  const limitations = [
    '物件是不旋转的轴对齐矩形；检查顺序平移的扫掠净空，不模拟搬运者、抓握、抬升或搬运过程。',
    '每件暂移物件仍留在输入房间；其最终矩形必须避开选定人行路线。',
    '摆放和物件移动使用 ' + placementStep + ' 米有限图；保留的人行路线来自 ' + cellSize + ' 米有限路线图。',
    '最多三件、十六个差异候选点与宽度十二的搜索束；未找到方案不证明室内连续空间无解。',
    '圆盘和矩形都只是输入的平面假设，不是无障碍、安全、疏散或工程评估。'
  ];
  if (!winner) {
    const message = reachedBudget
      ? '摆放图节点或搜索状态达到预算上限，当前有限搜索未能给出完整室内重摆方案。'
      : '当前有限摆放图与宽度十二的搜索束内未找到可保留通路的室内重摆方案。';
    return { ...empty('not-found', message + '这不证明其他摆法无解。', diameter, placementStep, exploredStates), limitations };
  }
  let replay = structuredClone(original);
  for (const step of winner.steps) {
    if (!translationIsClear(replay, step.id, step.path)) {
      fail([{ path: 'steps', message: '平移见证未通过独立扫掠净空复核。' }]);
    }
    const moved = replay.objects.find((object) => object.id === step.id);
    moved.x = step.to.x;
    moved.y = step.to.y;
  }
  const finalRoute = getRoute(winner.scene, { found: true, path: route.path }, diameter, []);
  if (!finalRoute) fail([{ path: 'route', message: '最终摆放没有保留人行路线净空。' }]);
  return { status: 'rearranged',
    explanation: '在 ' + winner.steps.length + ' 次室内平移后，为 ' + diameter
      + ' 米圆盘保留一条有限格点路线；这是受限搜索中的一个方案，不是全局最短。',
    steps: winner.steps, scene: winner.scene, route: finalRoute, totalDistance: winner.totalDistance,
    exploredStates, visitedGridNodes, diameter, placementStep, limitations };
}
