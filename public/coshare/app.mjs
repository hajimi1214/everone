import { analyzeNetwork, replayMinute, validateNetwork } from './engine.mjs';
import { createPreset } from './presets.mjs';

const budgetForm = document.querySelector('#budget-form');
const durationInput = document.querySelector('#duration-minutes');
const deviceBudgets = document.querySelector('#device-budgets');
const budgetMessage = document.querySelector('#budget-message');
const form = document.querySelector('#scenario-form');
const input = document.querySelector('#scenario-json');
const message = document.querySelector('#form-message');
const download = document.querySelector('#download-result');
const downloadLabel = download.textContent;
const diagram = document.querySelector('#network-diagram');
const rangeLine = document.querySelector('#range-line');
const rangeSvg = document.querySelector('#range-svg');
const witnesses = document.querySelector('#witness-grid');
const replayControls = document.querySelector('#replay-controls');
const replaySlider = document.querySelector('#replay-minute');
const replayTime = document.querySelector('#replay-time');
const replayStatus = document.querySelector('#replay-status');
const routeDescription = document.querySelector('#route-description');
const presetButtons = [...document.querySelectorAll('[data-preset]')];
const percentage = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const presetTopologies = new Map(presetButtons.map((button) => [button.dataset.preset, topologyKey(createPreset(button.dataset.preset))]));
let latest = null;
let budgetDirty = false;
let jsonDirty = false;
let budgetFields = [];
let edgeElements = new Map();
let nodeElements = new Map();
let replaySnapshot = null;

function safe(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function topologyKey(scenario) {
  return JSON.stringify([scenario.source, scenario.target, scenario.nodes.map((node) => [node.id, node.label, node.x, node.y]), scenario.edges.map((edge) => [edge.id, edge.from, edge.to])]);
}

function scenarioKey(scenario) {
  return JSON.stringify([scenario.durationMinutes, topologyKey(scenario), scenario.edges.map((edge) => edge.upMinutes)]);
}

function point(node) {
  return { horizontal: Math.round(32 + node.x * 6.96), vertical: Math.round(28 + node.y * 2.24) };
}

function edgeLabel(edge, nodes) {
  return nodes.get(edge.from).label + ' → ' + nodes.get(edge.to).label;
}

function hasDraft() {
  return budgetDirty || jsonDirty;
}

function setMessage(text, error = false) {
  for (const output of [message, budgetMessage]) {
    output.className = 'form-message ' + (error ? 'message-error' : 'message-ok');
    output.textContent = text;
  }
}

function updateExport() {
  download.disabled = !latest || hasDraft();
  download.textContent = hasDraft() ? '有未应用编辑 · 暂停导出' : downloadLabel;
  download.title = hasDraft() ? '图、上下界与见证来自上一份有效配置；应用草稿或还原例子后才能导出。' : '导出当前已应用配置及两份完整排程与上下界证书。';
}

function describeReplay() {
  if (!replaySnapshot) return;
  const { snapshot, mode } = replaySnapshot;
  const nodes = new Map(latest.scenario.nodes.map((node) => [node.id, node]));
  const sourceLabel = nodes.get(latest.scenario.source).label;
  const targetLabel = nodes.get(latest.scenario.target).label;
  const modeLabel = mode === 'minimum' ? '最少可达排程 A' : '最多可达排程 B';
  const timeLabel = '第 ' + (snapshot.startMinute + 1) + ' 分钟 · ' + snapshot.startMinute + '–' + snapshot.endMinute + '′';
  const stateLabel = '「' + sourceLabel + '」' + (snapshot.reachable ? '可以' : '无法') + '到达「' + targetLabel + '」。';
  replayTime.textContent = timeLabel;
  replaySlider.setAttribute('aria-valuetext', timeLabel);
  replayStatus.textContent = (hasDraft() ? '有未应用编辑；回放仍来自上一份有效配置。' : '当前已应用配置。') + modeLabel + '，' + timeLabel + '：' + stateLabel;
  diagram.querySelector('svg').setAttribute('aria-label', modeLabel + '，' + timeLabel + '：' + stateLabel + '每条边标出设备累计可用分钟。');
}

function showDraft(error = '') {
  const draftLabel = [budgetDirty ? '分钟表单' : '', jsonDirty ? 'JSON' : ''].filter(Boolean).join('和');
  setMessage((error ? error + ' ' : '') + draftLabel + '有未应用编辑。图、上下界、见证和分钟回放仍来自上一份有效配置；导出已暂停。请应用所选草稿或还原例子。', Boolean(error));
  updateExport();
  describeReplay();
}

function refreshBudgetFields() {
  const duration = durationInput.valueAsNumber;
  const validDuration = Number.isInteger(duration) && duration >= 1 && duration <= 1440;
  const durationError = validDuration ? '' : '观察窗口必须是 1–1440 的整数分钟。';
  durationInput.setCustomValidity(durationError);
  durationInput.setAttribute('aria-invalid', String(!validDuration));
  let firstError = durationError;
  for (const field of budgetFields) {
    const minutes = field.control.valueAsNumber;
    const validMinutes = Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440 && (!validDuration || minutes <= duration);
    let error = '';
    if (!validMinutes) {
      error = '「' + field.label + '」的可用分钟必须是 0–' + (validDuration ? duration : 1440) + ' 的整数。设备分钟不会随窗口自动截断，请一并修改。';
    }
    if (validDuration) field.control.max = String(duration);
    else field.control.removeAttribute('max');
    field.control.setCustomValidity(error);
    field.control.setAttribute('aria-invalid', String(!validMinutes));
    const minutesLabel = Number.isFinite(minutes) ? String(minutes) : '—';
    field.summary.textContent = validDuration && Number.isFinite(minutes)
      ? minutesLabel + ' / ' + duration + ' 分钟 · ' + percentage.format(minutes * 100 / duration) + '% 的窗口' + (minutes > duration ? '（超出窗口）' : '')
      : minutesLabel + ' 分钟 · 待填写有效的共同窗口';
    if (!firstError && error) firstError = error;
  }
  return firstError;
}

function showBudget(scenario) {
  const nodes = new Map(scenario.nodes.map((node) => [node.id, node]));
  durationInput.value = String(scenario.durationMinutes);
  budgetFields = scenario.edges.map((edge, index) => {
    const row = document.createElement('div');
    row.className = 'budget-row';
    const label = document.createElement('label');
    const control = document.createElement('input');
    const summary = document.createElement('p');
    const labelText = edgeLabel(edge, nodes);
    control.id = 'device-budget-' + index;
    control.name = 'upMinutes-' + edge.id;
    control.dataset.edgeId = edge.id;
    control.type = 'number';
    control.min = '0';
    control.max = String(scenario.durationMinutes);
    control.step = '1';
    control.required = true;
    control.inputMode = 'numeric';
    control.value = String(edge.upMinutes);
    label.htmlFor = control.id;
    label.textContent = labelText + '（' + edge.id + '）';
    summary.id = control.id + '-summary';
    control.setAttribute('aria-describedby', summary.id);
    row.append(label, control, summary);
    return { row, control, summary, label: labelText, edge };
  });
  deviceBudgets.replaceChildren(...budgetFields.map((field) => field.row));
  if (budgetFields.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = '此自定义网络没有设备边，整个窗口都没有完整路径。';
    deviceBudgets.append(empty);
  }
  refreshBudgetFields();
  const topology = topologyKey(scenario);
  for (const button of presetButtons) button.setAttribute('aria-pressed', String(presetTopologies.get(button.dataset.preset) === topology));
}

function showNetwork(scenario) {
  const nodes = new Map(scenario.nodes.map((node) => [node.id, node]));
  const parallelGroups = new Map();
  for (const edge of scenario.edges) {
    const pairKey = JSON.stringify([edge.from, edge.to].sort());
    if (!parallelGroups.has(pairKey)) parallelGroups.set(pairKey, []);
    parallelGroups.get(pairKey).push(edge);
  }
  let edges = '';
  for (const edge of scenario.edges) {
    const fromPoint = point(nodes.get(edge.from));
    const toPoint = point(nodes.get(edge.to));
    const group = parallelGroups.get(JSON.stringify([edge.from, edge.to].sort()));
    const direction = edge.from < edge.to ? 1 : -1;
    const differenceHorizontal = (toPoint.horizontal - fromPoint.horizontal) * direction;
    const differenceVertical = (toPoint.vertical - fromPoint.vertical) * direction;
    const distance = Math.hypot(differenceHorizontal, differenceVertical);
    const normalHorizontal = distance ? -differenceVertical / distance : 0;
    const normalVertical = distance ? differenceHorizontal / distance : 1;
    const offset = (group.indexOf(edge) - (group.length - 1) / 2) * 72;
    const controlHorizontal = Math.round((fromPoint.horizontal + toPoint.horizontal) / 2 + normalHorizontal * offset);
    const controlVertical = Math.round((fromPoint.vertical + toPoint.vertical) / 2 + normalVertical * offset);
    const fromLength = Math.hypot(controlHorizontal - fromPoint.horizontal, controlVertical - fromPoint.vertical) || 1;
    const toLength = Math.hypot(controlHorizontal - toPoint.horizontal, controlVertical - toPoint.vertical) || 1;
    const padding = Math.min(23, distance / 3);
    const startHorizontal = Math.round(fromPoint.horizontal + (controlHorizontal - fromPoint.horizontal) * padding / fromLength);
    const startVertical = Math.round(fromPoint.vertical + (controlVertical - fromPoint.vertical) * padding / fromLength);
    const endHorizontal = Math.round(toPoint.horizontal + (controlHorizontal - toPoint.horizontal) * padding / toLength);
    const endVertical = Math.round(toPoint.vertical + (controlVertical - toPoint.vertical) * padding / toLength);
    const horizontal = Math.round((startHorizontal + 2 * controlHorizontal + endHorizontal) / 4);
    const vertical = Math.round((startVertical + 2 * controlVertical + endVertical) / 4) - 9;
    const path = 'M ' + startHorizontal + ' ' + startVertical + (group.length === 1 ? ' L ' : ' Q ' + controlHorizontal + ' ' + controlVertical + ' ') + endHorizontal + ' ' + endVertical;
    const label = edgeLabel(edge, nodes) + ' · ' + edge.upMinutes + '′';
    const width = Math.max(86, Math.min(250, label.length * 9));
    edges += '<g class="network-edge" data-edge-id="' + safe(edge.id) + '"><title>' + safe(edge.id + '：' + label) + '</title><path d="' + path + '" marker-end="url(#route-arrow)"/><rect x="' + (horizontal - Math.round(width / 2)) + '" y="' + (vertical - 13) + '" width="' + width + '" height="22" rx="3"/><text x="' + horizontal + '" y="' + (vertical + 2) + '" text-anchor="middle">' + safe(label) + '</text></g>';
  }
  let circles = '';
  for (const node of scenario.nodes) {
    const { horizontal, vertical } = point(node);
    const kind = node.id === scenario.source || node.id === scenario.target ? 'endpoint-node' : 'intermediate-node';
    circles += '<g class="network-node ' + kind + '" data-node-id="' + safe(node.id) + '"><circle cx="' + horizontal + '" cy="' + vertical + '" r="19"/><text x="' + horizontal + '" y="' + (vertical + 4) + '" text-anchor="middle">' + safe(node.label) + '</text></g>';
  }
  diagram.innerHTML = '<svg viewBox="0 0 760 280" role="img" aria-label="有向设备网络"><defs><marker id="route-arrow" markerWidth="9" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M 0 0 L 8 4 L 0 8 z"/></marker></defs>' + edges + circles + '</svg>';
  edgeElements = new Map([...diagram.querySelectorAll('[data-edge-id]')].map((element) => [element.dataset.edgeId, element]));
  nodeElements = new Map([...diagram.querySelectorAll('[data-node-id]')].map((element) => [element.dataset.nodeId, element]));
}

function showReplay() {
  if (!latest) return;
  const mode = replayControls.querySelector('input[name="witness-mode"]:checked').value;
  const snapshot = replayMinute(latest, mode, replaySlider.valueAsNumber);
  const pathEdges = new Set(snapshot.pathEdgeIds);
  const reachableNodes = new Set(snapshot.reachableNodeIds);
  for (const edge of snapshot.edgeStates) {
    const element = edgeElements.get(edge.id);
    element.classList.toggle('edge-open', edge.up);
    element.classList.toggle('edge-closed', !edge.up);
    element.classList.toggle('edge-path', pathEdges.has(edge.id));
  }
  for (const [id, element] of nodeElements) {
    element.classList.toggle('node-reachable', reachableNodes.has(id));
    element.classList.toggle('node-unreachable', !reachableNodes.has(id));
  }
  const nodes = new Map(latest.scenario.nodes.map((node) => [node.id, node]));
  if (snapshot.reachable) {
    const edges = new Map(latest.scenario.edges.map((edge) => [edge.id, edge]));
    const route = [nodes.get(latest.scenario.source).label, ...snapshot.pathEdgeIds.map((id) => nodes.get(edges.get(id).to).label)];
    routeDescription.textContent = '本分钟的一条完整有向路径：' + route.join(' → ') + '。设备边：' + snapshot.pathEdgeIds.join(' → ') + '。';
  } else {
    routeDescription.textContent = '本分钟没有入口至终点的完整有向路径。从入口仍可到达：' + snapshot.reachableNodeIds.map((id) => nodes.get(id).label).join('、') + '。';
  }
  replaySnapshot = { snapshot, mode };
  describeReplay();
}

function showWitness(title, witness, scenario) {
  const duration = scenario.durationMinutes;
  const nodes = new Map(scenario.nodes.map((node) => [node.id, node]));
  const edges = new Map(scenario.edges.map((edge) => [edge.id, edge]));
  let rows = '';
  for (const device of witness.devices) {
    let segments = '';
    for (const interval of device.intervals) {
      const status = interval.up ? '可用' : '停机';
      segments += '<rect x="' + interval.startMinute + '" y="0" width="' + (interval.endMinute - interval.startMinute) + '" height="10" fill="' + (interval.up ? '#d9aa56' : '#e4e7e0') + '"><title>' + interval.startMinute + '–' + interval.endMinute + ' 分钟：' + status + '</title></rect>';
    }
    const explanation = device.intervals.map((interval) => interval.startMinute + ' 至 ' + interval.endMinute + ' ' + (interval.up ? '可用' : '停机')).join('，');
    const label = edgeLabel(edges.get(device.id), nodes);
    rows += '<div class="timeline-row"><span class="timeline-name" title="' + safe(device.id + '：' + label) + '">' + safe(label) + '</span><svg class="timeline-track" viewBox="0 0 ' + duration + ' 10" preserveAspectRatio="none" role="img" aria-label="' + safe(label + '，' + device.upMinutes + ' 分钟可用。' + explanation) + '">' + segments + '</svg><strong>' + device.upMinutes + '′</strong></div>';
  }
  const intervals = witness.connectedIntervals.map(({ startMinute, endMinute }) => startMinute + '–' + endMinute + '′').join(' · ') || '整个窗口都没有完整路径';
  const seal = witness.connectedMinutes === 0 ? '全窗不可达见证' : witness.connectedMinutes === duration ? '连续可达见证' : '逐段排程';
  return '<article class="witness-card"><div class="witness-card-head"><div><span>' + safe(title) + '</span><strong>' + witness.connectedMinutes + ' <small>/ ' + duration + ' 分钟可达</small></strong></div><span class="witness-seal">' + seal + '</span></div><div class="axis-label"><span>0</span><span>' + duration + ' min · 所有行共用同一时间轴</span></div><div class="timeline-list">' + rows + '</div><div class="connectivity-note"><span>端点确实可达</span><strong>' + safe(intervals) + '</strong></div></article>';
}

function display(analysis) {
  latest = analysis;
  const result = analysis.result;
  showNetwork(analysis.scenario);
  document.querySelector('#range-end').textContent = result.durationMinutes + ' 分钟';
  document.querySelector('#minimum-value').textContent = result.minimumReachableMinutes + '′';
  document.querySelector('#maximum-value').textContent = result.maximumReachableMinutes + '′';
  document.querySelector('#bound-explanation').textContent = result.durationMinutes + ' 分钟里，各设备总可用时长精确固定；未知时序让端点可达总时长处在这两个可实际复现的边界之间。';
  const minimumPosition = Math.round(result.minimumReachableMinutes * 1000 / result.durationMinutes);
  const maximumPosition = Math.round(result.maximumReachableMinutes * 1000 / result.durationMinutes);
  rangeSvg.innerHTML = '<line x1="0" y1="6" x2="1000" y2="6" stroke="#d1d7cd" stroke-width="2"/><line x1="' + minimumPosition + '" y1="6" x2="' + maximumPosition + '" y2="6" stroke="#315f52" stroke-width="2"/><circle cx="' + minimumPosition + '" cy="6" r="5" fill="#315f52"/><circle cx="' + maximumPosition + '" cy="6" r="5" fill="#9a694b"/>';
  rangeLine.setAttribute('aria-label', '观察 ' + result.durationMinutes + ' 分钟；最低可达 ' + result.minimumReachableMinutes + ' 分钟，最高可达 ' + result.maximumReachableMinutes + ' 分钟。');
  witnesses.innerHTML = showWitness('A / 让可达时段最少', analysis.witnesses.minimum, analysis.scenario) + showWitness('B / 让可达时段最多', analysis.witnesses.maximum, analysis.scenario);
  const previousMinute = replaySlider.valueAsNumber;
  replaySlider.min = '0';
  replaySlider.max = String(result.durationMinutes - 1);
  replaySlider.step = '1';
  replaySlider.value = String(Number.isInteger(previousMinute) ? Math.max(0, Math.min(previousMinute, result.durationMinutes - 1)) : 0);
  replayControls.disabled = false;
  showReplay();
}

function applyScenario(candidate, source) {
  const scenario = validateNetwork(candidate);
  const changed = !latest || scenarioKey(scenario) !== scenarioKey(latest.scenario);
  const analysis = changed ? analyzeNetwork(scenario) : latest;
  const replacedDraft = source === 'budget' && jsonDirty ? '；JSON 草稿已由分钟表单同步替换' : source === 'json' && budgetDirty ? '；分钟草稿已由 JSON 同步替换' : '';
  budgetDirty = false;
  jsonDirty = false;
  if (changed) display(analysis);
  input.value = JSON.stringify(analysis.scenario, null, 2);
  showBudget(analysis.scenario);
  updateExport();
  describeReplay();
  setMessage((changed ? '已应用配置。两份排程已逐分钟复算，各设备总可用分钟一致，分别精确达到两个边界' : '配置与上一份有效结果相同，沿用已核实的上下界与完整见证') + replacedDraft + '。现在可以导出。');
}

function showFailure(error) {
  showDraft(error instanceof SyntaxError ? 'JSON 格式无效。' : error.message);
}

budgetForm.noValidate = true;
applyScenario(createPreset(), 'preset');

budgetForm.addEventListener('input', (event) => {
  if (event.target !== durationInput && !budgetFields.some((field) => field.control === event.target)) return;
  budgetDirty = true;
  showDraft(refreshBudgetFields());
});

budgetForm.addEventListener('submit', (event) => {
  event.preventDefault();
  budgetDirty = true;
  const error = refreshBudgetFields();
  if (error) {
    showDraft(error);
    budgetForm.reportValidity();
    return;
  }
  try {
    applyScenario({ ...latest.scenario, durationMinutes: durationInput.valueAsNumber, edges: budgetFields.map((field) => ({ ...field.edge, upMinutes: field.control.valueAsNumber })) }, 'budget');
  } catch (failure) {
    showFailure(failure);
  }
});

input.addEventListener('input', () => {
  jsonDirty = true;
  showDraft();
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  jsonDirty = true;
  try {
    applyScenario(JSON.parse(input.value), 'json');
  } catch (error) {
    showFailure(error);
  }
});

for (const button of presetButtons) {
  button.addEventListener('click', () => { applyScenario(createPreset(button.dataset.preset), 'preset'); });
}

document.querySelector('#reset-scenario').addEventListener('click', () => { applyScenario(createPreset(), 'preset'); });
replaySlider.addEventListener('input', showReplay);
replayControls.addEventListener('change', (event) => {
  if (event.target.name === 'witness-mode') showReplay();
});

download.addEventListener('click', () => {
  if (!latest || hasDraft()) return;
  const output = new Blob([JSON.stringify({ work: '同开 / Co-Available', method: 'exact integer max-flow and minimum downtime path', ...latest }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(output);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'coavailable-bound-witnesses.json';
  link.click();
  URL.revokeObjectURL(url);
});
