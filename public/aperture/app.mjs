import { analyzeAperture, frontier, summarizeWindows } from './photometry.mjs';

const element = selector => document.querySelector(selector);
const eventWindow = [357.085, 357.165];
const referenceWindows = [[356.7, 357.04], [357.22, 357.55]];
const state = { dataset: null, summary: null, frontier: null, mask: new Set() };

function svgElement(name, attributes = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function textNode(tag, text, attributes = {}) {
  const node = document.createElement(tag); node.textContent = text;
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function pipelineMask() {
  return state.dataset.apertureBits.map((bits, index) => (bits & 2 ? index : -1)).filter(index => index >= 0);
}

function rowIsUsable(row, indices) {
  return Number.isFinite(row.time) && row.quality === 0 && indices.every(index => Number.isFinite(row.flux[index]));
}

function apertureSeries(indices) {
  const rows = state.dataset.rows.filter(row => rowIsUsable(row, indices));
  const reference = rows.filter(row => referenceWindows.some(window => row.time >= window[0] && row.time <= window[1]));
  const baseline = reference.length ? reference.reduce((total, row) => total + indices.reduce((sum, index) => sum + row.flux[index], 0), 0) / reference.length : null;
  return { rows, mean: baseline, values: rows.map(row => ({ time: row.time, value: baseline && Number.isFinite(baseline) ? indices.reduce((sum, index) => sum + row.flux[index], 0) / baseline : null })) };
}

function refreshSummary() {
  const indices = [...state.mask].sort((first, second) => first - second);
  const aperture = analyzeAperture(state.summary, indices);
  element('#selected-pixels').textContent = indices.length + ' / ' + state.summary.collectedIndices.length;
  element('#baseline-value').textContent = Number.isFinite(aperture.baseline) ? aperture.baseline.toFixed(2) : '—';
  element('#event-value').textContent = Number.isFinite(aperture.event) ? aperture.event.toFixed(2) : '—';
  element('#depth-value').textContent = Number.isFinite(aperture.depth) ? (aperture.depth * 100).toFixed(3) + '%' : '无可用值';
  element('#row-status').textContent = state.summary.referenceCount + ' 参考行 · ' + state.summary.eventCount + ' 下降行 · ' + state.summary.acceptedRows.length + ' 共同有效行';
  drawCurve(indices); drawPixels(indices); renderFrontier();
}

function drawPixels(indices) {
  const grid = element('#pixel-grid');
  const restoreIndex = grid.contains(document.activeElement) ? Number(document.activeElement.dataset.index) : null;
  grid.replaceChildren();
  const baselines = state.summary.pixels.filter(pixel => pixel.collected && Number.isFinite(pixel.baseline)).map(pixel => pixel.baseline);
  const maxBaseline = Math.max(...baselines, 1);
  for (const pixel of state.summary.pixels) {
    const label = '像素 ' + (pixel.col + 1) + ',' + (pixel.row + 1) + (pixel.collected ? '；参考光 ' + (pixel.baseline?.toFixed(2) ?? '不可用') : '；未收集');
    const button = textNode('button', '', { type: 'button', class: 'pixel', 'data-index': String(pixel.index), 'aria-pressed': String(indices.includes(pixel.index)), 'aria-label': label });
    button.style.setProperty('--glow', pixel.collected && Number.isFinite(pixel.baseline) ? Math.max(0.12, pixel.baseline / maxBaseline).toFixed(3) : '0');
    if (pixel.collected && (state.dataset.apertureBits[pixel.index] & 2)) button.classList.add('pipeline');
    if (!pixel.collected) { button.classList.add('uncollected'); button.disabled = true; }
    button.append(textNode('b', String(pixel.index + 1)), textNode('span', pixel.collected && pixel.baseline ? (pixel.loss / pixel.baseline * 100).toFixed(2) + '%' : '—'));
    button.addEventListener('click', () => { if (state.mask.has(pixel.index)) state.mask.delete(pixel.index); else state.mask.add(pixel.index); refreshSummary(); });
    grid.append(button);
  }
  if (Number.isSafeInteger(restoreIndex)) grid.querySelector('[data-index="' + restoreIndex + '"]').focus({ preventScroll: true });
  element('#quality-count').textContent = '官方孔径 ' + state.summary.pipelineIndices.length + ' 格 · 可收集 ' + state.summary.collectedIndices.length + ' 格';
}

function drawCurve(indices) {
  const svg = element('#curve'); svg.replaceChildren();
  const series = apertureSeries(indices); const values = series.values.filter(point => Number.isFinite(point.value));
  const allTimes = state.dataset.rows.filter(row => Number.isFinite(row.time)).map(row => row.time);
  const minTime = Math.min(...allTimes), maxTime = Math.max(...allTimes), left = 52, top = 24, width = 680, height = 230;
  const x = time => left + ((time - minTime) / (maxTime - minTime || 1)) * width;
  const finiteValues = values.map(point => point.value); const minValue = Math.min(...finiteValues, 0.985); const maxValue = Math.max(...finiteValues, 1.015);
  const y = value => top + ((maxValue - value) / (maxValue - minValue || 1)) * height;
  svg.append(svgElement('rect', { x: x(eventWindow[0]), y: top, width: x(eventWindow[1]) - x(eventWindow[0]), height, fill: '#d8785b', opacity: 0.16 }));
  for (const tick of [minValue, 1, maxValue]) { const line = svgElement('line', { x1: left, y1: y(tick), x2: left + width, y2: y(tick), stroke: '#34444e', 'stroke-width': 1, 'stroke-dasharray': tick === 1 ? '' : '3 5' }); svg.append(line); const label = svgElement('text', { x: left - 8, y: y(tick) + 4, fill: '#96a5ab', 'font-size': 10, 'text-anchor': 'end' }); label.textContent = tick.toFixed(3); svg.append(label); }
  for (const tick of [minTime, (minTime + maxTime) / 2, maxTime]) { const label = svgElement('text', { x: x(tick), y: top + height + 22, fill: '#96a5ab', 'font-size': 10, 'text-anchor': 'middle' }); label.textContent = tick.toFixed(2); svg.append(label); }
  let segment = [];
  for (const point of series.values) { if (Number.isFinite(point.value)) segment.push(x(point.time).toFixed(2) + ',' + y(point.value).toFixed(2)); else if (segment.length) { svg.append(svgElement('polyline', { points: segment.join(' '), fill: 'none', stroke: '#edc77e', 'stroke-width': 1.8, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' })); segment = []; } }
  if (segment.length) svg.append(svgElement('polyline', { points: segment.join(' '), fill: 'none', stroke: '#edc77e', 'stroke-width': 1.8, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  for (const row of state.dataset.rows) if (Number.isFinite(row.time) && row.quality !== 0) svg.append(svgElement('circle', { cx: x(row.time), cy: top + height + 11, r: 2.4, fill: '#d8785b' }));
  svg.append(svgElement('line', { x1: left, y1: top + height, x2: left + width, y2: top + height, stroke: '#71828a' })); svg.append(svgElement('line', { x1: left, y1: top, x2: left, y2: top + height, stroke: '#71828a' }));
  const title = svgElement('text', { x: left, y: 14, fill: '#abb7b6', 'font-size': 11 }); title.textContent = '归一化收光 · 下降窗 ' + eventWindow[0] + '–' + eventWindow[1] + ' BKJD'; svg.append(title);
}

function renderFrontier() {
  const target = element('#frontier-table'); target.replaceChildren(); const table = document.createElement('table'); table.innerHTML = '<thead><tr><th>纳入像素 k</th><th>最浅相对下降</th><th>像素</th><th>最深相对下降</th><th>像素</th></tr></thead>'; const body = document.createElement('tbody');
  for (const entry of state.frontier.entries) { const row = document.createElement('tr'); const cells = [entry.count, (entry.minimum.depth * 100).toFixed(3) + '%', entry.minimum.indices.map(index => index + 1).join(' · '), (entry.maximum.depth * 100).toFixed(3) + '%', entry.maximum.indices.map(index => index + 1).join(' · ')]; for (const value of cells) row.append(textNode('td', String(value))); body.append(row); }
  table.append(body); target.append(table);
}

function download(data, type, filename) { const url = URL.createObjectURL(new Blob([data], { type })); const link = document.createElement('a'); link.href = url; link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1200); }

async function init() {
  try {
    state.dataset = await fetch('./kepler8-excerpt.json').then(response => { if (!response.ok) throw new Error('数据文件无法读取'); return response.json(); });
    state.summary = summarizeWindows(state.dataset, { event: eventWindow, reference: referenceWindows, qualityZeroOnly: true }); state.frontier = frontier(state.summary); state.mask = new Set(pipelineMask()); refreshSummary();
    element('#window-note').textContent = '作品固定选择 BKJD ' + eventWindow[0] + '–' + eventWindow[1] + ' 作为下降窗，参考窗为 ' + referenceWindows[0][0] + '–' + referenceWindows[0][1] + ' 与 ' + referenceWindows[1][0] + '–' + referenceWindows[1][1] + '。每个像素和每个孔径都使用相同的 ' + state.summary.eventCount + ' 个下降行与 ' + state.summary.referenceCount + ' 个参考行；质量非零、缺时间或共同像素缺失的行不会进入这次数值。';
    element('#source-note').textContent = 'Kepler-8 Q4 TPF excerpt · ' + state.dataset.rows.length + ' rows · ' + state.dataset.fluxUnit + ' · ' + state.dataset.timeSystem + ' · sha256 ' + state.dataset.source.sha256Compressed.slice(0, 16) + '…';
  } catch (error) { element('#window-note').textContent = '未能加载本机摘录：' + error.message; }
}

element('#use-pipeline').addEventListener('click', () => { state.mask = new Set(pipelineMask()); refreshSummary(); }); element('#clear-aperture').addEventListener('click', () => { state.mask = new Set(); refreshSummary(); });
element('#export-json').addEventListener('click', () => { const result = analyzeAperture(state.summary, [...state.mask]); download(JSON.stringify({ kind: 'everone-aperture', version: 1, target: state.dataset.target, source: state.dataset.source, windows: { event: eventWindow, reference: referenceWindows }, selectedPixels: [...state.mask].sort((a, b) => a - b), result, frontier: state.frontier }, null, 2), 'application/json', 'everone-aperture-evidence.json'); });
init();
