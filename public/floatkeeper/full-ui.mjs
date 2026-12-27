import {createFullProject, MAX_PROJECT_BYTES, readFullProject} from './full-project.mjs';

const byId = (id) => document.getElementById(id);
const MAX_BYTES = 512 * 1024;
const encoder = new TextEncoder();
const state = {source: '', original: '', previous: '', name: '', model: null, analysis: null, candidate: null,
  lockedPicks: new Set(), pickEditorRow: null, pickEditorModel: null,
  preview: false, face: false, axis: 'weft', row: 0, column: 0, limit: 3, start: 0, end: 0, maxChanges: 8,
  busy: false, operation: 0, worker: null, reject: null, raster: null, fit: null, local: null, selectedViolation: -1};
let requestId = 0;
let drawFrame = null;

function say(message, error = false) {
  byId('task-status').textContent = message;
  byId('task-status').dataset.tone = error ? 'error' : 'normal';
}

function stopWorker() {
  state.worker?.terminate();
  state.worker = null;
  if (state.reject) state.reject(new DOMException('任务已取消', 'AbortError'));
  state.reject = null;
}

function begin(message) {
  state.operation += 1;
  stopWorker();
  state.busy = true;
  say(message);
  controls();
  return state.operation;
}

function request(payload, operation) {
  return new Promise((resolve, reject) => {
    if (operation !== state.operation) { reject(new DOMException('旧任务已停止', 'AbortError')); return; }
    const worker = new Worker(new URL('./full-worker.mjs', import.meta.url), {type: 'module'});
    state.worker = worker;
    state.reject = reject;
    const id = ++requestId;
    function finishRequest(error, value) {
      worker.terminate();
      if (state.worker === worker) { state.worker = null; state.reject = null; }
      if (operation !== state.operation) reject(new DOMException('旧任务已停止', 'AbortError'));
      else if (error) reject(error);
      else resolve(value);
    }
    worker.onmessage = ({data}) => {
      if (!data || data.id !== id) return;
      if (data.error) finishRequest(new Error(data.error));
      else finishRequest(null, data);
    };
    worker.onerror = (event) => { event.preventDefault(); finishRequest(new Error('全稿 worker 未能完成任务：' + (event.message || '请检查模块是否可访问。'))); };
    worker.onmessageerror = () => finishRequest(new Error('未能读取 worker 返回的数据，当前稿保留。'));
    try { worker.postMessage({...payload, id}); } catch (error) { finishRequest(error); }
  });
}

function finish(operation, error) {
  if (operation !== state.operation) return;
  state.busy = false;
  if (error && error.name !== 'AbortError') say(error.message + ' 当前已载入稿保持不变。', true);
  controls();
}

function validResponse(result) {
  const {model, analysis} = result;
  if (!model || !analysis || !Number.isInteger(model.columns) || !Number.isInteger(model.rows)
    || model.columns < 1 || model.rows < 1 || !Array.isArray(model.cells)
    || model.cells.length !== model.columns * model.rows || !Array.isArray(analysis.violations)
    || analysis.columns !== model.columns || analysis.rows !== model.rows) throw new Error('worker 返回的完整稿数据不一致。');
  return result;
}

function sourceSize(source) {
  if (typeof source !== 'string' || !source.length || encoder.encode(source).byteLength > MAX_BYTES) {
    throw new RangeError('WIF 来源须为非空 UTF-8 文本，且不超过 512 KiB。');
  }
}

async function loadSource(source, settings, operation) {
  sourceSize(source);
  const result = validResponse(await request({type: 'load', source, limit: settings.limit}, operation));
  if (settings.end !== null && settings.end >= result.model.rows) throw new RangeError('工程中的梭范围超出本份 WIF。');
  return result;
}

function commit(result, source, name, settings) {
  state.source = source; state.original = settings.originalSource ?? source; state.previous = ''; state.name = name;
  state.lockedPicks = new Set(settings.lockedPicks ?? []);
  state.pickEditorModel = null;
  state.model = result.model; state.analysis = result.analysis; state.candidate = null; state.preview = false;
  state.row = 0; state.column = 0; state.limit = settings.limit; state.start = settings.start;
  state.end = settings.end ?? result.model.rows - 1; state.maxChanges = settings.maxChanges; state.selectedViolation = -1;
  invalidateRaster(); render();
}

async function openFile(file) {
  if (!file) return;
  const operation = begin('正在本机读取并完整检查文件；当前稿暂不替换…');
  try {
    if (file.size > MAX_PROJECT_BYTES) throw new RangeError('工程超过 3 MiB；没有载入或截断。');
    const sourceText = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(await file.arrayBuffer());
    if (operation !== state.operation) return;
    const clean = sourceText.startsWith(String.fromCharCode(0xfeff)) ? sourceText.slice(1) : sourceText;
    const isProject = /[.]json$/i.test(file.name) || clean.trimStart().startsWith('{');
    const project = isProject ? readFullProject(JSON.parse(clean)) : null;
    const settings = project ? {...project, start: project.startPick, end: project.endPick}
      : {source: sourceText, limit: 3, start: 0, end: null, maxChanges: 8};
    const result = await loadSource(settings.source, settings, operation);
    if (operation !== state.operation) return;
    commit(result, settings.source, file.name, settings);
    say('已完整载入 ' + result.model.columns + ' 经 × ' + result.model.rows + ' 梭；未截断。' + assessment(result.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function currentView() {
  const candidate = state.preview && state.candidate?.model ? state.candidate : null;
  return {model: candidate ? candidate.model : state.model, analysis: candidate ? candidate.analysis : state.analysis};
}

function repairable(model = state.model) {
  return Boolean(model && model.risingShed === true && model.mode !== 'both' && model.mode !== 'liftplan'
    && Array.isArray(model.tieup) && Array.isArray(model.treadling));
}

function assessment(analysis) {
  if (!analysis) return '';
  const maximum = Math.max(analysis.longestWarp ?? Infinity, analysis.longestWeft ?? Infinity);
  return '限制 ' + analysis.limit + ' 格，最大段 ' + (Number.isFinite(maximum) ? maximum : '不定')
    + '；剩余 ' + analysis.violationCount + ' 段，' + (analysis.valid ? '本次非周期浮长检查达标。' : '非通过，仍有超长段。');
}

function controls() {
  const loaded = Boolean(state.model);
  const idle = loaded && !state.busy;
  for (const id of ['analyze', 'axis-weft', 'axis-warp', 'face-front', 'face-back', 'line-number', 'float-limit', 'start-pick', 'end-pick', 'max-changes', 'view-current']) byId(id).disabled = !idle;
  byId('cancel-task').hidden = !state.busy;
  byId('repair').disabled = !idle || !repairable() || state.maxChanges === 0;
  byId('download-original').disabled = !loaded;
  byId('download-project').disabled = !idle;
  byId('download-current').disabled = !idle;
  byId('undo-adoption').disabled = !idle || !state.previous;
  const locked = state.lockedPicks.has(state.row);
  byId('lock-pick').disabled = !idle || !repairable();
  byId('pick-treadles').disabled = !idle || !repairable() || locked;
  byId('preview-pick').disabled = byId('pick-treadles').disabled;
  byId('lock-pick').setAttribute('aria-pressed', String(locked));
  byId('lock-pick').textContent = locked ? '解除这一梭的保护' : '保护这一梭';
  byId('view-candidate').disabled = !idle || !state.candidate?.model;
  byId('accept-candidate').disabled = !idle || !state.candidate?.source || !state.candidate?.model
    || !state.candidate.changes?.length || state.candidate.status === 'liftplan-only';
  byId('bad-line').disabled = !idle || byId('bad-line').options.length < 2;
  const hasViolations = loaded && currentView().analysis?.violations.length > 0;
  byId('previous-violation').disabled = !idle || !hasViolations;
  byId('next-violation').disabled = !idle || !hasViolations;
  for (const [id, pressed] of [['view-current', !state.preview], ['view-candidate', state.preview], ['face-front', !state.face], ['face-back', state.face], ['axis-weft', state.axis === 'weft'], ['axis-warp', state.axis === 'warp']]) byId(id).setAttribute('aria-pressed', String(pressed));
  byId('repair-eligibility').textContent = !loaded ? '载入后，可诊断全稿与选择候选范围。'
    : !repairable() ? '只读诊断模式：仅 LIFTPLAN、双表示或非升综稿不改踏法；原稿仍可下载。'
      : '保留穿综和系综，仅在指定梭范围内寻找局部踏法改进；不保证全部达标。';
}

function settingsUI() {
  const rows = state.model?.rows ?? 1;
  byId('float-limit').value = state.limit; byId('limit-readout').textContent = state.limit + ' 格';
  for (const [id, value] of [['start-pick', state.start], ['end-pick', state.end]]) { byId(id).max = rows; byId(id).value = value + 1; }
  byId('start-readout').textContent = state.start + 1; byId('end-readout').textContent = state.end + 1;
  byId('max-changes').value = state.maxChanges; byId('changes-readout').textContent = state.maxChanges;
}

function invalidateRaster() { state.raster = null; }

function raster() {
  const {model, analysis} = currentView();
  if (state.raster && state.raster.model === model && state.raster.analysis === analysis && state.raster.face === state.face) return state.raster;
  const mask = new Uint8Array(model.cells.length);
  for (const span of analysis.violations) {
    const length = span.axis === 'warp' ? model.rows : model.columns;
    for (let offset = 0; offset < span.length; offset += 1) {
      const position = (span.start + offset) % length;
      mask[span.axis === 'warp' ? position * model.columns + span.line : span.line * model.columns + position] = 1;
    }
  }
  const imageCanvas = document.createElement('canvas'); imageCanvas.width = model.columns; imageCanvas.height = model.rows;
  const context = imageCanvas.getContext('2d');
  const image = context.createImageData(model.columns, model.rows);
  for (let index = 0; index < model.cells.length; index += 1) {
    const dark = Boolean(model.cells[index]) !== state.face;
    let color = dark ? [40, 73, 106] : [241, 235, 220];
    if (mask[index]) color = dark ? [142, 67, 49] : [226, 167, 130];
    if (state.preview && model.cells[index] !== state.model.cells[index]) color = dark ? [158, 104, 26] : [246, 194, 93];
    const pixel = index * 4;
    image.data[pixel] = color[0]; image.data[pixel + 1] = color[1]; image.data[pixel + 2] = color[2]; image.data[pixel + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  state.raster = {model, analysis, face: state.face, canvas: imageCanvas, image};
  return state.raster;
}

function canvasContext(canvas) {
  const bounds = canvas.getBoundingClientRect();
  const ratio = Math.min(Number(byId('canvas-scale').value), window.devicePixelRatio || 1);
  const width = Math.max(1, Math.round(bounds.width * ratio)); const height = Math.max(1, Math.round(bounds.height * ratio));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const context = canvas.getContext('2d'); context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width / ratio, height / ratio); context.imageSmoothingEnabled = false;
  return {context, width: bounds.width, height: bounds.height};
}

function draw() {
  drawFrame = null;
  if (!state.model) return;
  const image = raster(); const {model} = image;
  const main = canvasContext(byId('full-grid'));
  const scale = Math.min((main.width - 48) / model.columns, (main.height - 43) / model.rows);
  if (scale <= 0) return;
  const width = model.columns * scale; const height = model.rows * scale;
  const left = 32 + (main.width - 48 - width) / 2; const top = 18 + (main.height - 43 - height) / 2;
  state.fit = {left, top, scale, width, height};
  const context = main.context; context.drawImage(image.canvas, left, top, width, height);
  context.fillStyle = '#566255'; context.font = '10px system-ui'; context.textAlign = 'center';
  for (const column of [...new Set([0, Math.floor((model.columns - 1) / 2), model.columns - 1])]) context.fillText(String(column + 1), left + (column + 0.5) * scale, top - 5);
  context.textAlign = 'right';
  for (const row of [...new Set([0, Math.floor((model.rows - 1) / 2), model.rows - 1])]) context.fillText(String(row + 1), left - 5, top + (row + 0.5) * scale + 3);
  context.strokeStyle = 'rgba(24,72,47,0.60)'; context.lineWidth = 1; context.setLineDash([4, 3]);
  context.strokeRect(left - 1, top + state.start * scale, width + 2, (state.end - state.start + 1) * scale); context.setLineDash([]);
  context.fillStyle = '#254cf1';
  for (const row of state.lockedPicks) context.fillRect(left - 7, top + row * scale, 4, Math.max(2, scale));
  context.fillStyle = 'rgba(255,255,255,0.20)';
  if (state.axis === 'weft') context.fillRect(left, top + state.row * scale, width, Math.max(1, scale));
  else context.fillRect(left + state.column * scale, top, Math.max(1, scale), height);
  const cellX = left + (state.column + 0.5) * scale; const cellY = top + (state.row + 0.5) * scale;
  context.strokeStyle = '#fff'; context.lineWidth = 3; context.strokeRect(cellX - Math.max(3, scale / 2), cellY - Math.max(3, scale / 2), Math.max(6, scale), Math.max(6, scale));
  context.strokeStyle = '#182e22'; context.lineWidth = 1; context.strokeRect(cellX - Math.max(3, scale / 2), cellY - Math.max(3, scale / 2), Math.max(6, scale), Math.max(6, scale));
  const local = canvasContext(byId('line-grid'));
  const length = state.axis === 'weft' ? model.columns : model.rows; const position = state.axis === 'weft' ? state.column : state.row;
  const count = Math.min(24, length); const start = Math.max(0, Math.min(length - count, position - Math.floor(count / 2)));
  const cellWidth = (local.width - 12) / count; state.local = {start, count, cellWidth};
  for (let offset = 0; offset < count; offset += 1) {
    const along = start + offset; const index = state.axis === 'weft' ? state.row * model.columns + along : along * model.columns + state.column; const pixel = index * 4;
    local.context.fillStyle = 'rgb(' + Array.from(image.image.data.slice(pixel, pixel + 3)).join(',') + ')'; local.context.fillRect(6 + offset * cellWidth, 4, cellWidth, 26);
    if (along === position) { local.context.strokeStyle = '#172f21'; local.context.lineWidth = 2; local.context.strokeRect(6 + offset * cellWidth, 3, cellWidth, 28); }
  }
  local.context.fillStyle = '#52624e'; local.context.font = '10px system-ui'; local.context.textAlign = 'left'; local.context.fillText(String(start + 1), 6, 42);
  local.context.textAlign = 'right'; local.context.fillText(String(start + count), local.width - 6, 42);
  byId('local-readout').textContent = '当前线的第 ' + (start + 1) + '–' + (start + count) + ' 个交点。点选格带，或用方向键移动。';
}

function scheduleDraw() { if (drawFrame === null) drawFrame = requestAnimationFrame(draw); }

function jumpTo(span, index = -1) {
  state.axis = span.axis;
  if (span.axis === 'warp') { state.column = span.line; state.row = span.start; } else { state.row = span.line; state.column = span.start; }
  state.selectedViolation = index; render();
}

function spanLabel(span) {
  const kind = span.axis === 'warp' ? '经' : '纬'; const front = span.axis === 'warp' ? span.value === 1 : span.value === 0;
  return (front ? '正面' : '背面') + kind + '浮：从第 ' + (span.start + 1) + (span.axis === 'warp' ? ' 梭' : ' 根经线') + '起，连续 ' + span.length + ' 格';
}

function inspect() {
  if (!state.model) return;
  const {model, analysis} = currentView(); const weft = state.axis === 'weft'; const line = weft ? state.row : state.column;
  byId('line-number').max = weft ? model.rows : model.columns; byId('line-number').value = line + 1;
  byId('line-label').textContent = weft ? '纬梭' : '经线'; byId('line-readout').textContent = (line + 1) + ' / ' + (weft ? model.rows : model.columns);
  const value = model.cells[state.row * model.columns + state.column]; const raised = Boolean(value) !== state.face; const picks = model.treadling?.[state.row];
  byId('selection-readout').textContent = '第 ' + (state.row + 1) + ' 梭 · 第 ' + (state.column + 1) + ' 根经线 · '
    + (state.face ? '背面' : '正面') + (raised ? '经上' : '纬上') + '。来源综号 ' + (model.threading?.[state.column] ?? '—')
    + (Array.isArray(picks) ? '；踏板 ' + (picks.length ? picks.join(' + ') : '无') : '；使用提综计划');
  byId('full-grid').setAttribute('aria-label', '完整组织图，' + model.columns + ' 经线、' + model.rows + ' 梭；选中第 ' + (state.row + 1) + ' 梭、第 ' + (state.column + 1) + ' 根经线。方向键移动。');
  const badLines = new Map();
  for (const span of analysis.violations) if (span.axis === state.axis) badLines.set(span.line, (badLines.get(span.line) ?? 0) + 1);
  const select = byId('bad-line'); select.replaceChildren();
  select.add(new Option(badLines.size ? '选择一条线（' + badLines.size + ' 条有问题）' : '此方向没有超长段', ''));
  for (const [badLine, count] of [...badLines].sort((first, second) => first[0] - second[0])) select.add(new Option('第 ' + (badLine + 1) + (weft ? ' 梭' : ' 根经线') + ' · ' + count + ' 段', String(badLine)));
  if (badLines.has(line)) select.value = String(line);
  const spans = analysis.violations.filter((span) => span.axis === state.axis && span.line === line);
  byId('line-count').textContent = '(' + spans.length + ')'; byId('line-empty').hidden = spans.length > 0;
  byId('line-empty').textContent = '这条线没有超过本次分析上限 ' + analysis.limit + ' 格的连续段。';
  const list = byId('line-violations'); list.replaceChildren();
  for (const span of spans) {
    const item = document.createElement('li'); const button = document.createElement('button'); button.type = 'button'; button.textContent = spanLabel(span);
    button.setAttribute('aria-current', String((weft ? state.column : state.row) >= span.start && (weft ? state.column : state.row) < span.start + span.length));
    button.addEventListener('click', () => jumpTo(span, analysis.violations.indexOf(span))); item.append(button); list.append(item);
  }
}

function candidateUI() {
  const candidate = state.candidate; byId('candidate-panel').hidden = !candidate;
  byId('change-legend').hidden = !state.preview || !candidate?.model; byId('candidate-changes').replaceChildren();
  if (!candidate) return;
  if (candidate.status === 'liftplan-only' || !candidate.model || typeof candidate.source !== 'string') {
    byId('candidate-summary').textContent = '仅 LIFTPLAN：只读诊断，不生成可采用的踏法候选。';
    byId('candidate-details').textContent = '原稿下载仍可使用；当前来源没有被改写。'; return;
  }
  const comparison = candidate.comparison;
  const changedRows = candidate.status === 'manual' ? candidate.changes.length
    : comparison?.changedRowCount ?? new Set(candidate.changes.map((change) => change.row)).size;
  const changedCells = comparison?.changedCellCount;
  byId('candidate-summary').textContent = '已改 ' + changedRows + ' 梭、改 ' + (changedCells ?? '—') + ' 格、剩余 ' + candidate.analysis.violationCount + ' 段。' + assessment(candidate.analysis);
  const method = candidate.status === 'manual' ? '手工踏法预览，可使罚分上升。' : '这是有限局部搜索，不是最优证明。';
  byId('candidate-details').textContent = '当前稿 ' + state.analysis.violationCount + ' 段 → 候选 ' + candidate.analysis.violationCount + ' 段；超限罚分 '
    + candidate.beforePenalty + ' → ' + candidate.afterPenalty + '。' + method + '橙色格为候选与当前稿不同之处。'
    + (candidate.changes.length ? '采用后才可下载这一版 WIF。' : '没有产生踏法改动，不提供采用。');
  for (const change of candidate.changes) {
    const row = document.createElement('tr'); const cell = document.createElement('td'); const button = document.createElement('button'); button.type = 'button'; button.textContent = String(change.row + 1);
    button.addEventListener('click', () => { state.preview = true; state.axis = 'weft'; state.row = change.row; invalidateRaster(); render(); }); cell.append(button); row.append(cell);
    for (const value of [change.before.length ? change.before.join(' + ') : '无', change.after.length ? change.after.join(' + ') : '无', change.changedCells]) { const entry = document.createElement('td'); entry.textContent = String(value); row.append(entry); }
    byId('candidate-changes').append(row);
  }
}

function renderPickEditor() {
  if (!state.model) return;
  const local = state.model.treadling?.[state.row];
  if (state.pickEditorRow !== state.row || state.pickEditorModel !== state.model) {
    byId('pick-treadles').value = local?.join(',') ?? '';
    state.pickEditorRow = state.row; state.pickEditorModel = state.model;
  }
  byId('pick-edit-context').textContent = '第 ' + (state.row + 1) + ' 梭 · 当前 ' + (local?.length ? local.join(' + ') : '无踏法')
    + (state.lockedPicks.has(state.row) ? ' · 已保护' : '');
  byId('locked-summary').textContent = '已保护 ' + state.lockedPicks.size + ' 梭；保护覆盖自动搜索选区。';
  const list = byId('locked-picks');
  list.replaceChildren(...[...state.lockedPicks].sort((first, second) => first - second).map(row => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'button ghost'; button.textContent = '第 ' + (row + 1) + ' 梭';
    button.addEventListener('click', () => { state.row = row; state.axis = 'weft'; render(); byId('lock-pick').focus(); });
    return button;
  }));
}

function render() {
  settingsUI();
  if (state.model) {
    const {model, analysis} = currentView(); byId('grid-empty').hidden = true; byId('source-name').textContent = state.name;
    byId('source-meta').textContent = model.columns + ' 根经线 × ' + model.rows + ' 梭 · ' + model.shafts + ' 综 · ' + model.treadles + ' 踏板 · '
      + (model.risingShed ? '升综' : '沉综') + ' · ' + (state.preview ? '候选预览，尚未采用' : state.source !== state.original ? '当前为已编辑稿' : '原稿');
    byId('longest-warp').textContent = analysis.longestWarp === null ? '不定' : analysis.longestWarp + ' 格';
    byId('longest-weft').textContent = analysis.longestWeft === null ? '不定' : analysis.longestWeft + ' 格';
    byId('violation-count').textContent = analysis.violationCount.toLocaleString('zh-CN');
    byId('violating-cells').textContent = analysis.violatingCellCount.toLocaleString('zh-CN'); inspect(); scheduleDraw();
  }
  candidateUI(); renderPickEditor(); controls();
}

async function analyze() {
  if (!state.model || state.busy) return;
  const operation = begin('正在独立 worker 中重新扫描全稿…');
  try {
    const result = validResponse(await request({type: 'analyze', source: state.source, limit: state.limit}, operation));
    if (operation !== state.operation) return;
    state.model = result.model; state.analysis = result.analysis; state.candidate = null; state.preview = false; invalidateRaster(); render();
    say('全稿分析完成。' + assessment(state.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function repair(edit = null) {
  if (!state.model || state.busy || !repairable()) return;
  const operation = begin(edit ? '正在重算这一梭对全稿的影响…' : '正在限定范围内寻找踏法候选；当前稿不变，可取消…');
  try {
    const result = validResponse(await request({type: edit ? 'edit' : 'repair', source: state.source, limit: state.limit,
      startPick: state.start, endPick: state.end, maxChanges: state.maxChanges, lockedPicks: [...state.lockedPicks], ...edit}, operation));
    if (operation !== state.operation) return;
    const candidate = result.candidate;
    if (!candidate || !Array.isArray(candidate.changes)) throw new Error('worker 没有返回完整候选状态。');
    if (candidate.status !== 'liftplan-only') { sourceSize(candidate.source); validResponse(candidate); }
    state.model = result.model; state.analysis = result.analysis; state.candidate = candidate;
    state.preview = Boolean(candidate.model); state.selectedViolation = -1; invalidateRaster(); render();
    say(candidate.status === 'liftplan-only' ? '只读模式：不提供踏法修补。' : '候选已计算，未采用。' + assessment(candidate.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function acceptCandidate() {
  const candidate = state.candidate;
  if (state.busy || !candidate?.model || !candidate.source || !candidate.changes.length || candidate.status === 'liftplan-only') return;
  const operation = begin('正在重新读取候选完整 WIF，成功后才采用…');
  try {
    const settings = {limit: state.limit, start: state.start, end: state.end, maxChanges: state.maxChanges};
    const result = await loadSource(candidate.source, settings, operation);
    if (operation !== state.operation) return;
    state.previous = state.source; state.source = candidate.source; state.model = result.model; state.analysis = result.analysis;
    state.candidate = null; state.preview = false; invalidateRaster(); render();
    say('已采用候选；最初载入原稿仍单独保留。' + assessment(state.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function undoAdoption() {
  if (state.busy || !state.previous) return;
  const source = state.previous;
  const operation = begin('正在重读上一版完整 WIF…');
  try {
    const result = await loadSource(source, {limit: state.limit, end: state.end}, operation);
    if (operation !== state.operation) return;
    state.source = source; state.previous = ''; state.model = result.model; state.analysis = result.analysis;
    state.candidate = null; state.preview = false; invalidateRaster(); render();
    say('已撤销上次采用；当前保护梭不变。' + assessment(state.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function download(contents, type, suffix) {
  const stem = (state.name || 'floatkeeper').replace(/[.](wif|json)$/i, '');
  const blob = new Blob([encoder.encode(contents)], {type}); const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = stem + suffix; document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

byId('source-file').addEventListener('change', (event) => { const file = event.target.files?.[0]; event.target.value = ''; void openFile(file); });
byId('cancel-task').addEventListener('click', () => { state.operation += 1; stopWorker(); state.busy = false; say('已取消；当前载入稿和已有原稿保持不变。'); controls(); });
byId('analyze').addEventListener('click', analyze);
byId('repair').addEventListener('click', () => { void repair(); });
byId('preview-pick').addEventListener('click', () => {
  const raw = byId('pick-treadles').value.trim();
  const tokens = raw ? raw.split(/[，,]/u).map(token => token.trim()) : [];
  if (tokens.some(token => !/^[0-9]+$/u.test(token))) { say('踏板须用逗号分隔的正整数编号。', true); return; }
  void repair({row: state.row, picks: tokens.map(Number)});
});
byId('lock-pick').addEventListener('click', () => {
  if (state.busy || !repairable()) return;
  if (state.lockedPicks.has(state.row)) state.lockedPicks.delete(state.row);
  else state.lockedPicks.add(state.row);
  state.candidate = null; state.preview = false; invalidateRaster(); render();
  say('保护梭已更新；旧候选已清除，当前 WIF 未改。');
});
byId('accept-candidate').addEventListener('click', acceptCandidate);
byId('undo-adoption').addEventListener('click', undoAdoption);
byId('download-original').addEventListener('click', () => { if (state.original) download(state.original, 'text/plain;charset=utf-8', '-original.wif'); });
byId('download-current').addEventListener('click', () => { if (!state.busy && state.source) download(state.source, 'text/plain;charset=utf-8', '-current.wif'); });
byId('download-project').addEventListener('click', () => {
  if (!state.model || state.busy) return;
  try {
    const project = createFullProject({source: state.source, originalSource: state.original, limit: state.limit,
      startPick: state.start, endPick: state.end, maxChanges: state.maxChanges, lockedPicks: [...state.lockedPicks]});
    const text = JSON.stringify(project, null, 2) + String.fromCharCode(10);
    if (encoder.encode(text).byteLength > MAX_PROJECT_BYTES) throw new RangeError('工程 JSON 超过 3 MiB，请分开下载两份 WIF。');
    download(text, 'application/json;charset=utf-8', '-project.json');
  } catch (error) { say(error.message, true); }
});
for (const [id, preview] of [['view-current', false], ['view-candidate', true]]) byId(id).addEventListener('click', () => { if (state.busy || (preview && !state.candidate?.model)) return; state.preview = preview; state.selectedViolation = -1; invalidateRaster(); render(); });
for (const [id, face] of [['face-front', false], ['face-back', true]]) byId(id).addEventListener('click', () => { state.face = face; invalidateRaster(); render(); });
for (const [id, axis] of [['axis-weft', 'weft'], ['axis-warp', 'warp']]) byId(id).addEventListener('click', () => { state.axis = axis; render(); });
byId('line-number').addEventListener('input', (event) => { if (state.axis === 'weft') state.row = Number(event.target.value) - 1; else state.column = Number(event.target.value) - 1; state.selectedViolation = -1; render(); });
byId('bad-line').addEventListener('change', (event) => { if (event.target.value === '') return; const line = Number(event.target.value); const analysis = currentView().analysis; const index = analysis.violations.findIndex((span) => span.axis === state.axis && span.line === line); if (index >= 0) jumpTo(analysis.violations[index], index); });
for (const [id, step] of [['previous-violation', -1], ['next-violation', 1]]) byId(id).addEventListener('click', () => {
  const spans = currentView().analysis?.violations; if (!spans?.length) return;
  const index = state.selectedViolation < 0 ? (step > 0 ? 0 : spans.length - 1) : (state.selectedViolation + step + spans.length) % spans.length;
  jumpTo(spans[index], index);
});
for (const id of ['float-limit', 'start-pick', 'end-pick', 'max-changes']) byId(id).addEventListener('input', () => {
  if (state.busy || !state.model) return;
  state.limit = Number(byId('float-limit').value); state.start = Number(byId('start-pick').value) - 1; state.end = Number(byId('end-pick').value) - 1;
  if (state.start > state.end) { if (id === 'start-pick') state.end = state.start; else state.start = state.end; }
  state.maxChanges = Number(byId('max-changes').value); state.candidate = null; state.preview = false; invalidateRaster(); render();
  say(state.analysis.limit !== state.limit ? '上限已更改；图上仍为上次 F=' + state.analysis.limit + ' 的诊断，请点击“分析全稿”更新。' : '修补范围或预算已更新，旧候选已清除。当前 WIF 未改。');
});
byId('canvas-scale').addEventListener('change', scheduleDraw);
byId('full-grid').addEventListener('click', (event) => {
  if (!state.model || !state.fit) return;
  const bounds = event.currentTarget.getBoundingClientRect(); const horizontal = event.clientX - bounds.left; const vertical = event.clientY - bounds.top;
  const {left, top, scale, width, height} = state.fit;
  if (horizontal < left || horizontal >= left + width || vertical < top || vertical >= top + height) return;
  state.column = Math.min(state.model.columns - 1, Math.floor((horizontal - left) / scale)); state.row = Math.min(state.model.rows - 1, Math.floor((vertical - top) / scale)); state.selectedViolation = -1; render();
});
byId('line-grid').addEventListener('click', (event) => {
  if (!state.model || !state.local) return;
  const bounds = event.currentTarget.getBoundingClientRect(); const offset = Math.floor((event.clientX - bounds.left - 6) / state.local.cellWidth);
  if (offset < 0 || offset >= state.local.count) return;
  if (state.axis === 'weft') state.column = state.local.start + offset; else state.row = state.local.start + offset;
  state.selectedViolation = -1; render();
});
for (const id of ['full-grid', 'line-grid']) byId(id).addEventListener('keydown', (event) => {
  if (!state.model || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  if (id === 'line-grid') {
    const key = state.axis === 'weft' ? 'column' : 'row'; const length = state.axis === 'weft' ? state.model.columns : state.model.rows;
    state[key] = event.key === 'Home' ? 0 : event.key === 'End' ? length - 1 : Math.max(0, Math.min(length - 1, state[key] + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1)));
  } else {
    if (event.key === 'ArrowLeft') state.column = Math.max(0, state.column - 1);
    if (event.key === 'ArrowRight') state.column = Math.min(state.model.columns - 1, state.column + 1);
    if (event.key === 'ArrowUp') state.row = Math.max(0, state.row - 1);
    if (event.key === 'ArrowDown') state.row = Math.min(state.model.rows - 1, state.row + 1);
    if (event.key === 'Home') state.column = 0;
    if (event.key === 'End') state.column = state.model.columns - 1;
  }
  state.selectedViolation = -1; render();
});
if (typeof ResizeObserver === 'function') { const observer = new ResizeObserver(scheduleDraw); observer.observe(byId('full-grid')); observer.observe(byId('line-grid')); }
window.addEventListener('resize', scheduleDraw);
window.addEventListener('pagehide', () => { state.operation += 1; stopWorker(); if (drawFrame !== null) cancelAnimationFrame(drawFrame); });
render();
