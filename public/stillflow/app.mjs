import { hypotheses, experimentTypes, simulateObservation, predictExperiment, compatibleHypotheses } from './engine.mjs';
import { inferFlowRange, predictFlowExperiment } from './inference.mjs';
import { createExperimentDesigner } from './design-view.mjs';

const element = (id) => document.getElementById(id);
const allIds = hypotheses.map((hypothesis) => hypothesis.id);
const labels = new Map(hypotheses.map((hypothesis, index) => [hypothesis.id, String.fromCharCode(65 + index)]));
const descriptions = {
  watch: '保持自动补水，只在实验结束时再量一次水位。四种模型都精确满足流入量等于流出量。',
  'fine-watch': '用更细的步长量同一个水位。测得更细，不一定能识别此前不可识别的内部过程。',
  isolate: '在相同初态的副本上关闭补水，流出仍按候选模型的恒定速率继续。只测结束水位。',
  tracer: '在初始 6 L 水中加入理想示踪剂，始终均匀混合，补入清水。结束时读出初始染料累计流出的百分比。',
  meter: '保持自动补水，只读取水箱补水支路的累计进水量；不是整户水表，也没有其他用水。'
};
const sublabels = {
  watch: '保持原条件 / 水位', 'fine-watch': '改变读数步长 / 水位', isolate: '改变系统 / 水位',
  tracer: '改变示踪状态 / 染料流出比例', meter: '改变观察量 / 累计补水'
};
let hiddenId = 'balanced';
let caseNumber = 1;
let revealed = false;
let experimentId = 'watch';
let minutes = 10;
let precision = 0.1;
let observations = [simulateObservation(hiddenId, 'watch', { minutes: 10 })];
const experimentDesigner = createExperimentDesigner({
  document,
  getObservations: () => observations.map(measuredOnly),
  onChoose: (design) => {
    experimentId = design.experimentId;
    minutes = design.minutes;
    setPrecisionChoices();
    precision = design.precision;
    element('minutes').value = String(minutes);
    element('precision').value = String(precision);
    renderPrediction();
    announce('已准备 ' + minutes + ' 分钟、步长 ' + precision + ' ' + experiment().unit + ' 的实验；尚未取得读数，证据链不变。');
    element('minutes').scrollIntoView({ block: 'center' });
    element('minutes').focus({ preventScroll: true });
  }
});

function node(name, text, className) {
  const result = document.createElement(name);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}

function format(value, step = 0.1) {
  const digits = Math.max(0, Math.min(6, Math.ceil(-Math.log10(step))));
  return value.toFixed(digits);
}

function experiment() { return experimentTypes.find((candidate) => candidate.id === experimentId); }
function currentCandidates() { return compatibleHypotheses(observations); }
function groupNames(ids) { return ids.map((id) => labels.get(id)).join('、'); }
function announce(text) { element('announcement').textContent = text; }
function formatFlow(value) { return value.toFixed(4); }
function formatFlowRange(range) {
  if (!range) return '没有相容的连续流量';
  return (range.minInclusive ? '[' : '(') + formatFlow(range.min) + ', ' + formatFlow(range.max)
    + (range.maxInclusive ? ']' : ')') + ' L/min';
}
function formatOutcomeRange(range) {
  return (range.minInclusive ? '[' : '(') + formatFlow(range.min) + ', ' + formatFlow(range.max)
    + (range.maxInclusive ? ']' : ')');
}

function setPrecisionChoices() {
  const selected = experiment();
  const values = selected.unit === '%' ? [5, 1, 0.1] : selected.unit === 'L' ? [0.5, 0.1, 0.01] : [0.5, 0.1, 0.01];
  precision = selected.precision;
  element('precision').replaceChildren(...values.map((value) => new Option(String(value) + ' ' + selected.unit, String(value))));
  element('precision').value = String(precision);
}

function renderPrediction() {
  element('minutes-output').textContent = minutes + ' 分钟';
  element('experiment-description').textContent = descriptions[experimentId];
  for (const button of element('experiments').querySelectorAll('button')) {
    const active = button.dataset.experiment === experimentId;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  const candidates = currentCandidates();
  const groups = predictExperiment(candidates, experimentId, { minutes, precision });
  const rows = groups.map((group) => {
    const row = node('div', undefined, 'prediction-row');
    row.append(node('strong', format(group.value, precision) + ' ' + group.unit, 'prediction-value'),
      node('span', '解释 ' + groupNames(group.hypothesisIds) + ' 给出相同预测', 'prediction-names'));
    return row;
  });
  const hint = groups.length === 1
    ? candidates.length > 1 ? '所有仍相容解释的预测相同：这次读数无法将它们区分。' : '当前只剩一个列表内模型；额外观测仍可检查它的预测。'
    : '这次实验可能给出 ' + groups.length + ' 组不同读数；实际读数会决定哪些解释仍相容。';
  element('prediction').replaceChildren(...rows, node('p', hint, 'prediction-equal'));
  element('run').disabled = candidates.length === 0;
  renderFlowInference();
}

function renderFlowInference() {
  const result = inferFlowRange(observations);
  const rangeElement = element('flow-range');
  const widthElement = element('flow-range-width');
  const previewElement = element('flow-preview');
  if (result.status === 'incompatible') {
    rangeElement.textContent = '记录互相矛盾';
    widthElement.textContent = '无法计算连续相容区间。';
    previewElement.replaceChildren(node('p', '当前记录在这个理想模型下没有共同的流量解释。', 'prediction-equal'));
    return;
  }
  const range = result.range;
  const width = range.max - range.min;
  rangeElement.textContent = formatFlowRange(range);
  widthElement.textContent = '剩余宽度 ' + formatFlow(width) + ' L/min；这是取整相容集，不是置信区间。';
  const preview = predictFlowExperiment(range, experimentId, { minutes, precision });
  const rows = preview.outcomes.length <= 6
    ? preview.outcomes.map(() => node('div', undefined, 'flow-preview-row'))
    : [node('div', preview.outcomes.length + ' 种可能取整读数；这里显示最坏与最好剩余宽度。', 'flow-preview-note')];
  if (preview.outcomes.length <= 6) {
    for (const [index, row] of rows.entries()) {
      const outcome = preview.outcomes[index];
      row.append(node('strong', format(outcome.value, precision) + ' ' + outcome.unit),
        node('span', formatOutcomeRange(outcome.range) + ' · 宽 ' + formatFlow(outcome.range.max - outcome.range.min), 'flow-preview-range'));
    }
  }
  rows.push(node('p', '这项实验后，最宽可能还剩 ' + formatFlow(preview.worstCaseWidth)
    + ' L/min；最窄可能剩 ' + formatFlow(preview.bestCaseWidth) + ' L/min。先看预测，再决定是否取得读数。', 'flow-preview-note'));
  previewElement.replaceChildren(...rows);
}

function renderCandidates() {
  const ids = currentCandidates();
  element('remaining-count').textContent = ids.length + ' / ' + hypotheses.length;
  element('conclusion').textContent = ids.length === 1
    ? '目前只有解释 ' + groupNames(ids) + ' 与全部记录相容。这是四个预设模型之间的区分，不是对现实机制的证明。'
    : ids.length + ' 种候选机制仍与全部记录相容。相容不是被证明正确；“暂时没有区分”本身也是结论。';
  element('hypotheses').replaceChildren(...hypotheses.map((hypothesis) => {
    const active = ids.includes(hypothesis.id);
    const card = node('article', undefined, 'hypothesis' + (active ? '' : ' rejected'));
    card.append(node('span', 'MODEL ' + labels.get(hypothesis.id), 'hypothesis-index'),
      node('h3', hypothesis.label),
      node('p', '流入 ' + hypothesis.flow.toFixed(2) + ' L/min\n流出 ' + hypothesis.flow.toFixed(2) + ' L/min', 'flow-pair'),
      node('span', active ? '● 与记录相容' : '— 与至少一条记录不符', 'hypothesis-state'));
    return card;
  }));
  element('undo').disabled = observations.length <= 1;
}

function measuredOnly(observation) {
  const { experimentId: type, minutes: duration, unit, value, precision: step, interval } = observation;
  return { experimentId: type, minutes: duration, unit, value, precision: step, interval: { ...interval } };
}

function renderLedger() {
  const items = observations.map((observation, index) => {
    const title = experimentTypes.find((candidate) => candidate.id === observation.experimentId).label;
    const remaining = compatibleHypotheses(observations.slice(0, index + 1));
    const previous = index === 0 ? allIds : compatibleHypotheses(observations.slice(0, index));
    const removed = previous.filter((id) => !remaining.includes(id));
    const item = node('li');
    const label = node('div', undefined, 'ledger-label');
    label.append(node('span', index === 0 ? '起始观察 / 保持补水' : 'EXPERIMENT ' + String(index).padStart(2, '0') + ' / ' + title),
      node('span', observation.minutes + ' min · 步长 ' + observation.precision + ' ' + observation.unit));
    item.append(label, node('div', format(observation.value, observation.precision) + ' ' + observation.unit, 'ledger-result'),
      node('p', removed.length ? '此次排除 ' + groupNames(removed) + '；仍相容：' + groupNames(remaining) : '没有新增排除；仍相容：' + groupNames(remaining)),
      node('p', index === 0 ? '等量进出与完全静止，都会给出这组水位读数。' : '读数对应的取整区间：[' + format(observation.interval.min, observation.precision / 2) + ', ' + format(observation.interval.max, observation.precision / 2) + ') ' + observation.unit + '。', 'hint'));
    return item;
  });
  element('ledger').replaceChildren(...items);
}

function renderTank() {
  const latest = observations.at(-1);
  const isHeight = latest.unit === 'cm';
  const height = isHeight ? Math.min(10, Math.max(0, latest.value)) : 10;
  const waterHeight = height * 13.6;
  const surface = 306 - waterHeight;
  element('water').setAttribute('y', String(surface));
  element('water').setAttribute('height', String(waterHeight));
  element('surface').setAttribute('d', 'M204 ' + surface + 'H416');
  element('tank-level').textContent = isHeight ? format(latest.value, latest.precision) : '10.0';
  const isolated = latest.experimentId === 'isolate';
  element('inlet-state').textContent = isolated ? '本次实验：关闭补水' : revealed ? '流量 ' + hypotheses.find((item) => item.id === hiddenId).flow.toFixed(2) + ' L/min' : '流量未知';
  element('outlet-state').textContent = revealed ? '密封案例已打开，机制见下方' : '内部过程尚未揭晓';
  element('tank-desc').textContent = latest.experimentId === 'tracer'
    ? '点状色素的数量对应本理想模型中仍留在箱内的比例；流出部分在支路中示意，不代表肉眼颜色深浅。'
    : '水位保持十厘米时，可能没有水流，也可能流入和流出相等。流量在取得证据前未知。';
  element('tracer-dots').replaceChildren();
  if (latest.experimentId === 'tracer') {
    const escapedPercent = Math.max(0, Math.min(100, latest.value));
    const retainedCount = Math.round(22 * (100 - escapedPercent) / 100);
    const escapedCount = Math.round(22 * escapedPercent / 100);
    for (let index = 0; index < retainedCount; index += 1) {
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', String(217 + (index % 7) * 30));
      dot.setAttribute('cy', String(189 + Math.floor(index / 7) * 33));
      dot.setAttribute('r', '3');
      dot.setAttribute('fill', '#b6a9e9');
      element('tracer-dots').append(dot);
    }
    for (let index = 0; index < escapedCount; index += 1) {
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', String(434 + (index % 5) * 23));
      dot.setAttribute('cy', String(270 + Math.floor(index / 5) * 12));
      dot.setAttribute('r', '3');
      dot.setAttribute('fill', '#b6a9e9');
      element('tracer-dots').append(dot);
    }
  }
  if (observations.length > 1) {
    const title = experimentTypes.find((candidate) => candidate.id === latest.experimentId).label;
    const value = node('strong', format(latest.value, latest.precision), 'latest-value');
    value.append(node('small', ' ' + latest.unit));
    element('latest-reading').replaceChildren(node('span', 'LATEST EVIDENCE / ' + title, 'eyebrow'),
      node('p', latest.minutes + ' 分钟后，取得一个取整读数：'), value);
  } else {
    element('latest-reading').replaceChildren(node('span', 'LATEST EVIDENCE', 'eyebrow'), node('p', '还没有取得能区分解释的新证据。'));
  }
}

function renderReveal() {
  element('case-label').textContent = (revealed ? '已打开案例 ' : '密封案例 ') + String(caseNumber).padStart(2, '0');
  element('reveal').disabled = revealed;
  element('reveal-result').hidden = !revealed;
  if (!revealed) return;
  const actual = hypotheses.find((item) => item.id === hiddenId);
  const content = [node('strong', '该模拟案例采用解释 ' + labels.get(hiddenId) + '：' + actual.label),
    node('p', '10 分钟里，模型累计补入 ' + (actual.flow * 10).toFixed(2) + ' L，同时流出同量的水。净变化为 0 L，所以水位仍是 10.0 cm。'),
    node('p', 'Δ体积 = 累计流入 − 累计流出。相同的差，不唯一决定两个量各是多少。'),
    node('p', '“打开案例”只是查看模拟器预先设定的参数，不算一条实验观测，也不会清除仍相容的其他候选。', 'hint')];
  element('reveal-result').replaceChildren(...content);
}

function render() {
  renderPrediction(); renderCandidates(); renderLedger(); renderTank(); renderReveal();
  experimentDesigner.render();
}

for (const type of experimentTypes) {
  const button = node('button', type.label);
  button.type = 'button'; button.dataset.experiment = type.id;
  button.append(node('span', sublabels[type.id]));
  button.addEventListener('click', () => { experimentId = type.id; setPrecisionChoices(); renderPrediction(); });
  element('experiments').append(button);
}

element('minutes').addEventListener('input', (event) => { minutes = Number(event.target.value); renderPrediction(); });
element('precision').addEventListener('change', (event) => { precision = Number(event.target.value); renderPrediction(); });
element('run').addEventListener('click', () => {
  const before = currentCandidates();
  const observation = simulateObservation(hiddenId, experimentId, { minutes, precision });
  observations.push(measuredOnly(observation));
  const after = currentCandidates();
  announce(before.length === after.length
    ? '取得读数，但没有新增排除。不是实验失败：它没有改变这些候选之间的可区分性。'
    : '取得新证据，候选从 ' + before.length + ' 种减少到 ' + after.length + ' 种；请检查下方证据链。');
  render();
});
element('undo').addEventListener('click', () => {
  if (observations.length <= 1) return;
  observations.pop(); announce('已撤回最后一次观测；恢复与其余证据相容的模型。'); render();
});
element('reveal').addEventListener('click', () => { revealed = true; renderReveal(); renderTank(); announce('已查看模拟器设定；证据链与相容性判断保持不变。'); });
element('new-case').addEventListener('click', () => {
  hiddenId = allIds[(allIds.indexOf(hiddenId) + 1) % allIds.length];
  caseNumber += 1; revealed = false;
  experimentId = 'watch'; minutes = 10;
  element('minutes').value = '10';
  setPrecisionChoices();
  observations = [simulateObservation(hiddenId, 'watch', { minutes: 10 })];
  announce('已换一个模拟案例，并清空本页旧记录。所有实验仍从相同初态开始。'); render();
});
element('export').addEventListener('click', () => {
  const output = {
    format: 'everone-stillflow-notebook', version: 2, caseNumber,
    scope: '四个预设案例与 [0,0.16] L/min 连续流量族；每次实验为独立初态副本；确定性取整，无概率模型；不是现实诊断。',
    initialVolumeLitres: 6, tankAreaSquareMetres: 0.06,
    candidates: hypotheses.map((hypothesis) => ({ ...hypothesis })),
    observations: observations.map(measuredOnly), compatibleHypotheses: currentCandidates(),
    compatibleFlow: inferFlowRange(observations), experimentDesign: experimentDesigner.snapshot(),
    revealedHypothesisId: revealed ? hiddenId : null
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'stillflow-notebook.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  announce('已导出独立 JSON 实验记录；未打开的案例不导出内部参数，页面没有自动保存。');
});

element('initial-insight').textContent = '这组读数没有区分“静止”和“等量进出”。';
setPrecisionChoices(); render();

