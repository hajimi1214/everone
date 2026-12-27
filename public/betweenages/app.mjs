import manifest from './data.json' with { type: 'json' };
import { parseChronologySources, parseControlArchive } from './source.mjs';
import { analyzeChronology } from './engine.mjs';
import { auditControlOrder } from './order.mjs';

const element = (id) => document.getElementById(id);
const curveLabels = { reference: '参考连线', minimum: '最少能有见证', maximum: '最多能有见证' };
const curveColors = { reference: '#557c86', minimum: '#527868', maximum: '#ba7350' };
const interpolationLabels = { free: 'free · 事件深度也可拐弯', linear: 'linear · 仅测年控制点拐弯' };
const interpolationNotes = {
  free: '控制点与事件深度都可拐弯；事件年龄受同一条完整非递减曲线共同约束。',
  linear: '只在测年控制深度拐弯；事件年龄由相邻控制点线性插值，事件节点仅为连线上的采样。',
};
const statusLabels = { always: '始终在窗内', possible: '可以在窗内，也可以在窗外', never: '始终在窗外' };
const state = { model: null, analysis: null, curve: 'reference', eventId: null, inputValid: false, sourceLines: {}, verification: {} };
const cards = Array.from(document.querySelectorAll('[data-curve]'));
const chart = element('chronology-chart');
const startInput = element('window-start');
const endInput = element('window-end');
const interpolationInput = element('interpolation');
const exportButton = element('export-json');
let orderEvidence = null;

function renderOrderCheck(ages) {
  const archive = parseControlArchive(ages);
  const audit = auditControlOrder(archive.controls);
  if (audit.status !== 'incompatible') throw new Error('归档年代顺序证据与当前切片不符。');
  const { shallow, deep, gap, gapExact } = audit.pair;
  const sourceRows = [shallow, deep].map(control => ({ sourceRow: control.sourceRow, rawLine: state.sourceLines.ages[control.sourceRow - 1] }));
  orderEvidence = { format: 'everone-betweenages-order-conflict', version: 1, core: archive.core, source: { ...manifest.datasets.ages, authors: manifest.authors, license: manifest.license }, sourceVerification: state.verification.ages, audit, sourceRows };
  element('order-result').textContent = '没有满足全部区间与非递减年龄的共同曲线。';
  element('order-proof').textContent = shallow.depth + ' m 的年龄至少为 ' + shallow.lower + '，而更深 ' + deep.depth + ' m 的年龄至多为 ' + deep.upper + ' cal ka BP。前者比后者至少老 ' + gap + ' ka（精确 ' + gapExact + ' ka），已足以否定本页这组硬约束；free 与 linear 都不能消除此矛盾。';
  element('order-boundary').textContent = audit.boundary;
  const lineBreak = String.fromCharCode(10);
  element('order-source').textContent = sourceRows.map(row => 'ages.tsv 物理行 ' + row.sourceRow + lineBreak + row.rawLine).join(lineBreak + lineBreak);
  const table = document.createDocumentFragment();
  for (const control of archive.controls) addTableRow(table, [control.sourceRow, control.depth, control.lower, control.upper]);
  element('order-controls').replaceChildren(table);
  const graph = element('order-chart');
  const minimum = Math.min(shallow.lower, deep.lower) - .2;
  const maximum = Math.max(shallow.upper, deep.upper) + .2;
  const ageX = value => 160 + (value - minimum) / (maximum - minimum) * 425;
  const content = document.createDocumentFragment();
  content.append(svgNode('title', {}, 'GeoB7136-2 的两条区间与非递减顺序不相容'));
  content.append(svgNode('desc', {}, shallow.depth + '米下界' + shallow.lower + '大于' + deep.depth + '米上界' + deep.upper + ' cal ka BP，源物理行' + shallow.sourceRow + '与' + deep.sourceRow + '。'));
  for (const [index, control] of [shallow, deep].entries()) {
    const position = 64 + index * 90;
    content.append(svgNode('text', { x: 10, y: position + 5, fill: '#50504a', 'font-size': 14 }, control.depth + ' m · 行 ' + control.sourceRow));
    content.append(svgNode('path', { d: 'M' + ageX(control.lower) + ' ' + position + 'H' + ageX(control.upper), stroke: '#ad6548', 'stroke-width': 7 }));
    content.append(svgNode('text', { x: ageX(control.lower), y: position - 16, fill: '#6e4a38', 'font-size': 13, 'text-anchor': 'middle' }, control.lower));
    content.append(svgNode('text', { x: ageX(control.upper), y: position + 25, fill: '#6e4a38', 'font-size': 13, 'text-anchor': 'middle' }, control.upper));
  }
  content.append(svgNode('text', { x: 320, y: 213, fill: '#50504a', 'font-size': 12, 'text-anchor': 'middle' }, 'cal ka BP → 越右越老；此模型要求更深不能更年轻'));
  graph.replaceChildren(content);
  element('order-check').hidden = false;
  element('export-order').disabled = false;
}

element('export-order').addEventListener('click', () => {
  if (!orderEvidence) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(orderEvidence, null, 2)], { type: 'application/json' }));
  const anchor = node('a');
  anchor.href = url;
  anchor.download = 'betweenages-GeoB7136-2-order-conflict.json';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  element('order-export-status').textContent = '已包含两个原始行与全部 12 个区间，未剔除任何点。';
});

function node(tag, text, className) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = String(text);
  if (className) result.className = className;
  return result;
}

function svgNode(tag, attributes = {}, text) {
  const result = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) result.setAttribute(name, String(value));
  if (text !== undefined) result.textContent = String(text);
  return result;
}

function numeric(value) {
  return Number.isFinite(value) ? String(value) : '—';
}

function windowLabel() {
  return '[' + numeric(state.analysis.window.start) + ', ' + numeric(state.analysis.window.end) + ')';
}

function currentWitness() {
  return state.analysis[state.curve];
}

function knotAtDepth(witness, depth) {
  const knot = witness.knots.find((entry) => entry.depth === depth);
  if (!knot || !Number.isFinite(knot.age)) throw new Error('完整曲线缺少深度 ' + depth + ' m 的节点。');
  return knot;
}

function checkedAnalysis(model, options) {
  const result = analyzeChronology(model, options);
  if (!result || !Array.isArray(result.events) || !Array.isArray(result.feasibleCounts)) throw new Error('分析未返回完整事件与可实现计数。');
  if (result.interpolation !== options.interpolation) throw new Error('引擎未确认所选曲线规则，不能套用其他规则的结果。');
  for (const key of Object.keys(curveLabels)) {
    const witness = result[key];
    if (!witness || !Number.isInteger(witness.count) || !Array.isArray(witness.knots) || !Array.isArray(witness.members) || witness.count !== witness.members.length) throw new Error('分析未返回完整的' + curveLabels[key] + '。');
    for (const entry of [...model.controls, ...model.events]) knotAtDepth(witness, entry.depth);
  }
  return result;
}

function readWindow() {
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  const startText = startInput.value.trim();
  const endText = endInput.value.trim();
  const startValid = decimal.test(startText) && Number.isFinite(Number(startText));
  const endValid = decimal.test(endText) && Number.isFinite(Number(endText));
  startInput.setAttribute('aria-invalid', String(!startValid));
  endInput.setAttribute('aria-invalid', String(!endValid));
  if (!startValid || !endValid) throw new Error('请填写两个有限的十进制年龄。');
  const start = Number(startText);
  const end = Number(endText);
  if (start >= end) {
    startInput.setAttribute('aria-invalid', 'true');
    endInput.setAttribute('aria-invalid', 'true');
    throw new Error('起点必须严格小于终点。');
  }
  const interpolation = interpolationInput.value;
  if (!Object.hasOwn(interpolationLabels, interpolation)) throw new Error('请选择 free 或 linear 曲线规则。');
  return { start, end, interpolation };
}

function showDraftError(error) {
  state.inputValid = false;
  exportButton.disabled = true;
  element('window-form').dataset.valid = 'false';
  const status = element('draft-status');
  status.hidden = false;
  status.textContent = (error instanceof Error ? error.message : String(error)) + (state.analysis ? ' 保留上次有效窗 ' + windowLabel() + '、规则“' + interpolationLabels[state.analysis.interpolation] + '”的画面；导出已关闭。' : ' 导出已关闭。');
}

function updateWindow() {
  state.inputValid = false;
  exportButton.disabled = true;
  element('export-status').textContent = '';
  try {
    const window = readWindow();
    if (!state.model) return;
    const previous = state.analysis?.window;
    if (!previous || previous.start !== window.start || previous.end !== window.end || state.analysis.interpolation !== window.interpolation) {
      const result = checkedAnalysis(state.model, window);
      state.analysis = result;
      render();
    }
    state.inputValid = true;
    element('window-form').dataset.valid = 'true';
    element('draft-status').hidden = true;
    element('draft-status').textContent = '';
    exportButton.disabled = false;
  } catch (error) {
    showDraftError(error);
  }
}

async function readVerifiedSource(id) {
  const source = manifest.datasets?.[id];
  if (!source || typeof source.file !== 'string' || !Number.isSafeInteger(source.bytes) || source.bytes < 1 || !/^[a-f0-9]{64}$/i.test(source.sha256)) throw new Error(id + ' 来源清单不完整。');
  if (!globalThis.crypto?.subtle) throw new Error('档案核对需要 HTTPS 或 localhost 环境中的 WebCrypto。');
  const url = new URL(source.file, import.meta.url);
  const directory = new URL('./', import.meta.url);
  if (url.origin !== directory.origin || !url.pathname.startsWith(directory.pathname)) throw new Error('原始档案必须位于本作同源目录内。');
  const response = await fetch(url);
  if (!response.ok) throw new Error('无法读取 ' + source.file + '（HTTP ' + response.status + '）。');
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== source.bytes) throw new Error(source.file + ' 字节数不符，已停止解析。');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
  if (sha256 !== source.sha256.toLowerCase()) throw new Error(source.file + ' SHA-256 不符，已停止解析。');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  state.verification[id] = { file: source.file, bytes: bytes.byteLength, sha256 };
  state.sourceLines[id] = text.split(/\r\n|\n|\r/);
  return text;
}

function drawChart() {
  const witness = currentWitness();
  const focusedEvent = chart.contains(document.activeElement) ? document.activeElement.dataset.event : null;
  const controls = state.model.controls;
  const events = state.model.events;
  const ages = [...controls.flatMap((control) => [control.lower, control.upper]), ...Object.keys(curveLabels).flatMap((key) => state.analysis[key].knots.map((knot) => knot.age)), state.analysis.window.start, state.analysis.window.end];
  const minimumAge = Math.min(...ages);
  const maximumAge = Math.max(...ages);
  const padding = Math.max((maximumAge - minimumAge) * 0.05, 0.1);
  const lowerAge = minimumAge - padding;
  const upperAge = maximumAge + padding;
  const depths = [...controls, ...events].map((entry) => entry.depth);
  const shallowest = Math.min(...depths);
  const deepest = Math.max(...depths);
  const bounds = { left: 87, right: 704, top: 76, bottom: 655 };
  const ageX = (age) => bounds.left + (age - lowerAge) / (upperAge - lowerAge) * (bounds.right - bounds.left);
  const depthY = (depth) => bounds.top + (depth - shallowest) / (deepest - shallowest || 1) * (bounds.bottom - bounds.top);
  const content = document.createDocumentFragment();
  content.append(svgNode('title', { id: 'chart-title' }, '年龄—深度的完整曲线见证'));
  content.append(svgNode('desc', { id: 'chart-description' }, '深度按真实米数向下递增；校准年代向右增加。当前规则为' + interpolationLabels[state.analysis.interpolation] + '，选择' + curveLabels[state.curve] + '，时间窗 ' + windowLabel() + ' cal ka BP，计入 ' + witness.count + ' 层。所有控制区间和事件均保留。'));
  content.append(svgNode('rect', { x: bounds.left, y: bounds.top, width: bounds.right - bounds.left, height: bounds.bottom - bounds.top, class: 'chart-backdrop' }));
  const windowLeft = ageX(state.analysis.window.start);
  const windowRight = ageX(state.analysis.window.end);
  content.append(svgNode('rect', { x: windowLeft, y: bounds.top, width: windowRight - windowLeft, height: bounds.bottom - bounds.top, class: 'window-band' }));
  for (let index = 0; index <= 5; index += 1) {
    const age = lowerAge + (upperAge - lowerAge) * index / 5;
    const depth = shallowest + (deepest - shallowest) * index / 5;
    const axisX = ageX(age);
    const axisY = depthY(depth);
    content.append(svgNode('line', { x1: axisX, y1: bounds.top, x2: axisX, y2: bounds.bottom, class: 'depth-grid' }));
    content.append(svgNode('line', { x1: bounds.left - 5, y1: axisY, x2: bounds.right, y2: axisY, class: 'depth-grid' }));
    content.append(svgNode('text', { x: axisX, y: bounds.bottom + 23, 'text-anchor': 'middle', class: 'axis-number' }, Number(age.toFixed(2))));
    content.append(svgNode('text', { x: bounds.left - 13, y: axisY + 4, 'text-anchor': 'end', class: 'axis-number' }, Number(depth.toFixed(3))));
  }
  content.append(svgNode('line', { x1: bounds.left, y1: bounds.top, x2: bounds.left, y2: bounds.bottom, class: 'axis-rule' }));
  content.append(svgNode('line', { x1: bounds.left, y1: bounds.bottom, x2: bounds.right, y2: bounds.bottom, class: 'axis-rule' }));
  content.append(svgNode('text', { x: bounds.left, y: 30, class: 'axis-title' }, '真实深度 / m ↓'));
  content.append(svgNode('text', { x: bounds.right, y: 709, 'text-anchor': 'end', class: 'axis-title' }, '校准年代 / cal ka BP →'));
  for (const [age, included] of [[state.analysis.window.start, true], [state.analysis.window.end, false]]) {
    const axisX = ageX(age);
    const boundary = svgNode('line', { x1: axisX, y1: bounds.top, x2: axisX, y2: bounds.bottom, class: 'window-edge' });
    if (included) boundary.style.strokeDasharray = 'none';
    content.append(boundary);
    content.append(svgNode('text', { x: axisX, y: bounds.top - 14, 'text-anchor': included ? 'end' : 'start', class: 'window-label' }, numeric(age) + (included ? ' · 含' : ' · 不含')));
  }
  for (const control of controls) {
    const axisY = depthY(control.depth);
    const interval = svgNode('g');
    interval.append(svgNode('title', {}, control.id + ' · 深度 ' + control.depth + ' m · 发表逐点区间 [' + control.lower + ', ' + control.upper + '] cal ka BP · 源物理行 ' + control.sourceRow));
    interval.append(svgNode('line', { x1: ageX(control.lower), y1: axisY, x2: ageX(control.upper), y2: axisY, class: 'control-interval' }));
    for (const age of [control.lower, control.upper]) interval.append(svgNode('line', { x1: ageX(age), y1: axisY - 5, x2: ageX(age), y2: axisY + 5, class: 'control-cap' }));
    interval.append(svgNode('circle', { cx: ageX(control.reference), cy: axisY, r: 3, class: 'reference-node' }));
    content.append(interval);
  }
  const path = (knots) => knots.map((knot, index) => (index === 0 ? 'M' : 'L') + ageX(knot.age) + ',' + depthY(knot.depth)).join(' ');
  content.append(svgNode('path', { d: path(state.analysis.reference.knots.filter((knot) => knot.controlIds.length)), class: 'reference-curve' }));
  const drawingKnots = state.analysis.interpolation === 'linear' ? witness.knots.filter((knot) => knot.controlIds.length) : witness.knots;
  content.append(svgNode('path', { d: path(drawingKnots), class: 'chosen-curve curve-' + state.curve }));
  for (const event of events) {
    const knot = knotAtDepth(witness, event.depth);
    const inside = witness.members.includes(event.id);
    const selected = event.id === state.eventId;
    const marker = svgNode('g', { role: 'button', tabindex: '0', 'data-event': event.id, 'aria-pressed': String(selected), 'aria-label': event.id + '，深度 ' + event.depth + ' 米，当前年龄约 ' + numeric(knot.age) + ' cal ka BP，' + (inside ? '窗内' : '窗外') + '，源物理行 ' + event.sourceRow });
    const axisX = ageX(knot.age);
    const axisY = depthY(event.depth);
    marker.append(svgNode('circle', { cx: axisX, cy: axisY, r: 15, fill: 'transparent' }));
    if (selected) marker.append(svgNode('circle', { cx: axisX, cy: axisY, r: 10, fill: 'none', stroke: curveColors[state.curve], 'stroke-width': 1.5 }));
    const point = svgNode('circle', { cx: axisX, cy: axisY, r: 5, class: 'event-dot' + (selected ? ' is-current' : '') });
    if (!inside) { point.style.fill = '#f8f6ef'; point.style.stroke = '#7c867b'; point.style.strokeWidth = '1.5'; }
    marker.append(point);
    marker.append(svgNode('text', { x: axisX + 13, y: axisY + 3, class: 'event-label' }, event.id));
    marker.addEventListener('click', () => selectEvent(event.id));
    marker.addEventListener('keydown', (interaction) => {
      if (interaction.key === 'Enter' || interaction.key === ' ') { interaction.preventDefault(); selectEvent(event.id); }
    });
    content.append(marker);
  }
  chart.replaceChildren(content);
  if (focusedEvent) Array.from(chart.querySelectorAll('[data-event]')).find((marker) => marker.dataset.event === focusedEvent)?.focus({ preventScroll: true });
  element('current-key').style.backgroundColor = curveColors[state.curve];
}

function updateInspector() {
  const event = state.analysis.events.find((entry) => entry.id === state.eventId);
  const witness = currentWitness();
  const knot = knotAtDepth(witness, event.depth);
  const inside = witness.members.includes(event.id);
  element('event-select').value = event.id;
  element('event-title').textContent = '事件 ' + event.id + '，落在哪里？';
  element('event-curve-label').textContent = state.analysis.interpolation + ' · ' + curveLabels[state.curve] + '上的年龄';
  element('event-age').textContent = numeric(knot.age);
  element('event-age').style.overflowWrap = 'anywhere';
  element('event-membership').textContent = '在当前整条曲线上：' + (inside ? '计入时间窗' : '不在时间窗内');
  const facts = element('event-facts');
  facts.replaceChildren();
  const entries = [['真实深度', numeric(event.depth) + ' m'], ['源物理行', event.sourceRow], ['可行年龄下／上界', numeric(event.lower) + ' / ' + numeric(event.upper) + ' cal ka BP'], ['参考年龄', numeric(event.reference) + ' cal ka BP'], ['全部合法曲线', statusLabels[event.status] ?? event.status]];
  if (knot.ageExact) entries.push(['当前精确年龄', knot.ageExact + ' cal ka BP']);
  for (const [label, value] of entries) facts.append(node('dt', label), node('dd', value));
  const peers = state.model.events.filter((entry) => entry.depth === event.depth && entry.id !== event.id);
  element('peer-note').hidden = !peers.length;
  element('peer-note').textContent = peers.length ? '与 ' + peers.map((entry) => entry.id).join('、') + ' 共享深度；同一曲线上年龄完全相同。' : '';
  element('event-source-caption').textContent = manifest.datasets.events.file + ' · 物理行 ' + event.sourceRow + '（从 1 开始，包含元数据和表头）。';
  element('event-source-line').textContent = state.sourceLines.events[event.sourceRow - 1] ?? '该物理行不可用。';
}

function addTableRow(fragment, values, selected = false) {
  const row = node('tr');
  if (selected) row.className = 'is-inspected';
  for (const value of values) {
    const cell = node('td');
    if (value instanceof Node) cell.append(value);
    else cell.textContent = String(value);
    row.append(cell);
  }
  fragment.append(row);
}

function renderTables() {
  const witness = currentWitness();
  const events = document.createDocumentFragment();
  for (const event of state.analysis.events) {
    const button = node('button', event.id);
    button.type = 'button';
    button.setAttribute('aria-label', '查看事件 ' + event.id + ' 与源物理行 ' + event.sourceRow);
    button.addEventListener('click', () => selectEvent(event.id));
    const knot = knotAtDepth(witness, event.depth);
    addTableRow(events, [button, numeric(event.depth), event.sourceRow, numeric(event.lower), numeric(event.upper), numeric(event.reference), numeric(knot.age), witness.members.includes(event.id) ? '窗内' : '窗外', statusLabels[event.status] ?? event.status], event.id === state.eventId);
  }
  element('events-body').replaceChildren(events);
  const controls = document.createDocumentFragment();
  for (const control of state.model.controls) addTableRow(controls, [control.id, numeric(control.depth), control.sourceRow, numeric(control.lower), numeric(control.reference), numeric(control.upper), numeric(knotAtDepth(witness, control.depth).age)]);
  element('controls-body').replaceChildren(controls);
  const knots = document.createDocumentFragment();
  for (const knot of witness.knots) addTableRow(knots, [numeric(knot.depth), numeric(knot.age), knot.controlIds.join(' · ') || '—', knot.eventIds.join(' · ') || '—']);
  element('knots-body').replaceChildren(knots);
  element('knots-summary').textContent = witness.knots.length + ' 个节点 · ' + state.analysis.interpolation + ' · ' + curveLabels[state.curve];
  element('knots-caption').textContent = state.analysis.interpolation === 'linear'
    ? 'linear：仅测年控制深度可拐弯；事件节点只是相邻控制点直线上的采样。全部节点完整保留，允许平台。'
    : 'free：控制点与事件深度都可拐弯；全部节点按真实深度排序，同一深度共享同龄，允许平台。';
}

function render() {
  element('window-readout').replaceChildren(document.createTextNode(windowLabel() + ' '), node('small', 'cal ka BP'));
  element('active-rule').textContent = '当前有效结果规则：' + interpolationLabels[state.analysis.interpolation];
  element('interpolation-help').textContent = interpolationNotes[state.analysis.interpolation] + ' 两种规则允许平台，不约束沉积速率；参考线相同，不给出真实性排序。不自动保存。';
  element('instrument').dataset.interpolation = state.analysis.interpolation;
  for (const button of cards) {
    const key = button.dataset.curve;
    button.disabled = false;
    button.classList.toggle('is-selected', key === state.curve);
    button.setAttribute('aria-pressed', String(key === state.curve));
    element('count-' + key).textContent = String(state.analysis[key].count);
  }
  element('feasible-counts').textContent = state.analysis.feasibleCounts.join(' · ') + ' 层';
  element('witness-note').textContent = '当前规则 ' + state.analysis.interpolation + '，选择' + curveLabels[state.curve] + '，计入 ' + currentWitness().count + ' 层。每个极值有整条共同见证；逐事件状态不能独立相加。';
  element('events-summary').textContent = state.analysis.events.length + ' 层 · ' + state.analysis.interpolation + ' 规则下的年龄包络与当前归属';
  element('boundary-note').textContent = state.analysis.boundary;
  element('drawing-note').textContent = '深度按真实米数线性排列。实心点在窗内，空心点在窗外；点选可查源物理行。曲线完整节点与精确年龄见导出。';
  drawChart();
  updateInspector();
  renderTables();
}

function selectEvent(id) {
  if (!state.analysis?.events.some((event) => event.id === id)) return;
  state.eventId = id;
  render();
}

function sourceLink(text, value) {
  const link = node('a', text);
  const url = new URL(value, import.meta.url);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('来源链接不是 HTTP 地址。');
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function renderSources() {
  const fragment = document.createDocumentFragment();
  for (const id of ['ages', 'events']) {
    const source = manifest.datasets[id];
    const article = node('article', undefined, 'source-entry');
    article.append(node('p', id === 'ages' ? 'CONTROL CHRONOLOGY / 控制年代' : 'EVENT HORIZONS / 事件层', 'eyebrow'));
    article.append(node('h3', source.title));
    article.append(node('p', (manifest.authors ?? []).join('; ') + (source.published ? ' · ' + source.published : ''), 'license-line'));
    article.append(sourceLink('原始出版档案 ↗', source.sourcePage ?? source.downloadUrl));
    article.append(document.createTextNode(' · '), sourceLink('原始 TSV ↗', source.downloadUrl));
    const license = node('p', '许可 · ', 'license-line');
    if (manifest.license?.url) license.append(sourceLink(manifest.license.name ?? manifest.license.identifier, manifest.license.url));
    else license.append(document.createTextNode(typeof manifest.license === 'string' ? manifest.license : '见原始出版档案'));
    article.append(license);
    article.append(node('p', source.file + ' · ' + source.bytes + ' bytes', 'fingerprint'));
    article.append(node('code', 'SHA-256 ' + source.sha256));
    fragment.append(article);
  }
  element('source-list').replaceChildren(fragment);
}

function exportWitness() {
  try {
    const draft = readWindow();
    if (!state.inputValid || !state.analysis || draft.start !== state.analysis.window.start || draft.end !== state.analysis.window.end || draft.interpolation !== state.analysis.interpolation) throw new Error('当前年龄窗或规则草稿未形成有效结果；导出已关闭。');
    const witness = currentWitness();
    const event = state.analysis.events.find((entry) => entry.id === state.eventId);
    const knot = knotAtDepth(witness, event.depth);
    const payload = {
      format: 'everone-betweenages-witness',
      version: 1,
      exportedAt: new Date().toISOString(),
      manifest: structuredClone(manifest),
      model: structuredClone(state.model),
      analysis: structuredClone(state.analysis),
      selected: {
        key: state.curve,
        label: curveLabels[state.curve],
        ...structuredClone(witness),
        interpolation: state.analysis.interpolation,
        event: { ...structuredClone(event), age: knot.age, ageExact: knot.ageExact ?? null, inWindow: witness.members.includes(event.id), knot: structuredClone(knot) },
        sharedDepthEventIds: state.model.events.filter((entry) => entry.depth === event.depth).map((entry) => entry.id),
        sourceEvidence: { dataset: 'events', file: manifest.datasets.events.file, sourceRow: event.sourceRow, rawLine: state.sourceLines.events[event.sourceRow - 1] },
      },
      sourceVerification: structuredClone(state.verification),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = node('a');
    link.href = url;
    link.download = 'betweenages-' + draft.start + '-' + draft.end + '-' + state.analysis.interpolation + '-' + state.curve + '.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    element('export-status').textContent = '已生成 ' + state.analysis.interpolation + ' 规则的完整 JSON：来源清单、模型、全部分析、当前整条曲线和选中事件的原始行证据。';
  } catch (error) {
    element('export-status').textContent = error instanceof Error ? error.message : '导出失败，现有结果仍保留。';
    exportButton.disabled = true;
  }
}

async function initialize() {
  try {
    renderSources();
    const ages = await readVerifiedSource('ages');
    const events = await readVerifiedSource('events');
    renderOrderCheck(ages);
    const model = parseChronologySources({ ages, events });
    const analysis = checkedAnalysis(model, { start: 20, end: 25, interpolation: 'free' });
    state.model = model;
    state.analysis = analysis;
    state.eventId = analysis.reference.members[0] ?? model.events[0].id;
    const options = model.events.map((event) => {
      const option = node('option', event.id + ' · ' + numeric(event.depth) + ' m');
      option.value = event.id;
      return option;
    });
    element('event-select').replaceChildren(...options);
    element('event-select').disabled = false;
    element('core-label').textContent = model.core;
    element('specimen-meta').textContent = model.core + ' · ' + model.events.length + ' 事件层 / ' + model.controls.length + ' 控制点';
    element('events-summary').textContent = model.events.length + ' 层 · 可行范围、源物理行与当前归属';
    element('controls-summary').textContent = model.controls.length + ' 点 · 发表逐点区间与中位值';
    const calibration = model.calibration ?? manifest.calibration;
    const notes = document.createDocumentFragment();
    notes.append(node('p', '发表校准：' + calibration.curve + ' / ' + calibration.software + '。本页原样使用校准年龄列。'));
    if (calibration.sourceStatement ?? calibration.archiveStatement) notes.append(node('p', calibration.sourceStatement ?? calibration.archiveStatement));
    for (const note of Array.isArray(model.notes) ? model.notes : [model.notes]) if (note) notes.append(node('p', note));
    element('model-notes').replaceChildren(notes);
    render();
    updateWindow();
    element('archive-status').textContent = '2 份档案已逐字节核对 · 本地计算';
    element('instrument').setAttribute('aria-busy', 'false');
  } catch (error) {
    element('instrument').setAttribute('aria-busy', 'false');
    element('archive-status').textContent = error instanceof Error ? error.message : '档案读取失败。';
    element('archive-status').classList.add('is-error');
    showDraftError(error);
    if (!state.analysis) {
      cards.forEach((button) => { button.disabled = true; });
      element('event-select').disabled = true;
      chart.replaceChildren(svgNode('title', { id: 'chart-title' }, '档案核对未完成'), svgNode('desc', { id: 'chart-description' }, '未生成推测数据或曲线。'), svgNode('text', { x: 400, y: 320, 'text-anchor': 'middle', class: 'loading-label' }, '档案核对未完成；未生成曲线。'));
    }
  }
}

for (const input of [startInput, endInput]) input.addEventListener('input', updateWindow);
interpolationInput.addEventListener('change', updateWindow);
element('window-form').addEventListener('submit', (interaction) => { interaction.preventDefault(); updateWindow(); });
for (const button of cards) button.addEventListener('click', () => {
  if (!state.analysis || button.disabled) return;
  state.curve = button.dataset.curve;
  element('export-status').textContent = '';
  render();
});
element('event-select').addEventListener('change', (interaction) => selectEvent(interaction.target.value));
exportButton.addEventListener('click', exportWitness);
for (const disclosure of document.querySelectorAll('.record-folds details')) disclosure.addEventListener('toggle', () => {
  const sign = disclosure.querySelector('.fold-sign');
  if (sign) sign.textContent = disclosure.open ? '−' : '＋';
});

initialize();
