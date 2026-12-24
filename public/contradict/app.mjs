import { analyzeConstraints, validateModel } from './engine.mjs';

const $ = id => document.getElementById(id);
const maxVariables = 12;
const maxConstraints = 12;
const labels = { fixed: '固定', atLeast: '至少', atMost: '至多', exactly: '恰好', implies: '如果…那么…', notBoth: '不能同时' };
function variableLabel(index) { return model.variables[index]?.label ?? '未知变量'; }
function clone(value) { return structuredClone(value); }
function node(tag, value, className = '') { const item = document.createElement(tag); item.textContent = String(value); if (className) item.className = className; return item; }
function option(value, label, selected) { const item = node('option', label); item.value = String(value); item.selected = value === selected; return item; }
function setStatus(message, kind = '') { $('status').textContent = message; $('status').className = 'status ' + kind; }
function ready() { return Boolean(result && !dirty && !worker); }
function modelFrom(preset) { return validateModel(clone(preset)); }
const presetModels = {
  unsat: { variables: [{ id: 0, label: '甲' }, { id: 1, label: '乙' }, { id: 2, label: '丙' }], constraints: [{ id: 0, label: '甲乙最多一人', kind: 'atMost', variables: [0, 1], count: 1 }, { id: 1, label: '甲必须在场', kind: 'fixed', variable: 0, value: true }, { id: 2, label: '乙必须在场', kind: 'fixed', variable: 1, value: true }, { id: 3, label: '丙不能在场', kind: 'fixed', variable: 2, value: false }] },
  sat: { variables: [{ id: 0, label: '甲' }, { id: 1, label: '乙' }, { id: 2, label: '丙' }], constraints: [{ id: 0, label: '甲必须在场', kind: 'fixed', variable: 0, value: true }, { id: 1, label: '丙不能在场', kind: 'fixed', variable: 2, value: false }] }
};
let model = modelFrom(presetModels.unsat);
let result = null;
let dirty = true;
let revision = 0;
let worker = null;
let undoModel = null;

function saveUndo() { undoModel = clone(model); }
function updateActions() { const active = ready(); $('compute').disabled = Boolean(worker); $('add-variable').disabled = worker || model.variables.length >= maxVariables; $('add-constraint').disabled = worker || model.constraints.length >= maxConstraints; $('undo').disabled = !undoModel || Boolean(worker); $('export-model').disabled = !active; $('export-evidence').disabled = !active; $('results').classList.toggle('stale', dirty); }
function markDirty(message, preserveUndo = true) { revision += 1; if (worker) worker.terminate(); worker = null; result = null; dirty = true; if (!preserveUndo) undoModel = null; render(); updateActions(); setStatus(message + ' 当前结果已过期；重新计算后才能导出。', 'warn'); }
function selectForVariable(current, onChange, includeBlank = false) { const select = document.createElement('select'); select.setAttribute('aria-label', '变量'); if (includeBlank) select.append(option('', '选择', '')); model.variables.forEach(entry => select.append(option(entry.id, entry.label, current))); select.addEventListener('change', event => onChange(Number(event.target.value))); return select; }
function updateConstraint(id, changes) { saveUndo(); model.constraints[id] = { ...model.constraints[id], ...changes }; model = validateModel(model); markDirty('约束已修改。'); }
function renderVariables() {
  const host = $('variables'); host.replaceChildren();
  model.variables.forEach((variable, index) => { const label = document.createElement('label'); label.textContent = 'V' + index; const input = document.createElement('input'); input.name = 'variable-' + index; input.value = variable.label; input.maxLength = 50; input.setAttribute('aria-label', '变量 V' + index + ' 名称'); input.addEventListener('change', event => { if (event.target.value === variable.label) return; saveUndo(); model.variables[index].label = event.target.value.trim() || 'V' + index; markDirty('变量名称已改变。'); }); label.append(input); host.append(label); });
  $('add-variable').disabled = Boolean(worker) || model.variables.length >= maxVariables;
}
function renderConstraintCard(constraint) {
  const card = document.createElement('article'); card.className = 'constraint-card'; const content = document.createElement('div');
  const label = document.createElement('input'); label.className = 'constraint-label'; label.value = constraint.label; label.maxLength = 100; label.setAttribute('aria-label', '约束 ' + (constraint.id + 1) + ' 名称'); label.addEventListener('change', event => { if (event.target.value.trim() === constraint.label) return; updateConstraint(constraint.id, { label: event.target.value.trim() || '约束 ' + (constraint.id + 1) }); }); content.append(label);
  const control = document.createElement('div'); control.className = 'constraint-control'; control.append(node('span', labels[constraint.kind]));
  if (constraint.kind === 'fixed') {
    control.append(selectForVariable(constraint.variable, variable => updateConstraint(constraint.id, { variable })));
    const value = document.createElement('select'); value.setAttribute('aria-label', '固定值'); value.append(option(true, '真', constraint.value), option(false, '假', constraint.value)); value.addEventListener('change', event => updateConstraint(constraint.id, { value: event.target.value === 'true' })); control.append(value);
  } else if (constraint.kind === 'implies') {
    control.append(selectForVariable(constraint.ifVariable, ifVariable => updateConstraint(constraint.id, { ifVariable })), node('span', '推出'), selectForVariable(constraint.thenVariable, thenVariable => updateConstraint(constraint.id, { thenVariable })));
  } else if (constraint.kind === 'notBoth') {
    control.append(selectForVariable(constraint.first, first => updateConstraint(constraint.id, { first })), node('span', '与'), selectForVariable(constraint.second, second => updateConstraint(constraint.id, { second })));
  } else {
    control.append(node('span', '变量集合 ' + constraint.variables.map(variable => variableLabel(variable)).join('、')));
    const count = document.createElement('select'); count.setAttribute('aria-label', '计数阈值');
    constraint.variables.forEach((_variable, value) => count.append(option(value, String(value), constraint.count)));
    count.append(option(constraint.variables.length, String(constraint.variables.length), constraint.count));
    count.addEventListener('change', event => updateConstraint(constraint.id, { count: Number(event.target.value) })); control.append(count);
  }
  content.append(control); const remove = node('button', '撤销此条件', 'remove'); remove.type = 'button'; remove.addEventListener('click', () => { saveUndo(); model.constraints = model.constraints.filter((_entry, index) => index !== constraint.id).map((entry, index) => ({ ...entry, id: index })); markDirty('已移除条件。'); }); card.append(content, remove); return card;
}
function renderConstraints() { const host = $('constraints'); host.replaceChildren(); model.constraints.forEach(constraint => host.append(renderConstraintCard(constraint))); }
function render() { renderVariables(); renderConstraints(); }
function describeAssignment(assignment) { return model.variables.map((variable, index) => variable.label + '=' + (assignment[index] ? '真' : '假')).join(' · '); }
function renderWorlds() {
  const worlds = result.solutions; $('solution-count').textContent = worlds.length.toLocaleString('zh-CN'); $('constraint-count').textContent = model.constraints.length;
  $('world-summary').textContent = worlds.length ? '存在 ' + worlds.length.toLocaleString('zh-CN') + ' 个与当前全部条件相容的布尔赋值；不是在这些世界之间替你做选择。' : '没有任何赋值能同时满足全部条件。以下冲突核心与修复集合仍保留各自的原始条件名称。';
  $('forced').replaceChildren(); result.forced.forEach((value, index) => { if (value === null) return; $('forced').append(node('span', model.variables[index].label + ' 在所有可行世界中都为' + (value ? '真' : '假'))); });
  $('world-head').replaceChildren(); $('world-body').replaceChildren();
  if (!worlds.length) { $('world-note').textContent = ''; return; }
  const header = document.createElement('tr'); header.append(node('th', '世界')); model.variables.forEach(variable => header.append(node('th', variable.label))); $('world-head').append(header);
  const limit = 64; worlds.slice(0, limit).forEach((assignment, index) => { const row = document.createElement('tr'); row.append(node('th', 'W' + (index + 1))); assignment.forEach(value => row.append(node('td', value ? '真' : '假', value ? 'truth' : 'falsehood'))); $('world-body').append(row); });
  $('world-note').textContent = worlds.length > limit ? '完整证据含 ' + worlds.length + ' 个世界；表格仅显示前 ' + limit + ' 行，导出的证词 JSON 保留全部赋值。' : '表格列出全部可行世界；下载的 JSON 同样保留完整赋值。';
}
function renderProofList(host, entries, minimumSize, noun) {
  host.replaceChildren(); entries.forEach(entry => { const card = document.createElement('article'); card.className = 'proof-card' + (entry.indices?.length === minimumSize || entry.removed?.length === minimumSize ? ' minimum' : ''); const ids = entry.indices ?? entry.removed; const heading = (ids.length === minimumSize ? '最小基数 ' : '包含极小 ') + noun + '：' + ids.map(index => model.constraints[index].label).join(' + '); card.append(node('strong', heading)); card.append(node('span', ids.length + ' 条条件')); host.append(card); });
}
function renderConflicts() {
  if (result.status === 'satisfiable') { $('minimality').textContent = '当前模型可行'; $('conflict-summary').textContent = '当前约束存在共同满足的世界，不定义冲突核心或修复集；增加或改动条件后可以重新检查。'; $('cores').replaceChildren(node('p', '可行模型没有冲突核心。', 'hint')); $('repairs').replaceChildren(node('p', '可行模型不需要撤销约束来恢复可行。', 'hint')); return; }
  const minimumCores = result.cores.filter(core => core.indices.length === result.minimumCoreSize).length; const minimumRepairs = result.repairs.filter(repair => repair.removed.length === result.minimumRepairSize).length;
  $('minimality').textContent = '包含极小；另标最小基数';
  $('conflict-summary').textContent = '有 ' + result.cores.length + ' 个包含极小冲突核心；最小基数为 ' + result.minimumCoreSize + ' 条，共 ' + minimumCores + ' 个。还有 ' + result.repairs.length + ' 个包含极小修复集；最小撤销数为 ' + result.minimumRepairSize + ' 条，共 ' + minimumRepairs + ' 个。两种“极小”不保证基数唯一。';
  renderProofList($('cores'), result.cores, result.minimumCoreSize, '核心'); renderProofList($('repairs'), result.repairs, result.minimumRepairSize, '撤销');
}
function solve(nextModel = null) {
  const token = ++revision; if (worker) worker.terminate(); const task = new Worker('./worker.mjs', { type: 'module' }); worker = task; updateActions(); setStatus(nextModel ? '模型已完整校验；正在枚举赋值与冲突证词…' : '正在枚举布尔世界，并计算全部包含极小冲突与修复集合…');
  task.onmessage = ({ data }) => { if (token !== revision || data.id !== token) return; task.terminate(); worker = null; if (data.error) { updateActions(); setStatus('计算失败，当前有效条件未被替换：' + data.error, 'error'); return; } if (nextModel) { model = nextModel; undoModel = null; render(); } result = data.result; dirty = false; renderEvidence(); updateActions(); setStatus(result.status === 'satisfiable' ? '已完成。找到 ' + result.solutions.length + ' 个兼容世界。' : '已完成。无解；找到 ' + result.cores.length + ' 个包含极小冲突核心与 ' + result.repairs.length + ' 个包含极小修复集。'); };
  task.onerror = event => { if (token !== revision) return; task.terminate(); worker = null; updateActions(); setStatus('计算中断；当前条件未被替换：' + event.message, 'error'); };
  task.postMessage({ id: token, model: nextModel || model });
}
function addConstraint() {
  const kind = $('new-kind').value; const id = model.constraints.length; const all = model.variables.map(variable => variable.id); let constraint;
  if (kind === 'fixed') constraint = { id, label: variableLabel(0) + '必须为真', kind, variable: 0, value: true };
  else if (kind === 'implies') constraint = { id, label: variableLabel(0) + '推出' + variableLabel(Math.min(1, all.length - 1)), kind, ifVariable: 0, thenVariable: Math.min(1, all.length - 1) };
  else if (kind === 'notBoth') constraint = { id, label: '两项不能同时为真', kind, first: 0, second: Math.min(1, all.length - 1) };
  else constraint = { id, label: labels[kind] + '项为真', kind, variables: all, count: Math.floor(all.length / 2) };
  saveUndo(); model = validateModel({ ...model, constraints: [...model.constraints, constraint] }); markDirty('已添加约束。');
}
$('compute').addEventListener('click', () => solve());
$('add-variable').addEventListener('click', () => { if (model.variables.length >= maxVariables) return; const label = $('new-variable').value.trim(); if (!label) { setStatus('请给新变量取一个非空名称。', 'error'); return; } saveUndo(); model = validateModel({ ...model, variables: [...model.variables, { id: model.variables.length, label }] }); $('new-variable').value = ''; markDirty('已添加变量。'); });
$('add-constraint').addEventListener('click', addConstraint);
$('undo').addEventListener('click', () => { if (!undoModel || worker) return; const previous = undoModel; undoModel = null; model = validateModel(previous); solve(model); });
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => { saveUndo(); model = modelFrom(presetModels[button.dataset.preset]); markDirty('已载入合成案例。'); }));
function download(name, content, type) { const url = URL.createObjectURL(new Blob([content], { type })); const link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 500); }
$('export-model').addEventListener('click', () => { if (ready()) download('everone-contradict.json', JSON.stringify({ format: 'everone-contradict', schemaVersion: 1, model }, null, 2), 'application/json'); });
$('export-evidence').addEventListener('click', () => { if (ready()) download('everone-contradict-evidence.json', JSON.stringify({ format: 'everone-contradict-evidence', schemaVersion: 1, model, result, boundary: 'complete Boolean assignments; explicit constraint records; inclusion-minimal MUS/MCS and their minimum cardinalities' }, null, 2), 'application/json'); });
$('import-file').addEventListener('change', async event => { const file = event.target.files?.[0]; if (!file) return; try { if (file.size > 65536) throw new RangeError('文件不能超过 64 KiB。'); const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())); if (!value || value.format !== 'everone-contradict' || value.schemaVersion !== 1) throw new TypeError('不是支持的矛盾模型 JSON。'); const imported = validateModel(value.model); solve(imported); } catch (error) { setStatus('导入失败：' + error.message + ' 当前条件与结果未被覆盖。', 'error'); } finally { event.target.value = ''; } });

function renderEvidence() { $('results').hidden = false; renderWorlds(); renderConflicts(); }
render(); solve();
