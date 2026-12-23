import { encodeWav } from './wav.mjs';
import { decodeWav, extractLoop } from './wav-reader.mjs';

const element = (id) => document.getElementById(id);
const presets = {
  pulse: [0.03, 0.03, 0.03, 1, 0.03, 0.03, 0.03, 0.03, 0.03, 0.03, 0.03, 1, 0.03, 0.03, 0.03, 0.03],
  rise: [0.03, 0.05, 0.08, 0.12, 0.18, 0.25, 0.34, 0.45, 0.57, 0.7, 0.83, 1, 0.8, 0.5, 0.22, 0.06],
  mist: Array(16).fill(0.6)
};
const svgNamespace = 'http://www.w3.org/2000/svg';
let target = [...presets.pulse];
let result = null;
let dirty = true;
let busy = false;
let requestId = 0;
let worker = null;
let timeout = null;
let context = null;
let transport = null;
let audioTicket = 0;
let volume = 0.25;
let decodedSource = null;
let loading = false;
let pendingSourceLabel = '';

function svgNode(name, attributes = {}) {
  const node = document.createElementNS(svgNamespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function controls() {
  for (const id of ['play-reference', 'play-shaped', 'export-reference', 'export-shaped']) {
    element(id).disabled = !result || busy || loading || dirty;
  }
  element('sculpt').disabled = busy || loading;
  element('sculpt').textContent = busy ? '正在重织相位…' : '用这条包络重织 ↗';
  element('stop').disabled = !transport;
  for (const input of document.querySelectorAll('.step-input, #material, [data-preset], #wav-input, #loop-size, #loop-start')) input.disabled = busy || loading;
}

function stopAudio() {
  audioTicket += 1;
  if (transport) {
    const previous = transport; transport = null;
    previous.source.onended = null;
    previous.gain.gain.cancelScheduledValues(context.currentTime);
    previous.gain.gain.setValueAtTime(previous.gain.gain.value, context.currentTime);
    previous.gain.gain.linearRampToValueAtTime(0, context.currentTime + 0.025);
    previous.source.stop(context.currentTime + 0.03);
    previous.source.onended = () => { previous.source.disconnect(); previous.gain.disconnect(); };
  }
  element('audio-state').textContent = '未播放 · 点击后才发声';
  controls();
}

function markDraft() {
  dirty = true; stopAudio();
  element('calculation-state').textContent = '包络草稿已改变；上次结果仍保留在图中。重织后才能试听或导出这份草稿。';
}

function renderSourceControls() {
  const custom = element('material').value === 'custom';
  element('custom-settings').hidden = !custom;
  if (!decodedSource || !custom) return;
  const size = Number(element('loop-size').value);
  const start = element('loop-start');
  start.max = String(decodedSource.frames - size);
  start.value = String(Math.min(Number(start.value), Number(start.max)));
  element('loop-start-label').textContent = (Number(start.value) / decodedSource.sampleRate).toFixed(4) + ' 秒';
  element('source-summary').textContent = decodedSource.name + ' · ' + decodedSource.sampleRate + ' Hz · '
    + decodedSource.channels + ' 声道 → 单声道均值 · 原长 ' + (decodedSource.frames / decodedSource.sampleRate).toFixed(3)
    + ' 秒。草稿取第 ' + start.value + ' 帧起的 ' + size + ' 帧（' + (size / decodedSource.sampleRate).toFixed(4) + ' 秒），不重采样、不补零。';
}

async function importWav(event) {
  const file = event.target.files[0];
  if (!file || busy || loading) return;
  stopAudio(); loading = true; controls();
  element('import-state').textContent = '正在本地读取 WAV，不发送文件。';
  try {
    if (file.size > 32 * 1024 * 1024) throw new RangeError('WAV 上限是 32 MiB。');
    const decoded = decodeWav(await file.arrayBuffer());
    const size = Math.min(65536, 2 ** Math.floor(Math.log2(decoded.frames)));
    decodedSource = { ...decoded, name: file.name };
    for (const option of element('loop-size').options) option.disabled = Number(option.value) > decoded.frames;
    element('loop-size').value = String(size); element('loop-start').value = '0';
    element('custom-material').disabled = false; element('material').value = 'custom';
    renderSourceControls(); markDraft();
    element('import-state').textContent = '材料已留在本页内存中。选好片段，再点击重织；关闭页面即丢弃，不保存到浏览器。';
  } catch (error) {
    element('import-state').textContent = '没有替换材料：' + error.message + ' 上次材料、包络与结果仍保留。';
  } finally { loading = false; event.target.value = ''; controls(); }
}

function renderEditor() {
  element('steps').replaceChildren(...target.map((value, index) => {
    const label = document.createElement('label'); label.className = 'step';
    const input = document.createElement('input');
    input.type = 'range'; input.className = 'step-input'; input.min = '0'; input.max = '100'; input.step = '1'; input.value = String(Math.round(value * 100));
    input.setAttribute('aria-label', '包络第 ' + (index + 1) + ' 格的相对强度');
    const output = document.createElement('output'); output.textContent = input.value;
    const number = document.createElement('span'); number.textContent = String(index + 1).padStart(2, '0');
    input.addEventListener('input', () => { target[index] = Number(input.value) / 100; output.textContent = input.value; markDraft(); });
    label.append(output, input, number); return label;
  }));
}

function waveform(id, samples, color) {
  const svg = element(id); const paths = [];
  for (let column = 0; column < 640; column += 1) {
    let minimum = 1; let maximum = -1;
    const start = Math.floor(column * samples.length / 640); const end = Math.floor((column + 1) * samples.length / 640);
    for (let index = start; index < end; index += 1) { minimum = Math.min(minimum, samples[index]); maximum = Math.max(maximum, samples[index]); }
    paths.push('M' + column + ',' + (55 - maximum * 55) + 'V' + (55 - minimum * 55));
  }
  svg.replaceChildren(svgNode('line', { x1: 0, x2: 640, y1: 55, y2: 55, stroke: '#ffffff18' }),
    svgNode('path', { d: paths.join(''), stroke: color, 'stroke-width': 1 }));
}

function renderResult() {
  element('empty-result').hidden = true; element('result').hidden = false;
  waveform('reference-wave', result.reference, '#a9a1b8'); waveform('shaped-wave', result.shaped, '#a9ded1');
  const scale = Math.max(...result.targetEnvelope, ...result.shapedMetrics.envelope) * 1.12;
  const envelope = element('envelope');
  const bars = result.targetEnvelope.map((value, index) => svgNode('rect', { x: index * 40 + 1, y: 150 - value / scale * 140, width: 38, height: value / scale * 140, fill: '#dcb77a29', stroke: '#dcb77a66' }));
  const points = result.shapedMetrics.envelope.map((value, index) => (index * 40 + 20) + ',' + (150 - value / scale * 140)).join(' ');
  envelope.replaceChildren(...bars, svgNode('polyline', { points, fill: 'none', stroke: '#a9ded1', 'stroke-width': 2.5 }));
  const spectrum = element('spectrum');
  const spectralNodes = result.spectrumBars.map((entry, index) => svgNode('line', { x1: index * 640 / 96, x2: index * 640 / 96, y1: 130, y2: 130 - Math.sqrt(entry.reference) * 120, stroke: '#dcb77a55', 'stroke-width': 5 }));
  const spectralPoints = result.spectrumBars.map((entry, index) => (index * 640 / 96) + ',' + (130 - Math.sqrt(entry.shaped) * 120)).join(' ');
  spectrum.replaceChildren(...spectralNodes, svgNode('polyline', { points: spectralPoints, fill: 'none', stroke: '#a9ded1', 'stroke-width': 1.5 }));
  element('duration').textContent = result.duration.toFixed(3) + ' 秒 / 圈';
  element('result-source').textContent = result.sourceLabel;
  document.querySelector('.spectrum-card .time-axis span:last-child').textContent = (result.spectrumRange[1] / 1000).toFixed(1) + ' kHz';
  element('rms-reference').textContent = result.referenceMetrics.rms.toFixed(5);
  element('rms-shaped').textContent = result.shapedMetrics.rms.toFixed(5);
  element('crest-reference').textContent = result.referenceMetrics.crest.toFixed(2) + '×';
  element('crest-shaped').textContent = result.shapedMetrics.crest.toFixed(2) + '×';
  element('fit-error').textContent = (result.envelopeError * 100).toFixed(2) + '%';
  element('spectral-error').textContent = result.spectralError.toExponential(2);
  element('fit-note').textContent = '选用第 ' + result.selectedIteration + ' / ' + result.iterations + ' 次迭代；目标距离从 '
    + (result.history[0] * 100).toFixed(2) + '% 到 ' + (result.envelopeError * 100).toFixed(2)
    + '%。距离是 16 格 RMS 包络的相对 L2 差，不是成功概率，也没有全局最优保证。';
  element('gain-note').textContent = '这次两段共同乘以 ' + result.sharedGain.toFixed(4)
    + '，避免样本峰值超限；没有分别归一化。试听音量与播放器首尾淡化不属于频谱保持检验，导出为未淡化的单圈 float32 WAV。';
  element('calculation-state').textContent = result.envelopeError > 0.35
    ? '重织完成，但目标没有接近：本次相位搜索未能形成这条包络。换片段、材料或目标，不把残差藏掉。'
    : '已生成一对整圈幅频谱相同到浮点精度的声音。试听、比较包络，或带走你塑形的循环。';
}

function calculate() {
  if (busy || loading) return;
  if (!target.some((value) => value > 0)) { element('calculation-state').textContent = '全静音目标与保留非零频谱冲突。至少保留一格强度；上次结果没有被替换。'; return; }
  const material = element('material').value;
  const input = { material, target: [...target] };
  if (material === 'custom') {
    try {
      input.samples = extractLoop(decodedSource, { startFrame: Number(element('loop-start').value), size: Number(element('loop-size').value) });
      input.sampleRate = decodedSource.sampleRate;
    } catch (error) { element('calculation-state').textContent = '没有替换结果：' + error.message; return; }
  }
  pendingSourceLabel = material === 'custom'
    ? '结果来源：' + decodedSource.name + ' · 起始帧 ' + element('loop-start').value + ' · '
      + input.samples.length + ' 帧 / ' + input.sampleRate + ' Hz。幅谱比较针对此单声道片段，不是整份原录音。'
    : '结果来源：' + element('material').selectedOptions[0].textContent + ' · 本地合成。';
  stopAudio(); busy = true; controls();
  element('calculation-state').textContent = '正在 Worker 中交替投影：满足时间目标，再恢复每个频率格点的幅值。';
  try {
    if (!worker) {
      worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (data.id !== requestId) return;
        clearTimeout(timeout); busy = false;
        if (data.error) { element('calculation-state').textContent = '未替换结果：' + data.error; }
        else { result = data.result; result.sourceLabel = pendingSourceLabel; dirty = false; renderResult(); }
        controls();
      };
      worker.onerror = () => {
        clearTimeout(timeout); worker.terminate(); worker = null; busy = false; dirty = true;
        element('calculation-state').textContent = '计算线程没有完成；保留旧结果。可重新重织，不在主线程偷偷重算。'; controls();
      };
    }
    requestId += 1;
    worker.postMessage({ id: requestId, input }, input.samples ? [input.samples.buffer] : []);
    timeout = setTimeout(() => {
      if (worker) { worker.terminate(); worker = null; }
      busy = false; dirty = true; element('calculation-state').textContent = '计算超过 15 秒，已停止并保留旧结果。'; controls();
    }, 15000);
  } catch (error) { busy = false; element('calculation-state').textContent = '无法启动：' + error.message; controls(); }
}

async function play(which) {
  if (!result || dirty || busy || loading) return;
  stopAudio(); const ticket = audioTicket;
  try {
    if (!context) context = new AudioContext();
    if (context.state === 'suspended') await context.resume();
    if (ticket !== audioTicket || dirty || busy || loading) return;
    const samples = result[which];
    const buffer = context.createBuffer(1, samples.length, result.sampleRate); buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource(); source.buffer = buffer; source.loop = true;
    const gain = context.createGain(); const start = context.currentTime + 0.015; const end = start + result.duration * 3;
    const fade = Math.min(0.025, result.duration / 2);
    gain.gain.setValueAtTime(0, start); gain.gain.linearRampToValueAtTime(volume, start + fade);
    gain.gain.setValueAtTime(volume, end - fade); gain.gain.linearRampToValueAtTime(0, end);
    source.connect(gain); gain.connect(context.destination);
    transport = { source, gain, end };
    source.onended = () => { source.disconnect(); gain.disconnect(); if (transport?.source === source) { transport = null; element('audio-state').textContent = '试听结束 · 未播放'; controls(); } };
    source.start(start); source.stop(end + 0.01);
    element('audio-state').textContent = '正在试听' + (which === 'reference' ? '原相位' : '塑形后') + ' · 三圈后自动停止'; controls();
  } catch (error) { element('audio-state').textContent = '未能播放：' + error.message; }
}

function download(which) {
  if (!result || dirty || busy || loading) return;
  const bytes = encodeWav(result[which], result.sampleRate);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
  const link = document.createElement('a'); link.href = url; link.download = 'phaseweave-' + result.material + '-' + which + '.wav'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  element('audio-state').textContent = '已导出 ' + which + ' 单圈 WAV；音量滑杆不改变导出样本。';
}

for (const button of document.querySelectorAll('[data-preset]')) {
  button.addEventListener('click', () => { target = [...presets[button.dataset.preset]]; renderEditor(); markDraft(); });
}
element('material').addEventListener('change', () => { renderSourceControls(); markDraft(); });
element('wav-input').addEventListener('change', importWav);
element('loop-size').addEventListener('change', () => { renderSourceControls(); markDraft(); });
element('loop-start').addEventListener('input', () => { renderSourceControls(); markDraft(); });
element('sculpt').addEventListener('click', calculate);
element('play-reference').addEventListener('click', () => play('reference'));
element('play-shaped').addEventListener('click', () => play('shaped'));
element('stop').addEventListener('click', stopAudio);
element('export-reference').addEventListener('click', () => download('reference'));
element('export-shaped').addEventListener('click', () => download('shaped'));
element('volume').addEventListener('input', (event) => {
  volume = Number(event.target.value) / 100; element('volume-label').textContent = event.target.value + '%';
  if (transport) {
    const end = transport.end; const now = context.currentTime;
    if (end - now <= 0.06) { stopAudio(); return; }
    transport.gain.gain.cancelScheduledValues(now); transport.gain.gain.setValueAtTime(transport.gain.gain.value, now);
    transport.gain.gain.linearRampToValueAtTime(volume, Math.min(now + 0.025, end - 0.025));
    if (end - now > 0.05) transport.gain.gain.setValueAtTime(volume, end - 0.025);
    transport.gain.gain.linearRampToValueAtTime(0, Math.max(now + 0.03, end));
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) stopAudio(); });
window.addEventListener('pagehide', stopAudio);
renderEditor(); calculate();
