import manifest from './data.json' with { type: 'json' };

const byId = id => document.getElementById(id);
const methodLabels = ['TPS · 薄板样条', '仿射 MLS · α = 1', '仿射 MLS · α = 2'];
const inputIds = ['landmark', 'east', 'north', 'protection', 'budget'];
let source = null;
let analysis = null;
let activeMethod = 0;
let busy = true;
let dirty = false;
let requestId = 0;
let plotTransform = null;
const worker = new Worker('./worker.mjs?v=abf2bfd', { type: 'module' });

function fmt(value, digits = 3) { return Number.isFinite(value) ? value.toFixed(digits) : '—'; }
function percent(value) { return fmt(value * 100, 4) + '%'; }
function magnitude(displacement) { return Math.hypot(displacement[0], displacement[1]); }
function setBusy(value) {
  busy = value;
  for (const id of [...inputIds, 'calculate', 'display-fraction']) byId(id).disabled = value;
  byId('export').disabled = value || dirty || !analysis;
  byId('calculate').textContent = value ? '正在计算…' : '比较这次修订';
}

function proposedOptions() {
  return { pointIndex: Number(byId('landmark').value), east: Number(byId('east').value), north: Number(byId('north').value), protectionRadius: Number(byId('protection').value), budget: Number(byId('budget').value) };
}

function calculate(event) {
  event?.preventDefault();
  if (busy || !source) return;
  dirty = true; setBusy(true);
  byId('calculation-state').textContent = '同一套格点，重新比较三种拟合；未修改源档案。';
  worker.postMessage({ type: 'analyze', requestId: ++requestId, options: proposedOptions() });
}

function shade(value, maximum) {
  const progress = Math.min(1, Math.max(0, value / maximum));
  const start = [216, 230, 219]; const end = [187, 68, 40];
  return 'rgb(' + start.map((component, index) => Math.round(component + (end[index] - component) * Math.sqrt(progress))).join(',') + ')';
}

function drawField() {
  if (!analysis) return;
  const canvas = byId('field');
  canvas.width = Math.max(260, Math.round(canvas.clientWidth));
  canvas.height = canvas.width < 500 ? 300 : 420;
  const context = canvas.getContext('2d');
  const padding = canvas.width < 500 ? 22 : 42;
  const scale = Math.min((canvas.width - padding * 2) / source.width, (canvas.height - 90) / source.height);
  const offsetHorizontal = (canvas.width - source.width * scale) / 2;
  const offsetVertical = (canvas.height - source.height * scale) / 2;
  const screen = point => [offsetHorizontal + point[0] * scale, offsetVertical + point[1] * scale];
  plotTransform = { scale, offsetHorizontal, offsetVertical };
  const model = analysis.models[activeMethod];
  const fraction = byId('display-fraction').value === 'budget' ? model.budgetFraction : 1;
  const maximum = Math.max(10, Math.hypot(analysis.options.east, analysis.options.north));
  const protectedIndices = new Set(analysis.grid.protectedIndices);
  context.fillStyle = '#f8f5ec'; context.fillRect(0, 0, canvas.width, canvas.height);
  const maskPoints = source.mask.map(screen);
  context.save(); context.beginPath();
  maskPoints.forEach((point, index) => { if (index === 0) context.moveTo(point[0], point[1]); else context.lineTo(point[0], point[1]); });
  context.closePath(); context.clip();
  for (let index = 0; index < analysis.grid.points.length; index += 1) {
    const position = screen(analysis.grid.points[index]);
    const movement = magnitude(model.displacements[index]) * fraction;
    context.fillStyle = shade(movement, maximum);
    context.beginPath(); context.arc(position[0], position[1], Math.max(1.4, (canvas.width - padding * 2) / 64 * 0.36), 0, Math.PI * 2); context.fill();
    if (protectedIndices.has(index) && index % 3 === 0) { context.strokeStyle = '#377a6c'; context.lineWidth = 0.6; context.stroke(); }
  }
  const selectedPosition = screen(source.points[analysis.options.pointIndex].source);
  context.strokeStyle = '#233e3b'; context.lineWidth = 1; context.setLineDash([5, 4]);
  context.beginPath(); context.arc(selectedPosition[0], selectedPosition[1], analysis.options.protectionRadius * scale, 0, Math.PI * 2); context.stroke(); context.setLineDash([]);
  context.restore();
  context.strokeStyle = '#93a596'; context.lineWidth = 1.1; context.beginPath();
  maskPoints.forEach((point, index) => { if (index === 0) context.moveTo(point[0], point[1]); else context.lineTo(point[0], point[1]); }); context.closePath(); context.stroke();
  source.points.forEach((landmark, index) => {
    const position = screen(landmark.source);
    context.fillStyle = index === analysis.options.pointIndex ? '#bb593d' : '#233e3b';
    context.beginPath(); context.arc(position[0], position[1], index === analysis.options.pointIndex ? 6 : 3.5, 0, Math.PI * 2); context.fill();
    if (canvas.width > 500 || index === analysis.options.pointIndex) { context.font = '11px sans-serif'; context.fillText(String(index + 1), position[0] + 6, position[1] - 5); }
  });
  if (model.witness) {
    const position = screen(model.witness.source);
    context.strokeStyle = '#bb593d'; context.lineWidth = 2.5;
    context.beginPath(); context.arc(position[0], position[1], 9, 0, Math.PI * 2); context.stroke();
    context.beginPath(); context.moveTo(position[0] - 14, position[1]); context.lineTo(position[0] + 14, position[1]); context.moveTo(position[0], position[1] - 14); context.lineTo(position[0], position[1] + 14); context.stroke();
  }
  context.fillStyle = '#68716b'; context.font = '12px sans-serif';
  context.fillText('图像格点 · 不是地图影像', padding, 24);
  const legendWidth = Math.min(180, canvas.width - 2 * padding);
  for (let index = 0; index < legendWidth; index += 1) { context.fillStyle = shade(index / legendWidth * maximum, maximum); context.fillRect(padding + index, canvas.height - 29, 1, 8); }
  context.fillStyle = '#68716b'; context.font = '10px sans-serif';
  context.fillText('0', padding, canvas.height - 7); context.fillText('≥ ' + fmt(maximum, 0) + ' 投影米', padding + legendWidth - 85, canvas.height - 7);
  byId('field-title').textContent = methodLabels[activeMethod] + ' · ' + (fraction === 1 ? '全额提案' : '预算比例 ' + percent(fraction));
  byId('field-legend').textContent = '色点位置使用原图像像素；颜色是修订前后目标投影坐标的位移大小（同一提案的三方法共享色标，平方根色阶，超出上限封顶）。虚线圆外、掩膜内的 ' + analysis.grid.protectedIndices.length + ' 个格点受预算保护；橙色十字是致限点，实心橙点是要修订的地标。只画有限格点，不在格点之间插值。';
}

function renderWitness() {
  const model = analysis.models[activeMethod];
  const witness = model.witness;
  const fraction = model.budgetFraction;
  byId('witness-readout').textContent = witness
    ? '图像位置 (' + fmt(witness.source[0], 4) + ', ' + fmt(witness.source[1], 4) + ')：全额修订时向东 ' + fmt(witness.displacement[0], 6) + '、向北 ' + fmt(witness.displacement[1], 6) + ' 投影米，位移大小 ' + fmt(model.maximumProtectedDisplacement, 6) + '。沿线性修订路径采纳 ' + percent(fraction) + ' 时，此点移动 ' + fmt(model.maximumProtectedDisplacement * fraction, 6) + ' 投影米。' + (fraction < 1 ? ' 再提高比例，就先在这里超过预算。' : ' 预算不要求缩小这次提案；这不说明拟合更准确。')
    : '没有致限见证；当前分析不构成非空保护集合的预算保证。';
  const collapse = model.firstCollapse;
  const signs = model.baselineSignCounts;
  const baseline = signs ? ' 基线网格面积符号：正 ' + signs.positive + ' / 负 ' + signs.negative + ' / 近零 ' + signs.degenerate + '。符号依坐标方向而定；正负并存或近零需要另行解释。' : '';
  byId('topology-readout').textContent = (collapse
    ? '另一个独立边界：网格三角形 #' + (collapse.triangleIndex + 1) + ' 沿修订路径在 ' + percent(collapse.fraction) + ' 首次面积为零，该端点不可视为无塌陷状态。' + (fraction >= collapse.fraction ? ' 注意：预算允许比例已到达或越过它；预算合格不等于几何合格。' : '')
    : '在 0–100% 修订路径上，所查有限三角网格未遇到面积为零。没有给出连续区域无折叠或全局无自交证明。') + baseline;
}

function selectMethod(index) {
  activeMethod = index;
  document.querySelectorAll('#methods tr[data-method]').forEach(row => row.classList.toggle('selected', Number(row.dataset.method) === index));
  drawField(); renderWitness();
}

function render() {
  const body = byId('methods').querySelector('tbody'); body.replaceChildren();
  analysis.models.forEach((model, index) => {
    const row = document.createElement('tr'); row.dataset.method = index; row.tabIndex = 0;
    row.innerHTML = '<td>' + methodLabels[index] + '</td><td>' + fmt(model.maximumProtectedDisplacement, 4) + ' 投影米</td><td>' + percent(model.budgetFraction) + '</td><td>' + (model.firstCollapse ? percent(model.firstCollapse.fraction) + '（不含）' : '0–100% 未遇') + '</td>';
    row.addEventListener('click', () => { if (!busy) selectMethod(index); });
    row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); row.click(); } }); body.append(row);
  });
  const selectedPoint = source.points[analysis.options.pointIndex];
  byId('landmark-readout').textContent = '地标 ' + (analysis.options.pointIndex + 1) + ' · 图像 (' + selectedPoint.source.join(', ') + ') 像素；经度 ' + fmt(selectedPoint.target[0], 8) + '，纬度 ' + fmt(selectedPoint.target[1], 8) + '。此处显示本次已计算选点，不是未应用草稿。';
  byId('calculation-state').textContent = '已计算：地标 ' + (analysis.options.pointIndex + 1) + '，向东 ' + analysis.options.east + ' / 向北 ' + analysis.options.north + ' 投影米；64×32 网格。';
  byId('conclusion').textContent = '同一次修订，三种方法只按同一组 ' + analysis.grid.protectedIndices.length + ' 个远处格点、同一个 ' + analysis.options.budget + ' 投影米预算比较。较小的远处位移是较少的编辑传播，不是较小的地理误差。';
  byId('export-state').textContent = '';
  selectMethod(activeMethod);
}

worker.onmessage = event => {
  const message = event.data;
  if (message.type === 'error' && !source) { byId('source-state').dataset.error = 'true'; byId('source-state').textContent = '字节已核对，但坐标结构未采用：' + message.message; return; }
  if (message.type === 'loaded') {
    source = message.source;
    source.points.forEach((point, index) => { const option = document.createElement('option'); option.value = index; option.textContent = '地标 ' + (index + 1) + ' · (' + point.source.join(', ') + ')'; byId('landmark').append(option); });
    byId('landmark').value = '2'; byId('workbench').hidden = false;
    setBusy(false); calculate(); return;
  }
  if (message.requestId !== requestId) return;
  if (message.type === 'result') { analysis = message.result; dirty = false; setBusy(false); render(); }
  if (message.type === 'error') { dirty = true; setBusy(false); byId('calculation-state').textContent = '未采用这次输入：' + message.message + ' 仍保留上次已计算的图与证据；导出已停用。'; }
};
worker.onerror = () => { setBusy(true); byId('calculation-state').textContent = '计算线程不可用，未给出新结论。'; };

byId('edit-form').addEventListener('submit', calculate);
for (const id of inputIds) byId(id).addEventListener('input', () => {
  if (busy) return; dirty = true; byId('export').disabled = true; byId('calculation-state').textContent = '草稿已改；图表仍是上次计算结果，请比较后再导出。';
});
for (const eventName of ['change', 'input']) byId('display-fraction').addEventListener(eventName, drawField);
byId('field').addEventListener('click', event => {
  if (busy || !plotTransform || !analysis) return;
  const rectangle = byId('field').getBoundingClientRect();
  const horizontal = (event.clientX - rectangle.left) * byId('field').width / rectangle.width;
  const vertical = (event.clientY - rectangle.top) * byId('field').height / rectangle.height;
  let closest = -1; let distance = 18;
  source.points.forEach((point, index) => { const delta = Math.hypot(point.source[0] * plotTransform.scale + plotTransform.offsetHorizontal - horizontal, point.source[1] * plotTransform.scale + plotTransform.offsetVertical - vertical); if (delta < distance) { closest = index; distance = delta; } });
  if (closest < 0) return; byId('landmark').value = closest; dirty = true; byId('export').disabled = true; calculate();
});
byId('export').addEventListener('click', () => {
  if (busy || dirty || !analysis) return;
  const output = { format: 'everone-map-margin-v1', source: manifest, pointNumberConvention: 'UI landmark numbers are one-based; pointIndex and all grid/triangle indices are zero-based.', analysis, boundary: 'Conditional edit propagation on finite protected samples, in EPSG:3857 projected metres. Budget maximum and first triangle collapse are separate constraints; no map accuracy, continuous nonfolding or global nonintersection guarantee.' };
  const url = URL.createObjectURL(new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'map-margin-evidence.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  byId('export-state').textContent = '已带走源指纹、修订、全部有限格点与三种方法的致限证据；原档案未改动。';
});
window.addEventListener('resize', drawField);
setBusy(true);
byId('source-errors').textContent = '本归档自带分析错误标记：' + manifest.archivedAnalysisErrors.join(' / ') + '。其成因未在本页复核；本页不沿用这些分析结果，也不声称修复了它们。';
fetch('./source.json', { cache: 'no-store' }).then(async response => {
  if (!response.ok) throw new Error('档案 HTTP ' + response.status);
  const bytes = await response.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
  if (bytes.byteLength !== manifest.bytes || hash !== manifest.sha256) throw new Error('原注释长度或 SHA-256 不符');
  byId('source-state').textContent = 'Allmaps 固定注释 · 6,919 字节 · SHA-256 已核对 · CC0 配准数据 · 不是地图准确性认证';
  worker.postMessage({ type: 'load', annotation: JSON.parse(new TextDecoder().decode(bytes)) });
}).catch(error => { byId('source-state').dataset.error = 'true'; byId('source-state').textContent = '源档案未通过核对，未计算：' + error.message; });
