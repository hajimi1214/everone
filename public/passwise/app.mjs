import { EXAMPLES, optimizeBatches, renderOrderSvg, validateDesign } from './engine.mjs';
import { analyzeVisiblePolygons, renderVisibleSvg } from './visible.mjs';
import { MAX_SVG_BYTES, parseSvgDesign } from './svg-import.mjs';

const svgNs = 'http://www.w3.org/2000/svg';
const palette = ['#b7462d', '#2f6d79', '#d2a744', '#463d78', '#72894e', '#b0527a'];
const element = id => document.getElementById(id);
let design = structuredClone(EXAMPLES.greedyTrap);
let baseline = structuredClone(design);
let preservation = 'pairwise';
let baselinePreservation = preservation;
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
  const byShape = new Map(design.shapes.map(shape => [shape.id, shape]));
  const labels = svgNode('g', { class: 'shape-labels', 'aria-hidden': 'true' });
  result.exact.steps.forEach((batch, batchIndex) => {
    const group = svgNode('g', { 'data-color': batch.color, 'aria-label': '第 ' + (batchIndex + 1) + ' 色批' });
    for (const id of batch.shapeIds) {
      const shape = byShape.get(id);
      group.append(svgNode('polygon', { points: shape.points.map(point => point.x + ',' + point.y).join(' '), fill: shape.color, 'data-shape-id': id }));
    }
    root.append(group);
  });
  design.shapes.forEach((shape, index) => labels.append(labelNode(shape, index + 1)));
  root.append(labels);
}

function renderProof() {
  const visible = preservation === 'visible-polygons';
  const reference = visible ? '来源序参照' : '最大就绪颜色贪心';
  element('preservation-mode').value = preservation;
  element('preservation-description').textContent = visible
    ? '严格凸多边形：以精确有理数垂直分解检查全部开区域的最终实色，不是像素抽样。允许改变成对遮挡先后；每个原图形仍按原色绘制一次。不保证边界、抗锯齿或实体输出。'
    : '严格凸多边形：保留每一对正面积相交的异色图形的原始遮挡先后；同色遮挡可交换。每个原图形仍按原色绘制一次。';
  element('object-count').textContent = design.shapes.length + ' / 16 个整数网格对象';
  element('search-states').textContent = (visible ? 'DP · 完成集合 / 末色 · ' : 'BFS · 完成集合 · ') + result.visitedStates + '/' + result.totalPossibleStates + ' 状态';
  element('exact-count').textContent = result.exact.batches + ' 个颜色批 · ' + result.exact.changes + ' 次换色';
  const gap = result.greedy.batches - result.exact.batches;
  element('difference').textContent = reference + ' ' + result.greedy.batches + ' 批；' + (gap > 0 ? '精确解少 ' + gap + ' 批。' : '当前与精确解相同。');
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
  element('constraint-title').textContent = visible ? '展开最终画面约束' : '展开遮挡先后表';
  element('edge-count').textContent = visible
    ? result.cellCount + ' 个有理数开单元 · ' + result.constraintCount + ' 项终色约束'
    : result.dependencyCount + ' 对异色遮挡';
  if (visible) {
    const explanation = document.createElement('p');
    explanation.className = 'board-help';
    explanation.textContent = '精确有理数垂直分解覆盖全部开区域，不靠像素采样。相同覆盖集合的单元合并为终色约束；任一同色覆盖者都可保住终色，不建立成对先后边。JSON 保留分解方法、条带数、覆盖掩码与有理见证点；见证点不是完整区域边界。来源序仅作为可行批次参照。';
    element('edge-list').replaceChildren(explanation);
    renderOutput();
    return;
  }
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
  select.addEventListener('change', () => {
    const candidate = structuredClone(design);
    candidate.shapes[index].color = select.value;
    refresh(candidate);
  });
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
      const candidate = structuredClone(design);
      [candidate.shapes[index], candidate.shapes[next]] = [candidate.shapes[next], candidate.shapes[index]];
      refresh(candidate);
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

function prepareDesign(raw, nextPreservation) {
  if (nextPreservation === 'visible-rectangles') nextPreservation = 'visible-polygons';
  if (nextPreservation !== 'pairwise' && nextPreservation !== 'visible-polygons') throw new TypeError('未知保留条件。');
  const validated = validateDesign(raw);
  const recomputed = nextPreservation === 'visible-polygons' ? analyzeVisiblePolygons(validated) : optimizeBatches(validated);
  return { design: validated, preservation: nextPreservation, result: recomputed };
}

function applyPreparedDesign(prepared, nextSelectedId = selectedId) {
  design = prepared.design;
  preservation = prepared.preservation;
  result = prepared.result;
  selectedId = nextSelectedId;
  drag = undefined;
  revision += 1;
  if (!design.shapes.some(shape => shape.id === selectedId)) selectedId = design.shapes[0].id;
  renderSource();
  updateTools();
  renderProof();
  element('notice').textContent = '';
  element('export-status').textContent = '';
}

function refresh(candidate = design, nextPreservation = preservation, nextSelectedId = selectedId) {
  let prepared;
  try { prepared = prepareDesign(candidate, nextPreservation); }
  catch (error) {
    element('preservation-mode').value = preservation;
    updateTools();
    element('notice').textContent = '变更失败，保留上次有效设计、模式与结果：' + error.message;
    return false;
  }
  applyPreparedDesign(prepared, nextSelectedId);
  return true;
}

element('preservation-mode').addEventListener('change', event => {
  if (refresh(design, event.target.value)) {
    element('notice').textContent = preservation === 'visible-polygons'
      ? '已切换为最终画面模式；原设计不变，以精确有理数垂直分解重新求解。'
      : '已切换为交叠对保序；按原始异色遮挡先后重新求解。';
  }
});

function translateSelected(id, dx, dy) {
  const index = design.shapes.findIndex(shape => shape.id === id);
  const moved = translated(design.shapes[index], dx, dy);
  if (JSON.stringify(moved.points) === JSON.stringify(design.shapes[index].points)) return;
  const candidate = structuredClone(design);
  candidate.shapes[index] = moved;
  refresh(candidate);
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
  const candidate = structuredClone(design);
  if (changed) candidate.shapes[candidate.shapes.findIndex(shape => shape.id === id)] = moved;
  drag.polygon.removeAttribute('transform');
  drag = undefined;
  if (refresh(candidate) && changed) element('notice').textContent = '移动完成；当前保留条件与全局最优已重新计算。';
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
  const candidate = structuredClone(design);
  candidate.shapes.push({ id, color, points });
  refresh(candidate, preservation, id);
}
element('add-rectangle').addEventListener('click', () => addShape('rectangle'));
element('add-triangle').addEventListener('click', () => addShape('triangle'));
element('remove-shape').addEventListener('click', () => {
  if (design.shapes.length <= 1) return;
  const candidate = structuredClone(design);
  candidate.shapes = candidate.shapes.filter(shape => shape.id !== selectedId);
  refresh(candidate, preservation, candidate.shapes[0].id);
});

function example(value, notice, nextPreservation = preservation) {
  if (!refresh(value, nextPreservation, value.shapes[0].id)) return;
  baseline = structuredClone(design);
  baselinePreservation = preservation;
  element('notice').textContent = notice;
}
element('greedy-example').addEventListener('click', () => example(EXAMPLES.greedyTrap, '已载入十对象示意；色批和参照均按当前保留条件重新计算。'));
element('triangle-example').addEventListener('click', () => example(EXAMPLES.diagonalClearance, '已载入斜角净空；保留当前模式。三角形外接矩形虽相交，内部实色区域却互不相交。'));
element('reset-example').addEventListener('click', () => example(baseline, '当前示意及其保留条件已重置。', baselinePreservation));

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
    const renderSvg = preservation === 'visible-polygons' ? renderVisibleSvg : renderOrderSvg;
    save(renderSvg(design, result.exact.steps), 'passwise-optimized.svg', 'image/svg+xml;charset=utf-8');
    element('export-status').textContent = preservation === 'visible-polygons'
      ? '已用精确有理数垂直分解验证全部开区域的最终实色，并导出可回导的 SVG；不含编号与网格，不保证边界、抗锯齿或实体输出。'
      : '已导出按全局最少颜色批排列的 SVG；界面编号与网格不写入。';
  } catch (error) { element('export-status').textContent = 'SVG 未导出：' + error.message; }
});
element('export-json').addEventListener('click', () => {
  const visible = preservation === 'visible-polygons';
  const output = {
    format: 'everone-passwise-design', schemaVersion: 1, preservation, design: structuredClone(design),
    exactSchedule: structuredClone(result.exact), greedyReference: structuredClone(result.greedy),
    referenceLabel: result.referenceLabel ?? (visible ? 'source-order' : 'largest-enabled-color'),
    dependencies: structuredClone(result.dependencies),
    ...(visible ? {
      model: result.model, cellCount: result.cellCount, regionCount: result.regionCount, constraintCount: result.constraintCount,
      geometry: structuredClone(result.geometry), regions: structuredClone(result.regions)
    } : {}),
    search: { method: visible ? 'DP over completed-object masks and last color' : 'BFS over completed-object masks', visitedStates: result.visitedStates, totalPossibleStates: result.totalPossibleStates },
    limits: [
      '最多16个严格凸多边形，每个3–8顶点，坐标为0–100整数。',
      visible ? '精确有理数垂直分解覆盖全部开区域，非像素抽样；保留最终实色，允许改变成对遮挡先后。' : '不透明填充；正面积异色内部相交保持原序；同色遮挡可交换。',
      ...(visible ? ['regions 的有理见证点只代表对应覆盖集合，不是完整区域边界。'] : []),
      '全部原图形各按原色绘制一次；不保证边界、抗锯齿或实体输出。',
      '只优化连续颜色批次数；不计算笔移、干燥或机器工艺。'
    ]
  };
  save(JSON.stringify(output, null, 2) + String.fromCharCode(10), 'passwise-design.json', 'application/json;charset=utf-8');
  element('export-status').textContent = '已导出完整设计、保留条件、' + (visible ? '有理数分解方法、条带数、覆盖掩码与有理见证、来源序参照' : '先后边与最大就绪颜色贪心参照') + '、全局最少色批和搜索范围；重新导入仍需重算。';
});
async function openDesign(event, kind) {
  const inputControl = event.target;
  const [file] = inputControl.files || [];
  if (!file) return;
  const readRevision = revision;
  const readSequence = ++importSequence;
  const readPreservation = preservation;
  try {
    if (file.size > (kind === 'svg' ? MAX_SVG_BYTES : 250000)) {
      throw new RangeError(kind === 'svg' ? 'SVG 文件不能超过 200 KB（200000 字节）。' : 'JSON 文件不能超过 250 KB。');
    }
    const contents = await file.text();
    if (readSequence !== importSequence) return;
    if (readRevision !== revision || drag) throw new Error('读取期间设计已变动，请重新打开文件。');
    let prepared;
    let legacy = false;
    if (kind === 'svg') {
      prepared = prepareDesign(parseSvgDesign(contents), readPreservation);
    } else {
      const input = JSON.parse(contents);
      if (!input || input.format !== 'everone-passwise-design' || input.schemaVersion !== 1) throw new TypeError('不是并序版本 1 设计。');
      legacy = input.preservation === 'visible-rectangles';
      prepared = prepareDesign(input.design, input.preservation === undefined ? 'pairwise' : input.preservation);
    }
    applyPreparedDesign(prepared, prepared.design.shapes[0].id);
    baseline = structuredClone(design);
    baselinePreservation = preservation;
    element('notice').textContent = (kind === 'svg'
      ? 'SVG 已整文件校验，保留绘制顺序、原色与顶点，以当前保留条件重新求解；不会恢复导出前的原始层序。'
      : '几何与保留条件已重新校验并求解；旧 JSON 结果不当作证明。')
      + (legacy ? '旧矩形模式已归一为 visible-polygons。' : '')
      + (preservation === 'pairwise' ? '交叠对保序' : '最终画面模式') + '最少 ' + result.exact.batches + ' 批。';
  } catch (error) {
    if (readSequence === importSequence) element('notice').textContent = '导入失败，保留当前设计、模式与结果：' + error.message;
  } finally { if (readSequence === importSequence) inputControl.value = ''; }
}

element('open-json').addEventListener('change', event => openDesign(event, 'json'));
element('open-svg').addEventListener('change', event => openDesign(event, 'svg'));

baseline = structuredClone(design);
refresh();
