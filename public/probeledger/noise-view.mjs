const namespace = 'http://www.w3.org/2000/svg';

function add(parent, name, attributes, label = '') {
  const child = parent.ownerDocument.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attributes)) child.setAttribute(key, String(value));
  child.textContent = label;
  parent.append(child);
  return child;
}

function fractionText(value) {
  return value.numerator + '/' + value.denominator;
}

function normalized(value, halfWidth) {
  const widthNumerator = BigInt(halfWidth.numerator);
  if (widthNumerator === 0n) return 0;
  const numerator = BigInt(value.numerator) * BigInt(halfWidth.denominator);
  const denominator = BigInt(value.denominator) * widthNumerator;
  return Number(numerator * 1000000000000n / denominator) / 1e12;
}

export function renderNoiseRegion(svg, pair = null) {
  svg.replaceChildren();
  svg.setAttribute('viewBox', '0 0 480 360');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '单世界联合噪声域 N：虚线是同一边际矩形，着色区域是允许噪声集合，圆点和菱形是两套目标极值世界的噪声。坐标按各通道半宽归一化，不是概率或实际误差大小比较。');
  if (pair?.status !== 'ready' || !pair.noiseRegion?.length) {
    add(svg, 'text', { x: 28, y: 58, fill: '#b3c2ca', 'font-size': 14 }, '评估 pair 后，显示同一边际范围下的噪声形状。');
    return;
  }
  add(svg, 'title', {}, '单世界联合噪声域 N 与两套极值世界；不是两世界差分域 2N');
  const halfWidths = [pair.firstCandidate.exactError, pair.secondCandidate.exactError];
  const activeAxes = halfWidths.map(width => BigInt(width.numerator) !== 0n);
  const box = { left: 86, top: 34, size: 250 };
  const xFor = value => box.left + (value + 1) * box.size / 2;
  const yFor = value => box.top + (1 - value) * box.size / 2;
  const location = values => ({
    x: xFor(normalized(values[0].exact, halfWidths[0])),
    y: yFor(normalized(values[1].exact, halfWidths[1]))
  });
  for (const tick of [-1, 0, 1]) {
    add(svg, 'line', { x1: xFor(tick), x2: xFor(tick), y1: box.top, y2: box.top + box.size, stroke: tick === 0 ? '#637d8c' : '#294250' });
    add(svg, 'line', { x1: box.left, x2: box.left + box.size, y1: yFor(tick), y2: yFor(tick), stroke: tick === 0 ? '#637d8c' : '#294250' });
    add(svg, 'text', { x: xFor(tick), y: 303, fill: '#b3c2ca', 'font-size': 12, 'text-anchor': 'middle' }, String(tick));
    add(svg, 'text', { x: 73, y: yFor(tick) + 4, fill: '#b3c2ca', 'font-size': 12, 'text-anchor': 'end' }, String(tick));
  }
  add(svg, 'rect', {
    x: xFor(activeAxes[0] ? -1 : 0), y: yFor(activeAxes[1] ? 1 : 0),
    width: activeAxes[0] ? box.size : 0, height: activeAxes[1] ? box.size : 0,
    fill: 'none', stroke: '#e8b56b', 'stroke-width': 2, 'stroke-dasharray': '7 5', 'data-marginal-box': 'true'
  });
  const vertices = pair.noiseRegion.map(point => location([point.first, point.second]));
  const coordinates = vertices.map(point => point.x + ',' + point.y).join(' ');
  const shape = add(svg, vertices.length > 2 ? 'polygon' : 'polyline', {
    points: coordinates, fill: vertices.length > 2 ? '#6cb4c5' : 'none',
    'fill-opacity': .28, stroke: '#93d1dc', 'stroke-width': 3, 'data-noise-domain': 'true'
  });
  add(shape, 'title', {}, pair.noiseRegion.map(point => '(' + fractionText(point.first.exact) + ', ' + fractionText(point.second.exact) + ')').join(' → '));
  if (vertices.length === 1) add(svg, 'circle', { cx: vertices[0].x, cy: vertices[0].y, r: 5, fill: '#93d1dc', 'data-degenerate-point': 'true' });
  const minNoise = pair.worldMin.readingNoises;
  const maxNoise = pair.worldMax.readingNoises;
  const minPoint = location(minNoise);
  const maxPoint = location(maxNoise);
  add(svg, 'line', { x1: minPoint.x, y1: minPoint.y, x2: maxPoint.x, y2: maxPoint.y, stroke: '#c5d3db', 'stroke-width': 1.5, 'stroke-dasharray': '3 4' });
  for (const [kind, point, noise, color] of [
    ['min', minPoint, minNoise, '#efbc72'], ['max', maxPoint, maxNoise, '#a3dfc5']
  ]) {
    const marker = kind === 'min'
      ? add(svg, 'circle', { cx: point.x, cy: point.y, r: 6, fill: color, stroke: '#102235', 'stroke-width': 1.5, 'data-world': kind })
      : add(svg, 'polygon', { points: [point.x + ',' + (point.y - 9), (point.x + 9) + ',' + point.y, point.x + ',' + (point.y + 9), (point.x - 9) + ',' + point.y].join(' '), fill: 'none', stroke: color, 'stroke-width': 2.5, 'data-world': kind });
    add(marker, 'title', {}, (kind === 'min' ? '最小目标世界' : '最大目标世界') + '，噪声=(' + noise.map(value => fractionText(value.exact)).join(', ') + ')');
  }
  add(svg, 'text', { x: box.left, y: 19, fill: '#dce6eb', 'font-size': 12 }, activeAxes[1] ? 'n₂ / h₂ ↑' : 'n₂ = 0（零半宽）');
  add(svg, 'text', { x: box.left + box.size, y: 324, fill: '#dce6eb', 'font-size': 12, 'text-anchor': 'end' }, activeAxes[0] ? 'n₁ / h₁ →' : 'n₁ = 0（零半宽）');
  add(svg, 'text', { x: 359, y: 57, fill: '#93d1dc', 'font-size': 12 }, '允许域 N');
  add(svg, 'text', { x: 359, y: 80, fill: '#e8b56b', 'font-size': 12 }, '虚线：边际界');
  add(svg, 'text', { x: 28, y: 348, fill: '#efbc72', 'font-size': 12 }, '● 最小目标世界');
  add(svg, 'text', { x: 232, y: 348, fill: '#a3dfc5', 'font-size': 12 }, '◇ 最大目标世界');
}
