import { analyzeWindows, findPeakSwitch } from './engine.mjs';
import { parseEightHourCsv, parseHourlyCsv } from './csv.mjs';

const element = id => document.getElementById(id);
const starts = Array.from({ length: 17 }, (_unused, index) => index + 7);
const svgNamespace = 'http://www.w3.org/2000/svg';
let dataset = null;
let archived = [];
let provenance = null;
let baseline = null;
let current = null;
let sourceCheck = null;
let selected = 10;
let omitted = new Set();
let search = null;
let revision = 0;

function node(tag, text = '', className = '') {
  const result = document.createElement(tag);
  result.textContent = text;
  if (className) result.className = className;
  return result;
}

function svgNode(tag, attributes = {}, text = '') {
  const result = document.createElementNS(svgNamespace, tag);
  for (const [key, value] of Object.entries(attributes)) result.setAttribute(key, value);
  result.textContent = text;
  return result;
}

function hourLabel(hour) { return String(hour).padStart(2, '0') + ':00'; }
function scalarText(mean) { return mean ? mean.value.toFixed(6) : '不足 6 小时'; }
function peakText(analysis) { return analysis.peakStarts.length ? analysis.peakStarts.map(hourLabel).join(' / ') : '无有效窗口'; }
function chosenDate() { return element('date-select').value; }
function showError(message) { element('error').textContent = message; element('error').hidden = false; }
function hideError() { element('error').hidden = true; }

function archiveFor(window) {
  return archived.find(entry => entry.date === chosenDate() && entry.hour === window.start);
}

function selectWindow(start) {
  selected = start;
  render();
}

function renderSummaries() {
  const originalPeak = baseline.windows.find(window => window.start === baseline.peakStarts[0]);
  const currentPeak = current.windows.find(window => window.start === current.peakStarts[0]);
  element('baseline-peak').textContent = peakText(baseline);
  element('baseline-peak-detail').textContent = originalPeak?.mean ? scalarText(originalPeak.mean) + ' ppm · 未截断，仅精确算术' : '当前切片没有足够小时';
  element('current-peak').textContent = peakText(current);
  element('current-peak-detail').textContent = currentPeak?.mean ? scalarText(currentPeak.mean) + ' ppm · 模拟隐藏 ' + omitted.size + ' 项' : '所有窗口都缺少足够小时';
  const records = archived.filter(entry => entry.date === chosenDate());
  if (!records.length) {
    element('archive-peak').textContent = '未提供';
    element('archive-peak-detail').textContent = '换源后不借用其他记录的官方均值';
    return;
  }
  const maximum = Math.max(...records.map(entry => Number(entry.value)));
  element('archive-peak').textContent = records.filter(entry => Number(entry.value) === maximum).map(entry => hourLabel(entry.hour)).join(' / ');
  element('archive-peak-detail').textContent = maximum.toFixed(3) + ' ppm · 三位小数档案口径，不是未截断复算峰';
}

function renderPlot() {
  const svg = element('plot');
  svg.replaceChildren();
  const allMeans = [...baseline.windows, ...current.windows].filter(window => window.mean).map(window => window.mean.value);
  const lower = Math.min(0, ...allMeans);
  const upper = Math.max(0.001, ...allMeans);
  const padding = (upper - lower) * 0.1;
  const minimum = lower - padding;
  const maximum = upper + padding;
  const horizontal = start => 62 + (start - 7) / 16 * 857;
  const vertical = value => 200 - (value - minimum) / (maximum - minimum) * 165;
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = lower + (upper - lower) * tick / 4;
    const height = vertical(value);
    svg.append(svgNode('line', { x1: 58, x2: 924, y1: height, y2: height, stroke: '#c4d2c4', 'stroke-width': 1 }));
    svg.append(svgNode('text', { x: 49, y: height + 4, 'text-anchor': 'end', fill: '#52666b', 'font-size': 11 }, value.toFixed(3)));
  }
  for (const start of starts) {
    svg.append(svgNode('text', { x: horizontal(start), y: 230, 'text-anchor': 'middle', fill: '#52666b', 'font-size': 10 }, hourLabel(start)));
  }
  const selectedWindow = current.windows.find(window => window.start === selected);
  if (selectedWindow) svg.append(svgNode('rect', { x: horizontal(selected) - 13, y: 20, width: 26, height: 190, fill: '#172d33', opacity: 0.06, stroke: '#172d33' }));
  for (const [analysis, color, width] of [[baseline, '#146d58', 2], [current, '#a54868', 3]]) {
    let path = '';
    let open = false;
    for (const window of analysis.windows) {
      if (!window.mean) { open = false; continue; }
      path += (open ? 'L' : 'M') + horizontal(window.start).toFixed(2) + ' ' + vertical(window.mean.value).toFixed(2) + ' ';
      open = true;
      const circle = svgNode('circle', { cx: horizontal(window.start), cy: vertical(window.mean.value), r: window.start === selected ? 5 : 3, fill: color });
      circle.append(svgNode('title', {}, hourLabel(window.start) + ' · ' + scalarText(window.mean) + ' ppm · ' + window.validCount + ' 小时'));
      svg.append(circle);
    }
    svg.prepend(svgNode('path', { d: path, fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  }
}

function renderChoices() {
  element('window-choices').replaceChildren(...current.windows.map(window => {
    const button = node('button', hourLabel(window.start));
    button.type = 'button';
    button.setAttribute('aria-pressed', String(window.start === selected));
    const original = baseline.windows.find(entry => entry.start === window.start);
    button.dataset.changed = String(window.validCount !== original.validCount);
    button.setAttribute('aria-label', '拆开 ' + hourLabel(window.start) + ' 开始的窗口，' + window.validCount + ' 个可用小时，均值 ' + scalarText(window.mean) + ' ppm');
    button.addEventListener('click', () => selectWindow(window.start));
    return button;
  }));
}

function renderAnatomy() {
  const window = current.windows.find(entry => entry.start === selected);
  element('selected-title').textContent = chosenDate() + ' · ' + hourLabel(selected) + ' 起';
  const exact = window.mean?.exact;
  element('selected-formula').textContent = window.mean ? '已有小时值之和 ÷ ' + window.validCount + ' = ' + exact.numerator + '/' + exact.denominator + ' ppm ≈ ' + scalarText(window.mean) + ' ppm' : '只有 ' + window.validCount + ' 个已有小时；本模型不生成均值，也不把缺测补为零。';
  element('slots').replaceChildren(...window.slots.map(slot => {
    const card = node('article', '', 'slot');
    card.dataset.state = slot.omitted ? 'omitted' : slot.value === null ? 'missing' : 'present';
    card.append(node('span', slot.date.slice(5) + ' · ' + hourLabel(slot.hour)), node('strong', slot.omitted || slot.value === null ? '—' : slot.value), node('span', slot.omitted ? '本次模拟隐藏 · 原值 ' + slot.value : slot.value === null ? '来源没有记录' : 'ppm · 原始小时值'), node('span', slot.qualifier ? '限定标记：' + slot.qualifier : '未提供限定标记'));
    return card;
  }));
}

function renderHours() {
  const bySlot = new Map();
  for (const window of current.windows) for (const slot of window.slots) {
    const key = slot.date + 'T' + String(slot.hour).padStart(2, '0');
    if (!bySlot.has(key)) bySlot.set(key, { ...slot, incidence: 0, selected: false });
    bySlot.get(key).incidence += 1;
    if (window.start === selected) bySlot.get(key).selected = true;
  }
  element('hours').replaceChildren(...[...bySlot.values()].map(slot => {
    const button = node('button', '', 'hour-tile');
    button.type = 'button';
    button.disabled = slot.id === null;
    button.dataset.omitted = String(slot.omitted);
    button.dataset.selected = String(slot.selected);
    button.setAttribute('aria-pressed', String(slot.omitted));
    button.setAttribute('aria-label', slot.date + ' ' + hourLabel(slot.hour) + '，' + (slot.value === null ? '来源缺测' : slot.value + ' ppm，' + (slot.omitted ? '已模拟隐藏，点击恢复' : '点击模拟隐藏')) + '，进入 ' + slot.incidence + ' 扇窗口');
    const stick = node('span', '', 'stick');
    stick.style.height = (slot.value === null ? 3 : Math.min(55, Math.max(3, Math.abs(Number(slot.value)) * 1000))) + 'px';
    button.append(node('small', slot.date.slice(5)), stick, node('strong', hourLabel(slot.hour)), node('span', slot.value ?? '缺测'), node('small', '进入 ' + slot.incidence + ' 窗'));
    if (slot.id) button.addEventListener('click', () => {
      if (omitted.has(slot.id)) omitted.delete(slot.id); else omitted.add(slot.id);
      render();
    });
    return button;
  }));
  const affected = current.windows.filter(window => window.slots.some(slot => slot.omitted)).length;
  element('omission-status').textContent = '模拟隐藏 ' + omitted.size + ' 个已有小时，影响 ' + affected + ' / 17 扇窗口。点按小时可切换；缺测不是零，源文件没有改动。';
}

function renderLedger() {
  let matches = 0;
  let comparisons = 0;
  element('ledger').replaceChildren(...current.windows.map(window => {
    const original = baseline.windows.find(entry => entry.start === window.start);
    const official = archiveFor(window);
    const row = node('tr');
    row.dataset.selected = String(window.start === selected);
    const selectCell = node('td');
    const button = node('button', hourLabel(window.start));
    button.type = 'button';
    button.addEventListener('click', () => selectWindow(window.start));
    selectCell.append(button);
    row.append(selectCell, node('td', original.validCount + ' / ' + window.validCount), node('td', scalarText(original.mean)), node('td', original.truncatedPpm ?? '—'));
    const comparison = node('td', official ? Number(official.value).toFixed(3) : '未提供');
    if (official && original.truncatedPpm !== null) {
      const match = Number(official.value) === Number(original.truncatedPpm) && official.observationCount === original.validCount;
      comparison.dataset.match = match ? 'yes' : 'no';
      comparison.textContent += match ? ' ✓' : ' ≠';
      matches += Number(match);
      comparisons += 1;
    }
    const affectedHours = window.slots.filter(slot => slot.omitted).map(slot => slot.date.slice(5) + ' ' + hourLabel(slot.hour)).join('，');
    row.append(comparison, node('td', scalarText(window.mean)), node('td', affectedHours || '—'));
    return row;
  }));
  element('match-count').textContent = comparisons ? '原始复算 / 官方：' + matches + '/' + comparisons + ' 值及小时数一致' : '此来源无配套官方滚窗值';
}

function render() {
  if (!dataset || !baseline) return;
  current = analyzeWindows(dataset.hours, { date: chosenDate(), starts, omitted: [...omitted] });
  renderSummaries();
  renderPlot();
  renderChoices();
  renderAnatomy();
  renderHours();
  renderLedger();
  element('reset').disabled = omitted.size === 0;
  element('export').disabled = false;
}

function resetSearch() {
  search = null;
  element('search-witness').hidden = true;
  element('search-status').textContent = '从原始切片出发，在最多两项隐藏中，找让未截断峰严格离开原峰时段的最少数目；不许靠使原来有效的窗失效来“换峰”。';
}

function applyDate() {
  revision += 1;
  omitted = new Set();
  baseline = analyzeWindows(dataset.hours, { date: chosenDate(), starts });
  resetSearch();
  render();
}

function acceptDataset(candidate, references, check) {
  const dates = [...new Set(candidate.hours.map(hour => hour.date))].sort();
  analyzeWindows(candidate.hours, { date: dates[0], starts });
  dataset = candidate;
  archived = references;
  sourceCheck = check;
  element('date-select').replaceChildren(...dates.map(date => { const option = node('option', date); option.value = date; return option; }));
  element('site-label').textContent = candidate.stream.site + ' · POC ' + candidate.stream.poc + ' · ' + [candidate.stream.stateName, candidate.stream.countyName].filter(Boolean).join(' / ');
  for (const id of ['date-select', 'find-switch', 'import-button']) element(id).disabled = false;
  applyDate();
}

function runSearch() {
  if (!dataset) return;
  const capturedRevision = revision;
  element('find-switch').disabled = true;
  element('search-status').textContent = '正在穷举最多两项隐藏的有限候选；搜索原始切片，不是当前手动草稿。';
  setTimeout(() => {
    try {
      if (revision !== capturedRevision) return;
      search = findPeakSwitch(dataset.hours, { date: chosenDate(), starts, maxOmissions: 2 });
      if (search.status === 'found') {
        element('search-status').textContent = '已找到最少 ' + search.minimumOmissions + ' 项隐藏。此前更小数量的组合已全部检查；每个原本有效窗口仍至少 6 小时。未截断复算峰从 ' + search.baselinePeakStarts.map(hourLabel).join(' / ') + ' 改为 ' + search.witness.peakStarts.map(hourLabel).join(' / ') + '；该临时隐去不是传感器或空气事实。';
        element('witness-description').textContent = search.witness.omitted.map(id => id.replace('T', ' ') + ':00').join('，') + ' · 仅模拟隐藏';
        element('search-witness').hidden = false;
      } else {
        element('search-status').textContent = search.status === 'no-baseline' ? '原始切片没有有效窗口，不能谈换峰。' : '已检查声明范围内最多两项隐藏，未找到严格换峰且保留全部有效窗的方案；不证明三项或更多也无解。';
        element('search-witness').hidden = true;
      }
    } catch (error) { showError('搜索未应用：' + error.message); }
    finally { element('find-switch').disabled = false; }
  }, 20);
}

function exportCertificate() {
  if (!current) return;
  const certificate = { format: 'everone-sharedhours-witness', schemaVersion: 1, stream: dataset.stream, sourceCheck, sourceHours: dataset.hours, sourceArchiveWindows: archived, baseline, simulatedOmissions: [...omitted], current, peakSearch: search, boundary: 'Local exact arithmetic and declared missing-hour experiment. Not air-quality, health, AQI or regulatory compliance advice. Archive truncation and untruncated means are different comparisons.' };
  const url = URL.createObjectURL(new Blob([JSON.stringify(certificate, null, 2)], { type: 'application/json' }));
  const anchor = node('a');
  anchor.href = url;
  anchor.download = 'sharedhours-' + chosenDate() + '-witness.json';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function hashBytes(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
}

async function loadDefault() {
  try {
    const response = await fetch(new URL('./data/extraction.json', import.meta.url), { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('无法读取摘录清单。');
    provenance = await response.json();
    const files = ['hourly.csv', 'eight-hour.csv'];
    const texts = await Promise.all(files.map(async file => {
      const entry = provenance.entries.find(source => source.file === file);
      if (!entry || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw new Error('摘录清单缺少指纹。');
      const dataResponse = await fetch(new URL('./data/' + file, import.meta.url), { signal: AbortSignal.timeout(20000) });
      if (!dataResponse.ok) throw new Error('无法读取 ' + file);
      const bytes = await dataResponse.arrayBuffer();
      if (bytes.byteLength !== entry.bytes || await hashBytes(bytes) !== entry.sha256) throw new Error('摘录字节与清单不一致。');
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }));
    const candidate = parseHourlyCsv(texts[0]);
    const references = parseEightHourCsv(texts[1]);
    acceptDataset(candidate, references, { kind: 'packaged-extraction', ...provenance });
    element('source-state').textContent = '2 份摘录已核对字节与 SHA-256';
    element('startup').textContent = '本地摘录已核验。没有请求 EPA 在线服务；指纹检验不是官方签名或真实性认证。';
    element('provenance').textContent = JSON.stringify(provenance, null, 2);
  } catch (error) {
    element('source-state').textContent = '来源未通过检查';
    element('startup').textContent = '尚未载入有效记录，不能显示复算结果。请通过本地静态服务器或 HTTPS 打开。';
    element('import-button').disabled = false;
    showError(error.message);
  }
}

element('date-select').addEventListener('change', applyDate);
element('reset').addEventListener('click', () => { omitted = new Set(); render(); });
element('find-switch').addEventListener('click', runSearch);
element('apply-witness').addEventListener('click', () => { if (search?.status === 'found') { omitted = new Set(search.witness.omitted); render(); } });
element('export').addEventListener('click', exportCertificate);
element('import-button').addEventListener('click', () => element('import-file').click());
element('import-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  element('import-button').disabled = true;
  try {
    if (file.size === 0 || file.size > 1024 * 1024) throw new Error('文件须非空且不超过 1 MiB。');
    const bytes = await file.arrayBuffer();
    const candidate = parseHourlyCsv(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const check = { kind: 'user-selected-local-file', file: file.name, bytes: bytes.byteLength, sha256: await hashBytes(bytes), scope: 'Exact selected file bytes; not an EPA signature or verified origin.' };
    acceptDataset(candidate, [], check);
    hideError();
    element('source-state').textContent = '本机文件已校验格式 · 来源未独立核验';
    element('import-status').textContent = '已应用 ' + file.name + '；原始包内官方均值不再用于当前记录。刷新页面恢复固定案例。';
    element('startup').textContent = '当前使用本机主动选择的 CSV；格式通过不代表 EPA 来源认证。';
    element('provenance').textContent = JSON.stringify(check, null, 2);
  } catch (error) {
    showError('导入未应用：' + error.message);
    element('import-status').textContent = '导入失败；当前有效来源、窗口与模拟隐藏保持不变。';
  } finally { element('import-button').disabled = false; event.target.value = ''; }
});
loadDefault();
