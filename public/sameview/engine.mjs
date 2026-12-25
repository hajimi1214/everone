export const LIMITS = Object.freeze({
  maxStrokes: 48,
  maxPointsPerStroke: 512,
  maxTotalPoints: 2048,
  coordinate: 3,
  minimumDepth: 0.5,
  maximumDepth: 8,
  maximumBaseline: 1.45
});

function require(condition, message) {
  if (!condition) throw new TypeError(message);
}

export function makeDemoScene() {
  return {
    schemaVersion: 1,
    cameraBaseline: 1.3,
    strokes: [
      { points: [{ u: -0.9, v: -0.4, depth: 0.55 }, { u: 0.9, v: 0.4, depth: 0.55 }] },
      { points: [{ u: -0.9, v: 0.4, depth: 8 }, { u: 0.9, v: -0.4, depth: 8 }] }
    ]
  };
}

export function validateScene(input) {
  require(input && typeof input === 'object' && !Array.isArray(input), '场景必须是 JSON 对象。');
  require(input.schemaVersion === 1, '只支持同景场景版本 1。');
  require(Number.isFinite(input.cameraBaseline) && input.cameraBaseline >= 0 && input.cameraBaseline <= LIMITS.maximumBaseline, '相机侧移必须在 0 到 ' + LIMITS.maximumBaseline + ' 之间。');
  require(Array.isArray(input.strokes) && input.strokes.length <= LIMITS.maxStrokes, '线段组数量不能超过 ' + LIMITS.maxStrokes + '。');
  let totalPoints = 0;
  const strokes = input.strokes.map((stroke, strokeIndex) => {
    require(stroke && typeof stroke === 'object' && Array.isArray(stroke.points), '第 ' + (strokeIndex + 1) + ' 组缺少顶点。');
    require(stroke.points.length > 0 && stroke.points.length <= LIMITS.maxPointsPerStroke, '第 ' + (strokeIndex + 1) + ' 组顶点数超出范围。');
    totalPoints += stroke.points.length;
    const points = stroke.points.map((point, pointIndex) => {
      require(point && typeof point === 'object', '第 ' + (strokeIndex + 1) + ' 组的第 ' + (pointIndex + 1) + ' 个顶点无效。');
      require(Number.isFinite(point.u) && Number.isFinite(point.v), '第 ' + (strokeIndex + 1) + ' 组的第 ' + (pointIndex + 1) + ' 个投影坐标必须是有限数。');
      require(Math.abs(point.u) <= LIMITS.coordinate && Math.abs(point.v) <= LIMITS.coordinate, '第 ' + (strokeIndex + 1) + ' 组的第 ' + (pointIndex + 1) + ' 个投影坐标超出边界。');
      require(Number.isFinite(point.depth) && point.depth >= LIMITS.minimumDepth && point.depth <= LIMITS.maximumDepth, '第 ' + (strokeIndex + 1) + ' 组的第 ' + (pointIndex + 1) + ' 个深度必须在 ' + LIMITS.minimumDepth + ' 到 ' + LIMITS.maximumDepth + ' 之间。');
      return { u: point.u, v: point.v, depth: point.depth };
    });
    return { points };
  });
  require(totalPoints <= LIMITS.maxTotalPoints, '顶点总数不能超过 ' + LIMITS.maxTotalPoints + '。');
  return { schemaVersion: 1, cameraBaseline: input.cameraBaseline, strokes };
}

export function projectPoint(point, cameraX = 0) {
  require(point && Number.isFinite(point.u) && Number.isFinite(point.v) && Number.isFinite(point.depth), '顶点必须有有限的投影坐标和深度。');
  require(point.depth >= LIMITS.minimumDepth && point.depth <= LIMITS.maximumDepth, '顶点深度超出可用范围。');
  require(Number.isFinite(cameraX) && Math.abs(cameraX) <= LIMITS.maximumBaseline, '相机侧移超出可用范围。');
  const worldX = point.u * point.depth;
  const worldY = point.v * point.depth;
  const worldZ = point.depth;
  return { u: (worldX - cameraX) / worldZ, v: worldY / worldZ };
}

export function projectScene(scene, cameraX = scene?.cameraBaseline) {
  const valid = validateScene(scene);
  require(Number.isFinite(cameraX) && cameraX >= 0 && cameraX <= LIMITS.maximumBaseline, '相机侧移超出可用范围。');
  return valid.strokes.map(stroke => stroke.points.map(point => {
    const projection = projectPoint(point, cameraX);
    return { u: projection.u, v: projection.v, depth: point.depth };
  }));
}

export function anchorDeviation(scene) {
  const valid = validateScene(scene);
  let maximum = 0;
  let pointCount = 0;
  for (const stroke of valid.strokes) {
    for (const point of stroke.points) {
      const projected = projectPoint(point, 0);
      maximum = Math.max(maximum, Math.hypot(projected.u - point.u, projected.v - point.v));
      pointCount += 1;
    }
  }
  return { maximum, pointCount };
}

export function meanParallax(scene) {
  const valid = validateScene(scene);
  const values = valid.strokes.flatMap(stroke => stroke.points.map(point => Math.abs(projectPoint(point, valid.cameraBaseline).u - point.u)));
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function cloneScene(scene) {
  return structuredClone(validateScene(scene));
}
