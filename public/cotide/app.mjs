import { inspectTideWindow } from './extrema.mjs';

const element = (selector) => document.querySelector(selector);
const state = { data: null, rows: [], analysis: null, startIndex: 0, endIndex: 0, cursorIndex: 0 };
const chart = element('#chart');
const chartBounds = { left: 64, right: 877, upperTop: 43, upperBottom: 216, lowerTop: 274, lowerBottom: 398 };

function svgNode(name, attributes = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function appendText(text, x, y, anchor = 'start', className = 'axis') {
  const node = svgNode('text', { x, y, 'text-anchor': anchor, class: className });
  node.textContent = text;
  chart.append(node);
}

function utcLabel(value) {
  return String(value).replace('T', ' ').replace(/Z$/, ' UTC');
}

function readValues() {
  const hours = Number(element('#window-hours').value);
  const intervals = hours * 10;
  const lastSampleIndex = state.data.samples.length - 1;
  const maximumStart = Math.max(0, lastSampleIndex - intervals);
  state.startIndex = Math.min(state.startIndex, maximumStart);
  const startControl = element('#window-start');
  startControl.max = String(maximumStart);
  startControl.value = String(state.startIndex);
  state.endIndex = Math.min(lastSampleIndex, state.startIndex + intervals);
  const start = state.data.samples[state.startIndex];
  const end = state.data.samples[state.endIndex];
  state.rows = state.data.samples.slice(state.startIndex, state.endIndex + 1);
  state.analysis = inspectTideWindow(state.data.samples, start.timeUtc, end.timeUtc);
  state.cursorIndex = Math.max(state.startIndex, Math.min(state.cursorIndex, state.endIndex));
  const cursor = element('#cursor');
  cursor.min = String(state.startIndex);
  cursor.max = String(state.endIndex);
  cursor.value = String(state.cursorIndex);
  element('#window-start-note').textContent = utcLabel(start.timeUtc);
  element('#window-caption').textContent = state.analysis.startUtc + ' — ' + state.analysis.endUtc + ' · ' + state.analysis.sampleCount + ' 条已对齐样本';
}

function valueScale(values, top, bottom) {
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const padding = Math.max((maximum - minimum) * 0.09, 0.01);
  const lower = minimum - padding;
  const upper = maximum + padding;
  return { map: (value) => bottom - (value - lower) / (upper - lower) * (bottom - top), lower, upper };
}

function pointX(time) {
  const { left, right } = chartBounds;
  const first = Date.parse(state.rows[0].timeUtc);
  const last = Date.parse(state.rows.at(-1).timeUtc);
  return left + (time - first) / Math.max(1, last - first) * (right - left);
}

function linePath(rows, getY, colorClass) {
  const path = rows.map((row, index) => (index === 0 ? 'M' : 'L') + pointX(Date.parse(row.timeUtc)).toFixed(2) + ',' + getY(row).toFixed(2)).join(' ');
  chart.append(svgNode('path', { d: path, class: 'signal ' + colorClass }));
}

function drawGrid(scale, top, bottom, labelSuffix) {
  for (let index = 0; index <= 3; index += 1) {
    const y = top + (bottom - top) * index / 3;
    chart.append(svgNode('line', { x1: chartBounds.left, y1: y, x2: chartBounds.right, y2: y, class: 'grid' }));
    const value = scale.upper - (scale.upper - scale.lower) * index / 3;
    appendText(value.toFixed(2) + labelSuffix, chartBounds.left - 8, y + 4, 'end');
  }
}

function drawChart() {
  chart.replaceChildren();
  const levelScale = valueScale(
    state.rows.flatMap((row) => [Number(row.observedM), Number(row.predictionM)]),
    chartBounds.upperTop,
    chartBounds.upperBottom
  );
  const residualValues = state.rows.map((row) => row.observedM - row.predictionM);
  const residualScale = valueScale(residualValues, chartBounds.lowerTop, chartBounds.lowerBottom);
  drawGrid(levelScale, chartBounds.upperTop, chartBounds.upperBottom, ' m');
  drawGrid(residualScale, chartBounds.lowerTop, chartBounds.lowerBottom, ' m');
  chart.append(svgNode('line', { x1: chartBounds.left, y1: residualScale.map(0), x2: chartBounds.right, y2: residualScale.map(0), class: 'zero' }));
  appendText('水位 / MLLW', chartBounds.left, 25, 'start');
  appendText('观测 − 预测', chartBounds.left, 257, 'start');
  appendText(utcLabel(state.rows[0].timeUtc), chartBounds.left, 433, 'start');
  appendText(utcLabel(state.rows.at(-1).timeUtc), chartBounds.right, 433, 'end');
  linePath(state.rows, (row) => levelScale.map(row.observedM), 'observed');
  linePath(state.rows, (row) => levelScale.map(row.predictionM), 'prediction');
  linePath(state.rows, (row) => residualScale.map(row.observedM - row.predictionM), 'residual');

  const markers = [
    { peak: state.analysis.observedPeak, y: (peak) => levelScale.map(peak.valueM), color: '#e28361' },
    { peak: state.analysis.predictedPeak, y: (peak) => levelScale.map(peak.valueM), color: '#8fb9db' },
    { peak: state.analysis.residualPeak, y: (peak) => residualScale.map(peak.valueM), color: '#c3a9df' }
  ];
  for (const marker of markers) {
    const x = pointX(Date.parse(marker.peak.timeUtc));
    chart.append(svgNode('line', { x1: x, y1: chartBounds.upperTop, x2: x, y2: chartBounds.lowerBottom, class: 'peak-line', stroke: marker.color }));
    chart.append(svgNode('circle', { cx: x, cy: marker.y(marker.peak), r: 4, fill: marker.color, class: 'point' }));
  }

  const current = state.data.samples[state.cursorIndex];
  const cursorX = pointX(Date.parse(current.timeUtc));
  chart.append(svgNode('line', { x1: cursorX, y1: chartBounds.upperTop, x2: cursorX, y2: chartBounds.lowerBottom, class: 'cursor-line' }));
  chart.append(svgNode('circle', { cx: cursorX, cy: levelScale.map(current.observedM), r: 4, fill: '#e28361', class: 'point' }));
  chart.append(svgNode('circle', { cx: cursorX, cy: levelScale.map(current.predictionM), r: 4, fill: '#8fb9db', class: 'point' }));
  chart.append(svgNode('circle', { cx: cursorX, cy: residualScale.map(current.observedM - current.predictionM), r: 4, fill: '#c3a9df', class: 'point' }));
  chart.setAttribute('aria-label', '当前窗口内实测最高 ' + state.analysis.observedPeak.timeUtc + '，残差最高 ' + state.analysis.residualPeak.timeUtc + '；游标 ' + current.timeUtc);
}

function formatOffset(minutes) {
  const absoluteMinutes = Math.abs(minutes);
  const hours = Math.floor(absoluteMinutes / 60);
  const remainder = absoluteMinutes % 60;
  return hours + ' 小时 ' + remainder + ' 分';
}

function updatePoint() {
  const sample = state.data.samples[state.cursorIndex];
  const residual = sample.observedM - sample.predictionM;
  element('#cursor-time').textContent = utcLabel(sample.timeUtc);
  element('#cursor-observed').textContent = Number(sample.observedM).toFixed(3) + ' m';
  element('#cursor-prediction').textContent = Number(sample.predictionM).toFixed(3) + ' m';
  element('#cursor-residual').textContent = residual.toFixed(3) + ' m';
  const flags = sample.flags.split(',').some((flag) => flag !== '0');
  element('#quality-note').textContent = 'NOAA 质量等级 ' + sample.qc + ' · flags ' + sample.flags + (flags ? '（原样保留，未过滤）' : ' · sigma ' + sample.sigmaM + ' m；这是 1 秒样本组的标准差，不是残差不确定度');
}

function render() {
  readValues();
  const analysis = state.analysis;
  element('#observed-peak').textContent = analysis.observedPeak.valueM.toFixed(3) + ' m';
  element('#observed-time').textContent = utcLabel(analysis.observedPeak.timeUtc);
  element('#prediction-peak').textContent = analysis.predictedPeak.valueM.toFixed(3) + ' m';
  element('#prediction-time').textContent = utcLabel(analysis.predictedPeak.timeUtc);
  element('#residual-peak').textContent = analysis.residualPeak.valueM.toFixed(3) + ' m';
  element('#residual-time').textContent = utcLabel(analysis.residualPeak.timeUtc);
  element('#peak-offset').textContent = formatOffset(analysis.residualPeakOffsetMinutes);
  element('#peak-direction').textContent = analysis.residualPeakOffsetMinutes < 0 ? '残差峰早于实测高水位峰' : analysis.residualPeakOffsetMinutes > 0 ? '残差峰晚于实测高水位峰' : '两个峰在同一条六分钟记录';
  drawChart();
  updatePoint();
}

function exportWitness() {
  const current = state.data.samples[state.cursorIndex];
  const witness = {
    kind: 'everone-tide-peak-offset',
    version: 1,
    source: { station: state.data.station, observed: state.data.observedSourceUrl, prediction: state.data.predictionSourceUrl },
    basis: state.data.basis,
    window: { startUtc: state.analysis.startUtc, endUtc: state.analysis.endUtc, sampleCount: state.analysis.sampleCount },
    maxima: { observed: state.analysis.observedPeak, predictedTide: state.analysis.predictedPeak, observedMinusPrediction: state.analysis.residualPeak },
    residualPeakOffsetMinutes: state.analysis.residualPeakOffsetMinutes,
    selectedSample: { timeUtc: current.timeUtc, observedM: current.observedM, predictionM: current.predictionM, residualM: current.observedM - current.predictionM, sigmaM: current.sigmaM, flags: current.flags, qc: current.qc },
    interpretationBoundary: 'Observed minus predicted tide is a residual, not a pure storm-surge or causal decomposition.'
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(witness, null, 2) + '\n'], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'peak-offset-' + state.analysis.startUtc.replaceAll(/[^0-9]/g, '').slice(0, 12) + '.json';
  anchor.click();
  URL.revokeObjectURL(url);
}

element('#window-hours').addEventListener('change', () => {
  const windowLength = Number(element('#window-hours').value) * 10;
  state.cursorIndex = Math.min(state.cursorIndex, state.startIndex + windowLength);
  render();
});
element('#window-start').addEventListener('input', (event) => {
  state.startIndex = Number(event.currentTarget.value);
  state.cursorIndex = state.startIndex;
  render();
});
element('#cursor').addEventListener('input', (event) => {
  state.cursorIndex = Number(event.currentTarget.value);
  updatePoint();
  drawChart();
});
element('#export').addEventListener('click', exportWitness);

try {
  const response = await fetch('./data.json');
  if (!response.ok) throw new Error('本机 NOAA 摘录无法载入');
  state.data = await response.json();
  const initialIndex = state.data.samples.findIndex((sample) => sample.timeUtc === state.data.witness.maximumObserved.timeUtc);
  state.cursorIndex = initialIndex >= 0 ? initialIndex : 0;
  render();
} catch (error) {
  element('#window-caption').textContent = error.message;
  element('#chart').setAttribute('aria-label', '数据加载失败');
}
