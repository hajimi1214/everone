import manifest from './data.json' with { type: 'json' };
import { evaluatePair } from './spectra.mjs';
import { createSpectralPassport, renderPassportSvg } from './passport.mjs';

const byId = id => document.getElementById(id);
const canvas = byId('preview');
const context = canvas.getContext('2d');
const spectrumCanvas = byId('spectra');
const spectrumContext = spectrumCanvas.getContext('2d');
const worker = new Worker('./worker.mjs', { type: 'module' });
const tileCount = 16;
const tiles = new Array(tileCount * tileCount).fill(false);
const defaultPattern = Array.from({ length: tileCount * tileCount }, (_, index) => ((index + Math.floor(index / tileCount)) % 4) < 2);
let model = null;
let solution = null;
let requestId = 0;
let busy = true;
let stroke = null;
let focusedCell = 0;
let dirty = false;

function setStatus(message, error = false) {
  byId('source-state').textContent = message;
  byId('source-state').style.color = error ? '#f0a383' : '';
}

function fmt(value, digits = 7) { return Number.isFinite(value) ? value.toFixed(digits) : '—'; }
function htmlEscape(value) { return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]); }
function setBusy(value) {
  busy = value;
  byId('solve').disabled = value || !model;
  byId('matches').disabled = value;
  byId('slope').disabled = value;
  byId('export-json').disabled = value || !solution || dirty;
  byId('export-svg').disabled = value || !solution || dirty;
  byId('solve').textContent = value ? '正在核对 / 求解…' : '重新求两条反射谱';
}

function colorBlock(rgb) { return `rgb(${rgb.join(',')})`; }

function drawPreview() {
  if (!solution || !model) return;
  const blend = Number(byId('light').value) / 100;
  const pair = evaluatePair(model, solution, blend);
  const width = canvas.width;
  const cell = width / tileCount;
  context.clearRect(0, 0, width, width);
  for (let row = 0; row < tileCount; row += 1) {
    for (let column = 0; column < tileCount; column += 1) {
      const color = tiles[row * tileCount + column] ? pair.b.rgb : pair.a.rgb;
      context.fillStyle = colorBlock(color);
      context.fillRect(column * cell, row * cell, Math.ceil(cell), Math.ceil(cell));
    }
  }
  byId('light-label').textContent = blend === 0 ? 'D65 · 匹配光源' : blend === 1 ? 'A · 分离光源' : `D65 ↔ A · ${Math.round(blend * 100)}% A`;
  byId('blend-readout').textContent = `${Math.round(blend * 100)}% A`;
  byId('preview-readout').textContent = `当前光源：${Math.round(blend * 100)}% A · 谱 A ${pair.a.outOfGamut ? '超出 sRGB 线性色域后裁切' : '在线性色域内'} · 谱 B ${pair.b.outOfGamut ? '超出 sRGB 线性色域后裁切' : '在线性色域内'} · Y 差 ${fmt(pair.yDifference, 6)}`;
}

function drawSpectra() {
  if (!solution || !model) return;
  const width = spectrumCanvas.width;
  const height = spectrumCanvas.height;
  const margin = { left: 48, right: 15, top: 18, bottom: 36 };
  const x = wavelength => margin.left + (wavelength - 380) / 400 * (width - margin.left - margin.right);
  const y = value => height - margin.bottom - value * (height - margin.top - margin.bottom);
  spectrumContext.fillStyle = '#111520'; spectrumContext.fillRect(0, 0, width, height);
  spectrumContext.strokeStyle = '#394051'; spectrumContext.lineWidth = 1;
  for (const value of [0, .25, .5, .75, 1]) { spectrumContext.beginPath(); spectrumContext.moveTo(margin.left, y(value)); spectrumContext.lineTo(width - margin.right, y(value)); spectrumContext.stroke(); spectrumContext.fillStyle = '#a3aabd'; spectrumContext.font = '11px sans-serif'; spectrumContext.fillText(value.toFixed(2), 8, y(value) + 4); }
  for (const wavelength of [380, 480, 580, 680, 780]) { spectrumContext.beginPath(); spectrumContext.moveTo(x(wavelength), margin.top); spectrumContext.lineTo(x(wavelength), height - margin.bottom); spectrumContext.stroke(); spectrumContext.fillStyle = '#a3aabd'; spectrumContext.fillText(String(wavelength), x(wavelength) - 12, height - 12); }
  for (const [values, color] of [[solution.reflectanceA, '#f0b887'], [solution.reflectanceB, '#94bce9']]) {
    spectrumContext.beginPath();
    values.forEach((value, index) => { const horizontal = x(model.wavelengths[index]); const vertical = y(value); if (index === 0) spectrumContext.moveTo(horizontal, vertical); else spectrumContext.lineTo(horizontal, vertical); });
    spectrumContext.strokeStyle = color; spectrumContext.lineWidth = 2.6; spectrumContext.stroke();
  }
  spectrumContext.fillStyle = '#a3aabd'; spectrumContext.font = '11px sans-serif'; spectrumContext.fillText('反射率', 8, 13); spectrumContext.fillText('nm', width - 32, height - 12);
}

function renderMetrics() {
  const d65 = solution.matches.d65;
  const matchingResidual = solution.options.matchEqualEnergy
    ? Math.max(d65.maxResidual, solution.matches.e.maxResidual)
    : d65.maxResidual;
  const gap = solution.optimization.gap;
  byId('contrast').textContent = fmt(Math.abs(solution.underA.yDifference), 5);
  byId('match-residual').textContent = matchingResidual.toExponential(2);
  byId('dual-gap').textContent = gap.toExponential(2);
  byId('numeric-evidence').textContent = JSON.stringify({ options: solution.options, d65: d65, underA: solution.underA, optimization: solution.optimization }, null, 2);
}

function renderSources() {
  byId('source-links').innerHTML = manifest.sources.map(source => `<div class="source-entry"><small>${htmlEscape(source.title)} · ${htmlEscape(source.doi)}</small><a href="${htmlEscape(source.url)}" rel="noreferrer">${htmlEscape(source.file)} ↗</a><br><span>${source.bytes.toLocaleString()} bytes · SHA-256 ${htmlEscape(source.sha256)} · CC BY-SA 4.0</span></div>`).join('');
}

function renderPattern() {
  const target = byId('pattern');
  target.innerHTML = tiles.map((on, index) => `<button type="button" class="${on ? 'on' : ''}" data-index="${index}" tabindex="${index === focusedCell ? 0 : -1}" aria-label="第 ${Math.floor(index / tileCount) + 1} 行第 ${index % tileCount + 1} 列，${on ? '谱 B' : '谱 A'}" aria-pressed="${on}"></button>`).join('');
}

function setTile(index, value, redraw = true) {
  if (index < 0 || index >= tiles.length) return;
  tiles[index] = value;
  const button = byId('pattern').querySelector(`[data-index="${index}"]`);
  if (button) { button.classList.toggle('on', value); button.setAttribute('aria-pressed', String(value)); button.setAttribute('aria-label', `第 ${Math.floor(index / tileCount) + 1} 行第 ${index % tileCount + 1} 列，${value ? '谱 B' : '谱 A'}`); }
  if (redraw) drawPreview();
}

function focusCell(index) {
  const grid = byId('pattern');
  grid.querySelector(`[data-index="${focusedCell}"]`).tabIndex = -1;
  focusedCell = index;
  const button = grid.querySelector(`[data-index="${index}"]`);
  button.tabIndex = 0;
  button.focus({ preventScroll: true });
}

function paintTo(index) {
  const previous = stroke.previous ?? index;
  const startRow = Math.floor(previous / tileCount);
  const startColumn = previous % tileCount;
  const rowDifference = Math.floor(index / tileCount) - startRow;
  const columnDifference = index % tileCount - startColumn;
  const steps = Math.max(1, Math.abs(rowDifference), Math.abs(columnDifference));
  for (let step = 0; step <= steps; step += 1) {
    const row = startRow + Math.round(rowDifference * step / steps);
    const column = startColumn + Math.round(columnDifference * step / steps);
    setTile(row * tileCount + column, stroke.value, false);
  }
  stroke.previous = index;
  drawPreview();
}

function initializeDrawing() {
  const grid = byId('pattern');
  grid.addEventListener('pointerdown', event => {
    const button = event.target.closest('button[data-index]');
    if (!button || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    const index = Number(button.dataset.index);
    focusCell(index);
    stroke = { pointerId: event.pointerId, value: !tiles[index], previous: null };
    grid.setPointerCapture(event.pointerId);
    paintTo(index);
  });
  grid.addEventListener('pointermove', event => {
    if (!stroke || stroke.pointerId !== event.pointerId) return;
    const button = document.elementFromPoint(event.clientX, event.clientY)?.closest('button[data-index]');
    if (button && grid.contains(button)) paintTo(Number(button.dataset.index));
    else stroke.previous = null;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) grid.addEventListener(type, event => {
    if (stroke?.pointerId === event.pointerId) stroke = null;
  });
  grid.addEventListener('click', event => {
    const button = event.target.closest('button[data-index]');
    if (!button || event.detail !== 0) return;
    const index = Number(button.dataset.index);
    focusCell(index);
    setTile(index, !tiles[index]);
  });
  grid.addEventListener('keydown', event => {
    const button = event.target.closest('button[data-index]');
    if (!button) return;
    const index = Number(button.dataset.index);
    const row = Math.floor(index / tileCount);
    const column = index % tileCount;
    const destination = { ArrowRight: row * tileCount + Math.min(15, column + 1), ArrowLeft: row * tileCount + Math.max(0, column - 1), ArrowDown: Math.min(15, row + 1) * tileCount + column, ArrowUp: Math.max(0, row - 1) * tileCount + column, Home: 0, End: tiles.length - 1 }[event.key];
    if (destination === undefined) return;
    event.preventDefault();
    focusCell(destination);
  });
}

function resetPattern() { defaultPattern.forEach((value, index) => { tiles[index] = value; }); renderPattern(); drawPreview(); }

function download(contents, type, name) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  byId('export-state').textContent = '已生成本地文件；两条谱与匹配边界一并保留。';
}

function witness() {
  return createSpectralPassport(manifest, model, solution, tiles);
}

function exportSvg() {
  if (!solution || dirty) return;
  const svg = renderPassportSvg(witness());
  download(svg, 'image/svg+xml', 'twolights-two-spectra.svg');
}

function requestSolve(event) {
  event.preventDefault();
  if (busy || !model) return;
  setBusy(true); dirty = false;
  byId('solve-state').textContent = '在有限反射率与相邻变化约束下求解；不默默换成较粗网格。';
  worker.postMessage({ type: 'solve', requestId: ++requestId, options: { matchEqualEnergy: byId('matches').value === 'd65-e', maxReflectanceStep: Number(byId('slope').value) } });
}

function initialize() {
  renderSources();
  tiles.forEach((_, index) => { tiles[index] = defaultPattern[index]; });
  renderPattern();
  initializeDrawing();
  byId('light').addEventListener('input', drawPreview);
  byId('show-d65').addEventListener('click', () => { byId('light').value = '0'; drawPreview(); });
  byId('show-a').addEventListener('click', () => { byId('light').value = '100'; drawPreview(); });
  byId('invert').addEventListener('click', () => { tiles.forEach((value, index) => { tiles[index] = !value; }); renderPattern(); drawPreview(); });
  byId('clear').addEventListener('click', () => { tiles.fill(false); renderPattern(); drawPreview(); });
  byId('restore').addEventListener('click', resetPattern);
  byId('spectrum-form').addEventListener('submit', requestSolve);
  for (const id of ['matches', 'slope']) byId(id).addEventListener('input', () => { dirty = true; setBusy(false); byId('solve-state').textContent = '参数已改变；先重新求解，旧见证不会被冒充为新结果。'; });
  byId('export-json').addEventListener('click', () => { if (solution && !dirty) download(JSON.stringify(witness(), null, 2), 'application/json', 'twolights-witness.json'); });
  byId('export-svg').addEventListener('click', exportSvg);
  worker.addEventListener('message', event => {
    const message = event.data;
    if (message.requestId !== requestId) return;
    if (message.type === 'ready') { model = message.model; setStatus(`CIE 字节、权利元数据与 81 个 5 nm 格点已核对 · CC BY-SA 4.0 数据已就绪`); setBusy(false); byId('instrument').hidden = false; byId('spectrum-form').requestSubmit(); }
    if (message.type === 'result') { solution = message.solution; dirty = false; setBusy(false); renderMetrics(); drawPreview(); drawSpectra(); byId('solve-state').textContent = `已得一组条件谱对 · ${solution.optimization.iterations} 次内点迭代 · 原/对偶间隙 ${solution.optimization.gap.toExponential(2)}`; }
    if (message.type === 'error') { dirty = true; setBusy(false); if (!model) setStatus(message.message, true); byId('solve-state').textContent = message.message; byId('solve-state').style.color = '#f0a383'; }
  });
  worker.postMessage({ type: 'init', requestId: ++requestId });
}

initialize();
