import { LIMITS, projectPoint, validateScene } from './engine.mjs';

const maximumProfilePoints = 256;
const endpointTolerance = 1e-8;
const depthBoundaryRelativeTolerance = 8 * Number.EPSILON;

export function cloneProfileDraft(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || input.format !== 'everone-sameview-profiles' || input.schemaVersion !== 1) {
    throw new TypeError('文件必须是版本 1 的同景双图草稿。');
  }
  if (!Number.isFinite(input.baseline) || input.baseline <= 0 || input.baseline > LIMITS.maximumBaseline) {
    throw new RangeError('草稿基线必须大于 0 且不超过 ' + LIMITS.maximumBaseline + '。');
  }
  const copyPoints = (points, label) => {
    if (!Array.isArray(points) || points.length < 2 || points.length > maximumProfilePoints) {
      throw new TypeError(label + '必须包含 2 到 ' + maximumProfilePoints + ' 个投影点。');
    }
    return Array.from({ length: points.length }, (_unused, index) => {
      const point = Object.hasOwn(points, index) ? points[index] : null;
      if (!point || typeof point !== 'object' || Array.isArray(point)
        || !Number.isFinite(point.u) || !Number.isFinite(point.v)) {
        throw new TypeError(label + '第 ' + (index + 1) + ' 个点的 u、v 必须是有限数值，不能缺失。');
      }
      if (Math.abs(point.u) > LIMITS.coordinate || Math.abs(point.v) > LIMITS.coordinate) {
        throw new RangeError(label + '第 ' + (index + 1) + ' 个点超出坐标范围：|u|、|v| 均不能超过 ' + LIMITS.coordinate + '。');
      }
      return { u: point.u, v: point.v };
    });
  };
  return {
    format: 'everone-sameview-profiles',
    schemaVersion: 1,
    baseline: input.baseline,
    anchorPoints: copyPoints(input.anchorPoints, '前视折线'),
    sidePoints: copyPoints(input.sidePoints, '侧视折线')
  };
}

function normalizeProfile(source, label) {
  if (!Array.isArray(source) || source.length < 2 || source.length > maximumProfilePoints) {
    throw new TypeError(label + '必须包含 2 到 ' + maximumProfilePoints + ' 个投影点。');
  }
  const points = [];
  let direction = 0;
  for (let index = 0; index < source.length; index += 1) {
    const point = Object.hasOwn(source, index) ? source[index] : null;
    if (!point || typeof point !== 'object' || Array.isArray(point)
      || !Number.isFinite(point.u) || !Number.isFinite(point.v)) {
      throw new TypeError(label + '第 ' + (index + 1) + ' 个点的 u、v 必须是有限数值，不能缺失。');
    }
    if (Math.abs(point.u) > LIMITS.coordinate || Math.abs(point.v) > LIMITS.coordinate) {
      throw new RangeError(label + '第 ' + (index + 1) + ' 个点（y=' + point.v
        + '）超出坐标范围：|u|、|v| 均不能超过 ' + LIMITS.coordinate + '。');
    }
    if (index > 0) {
      const step = Math.sign(point.v - points[index - 1].v);
      if (step === 0 || (direction !== 0 && step !== direction)) {
        throw new RangeError(label + '在 y=' + point.v + ' 处重复或回头；v 必须全程严格单调。');
      }
      direction = step;
    }
    points.push({ u: point.u, v: point.v });
  }
  return direction < 0 ? points.reverse() : points;
}

function alignEndpoints(anchor, side) {
  let maximumAdjustment = 0;
  for (const [anchorIndex, sideIndex] of [[0, 0], [anchor.length - 1, side.length - 1]]) {
    const adjustment = Math.abs(anchor[anchorIndex].v - side[sideIndex].v);
    if (adjustment > endpointTolerance) {
      throw new RangeError('两条折线的 y 端点必须一致（容差 ' + endpointTolerance
        + '）：前视 y=' + anchor[anchorIndex].v + '，侧视 y=' + side[sideIndex].v
        + '；不能裁剪或缩放范围。');
    }
    maximumAdjustment = Math.max(maximumAdjustment, adjustment);
  }
  side[0].v = anchor[0].v;
  side[side.length - 1].v = anchor[anchor.length - 1].v;
  for (let index = 1; index < side.length; index += 1) {
    if (side[index].v <= side[index - 1].v) {
      throw new RangeError('侧视端点对齐后在 y=' + side[index].v
        + ' 处不再严格递增；不能吞掉短线段，请明确修正输入端点。');
    }
  }
  return maximumAdjustment;
}

function mergeHeights(anchor, side) {
  const heights = [];
  let anchorIndex = 0;
  let sideIndex = 0;
  while (anchorIndex < anchor.length || sideIndex < side.length) {
    const anchorHeight = anchor[anchorIndex]?.v ?? Infinity;
    const sideHeight = side[sideIndex]?.v ?? Infinity;
    const height = Math.min(anchorHeight, sideHeight);
    heights.push(height);
    if (anchorHeight === height) anchorIndex += 1;
    if (sideHeight === height) sideIndex += 1;
  }
  return heights;
}

function profileSampler(points) {
  let index = 0;
  return (height) => {
    while (index < points.length - 2 && height > points[index + 1].v) index += 1;
    const first = points[index];
    const second = points[index + 1];
    if (height === first.v) return first.u;
    if (height === second.v) return second.u;
    const fraction = (height - first.v) / (second.v - first.v);
    return fraction <= 0.5 ? first.u + (second.u - first.u) * fraction
      : second.u + (first.u - second.u) * ((second.v - height) / (second.v - first.v));
  };
}

function checkedDepth(baseline, disparity, height) {
  const minimumDisparity = baseline / LIMITS.maximumDepth;
  const maximumDisparity = baseline / LIMITS.minimumDepth;
  const depth = baseline / disparity;
  if (disparity > 0 && Number.isFinite(depth)) {
    if (depth >= LIMITS.minimumDepth && depth <= LIMITS.maximumDepth) return { depth, adjustment: 0 };
    const boundary = depth < LIMITS.minimumDepth ? LIMITS.minimumDepth : LIMITS.maximumDepth;
    const adjustment = Math.abs(depth - boundary);
    if (adjustment <= depthBoundaryRelativeTolerance * boundary) return { depth: boundary, adjustment };
  }
  throw new RangeError('y=' + height + ' 处视差 u−sideU=' + disparity
    + ' 不可行；允许视差区间为 [' + minimumDisparity + ', ' + maximumDisparity
    + ']，对应深度 [' + LIMITS.minimumDepth + ', ' + LIMITS.maximumDepth
    + ']。仅容许深度边界 ' + depthBoundaryRelativeTolerance + ' 的相对浮点误差，不能夹紧显著越界输入。');
}

export function triangulateProfiles(anchorPoints, sidePoints, baseline) {
  if (!Number.isFinite(baseline) || baseline <= 0 || baseline > LIMITS.maximumBaseline) {
    throw new RangeError('相机基线必须是大于 0 且不超过 ' + LIMITS.maximumBaseline + ' 的有限数值。');
  }
  const anchor = normalizeProfile(anchorPoints, '前视折线');
  const side = normalizeProfile(sidePoints, '侧视折线');
  const maximumSideEndpointAdjustment = alignEndpoints(anchor, side);
  const heights = mergeHeights(anchor, side);
  const anchorAt = profileSampler(anchor);
  const sideAt = profileSampler(side);
  const stats = {
    pointCount: heights.length, minDepth: Infinity, maxDepth: -Infinity,
    maximumAnchorError: 0, maximumSideError: 0, maximumSideEndpointAdjustment,
    depthBoundaryRelativeTolerance, depthBoundaryAdjustments: 0, maximumDepthBoundaryAdjustment: 0
  };
  const points = heights.map((height) => {
    const anchorU = anchorAt(height);
    const sideU = sideAt(height);
    const { depth, adjustment } = checkedDepth(baseline, anchorU - sideU, height);
    const point = { u: anchorU, v: height, depth };
    const anchorProjection = projectPoint(point, 0);
    const sideProjection = projectPoint(point, baseline);
    stats.minDepth = Math.min(stats.minDepth, depth);
    stats.maxDepth = Math.max(stats.maxDepth, depth);
    stats.maximumAnchorError = Math.max(stats.maximumAnchorError,
      Math.hypot(anchorProjection.u - anchorU, anchorProjection.v - height));
    stats.maximumSideError = Math.max(stats.maximumSideError,
      Math.hypot(sideProjection.u - sideU, sideProjection.v - height));
    if (adjustment > 0) stats.depthBoundaryAdjustments += 1;
    stats.maximumDepthBoundaryAdjustment = Math.max(stats.maximumDepthBoundaryAdjustment, adjustment);
    return point;
  });
  const scene = validateScene({ schemaVersion: 1, cameraBaseline: baseline, strokes: [{ points }] });
  return { scene, stats };
}

export function buildProfileDemo() {
  return {
    anchorPoints: [-1.3, -0.975, -0.65, -0.325, 0, 0.325, 0.65, 0.975, 1.3]
      .map((height) => ({ u: 0.4 + 0.6 * Math.sin(Math.PI * height / 1.3), v: height })),
    sidePoints: [
      { u: -0.8, v: -1.3 }, { u: -1.1, v: -0.8 }, { u: -0.45, v: -0.2 },
      { u: -0.95, v: 0.3 }, { u: -0.6, v: 0.85 }, { u: -0.8, v: 1.3 }
    ],
    baseline: 1.3
  };
}
