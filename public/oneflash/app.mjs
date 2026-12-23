import { apparentSpeedWitness, simulateRing } from './engine.mjs';
import { createEchoScore } from './score.mjs';
import { encodeWav } from '../phaseweave/wav.mjs';

const element = id => document.getElementById(id);
const svgNamespace = 'http://www.w3.org/2000/svg';
const segmentCount = 48;
const windowDays = 7;
const secondsPerYear = 4;
let selected = new Set(Array.from({ length: segmentCount / 2 }, (_unused, index) => index * 2));
let inclinationDeg = 60;
let observerElapsedDays = 0;
let simulation = simulateRing({ inclinationDeg, segments: segmentCount });
let context = null;
let transport = null;
let frame = null;
let audioTicket = 0;
let volume = 0.35;
let focusedRingIndex = 0;

function svgNode(name, attributes = {}, content) {
  const node = document.createElementNS(svgNamespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (content !== undefined) node.textContent = content;
  return node;
}

function label(content, column, row, fill = '#b5c3be', size = 9) {
  return svgNode('text', { x: column, y: row, fill, 'font-size': size, 'text-anchor': 'middle' }, content);
}

function position(point, telescope) {
  return telescope
    ? { column: 443 + point.projectedXLy * 214, row: 193 - point.projectedYLy * 214 }
    : { column: 145 + Math.cos(point.phaseRad) * 108, row: 193 - Math.sin(point.phaseRad) * 108 };
}

function renderMap() {
  const children = [
    label('源的静止系 / 环在同一刻受光', 145, 29, '#edce95'),
    label('远方望远镜 / ' + inclinationDeg + '° 投影', 443, 29, '#a8e2d6'),
    svgNode('circle', { cx: 145, cy: 193, r: 108, fill: 'none', stroke: '#e2c88a50', 'stroke-dasharray': '2 4' }),
    svgNode('circle', { cx: 145, cy: 193, r: 6, fill: '#f6d591' }),
    svgNode('circle', { cx: 443, cy: 193, r: 4, fill: '#b6c9c4' }),
    svgNode('path', { d: simulation.points.map((point, index) => {
      const location = position(point, true); return (index === 0 ? 'M' : 'L') + location.column + ' ' + location.row;
    }).join(' ') + 'Z', fill: 'none', stroke: '#9cc5bc43', 'stroke-width': 0.8 }),
    label('源到每一点同为 0.5 光年', 145, 337),
    label('收到直达光后：+' + observerElapsedDays.toFixed(1) + ' 天', 443, 337, '#d7e7dc')
  ];
  let arrived = 0; let lit = 0;
  for (const [index, point] of simulation.points.entries()) {
    const local = position(point, false); const distant = position(point, true);
    const recording = selected.has(index);
    const received = observerElapsedDays >= point.arrivalDelayDays;
    const recent = received && observerElapsedDays - point.arrivalDelayDays <= windowDays;
    if (recording && received) arrived += 1;
    if (recording && recent) lit += 1;
    children.push(svgNode('circle', { cx: local.column, cy: local.row, r: recording ? 2.9 : 1.7, fill: '#ecca89', opacity: recording ? 0.95 : 0.3 }));
    if (recording && recent) children.push(svgNode('circle', { cx: distant.column, cy: distant.row, r: 9, fill: '#93e9d01c', stroke: '#93e9d04a' }));
    children.push(svgNode('circle', { cx: distant.column, cy: distant.row, r: 5.5,
      fill: !recording ? '#283640' : recent ? '#b7ffe9' : received ? '#719e92' : '#587174',
      stroke: recording ? '#c6e4d7' : '#667a7c', 'stroke-width': recording ? 0.9 : 0.5,
      'data-ring-index': index, tabindex: index === focusedRingIndex ? 0 : -1, role: 'button',
      'aria-pressed': String(recording), 'aria-label': '环段 ' + (index + 1) + '，迟到 ' + point.arrivalDelayDays.toFixed(2) + ' 天，' + (recording ? '记录' : '不记录') }));
  }
  const witness = apparentSpeedWitness({ inclinationDeg });
  for (const [mark, point] of [['A', witness.first], ['B', witness.second]]) {
    const distant = position(point, true);
    children.push(label(mark, distant.column + 10, distant.row - 10, '#f6c783', 11));
  }
  children.push(label('高亮过去 ' + windowDays + ' 天的显示窗；不是持续散射', 300, 379, '#889e98', 8));
  const focused = document.activeElement?.getAttribute('data-ring-index');
  element('echo-map').replaceChildren(...children);
  if (focused !== null && focused !== undefined) element('echo-map').querySelector('[data-ring-index="' + focused + '"]')?.focus({ preventScroll: true });
  element('arrival-count').textContent = arrived + ' / ' + selected.size + ' 个已记录环段抵达；窗中 ' + lit + ' 个';
}

function render() {
  renderMap();
  element('inclination').value = String(inclinationDeg);
  element('inclination-label').textContent = inclinationDeg + '° / ' + (inclinationDeg === 0 ? '正面' : inclinationDeg === 90 ? '侧向' : '斜视');
  element('observer-time').value = String(observerElapsedDays);
  element('observer-time-label').textContent = observerElapsedDays.toFixed(1) + ' 天';
  element('delay-range').textContent = simulation.arrival.earliestDays.toFixed(2) + ' → ' + simulation.arrival.latestDays.toFixed(2) + ' 天';
  element('time-extent').textContent = '固定全年刻度 365.25 天';
  const witness = apparentSpeedWitness({ inclinationDeg });
  const sameTime = witness.arrivalDifferenceDays < 1e-9;
  element('witness-summary').textContent = 'A（环上 90°）与 B（60°）同时受闪：A 在直达光后 '
    + witness.first.arrivalDelayDays.toFixed(2) + ' 天抵达，B 在 ' + witness.second.arrivalDelayDays.toFixed(2) + ' 天抵达，相差 '
    + witness.arrivalDifferenceDays.toFixed(2) + ' 天。';
  element('witness-explanation').textContent = '两点天空投影间距 ' + witness.projectedDistanceLy.toFixed(4) + ' 光年（小角近似 '
    + witness.angularDistanceArcsec.toFixed(4) + ' 角秒）。' + (sameTime
      ? '它们同时抵达，不定义有限的平均扫过速度。'
      : '投影距离 ÷ 接收时差 = ' + witness.apparentSpeedC.toFixed(2) + 'c；这是两个亮点图样之间的平均表观值。');
  element('witness-boundary').textContent = '当前模型 i=' + inclinationDeg + '°，半径 0.5 光年、观察距离 168,000 光年。改变倾角会实时重算；两点尘埃均未移动，也不在它们之间传递任何新讯息。';
  for (const input of element('segment-picker').querySelectorAll('input')) input.checked = selected.has(Number(input.value));
  element('selection-count').textContent = selected.size + ' / ' + segmentCount + ' 个记录点';
  element('play-echo').disabled = transport !== null || selected.size === 0;
  element('stop-echo').disabled = transport === null;
  element('export-wav').disabled = selected.size === 0;
}

function stopAudio(message) {
  audioTicket += 1;
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  if (transport !== null) {
    const previous = transport; transport = null;
    previous.source.onended = null; previous.source.stop();
    previous.source.disconnect(); previous.gain.disconnect();
  }
  if (message) element('clock-note').textContent = message;
  render();
}

function changeRecording(index) {
  stopAudio();
  if (selected.has(index)) selected.delete(index); else selected.add(index);
  element('clock-note').textContent = '改变记录掩模，不改尘埃位置或光程。4 秒 / 年时标保持不变。'; render();
}

function currentScore() {
  return createEchoScore(simulation, { selectedIndices: [...selected].sort((first, second) => first - second), secondsPerYear });
}

async function play() {
  stopAudio(); const ticket = audioTicket;
  try {
    const score = currentScore();
    if (!context) context = new AudioContext();
    await context.resume();
    if (ticket !== audioTicket) return;
    const buffer = context.createBuffer(1, score.samples.length, score.sampleRate); buffer.copyToChannel(score.samples, 0);
    const source = context.createBufferSource(); source.buffer = buffer;
    const gain = context.createGain(); gain.gain.value = volume;
    source.connect(gain); gain.connect(context.destination);
    const start = context.currentTime + 0.05;
    transport = { source, gain };
    source.onended = () => {
      if (ticket !== audioTicket) return;
      source.disconnect(); gain.disconnect(); transport = null;
      if (frame !== null) cancelAnimationFrame(frame); frame = null;
      observerElapsedDays = Math.min(365.25, simulation.arrival.latestDays + windowDays);
      element('clock-note').textContent = '这份接收谱已结束。可换记录点或倾角，再以同一时标比较。'; render();
    };
    source.start(start);
    element('clock-note').textContent = '4 秒代表 1 儒略年；音高只编码环段编号。非宇宙声波，设备音量无声压校准。';
    const animate = () => {
      if (ticket !== audioTicket || transport === null) return;
      observerElapsedDays = Math.min(365.25, Math.max(0, context.currentTime - start) / secondsPerYear * 365.25);
      render(); frame = requestAnimationFrame(animate);
    };
    animate();
  } catch (error) { stopAudio('未能播放：' + error.message); }
}

function download(content, mime, filename) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement('a'); link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

element('segment-picker').replaceChildren(...simulation.points.map((_point, index) => {
  const wrapper = document.createElement('label');
  const input = document.createElement('input'); input.type = 'checkbox'; input.value = String(index);
  input.checked = selected.has(index); input.setAttribute('aria-label', '记录环段 ' + (index + 1));
  input.addEventListener('change', () => changeRecording(index));
  const text = document.createElement('span'); text.textContent = String(index + 1).padStart(2, '0');
  wrapper.append(input, text); return wrapper;
}));
element('inclination').addEventListener('input', event => {
  const nextInclination = Number(event.target.value);
  stopAudio(); inclinationDeg = nextInclination;
  simulation = simulateRing({ inclinationDeg, segments: segmentCount }); observerElapsedDays = 0;
  element('clock-note').textContent = '同一圈静止尘埃；只换观察方向，光程与接收时刻随之改变。'; render();
});
element('observer-time').addEventListener('input', event => {
  const nextTime = Number(event.target.value);
  stopAudio(); observerElapsedDays = nextTime; render();
});
element('echo-map').addEventListener('click', event => {
  const marker = event.target.closest('[data-ring-index]');
  if (marker) { focusedRingIndex = Number(marker.dataset.ringIndex); changeRecording(focusedRingIndex); }
});
element('echo-map').addEventListener('keydown', event => {
  const marker = event.target.closest('[data-ring-index]'); if (!marker) return;
  const index = Number(marker.dataset.ringIndex);
  if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); changeRecording(index); return; }
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  focusedRingIndex = event.key === 'Home' ? 0 : event.key === 'End' ? segmentCount - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + segmentCount) % segmentCount;
  marker.setAttribute('tabindex', '-1');
  const target = element('echo-map').querySelector('[data-ring-index="' + focusedRingIndex + '"]'); target.setAttribute('tabindex', '0'); target.focus();
});
element('select-all').addEventListener('click', () => { stopAudio(); selected = new Set(simulation.points.map((_point, index) => index)); render(); });
element('select-none').addEventListener('click', () => { stopAudio(); selected = new Set(); render(); });
element('play-echo').addEventListener('click', play);
element('stop-echo').addEventListener('click', () => stopAudio('已停止；可继续检查这份几何谱。'));
element('volume').addEventListener('input', event => {
  volume = Number(event.target.value) / 100; element('volume-label').textContent = event.target.value + '%';
  if (transport !== null) transport.gain.gain.setTargetAtTime(volume, context.currentTime, 0.015);
});
element('export-wav').addEventListener('click', () => {
  try { const score = currentScore(); download(encodeWav(score.samples, score.sampleRate), 'audio/wav', 'oneflash-' + inclinationDeg + 'deg.wav');
    element('file-status').textContent = '已生成本机合成 WAV；4 秒 / 年时标不变，试听音量不改导出。'; }
  catch (error) { element('file-status').textContent = '未导出：' + error.message; }
});
element('export-score').addEventListener('click', () => {
  const score = currentScore();
  download(JSON.stringify({ kind: 'everone-oneflash', version: 1, inclinationDeg, radiusLy: simulation.radiusLy, distanceLy: simulation.distanceLy,
    segments: segmentCount, selectedIndices: [...selected].sort((first, second) => first - second), secondsPerYear,
    events: score.events, note: 'Synthetic geometry and mono sound. Not observation or real space audio.' }, null, 2), 'application/json', 'oneflash-' + inclinationDeg + 'deg.json');
  element('file-status').textContent = '已导出几何条件、记录点与精确到达谱；这是本机合成规则，不是观测记录。';
});
document.addEventListener('visibilitychange', () => { if (document.hidden) stopAudio('页面隐藏后已停止。'); });
window.addEventListener('pagehide', () => stopAudio());
render();
