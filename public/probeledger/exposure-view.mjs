const namespace = 'http://www.w3.org/2000/svg';

function add(parent, name, attributes, label = '') {
  const node = parent.ownerDocument.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  node.textContent = label;
  parent.append(node);
  return node;
}

function format(value) {
  if (value === 0) return '0';
  return Math.abs(value) < 0.0001 || Math.abs(value) >= 1e6 ? value.toExponential(2) : Number(value.toPrecision(5)).toString();
}

export function renderProbeEnvelope(svg, candidate, condition = null) {
  svg.replaceChildren();
  svg.setAttribute('viewBox', '0 0 720 320');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '未来读数与条件目标区间的连续上下包络；虚线表示最坏读数，实线表示当前假设读数。图形坐标是数值近似，精确分数以证词为准。');
  const points = candidate?.criticalReadings;
  if (!points?.length) {
    add(svg, 'text', { x: 40, y: 58, fill: '#9eb2c1', 'font-size': 14 }, '完整实验模型通过核验后，显示全部可行读数的目标包络。');
    return;
  }
  const box = { left: 82, top: 35, width: 580, height: 205 };
  const readingMin = candidate.readingRange.min;
  const readingMax = candidate.readingRange.max;
  const minimum = Math.min(...points.map(point => point.interval.min));
  const maximum = Math.max(...points.map(point => point.interval.max));
  const span = maximum - minimum;
  const padding = span === 0 ? Math.max(Math.abs(minimum) * 0.15, 1) : span * 0.1;
  const lower = minimum - padding;
  const upper = maximum + padding;
  const xFor = reading => box.left + (readingMax === readingMin ? 0.5 : (reading - readingMin) / (readingMax - readingMin)) * box.width;
  const yFor = value => box.top + (upper - value) / (upper - lower) * box.height;
  add(svg, 'title', {}, candidate.label + '：所有可行读数下的目标区间');
  for (let index = 0; index <= 4; index += 1) {
    const fraction = index / 4;
    const xPosition = box.left + fraction * box.width;
    const yPosition = box.top + fraction * box.height;
    add(svg, 'line', { x1: xPosition, x2: xPosition, y1: box.top, y2: box.top + box.height, stroke: '#294250' });
    add(svg, 'line', { x1: box.left, x2: box.left + box.width, y1: yPosition, y2: yPosition, stroke: '#294250' });
    add(svg, 'text', { x: xPosition, y: 263, 'text-anchor': 'middle', fill: '#aabac4', 'font-size': 10 }, format(readingMin + (readingMax - readingMin) * fraction));
    add(svg, 'text', { x: box.left - 10, y: yPosition + 4, 'text-anchor': 'end', fill: '#aabac4', 'font-size': 10 }, format(upper - (upper - lower) * fraction));
  }
  if (lower <= 0 && upper >= 0) {
    add(svg, 'line', { x1: box.left, x2: box.left + box.width, y1: yFor(0), y2: yFor(0), stroke: '#ebc96f', 'stroke-width': 1.5, 'stroke-dasharray': '7 5' });
    add(svg, 'text', { x: box.left + box.width - 4, y: yFor(0) - 5, 'text-anchor': 'end', fill: '#ebc96f', 'font-size': 10 }, '目标 = 0');
  }
  const top = points.map(point => xFor(point.reading) + ',' + yFor(point.interval.max));
  const bottom = [...points].reverse().map(point => xFor(point.reading) + ',' + yFor(point.interval.min));
  if (points.length > 1) add(svg, 'polygon', { points: [...top, ...bottom].join(' '), fill: '#63adb8', 'fill-opacity': 0.24, stroke: '#89c3cb', 'stroke-width': 1.5 });
  for (const [reading, interval, color, dashed, label] of [
    [candidate.worstCaseReading.value, candidate.worstCaseInterval, '#e8b56b', true, '最坏读数'],
    [condition?.reading?.value, condition?.interval, '#a3dfc5', false, '假设读数']
  ]) {
    if (!interval || !Number.isFinite(reading) || reading < readingMin || reading > readingMax) continue;
    const xPosition = xFor(reading);
    add(svg, 'line', { x1: xPosition, x2: xPosition, y1: box.top, y2: box.top + box.height, stroke: color, 'stroke-dasharray': dashed ? '5 4' : 'none', opacity: .7 });
    add(svg, 'line', { x1: xPosition, x2: xPosition, y1: yFor(interval.min), y2: yFor(interval.max), stroke: color, 'stroke-width': dashed ? 5 : 2.5 });
    for (const bound of ['min', 'max']) {
      const marker = add(svg, 'circle', { cx: xPosition, cy: yFor(interval[bound]), r: dashed ? 5 : 3, fill: color });
      add(marker, 'title', {}, label + ' ' + format(reading) + '，目标' + bound + '=' + format(interval[bound]));
    }
  }
  add(svg, 'text', { x: box.left, y: 19, fill: '#dce6eb', 'font-size': 11 }, '条件目标差值 ↑');
  add(svg, 'text', { x: box.left + box.width, y: 287, 'text-anchor': 'end', fill: '#dce6eb', 'font-size': 11 }, '未来可能读数 y →');
  add(svg, 'text', { x: box.left, y: 309, fill: '#b3c2ca', 'font-size': 10 }, '带内所有点都允许；宽度不是概率。包络按精确临界点连接，像素坐标为近似。');
}
