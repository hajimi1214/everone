const namespace = 'http://www.w3.org/2000/svg';

function add(parent, name, attributes, label = '') {
  const child = parent.ownerDocument.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attributes)) child.setAttribute(key, String(value));
  child.textContent = label;
  parent.append(child);
  return child;
}

function compare(first, second) {
  const delta = BigInt(first.numerator) * BigInt(second.denominator) - BigInt(second.numerator) * BigInt(first.denominator);
  return delta < 0n ? -1 : delta > 0n ? 1 : 0;
}

function ratio(value, minimum, maximum) {
  if (compare(minimum, maximum) === 0) return .5;
  const numerator = (BigInt(value.numerator) * BigInt(minimum.denominator) - BigInt(minimum.numerator) * BigInt(value.denominator)) * BigInt(maximum.denominator);
  const denominator = BigInt(value.denominator) * (BigInt(maximum.numerator) * BigInt(minimum.denominator) - BigInt(minimum.numerator) * BigInt(maximum.denominator));
  return Number(numerator * 1000000000000n / denominator) / 1e12;
}

export function renderReadingRegion(svg, pair = null, selectedReadings = null) {
  svg.replaceChildren();
  svg.setAttribute('viewBox', '0 0 480 360');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '二维联合读数空间：填充域为基础模型与联合噪声允许产生的全部读数对；双色环标出当前假设读数。精确边界和兼容判断来自有理数计算，不按图上网格枚举。');
  const region = pair?.readingRegion ?? [];
  if (!region.length) {
    add(svg, 'text', { x: 28, y: 58, fill: '#b3c2ca', fontSize: 14 }, '当前基础模型没有可行的联合读数域。');
    return;
  }
  const selected = selectedReadings ?? pair.commonReadings;
  const points = region.map(point => [point.first, point.second]);
  if (selected?.length === 2) points.push(selected);
  const extents = [0, 1].map(axis => ({
    min: points.reduce((best, point) => compare(point[axis].exact, best.exact) < 0 ? point[axis] : best, points[0][axis]),
    max: points.reduce((best, point) => compare(point[axis].exact, best.exact) > 0 ? point[axis] : best, points[0][axis])
  }));
  const label = value => value.value === 0 && BigInt(value.exact.numerator) !== 0n
    ? value.exact.numerator + '/' + value.exact.denominator : String(value.value);
  const box = { left: 72, top: 36, width: 300, height: 260 };
  const xFor = value => box.left + 20 + ratio(value.exact, extents[0].min.exact, extents[0].max.exact) * (box.width - 40);
  const yFor = value => box.top + box.height - 20 - ratio(value.exact, extents[1].min.exact, extents[1].max.exact) * (box.height - 40);
  add(svg, 'title', {}, '可达读数集合 R = {(a₁·z+n₁, a₂·z+n₂)}，z∈P，(n₁,n₂)∈N');
  add(svg, 'rect', { x: box.left + 20, y: box.top + 20, width: box.width - 40, height: box.height - 40, fill: 'none', stroke: '#294250' });
  for (const tick of [0, .5, 1]) {
    const x = box.left + 20 + tick * (box.width - 40);
    const y = box.top + box.height - 20 - tick * (box.height - 40);
    add(svg, 'line', { x1: x, x2: x, y1: box.top + 20, y2: box.top + box.height - 20, stroke: '#294250' });
    add(svg, 'line', { x1: box.left + 20, x2: box.left + box.width - 20, y1: y, y2: y, stroke: '#294250' });
  }
  const coordinates = region.map(point => xFor(point.first) + ',' + yFor(point.second)).join(' ');
  const shape = add(svg, region.length > 2 ? 'polygon' : 'polyline', {
    points: coordinates, fill: region.length > 2 ? '#6cb4c5' : 'none', 'fill-opacity': .3,
    stroke: '#93d1dc', 'stroke-width': 3, 'data-reading-domain': 'true'
  });
  add(shape, 'title', {}, region.map(point => '(' + point.first.exact.numerator + '/' + point.first.exact.denominator + ', ' + point.second.exact.numerator + '/' + point.second.exact.denominator + ')').join(' → '));
  if (region.length === 1) add(svg, 'circle', { cx: xFor(region[0].first), cy: yFor(region[0].second), r: 5, fill: '#93d1dc' });
  if (selected?.length === 2) {
    const x = xFor(selected[0]);
    const y = yFor(selected[1]);
    add(svg, 'circle', { cx: x, cy: y, r: 8, fill: '#efbc72', stroke: '#102235', 'stroke-width': 2, 'data-selected-reading': 'true' });
    add(svg, 'circle', { cx: x, cy: y, r: 13, fill: 'none', stroke: '#efbc72', 'stroke-width': 1.5 });
  }
  add(svg, 'text', { x: xFor(extents[0].min), y: box.top + box.height - 3, fill: '#b3c2ca', 'font-size': 10, 'text-anchor': 'middle', 'data-reading-bound-axis': 'first', title: extents[0].min.exact.numerator + '/' + extents[0].min.exact.denominator }, label(extents[0].min));
  if (compare(extents[0].min.exact, extents[0].max.exact) !== 0) add(svg, 'text', { x: xFor(extents[0].max), y: box.top + box.height - 3, fill: '#b3c2ca', 'font-size': 10, 'text-anchor': 'middle', 'data-reading-bound-axis': 'first', title: extents[0].max.exact.numerator + '/' + extents[0].max.exact.denominator }, label(extents[0].max));
  add(svg, 'text', { x: box.left + 13, y: yFor(extents[1].max) + 3, fill: '#b3c2ca', 'font-size': 10, 'text-anchor': 'end', 'data-reading-bound-axis': 'second', title: extents[1].max.exact.numerator + '/' + extents[1].max.exact.denominator }, label(extents[1].max));
  if (compare(extents[1].min.exact, extents[1].max.exact) !== 0) add(svg, 'text', { x: box.left + 13, y: yFor(extents[1].min) + 3, fill: '#b3c2ca', 'font-size': 10, 'text-anchor': 'end', 'data-reading-bound-axis': 'second', title: extents[1].min.exact.numerator + '/' + extents[1].min.exact.denominator }, label(extents[1].min));
  add(svg, 'text', { x: box.left + 20, y: 19, fill: '#dce6eb', 'font-size': 12 }, 'y₂：第二条测量读数 ↑');
  add(svg, 'text', { x: box.left + box.width - 20, y: box.top + box.height + 4, fill: '#dce6eb', 'font-size': 12, 'text-anchor': 'end' }, 'y₁：第一条测量读数 →');
  add(svg, 'text', { x: 390, y: 60, fill: '#93d1dc', 'font-size': 12 }, '全部可达读数对');
  add(svg, 'text', { x: 390, y: 83, fill: '#efbc72', 'font-size': 12 }, '○ 当前假设');
  add(svg, 'text', { x: 26, y: 346, fill: '#c4d2da', 'font-size': 11 }, '裁剪与边界用精确分数；坐标缩放只供显示。');
}
