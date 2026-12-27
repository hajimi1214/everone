import manifest from './data.json' with { type: 'json' };
import { parseWaterLevels } from './source.mjs';
import { analyzeRuleFamily } from './engine.mjs';

const byId = id => document.getElementById(id);
const state = { model: null, sourceText: null, analysis: null, selectedId: null, inspectedIndex: null, survivorsOnly: false, guide: null, guideStep: 0 };
const guidePaths = {
  smoothing: { ids: ['w1-s1-p0', 'w3-s1-p0'], description: '只改变平滑窗口；站点、原始网格、抽取步长、相位和阈值保持不变。居中均值使用未来记录，仅为离线回看。' },
  phase: { ids: Array.from({ length: 5 }, (_, phase) => 'w1-s5-p' + phase), description: '固定单点读取和每五点抽取，只改变保留的原始索引余数。相位不是平移或重新编号。' },
};
const namespace = 'http://www.w3.org/2000/svg';

function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined && content !== null) element.textContent = String(content);
  if (className) element.className = className;
  return element;
}

function setStatus(message, error = false) {
  const status = byId('archive-status');
  status.textContent = message;
  status.classList.toggle('is-error', error);
}

function dateLabel(value) { return value ? value.replace(' ', ' · ') + ' UTC' : '—'; }
function pointValue(point) { return point ? (point.sumMillimetres / point.divisor / 1000).toFixed(6) + ' m' : '—'; }
function ruleLabel(rule) { return '窗 ' + rule.width + ' 点 · 抽 ' + rule.stride + ' 点 · 相位 ' + rule.phase; }
function ruleById(id) { return state.analysis.rules.find(rule => rule.id === id) ?? null; }

function stateLabel(rule) {
  if (rule.state === 'reached') return '有效保留点首次达到';
  if (rule.state === 'already-above-at-first-supported') return '首个有效保留点已达到';
  if (rule.state === 'no-supported-samples') return '没有有效保留点';
  return '有效保留点均未达到';
}

function isReached(rule) { return rule.state === 'reached' || rule.state === 'already-above-at-first-supported'; }
function ruleTime(rule) { return rule.first ? dateLabel(rule.first.time) : '没有检出时刻'; }
function stateClass(rule) { return isReached(rule) ? '' : rule.state === 'not-reached' ? 'is-missed' : 'is-other'; }

function buildMatrix() {
  const head = byId('matrix-head');
  const body = byId('matrix-body');
  const rules = state.analysis.rules;
  const grouped = new Map();
  for (const rule of rules) {
    const cells = grouped.get(rule.width) ?? [];
    cells.push(rule);
    grouped.set(rule.width, cells);
  }
  const groupRow = node('tr');
  const firstHeader = node('th', '平滑窗口');
  groupRow.append(firstHeader);
  for (const stride of [1, 2, 5, 10]) {
    const count = stride;
    const heading = node('th', null, 'stride-heading');
    heading.colSpan = count;
    heading.scope = 'colgroup';
    heading.append(document.createTextNode('抽取 ' + stride + ' 点'));
    heading.append(node('span', count + ' 相位'));
    groupRow.append(heading);
  }
  const phaseRow = node('tr');
  phaseRow.append(node('th', '窗宽 ↓ / 相位 →'));
  for (const stride of [1, 2, 5, 10]) {
    for (let phase = 0; phase < stride; phase += 1) {
      const heading = node('th', 'p' + phase, 'phase-heading');
      heading.scope = 'col';
      phaseRow.append(heading);
    }
  }
  head.replaceChildren(groupRow, phaseRow);
  body.replaceChildren();
  for (const [width, rowRules] of grouped) {
    const row = node('tr');
    const header = node('th');
    header.scope = 'row';
    header.append(node('strong', width + ' 点'));
    header.append(node('span', width === 1 ? '不平滑' : '居中均值 · ±' + ((width - 1) / 2) + ' 格', 'row-caption'));
    row.append(header);
    for (const rule of rowRules) {
      const cell = node('td');
      const button = node('button', null, 'rule-cell' + (isReached(rule) ? ' is-reached' : '') + (rule.id === state.analysis.baselineId ? ' is-baseline' : ''));
      button.type = 'button';
      button.dataset.ruleId = rule.id;
      const conclusion = rule.first ? dateLabel(rule.first.time) : '最大值 ' + pointValue(rule.maximum);
      button.setAttribute('aria-label', ruleLabel(rule) + '；' + stateLabel(rule) + '；' + conclusion + (rule.id === state.analysis.baselineId ? '；固定原始基线' : ''));
      button.setAttribute('aria-pressed', String(rule.id === state.selectedId));
      button.tabIndex = rule.id === state.selectedId ? 0 : -1;
      button.append(node('span', isReached(rule) ? '●' : rule.state === 'no-supported-samples' ? '·' : '○', 'cell-mark'));
      button.append(node('span', rule.first ? rule.first.time.slice(11) : rule.state === 'not-reached' ? '未达' : '无点', 'cell-label'));
      button.addEventListener('click', () => selectRule(rule.id));
      cell.append(button);
      row.append(cell);
    }
    body.append(row);
  }
  byId('rule-matrix').caption.textContent = rules.length + ' 种完整读取规则 · 每格保留检出或未达到状态';
  body.addEventListener('keydown', handleMatrixKeys);
}

function handleMatrixKeys(event) {
  const current = event.target.closest('.rule-cell');
  if (!current) return;
  const buttons = [...byId('matrix-body').querySelectorAll('.rule-cell')];
  const index = buttons.indexOf(current);
  if (index < 0) return;
  const rowLength = 18;
  const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -rowLength, ArrowDown: rowLength };
  let target = moves[event.key] === undefined ? null : Math.max(0, Math.min(buttons.length - 1, index + moves[event.key]));
  if (event.key === 'Home') target = Math.floor(index / rowLength) * rowLength;
  if (event.key === 'End') target = Math.min(buttons.length - 1, (Math.floor(index / rowLength) + 1) * rowLength - 1);
  if (target !== null) {
    event.preventDefault();
    buttons.forEach((button, buttonIndex) => { button.tabIndex = buttonIndex === target ? 0 : -1; });
    buttons[target].focus();
  }
}

function renderSummary() {
  const summary = state.analysis.summary;
  const rules = state.analysis.rules;
  byId('station-label').textContent = manifest.station.name + ' · ' + manifest.station.id;
  byId('window-label').textContent = manifest.window.startUtc.slice(0, 10) + ' → ' + manifest.window.endInclusiveUtc.slice(0, 10) + ' · ' + manifest.window.rowCount + ' 点';
  byId('threshold-label').textContent = (state.analysis.thresholdMillimetres / 1000).toFixed(2) + ' m ' + manifest.datum + ' · ≥';
  byId('detected-count').textContent = summary.detected;
  byId('total-count').textContent = summary.total;
  byId('survival-ledger').replaceChildren(...rules.map(rule => node('span', null, 'ledger-mark' + (isReached(rule) ? ' is-reached' : ''))));
  const timeCounts = new Map();
  for (const rule of rules) if (rule.first) timeCounts.set(rule.first.time, (timeCounts.get(rule.first.time) ?? 0) + 1);
  const times = [...timeCounts.keys()].sort();
  byId('surviving-time').textContent = times.length === 1 ? dateLabel(times[0]) : times.length ? dateLabel(times[0]) + ' — ' + dateLabel(times.at(-1)) : '没有检出时刻';
  byId('survival-statement').textContent = times.length === 1
    ? summary.detected + ' 条规则留下同一个时刻；' + summary.notReached + ' 条规则没有留下时刻。'
    : summary.detected + ' 条规则检出，' + summary.notReached + ' 条有效读取规则未达到。';
  byId('family-tally').textContent = summary.total + ' 条规则 · ' + summary.detected + ' 条有检出时刻 · ' + summary.notReached + ' 条未达到 · ' + summary.unsupported + ' 条无支持点';
  byId('processing-order').textContent = state.analysis.processingOrder;
  byId('model-boundary').textContent = state.analysis.boundary + '\n\n来源解释：' + manifest.quality.interpretation + '\n\n基准边界：' + manifest.datumBoundary;
  const source = manifest.sources.find(item => item.id === 'levels');
  const sourceBlock = node('div', null, 'source-entry');
  sourceBlock.append(node('p', source.citation));
  sourceBlock.append(node('p', source.bytes.toLocaleString('en-US') + ' bytes · SHA-256'));
  sourceBlock.append(node('p', source.sha256, 'source-hash'));
  const link = node('a', '原始查询 ↗');
  link.href = source.url;
  link.target = '_blank';
  link.rel = 'noreferrer';
  sourceBlock.append(link);
  sourceBlock.append(node('p', manifest.quality.verifiedRows + ' 条质量标记 ' + manifest.quality.qualityValues.join(' / ') + '；' + manifest.quality.flagValues.join(' / ') + '。verified 不是零误差。'));
  const licenseLink = node('a', manifest.license.label + ' ↗');
  licenseLink.href = manifest.license.url;
  licenseLink.target = '_blank';
  licenseLink.rel = 'noreferrer';
  sourceBlock.append(licenseLink);
  sourceBlock.append(node('p', manifest.license.boundary));
  byId('source-details').replaceChildren(sourceBlock);
  for (const id of ['survivors-toggle', 'guide-smoothing', 'guide-phase', 'export-json']) byId(id).disabled = false;
}

function selectionPoint(rule) { return rule.first ?? rule.maximum ?? rule.coverage.firstIndex; }

function selectRule(id, options = {}) {
  if (!ruleById(id)) return;
  state.selectedId = id;
  if (!options.preserveGuide) {
    state.guide = null;
    state.guideStep = 0;
    renderGuide();
  }
  for (const button of document.querySelectorAll('.rule-cell')) {
    const selected = button.dataset.ruleId === id;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  for (const button of byId('survivor-list').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.ruleId === id));
  const rule = ruleById(id);
  const baseline = ruleById(state.analysis.baselineId);
  byId('selected-rule-id').textContent = rule.id + ' · ' + ruleLabel(rule);
  byId('baseline-rule-id').textContent = baseline.id + ' · ' + ruleLabel(baseline);
  byId('comparison-note').textContent = rule.id === baseline.id
    ? '当前规则就是固定原始基线：一份相同的证据，两处并列。选择别的格子只替换左侧，右侧不动。'
    : isReached(rule) && isReached(baseline) && rule.first.time === baseline.first.time
      ? '当前规则与原始基线都在 ' + dateLabel(rule.first.time) + ' 留下时刻；相同的时间标签不代表两种规则相同，也不说明没达到的规则。'
      : '当前：' + stateLabel(rule) + '；基线：' + stateLabel(baseline) + '。同一份记录、同一个阈值，仅读取规则不同。';
  const point = selectionPoint(rule);
  state.inspectedIndex = typeof point === 'number' ? point : point ? point.index : rule.coverage.firstIndex ?? 0;
  renderEvidence(byId('selected-evidence'), rule, rule.id === baseline.id);
  renderEvidence(byId('baseline-evidence'), baseline, true);
  renderTrace();
  renderInspector(state.inspectedIndex);
  if (options.focus) document.querySelector('.rule-cell[data-rule-id="' + CSS.escape(id) + '"]')?.focus();
}

function appendSupport(parent, point, label) {
  if (!point) return;
  const support = node('div', null, 'support-list');
  support.append(node('span', label + ' · 原始支持 index'));
  for (const index of point.support) {
    const button = node('button', index, 'support-button');
    button.type = 'button';
    button.dataset.index = String(index);
    button.setAttribute('aria-pressed', String(index === state.inspectedIndex));
    button.addEventListener('click', () => inspectIndex(index));
    support.append(button);
  }
  parent.append(support);
}

function appendPoint(parent, title, point) {
  if (!point) return;
  const block = node('div', null, 'proof-point');
  const header = node('div', null, 'point-header');
  header.append(node('h4', title));
  header.append(node('strong', pointValue(point)));
  block.append(header);
  block.append(node('p', dateLabel(point.time), 'point-time'));
  block.append(node('p', point.sumMillimetres + ' mm 点值之和 ÷ ' + point.divisor + ' 个支持点；判定不先四舍五入。', 'exact-sum'));
  appendSupport(block, point, title);
  parent.append(block);
}

function renderEvidence(container, rule, isBaseline) {
  const fragment = document.createDocumentFragment();
  fragment.append(node('p', ruleLabel(rule), 'rule-description'));
  const reached = isReached(rule);
  fragment.append(node('p', stateLabel(rule), 'result-state ' + stateClass(rule)));
  fragment.append(node('p', ruleTime(rule), 'evidence-time'));
  if (reached) {
    fragment.append(node('p', '窗口 ' + dateLabel(rule.coverage.firstTime) + ' — ' + dateLabel(rule.coverage.lastTime) + ' · ' + rule.sampleCount + ' 个有效保留点', 'evidence-date'));
    const proof = rule.state === 'reached'
      ? '首次达到：' + pointValue(rule.first) + ' ≥ ' + (state.analysis.thresholdMillimetres / 1000).toFixed(2) + ' m。前一个保留点为 ' + pointValue(rule.previous) + '；首次之前的保留点最大为 ' + pointValue(rule.prefixMaximum) + '。'
      : '窗口第一个有效保留点 ' + pointValue(rule.first) + ' 已达到 ' + (state.analysis.thresholdMillimetres / 1000).toFixed(2) + ' m；窗口开始前没有有效支持点，因此不称为窗口内首次交叉。';
    fragment.append(node('p', proof, 'proof-sentence'));
    const points = node('div', null, 'proof-points');
    if (rule.state === 'reached') {
      appendPoint(points, '前一个保留点', rule.previous);
      appendPoint(points, '首次达到阈值', rule.first);
      appendPoint(points, '此前保留点最大值', rule.prefixMaximum);
    } else appendPoint(points, '首个有效保留点', rule.first);
    fragment.append(points);
  } else if (rule.state === 'not-reached') {
    fragment.append(node('p', '有效覆盖 ' + dateLabel(rule.coverage.firstTime) + ' — ' + dateLabel(rule.coverage.lastTime) + ' · ' + rule.sampleCount + ' 点 · 居中窗口边缘不计 ' + rule.coverage.edgeExcluded + ' 点', 'evidence-date'));
    fragment.append(node('p', '未达到的证明：全体有效保留点最大值 ' + pointValue(rule.maximum) + ' < ' + (state.analysis.thresholdMillimetres / 1000).toFixed(2) + ' m。', 'proof-sentence'));
    const points = node('div', null, 'proof-points');
    appendPoint(points, '全体保留点最大值', rule.maximum);
    fragment.append(points);
  } else {
    fragment.append(node('p', '有效覆盖 ' + dateLabel(rule.coverage.firstTime) + ' — ' + dateLabel(rule.coverage.lastTime) + ' · ' + rule.sampleCount + ' 点', 'evidence-date'));
    fragment.append(node('p', rule.state === 'no-supported-samples' ? '这一规则没有有效保留点；这是无支持，不冒充“完整覆盖且低于阈值”。' : '规则状态需要单独解释，不能把首个保留点已达阈值写作区间内首次交叉。', 'proof-sentence'));
    if (rule.maximum) {
      const points = node('div', null, 'proof-points');
      appendPoint(points, '有效覆盖内最大值', rule.maximum);
      fragment.append(points);
    }
  }
  if (isBaseline) fragment.append(node('p', '固定基线始终是同一份原始六分钟记录：单点、不抽稀、相位 0。', 'coverage-note'));
  container.replaceChildren(fragment);
}

function guideSelect(which) {
  state.guide = which;
  state.guideStep = 0;
  renderGuide();
  selectRule(guidePaths[which].ids[0], { preserveGuide: true });
}

function renderGuide() {
  const active = state.guide ? guidePaths[state.guide] : null;
  for (const [key, id] of [['smoothing', 'guide-smoothing'], ['phase', 'guide-phase']]) byId(id).setAttribute('aria-pressed', String(state.guide === key));
  const trail = byId('guide-trail');
  trail.replaceChildren();
  byId('guide-previous').disabled = !active || state.guideStep === 0;
  byId('guide-next').disabled = !active || state.guideStep >= active.ids.length - 1;
  byId('guide-next').textContent = active && state.guideStep === active.ids.length - 2 ? '完成这一步 →' : '下一步 →';
  if (!active) {
    byId('guide-description').textContent = '选择一条“只改变一件事”的导览；也可以直接点选任一规则。';
    return;
  }
  active.ids.forEach((id, index) => {
    if (index) trail.append(node('span', '→', 'step-arrow'));
    const rule = ruleById(id);
    const button = node('button', (index + 1) + ' · ' + rule.id, 'guide-step');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(index === state.guideStep));
    button.setAttribute('aria-label', ruleLabel(rule) + '；' + stateLabel(rule) + '；' + ruleTime(rule));
    button.addEventListener('click', () => { state.guideStep = index; renderGuide(); selectRule(id, { preserveGuide: true }); });
    trail.append(button);
  });
  const current = ruleById(active.ids[state.guideStep]);
  const previous = state.guideStep ? ruleById(active.ids[state.guideStep - 1]) : null;
  const difference = previous ? '上一步：' + stateLabel(previous) + '（' + ruleTime(previous) + '）；现在：' + stateLabel(current) + '（' + ruleTime(current) + '）。' : '起点：' + stateLabel(current) + '（' + ruleTime(current) + '）。';
  byId('guide-description').textContent = active.description + ' ' + difference;
}

function toggleSurvivors() {
  state.survivorsOnly = !state.survivorsOnly;
  byId('survivors-toggle').setAttribute('aria-pressed', String(state.survivorsOnly));
  byId('survivors-toggle').textContent = state.survivorsOnly ? '把所有未达到规则放回来 ↗' : '试着只看检出的时刻 ↗';
  byId('matrix-view').hidden = state.survivorsOnly;
  byId('survivor-view').hidden = !state.survivorsOnly;
}

function buildSurvivors() {
  const detected = state.analysis.rules.filter(isReached);
  const missing = state.analysis.summary.total - detected.length;
  byId('hidden-note').textContent = '当前只展示 ' + detected.length + ' 条有检出时刻的规则。另有 ' + missing + ' 条完整规则被收起；总分母仍是 ' + state.analysis.summary.total + '。';
  const list = byId('survivor-list');
  list.replaceChildren();
  for (const rule of detected) {
    const button = node('button', null, 'survivor-button');
    button.type = 'button';
    button.dataset.ruleId = rule.id;
    button.setAttribute('aria-pressed', String(rule.id === state.selectedId));
    button.append(node('small', rule.id));
    button.append(node('strong', dateLabel(rule.first.time)));
    button.append(node('span', ruleLabel(rule)));
    button.append(node('small', stateLabel(rule)));
    button.addEventListener('click', () => selectRule(rule.id));
    list.append(button);
  }
}

function svgElement(tag, attributes = {}, text) {
  const element = document.createElementNS(namespace, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  if (text !== undefined) element.textContent = String(text);
  return element;
}

function evidencePoints(rule) {
  const entries = rule.state === 'reached'
    ? [['previous', rule.previous], ['first', rule.first], ['prefix maximum', rule.prefixMaximum]]
    : rule.state === 'already-above-at-first-supported' ? [['first', rule.first]] : [['maximum', rule.maximum]];
  return entries.filter(([, point]) => point);
}

function renderTrace() {
  const svg = byId('trace-chart');
  const rule = ruleById(state.selectedId);
  const baseline = ruleById(state.analysis.baselineId);
  const point = selectionPoint(rule);
  const focus = Math.max(0, Math.min(state.model.rows.length - 1, state.inspectedIndex ?? (typeof point === 'number' ? point : point?.index) ?? 0));
  const start = Math.max(0, focus - 18);
  const end = Math.min(state.model.rows.length - 1, focus + 18);
  const rows = state.model.rows.slice(start, end + 1);
  const currentPoints = evidencePoints(rule).map(([, value]) => value);
  const baselinePoints = evidencePoints(baseline).map(([, value]) => value);
  const allProcessed = [
    ...baselinePoints.map(value => ({ ...value, label: '固定基线', baseline: true })),
    ...(rule.id === baseline.id ? [] : currentPoints.map(value => ({ ...value, label: '当前规则', baseline: false })))
  ];
  const support = new Set([...currentPoints, ...baselinePoints].flatMap(value => value.support));
  const threshold = state.analysis.thresholdMillimetres / 1000;
  const values = [...rows.map(row => row.millimetres / 1000), threshold, ...allProcessed.map(value => value.sumMillimetres / value.divisor / 1000)];
  let low = Math.min(...values);
  let high = Math.max(...values);
  const padding = Math.max((high - low) * .15, .02);
  low -= padding;
  high += padding;
  const left = 62;
  const right = 930;
  const top = 25;
  const bottom = 255;
  const span = Math.max(1, end - start);
  const x = index => left + (index - start) / span * (right - left);
  const y = value => bottom - (value - low) / (high - low) * (bottom - top);
  const children = [
    svgElement('title', { id: 'trace-title' }, '原始水位与当前规则证据'),
    svgElement('desc', { id: 'trace-description' }, '原始记录 index ' + start + ' 至 ' + end + '。实心点是原始报告，空心圆为当前规则或原始基线的处理证据；点击实心点读取其原始值、q 与 f。'),
  ];
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = low + (high - low) * tick / 4;
    children.push(svgElement('line', { x1: left, x2: right, y1: y(value), y2: y(value), class: 'chart-grid' }));
    children.push(svgElement('text', { x: left - 8, y: y(value) + 3, 'text-anchor': 'end' }, value.toFixed(2)));
  }
  children.push(svgElement('line', { x1: left, x2: right, y1: y(threshold), y2: y(threshold), class: 'threshold-line' }));
  children.push(svgElement('text', { x: right - 2, y: y(threshold) - 6, 'text-anchor': 'end' }, '阈值 ' + threshold.toFixed(2) + ' m MLLW'));
  const path = rows.map((row, index) => (index ? 'L' : 'M') + x(row.index).toFixed(2) + ',' + y(row.millimetres / 1000).toFixed(2)).join(' ');
  children.push(svgElement('path', { d: path, class: 'raw-line' }));
  for (const row of rows) {
    const circle = svgElement('circle', { cx: x(row.index), cy: y(row.millimetres / 1000), r: row.index === focus ? 4.4 : support.has(row.index) ? 3.1 : 2, class: 'raw-point' + (support.has(row.index) ? ' is-support' : '') + (row.index === focus ? ' is-inspected' : '') });
    const group = svgElement('g', { tabindex: '0', role: 'button', class: 'source-point-button', 'aria-label': '读取原始 data[' + row.index + ']，' + dateLabel(row.time) + '，' + row.valueText + ' 米，q=' + row.quality + '，f=' + row.flags });
    group.append(circle, svgElement('title', {}, 'data[' + row.index + '] · ' + row.time + ' UTC · ' + row.valueText + ' m · q=' + row.quality + ' · f=' + row.flags));
    group.addEventListener('click', () => inspectIndex(row.index));
    group.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); inspectIndex(row.index); } });
    children.push(group);
  }
  for (const processed of allProcessed) {
    if (processed.index < start || processed.index > end) continue;
    const marker = svgElement('circle', { cx: x(processed.index), cy: y(processed.sumMillimetres / processed.divisor / 1000), r: processed.baseline ? 10 : 7, class: 'processed-point' + (processed.baseline ? ' baseline-processed' : '') });
    marker.append(svgElement('title', {}, processed.label + ' · index ' + processed.index + ' · ' + pointValue(processed)));
    children.push(marker);
  }
  for (const index of [...new Set([start, focus, end])]) {
    const row = state.model.rows[index];
    children.push(svgElement('text', { x: x(index), y: 282, 'text-anchor': index === start ? 'start' : index === end ? 'end' : 'middle' }, '#' + index + ' · ' + row.time.slice(5) + ' UTC'));
  }
  children.push(svgElement('text', { x: left, y: 13 }, rule.id + ' · 局部原始索引 ' + start + '–' + end));
  svg.replaceChildren(...children);
  byId('trace-caption').textContent = '空心小圆为当前规则证据，大虚线圆为固定基线证据；同一索引的两种值均保留。已选原始 data[' + focus + ']。实心点可点击。';
}

function inspectIndex(index) {
  if (!Number.isInteger(index) || index < 0 || index >= state.model.rows.length) return;
  state.inspectedIndex = index;
  for (const button of document.querySelectorAll('.support-button')) button.setAttribute('aria-pressed', String(Number(button.dataset.index) === index));
  renderTrace();
  renderInspector(index);
}

function renderInspector(index) {
  const row = state.model.rows[index];
  if (!row) return;
  const container = byId('raw-record');
  const heading = node('div', null, 'raw-record-title');
  heading.append(node('strong', 'data[' + row.index + ']'));
  heading.append(node('span', dateLabel(row.time)));
  const fields = node('dl', null, 'raw-fields');
  for (const [label, value] of [['原始水位 / m', row.valueText], ['质量 / q', row.quality], ['标记 / f', row.flags]]) {
    const field = node('div');
    field.append(node('dt', label));
    field.append(node('dd', value));
    fields.append(field);
  }
  container.replaceChildren(heading, fields, node('p', 'SHA-256 固定来源记录 · 序号是数组索引，不是文件物理行；此处显示源文本数值 ' + row.valueText + '，没有格式化舍入。', 'raw-quality-note'));
}

function exportJson() {
  const button = byId('export-json');
  if (!state.model || !state.analysis) return;
  button.disabled = true;
  try {
    const payload = {
      format: 'everone-surviving-times-evidence',
      version: 1,
      createdAtUtc: new Date().toISOString(),
      manifest: structuredClone(manifest),
      sourceVerification: { id: 'levels', bytes: state.model.bytes, sha256: state.model.sha256, verified: true },
      sourceResponseText: state.sourceText,
      model: { station: structuredClone(state.model.station), rows: structuredClone(state.model.rows), stepMinutes: state.model.stepMinutes, unit: state.model.unit, datum: state.model.datum },
      analysis: structuredClone(state.analysis),
      selectedRule: structuredClone(ruleById(state.selectedId)),
    };
    const blobUrl = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json;charset=utf-8' }));
    const link = node('a');
    link.href = blobUrl;
    link.download = 'surviving-times-' + state.selectedId + '.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1200);
    byId('export-status').textContent = '已生成含 ' + state.analysis.rules.length + ' 条规则和完整原始记录的 JSON；没有上传或自动保存。';
  } catch (error) {
    byId('export-status').textContent = error instanceof Error ? error.message : '生成失败；页面分析仍在。';
  } finally {
    button.disabled = false;
  }
}

async function initialize() {
  try {
    if (!globalThis.crypto?.subtle) throw new Error('浏览器未提供 SHA-256 校验能力；未解析或显示来源数据。');
    const source = manifest.sources.find(item => item.id === 'levels');
    if (!source || !source.file.startsWith('data/') || source.file.includes('..') || !Number.isSafeInteger(source.bytes) || !/^[a-f0-9]{64}$/.test(source.sha256)) throw new Error('固定来源清单不完整；拒绝读取。');
    const response = await fetch(new URL(source.file, import.meta.url), { cache: 'no-store' });
    if (!response.ok) throw new Error('本地固定档案读取失败：HTTP ' + response.status + '。');
    const raw = await response.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', raw);
    const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    if (raw.byteLength !== source.bytes || hash !== source.sha256) throw new Error('档案指纹不符；期望 ' + source.bytes + ' bytes / ' + source.sha256 + '，实际 ' + raw.byteLength + ' bytes / ' + hash + '。未展示任何推测结果。');
    const model = parseWaterLevels(raw);
    if (model.rows.length !== manifest.window.rowCount || model.stepMinutes !== manifest.window.stepMinutes || model.unit !== manifest.units || model.datum !== manifest.datum || model.station.id !== manifest.station.id) throw new Error('源档案与固定清单的站点、时间网格、单位或基准不一致。');
    const analysis = analyzeRuleFamily(model);
    state.model = { ...model, bytes: raw.byteLength, sha256: hash };
    state.sourceText = new TextDecoder().decode(raw);
    state.analysis = analysis;
    state.selectedId = analysis.baselineId;
    const baseline = ruleById(analysis.baselineId);
    state.inspectedIndex = baseline.first?.index ?? baseline.maximum?.index ?? 0;
    renderSummary();
    buildMatrix();
    buildSurvivors();
    renderGuide();
    selectRule(analysis.baselineId);
    byId('instrument').setAttribute('aria-busy', 'false');
    setStatus('本地固定档案已核对：' + raw.byteLength.toLocaleString('en-US') + ' bytes · SHA-256 一致 · ' + model.rows.length + ' 条六分钟报告。规则分析已完成；无网络取数、上传或自动保存。');
  } catch (error) {
    byId('instrument').setAttribute('aria-busy', 'false');
    setStatus(error instanceof Error ? error.message : '本地档案读取失败。未生成分析。', true);
    byId('rule-matrix').caption.textContent = '档案核对失败；未生成规则结果。';
  }
}

byId('survivors-toggle').addEventListener('click', toggleSurvivors);
byId('guide-smoothing').addEventListener('click', () => guideSelect('smoothing'));
byId('guide-phase').addEventListener('click', () => guideSelect('phase'));
byId('guide-previous').addEventListener('click', () => {
  if (!state.guide || state.guideStep <= 0) return;
  state.guideStep -= 1;
  const id = guidePaths[state.guide].ids[state.guideStep];
  renderGuide();
  selectRule(id, { preserveGuide: true });
});
byId('guide-next').addEventListener('click', () => {
  if (!state.guide || state.guideStep >= guidePaths[state.guide].ids.length - 1) return;
  state.guideStep += 1;
  const id = guidePaths[state.guide].ids[state.guideStep];
  renderGuide();
  selectRule(id, { preserveGuide: true });
});
byId('export-json').addEventListener('click', exportJson);
initialize();
