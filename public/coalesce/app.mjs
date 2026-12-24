import { analyzeAutomaton } from './engine.mjs';

const $ = id => document.getElementById(id);
const initial = {
  states: [0, 1, 2, 3].map(id => ({ id: String(id), label: String(id) })),
  alphabet: [{ id: 'a', label: 'a' }, { id: 'b', label: 'b' }],
  transitions: [
    ['0', 'a', '1'], ['1', 'a', '1'], ['2', 'a', '2'], ['3', 'a', '3'],
    ['0', 'b', '1'], ['1', 'b', '2'], ['2', 'b', '3'], ['3', 'b', '0']
  ].map(([stateId, symbolId, nextStateId]) => ({ stateId, symbolId, nextStateId }))
};
const unsync = {
  states: [{ id: 'left', label: '左' }, { id: 'right', label: '右' }],
  alphabet: [{ id: 'stay', label: '留' }, { id: 'swap', label: '换' }],
  transitions: [
    { stateId: 'left', symbolId: 'stay', nextStateId: 'left' }, { stateId: 'right', symbolId: 'stay', nextStateId: 'right' },
    { stateId: 'left', symbolId: 'swap', nextStateId: 'right' }, { stateId: 'right', symbolId: 'swap', nextStateId: 'left' }
  ]
};
let model = structuredClone(initial);
let result = null;
let runSet = [];
let runWord = [];
let worker = null;
let revision = 0;
let dirty = true;

function clear(host) { host.replaceChildren(); }
function text(tag, value, className = '') { const node = document.createElement(tag); node.textContent = String(value ?? ''); if (className) node.className = className; return node; }
function button(label, handler, className = '') { const node = document.createElement('button'); node.type = 'button'; node.textContent = label; if (className) node.className = className; node.addEventListener('click', handler); return node; }
function setStatus(message, kind = '') { $('status').textContent = message; $('status').className = kind; }
function clone(value) { return structuredClone(value); }

function validDraft() {
  return { states: model.states.map((entry, index) => ({ ...entry, label: document.querySelector('[data-state-label="' + index + '"]').value })), alphabet: model.alphabet.map((entry, index) => ({ ...entry, label: document.querySelector('[data-symbol-label="' + index + '"]').value })), transitions: model.transitions.map(entry => ({ ...entry })) };
}

function renderEditor() {
  const stateHost = $('state-rows'); clear(stateHost);
  model.states.forEach((entry, index) => { const row = document.createElement('div'); row.className = 'editor-row'; const input = document.createElement('input'); input.id = 'state-label-' + index; input.dataset.stateLabel = String(index); input.value = entry.label; input.maxLength = 40; input.setAttribute('aria-label', '状态 ' + entry.id + ' 名称'); input.addEventListener('input', markDirty); row.append(text('span', entry.id, 'code-chip'), input); stateHost.append(row); });
  const alphabetHost = $('alphabet-rows'); clear(alphabetHost);
  model.alphabet.forEach((entry, index) => { const row = document.createElement('div'); row.className = 'editor-row'; const input = document.createElement('input'); input.id = 'symbol-label-' + index; input.dataset.symbolLabel = String(index); input.value = entry.label; input.maxLength = 20; input.setAttribute('aria-label', '符号 ' + entry.id + ' 名称'); input.addEventListener('input', markDirty); row.append(text('span', entry.id, 'code-chip symbol-chip'), input); alphabetHost.append(row); });
  const tableHost = $('transition-table'); clear(tableHost); const table = document.createElement('table'); table.className = 'data-table'; const head = document.createElement('tr'); head.append(text('th', '状态')); model.alphabet.forEach(symbol => head.append(text('th', symbol.label + ' →'))); table.createTHead().append(head); const body = table.createTBody();
  model.states.forEach(state => { const tr = document.createElement('tr'); tr.append(text('th', state.label + ' [' + state.id + ']')); model.alphabet.forEach(symbol => { const select = document.createElement('select'); select.id = 'transition-' + state.id + '-' + symbol.id; select.name = select.id; select.dataset.state = state.id; select.dataset.symbol = symbol.id; select.setAttribute('aria-label', state.label + ' 读入 ' + symbol.label); model.states.forEach(target => { const option = document.createElement('option'); option.value = target.id; option.textContent = target.label; option.selected = model.transitions.find(entry => entry.stateId === state.id && entry.symbolId === symbol.id)?.nextStateId === target.id; select.append(option); }); select.addEventListener('change', event => { const entry = model.transitions.find(item => item.stateId === state.id && item.symbolId === symbol.id); entry.nextStateId = event.target.value; markDirty(); }); const td = document.createElement('td'); td.append(select); tr.append(td); }); body.append(tr); }); tableHost.append(table);
}

function markDirty() { revision += 1; if (worker) worker.terminate(); worker = null; dirty = true; runSet = model.states.map(entry => entry.id); runWord = []; renderCloud(); updateActions(); setStatus(result ? '模型草稿已改变；下方旧证明已标为过期，导出关闭，重新求解后才更新。' : '模型草稿已改变；请重新求解。', 'warn'); }
function load(next, message) { model = clone(next); renderEditor(); markDirty(); setStatus(message, 'warn'); }
function updateActions() { const ready = Boolean(result && !dirty && !worker); $('find-word').disabled = !model.states.length || Boolean(worker); $('run-step').disabled = !runSet.length || Boolean(worker); $('reset-run').disabled = Boolean(worker); $('export-model').disabled = !ready; $('export-evidence').disabled = !ready; $('word-display').textContent = runWord.length ? runWord.join(' · ') : '尚未施加符号'; $('cloud-count').textContent = String(new Set(runSet).size); $('model-editor').dataset.stale = String(dirty); $('sync-result').classList.toggle('stale', dirty && result !== null); }

function renderStepper() {
  const select = $('step-symbol');
  select.replaceChildren();
  model.alphabet.forEach(symbol => { const option = document.createElement('option'); option.value = symbol.id; option.textContent = symbol.label; select.append(option); });
}

function transition(stateId, symbolId) { return model.transitions.find(entry => entry.stateId === stateId && entry.symbolId === symbolId).nextStateId; }
function step(symbolId) { runSet = runSet.map(stateId => transition(stateId, symbolId)); runWord.push(model.alphabet.find(symbol => symbol.id === symbolId).label); renderCloud(); updateActions(); setStatus('已施加 ' + runWord.at(-1) + '；不同起点现在落在 ' + new Set(runSet).size + ' 个状态。'); }
function renderCloud() { const host = $('cloud'); clear(host); const unique = [...new Set(runSet)]; unique.forEach(stateId => { const state = model.states.find(entry => entry.id === stateId); const card = document.createElement('span'); card.className = 'cloud-pill'; card.textContent = state?.label ?? stateId; host.append(card); }); }
function stateLabel(id) { return model.states.find(entry => entry.id === id)?.label ?? id; }
function symbolLabel(id) { return model.alphabet.find(entry => entry.id === id)?.label ?? id; }
function resetRun() { runSet = model.states.map(entry => entry.id); runWord = []; renderCloud(); updateActions(); setStatus('已回到未知起点：每个状态都可能是起点。'); }
function runShortest() { const currentRevision = ++revision; if (worker) worker.terminate(); worker = new Worker('./worker.mjs', { type: 'module' }); updateActions(); setStatus('正在搜索幂集与状态对；这不是深度超时判断…'); worker.onmessage = ({ data }) => { if (currentRevision !== revision) return; worker.terminate(); worker = null; if (data.error) { setStatus('未应用：' + data.error, 'bad'); updateActions(); return; } result = data.result; dirty = false; renderEvidence(); resetRun(); updateActions(); setStatus(result.shortest.found ? '找到最短收束词：' + result.shortest.word.join('') + '（' + result.shortest.steps + ' 步）。' : '没有收束词；右侧状态对给出结构性反证。', result.shortest.found ? 'good' : 'warn'); }; worker.postMessage({ id: currentRevision, model: clone(validDraft()) }); }

function renderEvidence() { const word = $('word-display'); word.textContent = result.shortest.found ? result.shortest.word.map(symbolLabel).join(' · ') : '没有收束词'; $('sync-result').replaceChildren(text('h3', result.shortest.found ? '可以收束' : '无法收束')); $('sync-result').append(text('p', result.shortest.found ? '最短词长度 ' + result.shortest.steps + '；从每个起点回放都会到达同一个状态。' : '这不是“搜到某一步还没找到”。存在一对状态，无论施加什么词都不会合并。')); const proof = $('proof'); clear(proof); if (result.shortest.found) { result.shortest.sets.forEach((set, index) => proof.append(text('div', (index === 0 ? '起点' : '读入 ' + symbolLabel(result.shortest.word[index - 1])) + '：{' + set.map(stateLabel).join(', ') + '}', 'proof-step'))); } else { proof.append(text('p', '阻塞状态对：' + result.pairWitness.states.map(stateLabel).join(' / '), 'proof-title')); proof.append(text('p', '从该对可达的状态对都不在对角线；任意词只能在这组非合并区域内移动。', 'proof-copy')); result.pairWitness.reachablePairs.forEach(entry => proof.append(text('div', '{' + entry.pair.map(stateLabel).join(', ') + '} ← ' + entry.reachedBy.map(symbolLabel).join(''), 'proof-step'))); } }

function download(name, data, type) { const url = URL.createObjectURL(new Blob([data], { type })); const link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 500); }
function exportModel() { if (!result || dirty) return; download('everone-coalesce-model.json', JSON.stringify({ format: 'everone-coalesce', schemaVersion: 1, model: validDraft() }, null, 2), 'application/json'); }
function exportEvidence() { if (!result || dirty) return; download('everone-coalesce-evidence.json', JSON.stringify({ format: 'everone-coalesce-evidence', schemaVersion: 1, model: validDraft(), result, boundary: 'complete deterministic automaton; no acceptance semantics' }, null, 2), 'application/json'); }
function addState() { if (model.states.length >= 8) return; const id = 'q' + model.states.length; model.states.push({ id, label: id }); model.alphabet.forEach(symbol => model.transitions.push({ stateId: id, symbolId: symbol.id, nextStateId: id })); renderEditor(); renderStepper(); markDirty(); }
function addSymbol() { if (model.alphabet.length >= 3) return; const id = 's' + model.alphabet.length; model.alphabet.push({ id, label: id }); model.states.forEach(state => model.transitions.push({ stateId: state.id, symbolId: id, nextStateId: state.id })); renderEditor(); markDirty(); }

$('load-sync').addEventListener('click', () => { load(initial, '已载入可收束合成案例；坐标和标签不参与数学。'); renderStepper(); });
$('load-unsync').addEventListener('click', () => { load(unsync, '已载入不可收束合成案例；两个动作都是双射。'); renderStepper(); });
$('add-state').addEventListener('click', () => { addState(); renderStepper(); }); $('add-symbol').addEventListener('click', () => { addSymbol(); renderStepper(); }); $('find-word').addEventListener('click', runShortest); $('reset-run').addEventListener('click', resetRun); $('export-model').addEventListener('click', exportModel); $('export-evidence').addEventListener('click', exportEvidence); $('run-step').addEventListener('click', () => step($('step-symbol').value));
document.getElementById('import-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  const token = ++revision;
  if (worker) worker.terminate();
  worker = null;
  updateActions();
  setStatus('正在读取并校验唯一选中的模型文件…');
  try {
    if (file.size > 65536) throw new RangeError('JSON 文件最大 64 KiB。');
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
    if (token !== revision) return;
    if (value?.format !== 'everone-coalesce' || value.schemaVersion !== 1) throw new TypeError('不是支持的收束模型 JSON。');
    const analysis = analyzeAutomaton(value.model);
    if (token !== revision) return;
    model = clone(analysis.model);
    result = analysis;
    dirty = false;
    renderEditor(); renderStepper(); renderEvidence(); resetRun(); updateActions();
    setStatus('模型通过完整结构校验并已复算；导入文件中的旧结果未被信任。', 'good');
  } catch (error) {
    if (token === revision) { updateActions(); setStatus('导入失败：' + error.message + ' 当前模型与上次结果未被覆盖。', 'bad'); }
  } finally { event.target.value = ''; }
});
document.querySelectorAll('[data-symbol-step]').forEach(button => button.addEventListener('click', () => step(button.dataset.symbolStep)));
renderEditor(); renderStepper(); resetRun(); runShortest();
