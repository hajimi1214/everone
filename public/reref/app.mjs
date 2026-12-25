import { compareReference, referenceSelections } from './analysis.mjs';

const element = id => document.getElementById(id);
const svgNamespace = 'http://www.w3.org/2000/svg';
let recording = null;
let sourceCheck = null;
let comparison = null;

function svgElement(name, attributes, text = '') {
  const node = document.createElementNS(svgNamespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  node.textContent = text;
  return node;
}

function drawWaveform(svg, traces, amplitude, startSeconds, endSeconds) {
  svg.replaceChildren();
  const rate = recording.sampling.rateHz;
  const horizontal = sample => 55 + (sample / rate - startSeconds) / (endSeconds - startSeconds) * 885;
  const vertical = value => 78 - value / amplitude * 58;
  for (const level of [-amplitude, 0, amplitude]) {
    const height = vertical(level);
    svg.append(svgElement('line', { x1: 55, x2: 940, y1: height, y2: height, stroke: '#c7d0c4', 'stroke-width': 0.7 }));
    svg.append(svgElement('text', { x: 47, y: height + 3, 'text-anchor': 'end', 'font-size': 10, fill: '#58685e' }, level.toFixed(0)));
  }
  for (let tick = 0; tick <= 4; tick += 1) {
    const time = startSeconds + (endSeconds - startSeconds) * tick / 4;
    svg.append(svgElement('text', { x: 55 + 885 * tick / 4, y: 157, 'text-anchor': 'middle', 'font-size': 10, fill: '#58685e' }, time.toFixed(1) + ' s'));
  }
  for (const trace of traces) {
    let path = '';
    for (const window of comparison.windows) {
      for (let index = window.startSample; index < window.endSample; index += 1) {
        path += (index === window.startSample ? 'M' : 'L') + horizontal(index).toFixed(2) + ' ' + vertical(trace.samples[index]).toFixed(2);
      }
    }
    const attributes = { d: path, fill: 'none', stroke: trace.color, 'stroke-width': trace.dashed ? 1.6 : 1, 'stroke-linejoin': 'round' };
    if (trace.dashed) attributes['stroke-dasharray'] = '5 3';
    svg.append(svgElement('path', attributes));
  }
}

function render() {
  comparison = compareReference(recording, element('event-list').value);
  const { statistics, invariant, series, windows } = comparison;
  element('channel-original').textContent = statistics.C3.sd.toFixed(3);
  element('channel-reref').textContent = statistics.rerefC3.sd.toFixed(3);
  element('bipolar-original').textContent = statistics.bipolarOriginal.sd.toFixed(3);
  element('bipolar-reref').textContent = statistics.bipolarReref.sd.toFixed(3);
  element('invariant').textContent = invariant.maximumAbsoluteDifference.toExponential(2) + ' µV · ' + comparison.sampleCount.toLocaleString() + ' 点逐个核对';
  const body = element('stats-body');
  body.replaceChildren();
  const pairs = [['C3', 'C3', 'rerefC3'], ['C4', 'C4', 'rerefC4'], ['C3 − C4', 'bipolarOriginal', 'bipolarReref']];
  for (const [label, beforeName, afterName] of pairs) {
    const row = document.createElement('tr');
    const before = statistics[beforeName].sd;
    const after = statistics[afterName].sd;
    const change = before > 0 ? ((after / before - 1) * 100).toFixed(2) + '%' : '原 SD 为零';
    for (const text of [label, before.toFixed(3), after.toFixed(3), change]) {
      const cell = document.createElement('td');
      cell.textContent = text;
      row.append(cell);
    }
    body.append(row);
  }
  const names = ['C3', 'C4', 'rerefC3', 'rerefC4', 'mean64', 'bipolarOriginal', 'bipolarReref'];
  const peak = Math.max(...names.map(name => Math.max(Math.abs(statistics[name].min), Math.abs(statistics[name].max))));
  const amplitude = Math.max(20, Math.ceil(peak / 20) * 20);
  const startSeconds = windows[0].startSample / recording.sampling.rateHz;
  const endSeconds = windows.at(-1).endSample / recording.sampling.rateHz;
  drawWaveform(element('waveform-original'), [
    { samples: series.mean64, color: '#8b958b', dashed: true },
    { samples: series.C3, color: '#286d6a' }, { samples: series.C4, color: '#b36243' }
  ], amplitude, startSeconds, endSeconds);
  drawWaveform(element('waveform-reref'), [
    { samples: series.rerefC3, color: '#286d6a' }, { samples: series.rerefC4, color: '#b36243' }
  ], amplitude, startSeconds, endSeconds);
  drawWaveform(element('waveform-bipolar'), [
    { samples: series.bipolarOriginal, color: '#286d6a' }, { samples: series.bipolarReref, color: '#b36243', dashed: true }
  ], amplitude, startSeconds, endSeconds);
  element('waveform-note').textContent = comparison.label + '；' + windows.length + ' 个中央窗口，共 ' + comparison.durationSeconds.toFixed(2) + ' s / ' + comparison.sampleCount.toLocaleString() + ' 点。每段两端各去 0.5 s。三图共用 ±' + amplitude + ' µV 纵轴；空隙是未纳入的时间，不连接、不当零值。SD 使用 N 分母。';
  element('export-json').disabled = false;
}

function exportComparison() {
  if (!comparison || !sourceCheck?.verified) return;
  const { series, ...summary } = comparison;
  const payload = {
    schemaVersion: 1,
    kind: 'everone-rereference-witness',
    sourceCheck,
    sampling: recording.sampling,
    formula: '(C3 - mean64) - (C4 - mean64) = C3 - C4',
    summary,
    samples: comparison.windows.map(window => ({
      ...window,
      C3: Array.from(series.C3.subarray(window.startSample, window.endSample)),
      C4: Array.from(series.C4.subarray(window.startSample, window.endSample)),
      mean64: Array.from(series.mean64.subarray(window.startSample, window.endSample))
    }))
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'rereference-' + comparison.key + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fail(message) {
  recording = null;
  comparison = null;
  element('source-state').textContent = '未显示分析结果。';
  element('source-state').dataset.state = 'error';
  element('error-message').textContent = message;
  element('event-list').disabled = true;
  element('export-json').disabled = true;
}

element('event-list').disabled = true;
element('event-list').addEventListener('change', () => { try { render(); } catch (error) { fail(error.message); } });
element('export-json').addEventListener('click', exportComparison);
try {
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  worker.addEventListener('error', event => { fail(event.message || '无法启动本地 EDF 解析器。'); worker.terminate(); });
  worker.addEventListener('message', ({ data }) => {
    if (data.stage) element('source-state').textContent = data.stage;
    if (data.error) { fail(data.error); worker.terminate(); }
    if (data.result) {
      try {
        if (!data.sourceCheck?.verified) throw new Error('来源校验尚未通过。');
        recording = data.result;
        sourceCheck = data.sourceCheck;
        const select = element('event-list');
        select.replaceChildren();
        for (const selection of referenceSelections(recording)) {
          const option = document.createElement('option');
          option.value = selection.key;
          option.textContent = selection.label;
          select.append(option);
        }
        select.value = 'rest';
        render();
        select.disabled = false;
        element('source-state').dataset.state = 'ok';
        element('source-state').textContent = 'EDF 原始字节 SHA-256 已核验 · ' + recording.sampling.durationSeconds + ' s · ' + recording.sampling.rateHz + ' Hz · ' + recording.annotations.length + ' 个事件';
      } catch (error) { fail(error.message); }
      worker.terminate();
    }
  });
  element('source-state').textContent = '正在读取固定 EDF 档案并核验原始字节…';
  worker.postMessage({ type: 'LOAD_EEG' });
} catch (error) { fail(error.message); }
