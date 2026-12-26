import { validateDataset, analyzePath, createPathReport, DATA_SHA256 } from './engine.mjs';
const SVG_NS = 'http://www.w3.org/2000/svg';
const PLOT = { left: 64, right: 832, top: 28, bottom: 278 };
const element = id => document.getElementById(id);
const distance = element('distance');
const distanceRange = element('distance-range');
const cap = element('cap');
const capRange = element('cap-range');
const exportButton = element('export-json');
const tableRows = [];
let rawData;
let dataset;
let hashVerified = false;

function svgElement(tag, attributes = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

function xPosition(displacementMm) {
  return PLOT.left + (displacementMm - dataset.domain.minimumMm)
    / (dataset.domain.maximumMm - dataset.domain.minimumMm) * (PLOT.right - PLOT.left);
}

function yPosition(forceGf) {
  return PLOT.bottom - forceGf / 130 * (PLOT.bottom - PLOT.top);
}

function distanceText(value) {
  return value.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 15, useGrouping: false });
}

function forceText(value, measured = true) {
  return value.toFixed(measured ? 2 : 5);
}

function pointText(point) {
  return `F${point.sourceRow} / G${point.sourceRow}：${point.rawDisplacementMm} mm / ${point.rawForceGf} gf`;
}

function curvePath(points) {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'}${xPosition(point.displacementMm).toFixed(3)},${yPosition(point.forceGf).toFixed(3)}`).join(' ');
}

function drawGrid() {
  const grid = element('grid');
  for (const forceGf of [0, 25, 50, 75, 100, 130]) {
    const position = yPosition(forceGf);
    grid.append(svgElement('line', { x1: PLOT.left, x2: PLOT.right, y1: position, y2: position, class: 'grid-line' }));
    grid.append(svgElement('text', { x: PLOT.left - 10, y: position + 4, 'text-anchor': 'end' }, forceGf));
  }
  for (const displacementMm of [0, 1, 2, 3, 4.085]) {
    const position = xPosition(displacementMm);
    grid.append(svgElement('line', { x1: position, x2: position, y1: PLOT.top, y2: PLOT.bottom, class: 'grid-line' }));
    grid.append(svgElement('text', { x: position, y: PLOT.bottom + 24, 'text-anchor': displacementMm === 4.085 ? 'end' : 'middle' }, displacementMm));
  }
  grid.append(svgElement('line', { x1: PLOT.left, x2: PLOT.right, y1: PLOT.bottom, y2: PLOT.bottom, class: 'axis-line' }));
  grid.append(svgElement('text', { x: PLOT.left, y: 15 }, '力 / gf'));
  grid.append(svgElement('text', { x: PLOT.right, y: 332, 'text-anchor': 'end' }, '位移 / mm（不是时间）'));
  element('full-curve').setAttribute('d', curvePath(dataset.points));
}

function addMarker(point, kind, description) {
  const horizontal = xPosition(point.displacementMm);
  const vertical = yPosition(point.forceGf);
  const marker = kind === 'peak'
    ? svgElement('path', { d: `M${horizontal},${vertical - 7} L${horizontal + 7},${vertical} L${horizontal},${vertical + 7} L${horizontal - 7},${vertical} Z`, class: 'peak-marker' })
    : svgElement('circle', { cx: horizontal, cy: vertical, r: kind === 'bracket' ? 3.8 : 6, class: `${kind === 'bracket' ? 'bracket' : 'endpoint'}-marker${kind === 'interpolated' ? ' interpolated-marker' : ''}` });
  marker.append(svgElement('title', {}, description));
  element('markers').append(marker);
}

function drawReadout(result) {
  const prefix = dataset.points.filter(point => point.displacementMm <= result.distanceMm);
  if (!result.endpoint.measured) prefix.push(result.endpoint);
  const path = curvePath(prefix);
  element('prefix-curve').setAttribute('d', path);
  element('prefix-area').setAttribute('d', `${path} L${xPosition(result.distanceMm)},${PLOT.bottom} L${PLOT.left},${PLOT.bottom} Z`);
  const thresholdLine = element('cap-line');
  thresholdLine.setAttribute('x1', PLOT.left);
  thresholdLine.setAttribute('x2', PLOT.right);
  thresholdLine.setAttribute('y1', yPosition(result.capGf));
  thresholdLine.setAttribute('y2', yPosition(result.capGf));
  const capLabel = element('cap-label');
  capLabel.setAttribute('x', PLOT.right - 4);
  capLabel.setAttribute('y', Math.max(19, yPosition(result.capGf) - 7));
  capLabel.setAttribute('text-anchor', 'end');
  capLabel.textContent = `C = ${result.capGf} gf`;
  const endpointLine = element('endpoint-line');
  endpointLine.setAttribute('x1', xPosition(result.distanceMm));
  endpointLine.setAttribute('x2', xPosition(result.distanceMm));
  endpointLine.setAttribute('y1', PLOT.top);
  endpointLine.setAttribute('y2', PLOT.bottom);
  element('markers').replaceChildren();
  if (result.firstAboveCap) {
    if (result.firstAboveCap.before) addMarker(result.firstAboveCap.before, 'bracket', `首次超阈之前：${pointText(result.firstAboveCap.before)}`);
    addMarker(result.firstAboveCap.after, 'bracket', `首个超阈记录：${pointText(result.firstAboveCap.after)}`);
  }
  addMarker(result.measuredPeak, 'peak', `已记录前缀峰值：${pointText(result.measuredPeak)}`);
  addMarker(result.endpoint, result.endpoint.measured ? 'endpoint' : 'interpolated', `终点${result.endpoint.measured ? '实测' : '线性估计'}：${distanceText(result.distanceMm)} mm / ${forceText(result.endpoint.forceGf, result.endpoint.measured)} gf`);
  element('curve-description').textContent = `完整 818 点的力位移曲线；横轴毫米，不是时间。所选终点 ${distanceText(result.distanceMm)} mm，${result.endpoint.measured ? '实测' : '线性估计'}力 ${forceText(result.endpoint.forceGf, result.endpoint.measured)} gf。前缀有 ${result.measuredPrefixCount} 个实测点，峰值 ${result.measuredPeak.forceGf} gf，阈值 ${result.capGf} gf。`;
  element('chart-caption').textContent = `深色段：0–${distanceText(result.distanceMm)} mm；${result.measuredPrefixCount} 个实际前缀测点。后方曲线仅供对照，不参与前缀判定。`;
}

function buildTable() {
  const fragment = document.createDocumentFragment();
  for (const point of dataset.points) {
    const row = document.createElement('tr');
    const reference = document.createElement('th');
    reference.scope = 'row';
    reference.textContent = `F${point.sourceRow} / G${point.sourceRow}`;
    row.append(reference);
    for (const value of [point.rawDisplacementMm, point.rawForceGf]) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    const position = document.createElement('td');
    const threshold = document.createElement('td');
    row.append(position, threshold);
    tableRows.push({ point, row, position, threshold });
    fragment.append(row);
  }
  element('point-rows').append(fragment);
}

function updateTable(result) {
  const witnessRows = new Set([result.endpoint.sourceRow, result.measuredPeak.sourceRow, result.firstAboveCap?.before?.sourceRow, result.firstAboveCap?.after.sourceRow]);
  for (const entry of tableRows) {
    const inPrefix = entry.point.displacementMm <= result.distanceMm;
    const labels = [];
    if (!inPrefix) labels.push('终点之后');
    else {
      labels.push('前缀');
      if (entry.point.sourceRow === result.endpoint.sourceRow) labels.push('实测终点');
      if (entry.point.sourceRow === result.measuredPeak.sourceRow) labels.push('峰值');
      if (entry.point.sourceRow === result.firstAboveCap?.before?.sourceRow) labels.push('首超之前');
      if (entry.point.sourceRow === result.firstAboveCap?.after.sourceRow) labels.push('首个超阈');
    }
    entry.position.textContent = labels.join(' · ');
    entry.threshold.textContent = inPrefix ? (entry.point.forceGf > result.capGf ? '超过 C' : '≤ C') : '不参与判定';
    entry.row.dataset.witness = String(witnessRows.has(entry.point.sourceRow));
    entry.row.dataset.future = String(!inPrefix);
  }
  element('table-caption').textContent = `Sheet1 · F3:G820；818 行全部保留。当前 x ≤ ${distanceText(result.distanceMm)} mm 的 ${result.measuredPrefixCount} 个实测点参与阈值核对。点间终点不另造实测行。`;
}

function render(result) {
  const endpointName = result.endpoint.measured ? '终点' : '线性估计终点';
  const endpointStatus = result.endpointWithinCap ? '未超阈' : '超过阈值';
  const prefixStatus = result.sampledPrefixWithinCap ? '前缀实测点均未超阈' : '前缀实测点已出现超阈';
  const verdict = element('readout-status');
  verdict.textContent = `${endpointName} ${forceText(result.endpoint.forceGf, result.endpoint.measured)} gf，${endpointStatus}；${prefixStatus}。`;
  verdict.classList.toggle('within', result.sampledPrefixWithinCap && result.endpointWithinCap);
  element('endpoint-title').textContent = result.endpoint.measured ? '终点力 · 实测' : '终点力 · 线性估计';
  element('endpoint-force').textContent = forceText(result.endpoint.forceGf, result.endpoint.measured);
  const endpointNote = result.endpoint.measured
    ? `F${result.endpoint.sourceRow} / G${result.endpoint.sourceRow} · ${distanceText(result.distanceMm)} mm`
    : `由 F${result.endpoint.bracket[0].sourceRow} / G${result.endpoint.bracket[0].sourceRow} 与 F${result.endpoint.bracket[1].sourceRow} / G${result.endpoint.bracket[1].sourceRow} 估计；不是实测点`;
  element('endpoint-note').textContent = endpointNote;
  element('peak-force').textContent = forceText(result.measuredPeak.forceGf);
  element('peak-note').textContent = `F${result.measuredPeak.sourceRow} / G${result.measuredPeak.sourceRow} · ${distanceText(result.measuredPeak.displacementMm)} mm · 仅统计实际前缀点`;
  element('work-value').textContent = result.work.millijoules.toFixed(4);
  element('work-note').textContent = `数值 ≈ ${result.work.millijoules.toFixed(10)} mJ；${result.measuredPrefixCount - 1} 个完整梯形${result.work.includesInterpolatedEndpoint ? ' + 线性插值末段' : ''}。`;
  const polylineNote = element('polyline-note');
  polylineNote.hidden = result.endpoint.measured;
  if (!result.endpoint.measured) {
    polylineNote.textContent = `点间终点及末段功采用分段线性假设。在该假设下，折线前缀${result.polylinePrefixWithinCap ? '未超阈' : '已超阈'}，前缀峰值 ${forceText(result.prefixPeak.forceGf, result.prefixPeak.measured)} gf${result.prefixPeak.measured ? '（实测点）' : '（插值终点）'}；这不能替代未采样位置的实测。`;
  }
  const firstAbove = result.firstAboveCap;
  element('bracket').textContent = firstAbove
    ? firstAbove.before
      ? `${pointText(firstAbove.before)}（未超） → ${pointText(firstAbove.after)}（首个超阈记录）。只报告相邻记录，不计算或声称精确越线位置。`
      : `${pointText(firstAbove.after)}：起始记录已超阈。切片内没有更早的测点，因此没有前一个括点。`
    : `所选前缀内没有力严格大于 ${result.capGf} gf 的实测点。${result.endpoint.measured ? '' : '插值终点另按线性假设判断。'}`;
  drawReadout(result);
  updateTable(result);
}

function selectedOptions() {
  if (!distance.validity.valid || !cap.validity.valid) throw new RangeError('请将 d 填为 0–4.085 mm、C 填为 0–130 gf 的有限数值；不能留空。');
  return { distanceMm: distance.valueAsNumber, capGf: cap.valueAsNumber };
}

function updateReadout() {
  if (!rawData) return;
  try {
    const options = selectedOptions();
    const result = analyzePath(rawData, options);
    render(result);
    element('input-error').hidden = true;
    element('results').dataset.stale = 'false';
    distance.removeAttribute('aria-invalid');
    cap.removeAttribute('aria-invalid');
    distanceRange.value = distance.value;
    capRange.value = cap.value;
    distanceRange.setAttribute('aria-valuetext', `${distanceText(options.distanceMm)} 毫米`);
    capRange.setAttribute('aria-valuetext', `${options.capGf} 克力`);
    exportButton.disabled = false;
    element('export-status').textContent = '';
  } catch (error) {
    element('input-error').textContent = `${error.message} 下方保留上次有效读数；修正前暂停导出。`;
    element('input-error').hidden = false;
    element('results').dataset.stale = 'true';
    distance.setAttribute('aria-invalid', String(!distance.validity.valid));
    cap.setAttribute('aria-invalid', String(!cap.validity.valid));
    exportButton.disabled = true;
  }
}

for (const [numeric, slider] of [[distance, distanceRange], [cap, capRange]]) {
  numeric.addEventListener('input', updateReadout);
  slider.addEventListener('input', () => {
    numeric.value = slider.value;
    updateReadout();
  });
}

element('baseline').addEventListener('click', () => {
  distance.value = '2';
  cap.value = '50';
  updateReadout();
});

exportButton.addEventListener('click', () => {
  try {
    const options = selectedOptions();
    const report = createPathReport(rawData, options);
    const blob = new Blob([`${JSON.stringify(report, null, 2)}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `load-path-${options.distanceMm}mm-${options.capGf}gf.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    element('export-status').textContent = '已生成所选读数 JSON，交由浏览器下载；包含完整来源与分析边界。';
  } catch (error) {
    element('export-status').textContent = `未导出：${error.message}`;
  }
});

async function load() {
  try {
    const response = await fetch(new URL('./data.json', import.meta.url));
    if (!response.ok) throw new Error(`本地切片读取失败（${response.status}）。`);
    const bytes = await response.arrayBuffer();
    if (globalThis.crypto?.subtle) {
      const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
      const actualHash = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
      if (actualHash !== DATA_SHA256) throw new Error('data.json 的逐字节 SHA-256 与固定研究切片不符。');
      hashVerified = true;
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    const normalized = validateDataset(parsed);
    rawData = parsed;
    dataset = normalized;
    drawGrid();
    buildTable();
    element('attribution').textContent = dataset.source.attribution;
    element('source-commit').textContent = dataset.source.commit;
    element('source-link').href = dataset.source.url;
    element('source-json').textContent = JSON.stringify({
      license: dataset.license, licenseUrl: dataset.licenseUrl,
      source: dataset.source, selection: dataset.selection,
      localData: { file: './data.json', sha256: DATA_SHA256, browserHashVerified: hashVerified }
    }, null, 2);
    updateReadout();
    if (exportButton.disabled) throw new Error('首次读数未能完成。');
    element('choice-fields').disabled = false;
    element('results').hidden = false;
    element('point-details').hidden = false;
    element('load-status').textContent = `818 点 · 同源 data.json · ${hashVerified ? 'SHA-256 逐字节匹配研究切片' : '结构校验通过；此环境未提供浏览器 SHA-256'} · 没有时间轴`;
  } catch (error) {
    rawData = undefined;
    element('choice-fields').disabled = true;
    exportButton.disabled = true;
    element('results').hidden = true;
    element('point-details').hidden = true;
    element('load-status').classList.add('failed');
    element('load-status').textContent = `加载失败：${error.message} 请通过项目本地静态服务器打开本页。`;
  }
}

await load();
