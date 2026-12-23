import { experimentTypes } from './engine.mjs';
import { defaultInstruments, designExperiments } from './design.mjs';

const metadata = new Map(experimentTypes.map((experiment) => [experiment.id, experiment]));

export function createExperimentDesigner({ document, getObservations, onChoose }) {
  const element = (id) => document.getElementById(id);
  const root = element('experiment-designer');
  const instruments = defaultInstruments.map((instrument) => ({ ...instrument, enabled: true }));
  let selectedId = 'meter';
  let selectedMinute = 10;
  let current = null;
  let lastSignature = '';

  function node(name, text, className) {
    const result = document.createElement(name);
    if (text !== undefined) result.textContent = text;
    if (className) result.className = className;
    return result;
  }

  function svgNode(name, attributes, text) {
    const result = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) result.setAttribute(key, String(value));
    if (text !== undefined) result.textContent = text;
    return result;
  }

  function width(value) { return value > 0 && value < 0.00001 ? value.toExponential(2) : value.toFixed(5); }

  function settings() {
    return {
      targetWidth: Number(element('design-target').value),
      maxMinutes: Number(element('design-budget').value),
      instruments: instruments.filter((instrument) => instrument.enabled)
        .map(({ experimentId, precision }) => ({ experimentId, precision }))
    };
  }

  function prepare(series, sample) {
    onChoose({ experimentId: series.experimentId, precision: series.precision, minutes: sample.minutes });
  }

  function drawSelected() {
    const series = current?.series.find((entry) => entry.experimentId === selectedId);
    const chart = element('design-chart');
    if (!series) {
      chart.replaceChildren();
      element('design-inspection').textContent = '';
      element('design-prepare').disabled = true;
      return;
    }
    const slider = element('design-minute');
    slider.max = String(current.maxMinutes);
    selectedMinute = Math.min(current.maxMinutes, Math.max(1, selectedMinute));
    slider.value = String(selectedMinute);
    const sample = series.samples[selectedMinute - 1];
    const label = metadata.get(series.experimentId).label;
    element('design-minute-output').textContent = selectedMinute + ' 分钟';
    element('design-inspection').textContent = label + ' · 步长 ' + series.precision + ' ' + series.unit
      + ' · 等待 ' + selectedMinute + ' 分钟：有 ' + sample.outcomeCount + ' 种可能读数，最坏剩余宽度 '
      + width(sample.worstCaseWidth) + ' L/min，最好 ' + width(sample.bestCaseWidth) + ' L/min。';
    const reversal = series.samples.find((entry, index) => index > 0
      && entry.worstCaseWidth > series.samples[index - 1].worstCaseWidth + 1e-12);
    element('design-timing-insight').textContent = reversal
      ? '这条曲线并不单调：' + (reversal.minutes - 1) + ' 分钟时最坏宽度为 '
        + width(series.samples[reversal.minutes - 2].worstCaseWidth) + '，等到 ' + reversal.minutes
        + ' 分钟反而变为 ' + width(reversal.worstCaseWidth) + ' L/min。取整门槛怎样切分当前相容集，也会影响区分能力。'
      : '本组整数分钟候选没有出现“多等一分钟反而变宽”；这不是对其他证据、步长或连续时刻的保证。';
    element('design-prepare').disabled = false;
    element('design-prepare').textContent = '把这项 ' + selectedMinute + ' 分钟实验送入上方实验台（不读取）';
    const maximum = Math.max(current.targetWidth, ...series.samples.map((entry) => entry.worstCaseWidth));
    const horizontal = (minutes) => 65 + (minutes - 1) / Math.max(1, current.maxMinutes - 1) * 655;
    const vertical = (value) => 205 - value / maximum * 170;
    const graphic = svgNode('svg', { viewBox: '0 0 760 260', role: 'img', 'aria-label': label + '：各整数分钟实验的最坏剩余流量宽度；详细数值可用下方滑块读取。' });
    graphic.append(svgNode('text', { x: 65, y: 17, class: 'design-axis-label' }, '剩余宽度 L/min · 越低越窄'),
      svgNode('path', { d: 'M65 30V205H730', class: 'design-axis' }),
      svgNode('text', { x: 57, y: 40, 'text-anchor': 'end', class: 'design-axis-label' }, width(maximum)),
      svgNode('text', { x: 57, y: 209, 'text-anchor': 'end', class: 'design-axis-label' }, '0'),
      svgNode('text', { x: 65, y: 235, class: 'design-axis-label' }, '1 分钟'),
      svgNode('text', { x: 720, y: 235, 'text-anchor': 'end', class: 'design-axis-label' }, current.maxMinutes + ' 分钟'),
      svgNode('path', { d: 'M65 ' + vertical(current.targetWidth) + 'H730', class: 'design-target-line' }),
      svgNode('polyline', { points: series.samples.map((entry) => horizontal(entry.minutes) + ',' + vertical(entry.worstCaseWidth)).join(' '), class: 'design-width-line' }));
    for (const entry of series.samples) {
      const point = svgNode('circle', { cx: horizontal(entry.minutes), cy: vertical(entry.worstCaseWidth), r: entry.minutes === selectedMinute ? 5 : 2.5, class: entry.minutes === selectedMinute ? 'design-point selected' : 'design-point' });
      point.append(svgNode('title', {}, entry.minutes + ' 分钟：最坏剩余 ' + width(entry.worstCaseWidth) + ' L/min'));
      graphic.append(point);
    }
    chart.replaceChildren(graphic);
    for (const button of element('design-series').querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.experiment === selectedId));
    }
  }

  function showResult() {
    const cards = element('design-results');
    const tabs = element('design-series');
    cards.replaceChildren(); tabs.replaceChildren();
    element('design-detail').hidden = !current || current.status !== 'ready' || !current.series.length;
    if (!current || current.status !== 'ready') {
      element('design-status').textContent = '这些记录在理想模型下没有共同流量；无法继续设计。';
      return;
    }
    const range = current.range;
    element('design-status').textContent = current.alreadySatisfied
      ? '当前相容区间宽 ' + width(range.max - range.min) + ' L/min，已满足目标；不必再取得一条读数才算达标。以下仍可检查各实验预测。'
      : !current.series.length ? '没有允许使用的仪器。这里不假定你可以关补水、加示踪剂或安装水表。'
        : '只在 1–' + current.maxMinutes + ' 整数分钟、下列允许仪器与当前证据上搜索。目标：任何可能读数后，区间宽度都不超过 ' + width(current.targetWidth) + ' L/min。';
    for (const series of current.series) {
      const experiment = metadata.get(series.experimentId);
      const card = node('article', undefined, 'design-result');
      card.append(node('h3', experiment.label), node('small', '步长 ' + series.precision + ' ' + series.unit),
        node('strong', current.alreadySatisfied ? '现有证据已达标' : series.earliest ? '最早 ' + series.earliest.minutes + ' 分钟达标' : '本次候选内未找到达标时长'),
        node('p', '预算内最窄的最坏宽度：' + width(series.best.worstCaseWidth) + ' L/min（' + series.best.minutes + ' 分钟）。'));
      const candidate = series.earliest || series.best;
      const action = node('button', '检查 ' + candidate.minutes + ' 分钟条件');
      action.type = 'button';
      action.addEventListener('click', () => { selectedId = series.experimentId; selectedMinute = candidate.minutes; drawSelected(); });
      card.append(action); cards.append(card);
      const tab = node('button', experiment.label);
      tab.type = 'button'; tab.dataset.experiment = series.experimentId;
      tab.addEventListener('click', () => { selectedId = series.experimentId; drawSelected(); });
      tabs.append(tab);
    }
    if (!current.series.some((series) => series.experimentId === selectedId)) selectedId = current.series[0]?.experimentId;
    drawSelected();
  }

  function render() {
    if (!root.open) return;
    if (!element('design-form').checkValidity()) {
      current = null; lastSignature = '';
      element('design-status').textContent = '请填写 0–0.16 之间的正目标宽度，以及 1–30 的整数分钟预算。';
      element('design-results').replaceChildren();
      element('design-detail').hidden = true;
      return;
    }
    const observations = getObservations();
    const options = settings();
    const signature = JSON.stringify({ observations, options });
    if (signature === lastSignature) return;
    try {
      current = designExperiments(observations, options);
      lastSignature = signature;
      showResult();
    } catch (error) {
      current = null; lastSignature = '';
      element('design-status').textContent = '未能完成实验设计：' + error.message;
      element('design-results').replaceChildren();
      element('design-detail').hidden = true;
    }
  }

  for (const instrument of instruments) {
    const experiment = metadata.get(instrument.experimentId);
    const row = node('div', undefined, 'design-instrument');
    const label = node('label');
    const checkbox = node('input'); checkbox.type = 'checkbox'; checkbox.checked = true;
    label.append(checkbox, node('span', experiment.label));
    const select = node('select'); select.setAttribute('aria-label', experiment.label + '的读数步长');
    for (const value of experiment.unit === '%' ? [5, 1, 0.1] : [0.5, 0.1, 0.01]) {
      const option = node('option', value + ' ' + experiment.unit); option.value = String(value); select.append(option);
    }
    select.value = String(instrument.precision);
    checkbox.addEventListener('change', () => { instrument.enabled = checkbox.checked; select.disabled = !checkbox.checked; render(); });
    select.addEventListener('change', () => { instrument.precision = Number(select.value); render(); });
    row.append(label, select); element('design-instruments').append(row);
  }
  root.addEventListener('toggle', render);
  element('design-form').addEventListener('submit', (event) => { event.preventDefault(); render(); });
  element('design-target').addEventListener('change', render);
  element('design-budget').addEventListener('change', render);
  element('design-minute').addEventListener('input', (event) => { selectedMinute = Number(event.target.value); drawSelected(); });
  element('design-prepare').addEventListener('click', () => {
    const series = current?.series.find((entry) => entry.experimentId === selectedId);
    if (series) prepare(series, series.samples[selectedMinute - 1]);
  });
  return {
    render,
    snapshot() {
      if (!element('design-form').checkValidity()) return null;
      return {
        ...settings(),
        interpretation: '单次下一实验；独立初态副本；整数分钟候选；最坏取整相容集宽度，不是概率或置信度。'
      };
    }
  };
}
