import { buildEventWitness, summarizeMode } from './engine.mjs';

const element = id => document.getElementById(id);
const svgNamespace = 'http://www.w3.org/2000/svg';
const modes = ['all', 'strictNN', 'bridge'];
const colors = { all: '#68766c', strictNN: '#276d68', bridge: '#78556f', accent: '#b35e40' };
let result = null;
let sourceCheck = null;
let selectedEventIndex = null;
let mode = 'strictNN';
let atrialIndices = [];

function addSvg(svg, name, attributes, label = '') {
  const node = document.createElementNS(svgNamespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  node.textContent = label;
  svg.append(node);
  return node;
}

function format(value, digits = 1) { return value === null || value === undefined ? '—' : Number(value).toFixed(digits); }
function timeLabel(sample) {
  const seconds = sample / result.header.sampleRate;
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + (seconds % 60).toFixed(3).padStart(6, '0');
}
function aroundEvent(eventIndex) {
  const event = result.beatEvents[eventIndex];
  return { event, before: result.intervals[eventIndex - 1], after: result.intervals[eventIndex], bridge: result.bridge.find(interval => interval.leftSample < event.sample && interval.rightSample > event.sample) };
}

function renderMetrics() {
  const summary = result.summary;
  for (const [id, key] of [['beat-count', 'beatEventCount'], ['normal-count', 'normalBeatCount'], ['atrial-count', 'atrialPrematureCount'], ['excluded-count', 'intervalsTouchingNonNormal']]) element(id).textContent = summary[key];
  element('window-note').textContent = '固定 [0, 300) 秒 · 360 Hz · MLII / V5';
  element('witness-copy').textContent = '4 个 A 参考标注接触 8 个 RR 间隔。同一波形没有变；改变“相邻”与“纳入”的规则，RMSSD 从 ' + format(summary.strictNN.rmssd, 3) + ' 变为 ' + format(summary.allBeat.rmssd, 3) + ' 或 ' + format(summary.bridgeWarning.rmssd, 3) + ' ms。';
}

function renderModeCards() {
  const host = element('mode-cards');
  host.replaceChildren();
  for (const value of modes) {
    const selected = summarizeMode(result, value);
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'mode-card';
    card.dataset.mode = value;
    card.dataset.selected = String(mode === value);
    card.setAttribute('aria-pressed', String(mode === value));
    const title = document.createElement('strong');
    title.textContent = selected.label;
    const detail = document.createElement('span');
    detail.textContent = selected.summary.intervalCount + ' 个间隔 · ' + selected.summary.consecutiveDifferenceCount + ' 对差分';
    const metric = document.createElement('small');
    metric.textContent = 'RMSSD ' + format(selected.summary.rmssd, 3) + ' ms';
    card.append(title, detail, metric);
    card.addEventListener('click', () => {
      mode = value;
      renderModeCards();
      renderOverview();
      renderLocal();
      host.querySelector('[data-mode="' + value + '"]').focus({ preventScroll: true });
    });
    host.append(card);
  }
  const current = summarizeMode(result, mode);
  element('mode-explanation').textContent = current.explanation;
  const differenceRule = mode === 'strictNN' ? 'N→N 差分只在原序列中相邻的 N→N 间隔之间计算，不跨过 A 缺口。' : mode === 'bridge' ? '桥接差分在删除 A 后的重新相邻间隔之间计算；这不是原始 RR 序列。' : '差分在每对相邻搏动标注产生的 RR 间隔之间计算。';
  element('formula-note').textContent = 'RMSSD = √[Σ(相邻 RR 差)² / 差分对数]。当前 ' + current.summary.intervalCount + ' 个间隔，' + current.summary.consecutiveDifferenceCount + ' 对符合规则的相邻差分；均值 ' + format(current.summary.meanRR, 3) + ' ms，间隔样本标准差 ' + format(current.summary.sdnn, 3) + ' ms。' + differenceRule;
}

function renderOverview() {
  const svg = element('overview');
  svg.replaceChildren();
  const xFor = sample => 58 + sample / result.header.analysisFrames * 900;
  const yFor = value => 145 - (value - 400) / 1400 * 115;
  for (const milliseconds of [400, 1000, 1600]) {
    addSvg(svg, 'line', { x1: 58, x2: 958, y1: yFor(milliseconds), y2: yFor(milliseconds), stroke: '#d5ddd3' });
    addSvg(svg, 'text', { x: 49, y: yFor(milliseconds) + 4, 'text-anchor': 'end', fill: '#68766c', 'font-size': 10 }, String(milliseconds));
  }
  for (const seconds of [0, 60, 120, 180, 240, 300]) addSvg(svg, 'text', { x: xFor(seconds * 360), y: 173, 'text-anchor': 'middle', fill: '#68766c', 'font-size': 10 }, seconds + 's');
  addSvg(svg, 'text', { x: 14, y: 17, fill: '#68766c', 'font-size': 10 }, 'RR / ms');
  for (const interval of result.intervals) addSvg(svg, 'circle', { cx: xFor(interval.rightSample), cy: yFor(interval.milliseconds), r: 1.8, fill: interval.nn ? '#869b8c' : colors.accent, opacity: .3 });
  for (const interval of summarizeMode(result, mode).intervals) {
    const bridged = interval.bridgedCodes?.length > 0;
    addSvg(svg, 'circle', { cx: xFor(interval.rightSample), cy: yFor(interval.milliseconds), r: bridged ? 4 : interval.nn === false ? 3 : 2.1, fill: bridged ? colors.bridge : colors[mode], opacity: .9 });
  }
  atrialIndices.forEach((eventIndex, position) => {
    const xPosition = xFor(result.beatEvents[eventIndex].sample);
    const button = addSvg(svg, 'g', { tabindex: 0, role: 'button', 'aria-label': '查看 A' + (position + 1) + '，' + timeLabel(result.beatEvents[eventIndex].sample) });
    addSvg(button, 'rect', { x: xPosition - 12, y: 2, width: 24, height: 24, rx: 5, fill: eventIndex === selectedEventIndex ? '#283b34' : '#b35e40' });
    addSvg(button, 'text', { x: xPosition, y: 18, 'text-anchor': 'middle', fill: '#fff', 'font-size': 10 }, 'A' + (position + 1));
    button.addEventListener('click', () => selectEvent(eventIndex));
    button.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectEvent(eventIndex); } });
  });
}

function renderLocal() {
  const svg = element('plot');
  svg.replaceChildren();
  const event = result.beatEvents[selectedEventIndex];
  const rate = result.header.sampleRate;
  const start = Math.max(0, Math.min(event.sample - 3.5 * rate, result.header.analysisFrames - 7 * rate));
  const end = start + 7 * rate;
  const xFor = sample => 140 + (sample - start) / (end - start) * 820;
  element('local-caption').textContent = 'A' + (atrialIndices.indexOf(selectedEventIndex) + 1) + ' · ' + timeLabel(start) + '—' + timeLabel(end) + ' · 每个采样点均绘制，无滤波；两导联与四个窗口使用相同 −1.0 至 1.5 mV 标尺。';
  for (let seconds = Math.ceil(start / rate); seconds <= end / rate; seconds += 1) {
    const position = xFor(seconds * rate);
    addSvg(svg, 'line', { x1: position, x2: position, y1: 25, y2: 580, stroke: '#e0e6dc' });
    addSvg(svg, 'text', { x: position, y: 607, 'text-anchor': 'middle', fill: '#68766c', 'font-size': 11 }, seconds + ' s');
  }
  for (const [channelIndex, top] of [[0, 35], [1, 225]]) {
    const specification = result.header.channelSpecs[channelIndex];
    const yFor = millivolts => top + (1.5 - millivolts) / 2.5 * 155;
    for (const millivolts of [-1, 0, 1]) {
      const position = yFor(millivolts);
      addSvg(svg, 'line', { x1: 140, x2: 960, y1: position, y2: position, stroke: '#dce4d7' });
      addSvg(svg, 'text', { x: 125, y: position + 4, 'text-anchor': 'end', fill: '#68766c', 'font-size': 10 }, millivolts + ' mV');
    }
    addSvg(svg, 'text', { x: 12, y: top + 22, fill: channelIndex ? colors.bridge : colors.strictNN, 'font-size': 17 }, specification.name);
    let path = '';
    for (let sample = Math.ceil(start); sample < Math.min(end, result.channels[channelIndex].length); sample += 1) {
      const value = (result.channels[channelIndex][sample] - specification.adcZero) / specification.gain;
      path += (path ? 'L' : 'M') + xFor(sample).toFixed(2) + ' ' + yFor(value).toFixed(2) + ' ';
    }
    addSvg(svg, 'path', { d: path, fill: 'none', stroke: channelIndex ? colors.bridge : colors.strictNN, 'stroke-width': 1.3 });
  }
  for (const mark of result.beatEvents.filter(mark => mark.sample >= start && mark.sample < end)) {
    const xPosition = xFor(mark.sample);
    const isA = mark.type === 8;
    addSvg(svg, 'line', { x1: xPosition, x2: xPosition, y1: 28, y2: 382, stroke: isA ? colors.accent : '#869b8c', 'stroke-dasharray': isA ? '4 3' : '2 6', opacity: isA ? .8 : .3 });
    addSvg(svg, 'text', { x: xPosition, y: 20, 'text-anchor': 'middle', fill: isA ? colors.accent : '#68766c', 'font-size': isA ? 14 : 10, 'font-weight': isA ? 700 : 400 }, isA ? 'A' : 'N');
  }
  modes.forEach((value, index) => {
    const current = summarizeMode(result, value);
    const yPosition = 425 + index * 64;
    addSvg(svg, 'text', { x: 12, y: yPosition + 5, fill: colors[value], 'font-size': 12, 'font-weight': mode === value ? 750 : 400 }, ['全部相邻', '严格 N→N', '删除后桥接'][index]);
    const track = addSvg(svg, 'g', { opacity: mode === value ? 1 : .45, 'data-track': value });
    for (const interval of current.intervals.filter(interval => interval.leftSample >= start && interval.rightSample < end)) {
      const isTouching = interval.leftSample === event.sample || interval.rightSample === event.sample || interval.bridgedCodes?.length > 0;
      const color = isTouching ? colors.accent : colors[value];
      const left = xFor(interval.leftSample);
      const right = xFor(interval.rightSample);
      addSvg(track, 'line', { x1: left + 2, x2: right - 2, y1: yPosition, y2: yPosition, stroke: color, 'stroke-width': isTouching ? 4 : 2 });
      for (const xPosition of [left, right]) addSvg(track, 'circle', { cx: xPosition, cy: yPosition, r: 3, fill: color });
      if (isTouching) addSvg(track, 'text', { x: (left + right) / 2, y: yPosition + 21, 'text-anchor': 'middle', fill: color, 'font-size': 11 }, format(interval.milliseconds) + ' ms');
    }
    if (value === 'strictNN') addSvg(track, 'text', { x: xFor(event.sample), y: yPosition + 21, 'text-anchor': 'middle', fill: '#68766c', 'font-size': 11 }, '缺口保留，不跨接');
  });
}

function selectEvent(index) {
  selectedEventIndex = index;
  const witness = aroundEvent(index);
  element('selected-context').textContent = timeLabel(witness.event.sample) + ' · A 参考标注 · N→A ' + format(witness.before.milliseconds, 3) + ' ms · A→N ' + format(witness.after.milliseconds, 3) + ' ms · 删 A 后 N→N ' + format(witness.bridge.milliseconds, 3) + ' ms（两段之和，不是原来一个 RR）。';
  element('prev-event').disabled = atrialIndices.indexOf(index) === 0;
  element('next-event').disabled = atrialIndices.indexOf(index) === atrialIndices.length - 1;
  renderOverview();
  renderLocal();
  for (const row of element('events-body').children) row.dataset.selected = String(Number(row.dataset.eventIndex) === index);
}

function renderEvents() {
  const body = element('events-body');
  body.replaceChildren();
  atrialIndices.forEach((index, position) => {
    const witness = aroundEvent(index);
    const row = document.createElement('tr');
    row.dataset.eventIndex = index;
    for (const value of ['A' + (position + 1) + ' / ' + timeLabel(witness.event.sample), format(witness.before.milliseconds, 3) + ' ms', format(witness.after.milliseconds, 3) + ' ms', format(witness.bridge.milliseconds, 3) + ' ms']) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    }
    const cell = document.createElement('td');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'event-button';
    button.textContent = '看 A' + (position + 1);
    button.addEventListener('click', eventClick => { eventClick.stopPropagation(); selectEvent(index); });
    cell.append(button);
    row.append(cell);
    body.append(row);
  });
}

function exportEvidence() {
  if (!result || !sourceCheck?.verified) return;
  const payload = {
    schemaVersion: 1, kind: 'everone-interbeat-witness', sourceCheck,
    parameters: { mode, startSecondsInclusive: 0, endSecondsExclusive: result.header.analysisSeconds, sampleRate: result.header.sampleRate },
    definitions: { rmssd: 'sqrt(mean((current RR - previous RR)^2)); strictNN differences require adjacent original intervals both N-to-N', intervalStandardDeviation: 'sample standard deviation; n-1 denominator', bridge: 'Delete A events, then reconnect successive retained N events. Not an artifact correction recommendation.' },
    selectedMode: summarizeMode(result, mode),
    summaries: { all: result.summary.allBeat, strictNN: result.summary.strictNN, bridge: result.summary.bridgeWarning },
    beatEvents: result.beatEvents.map(event => ({ sample: event.sample, code: event.type === 8 ? 'A' : 'N' })),
    selectedEvent: buildEventWitness(result, selectedEventIndex)
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'interbeat-record-100.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fail(message) {
  result = null;
  sourceCheck = null;
  element('workspace').hidden = true;
  element('source-state').dataset.state = 'error';
  element('source-state').textContent = '来源核验或分析失败；未显示结果。';
  element('error-message').hidden = false;
  element('error-message').textContent = message;
  element('export-json').disabled = true;
}

element('export-json').addEventListener('click', exportEvidence);
for (const [id, offset] of [['prev-event', -1], ['next-event', 1]]) element(id).addEventListener('click', () => {
  const index = atrialIndices.indexOf(selectedEventIndex) + offset;
  if (result && index >= 0 && index < atrialIndices.length) selectEvent(atrialIndices[index]);
});
try {
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  const timeout = setTimeout(() => { fail('档案读取超过 30 秒，请刷新后重试。'); worker.terminate(); }, 30000);
  worker.addEventListener('error', event => { clearTimeout(timeout); fail(event.message || 'Interbeat worker failed.'); worker.terminate(); });
  worker.addEventListener('message', ({ data }) => {
    clearTimeout(timeout);
    if (data.error) { fail(data.error); worker.terminate(); return; }
    result = data.result;
    sourceCheck = data.sourceCheck;
    atrialIndices = result.beatEvents.map((event, index) => event.type === 8 ? index : -1).filter(index => index >= 0);
    element('workspace').hidden = false;
    element('source-state').dataset.state = 'ok';
    element('source-state').textContent = '两份原档 + 派生三行头的长度与 SHA-256 已核验 · 前 300 秒已解析';
    renderMetrics();
    renderModeCards();
    renderEvents();
    selectEvent(atrialIndices[0]);
    element('export-json').disabled = false;
    worker.terminate();
  });
  worker.postMessage({ type: 'LOAD_INTERBEAT' });
} catch (error) { fail(error.message); }
