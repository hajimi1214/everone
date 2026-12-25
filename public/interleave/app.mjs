import { analyzeInterleave, applyOrderConstraint } from './engine.mjs';

const element = id => document.getElementById(id);
const svgNamespace = 'http://www.w3.org/2000/svg';
const labels = { race: '自由交错', mutex: '互斥临界区', atomic: '原子条件扣减' };
const operations = { read: '读取', check: '判断', write: '写回', atomic: '原子条件扣减' };
const scope = '只改变这个有限解释器允许的调度，不执行真实线程';
const analyses = new Map();
let mode = 'race';
let analysis = null;
let constraint = null;
let scheduleIndex = 0;
let step = 0;

function node(tag, text, className) {
  const target = document.createElement(tag);
  if (text !== undefined) target.textContent = text;
  if (className) target.className = className;
  return target;
}

function addSvg(parent, tag, attributes, text) {
  const target = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) target.setAttribute(name, String(value));
  if (text !== undefined) target.textContent = text;
  parent.append(target);
  return target;
}

function getAnalysis(selectedMode) {
  if (!analyses.has(selectedMode)) analyses.set(selectedMode, analyzeInterleave(selectedMode));
  return analyses.get(selectedMode);
}

function counts(summary) {
  return summary.scheduleCount + ' 条调度 · 安全 ' + summary.safeCount + ' · 失败 ' + summary.unsafeCount;
}

function selectedSchedule() {
  return analysis.schedules[scheduleIndex];
}

function renderTape(schedule) {
  const svg = element('schedule-svg');
  svg.replaceChildren();
  svg.setAttribute('role', 'group');
  addSvg(svg, 'title', { id: 'schedule-title' }, labels[mode] + '，第 ' + (scheduleIndex + 1) + ' 条调度');
  addSvg(svg, 'desc', { id: 'schedule-description' }, 'A、B 双轨保留线程内顺序。编号表示事件先后，不表示耗时。选择事件回放至该步。');
  addSvg(svg, 'text', { x: 30, y: 34, fill: '#62665f', 'font-size': 12 }, '初始余额 1 · 已回放 ' + step + ' / ' + schedule.events.length + ' 步');
  for (const [thread, laneY, color] of [['A', 112, '#3155ac'], ['B', 206, '#a74b2c']]) {
    addSvg(svg, 'text', { x: 30, y: laneY + 5, fill: color, 'font-size': 15 }, '线程 ' + thread);
    addSvg(svg, 'line', { x1: 125, x2: 855, y1: laneY, y2: laneY, stroke: color, opacity: 0.35 });
  }
  schedule.events.forEach((event, index) => {
    const position = 185 + index * 120;
    const laneY = event.thread === 'A' ? 112 : 206;
    const color = event.thread === 'A' ? '#3155ac' : '#a74b2c';
    const executed = index < step;
    const current = index + 1 === step;
    const group = addSvg(svg, 'g', {
      role: 'button', tabindex: 0, 'data-event-id': event.id,
      'aria-label': '回放至第 ' + (index + 1) + ' 步：' + event.label,
      'aria-current': current ? 'step' : 'false'
    });
    addSvg(group, 'title', {}, event.label);
    addSvg(group, 'text', { x: position, y: 65, 'text-anchor': 'middle', fill: '#62665f', 'font-size': 11 }, String(index + 1));
    addSvg(group, 'rect', {
      x: position - 51, y: laneY - 26, width: 102, height: 52, rx: 3,
      fill: current ? '#e4ee91' : '#fffdf6',
      stroke: executed && !event.invariantHolds ? '#a73930' : color,
      'stroke-width': current ? 3 : 1.5,
      'stroke-dasharray': executed ? 'none' : '5 3'
    });
    addSvg(group, 'text', { x: position, y: laneY - 3, 'text-anchor': 'middle', fill: color, 'font-size': 12 }, event.id);
    addSvg(group, 'text', { x: position, y: laneY + 15, 'text-anchor': 'middle', fill: '#62665f', 'font-size': 10 }, operations[event.op]);
    group.addEventListener('click', () => moveTo(index + 1, event.id));
    group.addEventListener('keydown', keyEvent => {
      if (keyEvent.key === 'Enter' || keyEvent.key === ' ') {
        keyEvent.preventDefault();
        moveTo(index + 1, event.id);
      }
    });
  });
  addSvg(svg, 'text', { x: 30, y: 278, fill: '#62665f', 'font-size': 11 }, '编号为调度顺序；虚线为尚未回放，粗框为当前事件。');
}

function renderTrace() {
  const schedule = selectedSchedule();
  const currentEvent = step ? schedule.events[step - 1] : null;
  const state = currentEvent ? currentEvent.after : schedule.events[0].before;
  const holds = state.balance + state.successCount === 1;
  element('trace-position').textContent = '第 ' + step + ' / ' + schedule.events.length + ' 步 · ' + (currentEvent ? currentEvent.id : '起点');
  element('trace-prev').disabled = step === 0;
  element('trace-reset').disabled = step === 0;
  element('trace-next').disabled = step === schedule.events.length;
  element('invariant-state').dataset.state = holds ? 'pass' : 'fail';
  element('invariant-state').textContent = holds ? (step ? '当前守恒成立' : '初始余额 1') : '不变量失效';
  element('invariant-equation').textContent = '当前余额 + 成功次数 = ' + state.balance + ' + ' + state.successCount
    + ' = ' + (state.balance + state.successCount) + (holds ? '，等于初始余额 1。' : ' ≠ 1。')
    + '\n完整调度：finalBalance + successCount = ' + schedule.finalBalance + ' + ' + schedule.successCount
    + (schedule.invariantHolds ? ' = 1。' : ' ≠ 1。')
    + (holds ? '' : '\n两线程都依据读到的私有值 1 写回 0，却各计一次成功；第二次写回丢失了一次扣减。');
  const log = element('event-log');
  log.replaceChildren();
  schedule.events.forEach((event, index) => {
    const item = node('li');
    item.dataset.thread = event.thread;
    if (index + 1 === step) item.setAttribute('aria-current', 'step');
    item.append(node('strong', event.id + ' · ' + operations[event.op]));
    item.append(node('small', index < step
      ? event.label + '；余额 ' + event.beforeBalance + ' → ' + event.afterBalance
        + '；私有值 ' + (event.readValue ?? '未读取')
        + '；检查 ' + (event.passed === null ? '未判断' : event.passed ? '通过' : '未通过')
        + '；成功 ' + event.successCount + ' 次。'
      : '尚未回放。'));
    log.append(item);
  });
  for (const thread of ['A', 'B']) {
    const local = state.threads[thread];
    const item = node('li', undefined, 'empty-copy');
    item.append(node('strong', '线程 ' + thread + ' 当前私有状态'));
    item.append(node('small', 'readValue = ' + (local.readValue ?? '未读取') + '；passed = '
      + (local.passed === null ? '未判断' : String(local.passed))));
    log.append(item);
  }
  renderTape(schedule);
}

function moveTo(nextStep, focusEventId) {
  step = Math.max(0, Math.min(selectedSchedule().events.length, nextStep));
  renderTrace();
  if (focusEventId) element('schedule-svg').querySelector('[data-event-id="' + focusEventId + '"]')?.focus({ preventScroll: true });
}

function renderRepairs() {
  const host = element('repair-options');
  host.replaceChildren();
  if (mode !== 'race') {
    host.append(node('p', '当前 ' + labels[mode] + ' 的两条调度均安全。切回自由交错可查看最小顺序修复。', 'empty-copy'));
    element('repair-note').textContent = '互斥与原子是本模型的执行语义假设。' + scope + '。';
    return;
  }
  const source = getAnalysis('race');
  for (const witness of source.repair.witnesses) {
    const button = node('button');
    button.type = 'button';
    button.dataset.before = witness.before;
    button.setAttribute('aria-pressed', String(constraint?.before === witness.before && constraint?.after === witness.after));
    button.append(node('strong', '应用 ' + witness.before + ' → ' + witness.after));
    button.append(node('small', '保留 ' + counts(witness)));
    button.addEventListener('click', () => {
      const filtered = applyOrderConstraint(source, witness.before, witness.after);
      if (!filtered.summary.scheduleCount || filtered.summary.unsafeCount || filtered.schedules.some(schedule => !schedule.invariantHolds)) {
        element('repair-note').textContent = '该候选未保留非空且全部安全的调度，现有结果保持。';
        return;
      }
      analysis = filtered;
      constraint = { before: witness.before, after: witness.after };
      scheduleIndex = 0;
      step = 0;
      render();
      element('repair-options').querySelector('[data-before="' + witness.before + '"]')?.focus({ preventScroll: true });
    });
    host.append(button);
  }
  element('repair-note').textContent = '原始 ' + counts(source.summary) + '；零条约束仍有失败，枚举跨线程单边后得到以上 '
    + source.repair.witnesses.length + ' 条见证，最少需 ' + source.repair.minimumEdgeCount + ' 条边。'
    + (constraint ? '当前过滤后全部 ' + analysis.summary.scheduleCount + ' 条轨迹安全，失败为零。' : '')
    + scope + '。点击“自由交错”恢复原始调度。';
}

function render() {
  for (const button of document.querySelectorAll('#mode-buttons [data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  element('engine-status').dataset.state = 'ok';
  element('engine-status').textContent = '本地解释器 · 初始余额 1 · ' + labels[mode];
  element('schedule-summary').textContent = (constraint ? '按 ' + constraint.before + ' → ' + constraint.after + ' 过滤后：' : labels[mode] + '：') + counts(analysis.summary) + '。';
  element('schedule-note').textContent = (mode === 'race' && !constraint
    ? '默认选中第一条失败见证；逐步回放可看到第二次写回如何破坏守恒。'
    : '当前展示正常证据；这里的安全仅指所列有限调度的不变量成立。')
    + ' 点击纸带事件可跳到该步；横轴不是耗时。';
  const controls = element('trace-controls');
  controls.replaceChildren();
  analysis.schedules.forEach((schedule, index) => {
    const button = node('button', String(index + 1).padStart(2, '0') + ' · ' + (schedule.invariantHolds ? '安全' : '失败'));
    button.type = 'button';
    button.dataset.state = schedule.invariantHolds ? 'pass' : 'fail';
    button.dataset.scheduleIndex = String(index);
    button.setAttribute('aria-pressed', String(index === scheduleIndex));
    button.addEventListener('click', () => {
      scheduleIndex = index;
      step = 0;
      render();
      element('trace-controls').querySelector('[data-schedule-index="' + index + '"]')?.focus({ preventScroll: true });
    });
    controls.append(button);
  });
  renderRepairs();
  renderTrace();
  element('export-json').disabled = false;
}

function selectMode(nextMode) {
  const nextAnalysis = getAnalysis(nextMode);
  mode = nextMode;
  analysis = nextAnalysis;
  constraint = null;
  scheduleIndex = analysis.witness ? analysis.schedules.indexOf(analysis.witness) : 0;
  step = 0;
  render();
}

function exportEvidence() {
  const payload = {
    format: 'everone-interleave-witness', schemaVersion: 1,
    model: {
      initialBalance: 1, threads: ['A', 'B'],
      invariant: 'finalBalance + successCount = 1；亦核对每一步 balance + successCount = 1',
      race: '每线程 read → check → write；check 检查私有读取值，write 按该值减 1 写回并计成功。',
      mutex: '完整 read/check/write 临界区不可交错；假定互斥正确。',
      atomic: '每线程一个不可分割的 CAS(1 → 0)；成功才计数。',
      scope, countsAreProbabilities: false
    },
    mode, constraint,
    originalSummary: getAnalysis(mode).summary,
    summary: analysis.summary,
    failureWitness: analysis.witness,
    selectedSchedule: selectedSchedule(),
    replayStep: step,
    displayedState: step ? selectedSchedule().events[step - 1].after : selectedSchedule().events[0].before,
    schedules: analysis.schedules,
    originalRaceRepair: getAnalysis('race').repair
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }));
  const link = node('a');
  link.href = url;
  link.download = 'interleave-' + mode + (constraint ? '-ordered' : '') + '.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  element('engine-status').textContent = '已生成本地 JSON 证词 · 无数据上传';
}

try {
  for (const button of document.querySelectorAll('#mode-buttons [data-mode]')) {
    button.addEventListener('click', () => selectMode(button.dataset.mode));
  }
  element('trace-prev').addEventListener('click', () => moveTo(step - 1));
  element('trace-next').addEventListener('click', () => moveTo(step + 1));
  element('trace-reset').addEventListener('click', () => moveTo(0));
  element('export-json').addEventListener('click', exportEvidence);
  selectMode('race');
} catch (error) {
  element('engine-status').dataset.state = 'error';
  element('engine-status').textContent = '未能载入本地追踪台：' + error.message;
  for (const button of document.querySelectorAll('#trace-desk button')) button.disabled = true;
}
