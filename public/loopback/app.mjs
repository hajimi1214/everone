import manifest from './data.json' with { type: 'json' };
import { analyzeLoopback } from './engine.mjs';

const element = id => document.getElementById(id);
const svgNamespace = 'http://www.w3.org/2000/svg';
let archive = null;
let analysis = null;
let sourceCheck = null;
let selectedIndex = null;

function appendCell(row, value) { const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell); }
function addSvg(svg, name, attrs, label = '') { const node = document.createElementNS(svgNamespace, name); for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value)); node.textContent = label; svg.append(node); return node; }
function formatNumber(value, digits = 0) { return value === null || value === undefined ? '—' : Number(value).toFixed(digits); }
function directionLabel(direction) { return direction === 'first' ? '首条报告' : direction === 'rising' ? '水位上升' : direction === 'falling' ? '水位下降' : '水位未变'; }
function showControlError(message) { element('error-message').hidden = false; element('error-message').textContent = '筛选无效；保留上一次有效结果。' + message; element('export-json').disabled = true; }
function clearError() { element('error-message').hidden = true; element('error-message').textContent = ''; }

function renderPlot() {
  const svg = element('plot');
  svg.replaceChildren();
  svg.setAttribute('viewBox', '0 0 960 330');
  const heightMin = 24.25;
  const heightMax = 24.99;
  const flowMin = -1000;
  const flowMax = 4000;
  const x = index => 58 + index / (analysis.pairs.length - 1) * 875;
  const yHeight = value => 24 + (heightMax - value) / (heightMax - heightMin) * 260;
  const yFlow = value => 24 + (flowMax - value) / (flowMax - flowMin) * 260;
  addSvg(svg, 'text', { x: 58, y: 18, fill: '#286d6a', 'font-size': 12 }, '水位 H (ft)');
  addSvg(svg, 'text', { x: 935, y: 18, fill: '#b36243', 'font-size': 12, 'text-anchor': 'end' }, '流量 Q (ft³/s)');
  for (let tick = 0; tick <= 4; tick += 1) {
    const index = tick * 108;
    const current = analysis.pairs[Math.min(index, analysis.pairs.length - 1)];
    addSvg(svg, 'line', { x1: x(index), x2: x(index), y1: 22, y2: 294, stroke: '#d5ddd3', 'stroke-width': 1 });
    addSvg(svg, 'text', { x: x(index), y: 314, fill: '#5b6b60', 'font-size': 10, 'text-anchor': tick === 0 ? 'start' : tick === 4 ? 'end' : 'middle' }, current.time.slice(5, 16).replace('T', ' '));
  }
  let level = '';
  let discharge = '';
  const highlighted = [];
  analysis.pairs.forEach((record, index) => {
    const selected = record.height >= Number(element('height-min').value) && record.height < Number(element('height-max').value);
    level += (index ? 'L' : 'M') + x(index).toFixed(2) + ' ' + yHeight(record.height).toFixed(2);
    discharge += (index ? 'L' : 'M') + x(index).toFixed(2) + ' ' + yFlow(record.discharge).toFixed(2);
    if (selected || record.height === analysis.exactHeight) {
      highlighted.push({ record, index });
    }
  });
  addSvg(svg, 'path', { d: level, fill: 'none', stroke: '#286d6a', 'stroke-width': 1.5, opacity: .8 });
  addSvg(svg, 'path', { d: discharge, fill: 'none', stroke: '#b36243', 'stroke-width': 1, opacity: .28, 'pointer-events': 'none' });
  for (const { record, index } of highlighted) {
      const dot = addSvg(svg, 'circle', { cx: x(index), cy: yFlow(record.discharge), r: record.height === analysis.exactHeight ? 4.5 : 3, fill: record.height === analysis.exactHeight ? '#9c452d' : '#b36243', tabindex: 0, role: 'button', 'aria-label': record.time + ', 水位 ' + record.height + ' ft, 流量 ' + record.discharge + ' ft³/s' });
      dot.addEventListener('click', () => selectRecord(index));
      dot.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectRecord(index); } });
  }
  if (selectedIndex !== null) {
    const record = analysis.pairs[selectedIndex];
    addSvg(svg, 'line', { x1: x(selectedIndex), x2: x(selectedIndex), y1: 20, y2: 295, stroke: '#263b33', 'stroke-dasharray': '4 4' });
    addSvg(svg, 'circle', { cx: x(selectedIndex), cy: yFlow(record.discharge), r: 6, fill: '#263b33', stroke: '#fff', 'stroke-width': 2 });
  }
}

function selectRecord(index) {
  selectedIndex = index;
  const record = analysis.pairs[index];
  element('selected-context').textContent = record.time + ' · H ' + record.height.toFixed(2) + ' ft · Q ' + record.discharge + ' ft³/s · 前一水位 ' + (record.previousHeight === null ? '无' : record.previousHeight.toFixed(2) + ' ft') + ' · 后一水位 ' + (record.nextHeight === null ? '无' : record.nextHeight.toFixed(2) + ' ft') + ' · 相邻方向 ' + record.direction;
  renderPlot();
}

function render() {
  const nextAnalysis = analyzeLoopback(archive, {
    heightMin: Number(element('height-min').value),
    heightMax: Number(element('height-max').value),
    exactHeight: 24.73,
    directionMode: element('direction-mode').value
  });
  analysis = nextAnalysis;
  const summary = analysis.selected.summary;
  element('band-summary').textContent = summary.count + ' 对 · Q ' + formatNumber(summary.min, 1) + '–' + formatNumber(summary.max, 1) + ' ft³/s · 跨度 ' + formatNumber(summary.span, 1);
  element('median').textContent = formatNumber(summary.median, 1);
  element('mean').textContent = formatNumber(summary.mean, 1);
  element('exact-count').textContent = analysis.exact.summary.count + ' 个时间点';
  element('exact-range').textContent = formatNumber(analysis.exact.summary.min, 1) + ' 至 ' + formatNumber(analysis.exact.summary.max, 1) + ' ft³/s';
  element('table-note').textContent = '精确 H = 24.73 ft 有 ' + analysis.exact.summary.count + ' 次报告，对应 ' + analysis.exact.summary.min + ' 至 ' + analysis.exact.summary.max + ' ft³/s；带宽使用半开区间 [' + analysis.band.min.toFixed(2) + ', ' + analysis.band.maxExclusive.toFixed(2) + ')。';
  const body = element('records-body');
  body.replaceChildren();
  for (const record of analysis.selected.records) {
    const row = document.createElement('tr');
    row.tabIndex = 0;
    row.dataset.direction = record.direction;
    if (record.index === selectedIndex) row.dataset.selected = 'true';
    appendCell(row, record.time);
    appendCell(row, record.height.toFixed(2));
    appendCell(row, record.discharge);
    appendCell(row, record.direction === 'rising' ? '上升' : record.direction === 'falling' ? '下降' : record.direction === 'unchanged' ? '未变' : '首条');
    appendCell(row, record.previousHeight === null ? '—' : record.previousHeight.toFixed(2) + ' → ' + record.height.toFixed(2) + (record.nextHeight === null ? '' : ' → ' + record.nextHeight.toFixed(2)));
    row.addEventListener('click', () => selectRecord(record.index));
    row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectRecord(record.index); } });
    body.append(row);
  }
  const groups = element('direction-summary');
  groups.replaceChildren();
  for (const group of analysis.groups) {
    const item = document.createElement('li');
    item.textContent = directionLabel(group.direction) + '：' + group.summary.count + ' 对，流量中位数 ' + formatNumber(group.summary.median, 1) + ' ft³/s';
    groups.append(item);
  }
  if (!analysis.selected.records.some(record => record.index === selectedIndex)) selectedIndex = analysis.selected.records[0]?.index ?? null;
  if (selectedIndex !== null) selectRecord(selectedIndex);
  else { element('selected-context').textContent = '当前模式下没有观测；可扩大水位带或切回“仅水位带”。'; renderPlot(); }
  clearError();
  element('export-json').disabled = false;
}

function exportEvidence() {
  if (!analysis || !sourceCheck?.verified) return;
  const payload = { schemaVersion: 1, kind: 'everone-loopback-witness', sourceCheck, parameters: { heightMin: analysis.band.min, heightMaxExclusive: analysis.band.maxExclusive, directionMode: analysis.selected.directionMode }, exact: analysis.exact, band: analysis.band.summary, selected: analysis.selected.summary, groups: analysis.groups.map(group => ({ direction: group.direction, summary: group.summary })), selectedRecord: selectedIndex === null ? null : analysis.pairs[selectedIndex] };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'loopback-USGS-05536890.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fail(message) {
  archive = null;
  analysis = null;
  element('workspace').hidden = true;
  element('source-state').dataset.state = 'error';
  element('source-state').textContent = '来源核验或分析失败；未显示结果。';
  element('error-message').hidden = false;
  element('error-message').textContent = message;
  element('export-json').disabled = true;
}

function rerenderFromControl() { if (archive) { try { render(); } catch (error) { showControlError(error.message); } } }
element('height-min').addEventListener('input', rerenderFromControl);
element('height-max').addEventListener('input', rerenderFromControl);
element('direction-mode').addEventListener('change', rerenderFromControl);
element('export-json').addEventListener('click', exportEvidence);
try {
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  worker.addEventListener('error', event => { fail(event.message || 'Loopback worker failed.'); worker.terminate(); });
  worker.addEventListener('message', ({ data }) => {
    if (data.error) { fail(data.error); worker.terminate(); return; }
    if (!data.archive) return;
    archive = data.archive;
    sourceCheck = data.sourceCheck;
    element('workspace').hidden = false;
    element('source-state').dataset.state = 'ok';
    element('source-state').textContent = '两个原始 CSV 的字节数与 SHA-256 已核验 · 433 对准确时间连接';
    render();
    worker.terminate();
  });
  worker.postMessage({ type: 'LOAD_LOOPBACK' });
} catch (error) { fail(error.message); }
