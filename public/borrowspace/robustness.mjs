import { analyzeSpace, pathClearance, validateScene } from './engine.mjs';

const geometryEpsilon = 1e-9;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function throwIssues(issues) {
  const error = new Error(issues.map((issue) => issue.path + ': ' + issue.message).join('\n'));
  error.code = 'INVALID_INPUT';
  error.issues = issues;
  throw error;
}

function assertRoute(scene, candidate, diameter, removedIds) {
  if (!isRecord(candidate) || candidate.found !== true || !Array.isArray(candidate.path)
    || candidate.path.length === 0 || !Array.isArray(removedIds)) return null;
  if (candidate.path[0]?.x !== scene.start.x || candidate.path[0]?.y !== scene.start.y
    || candidate.path.at(-1)?.x !== scene.goal.x || candidate.path.at(-1)?.y !== scene.goal.y) return null;
  const clearance = pathClearance(scene, candidate.path, { removedIds });
  if (clearance + geometryEpsilon < diameter / 2) return null;
  let length = 0;
  for (let index = 1; index < candidate.path.length; index += 1) {
    const first = candidate.path[index - 1];
    const second = candidate.path[index];
    length += Math.hypot(second.x - first.x, second.y - first.y);
  }
  return {
    found: true,
    path: candidate.path.map((point) => ({ x: point.x, y: point.y })),
    length,
    clearance,
    removedIds: [...removedIds]
  };
}

function uncertainScene(scene, edgeTolerance) {
  if (edgeTolerance === 0) return structuredClone(scene);
  const result = structuredClone(scene);
  result.room = {
    width: scene.room.width - 2 * edgeTolerance,
    height: scene.room.height - 2 * edgeTolerance
  };
  result.start = { x: scene.start.x - edgeTolerance, y: scene.start.y - edgeTolerance };
  result.goal = { x: scene.goal.x - edgeTolerance, y: scene.goal.y - edgeTolerance };
  result.objects = [];
  for (const object of scene.objects) {
    const left = Math.max(0, object.x - object.width / 2 - 2 * edgeTolerance);
    const right = Math.min(result.room.width, object.x + object.width / 2);
    const top = Math.max(0, object.y - object.height / 2 - 2 * edgeTolerance);
    const bottom = Math.min(result.room.height, object.y + object.height / 2);
    if (right <= left || bottom <= top) continue;
    result.objects.push({
      ...object,
      x: (left + right) / 2,
      y: (top + bottom) / 2,
      width: right - left,
      height: bottom - top
    });
  }
  return result;
}

function validateAnalysis(scene, analysis, diameter) {
  const proposal = analysis?.proposal;
  if (!isRecord(proposal) || !Array.isArray(proposal.removedIds)) {
    throwIssues([{ path: 'analysis', message: '需要已有布局分析的移出提案。' }]);
  }
  if (!proposal.found) return { removalCount: null, route: null };
  const removed = new Set();
  for (const id of proposal.removedIds) {
    const object = scene.objects.find((item) => item.id === id);
    if (!object || object.movable !== true || removed.has(id)) {
      throwIssues([{ path: 'analysis.proposal.removedIds', message: '提案只能含互不重复的可移动物件 ID。' }]);
    }
    removed.add(id);
  }
  const route = assertRoute(scene, proposal, diameter, [...removed]);
  if (!route) throwIssues([{ path: 'analysis.proposal.path', message: '原布局路线未通过端点和圆盘净空复核。' }]);
  return { removalCount: removed.size, route };
}

function emptyResult(status, explanation, edgeTolerance, nominal = { removalCount: null, route: null }) {
  return {
    status,
    edgeTolerance,
    nominal: structuredClone(nominal),
    robust: { removalCount: null, route: null },
    explanation,
    limitations: [
      '每条房间边线和每条轴对齐矩形边线，都被独立假设可向任意方向偏移不超过该数值；使用的是其最坏情况并集。',
      '通路端点和圆形包络直径视为精确；不表示输入误差符合现实统计分布，也不估计任何概率。',
      '正路线逐段通过膨胀后几何检查，但只证明有限搜索图上的几何可行；有限图未找到不证明连续空间无路。',
      '不模拟家具旋转、人体行为、坡度、表面、门扇、真实测量或任何无障碍、工程和安全结论。'
    ]
  };
}

export function analyzeEdgeUncertainty(scene, options = {}) {
  const issues = validateScene(scene);
  if (!isRecord(options)) issues.push({ path: 'options', message: '选项必须是对象。' });
  const diameter = isRecord(options) && options.diameter !== undefined ? options.diameter : 0.85;
  const cellSize = isRecord(options) && options.cellSize !== undefined ? options.cellSize : 0.1;
  const edgeTolerance = isRecord(options) && options.edgeTolerance !== undefined ? options.edgeTolerance : 0.05;
  if (!Number.isFinite(diameter) || diameter < 0.3 || diameter > 1.8) {
    issues.push({ path: 'diameter', message: '圆形通行包络直径必须在 0.3 到 1.8 米之间。' });
  }
  if (!Number.isFinite(cellSize) || cellSize < 0.05 || cellSize > 0.4) {
    issues.push({ path: 'cellSize', message: '路线搜索网格必须在 0.05 到 0.4 米之间。' });
  }
  if (!Number.isFinite(edgeTolerance) || edgeTolerance < 0 || edgeTolerance > 0.5) {
    issues.push({ path: 'edgeTolerance', message: '每条几何边线的偏差必须在 0 到 0.5 米之间。' });
  }
  if (issues.length > 0) throwIssues(issues);
  const maximumSupportedTolerance = (Math.min(scene.room.width, scene.room.height) - 2) / 2;
  if (edgeTolerance > maximumSupportedTolerance) {
    return emptyResult('unsupported', '向内收缩后的保证房间小于当前几何模型支持的 2 米最小边长。', edgeTolerance);
  }
  let nominalAnalysis;
  try {
    nominalAnalysis = options.analysis === undefined
      ? analyzeSpace(scene, { diameter, cellSize }) : options.analysis;
  } catch (error) {
    if (error.code === 'GRID_BUDGET_EXCEEDED') {
      return emptyResult('unsupported', '原布局的有限路线图超出工作预算；不会自动降低分辨率。', edgeTolerance);
    }
    throw error;
  }
  const nominal = validateAnalysis(scene, nominalAnalysis, diameter);
  if (!nominal.route) {
    return emptyResult('no-baseline-route', '原布局提案没有正向路线见证；无法比较几何边线偏差。', edgeTolerance, nominal);
  }
  const perturbed = uncertainScene(scene, edgeTolerance);
  if ([perturbed.start, perturbed.goal].some((point) => point.x < 0 || point.y < 0
    || point.x > perturbed.room.width || point.y > perturbed.room.height)) {
    return emptyResult('grid-not-found', '指定端点落在向内收缩后的保证房间之外；当前圆盘没有满足最坏情况房界的路线。', edgeTolerance, nominal);
  }
  if (validateScene(perturbed).length > 0) {
    return emptyResult('unsupported', '最坏情况房间或边线包络无法表示为当前版本的矩形平面。', edgeTolerance, nominal);
  }
  let robustAnalysis;
  try {
    robustAnalysis = analyzeSpace(perturbed, { diameter, cellSize });
  } catch (error) {
    if (error.code === 'GRID_BUDGET_EXCEEDED' || error.code === 'INVALID_INPUT') {
      return emptyResult('unsupported', '收缩房间或鲁棒边线包络超出当前有限图几何模型的输入/工作预算。', edgeTolerance, nominal);
    }
    throw error;
  }
  const robust = validateAnalysis(perturbed, robustAnalysis, diameter);
  if (robust.route) {
    robust.route.path = robust.route.path.map((point, index, path) => {
      if (index === 0) return { ...scene.start };
      if (index === path.length - 1) return { ...scene.goal };
      return { x: point.x + edgeTolerance, y: point.y + edgeTolerance };
    });
  }
  const status = !robust.route ? 'grid-not-found'
    : robust.removalCount > nominal.removalCount ? 'extra-removals' : 'stable';
  const amount = edgeTolerance.toFixed(2) + ' m';
  const explanation = !robust.route
    ? '每条房界和矩形边线允许向任意方向独立偏差 ' + amount
      + ' 时，本次有限路线图未找到路线；这不证明连续空间无路。'
    : status === 'extra-removals'
      ? '在每条几何边线独立偏差 ' + amount + ' 的最坏情况边线包络内，图上仍找到路线，但移出物件数从 '
        + nominal.removalCount + ' 件增至 ' + robust.removalCount + ' 件。'
      : '在每条几何边线独立偏差 ' + amount + ' 的最坏情况边线包络内，图上仍找到路线，最少移出数不超过原提案的 '
        + nominal.removalCount + ' 件。';
  return {
    status,
    edgeTolerance,
    nominal: structuredClone(nominal),
    robust: structuredClone(robust),
    explanation,
    limitations: [
      '每条房间边线和每条轴对齐矩形边线，都被独立假设可向任意方向偏移不超过该数值；使用的是其最坏情况并集。',
      '通路端点和圆形包络直径视为精确；不表示输入误差符合现实统计分布，也不估计任何概率。',
      '正路线逐段通过膨胀后几何检查，但只证明有限搜索图上的几何可行；有限图未找到不证明连续空间无路。',
      '不模拟家具旋转、人体行为、坡度、表面、门扇、真实测量或任何无障碍、工程和安全结论。'
    ]
  };
}
