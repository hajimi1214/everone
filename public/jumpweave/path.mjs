export function parseManualPath(source) {
  if (typeof source !== 'string' || source.length > 200000) throw new TypeError('针迹路径文本过长或无效。');
  const tokens = source.match(/[ML]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  if (source.replace(/[ML]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g, '').replace(/[\s,]/g, '') || tokens[0] !== 'M') throw new TypeError('仅接受一段绝对 M/L 手工针迹，不展开曲线、变换或闭合命令。');
  const points = [];
  let offset = 1;
  while (offset < tokens.length) {
    if (tokens[offset] === 'L' && points.length) offset += 1;
    const point = [Number(tokens[offset]), Number(tokens[offset + 1])];
    if (offset + 1 >= tokens.length || !point.every(value => Number.isFinite(value) && Math.abs(value) <= 1e5)) throw new TypeError('每个针迹需要一对有限坐标，绝对值不超过 100000。');
    points.push(point);
    offset += 2;
    if (points.length > 2000) throw new RangeError('每块最多保留 2000 个针迹点。');
  }
  if (points.length < 2) throw new RangeError('每块至少两个针迹点。');
  return points;
}

export function svgDimensions(attributes) {
  const physical = name => {
    const match = /^\s*(\d+(?:\.\d+)?|\.\d+)mm\s*$/.exec(attributes[name] ?? '');
    const value = match ? Number(match[1]) : NaN;
    if (!Number.isFinite(value) || value <= 0 || value > 5000) throw new TypeError('SVG 必须明确以 mm 标出正的宽高，且不超过 5000 mm。');
    return value;
  };
  const widthMm = physical('width');
  const heightMm = physical('height');
  const viewBox = (attributes.viewBox ?? '').trim().split(/[\s,]+/).map(Number);
  if (viewBox.length !== 4 || !viewBox.every(Number.isFinite) || viewBox[2] <= 0 || viewBox[3] <= 0 || viewBox.some(value => Math.abs(value) > 1e5)) throw new TypeError('需要有限、正宽高的 viewBox。');
  return { widthMm, heightMm, viewBox };
}

export function physicalPoints(points, dimensions) {
  const [left, top, width, height] = dimensions.viewBox;
  return points.map(([east, south]) => {
    const point = [(east - left) * dimensions.widthMm / width, (south - top) * dimensions.heightMm / height];
    if (point[0] < 0 || point[0] > dimensions.widthMm || point[1] < 0 || point[1] > dimensions.heightMm) throw new RangeError('本子集只接受画幅内的针迹点，不借裁切隐藏点。');
    return point;
  });
}
