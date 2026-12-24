import { analyzeSymmetry, toggleEdges, validateModel } from './engine.mjs';
import { circlePositions, validateProject } from './session.mjs';

const $ = id => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';
const presets = {
  ring: { nodeCount: 4, target: 0, edges: [[0, 1], [1, 2], [2, 3], [3, 0]], positions: [{ x: 110, y: 85 }, { x: 510, y: 145 }, { x: 430, y: 345 }, { x: 265, y: 235 }] },
  empty: { nodeCount: 6, target: 0, edges: [] },
  regular: { nodeCount: 8, target: 0, edges: [[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 6], [6, 7], [7, 3]] },
  tree: { nodeCount: 7, target: 0, edges: [[0, 1], [0, 2], [2, 3], [0, 4], [4, 5], [5, 6]] },
  pair: { nodeCount: 2, target: 0, edges: [[0, 1]] }
};
let model = validateModel({ nodeCount: presets.ring.nodeCount, target: presets.ring.target, edges: presets.ring.edges });
let positions = [{ x: 110, y: 85 }, { x: 510, y: 145 }, { x: 430, y: 345 }, { x: 265, y: 235 }];
let result = null;
let dirty = true;
let revision = 0;
let worker = null;
let importSerial = 0;
let selectedWitness = 0;
let candidateIndex = 0;
let progress = 0;
let animation = 0;
let dragging = null;
let undoProject = null;

function node(tag, value, className = '') { const item = document.createElement(tag); item.textContent = value; if (className) item.className = className; return item; }
function svg(tag, attrs = {}, value = null) { const item = document.createElementNS(SVG_NS, tag); Object.entries(attrs).forEach(([key, val]) => item.setAttribute(key, String(val))); if (value !== null) item.textContent = value; return item; }
function edgeKey(edge) { return [...edge].sort((a, b) => a - b).join(':'); }
function points(value) { return '{' + value.map(index => index + 1).join(', ') + '}'; }
function ready() { return Boolean(result && !dirty && !worker); }
function setStatus(message, kind = '') { $('status').textContent = message; $('status').className = 'status ' + kind; }
function stopAnimation() { cancelAnimationFrame(animation); animation = 0; }
function project() { return validateProject({ format: 'everone-orbit', schemaVersion: 1, model, positions }); }
function choices(select, values, current) { select.replaceChildren(); values.forEach(item => { const option = node('option', item.label); option.value = item.value; option.selected = item.value === current; select.append(option); }); }

function updateActions() {
  const active = ready();
  $('solve').disabled = Boolean(worker);
  ['export-model', 'export-evidence', 'export-svg', 'witness-target', 'progress'].forEach(id => { $(id).disabled = !active; });
  $('play').disabled = !active || result.symmetry.targetOrbit.length < 2;
  $('candidate').disabled = !active || result.breaking.status !== 'found';
  $('adopt').disabled = !active || result.breaking.status !== 'found';
  $('undo').disabled = !undoProject || Boolean(worker);
  $('results').classList.toggle('stale', dirty);
}

function markDirty(message) {
  revision += 1; importSerial += 1; if (worker) worker.terminate(); worker = null; stopAnimation(); progress = 0; dirty = true;
  renderGraph(); updateProgress(); updateActions(); setStatus(message + ' 请重新计算；旧结果不可回放或导出。', 'warn');
}

function renderEditor() {
  choices($('node-count'), Array.from({ length: 7 }, (_, index) => ({ value: index + 2, label: String(index + 2) })), model.nodeCount);
  choices($('target'), Array.from({ length: model.nodeCount }, (_, index) => ({ value: index, label: '点 ' + (index + 1) })), model.target);
  const table = document.createElement('table'); table.className = 'matrix-table'; table.setAttribute('aria-label', '上三角可编辑邻接矩阵');
  const head = document.createElement('tr'); head.append(node('th', '↔')); for (let index = 0; index < model.nodeCount; index += 1) head.append(node('th', String(index + 1))); table.createTHead().append(head);
  const body = table.createTBody(); const edges = new Set(model.edges.map(edgeKey));
  for (let first = 0; first < model.nodeCount; first += 1) {
    const row = document.createElement('tr'); row.append(node('th', String(first + 1)));
    for (let second = 0; second < model.nodeCount; second += 1) {
      const cell = document.createElement('td');
      if (first < second) { const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.name = 'edge-' + first + '-' + second; checkbox.checked = edges.has(first + ':' + second); checkbox.setAttribute('aria-label', '点 ' + (first + 1) + ' 与点 ' + (second + 1) + ' 之间有边'); checkbox.addEventListener('change', () => { model = toggleEdges(model, [[first, second]]); undoProject = null; markDirty('连接已改变。'); }); cell.append(checkbox); }
      else { cell.className = 'mirror'; cell.textContent = first === second ? '—' : edges.has(second + ':' + first) ? '●' : '·'; }
      row.append(cell);
    }
    body.append(row);
  }
  $('matrix').replaceChildren(table);
}

function drawGraph(host, graphModel, layout, options = {}) {
  const orbit = options.orbit || []; const permutation = options.permutation || null; const fraction = options.fraction || 0; const changed = new Set((options.toggles || []).map(edgeKey));
  host.replaceChildren();
  const moved = layout.map((point, index) => { const destination = permutation ? layout[permutation[index]] : point; return { x: point.x + (destination.x - point.x) * fraction, y: point.y + (destination.y - point.y) * fraction }; });
  const line = (edge, locations, className) => svg('line', { x1: locations[edge[0]].x, y1: locations[edge[0]].y, x2: locations[edge[1]].x, y2: locations[edge[1]].y, class: className });
  if (permutation && fraction > 0 && fraction < 1) graphModel.edges.forEach(edge => host.append(line(edge, layout, 'ghost-edge')));
  graphModel.edges.forEach(edge => host.append(line(edge, moved, changed.has(edgeKey(edge)) ? 'graph-edge added-edge' : 'graph-edge')));
  (options.originalEdges || []).filter(edge => changed.has(edgeKey(edge)) && !graphModel.edges.some(other => edgeKey(other) === edgeKey(edge))).forEach(edge => host.append(line(edge, layout, 'removed-edge')));
  (options.toggles || []).forEach(edge => { const added = graphModel.edges.some(other => edgeKey(other) === edgeKey(edge)); const a = layout[edge[0]]; const b = layout[edge[1]]; host.append(svg('text', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, class: 'edge-sign' + (added ? ' added' : '') }, added ? '+' : '−')); });
  moved.forEach((point, index) => { const target = index === graphModel.target; const inOrbit = orbit.includes(index); const group = svg('g', { transform: 'translate(' + point.x + ' ' + point.y + ')', class: 'graph-node' + (target ? ' is-target' : inOrbit ? ' in-orbit' : ''), 'data-node': index }); group.setAttribute('role', 'button'); group.setAttribute('tabindex', '0'); group.setAttribute('aria-label', '点 ' + (index + 1) + (target ? '，当前目标' : '') + '；Enter 选为目标，方向键移动布局'); group.append(svg('circle', { r: 21 })); group.append(svg('text', { x: 0, y: 1 }, String(index + 1))); host.append(group); });
}

function renderGraph() {
  const symmetry = result && !dirty ? result.symmetry : null; const witness = symmetry && symmetry.witnesses.find(entry => entry.to === selectedWitness);
  drawGraph($('graph'), model, positions, { orbit: symmetry?.targetOrbit, permutation: witness?.permutation, fraction: progress / 100 });
  $('drawing-label').textContent = progress ? '置换回放 ' + Math.round(progress) + '%' : dirty ? '待计算的连接' : '当前连接';
}
function updateProgress() { $('progress').value = progress; $('progress-value').textContent = Math.round(progress) + '%'; }
function changeDescription(toggles) { const edges = new Set(model.edges.map(edgeKey)); return toggles.map(edge => (edges.has(edgeKey(edge)) ? '删除 ' : '添加 ') + edge.map(index => index + 1).join('—')); }

function renderMapping() {
  if (!result || dirty) return; const witness = result.symmetry.witnesses.find(entry => entry.to === selectedWitness); $('mapping').replaceChildren(); $('edge-mapping').replaceChildren();
  witness.permutation.forEach((destination, source) => $('mapping').append(node('span', (source + 1) + ' → ' + (destination + 1), source === model.target ? 'selected' : '')));
  model.edges.forEach(edge => $('edge-mapping').append(node('span', (edge[0] + 1) + '—' + (edge[1] + 1) + ' → ' + (witness.permutation[edge[0]] + 1) + '—' + (witness.permutation[edge[1]] + 1))));
  if (!model.edges.length) $('edge-mapping').append(node('span', '没有边；所有不相邻关系也保持。'));
}

function renderCandidate() {
  if (!result || result.breaking.status !== 'found') return; const candidate = result.breaking.witnesses[candidateIndex]; const next = toggleEdges(model, candidate.toggles); const symmetry = analyzeSymmetry(next);
  $('changes').textContent = changeDescription(candidate.toggles).join('\n'); $('candidate-summary').textContent = '目标点 ' + (model.target + 1) + ' 的轨道变为 ' + points(symmetry.targetOrbit) + '。全图仍有 ' + symmetry.automorphismCount.toLocaleString('en-US') + ' 个自同构、' + symmetry.orbits.length + ' 个结构轨道。';
  drawGraph($('candidate-graph'), next, positions, { orbit: symmetry.targetOrbit, toggles: candidate.toggles, originalEdges: model.edges });
}

function renderEvidence() {
  const symmetry = result.symmetry; const breaking = result.breaking; $('results').hidden = false;
  $('orbit-size').textContent = symmetry.targetOrbit.length; $('auto-count').textContent = symmetry.automorphismCount.toLocaleString('en-US'); $('orbit-count').textContent = symmetry.orbits.length;
  $('orbit-summary').textContent = symmetry.targetOrbit.length === 1 ? '目标点 ' + (model.target + 1) + ' 已有唯一的结构位置：任何保持全部连接的置换都不能把它移到别处。' : '目标点 ' + (model.target + 1) + ' 与 ' + points(symmetry.targetOrbit.filter(index => index !== model.target)) + ' 处在同一结构轨道。每个位置都有一份保持全部连接的交换证据。';
  $('orbits').replaceChildren(); symmetry.orbits.forEach(orbit => $('orbits').append(node('span', points(orbit), orbit.includes(model.target) ? 'selected' : '')));
  selectedWitness = symmetry.targetOrbit.find(index => index !== model.target) ?? model.target; choices($('witness-target'), symmetry.targetOrbit.map(index => ({ value: index, label: '点 ' + (index + 1) + (index === model.target ? '（原位）' : '') })), selectedWitness); renderMapping();
  $('breaking-summary').textContent = breaking.status === 'already-unique' ? '不必改边。目标已经是单点轨道；这不一定意味着其他点也都各不相同。' : breaking.status === 'found' ? '至少改 ' + breaking.minimumEdits + ' 条边。完整检查更少的改边均未成功；共有 ' + breaking.count + ' 组并列最小方案，全部可查看。' : '两条边以内没有方案。下表列出了全部允许的修改；这不是超过两条边也无解的结论。';
  $('levels').replaceChildren(); breaking.levels.forEach(level => { const row = document.createElement('tr'); if (level.singletonCount) row.className = 'success-row'; [level.edits, level.candidates, level.bestOrbitSize ?? '无候选', level.singletonCount].forEach(value => row.append(node('td', String(value)))); $('levels').append(row); });
  $('candidate-panel').hidden = breaking.status !== 'found'; candidateIndex = 0; choices($('candidate'), breaking.status === 'found' ? breaking.witnesses.map((entry, index) => ({ value: index, label: (index + 1) + ' / ' + breaking.count + ' · ' + changeDescription(entry.toggles).join('；') })) : [], 0); renderCandidate(); renderGraph(); updateProgress();
}

function solve(nextProject = null) {
  const token = ++revision; stopAnimation(); progress = 0; if (worker) worker.terminate(); worker = new Worker('./worker.mjs', { type: 'module' }); updateActions(); setStatus(nextProject ? '场景已校验；正在独立复算，成功前不替换当前图…' : '正在完整检查自同构与逐层改边…');
  worker.onmessage = ({ data }) => { if (token !== revision) return; worker.terminate(); worker = null; if (data.error) { updateActions(); setStatus('计算失败，当前图未被替换：' + data.error, 'error'); return; } if (nextProject) { model = nextProject.model; positions = nextProject.positions; renderEditor(); undoProject = null; } result = data.result; dirty = false; renderEvidence(); updateActions(); setStatus('已完成。目标轨道 ' + result.symmetry.targetOrbit.length + ' 点；检查 ' + result.breaking.searchedCandidates + ' 张图。布局不参与计算。'); };
  worker.onerror = event => { if (token !== revision) return; worker.terminate(); worker = null; updateActions(); setStatus('计算中断；当前图未被替换：' + event.message, 'error'); };
  worker.postMessage({ id: token, model: nextProject ? nextProject.model : model });
}

function loadPreset(name) { const preset = presets[name]; model = validateModel({ nodeCount: preset.nodeCount, target: preset.target, edges: preset.edges }); positions = preset.positions ? structuredClone(preset.positions) : circlePositions(model.nodeCount); undoProject = null; dirty = true; renderEditor(); solve(); }
function selectTarget(index) { if (index === model.target) return; model = validateModel({ ...model, target: index }); undoProject = null; markDirty('目标点已改为 ' + (index + 1) + '。'); }
function toPoint(event) { return new DOMPoint(event.clientX, event.clientY).matrixTransform($('graph').getScreenCTM().inverse()); }
function movePoint(index, point) { positions[index] = { x: Math.max(35, Math.min(605, point.x)), y: Math.max(35, Math.min(385, point.y)) }; renderGraph(); updateProgress(); if (ready()) renderCandidate(); }

$('graph').addEventListener('pointerdown', event => { const target = event.target.closest('[data-node]'); if (!target || event.button !== 0) return; event.preventDefault(); const index = Number(target.dataset.node); const point = toPoint(event); dragging = { index, pointerId: event.pointerId, point, start: { ...positions[index] }, moved: false }; $('graph').setPointerCapture(event.pointerId); });
$('graph').addEventListener('pointermove', event => { if (!dragging || event.pointerId !== dragging.pointerId) return; const point = toPoint(event); const dx = point.x - dragging.point.x; const dy = point.y - dragging.point.y; if (Math.hypot(dx, dy) > 4) dragging.moved = true; if (dragging.moved) movePoint(dragging.index, { x: dragging.start.x + dx, y: dragging.start.y + dy }); });
$('graph').addEventListener('pointerup', event => { if (!dragging || event.pointerId !== dragging.pointerId) return; const done = dragging; dragging = null; if (!done.moved) selectTarget(done.index); else setStatus('只改了布局；连接、自同构和最少改边结果都没有改变。'); });
$('graph').addEventListener('pointercancel', () => { dragging = null; });
$('graph').addEventListener('keydown', event => { const target = event.target.closest('[data-node]'); if (!target) return; const index = Number(target.dataset.node); if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectTarget(index); return; } const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }; if (!directions[event.key]) return; event.preventDefault(); const [dx, dy] = directions[event.key]; const amount = event.shiftKey ? 24 : 8; movePoint(index, { x: positions[index].x + dx * amount, y: positions[index].y + dy * amount }); setStatus('键盘只移动了布局；图的结构没有改变。'); });
$('arrange').addEventListener('click', () => { positions = circlePositions(model.nodeCount).map((point, index) => ({ x: point.x + (index % 2 ? 35 : -35), y: point.y + (index % 3 ? 20 : -20) })); renderGraph(); if (ready()) renderCandidate(); setStatus('摆法改变了；连接关系与全部结构证据保持不变。'); });
$('node-count').addEventListener('change', event => { const count = Number(event.target.value); model = validateModel({ nodeCount: count, target: Math.min(model.target, count - 1), edges: model.edges.filter(edge => edge.every(index => index < count)) }); positions = circlePositions(count); renderEditor(); markDirty('点数已改变。'); });
$('target').addEventListener('change', event => selectTarget(Number(event.target.value)));
$('solve').addEventListener('click', () => solve());
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => loadPreset(button.dataset.preset)));
$('witness-target').addEventListener('change', event => { stopAnimation(); progress = 0; selectedWitness = Number(event.target.value); renderMapping(); renderGraph(); updateProgress(); });
$('progress').addEventListener('input', event => { stopAnimation(); progress = Number(event.target.value); renderGraph(); updateProgress(); });
$('play').addEventListener('click', () => { if (!ready()) return; stopAnimation(); const start = performance.now(); const frame = now => { progress = Math.min(100, (now - start) / 18); renderGraph(); updateProgress(); if (progress < 100) animation = requestAnimationFrame(frame); }; animation = requestAnimationFrame(frame); });
$('candidate').addEventListener('change', event => { candidateIndex = Number(event.target.value); renderCandidate(); });
$('adopt').addEventListener('click', () => { if (!ready() || result.breaking.status !== 'found') return; undoProject = project(); model = toggleEdges(model, result.breaking.witnesses[candidateIndex].toggles); dirty = true; renderEditor(); solve(); });
$('undo').addEventListener('click', () => { if (!undoProject || worker) return; const previous = undoProject; undoProject = null; model = previous.model; positions = previous.positions; dirty = true; renderEditor(); solve(); });

function download(name, content, type) { const url = URL.createObjectURL(new Blob([content], { type })); const link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 500); }
$('export-model').addEventListener('click', () => { if (ready()) download('everone-orbit.json', JSON.stringify(project(), null, 2), 'application/json'); });
$('export-evidence').addEventListener('click', () => { if (ready()) download('everone-orbit-evidence.json', JSON.stringify({ format: 'everone-orbit-evidence', schemaVersion: 1, project: project(), result, scope: 'complete unlabeled simple undirected graph; target orbit only; at most two edge toggles' }, null, 2), 'application/json'); });
$('export-svg').addEventListener('click', () => { if (!ready()) return; const image = svg('svg', { xmlns: SVG_NS, viewBox: '0 -65 640 535', width: 960, height: 802.5 }); image.append(svg('title', {}, '无名 / Orbit：结构轨道 ' + points(result.symmetry.targetOrbit))); image.append(svg('metadata', {}, JSON.stringify({ project: project(), symmetry: result.symmetry }))); image.append(svg('rect', { x: 0, y: -65, width: 640, height: 535, fill: '#edf1e9' })); const graph = svg('g'); drawGraph(graph, model, positions, { orbit: result.symmetry.targetOrbit }); image.append(graph); download('everone-orbit.svg', new XMLSerializer().serializeToString(image), 'image/svg+xml'); });
$('import-file').addEventListener('change', async event => { const file = event.target.files?.[0]; if (!file) return; const serial = ++importSerial; try { if (file.size > 65536) throw new RangeError('文件不能超过 64 KiB。'); const loaded = validateProject(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))); if (serial !== importSerial) return; solve(loaded); } catch (error) { if (serial === importSerial) setStatus('导入失败：' + error.message + ' 当前图、布局和结果均未被覆盖。', 'error'); } finally { event.target.value = ''; } });

renderEditor(); solve();
