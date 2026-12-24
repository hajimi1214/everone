import { analyzeSelection, validateModel, validateProject } from './engine.mjs';

const $ = id => document.getElementById(id);
const presets = {
  diamond: { nodeCount: 4, edges: [[0, 1], [0, 2], [1, 3], [2, 3], [1, 2]], source: 0, sink: 3, maxFaults: 1 },
  double: { nodeCount: 4, edges: [[0, 1], [0, 2], [1, 3], [2, 3], [1, 2]], source: 0, sink: 3, maxFaults: 2 },
  ladder: { nodeCount: 5, edges: [[0, 1], [0, 2], [1, 2], [1, 3], [2, 4], [3, 4], [3, 2]], source: 0, sink: 4, maxFaults: 1 }
};
let model = validateModel(presets.diamond);
let result = null;
let selectedIndices = [];
let selectedAnalysis = null;
let dirty = true;
let revision = 0;
let worker = null;
let importSerial = 0;

function clone(value) { return structuredClone(value); }
function edgeKey(edge) { return edge[0] < edge[1] ? edge.join(':') : [edge[1], edge[0]].join(':'); }
function edgeText(edge, value = model) { return value.edges[edge].join('—'); }
function pathText(path) { return path.join(' → '); }
function setStatus(message, kind = '') { $('status').textContent = message; $('status').className = 'status ' + kind; }
function ready() { return Boolean(result && !dirty && !worker); }
function choices(select, values, current) { select.replaceChildren(...values.map(item => { const option = document.createElement('option'); option.value = item.value; option.textContent = item.label; option.selected = item.value === current; return option; })); }
function renderFields() { choices($('source'), Array.from({ length: model.nodeCount }, (_, index) => ({ value: index, label: '点 ' + index })), model.source); choices($('sink'), Array.from({ length: model.nodeCount }, (_, index) => ({ value: index, label: '点 ' + index })), model.sink); $('max-faults').value = String(model.maxFaults); }
function renderMatrix() {
  const table = document.createElement('table'); table.className = 'matrix-table'; const header = document.createElement('tr'); header.append(Object.assign(document.createElement('th'), { textContent: '↔' }));
  for (let index = 0; index < model.nodeCount; index += 1) header.append(Object.assign(document.createElement('th'), { textContent: String(index) })); table.createTHead().append(header);
  const body = table.createTBody(); const edges = new Set(model.edges.map(edgeKey));
  for (let first = 0; first < model.nodeCount; first += 1) { const row = document.createElement('tr'); row.append(Object.assign(document.createElement('th'), { textContent: String(first) })); for (let second = 0; second < model.nodeCount; second += 1) { const cell = document.createElement('td'); if (first < second) { const input = document.createElement('input'); input.type = 'checkbox'; input.checked = edges.has(first + ':' + second); input.setAttribute('aria-label', '点 ' + first + ' 与点 ' + second + ' 之间有边'); input.addEventListener('change', () => { const next = new Set(model.edges.map(edgeKey)); const key = first + ':' + second; if (next.has(key)) next.delete(key); else next.add(key); model = validateModel({ ...model, edges: [...next].map(keyValue => keyValue.split(':').map(Number)) }); selectedIndices = []; markDirty('线路已改变。'); }); cell.append(input); } else { cell.className = 'mirror'; cell.textContent = first === second ? '—' : edges.has(second + ':' + first) ? '●' : '·'; } row.append(cell); } body.append(row); }
  $('matrix').replaceChildren(table);
}
function positions() { const radius = 125; return Array.from({ length: model.nodeCount }, (_, index) => { const angle = -Math.PI / 2 + index * 2 * Math.PI / model.nodeCount; return { x: 320 + radius * Math.cos(angle), y: 180 + radius * Math.sin(angle) }; }); }
function drawGraph() {
  const host = $('graph'); host.replaceChildren(); const points = positions(); const selectedPaths = selectedAnalysis?.selected.paths || [];
  model.edges.forEach((edge, edgeIndex) => { const line = document.createElementNS('http://www.w3.org/2000/svg', 'line'); line.setAttribute('x1', points[edge[0]].x); line.setAttribute('y1', points[edge[0]].y); line.setAttribute('x2', points[edge[1]].x); line.setAttribute('y2', points[edge[1]].y); line.setAttribute('class', 'graph-edge' + (selectedPaths.some(path => path.slice(0, -1).some((node, index) => edgeKey([node, path[index + 1]]) === edgeKey(model.edges[edgeIndex]))) ? ' selected' : '')); host.append(line); });
  points.forEach((point, index) => { const group = document.createElementNS('http://www.w3.org/2000/svg', 'g'); group.setAttribute('class', 'graph-node' + (index === model.source || index === model.sink ? ' term' : '')); group.setAttribute('transform', 'translate(' + point.x + ' ' + point.y + ')'); const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); circle.setAttribute('r', '21'); group.append(circle); const text = document.createElementNS('http://www.w3.org/2000/svg', 'text'); text.textContent = String(index); group.append(text); host.append(group); });
}
function hypothesisLabel(id) { if (id === 'clear') return '无故障'; return '故障 ' + id.split(',').map(index => edgeText(Number(index))).join(' + '); }
function renderPaths() {
  $('path-count').textContent = result && !dirty ? result.paths.length + ' 条候选' : '';
  const host = $('path-list'); host.replaceChildren();
  if (!result || dirty) return;
  result.paths.forEach((path, index) => {
    const label = document.createElement('label'); label.className = 'path-option';
    const input = document.createElement('input'); input.type = 'checkbox';
    input.disabled = !ready(); input.checked = selectedIndices.includes(index);
    input.addEventListener('change', event => {
      selectedIndices = event.target.checked ? [...selectedIndices, index] : selectedIndices.filter(value => value !== index);
      updateSelected();
    });
    label.append(input, document.createTextNode('P' + (index + 1) + '　' + pathText(path.nodes))); host.append(label);
  });
}
function renderGroups() { const analysis = selectedAnalysis || result; if (!analysis) return; const groups = analysis.selected.groups; $('groups').replaceChildren(); groups.forEach(group => { const item = document.createElement('div'); item.className = 'group' + (group.hypotheses.length > 1 ? ' unresolved' : ''); const strong = document.createElement('strong'); strong.textContent = group.signature || '（无输出）'; const span = document.createElement('span'); span.textContent = group.hypotheses.map(hypothesisLabel).join('　/　'); item.append(strong, span); $('groups').append(item); }); $('selection-summary').textContent = analysis.selected.distinguishable ? '当前 ' + selectedIndices.length + ' 条探路已经让每个故障假设拥有独立签名。' : '当前 ' + selectedIndices.length + ' 条探路留下 ' + groups.filter(group => group.hypotheses.length > 1).length + ' 个未区分组；签名相同的故障不能仅靠这些回答分开。'; }
function renderResults() {
  if (!result) return;
  $('results').hidden = false; $('hypothesis-count').textContent = result.hypotheses.length;
  $('available-paths').textContent = result.paths.length; $('selected-tests').textContent = selectedIndices.length;
  renderGroups();
  const minimum = result.minimum;
  if (minimum.status === 'found') $('design-summary').textContent = '至少需要 ' + minimum.minimumTests + ' 条路径。完整检查更少的候选均未区分全部假设；最小层共有 ' + minimum.count + ' 组方案，展示其中 ' + minimum.witnesses.length + ' 组。';
  else if (minimum.status === 'observationally-impossible') $('design-summary').textContent = '不是“还没搜到”：即使测完全部路径，也存在输出始终相同的不同故障。下方给出观测反例。';
  else if (minimum.status === 'search-limit') $('design-summary').textContent = '已完整检查至 ' + minimum.levels.at(-1).tests + ' 条路径；下一层 ' + minimum.nextLevel.candidates.toLocaleString('zh-CN') + ' 个组合会超过预算，未开始。不能据此声称无解。';
  else $('design-summary').textContent = '至多 ' + minimum.maxTests + ' 条路径内没有找到方案；全路径可区分，仍可能需要更多路径。';
  $('information-bound').textContent = '每条仅有二值回答，' + result.hypotheses.length + ' 种假设至少需要 ⌈log₂ ' + result.hypotheses.length + '⌉ = ' + minimum.informationLowerBound + ' 条路径。这只是信息量下界，不保证拓扑能达到。';
  $('levels').replaceChildren();
  minimum.levels.forEach(level => {
    const row = document.createElement('tr'); if (level.distinguishable) row.className = 'success-row';
    [level.tests, level.candidates, level.distinguishable].forEach(value => { const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell); });
    $('levels').append(row);
  });
  $('search-note').textContent = '完整检查路径子集 ' + minimum.searchedCandidates.toLocaleString('zh-CN') + ' 个 / 预算 ' + minimum.maxCandidates.toLocaleString('zh-CN') + ' 个；全路径签名预检单独计算，不冒充子集搜索。';
  $('witness-panel').hidden = minimum.status !== 'found';
  choices($('witness'), minimum.witnesses.map((entry, index) => ({ value: index, label: (index + 1) + ' / ' + minimum.count + ' · ' + entry.pathIndices.map(pathIndex => 'P' + (pathIndex + 1)).join(' + ') })), 0);
  renderWitness(); renderFullObservation(); renderSelectionOrder();
}
function renderSelectionOrder() {
  $('selected-order').textContent = selectedIndices.length ? '输出顺序：' + selectedIndices.map(index => 'P' + (index + 1)).join(' → ') + '；0 = 通，1 = 不通。每条路径只贡献一位。' : '尚未选择探路；没有测量就没有输出位。';
  $('drawing-label').textContent = selectedIndices.length ? '已选 ' + selectedIndices.length + ' 条；每条仅 1 bit' : '未选择探路';
}
function renderFullObservation() {
  const makeText = (tag, value) => { const element = document.createElement(tag); element.textContent = value; return element; };
  $('full-paths').replaceChildren(...result.paths.map((path, index) => makeText('p', 'P' + (index + 1) + '：' + pathText(path.nodes))));
  const header = document.createElement('tr'); header.append(makeText('th', '故障假设'));
  result.paths.forEach((_path, index) => header.append(makeText('th', 'P' + (index + 1))));
  $('observation-head').replaceChildren(header); $('observation-body').replaceChildren();
  const signatures = new Map();
  result.fullObservation.groups.forEach(group => group.hypotheses.forEach(id => signatures.set(id, group.signature)));
  result.hypotheses.forEach(item => {
    const row = document.createElement('tr'); const heading = makeText('th', hypothesisLabel(item.id)); heading.scope = 'row'; row.append(heading);
    [...signatures.get(item.id)].forEach(bit => row.append(makeText('td', bit)));
    $('observation-body').append(row);
  });
  const obstruction = result.minimum.obstruction; $('obstruction').hidden = !obstruction;
  if (!obstruction) return;
  $('obstruction-pair').textContent = hypothesisLabel(obstruction.hypothesisIds[0]) + '　≠　' + hypothesisLabel(obstruction.hypothesisIds[1]);
  $('obstruction-answer').textContent = result.paths.length
    ? '两种不同故障在全部 ' + result.paths.length + ' 条允许路径上都给出 ' + obstruction.signature + '。任取子集只会删去相同的位；增加测试顺序或重复这些路径也无法区分它们。'
    : '没有入口—出口路径，两种不同假设都只能给出空输出。没有观测能区分它们。';
}
function renderWitness() { if (!result || result.minimum.status !== 'found') return; const witness = result.minimum.witnesses[Number($('witness').value || 0)]; $('witness-description').textContent = witness.paths.map((path, index) => '探路 ' + (index + 1) + '：' + pathText(path)).join('\n'); }
function updateActions() { const active = ready(); $('solve').disabled = Boolean(worker); $('export-model').disabled = !active; $('export-evidence').disabled = !active; $('adopt').disabled = !active || result.minimum.status !== 'found'; $('witness').disabled = !active; $('all-paths').disabled = !active; $('no-paths').disabled = !active; $('results').classList.toggle('stale', dirty); }
function markDirty(message) { revision += 1; importSerial += 1; if (worker) worker.terminate(); worker = null; dirty = true; selectedAnalysis = null; renderFields(); renderMatrix(); drawGraph(); renderPaths(); updateActions(); setStatus(message + ' 请重新计算；旧证据已过期。', 'warn'); }
function solve(nextModel = null) {
  const token = ++revision; importSerial += 1;
  if (worker) worker.terminate();
  const task = new Worker('./worker.mjs', { type: 'module' }); worker = task;
  updateActions(); renderPaths(); setStatus(nextModel ? '输入已校验；复算成功前不会替换当前线路。' : '正在生成每路径一位的签名，检查观测反例与最少探路…');
  task.onmessage = ({ data }) => {
    if (token !== revision || data.id !== token) return;
    task.terminate(); worker = null;
    if (data.error) { updateActions(); renderPaths(); setStatus('未替换线路：' + data.error, 'error'); return; }
    if (nextModel) model = clone(nextModel);
    result = data.result; dirty = false; selectedIndices = []; selectedAnalysis = result;
    renderFields(); renderMatrix(); renderResults(); updateActions(); renderPaths(); drawGraph();
    setStatus('已完成。保留 ' + result.hypotheses.length + ' 个假设、' + result.paths.length + ' 条候选；每条探路只返回一个通断值。');
  };
  task.onerror = event => { if (token !== revision) return; task.terminate(); worker = null; updateActions(); renderPaths(); setStatus('计算中断，未替换线路：' + event.message, 'error'); };
  task.postMessage({ id: token, model: nextModel || model });
}
function updateSelected() {
  if (!ready()) return;
  selectedAnalysis = analyzeSelection(model, selectedIndices);
  result.selected = selectedAnalysis.selected;
  $('selected-tests').textContent = selectedIndices.length;
  renderGroups(); renderSelectionOrder(); renderPaths(); drawGraph();
  setStatus('已选 ' + selectedIndices.length + ' 条探路；每条只贡献一个通断位。');
}
function loadPreset(name) { model = validateModel(presets[name]); selectedIndices = []; markDirty('已载入合成案例。'); solve(); }
function download(name, content, type) { const url = URL.createObjectURL(new Blob([content], { type })); const link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 500); }
$('source').addEventListener('change', event => { const value = Number(event.target.value); if (value === model.sink) { renderFields(); return; } model.source = value; markDirty('入口已改变。'); });
$('sink').addEventListener('change', event => { const value = Number(event.target.value); if (value === model.source) { renderFields(); return; } model.sink = value; markDirty('出口已改变。'); });
$('max-faults').addEventListener('change', event => { model.maxFaults = Number(event.target.value); markDirty('故障假设上限已改变。'); });
$('solve').addEventListener('click', () => solve()); document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => loadPreset(button.dataset.preset))); $('witness').addEventListener('change', renderWitness); $('adopt').addEventListener('click', () => { if (!ready() || result.minimum.status !== 'found') return; selectedIndices = [...result.minimum.witnesses[Number($('witness').value || 0)].pathIndices]; renderPaths(); updateSelected(); });
$('all-paths').addEventListener('click', () => { if (ready()) { selectedIndices = result.paths.map((_path, index) => index); updateSelected(); } });
$('no-paths').addEventListener('click', () => { if (ready()) { selectedIndices = []; updateSelected(); } });
$('export-model').addEventListener('click', () => { if (ready()) download('everone-probe.json', JSON.stringify({ format: 'everone-probe', schemaVersion: 1, model }, null, 2), 'application/json'); });
$('export-evidence').addEventListener('click', () => {
  if (ready()) download('everone-probe-evidence-v2.json', JSON.stringify({ format: 'everone-probe-evidence', schemaVersion: 2, model, result, boundary: 'one Boolean OR per source-sink simple path; 0=pass, 1=contains at least one failed edge; no per-edge observation; no real diagnosis' }, null, 2), 'application/json');
});
$('import-file').addEventListener('change', async event => {
  const file = event.target.files?.[0]; if (!file) return;
  const serial = ++importSerial; const token = revision;
  try {
    if (file.size > 65536) throw new RangeError('文件不能超过 64 KiB。');
    const project = validateProject(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())));
    if (serial !== importSerial || token !== revision) return;
    solve(project.model);
  } catch (error) {
    if (serial === importSerial && token === revision) setStatus('导入失败：' + error.message + ' 当前线路、选择和证据未被覆盖。', 'error');
  } finally { event.target.value = ''; }
});

renderFields(); renderMatrix(); solve();
