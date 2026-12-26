import { EXAMPLES, optimizeBatches, renderOrderSvg, validateDesign } from './engine.mjs';

const svgNs = 'http://www.w3.org/2000/svg';
const palette = ['#b7462d', '#2f6d79', '#d2a744', '#463d78', '#72894e', '#b0527a'];
const element = id => document.getElementById(id);
let design = structuredClone(EXAMPLES.greedyTrap);
let baseline = structuredClone(design);
let selectedId = design.shapes[0].id;
let result;
let drag;
let shapeSequence = 1;
let revision = 0;
let importSequence = 0;

function svgNode(tag, attributes, text) {
  const node = document.createElementNS(svgNs, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

function translated(shape, dx, dy) {
  const shiftX = Math.max(-Math.min(...shape.points.map(point => point.x)), Math.min(100 - Math.max(...shape.points.map(point => point.x)), dx));
  const shiftY = Math.max(-Math.min(...shape.points.map(point => point.y)), Math.min(100 - Math.max(...shape.points.map(point => point.y)), dy));
  return { ...shape, points: shape.points.map(point => ({ x: point.x + shiftX, y: point.y + shiftY })) };
}

function eventPoint(svg, event) {
  const box = svg.getBoundingClientRect();
  return { x: (event.clientX - box.left) * 100 / box.width, y: (event.clientY - box.top) * 100 / box.height };
}

function labelNode(shape, number) {
  const center = shape.points.reduce((sum, point) => ({ x: sum.x + point.x / shape.points.length, y: sum.y + point.y / shape.points.length }), { x: 0, y: 0 });
  const label = svgNode('g', { class: 'shape-label', 'aria-hidden': 'true' });
  label.append(svgNode('circle', { cx: center.x, cy: center.y, r: 3 }));
  label.append(svgNode('text', { x: center.x, y: center.y + .1 }, number));
  return label;
}

function renderSource() {
  const root = element('source-svg');
  const focusId = document.activeElement?.dataset?.shapeId;
  root.replaceChildren();
  const labels = svgNode('g', { class: 'shape-labels', 'aria-hidden': 'true' });
  design.shapes.forEach((shape, index) => {
    const polygon = svgNode('polygon', {
      points: shape.points.map(point => point.x + ',' + point.y).join(' '), fill: shape.color,
      tabindex: 0, role: 'button', 'aria-pressed': shape.id === selectedId,
      'aria-label': '原始第 ' + (index + 1) + ' 层，' + shape.id + '，' + shape.color + '，方向键移动，空格选择'
    });
    polygon.dataset.shapeId = shape.id;
    polygon.addEventListener('focus', () => select(shape.id));
    polygon.addEventListener('click', () => select(shape.id));
    polygon.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      select(shape.id);
      drag = { id: shape.id, start: eventPoint(root, event), initial: structuredClone(shape), polygon };
      root.setPointerCapture(event.pointerId);
    });
    polygon.addEventListener('keydown', event => {
      const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (delta) {
        event.preventDefault();
        translateSelected(shape.id, delta[0] * (event.shiftKey ? 5 : 1), delta[1] * (event.shiftKey ? 5 : 1));
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        select(shape.id);
      }
    });
    root.append(polygon);
    labels.append(labelNode(shape, index + 1));
  });
  root.append(labels);
  if (focusId) root.querySelector('[data-shape-id="' + focusId + '"]')?.focus();
}

function renderOutput() {
  const root = element('output-svg');
  root.replaceChildren();
  const byShape = new Map(design.shapes.map((shape, index) => [shape.id, { shape, index }]));
  const labels = svgNode('g', { class: 'shape-labels', 'aria-hidden': 'true' });
  result.exact.steps.forEach((batch, batchIndex) => {
    const group = svgNode('g', { 'data-color': batch.color, 'aria-label': '第 ' + (batchIndex + 1) + ' 色批' });
    for (const id of batch.shapeIds) {
      const { shape, index } = byShape.get(id);
      group.append(svgNode('polygon', { points: shape.points.map(point => point.x + ',' + point.y).join(' '), fill: shape.color, 'data-shape-id': id }));
      labels.append(labelNode(shape, index + 1));
    }
    root.append(group);
  });
  root.append(labels);
}

function renderProof() {
  element('object-count').textContent = design.shapes.length + ' / 16 个整数网格对象';
  element('search-states').textContent = 'BFS 穷尽搜索 · ' + result.visitedStates + '/' + result.totalPossibleStates + ' 状态';
  element('exact-count').textContent = result.exact.batches + ' 个颜色批 · ' + result.exact.changes + ' 次换色';
  const gap = result.greedy.batches - result.exact.batches;
  element('difference').textContent = gap > 0 ? '贪心需 ' + result.greedy.batches + ' 批；精确解少 ' + gap + ' 批。' : '当前贪心也为 ' + result.greedy.batches + ' 批；不推论其他启发式。';
  const list = element('batch-list');
  list.replaceChildren();
  result.exact.steps.forEach((step, index) => {
    const item = document.createElement('li');
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.backgroundColor = step.color;
    swatch.setAttribute('aria-hidden', 'true');
    item.append(document.createTextNode('第 ' + (index + 1) + ' 批 '), swatch, document.createTextNode(step.shapeIds.join('、')));
    list.append(item);
  });
  element('edge-count').textContent = result.dependencyCount + ' 对异色遮挡';
  const table = document.createElement('table');
  table.className = 'edge-table';
  const body = document.createElement('tbody');
  for (const edge of result.dependencies) {
    const row = document.createElement('tr');
    for (const value of [edge.beforeId, edge.afterId, '→']) {
      const cell = document.createElement(value === '→' ? 'td' : 'th');
      cell.textContent = value;
      if (cell.tagName === 'TH') cell.scope = 'row';
      row.append(cell);
    }
    body.append(row);
  }
  if (!result.dependencies.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 3;
    cell.textContent = '无异色正面积相交；不添加先后边。';
    row.append(cell);
    body.append(row);
  }
  table.append(body);
  element('edge-list').replaceChildren(table);
  renderOutput();
}

function updateTools() {
  const root = element('shape-tools');
  const focusControl = root.contains(document.activeElement) ? document.activeElement.dataset.controlId : undefined;
  root.replaceChildren();
  const shape = design.shapes.find(item => item.id === selectedId);
  element('add-rectangle').disabled = design.shapes.length >= 16;
  element('add-triangle').disabled = design.shapes.length >= 16;
  element('remove-shape').disabled = design.shapes.length <= 1;
  if (!shape) return;
  const index = design.shapes.indexOf(shape);
  const heading = document.createElement('strong');
  heading.textContent = '第 ' + (index + 1) + ' 层 · ' + shape.id;
  root.append(heading);
  const label = document.createElement('label');
  label.textContent = '填充色 ';
  const select = document.createElement('select');
  select.dataset.controlId = 'color';
  select.setAttribute('aria-label', '选择 ' + shape.id + ' 填充色');
  for (const color of [...new Set(palette.concat(shape.color))]) {
    const option = document.createElement('option');
    option.value = color;
    option.textContent = color;
    option.selected = color === shape.color;
    select.append(option);
  }
  select.addEventListener('change', () => { shape.color = select.value; refresh(); });
  label.append(select);
  root.append(label);
  const controls = document.createElement('div');
  controls.className = 'tool-order';
  for (const [delta, text] of [[-1, '← 前移'], [1, '后移 →']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.dataset.controlId = 'move-' + delta;
    button.disabled = index + delta < 0 || index + delta >= design.shapes.length;
    button.setAttribute('aria-label', '将 ' + shape.id + (delta < 0 ? '前移一层' : '后移一层'));
    button.addEventListener('click', () => {
      const next = index + delta;
      [design.shapes[index], design.shapes[next]] = [design.shapes[next], design.shapes[index]];
      refresh();
    });
    controls.append(button);
  }
  root.append(controls);
  if (focusControl) root.querySelector('[data-control-id="' + focusControl + '"]')?.focus();
}

function select(id) {
  selectedId = id;
  for (const polygon of element('source-svg').querySelectorAll('polygon')) polygon.setAttribute('aria-pressed', String(polygon.dataset.shapeId === id));
  updateTools();
}

function refresh() {
  design = validateDesign(design);
  revision += 1;
  if (!design.shapes.some(shape => shape.id === selectedId)) selectedId = design.shapes[0].id;
  result = optimizeBatches(design);
  renderSource();
  updateTools();
  renderProof();
  element('export-status').textContent = '';
}

function translateSelected(id, dx, dy) {
  const index = design.shapes.findIndex(shape => shape.id === id);
  const moved = translated(design.shapes[index], dx, dy);
  if (JSON.stringify(moved.points) === JSON.stringify(design.shapes[index].points)) return;
  design.shapes[index] = moved;
  refresh();
}

element('source-svg').addEventListener('pointermove', event => {
  if (!drag) return;
  const cursor = eventPoint(element('source-svg'), event);
  const moved = translated(drag.initial, Math.round(cursor.x - drag.start.x), Math.round(cursor.y - drag.start.y));
  drag.polygon.setAttribute('transform', 'translate(' + (moved.points[0].x - drag.initial.points[0].x) + ' ' + (moved.points[0].y - drag.initial.points[0].y) + ')');
});
element('source-svg').addEventListener('pointerup', event => {
  if (!drag) return;
  const cursor = eventPoint(element('source-svg'), event);
  const moved = translated(drag.initial, Math.round(cursor.x - drag.start.x), Math.round(cursor.y - drag.start.y));
  const id = drag.id;
  const changed = JSON.stringify(moved.points) !== JSON.stringify(drag.initial.points);
  if (changed) design.shapes[design.shapes.findIndex(shape => shape.id === id)] = moved;
  drag = undefined;
  refresh();
  if (changed) element('notice').textContent = '移动完成；多边形遮挡与全局最优已重新计算。';
});
element('source-svg').addEventListener('pointercancel', () => { drag = undefined; refresh(); });

function addShape(kind) {
  if (design.shapes.length >= 16) return;
  const offset = design.shapes.length % 5;
  const left = 8 + offset * 9;
  const top = 10 + design.shapes.length * 7 % 65;
  const points = kind === 'rectangle'
    ? [{ x: left, y: top }, { x: left + 14, y: top }, { x: left + 14, y: top + 12 }, { x: left, y: top + 12 }]
    : [{ x: left, y: top + 14 }, { x: left + 14, y: top + 14 }, { x: left + 7, y: top }];
  const color = palette.find(value => !design.shapes.some(shape => shape.color === value)) || palette[design.shapes.length % palette.length];
  let id;
  do { id = 'shape-new-' + shapeSequence; shapeSequence += 1; } while (design.shapes.some(shape => shape.id === id));
  design.shapes.push({ id, color, points });
  selectedId = id;
  refresh();
}
element('add-rectangle').addEventListener('click', () => addShape('rectangle'));
element('add-triangle').addEventListener('click', () => addShape('triangle'));
element('remove-shape').addEventListener('click', () => {
  if (design.shapes.length <= 1) return;
  design.shapes = design.shapes.filter(shape => shape.id !== selectedId);
  selectedId = design.shapes[0].id;
  refresh();
});

function example(value, notice) {
  design = structuredClone(value);
  baseline = structuredClone(design);
  selectedId = design.shapes[0].id;
  refresh();
  element('notice').textContent = notice;
}
element('greedy-example').addEventListener('click', () => example(EXAMPLES.greedyTrap, '十对象反例：全局穷举 4 批，最多已解锁对象参照 6 批。'));
element('triangle-example').addEventListener('click', () => example(EXAMPLES.diagonalClearance, '三角外接矩形虽相交，内部实色区域却互不相交。'));
element('reset-example').addEventListener('click', () => example(baseline, '当前示意已重置。'));

function save(contents, filename, type) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
element('export-svg').addEventListener('click', () => {
  try {
    save(renderOrderSvg(design, result.exact.steps), 'passwise-optimized.svg', 'image/svg+xml;charset=utf-8');
    element('export-status').textContent = '已导出按全局最少颜色批排列的 SVG；界面编号与网格不写入。';
  } catch (error) { element('export-status').textContent = 'SVG 未导出：' + error.message; }
});
element('export-json').addEventListener('click', () => {
  const output = { format: 'everone-passwise-design', schemaVersion: 1, design: structuredClone(design), exactSchedule: structuredClone(result.exact), greedyReference: structuredClone(result.greedy), dependencies: structuredClone(result.dependencies), search: { method: 'BFS over completed-object masks', visitedStates: result.visitedStates, totalPossibleStates: result.totalPossibleStates }, limits: ['最多16个凸整数网格多边形。', '不透明填充；正面积异色内部相交保持原序；同色遮挡可交换。', '只优化连续颜色批次数；不计算笔移、干燥或机器工艺。'] };
  save(JSON.stringify(output, null, 2) + String.fromCharCode(10), 'passwise-design.json', 'application/json;charset=utf-8');
  element('export-status').textContent = '已导出设计、先后边、全局最少色批和搜索范围。';
});
element('open-json').addEventListener('change', async event => {
  const [file] = event.target.files || [];
  if (!file) return;
  const readRevision = revision;
  const readSequence = ++importSequence;
  try {
    if (file.size > 250000) throw new RangeError('JSON 文件不能超过 250 KB。');
    const input = JSON.parse(await file.text());
    if (readSequence !== importSequence) return;
    if (readRevision !== revision || drag) throw new Error('读取期间设计已变动，请重新打开文件。');
    if (input.format !== 'everone-passwise-design' || input.schemaVersion !== 1) throw new TypeError('不是并序版本 1 设计。');
    const validated = validateDesign(input.design);
    const recomputed = optimizeBatches(validated);
    design = validated;
    baseline = structuredClone(validated);
    selectedId = design.shapes[0].id;
    refresh();
    element('notice').textContent = '几何已重新校验并从头穷尽；旧 JSON 结果不当作证明。最少 ' + recomputed.exact.batches + ' 批。';
  } catch (error) { element('notice').textContent = '导入失败，保留当前设计：' + error.message; }
  finally { event.target.value = ''; }
});

baseline = structuredClone(design);
refresh();
