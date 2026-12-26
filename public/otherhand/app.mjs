import { encodePcm16Wav, parsePcmWav, renderComparison, straightScore, summarizeSignal, validateScore } from './engine.mjs';

const element = (id) => document.getElementById(id);
const SAMPLE_RATE = 44100;
const SVG_NS = 'http://www.w3.org/2000/svg';
const PROJECT_FORMAT = 'everone-otherhand-project';
const SPEED_SECONDS = Object.freeze({ 20: 3, 60: 1 });
const TRACKED_START = 1 / 9;
const TRACKED_END = 7 / 9;
const MAX_PCM16_SAMPLE = 32767 / 32768;
const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
const state = {
  manifest: null,
  selection: { materialId: 0, direction: 0, repeat: 0 },
  score: straightScore(),
  masterGain: 0.2,
  current: null,
  loaded: new Map(),
  renderTicket: 0,
  playbackTicket: 0,
  context: null,
  transport: null,
  drawPointer: null,
  previewKnots: null,
  projectPending: false,
};

function recordFor(speed, selection = state.selection) {
  if (!state.manifest) return null;
  return state.manifest.records.find((record) => record.materialId === selection.materialId
    && record.direction === selection.direction && record.speed === speed && record.repeat === selection.repeat);
}

function nonemptyText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(label + ' 必须是非空文本。');
  return value.trim();
}

function secureLink(value, label) {
  const url = new URL(nonemptyText(value, label));
  if (url.protocol !== 'https:') throw new TypeError(label + ' 必须是 HTTPS 链接。');
  return url.href;
}

function displayMaterialLabel(material) {
  return material.id === 0 ? 'Nyatoh · 木材' : material.label;
}

function validateManifest(input) {
  if (!input || typeof input !== 'object' || input.schemaVersion !== 1) throw new TypeError('录音清单必须使用 schemaVersion 1。');
  if (typeof input.revision !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(input.revision)) throw new TypeError('录音清单修订号无效。');
  if (input.sampleRate !== SAMPLE_RATE || !Number.isFinite(input.sharedGain) || input.sharedGain <= 0 || input.sharedGain > 128) {
    throw new TypeError('录音清单的共同渲染增益或 44,100 Hz 采样率无效。');
  }
  if (!Array.isArray(input.materials) || input.materials.length !== 2 || !Array.isArray(input.records) || input.records.length !== 16) {
    throw new TypeError('录音清单必须有两种材料和完整的 16 条原录音。');
  }
  const materials = new Map();
  for (const material of input.materials) {
    if (!material || ![0, 103].includes(material.id) || materials.has(material.id)
        || typeof material.name !== 'string' || typeof material.label !== 'string'
        || !material.name.trim() || !material.label.trim()) throw new TypeError('材料编号、名称或标签无效。');
    materials.set(material.id, material);
  }
  if (!materials.has(0) || !materials.has(103)) throw new TypeError('录音清单缺少指定的两种材料。');
  const recordIds = new Set();
  const selections = new Set();
  for (const record of input.records) {
    if (!record || !materials.has(record.materialId) || ![0, 90].includes(record.direction)
        || ![20, 60].includes(record.speed) || ![0, 1].includes(record.repeat)
        || record.forceMilliNewton !== 500 || !Number.isSafeInteger(record.frames)
        || record.frames < (record.speed === 20 ? 2.5 : 0.9) * SAMPLE_RATE
        || record.id !== record.materialId + '_' + record.direction + '_' + record.speed + '_500_' + record.repeat
        || record.path !== './audio/' + record.id + '.wav' || recordIds.has(record.id)
        || !/^[a-f\d]{64}$/.test(record.sha256) || !/^[a-f\d]{64}$/.test(record.sourceSha256)
        || !Number.isFinite(record.rawRms) || record.rawRms < 0
        || !Number.isFinite(record.rawPeak) || record.rawPeak < 0
        || typeof record.sourceFormat !== 'string' || !record.sourceFormat.trim()
        || !record.positionMap || !Array.isArray(record.positionMap.timeSeconds)
        || !Array.isArray(record.positionMap.position) || record.positionMap.timeSeconds.length !== record.positionMap.position.length
        || !record.cropPreview || !Number.isFinite(record.cropPreview.startSeconds)
        || !Number.isFinite(record.cropPreview.endSeconds) || !Number.isFinite(record.cropPreview.durationSeconds)) {
      throw new TypeError('录音 ID、PCM16 WAV、双重 SHA-256 或 100 Hz 位置追踪裁片无效。');
    }
    trackedBand(record);
    const selection = [record.materialId, record.direction, record.speed, record.repeat].join(':');
    if (selections.has(selection)) throw new TypeError('录音清单有重复的材料和速度选择。');
    recordIds.add(record.id);
    selections.add(selection);
    record.sourceUrl = secureLink(record.sourceUrl, '录音来源 URL');
  }
  if (selections.size !== 16) throw new TypeError('录音清单没有覆盖两种材料、两种方向、两档速度和两次重复。');
  if (!input.source || typeof input.source !== 'object') throw new TypeError('录音出处信息缺失。');
  const source = {
    name: nonemptyText(input.source.name, '来源名称'),
    url: secureLink(input.source.url, '来源网址'),
    paperUrl: secureLink(input.source.paperUrl, '论文来源'),
    license: nonemptyText(input.source.license, '录音许可'),
    licenseUrl: secureLink(input.source.licenseUrl, '录音许可网址'),
  };
  return {
    schemaVersion: 1, revision: input.revision, sampleRate: SAMPLE_RATE, sharedGain: input.sharedGain,
    attribution: nonemptyText(input.attribution, '录音署名'), source,
    materials: input.materials.map((material) => ({ id: material.id, label: material.label, name: material.name })),
    records: input.records.map((record) => ({ ...record })),
  };
}

function svgNode(name, attributes) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function buildAttribution() {
  const container = element('attribution');
  container.replaceChildren();
  const source = state.manifest.source;
  container.append(state.manifest.attribution + ' ');
  for (const [label, url] of [
    ['录音出处：' + source.name, source.url],
    ['论文 / 实验来源', source.paperUrl],
    ['Apache-2.0 许可全文', source.licenseUrl],
  ]) {
    if (container.lastChild !== container.firstChild && container.lastChild.nodeType !== Node.TEXT_NODE) container.append(' · ');
    const link = document.createElement('a');
    link.textContent = label;
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    container.append(link);
  }
  container.firstChild.textContent = state.manifest.attribution + ' · 原录音许可：' + source.license + ' · ';
}

function requiredFrames(record) {
  return SPEED_SECONDS[record.speed] * SAMPLE_RATE;
}

function trackedTimeAtPosition(track, target) {
  let lowerBound = 0;
  let afterLast = track.position.length;
  while (lowerBound < afterLast) {
    const middle = Math.floor((lowerBound + afterLast) / 2);
    if (track.position[middle] < target) lowerBound = middle + 1;
    else afterLast = middle;
  }
  if (lowerBound >= track.position.length) {
    throw new RangeError('实录位置追踪没有到达共享带进度 ' + target.toFixed(3) + '。');
  }
  if (lowerBound === 0) return track.timeSeconds[0];
  if (track.position[lowerBound] === target) {
    let plateauLower = lowerBound + 1;
    let plateauUpper = track.position.length;
    while (plateauLower < plateauUpper) {
      const middle = Math.floor((plateauLower + plateauUpper) / 2);
      if (track.position[middle] <= target) plateauLower = middle + 1;
      else plateauUpper = middle;
    }
    return (track.timeSeconds[lowerBound] + track.timeSeconds[plateauLower - 1]) / 2;
  }
  const lower = lowerBound - 1;
  const fraction = (target - track.position[lower]) / (track.position[lowerBound] - track.position[lower]);
  return track.timeSeconds[lower] + fraction * (track.timeSeconds[lowerBound] - track.timeSeconds[lower]);
}

function crossingTime(track, target) {
  return trackedTimeAtPosition(track, target);
}

function trackedBand(record) {
  const track = record.positionMap;
  if (!Array.isArray(track.timeSeconds) || !Array.isArray(track.position)
      || track.timeSeconds.length !== track.position.length || track.position.length < 2 || track.position.length > 4096) {
    throw new TypeError('100 Hz 位置追踪需要 2–4096 对完整样本。');
  }
  for (let index = 0; index < track.position.length; index += 1) {
    const time = track.timeSeconds[index];
    const position = track.position[index];
    if (!Number.isFinite(time) || time < 0 || time > 60
        || !Number.isFinite(position) || position < 0 || position > 1
        || (index > 0 && (time <= track.timeSeconds[index - 1] || position < track.position[index - 1]))) {
      throw new RangeError('实测位置必须随时间单调前行，且每个时间／位置值必须处于原录音边界内。');
    }
  }
  const preview = record.cropPreview;
  const startSeconds = trackedTimeAtPosition(track, TRACKED_START);
  const endSeconds = trackedTimeAtPosition(track, TRACKED_END);
  const durationSeconds = endSeconds - startSeconds;
  const startFrame = Math.round(startSeconds * SAMPLE_RATE);
  const endFrame = Math.round(endSeconds * SAMPLE_RATE);
  const previewError = Math.abs(durationSeconds - preview.durationSeconds);
  const timestampTolerance = 0.021;
  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0
      || endSeconds >= record.frames / SAMPLE_RATE || endSeconds <= startSeconds
      || !Number.isFinite(preview.durationSeconds) || previewError > 1 / SAMPLE_RATE
      || Math.abs(startSeconds - crossingTime(track, TRACKED_START)) > timestampTolerance
      || Math.abs(endSeconds - crossingTime(track, TRACKED_END)) > timestampTolerance
      || durationSeconds <= 0 || endFrame <= startFrame) {
    throw Object.assign(new RangeError('清单位置裁片必须对应同一实测 +35→−25 mm 路段，并落在原始 WAV 内。'), { debug: {
      startSeconds, endSeconds, durationSeconds, preview, previewError, startFrame, endFrame,
      frameDuration: record.frames / SAMPLE_RATE, TRACKED_START, TRACKED_END,
    } });
  }
  return {
    recordId: record.id,
    sourceFormat: record.sourceFormat,
    sourcePath: record.path,
    startPosition: TRACKED_START,
    endPosition: TRACKED_END,
    startSeconds,
    endSeconds,
    durationSeconds,
    sourceStartSample: startSeconds * SAMPLE_RATE,
    sourceEndSample: endSeconds * SAMPLE_RATE,
    startSample: startFrame,
    endSample: endFrame,
    frames: endFrame - startFrame,
    outputFrames: requiredFrames(record),
    sampleRate: SAMPLE_RATE,
    sourceFrames: record.frames,
    wavSha256: record.sha256,
    flacSha256: record.sourceSha256,
  };
}

function engineRenderGain() {
  return state.manifest.sharedGain;
}

function sameSourceCrop(left, right) {
  for (const key of ['sourceStartSample', 'sourceEndSample', 'sourceStartSeconds', 'sourceEndSeconds']) {
    if (!Number.isFinite(left[key]) || Math.abs(left[key] - right[key]) > 1 / SAMPLE_RATE) return false;
  }
  return true;
}

function outputHeadroom(result = state.current) {
  if (!result) return 1;
  const peak = Math.max(result.comparison.peaks.processed, result.comparison.peaks.measured);
  return peak > MAX_PCM16_SAMPLE ? MAX_PCM16_SAMPLE / peak : 1;
}

function buildLedger() {
  const target = element('record-table');
  target.replaceChildren();
  for (const record of state.manifest.records) {
    const row = document.createElement('tr');
    const crop = trackedBand(record);
    for (const value of [
      record.id,
      record.speed + ' mm/s · 重复 ' + (record.repeat + 1),
      crop.startSeconds.toFixed(6) + '–' + crop.endSeconds.toFixed(6) + ' 秒 · '
        + crop.durationSeconds.toFixed(6) + ' 秒 · 10→70 mm',
      SAMPLE_RATE.toLocaleString('zh-CN') + ' Hz · ' + crop.startSample.toLocaleString('zh-CN')
        + ' / ' + crop.frames.toLocaleString('zh-CN') + ' → ' + crop.outputFrames.toLocaleString('zh-CN'),
      record.sha256,
      record.sourceSha256,
    ]) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    target.append(row);
  }
  buildAttribution();
}

function sampleFingerprint(bytes) {
  if (!globalThis.crypto || !globalThis.crypto.subtle) throw new Error('浏览器未开放 Web Crypto；请通过 localhost 或可信 HTTPS 静态页面运行。');
  return globalThis.crypto.subtle.digest('SHA-256', bytes).then((digest) =>
    Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''));
}

async function loadVerifiedRecord(record) {
  if (state.loaded.has(record.id)) return state.loaded.get(record.id);
  const pending = (async () => {
    const url = new URL(record.path, import.meta.url);
    const audioRoot = new URL('./audio/', import.meta.url);
    const exactPath = new URL('./audio/' + record.id + '.wav', import.meta.url);
    if (url.origin !== new URL(import.meta.url).origin || url.pathname !== exactPath.pathname
        || !url.pathname.startsWith(audioRoot.pathname) || url.search || url.hash) throw new Error('录音请求只能指向清单列出的同源本地 WAV。');
    const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' });
    if (!response.ok) throw new Error('录音 ' + record.id + ' 载入失败（HTTP ' + response.status + '）。');
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength < 44 || bytes.byteLength > 16 * 1024 * 1024) throw new Error('录音 ' + record.id + ' 的 WAV 超出 16 MiB 本地限制。');
    if (await sampleFingerprint(bytes) !== record.sha256) throw new Error('录音 ' + record.id + ' 的 WAV SHA-256 与原始清单不符。');
    const decoded = parsePcmWav(bytes);
    if (decoded.sampleRate !== SAMPLE_RATE || decoded.samples.length !== record.frames) throw new Error('录音 ' + record.id + ' 的 PCM16 帧数或 44,100 Hz 采样率不符。');
    return { sampleRate: decoded.sampleRate, samples: decoded.samples, positionMap: record.positionMap };
  })();
  state.loaded.set(record.id, pending);
  try {
    return await pending;
  } catch (error) {
    if (state.loaded.get(record.id) === pending) state.loaded.delete(record.id);
    throw error;
  }
}

function selectionKey(selection) {
  return [selection.materialId, selection.direction, selection.repeat].join('_');
}

function currentSelectionMatches(result = state.current) {
  return Boolean(result && result.selectionKey === selectionKey(state.selection)
    && JSON.stringify(result.score) === JSON.stringify(state.score));
}

function updateButtons() {
  const ready = !state.projectPending && currentSelectionMatches();
  element('play-slow').disabled = !ready || !Context;
  element('play-fast').disabled = !ready || !Context;
  element('export-wav').disabled = !ready;
  element('export-project').disabled = !ready;
  element('stop').disabled = !state.transport;
  element('master-gain').value = String(Math.round(state.masterGain * 100));
  element('master-gain-value').textContent = Math.round(state.masterGain * 100) + '%';
  element('audio-context').textContent = state.context
    ? '源 WAV ' + SAMPLE_RATE.toLocaleString('zh-CN') + ' Hz；AudioContext 输出 ' + state.context.sampleRate.toLocaleString('zh-CN') + ' Hz。'
      + '播放可重采样，显示的源帧计数始终是 44,100 Hz。'
    : '只在点击后试听；派生 WAV 源采样率 44,100 Hz，浏览器播放率将在首次主动试听后报告。';
}

function setSelectionButtons() {
  for (const button of document.querySelectorAll('[data-material]')) button.setAttribute('aria-pressed', String(Number(button.dataset.material) === state.selection.materialId));
  for (const button of document.querySelectorAll('[data-direction]')) button.setAttribute('aria-pressed', String(Number(button.dataset.direction) === state.selection.direction));
  for (const button of document.querySelectorAll('[data-repeat]')) button.setAttribute('aria-pressed', String(Number(button.dataset.repeat) === state.selection.repeat));
}

function drawScore() {
  const canvas = element('score-canvas');
  const rectangle = canvas.getBoundingClientRect();
  if (rectangle.width < 1) return;
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(rectangle.width * ratio));
  const height = Math.round(216 * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const knots = state.previewKnots || state.score.knots;
  const x = (time) => time / state.score.duration * rectangle.width;
  const y = (position) => (1 - position) * 216;
  context.clearRect(0, 0, rectangle.width, 216);
  context.strokeStyle = '#99908047';
  context.lineWidth = 1;
  context.setLineDash([2, 5]);
  for (let index = 1; index < 4; index += 1) {
    const horizontal = 216 * index / 4;
    const vertical = rectangle.width * index / 4;
    context.beginPath(); context.moveTo(0, horizontal); context.lineTo(rectangle.width, horizontal); context.stroke();
    context.beginPath(); context.moveTo(vertical, 0); context.lineTo(vertical, 216); context.stroke();
  }
  context.setLineDash([]);
  context.strokeStyle = state.previewKnots ? '#9b6f57' : '#a84935';
  context.lineWidth = 2.4;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  context.beginPath();
  knots.forEach((knot, index) => {
    if (index === 0) context.moveTo(x(knot.time), y(knot.position));
    else context.lineTo(x(knot.time), y(knot.position));
  });
  context.stroke();
  context.strokeStyle = '#a84935';
  context.lineWidth = 1.5;
  context.fillStyle = '#f8f5ec';
  for (const index of [0, knots.length - 1]) {
    context.beginPath();
    context.arc(x(knots[index].time), y(knots[index].position), 4, 0, Math.PI * 2);
    context.fill();
    context.stroke();
  }
}

function scorePosition(score, time) {
  const index = score.knots.findIndex((knot) => knot.time >= time);
  if (index <= 0) return score.knots[0].position;
  const before = score.knots[index - 1];
  const after = score.knots[index];
  const fraction = (time - before.time) / (after.time - before.time);
  return before.position + fraction * (after.position - before.position);
}

function preserveScore(input, message) {
  state.score = validateScore(input);
  state.previewKnots = null;
  const midpoint = scorePosition(state.score, state.score.duration / 2);
  element('midpoint').value = String(Math.round(midpoint * 100));
  element('midpoint-value').textContent = String(Math.round(midpoint * 100));
  element('duration').value = String(state.score.duration);
  element('duration-axis').textContent = '终点 · ' + state.score.duration + ' 秒';
  element('score-readout').textContent = state.score.knots.length === 2 && state.score.knots[0].position === 0 && state.score.knots[1].position === 1
    ? '直线 · 起点至终点' : state.score.knots.length + ' 节点 · 同谱';
  drawScore();
  element('score-status').textContent = message;
  void renderSelection();
}

function canvasPoint(event) {
  const rectangle = element('score-canvas').getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(rectangle.width, event.clientX - rectangle.left)),
    y: Math.max(0, Math.min(216, (event.clientY - rectangle.top) * 216 / rectangle.height)),
  };
}

function recordDrawPoint(point) {
  const width = element('score-canvas').getBoundingClientRect().width;
  const fraction = Math.max(0, Math.min(1, point.x / width));
  const slot = Math.max(1, Math.min(126, Math.round(fraction * 127)));
  state.drawPointer.bins.set(slot, {
    time: slot / 127 * state.drawPointer.duration,
    position: Math.max(0, Math.min(1, 1 - point.y / 216)),
  });
}

function finishDraw(event, accepted) {
  if (!state.drawPointer || event.pointerId !== state.drawPointer.id) return;
  const drawing = state.drawPointer;
  if (accepted) recordDrawPoint(canvasPoint(event));
  state.drawPointer = null;
  state.previewKnots = null;
  if (!accepted) {
    drawScore();
    element('score-status').textContent = '手势取消；上一次完整进度仍保留。';
    return;
  }
  const point = canvasPoint(event);
  const width = element('score-canvas').getBoundingClientRect().width;
  if (point.x < width * 0.92) {
    drawScore();
    element('score-status').textContent = '手势没有到达右边缘；完整旧线与波形仍保留。';
    return;
  }
  const knots = [{ time: 0, position: drawing.startPosition }];
  for (let slot = 1; slot <= 126; slot += 1) {
    const knot = drawing.bins.get(slot);
    if (knot && knot.time > knots[knots.length - 1].time) knots.push(knot);
  }
  knots.push({ time: drawing.duration, position: Math.max(0, Math.min(1, 1 - point.y / 216)) });
  try {
    const next = validateScore({ schemaVersion: 1, duration: drawing.duration, knots });
    preserveScore(next, '完整进度已接收：' + next.knots.length + ' 个节点，同一曲线用于两边。');
  } catch (error) {
    drawScore();
    element('score-status').textContent = '旧进度仍保留：' + error.message;
  }
}

function createTracePath(samples, sharedPeak) {
  const width = 712;
  const middle = 61;
  const height = 52;
  const points = Math.min(Math.floor(width / 2), Math.ceil(samples.length / 2));
  const commands = ['M4 61'];
  for (let point = 0; point < points; point += 1) {
    const first = Math.floor(point * samples.length / points);
    const last = Math.max(first + 1, Math.floor((point + 1) * samples.length / points));
    let low = 1;
    let high = -1;
    for (let index = first; index < Math.min(last, samples.length); index += 1) {
      const normalized = sharedPeak > 0 ? Math.max(-1, Math.min(1, samples[index] / sharedPeak)) : 0;
      low = Math.min(low, normalized);
      high = Math.max(high, normalized);
    }
    const position = 4 + point / points * width;
    commands.push('M' + position.toFixed(1) + ' ' + (middle - high * height).toFixed(1));
    commands.push('L' + position.toFixed(1) + ' ' + (middle - low * height).toFixed(1));
  }
  return commands.join(' ');
}

function drawWave(id, samples, sharedPeak, color, label) {
  const svg = element(id);
  svg.replaceChildren();
  svg.append(svgNode('path', { d: 'M4 61H716', stroke: '#d4ccbc', 'stroke-width': '0.7', fill: 'none' }));
  svg.append(svgNode('path', { d: 'M4 35H716 M4 87H716', stroke: '#d4ccbc', 'stroke-width': '0.45', 'stroke-dasharray': '2 5', fill: 'none' }));
  svg.append(svgNode('path', { d: createTracePath(samples, sharedPeak), fill: 'none', stroke: color, 'stroke-width': '1.25', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  svg.setAttribute('aria-label', label);
}

function drawComparison(comparison) {
  const left = comparison.processed;
  const right = comparison.measured;
  const sharedPeak = Math.max(comparison.peaks.processed, comparison.peaks.measured);
  const slowRecord = recordFor(20);
  const fastRecord = recordFor(60);
  drawWave('slow-wave', left, sharedPeak, '#a84935', '20 mm/s 慢速实录经同一条进度映射后的数字输出波形，纵轴与右侧共用。');
  drawWave('fast-wave', right, sharedPeak, '#476754', '60 mm/s 快速实录沿同一条进度映射后的数字输出波形，纵轴与左侧共用。');
  const slow = summarizeSignal(left);
  const fast = summarizeSignal(right);
  element('slow-summary').textContent = slowRecord.id + ' · 同一进度映射后的加速声 · ' + left.length.toLocaleString('zh-CN')
    + ' 输出帧 · RMS ' + slow.rms.toFixed(5) + ' · 峰值 ' + slow.peak.toFixed(5);
  element('fast-summary').textContent = fastRecord.id + ' · 同一进度映射下的实测对照 · ' + right.length.toLocaleString('zh-CN')
    + ' 输出帧 · RMS ' + fast.rms.toFixed(5) + ' · 峰值 ' + fast.peak.toFixed(5);
}

function renderRecordDetails() {
  const material = state.manifest.materials.find((item) => item.id === state.selection.materialId);
  const slow = recordFor(20);
  const fast = recordFor(60);
  const slowCrop = trackedBand(slow);
  const fastCrop = trackedBand(fast);
  element('material-note').textContent = displayMaterialLabel(material) + ' · 方向 ' + state.selection.direction + '° · 重复 '
    + (state.selection.repeat + 1) + ' · 共享物理路段 +35→−25 mm（位置 10→70 mm / 1⁄9→7⁄9）；20 mm/s '
    + '源裁片 ' + slowCrop.durationSeconds.toFixed(3) + ' 秒，60 mm/s '
    + fastCrop.durationSeconds.toFixed(3) + ' 秒；二者按同一条 ' + state.score.duration
    + ' 秒进度谱压入一秒输出。双段不是同一次实际动作。';
  element('slow-route').textContent = '20 mm/s · ' + slowCrop.durationSeconds.toFixed(3)
    + 's 实录 → 1s 输出';
  element('fast-route').textContent = '60 mm/s · ' + fastCrop.durationSeconds.toFixed(3)
    + 's 实录 → 1s 输出';
}

async function renderSelection() {
  if (!state.manifest) return;
  const ticket = ++state.renderTicket;
  stopAudio();
  const selection = { ...state.selection };
  const score = validateScore(state.score);
  const slow = recordFor(20, selection);
  const fast = recordFor(60, selection);
    element('material-note').textContent = '逐字节核验 ' + slow.id + ' 与 ' + fast.id
      + ' · 独立核验原始 FLAC 与派生 WAV 散列；位置追踪同路段 10–70 mm。';
  try {
    const samples = await Promise.all([loadVerifiedRecord(slow), loadVerifiedRecord(fast)]);
    if (ticket !== state.renderTicket) return;
    const comparison = renderComparison(samples[0], samples[1], score, {
      gain: engineRenderGain(),
      slowProgress: samples[0].positionMap,
      fastProgress: samples[1].positionMap,
    });
    if (!sameSourceCrop(comparison.crops.slow, trackedBand(slow))
        || !sameSourceCrop(comparison.crops.fast, trackedBand(fast))) {
      throw new Error('引擎裁片与位置追踪的实际源路段不符。');
    }
    if (ticket !== state.renderTicket) return;
    state.current = {
      comparison, selection: { ...selection }, selectionKey: selectionKey(selection), score,
      slowRecord: { ...slow }, fastRecord: { ...fast },
      crops: { slow: trackedBand(slow), fast: trackedBand(fast) },
    };
    renderRecordDetails();
    buildLedger();
    drawComparison(comparison);
    element('score-status').textContent = score.duration + ' 秒共同进度完成 · 两个同路物理裁片各输出 '
      + comparison.processed.length.toLocaleString('zh-CN') + ' 帧 · 未自动播放。';
  } catch (error) {
    if (ticket !== state.renderTicket) return;
    element('material-note').textContent = '这次录音未参与比较：' + error.message
      + ' 上次波形、完整进度与材料选择均保留。';
    element('score-status').textContent = '新录音没有通过核验；旧作品保持不变。';
  } finally {
    if (ticket === state.renderTicket) updateButtons();
  }
}

function stopAudio() {
  state.playbackTicket += 1;
  const playing = state.transport;
  state.transport = null;
  if (playing) {
    playing.source.onended = null;
    try { playing.source.stop(); } catch {}
    playing.source.disconnect();
    playing.gain.disconnect();
  }
  updateButtons();
}

async function playOutput(speed) {
  if (!currentSelectionMatches() || !Context) return;
  stopAudio();
  const ticket = state.playbackTicket;
  const result = state.current;
  const sourceSamples = speed === 20 ? result.comparison.processed : result.comparison.measured;
  try {
    state.context = state.context || new Context();
    const context = state.context;
    const resumed = context.state === 'suspended' ? context.resume() : Promise.resolve();
    const buffer = context.createBuffer(1, sourceSamples.length, SAMPLE_RATE);
    const safeMasterGain = state.masterGain * outputHeadroom(result);
    buffer.copyToChannel(Float32Array.from(sourceSamples, (sample) => sample * safeMasterGain), 0);
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = 1;
    gain.gain.value = 1;
    source.connect(gain);
    gain.connect(context.destination);
    state.transport = { source, gain };
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (state.transport && state.transport.source === source) {
        state.transport = null;
        updateButtons();
        element('audio-context').textContent = '试听完成 · 源 ' + buffer.sampleRate.toLocaleString('zh-CN')
          + ' Hz · 浏览器输出 ' + context.sampleRate.toLocaleString('zh-CN') + ' Hz。';
      }
    };
    updateButtons();
    await resumed;
    if (ticket !== state.playbackTicket || state.current !== result || !currentSelectionMatches(result)) {
      if (state.transport && state.transport.source === source) state.transport = null;
      source.disconnect();
      gain.disconnect();
      updateButtons();
      return;
    }
    source.start();
    source.stop(context.currentTime + buffer.length / buffer.sampleRate);
    element('audio-context').textContent = '试听 ' + speed + ' mm/s 侧 · 源 '
      + buffer.sampleRate.toLocaleString('zh-CN') + ' Hz · 播放设备 '
      + context.sampleRate.toLocaleString('zh-CN') + ' Hz · 同一主音量 '
      + Math.round(state.masterGain * 100) + '%。';
  } catch (error) {
    if (state.transport) {
      const failed = state.transport;
      state.transport = null;
      failed.source.onended = null;
      failed.source.disconnect();
      failed.gain.disconnect();
    }
    updateButtons();
    element('audio-context').textContent = '试听未开始：' + error.message + ' WAV 与作品状态仍可单独导出。';
  }
}

function projectStem(result) {
  return selectionKey(result.selection) + '_' + result.score.duration + 's_' + result.score.knots.length + 'knots';
}

function saveBlob(contents, filename, mime) {
  const url = URL.createObjectURL(new Blob([contents], { type: mime }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function createProject() {
  if (!currentSelectionMatches()) throw new Error('当前进度和录音还没有完成同源散列检验。');
  const result = state.current;
  const route = element('export-side').value;
  const record = route === 'slow' ? result.slowRecord : result.fastRecord;
  return {
    format: PROJECT_FORMAT,
    schemaVersion: 1,
    sourceRevision: state.manifest.revision,
    selection: { ...result.selection },
    sourceHashes: {
      slowWavSha256: result.slowRecord.sha256,
      fastWavSha256: result.fastRecord.sha256,
      slowSourceSha256: result.slowRecord.sourceSha256,
      fastSourceSha256: result.fastRecord.sourceSha256,
    },
    score: validateScore(result.score),
    gain: {
      sharedRenderGain: state.manifest.sharedGain,
      engineRenderGain: engineRenderGain(),
      masterGain: state.masterGain,
      outputHeadroom: outputHeadroom(result),
      combinedGain: state.manifest.sharedGain * state.masterGain * outputHeadroom(result),
    },
    output: {
      route,
      signal: route === 'slow' ? 'processed' : 'measured',
      recordId: record.id,
      sampleRate: SAMPLE_RATE,
      frames: SAMPLE_RATE,
    },
    crops: {
      positionStart: TRACKED_START,
      positionEnd: TRACKED_END,
      slow: { ...result.crops.slow },
      fast: { ...result.crops.fast },
    },
    renderInputCrops: {
      slow: trackedBand(result.slowRecord),
      fast: trackedBand(result.fastRecord),
    },
    attribution: { text: state.manifest.attribution, source: { ...state.manifest.source } },
  };
}

function exportWav() {
  try {
    const project = createProject();
    const samples = project.output.signal === 'processed' ? state.current.comparison.processed : state.current.comparison.measured;
    const appliedMasterGain = project.gain.masterGain * project.gain.outputHeadroom;
    const bytes = encodePcm16Wav(Float64Array.from(samples, (sample) => sample * appliedMasterGain), SAMPLE_RATE);
    saveBlob(bytes, projectStem(state.current) + '_' + project.output.route + '_' + project.output.signal + '.wav', 'audio/wav');
    element('project-status').textContent = '已导出 ' + project.output.recordId + ' · ' + project.output.signal
      + ' · PCM16 ' + SAMPLE_RATE.toLocaleString('zh-CN') + ' Hz。作品 JSON 单独下载，记录精确裁切与主音量。';
  } catch (error) {
    element('project-status').textContent = 'WAV 未导出，现有进度保留：' + error.message;
  }
}

function exportProject() {
  try {
    const project = createProject();
    saveBlob(JSON.stringify(project, null, 2), projectStem(state.current) + '_作品.json', 'application/json');
    element('project-status').textContent = '作品 JSON 已下载 · 修订 ' + project.sourceRevision
      + ' · 录音 ' + project.output.recordId + ' · ' + project.output.signal + '；不写入浏览器储存。';
  } catch (error) {
    element('project-status').textContent = '作品未导出，当前进度保留：' + error.message;
  }
}

function checkProject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || input.format !== PROJECT_FORMAT || input.schemaVersion !== 1) throw new TypeError('请选择异手完整作品 JSON v1。');
  if (input.sourceRevision !== state.manifest.revision) throw new Error('录音版本不匹配：当前 ' + state.manifest.revision + '，文件 ' + String(input.sourceRevision) + '。');
  const selection = input.selection;
  if (!selection || ![0, 103].includes(selection.materialId) || ![0, 90].includes(selection.direction)
      || ![0, 1].includes(selection.repeat)) throw new TypeError('作品材料、方向或重复选择无效。');
  const score = validateScore(input.score);
  const gain = input.gain;
  if (!gain || gain.sharedRenderGain !== state.manifest.sharedGain || !Number.isFinite(gain.masterGain)
      || gain.engineRenderGain !== engineRenderGain()
      || gain.masterGain < 0 || gain.masterGain > 0.25
      || !Number.isFinite(gain.combinedGain)
      || !Number.isFinite(gain.outputHeadroom) || gain.outputHeadroom <= 0 || gain.outputHeadroom > 1
      || Math.abs(gain.combinedGain - gain.sharedRenderGain * gain.masterGain * gain.outputHeadroom) > 1e-12) {
    throw new Error('项目共同增益或输出主音量与实际录音参数不匹配。');
  }
  const output = input.output;
  if (!output || !['slow', 'fast'].includes(output.route)
      || output.signal !== (output.route === 'slow' ? 'processed' : 'measured')
      || output.sampleRate !== SAMPLE_RATE || output.frames !== SAMPLE_RATE) {
    throw new TypeError('项目的 WAV 路由、信号、帧数或源采样率无效。');
  }
  const slow = recordFor(20, selection);
  const fast = recordFor(60, selection);
  if (!input.sourceHashes || input.sourceHashes.slowWavSha256 !== slow.sha256
      || input.sourceHashes.fastWavSha256 !== fast.sha256
      || input.sourceHashes.slowSourceSha256 !== slow.sourceSha256
      || input.sourceHashes.fastSourceSha256 !== fast.sourceSha256
      || output.recordId !== (output.route === 'slow' ? slow.id : fast.id)) {
    throw new Error('项目两段原录音编号或文件散列对不上。');
  }
  const crops = { slow: trackedBand(slow), fast: trackedBand(fast) };
  if (!input.crops || input.crops.positionStart !== TRACKED_START || input.crops.positionEnd !== TRACKED_END) {
    throw new Error('作品没有绑定同一段实测 10–70 mm 路程。');
  }
  for (const side of ['slow', 'fast']) {
    const renderCrop = trackedBand(side === 'slow' ? slow : fast);
    if (!input.crops[side] || Object.keys(crops[side]).length !== Object.keys(input.crops[side]).length
        || Object.keys(crops[side]).some((key) => input.crops[side][key] !== crops[side][key])) {
      throw new Error('作品记录的 ' + side + ' 实录路段起帧、位置边界或源时长不符。');
    }
    if (!input.renderInputCrops || !input.renderInputCrops[side]
        || Object.keys(renderCrop).length !== Object.keys(input.renderInputCrops[side]).length
        || Object.keys(renderCrop).some((key) => input.renderInputCrops[side][key] !== renderCrop[key])) {
      throw new Error('作品导出时的 ' + side + ' 虚拟裁片边界与引擎契约不同。');
    }
  }
  const expectedSource = state.manifest.source;
  const actualAttribution = input.attribution;
  if (!actualAttribution || actualAttribution.text !== state.manifest.attribution || !actualAttribution.source
      || Object.keys(expectedSource).some((key) => actualAttribution.source[key] !== expectedSource[key])) {
    throw new Error('作品署名或 Apache-2.0 许可证与同版录音来源不符。');
  }
  return {
    selection: { ...selection }, score, masterGain: gain.masterGain,
    outputHeadroom: gain.outputHeadroom, slow, fast, crops,
  };
}

async function importProject(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (!state.manifest) {
    element('project-status').textContent = '完整原录音清单尚未核验，作品不变。';
    return;
  }
  state.projectPending = true;
  const ticket = ++state.renderTicket;
  stopAudio();
  updateButtons();
  try {
    if (file.size > 128 * 1024) throw new RangeError('作品 JSON 超过 128 KiB。');
    const candidate = JSON.parse(await file.text());
    const prepared = checkProject(candidate);
    const samples = await Promise.all([loadVerifiedRecord(prepared.slow), loadVerifiedRecord(prepared.fast)]);
    const comparison = renderComparison(samples[0], samples[1], prepared.score, {
      gain: engineRenderGain(), slowProgress: samples[0].positionMap, fastProgress: samples[1].positionMap,
    });
    if (!sameSourceCrop(comparison.crops.slow, trackedBand(prepared.slow))
        || !sameSourceCrop(comparison.crops.fast, trackedBand(prepared.fast))
        || Math.abs(outputHeadroom({ comparison }) - prepared.outputHeadroom) > 1e-12) {
      throw new Error('重建后的位置映射裁片、源帧边界或两路共同峰值余量与作品记录不一致。');
    }
    if (ticket !== state.renderTicket) throw new Error('导入期间出现更新的选择；过期的异步文件已丢弃。');
    state.selection = prepared.selection;
    state.score = prepared.score;
    state.masterGain = prepared.masterGain;
    state.current = {
      comparison,
      selection: { ...prepared.selection },
      selectionKey: selectionKey(prepared.selection),
      score: prepared.score,
      slowRecord: { ...prepared.slow },
      fastRecord: { ...prepared.fast },
      crops: { slow: { ...prepared.crops.slow }, fast: { ...prepared.crops.fast } },
    };
    element('duration').value = String(prepared.score.duration);
    const midpoint = Math.round(scorePosition(prepared.score, prepared.score.duration / 2) * 100);
    element('midpoint').value = String(midpoint);
    element('midpoint-value').textContent = String(midpoint);
    element('duration-axis').textContent = '终点 · ' + prepared.score.duration + ' 秒';
    element('score-readout').textContent = prepared.score.knots.length + ' 节点 · 已核对来源';
    setSelectionButtons();
    drawScore();
    drawComparison(comparison);
    renderRecordDetails();
    buildLedger();
    element('score-status').textContent = '已恢复完整作品 · ' + prepared.score.duration + ' 秒 · '
      + prepared.score.knots.length + ' 个节点 · 裁切与共同增益逐项相符。';
    element('project-status').textContent = '整份工程已验证并恢复：清单版本、两条 WAV 散列、所选配对、进度、增益与重算裁切全部相符。';
  } catch (error) {
    element('project-status').textContent = '项目没有替换当前工作：' + error.message
      + ' 原选材、进度、增益、波形和成果保持不变。';
  } finally {
    state.projectPending = false;
    updateButtons();
  }
}

function installMaterialButtons() {
  for (const material of state.manifest.materials) {
    const button = document.createElement('button');
    button.className = 'choice';
    button.type = 'button';
    button.textContent = displayMaterialLabel(material);
    button.dataset.material = String(material.id);
    button.setAttribute('aria-pressed', String(material.id === state.selection.materialId));
    button.addEventListener('click', () => {
      state.selection.materialId = material.id;
      setSelectionButtons();
      void renderSelection();
    });
    element('materials').append(button);
  }
}

function bindControls() {
  const canvas = element('score-canvas');
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !state.manifest) return;
    const point = canvasPoint(event);
    const width = canvas.getBoundingClientRect().width;
    if (point.x > width * 0.12) {
      element('score-status').textContent = '请从最左边的起点按住，再拖到右边终点。';
      return;
    }
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    stopAudio();
    const startPosition = Math.max(0, Math.min(1, 1 - point.y / 216));
    state.drawPointer = { id: event.pointerId, duration: state.score.duration, startPosition, bins: new Map() };
    state.previewKnots = [{ time: 0, position: startPosition }];
    element('score-status').textContent = '正在记录完整手势；请到达右边缘再释放。';
    drawScore();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!state.drawPointer || event.pointerId !== state.drawPointer.id) return;
    recordDrawPoint(canvasPoint(event));
    state.previewKnots = [{ time: 0, position: state.drawPointer.startPosition }, ...Array.from(state.drawPointer.bins.values()).sort((a, b) => a.time - b.time)];
    drawScore();
  });
  canvas.addEventListener('pointerup', (event) => finishDraw(event, true));
  canvas.addEventListener('pointercancel', (event) => finishDraw(event, false));
  canvas.addEventListener('lostpointercapture', (event) => {
    if (state.drawPointer && state.drawPointer.id === event.pointerId) finishDraw(event, false);
  });
  for (const button of document.querySelectorAll('[data-direction]')) button.addEventListener('click', () => {
    state.selection.direction = Number(button.dataset.direction);
    setSelectionButtons();
    void renderSelection();
  });
  for (const button of document.querySelectorAll('[data-repeat]')) button.addEventListener('click', () => {
    state.selection.repeat = Number(button.dataset.repeat);
    setSelectionButtons();
    void renderSelection();
  });
  element('duration').addEventListener('change', (event) => {
    const duration = Number(event.target.value);
    const before = state.score.duration;
    const knots = state.score.knots.map((knot, index) => ({
      time: index === 0 ? 0 : index === state.score.knots.length - 1 ? duration : knot.time / before * duration,
      position: knot.position,
    }));
    preserveScore({ schemaVersion: 1, duration, knots }, '完整进度现为 ' + duration + ' 秒，路线位置保持。');
  });
  element('straight').addEventListener('click', () => preserveScore(straightScore(state.score.duration),
    '已设完整直线进度；默认一秒对应三秒与一秒两路。'));
  element('roundtrip').addEventListener('click', () => {
    const duration = state.score.duration;
    preserveScore(validateScore({
      schemaVersion: 1, duration,
      knots: [
        { time: 0, position: 0 }, { time: duration / 4, position: 1 },
        { time: duration / 2, position: 0 }, { time: duration * 3 / 4, position: 1 },
        { time: duration, position: 0 },
      ],
    }), '已设往复曲线；这是有意的创作时间映射。');
  });
  element('midpoint').addEventListener('input', (event) => {
    const duration = state.score.duration;
    const midpoint = duration / 2;
    const knots = state.score.knots.filter((knot) => knot.time !== midpoint);
    knots.push({ time: midpoint, position: Number(event.target.value) / 100 });
    knots.sort((left, right) => left.time - right.time);
    state.score = validateScore({ schemaVersion: 1, duration, knots });
    element('midpoint-value').textContent = event.target.value;
    element('score-readout').textContent = state.score.knots.length + ' 节点 · 同谱';
    drawScore();
    element('score-status').textContent = '完整数值进度已更新至 ' + event.target.value + '%；两边共用这条曲线。';
    void renderSelection();
  });
  element('master-gain').addEventListener('input', (event) => {
    state.masterGain = Number(event.target.value) / 100;
    stopAudio();
    updateButtons();
  });
  element('export-side').addEventListener('change', updateButtons);
  element('export-wav').addEventListener('click', exportWav);
  element('export-project').addEventListener('click', exportProject);
  element('play-slow').addEventListener('click', () => void playOutput(20));
  element('play-fast').addEventListener('click', () => void playOutput(60));
  element('stop').addEventListener('click', stopAudio);
  element('project-file').addEventListener('change', (event) => void importProject(event));
  window.addEventListener('resize', drawScore);
  window.addEventListener('pagehide', stopAudio);
  updateButtons();
  drawScore();
}

bindControls();

try {
  const response = await fetch(new URL('./data.json', import.meta.url), { cache: 'no-store', credentials: 'same-origin', redirect: 'error' });
  if (!response.ok) throw new Error('本地录音清单载入失败（HTTP ' + response.status + '）。');
  state.manifest = validateManifest(await response.json());
  installMaterialButtons();
  setSelectionButtons();
  buildLedger();
  await renderSelection();
} catch (error) {
  state.renderTicket += 1;
  window.__otherhandLoadError = { message: error.message, stack: error.stack, debug: error.debug };
  element('material-note').textContent = '本地原录音与 WAV 清单尚不可用：' + error.message
    + ' 页面不会从外网替代数据，当前作品工作区继续保留。';
  element('project-status').textContent = '只有收到完整同源 16 条 WAV 与合法清单，才可加载数据、试听、导出或导入工程。';
  updateButtons();
}
