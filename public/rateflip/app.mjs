import { analyzeTariffs } from './engine.mjs';

const $ = id => document.getElementById(id);
const slotsPerDay = 48;

function defaultModel() {
  return {
    slots: 48,
    powerCapW: 4000,
    rates: [
      { id: 'A', label: '固定费率', dailyFeeCents: 0, centsPerKwh: Array(48).fill(30) },
      { id: 'B', label: '峰谷费率', dailyFeeCents: 60, centsPerKwh: Array.from({ length: 48 }, (_, slot) => slot >= 12 && slot < 44 ? 42 : 10) }
    ],
    tasks: [
      { id: 'ev', label: '电动车', powerW: 3000, durationSlots: 4, startSlots: [0, 2, 4, 32, 34, 36, 38, 40, 44], currentStartSlot: 36 },
      { id: 'washer', label: '洗衣', powerW: 2000, durationSlots: 2, startSlots: [34, 36, 38, 40, 42, 44], currentStartSlot: 34 },
      { id: 'dishwasher', label: '洗碗', powerW: 2000, durationSlots: 2, startSlots: [34, 36, 38, 40, 42, 44], currentStartSlot: 40 },
      { id: 'heater', label: '热水', powerW: 2000, durationSlots: 2, startSlots: Array.from({ length: 17 }, (_, index) => 12 + 2 * index), currentStartSlot: 42 }
    ]
  };
}

let model = defaultModel();
let result = null;
let dirty = true;
let worker = null;
let revision = 0;
let readPending = false;
let selectedWitness = null;

function element(tag, value, className = '') { const node = document.createElement(tag); if (value !== undefined) node.textContent = String(value); if (className) node.className = className; return node; }
function money(value) { return '$' + Number(value).toFixed(4); }
function time(slot) { const hour = Math.floor(slot / 2); return String(hour).padStart(2, '0') + ':' + (slot % 2 ? '30' : '00'); }
function warn(message, kind = '') { $('status').textContent = message; $('status').className = 'status' + (kind ? ' ' + kind : ''); }
function resetWorker() { if (worker) worker.terminate(); worker = null; }
function updateReady() {
  const enabled = Boolean(result && !dirty && !worker && !readPending);
  $('export-json').disabled = !enabled;
  $('analyze').disabled = Boolean(worker || readPending);
  $('tasks').setAttribute('data-stale', String(dirty && result !== null));
  $('result').setAttribute('data-stale', String(dirty && result !== null));
  document.querySelectorAll('[data-replay-index]').forEach(button => { button.disabled = !enabled; });
}
function dirtyDraft(message = '输入已改变；上次结果保留并标为过期。请重新枚举，导出暂时关闭。') {
  if (typeof message !== 'string') message = '输入已改变；上次结果保留并标为过期。请重新枚举，导出暂时关闭。';
  revision += 1; resetWorker(); readPending = false; dirty = true; updateReady(); warn(message, 'warning');
}
function appendCell(row, value, className = '') { const cell = element('td', value, className); row.append(cell); return cell; }
function numericInput(value, label, min, max, change) {
  const input = element('input'); input.type = 'number'; input.min = String(min); input.max = String(max); input.step = '1'; input.value = String(value); input.setAttribute('aria-label', label); input.addEventListener('input', change); return input;
}

function readDraft() {
  const slots = $('total-slots').value === '' ? NaN : Number($('total-slots').value);
  if (!Number.isInteger(slots) || slots < 2 || slots > 48) throw new RangeError('分析时段必须是 2–48 个整格。');
  const powerCapW = $('power-cap').value === '' ? NaN : Number($('power-cap').value);
  const rates = model.rates.map(rate => ({
    id: rate.id,
    label: $('rate-label-' + rate.id).value,
    dailyFeeCents: $('rate-fee-' + rate.id).value === '' ? NaN : Number($('rate-fee-' + rate.id).value),
    centsPerKwh: Array.from({ length: slots }, (_, slot) => {
      const value = document.querySelector('[data-rate="' + rate.id + '"][data-slot="' + slot + '"]').value;
      return value === '' ? NaN : Number(value);
    })
  }));
  const tasks = [...$('tasks').querySelectorAll('tr[data-task-id]')].map(row => {
    const input = key => row.querySelector('[data-key="' + key + '"]').value;
    const startSlots = input('starts').split(',').map(value => value.trim()).map(value => value === '' ? NaN : Number(value));
    return { id: row.dataset.taskId, label: input('label'), powerW: input('power') === '' ? NaN : Number(input('power')), durationSlots: input('duration') === '' ? NaN : Number(input('duration')), startSlots, currentStartSlot: input('current') === '' ? NaN : Number(input('current')) };
  });
  return { slots, powerCapW, rates, tasks };
}

function timeLabel(hour, suffix) { return String(hour).padStart(2, '0') + suffix; }

function renderRates(preserveDraft = false) {
  const host = $('rates-editor'); host.replaceChildren();
  const previous = preserveDraft ? new Map([...document.querySelectorAll('[data-rate][data-slot]')].map(input => [input.dataset.rate + ':' + input.dataset.slot, input.value])) : new Map();
  const selectedSlots = Number($('total-slots').value);
  const visibleSlots = Number.isInteger(selectedSlots) && selectedSlots >= 2 && selectedSlots <= slotsPerDay ? selectedSlots : model.slots;
  const table = element('table'); table.className = 'tariff-table';
  const head = element('tr'); head.append(element('th', '费率'), element('th', '固定费 · ¢'));
  for (let slot = 0; slot < visibleSlots; slot += 1) head.append(element('th', timeLabel(Math.floor(slot / 2), slot % 2 ? ':30' : ':00')));
  table.createTHead().append(head);
  const body = table.createTBody();
  model.rates.forEach(rate => {
    const row = element('tr'); const nameCell = element('th');
    const label = element('input'); label.type = 'text'; label.id = 'rate-label-' + rate.id; label.value = rate.label; label.maxLength = 100; label.setAttribute('aria-label', '费率 ' + rate.id + ' 名称'); label.addEventListener('input', dirtyDraft); nameCell.append(element('span', rate.id, 'rate-mark rate-' + rate.id.toLowerCase()), label); row.append(nameCell);
    const feeCell = element('td'); const fee = numericInput(rate.dailyFeeCents, '费率 ' + rate.id + ' 每日固定费 ¢', 0, 1000000, dirtyDraft); fee.id = 'rate-fee-' + rate.id; feeCell.append(fee); row.append(feeCell);
    for (let slot = 0; slot < visibleSlots; slot += 1) {
      const cell = element('td'); const oldValue = previous.get(rate.id + ':' + slot); const value = oldValue ?? rate.centsPerKwh[Math.min(slot, rate.centsPerKwh.length - 1)] ?? 0;
      const price = numericInput(value, '费率 ' + rate.id + ' ' + timeLabel(Math.floor(slot / 2), slot % 2 ? ':30' : ':00') + ' ¢/kWh', 0, 100000, dirtyDraft);
      price.id = 'price-' + rate.id + '-' + slot; price.name = price.id; price.dataset.rate = rate.id; price.dataset.slot = String(slot); cell.append(price); row.append(cell);
    }
    body.append(row);
  });
  host.append(table);
}

function renderTasks() {
  $('total-slots').value = String(model.slots); $('power-cap').value = String(model.powerCapW);
  renderRates();
  const body = $('tasks'); body.replaceChildren();
  model.tasks.forEach(task => {
    const row = element('tr'); row.dataset.taskId = task.id;
    const labelCell = appendCell(row, undefined); const label = element('input'); label.type = 'text'; label.id = 'task-label-' + task.id; label.name = label.id; label.maxLength = 100; label.value = task.label; label.dataset.key = 'label'; label.setAttribute('aria-label', task.label + ' 任务名称'); labelCell.append(label);
    const fields = [['power', task.powerW], ['duration', task.durationSlots], ['starts', task.startSlots.join(', ')], ['current', task.currentStartSlot]];
    fields.forEach(([key, value]) => { const cell = appendCell(row, undefined); const input = key === 'starts' ? element('input') : numericInput(value, task.label + ' ' + key, 0, 100000, () => {}); input.id = 'task-' + task.id + '-' + key; input.name = input.id; if (key === 'starts') { input.type = 'text'; input.value = value; input.setAttribute('aria-label', task.label + ' 允许开始格'); } input.dataset.key = key; input.addEventListener('input', dirtyDraft); cell.append(input); });
    body.append(row);
  });
  updateReady();
}

function loadPreset(id) {
  const base = defaultModel();
  if (id === 'constrained-case') {
    base.tasks[0].startSlots = [0, 2, 4, 32, 34, 36, 38, 40, 44];
    base.tasks[1].startSlots = [34, 36, 38];
    base.tasks[2].startSlots = [38, 40, 42];
    base.tasks[3].startSlots = [40, 42, 44];
  } else if (id === 'one-plan-case') {
    base.tasks.forEach(task => { task.startSlots = [task.currentStartSlot]; });
  }
  model = base; selectedWitness = null;
  document.querySelectorAll('[data-preset]').forEach(button => button.setAttribute('aria-pressed', String(button.id === id)));
  renderTasks();
  dirtyDraft('已载入合成案例。当前排程、时窗与负载上限均需通过完整校验后才会应用。');
}

function runAnalysis() {
  let draft;
  try { draft = readDraft(); }
  catch (error) { dirty = true; updateReady(); warn('未应用：' + error.message + ' 上次结果保留。', 'error'); return; }
  const id = ++revision;
  resetWorker();
  worker = new Worker('./worker.mjs', { type: 'module' });
  updateReady(); warn('正在枚举完整可行排程并精确比较两种方案…');
  worker.onmessage = ({ data }) => {
    if (id !== revision) return;
    resetWorker();
    if (data.error) { dirty = true; updateReady(); warn('未应用：' + data.error + ' 上次结果保留。', 'error'); return; }
    result = data.result; model = structuredClone(result.model); dirty = false; selectedWitness = result.witnesses[0] ?? null;
    renderTasks(); renderResults(); updateReady();
    warn('完成：精确检查 ' + result.summary.feasibleSchedules.toLocaleString('zh-CN') + ' 个可行排程；超过边界不做抽样。', 'success');
  };
  worker.onerror = event => { if (id !== revision) return; event.preventDefault(); resetWorker(); dirty = true; updateReady(); warn('计算中断；上次结果保留，可以收窄范围再试。', 'error'); };
  worker.postMessage({ id, model: draft });
}

function replay(schedule) {
  if (dirty || !result) return;
  model = structuredClone(result.model);
  model.tasks.forEach((task, index) => { task.currentStartSlot = schedule.starts[index]; });
  selectedWitness = schedule;
  renderTasks(); dirtyDraft('已载入此排程作为新的当前方案；保持任务用量、规则与所有费率不变。重新枚举后作为新基准。');
}

function renderComparison() {
  const host = $('comparison'); host.replaceChildren();
  const baseline = result.baseline; const winner = result.summary.baselineWinner;
  const intro = element('div', undefined, 'comparison-result');
  intro.append(element('strong', winner === 'equal' ? '当前两方案精确相等' : '当前 ' + winner + ' 更便宜'));
  intro.append(element('p', '当前 A ' + money(baseline.aCost) + ' · B ' + money(baseline.bCost) + '；按同一组任务排程逐项累计。'));
  host.append(intro);
  for (const rate of ['A', 'B']) { const cost = rate === 'A' ? baseline.aCost : baseline.bCost; const card = element('article', undefined, 'comparison-card'); card.append(element('span', rate, 'rate-mark rate-' + rate.toLowerCase()), element('strong', money(cost)), element('small', rate === 'A' ? model.rates[0].label : model.rates[1].label)); host.append(card); }
}

function renderWitnesses() {
  const host = $('move-witnesses'); host.replaceChildren();
  const summary = result.summary;
  if (summary.minimumMoves === null) {
    host.append(element('p', summary.baselineWinner === 'equal' ? '当前两方案并列；“翻转”没有起始赢家，因此不定义反向移动数。' : '已穷尽所有可行排程；在这组任务与约束内，当前较贵方案没有变得更便宜。', 'no-witness'));
    return;
  }
  host.append(element('p', '最少移动 ' + summary.minimumMoves + ' 项任务；共 ' + summary.minimumWitnessCount + ' 个并列见证。较贵方案只有在严格低于对方时才算翻转。', 'witness-lead'));
  if (!summary.witnessesComplete) host.append(element('p', '为控制浏览器内存，仅返回按穷举顺序找到的前 ' + summary.returnedWitnesses + ' 个见证；最小移动数与并列总数仍是完整精确计数。', 'witness-lead'));
  if (result.closestOneMove) {
    host.append(element('p', '只移动 1 项时最接近结论边界：A ' + money(result.closestOneMove.aCost) + ' · B ' + money(result.closestOneMove.bCost) + '；仍由 ' + summary.baselineWinner + ' 更便宜。'));
  }
  result.witnesses.forEach((schedule, index) => {
    const card = element('article', undefined, 'witness-card');
    const moved = schedule.movedTaskIds.map(id => model.tasks.find(task => task.id === id)?.label ?? id);
    card.append(element('span', String(index + 1).padStart(2, '0'), 'witness-number'), element('strong', '移动 ' + moved.join('、')));
    card.append(element('p', 'A ' + money(schedule.aCost) + ' · B ' + money(schedule.bCost) + ' · B−A ' + money(schedule.bCost - schedule.aCost)));
    const action = element('button', '载入此见证'); action.type = 'button'; action.dataset.replayIndex = String(index); action.disabled = dirty; action.addEventListener('click', () => replay(schedule)); card.append(action); host.append(card);
  });
}

function renderGrid() {
  const host = $('grid'); host.replaceChildren();
  const witness = selectedWitness ?? result.baseline;
  const rows = [
    { label: '费率 A · ¢/kWh', values: model.rates[0].centsPerKwh, kind: 'price-a' },
    { label: '费率 B · ¢/kWh', values: model.rates[1].centsPerKwh, kind: 'price-b' },
    { label: '当前负载 · W', values: result.baseline.loadW, kind: 'load-current' },
    { label: '见证负载 · W', values: witness.loadW, kind: 'load-witness' }
  ];
  rows.forEach(row => {
    const line = element('div', undefined, 'heatmap-row'); line.append(element('strong', row.label, 'heatmap-label'));
    const cells = element('div', undefined, 'heatmap-cells');
    row.values.forEach((value, slot) => { const cell = element('span', String(value), 'heat-cell ' + row.kind); cell.title = time(slot) + ' · ' + value; cell.setAttribute('aria-label', time(slot) + ' ' + row.label + ' ' + value); cells.append(cell); });
    line.append(cells); host.append(line);
  });
}

function renderResults() { $('result').replaceChildren(element('strong', '基准赢家：' + (result.summary.baselineWinner === 'equal' ? '平手' : '方案 ' + result.summary.baselineWinner))); $('result').append(element('p', '完整枚举 ' + result.summary.feasibleSchedules.toLocaleString('zh-CN') + ' 个合法排程；当前最大负载 ' + result.summary.maximumLoadW + ' / ' + result.model.powerCapW + ' W。')); renderComparison(); renderWitnesses(); renderGrid(); }

function download(name, value) { const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })); const link = element('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 500); }
function exportEvidence() { if (!result || dirty || worker || readPending) return; download('everone-rateflip-evidence.json', { format: 'everone-rateflip', schemaVersion: 1, model: result.model, result, limits: { maxTasks: 8, maxSchedules: 100000 } }); }

async function importModel(event) {
  const file = event.target.files?.[0]; if (!file) return;
  const id = ++revision; resetWorker(); readPending = true; updateReady(); warn('本机校验 JSON；当前模型和结果尚未替换…');
  try {
    if (file.size > 262144) throw new RangeError('模型 JSON 最大 256 KiB。');
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
    if (id !== revision) return;
    if (value?.format !== 'everone-rateflip' || value.schemaVersion !== 1) throw new TypeError('不是受支持的 Rateflip 模型 JSON。');
    const checked = analyzeTariffs(value.model);
    if (id !== revision) return;
    model = checked.model; result = checked; dirty = false; selectedWitness = checked.witnesses[0] ?? null; readPending = false;
    renderTasks(); renderResults(); updateReady(); warn('模型已完整校验并重新计算；文件中的旧结果未被信任。', 'success');
  } catch (error) { if (id === revision) { readPending = false; updateReady(); warn('导入失败：' + error.message + ' 当前模型与上次结果未被覆盖。', 'error'); } }
  finally { event.target.value = ''; }
}

for (const id of ['default-case', 'constrained-case', 'one-plan-case']) $(id).addEventListener('click', () => loadPreset(id));
$('total-slots').addEventListener('input', () => { dirtyDraft(); renderRates(true); });
$('power-cap').addEventListener('input', dirtyDraft);
$('tasks').addEventListener('input', dirtyDraft);
$('analyze').addEventListener('click', runAnalysis);
$('export-json').addEventListener('click', exportEvidence);
$('import-file').addEventListener('change', importModel);
loadPreset('default-case');
runAnalysis();
