const namespace = 'http://www.w3.org/2000/svg';
const ink = '#243b48';
const muted = '#627681';

function add(parent, name, attributes, label = '') {
  const node = parent.ownerDocument.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  node.textContent = label;
  parent.append(node);
  return node;
}

function format(value) {
  if (value === 0) return '0';
  const absolute = Math.abs(value);
  return absolute < 0.0001 || absolute >= 1e7 ? value.toExponential(3) : Number(value.toPrecision(6)).toString();
}

export function renderFactorRegion(svg, analysis, claimName = 'difference') {
  svg.replaceChildren();
  svg.setAttribute('viewBox', '0 0 720 480');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '共同因子可行区域；矩形为原始范围，多边形为联合校准后允许的因子组合。');
  if (!analysis?.model || analysis.model.factors.length !== 2) {
    add(svg, 'text', { x: 38, y: 50, fill: muted, 'font-size': 16 }, '完整的双因子模型通过检查后，才绘制共同世界。');
    return;
  }
  const [horizontal, vertical] = analysis.model.factors;
  const box = { left: 92, top: 48, width: 526, height: 320 };
  const horizontalSpan = horizontal.max - horizontal.min;
  const verticalSpan = vertical.max - vertical.min;
  const positionFor = values => ({
    horizontal: box.left + (horizontalSpan === 0 ? 0.5 : (values[horizontal.id] - horizontal.min) / horizontalSpan) * box.width,
    vertical: box.top + (verticalSpan === 0 ? 0.5 : (vertical.max - values[vertical.id]) / verticalSpan) * box.height
  });
  for (let index = 0; index <= 4; index += 1) {
    const fraction = index / 4;
    const xPosition = box.left + fraction * box.width;
    const yPosition = box.top + fraction * box.height;
    add(svg, 'line', { x1: xPosition, x2: xPosition, y1: box.top, y2: box.top + box.height, stroke: '#dfe8e8' });
    add(svg, 'line', { x1: box.left, x2: box.left + box.width, y1: yPosition, y2: yPosition, stroke: '#dfe8e8' });
    add(svg, 'text', { x: xPosition, y: box.top + box.height + 23, fill: muted, 'font-size': 11, 'text-anchor': 'middle' }, format(horizontal.min + horizontalSpan * fraction));
    add(svg, 'text', { x: box.left - 13, y: yPosition + 4, fill: muted, 'font-size': 11, 'text-anchor': 'end' }, format(vertical.max - verticalSpan * fraction));
  }
  add(svg, 'rect', { x: box.left, y: box.top, width: box.width, height: box.height, fill: 'none', stroke: '#9cb3ba', 'stroke-width': 1.5, 'stroke-dasharray': '6 5' });
  add(svg, 'text', { x: box.left, y: 24, fill: ink, 'font-size': 14 }, vertical.id + ' ↑');
  add(svg, 'text', { x: box.left + box.width, y: box.top + box.height + 50, fill: ink, 'font-size': 14, 'text-anchor': 'end' }, horizontal.id + ' →');
  if (analysis.status === 'infeasible') {
    add(svg, 'text', { x: 355, y: 194, fill: '#a24b40', 'font-size': 24, 'text-anchor': 'middle' }, '没有共同可行世界');
    add(svg, 'text', { x: 355, y: 224, fill: muted, 'font-size': 13, 'text-anchor': 'middle' }, '不能把空集合标成“全部成立”。');
    return;
  }
  const vertices = analysis.factorRegion?.vertices ?? [];
  const positions = vertices.map(vertex => positionFor(vertex.values));
  if (positions.length >= 3) {
    add(svg, 'polygon', { points: positions.map(position => position.horizontal + ',' + position.vertical).join(' '), fill: '#bce1d4', 'fill-opacity': 0.65, stroke: '#286e68', 'stroke-width': 2 });
  } else if (positions.length === 2) {
    add(svg, 'line', { x1: positions[0].horizontal, y1: positions[0].vertical, x2: positions[1].horizontal, y2: positions[1].vertical, stroke: '#286e68', 'stroke-width': 4 });
  }
  for (const position of positions) add(svg, 'circle', { cx: position.horizontal, cy: position.vertical, r: 3, fill: '#286e68' });
  const claim = analysis.claims?.[claimName];
  if (!claim) return;
  const minimum = claim.witnessMin;
  const maximum = claim.witnessMax;
  const lowerPosition = positionFor(minimum.factorValues);
  const upperPosition = positionFor(maximum.factorValues);
  const overlap = Math.hypot(lowerPosition.horizontal - upperPosition.horizontal, lowerPosition.vertical - upperPosition.vertical) < 17;
  for (const [world, position, color, label, radius] of [
    [minimum, lowerPosition, '#b76442', 'MIN', 8],
    [maximum, upperPosition, '#4669a1', 'MAX', overlap ? 4 : 8]
  ]) {
    const marker = add(svg, 'g', {});
    add(marker, 'circle', { cx: position.horizontal, cy: position.vertical, r: radius, fill: color, stroke: '#fffef7', 'stroke-width': 2 });
    add(marker, 'title', {}, label + '：' + horizontal.id + '=' + format(world.factorValues[horizontal.id]) + '，' + vertical.id + '=' + format(world.factorValues[vertical.id]) + '；完整目标值=' + format(world.value));
  }
  const legendTop = 437;
  add(svg, 'circle', { cx: 100, cy: legendTop - 5, r: 5, fill: '#b76442' });
  add(svg, 'text', { x: 114, y: legendTop, fill: ink, 'font-size': 12 }, 'MIN ' + format(minimum.value));
  add(svg, 'circle', { cx: 268, cy: legendTop - 5, r: 5, fill: '#4669a1' });
  add(svg, 'text', { x: 282, y: legendTop, fill: ink, 'font-size': 12 }, 'MAX ' + format(maximum.value));
  add(svg, 'text', { x: 92, y: 464, fill: muted, 'font-size': 11 }, '只画两个共同因子；完整见证另含逐项偏移。区域面积不是概率。');
}
