import { errors, initialPhase, reconstruct, starterProject, validateProject } from './engine.mjs';
import { phaseQuantizationCurve, quantizePhase } from './phasequant.mjs';

const element = id => document.getElementById(id);
const searchMethods = { projection: '交替幅度投影', gradient: '精确相位梯度', quantized: '有限相位码本搜索' };
const elements = {
  targetCanvases: [element('target-one'), element('target-two')],
  reconstructions: [element('reconstruction-one'), element('reconstruction-two')],
  distanceInputs: [element('distance-one'), element('distance-two')],
  distanceLabels: [element('distance-one-label'), element('distance-two-label')],
  planeCaptions: [element('plane-one-caption'), element('plane-two-caption')],
  errorValues: [element('error-one'), element('error-two')],
  errorStarts: [element('error-start-one'), element('error-start-two')],
  selectButtons: [element('select-plane-one'), element('select-plane-two')]
};

let project = starterProject();
let workingPhase = initialPhase(project.size, project.seed);
let phaseIsMeaningful = false;
let activePlane = 0;
let drawingMode = 'draw';
let drawPointer = null;
let drawLast = null;
let runSequence = 0;
let activeRun = null;
let modelRevision = 0;
let editRevision = 0;
let lastRunState = 'idle';
let currentResult = null;
let quantizationCurve = null;
let quantizationDirty = false;
let fitRevision = -1;
let depthFrame = 0;
let importGeneration = 0;

function displayNumber(value, places = 2) {
  return String(Number(value.toFixed(places)));
}

function toneForPlane(index) {
  return index === 0 ? [77, 224, 219] : [255, 174, 121];
}

function renderTarget(index) {
  const canvas = elements.targetCanvases[index];
  const context = canvas.getContext('2d');
  const image = context.createImageData(project.size, project.size);
  const tone = toneForPlane(index);
  const values = project.targets[index];
  for (let pixel = 0; pixel < values.length; pixel += 1) {
    const strength = values[pixel];
    const offset = pixel * 4;
    image.data[offset] = Math.round(5 + (tone[0] - 5) * strength);
    image.data[offset + 1] = Math.round(5 + (tone[1] - 5) * strength);
    image.data[offset + 2] = Math.round(10 + (tone[2] - 10) * strength);
    image.data[offset + 3] = 255;
  }
  context.putImageData(image, 0, 0);
}

function renderIntensity(canvas, intensity) {
  const context = canvas.getContext('2d');
  const image = context.createImageData(project.size, project.size);
  for (let pixel = 0; pixel < intensity.length; pixel += 1) {
    const level = intensity[pixel] / (1 + intensity[pixel]);
    const offset = pixel * 4;
    const channel = Math.round(255 * level);
    image.data[offset] = channel;
    image.data[offset + 1] = channel;
    image.data[offset + 2] = channel;
    image.data[offset + 3] = 255;
  }
  context.putImageData(image, 0, 0);
}

function hueToRgb(hue) {
  const sector = hue * 6;
  const position = sector % 1;
  const descending = Math.round(255 * (1 - position));
  const ascending = Math.round(255 * position);
  const index = Math.floor(sector) % 6;
  return index === 0 ? [255, ascending, 0]
    : index === 1 ? [descending, 255, 0]
      : index === 2 ? [0, 255, ascending]
        : index === 3 ? [0, descending, 255]
          : index === 4 ? [ascending, 0, 255] : [255, 0, descending];
}

function renderPhase(canvas, phase = workingPhase) {
  const context = canvas.getContext('2d');
  const image = context.createImageData(project.size, project.size);
  for (let pixel = 0; pixel < phase.length; pixel += 1) {
    const hue = (phase[pixel] + Math.PI) / (Math.PI * 2);
    const color = hueToRgb(hue - Math.floor(hue));
    const offset = pixel * 4;
    image.data[offset] = color[0];
    image.data[offset + 1] = color[1];
    image.data[offset + 2] = color[2];
    image.data[offset + 3] = 255;
  }
  context.putImageData(image, 0, 0);
}

function renderQuantization() {
  if (quantizationDirty && drawPointer !== null) {
    element('phase-bits-reading').textContent = '绘制结束后更新';
    return;
  }
  const curve = quantizationDirty ? phaseQuantizationCurve(workingPhase, project.size, project.targets, project.distances)
    : quantizationCurve ??= phaseQuantizationCurve(workingPhase, project.size, project.targets, project.distances);
  quantizationCurve = curve;
  const selectedBits = Number(element('phase-bits').value);
  const selected = curve.levels[selectedBits - 1];
  const quantized = quantizePhase(workingPhase, selectedBits);
  renderPhase(element('quantized-phase-map'), quantized);
  element('phase-bits-reading').textContent = selectedBits + ' bit · ' + selected.levels + ' 个相位级';
  element('phase-continuous-one').textContent = curve.continuous[0].toFixed(6);
  element('phase-continuous-two').textContent = curve.continuous[1].toFixed(6);
  element('phase-limited-one').textContent = selected.errors[0].toFixed(6);
  element('phase-limited-two').textContent = selected.errors[1].toFixed(6);
  const rows = element('phase-level-rows');
  rows.replaceChildren();
  for (const entry of curve.levels) {
    const row = document.createElement('tr');
    const depth = document.createElement('th');
    depth.scope = 'row';
    depth.textContent = entry.bits + ' bit · ' + entry.levels + ' 级';
    const near = document.createElement('td');
    near.textContent = entry.errors[0].toFixed(6);
    const far = document.createElement('td');
    far.textContent = entry.errors[1].toFixed(6);
    if (entry.bits === selectedBits) row.classList.add('selected-level');
    row.append(depth, near, far);
    rows.append(row);
  }
  quantizationDirty = false;
}

function refreshFieldViews() {
  const selectedDepth = Number(element('depth').value);
  const fields = new Map();
  const fieldAt = distance => {
    if (!fields.has(distance)) fields.set(distance, reconstruct(workingPhase, project.size, distance));
    return fields.get(distance);
  };
  const selectedIntensity = fieldAt(selectedDepth);
  renderIntensity(element('depth-preview'), selectedIntensity);
  for (let plane = 0; plane < 2; plane += 1) {
    const distance = project.distances[plane];
    const output = fieldAt(distance);
    renderIntensity(elements.reconstructions[plane], output);
    elements.distanceLabels[plane].textContent = displayNumber(distance);
    elements.planeCaptions[plane].textContent = distance === 0
      ? 'τ = 0：任一相位均为均匀强度 1。'
      : fitRevision === modelRevision
        ? '当前相位传播值；不是目标副本。'
        : phaseIsMeaningful ? '目标或深度已变；相位保留，误差待更新。'
          : '起始种子相位的传播值；尚未搜索。';
  }
  renderPhase(element('phase-map'));
  renderQuantization();
  element('depth-reading').textContent = 'τ = ' + displayNumber(selectedDepth);
  element('depth-live-caption').textContent = '实际场强 / τ ' + displayNumber(selectedDepth);
  element('depth-preview').setAttribute('aria-label', '从当前共享相位实际传播到归一化深度 τ = '
    + displayNumber(selectedDepth) + ' 的数字强度图。');
  element('depth-note').textContent = selectedDepth === 0
    ? 'τ = 0：纯相位传播给出均匀强度 1，与相位图样无关。'
    : project.distances[0] === project.distances[1]
      ? '两个目标的 τ 相同：实际重建是同一幅，不同图样只能折中。'
      : '同一相位在 τ = ' + displayNumber(selectedDepth) + ' 的实际传播强度；不是两张图混合。';
}

function updateDrawingControls() {
  for (let plane = 0; plane < 2; plane += 1) {
    elements.selectButtons[plane].classList.toggle('active', plane === activePlane);
    elements.selectButtons[plane].setAttribute('aria-pressed', String(plane === activePlane));
    elements.targetCanvases[plane].setAttribute('aria-label',
      (plane === 0 ? '近层青色' : '远层暖橙色') + '目标绘制画布，64乘64像素。' + (plane === activePlane ? ' 当前编辑层。' : ''));
    renderTarget(plane);
  }
  element('draw-mode').classList.toggle('active', drawingMode === 'draw');
  element('erase-mode').classList.toggle('active', drawingMode === 'erase');
  element('draw-mode').setAttribute('aria-pressed', String(drawingMode === 'draw'));
  element('erase-mode').setAttribute('aria-pressed', String(drawingMode === 'erase'));
}

function renderReadouts() {
  const isCurrent = currentResult !== null && fitRevision === modelRevision;
  if (isCurrent) {
    elements.errorValues.forEach((node, index) => { node.textContent = currentResult.errors[index].toFixed(6); });
    elements.errorStarts.forEach((node, index) => {
      node.textContent = currentResult.initialErrors === null ? '依当前目标重新核算'
        : '本轮起点 ' + currentResult.initialErrors[index].toFixed(6);
    });
    const average = (currentResult.errors[0] + currentResult.errors[1]) / 2;
    const conclusion = activeRun !== null ? '正在搜索' : lastRunState === 'complete' ? '本轮已完成' : '本轮已停止';
    element('fit-status').textContent = currentResult.initialErrors === null
      ? (phaseIsMeaningful ? '工程相位已恢复，已依当前目标重算误差' : '种子相位起点，尚未搜索')
        + '（平均 ' + average.toFixed(6) + '）；未恢复任何最优性证明。'
      : conclusion + '：已迭代 ' + currentResult.iteration + ' / '
        + project.iterations + ' 次；本轮最低平均残差出现在第 ' + currentResult.bestIteration
        + ' 次（' + searchMethods[currentResult.method]
        + (currentResult.method === 'quantized' ? ' · ' + currentResult.bits + ' bit' : '')
        + '，MSE 均值 ' + average.toFixed(6) + '）。不是最优性证明。';
  } else {
    elements.errorValues.forEach(node => { node.textContent = '—'; });
    elements.errorStarts.forEach(node => { node.textContent = '本轮起点 —'; });
    element('fit-status').textContent = activeRun !== null
      ? '工作线程已启动；等待首个计算快照。'
      : phaseIsMeaningful
        ? '相位已保留用于预览与续跑；当前模型误差尚未重新计算，不显示旧读数。'
        : '显示种子相位的数字重建；开始搜索后再计算目标误差。';
  }
  const completed = isCurrent && currentResult.initialErrors !== null ? currentResult.iteration : 0;
  const progress = Math.min(100, 100 * completed / project.iterations);
  element('progress-fill').style.width = progress + '%';
  element('progress-track').setAttribute('aria-valuemax', String(project.iterations));
  element('progress-track').setAttribute('aria-valuenow', String(completed));
  element('search-progress').textContent = activeRun === null
    ? lastRunState === 'complete' ? '本轮完成' : lastRunState === 'stopped' ? '已停止 · 保留最近快照' : '尚未运行'
    : currentResult === null ? '正在计算起点' : currentResult.iteration + ' / ' + project.iterations;
  element('start-search').disabled = activeRun !== null;
  element('stop-search').disabled = activeRun === null;
  element('search-method').disabled = activeRun !== null;
  element('phase-bits').disabled = activeRun !== null;
}

function stopWorker(message = null) {
  if (activeRun === null) return;
  const stoppedRun = activeRun;
  activeRun = null;
  lastRunState = 'stopped';
  runSequence += 1;
  stoppedRun.worker.terminate();
  element('progress-fill').style.width = currentResult === null ? '0%' :
    Math.min(100, 100 * currentResult.iteration / Math.max(1, project.iterations)) + '%';
  if (message !== null) element('file-status').textContent = message;
  renderReadouts();
}

function invalidateModel(reason) {
  modelRevision += 1;
  editRevision += 1;
  quantizationCurve = null;
  quantizationDirty = true;
  stopWorker();
  currentResult = null;
  fitRevision = -1;
  lastRunState = 'idle';
  renderReadouts();
  refreshFieldViews();
  renderQuantization();
  element('fit-status').textContent = (phaseIsMeaningful
    ? '模型已修改；保留当前有效相位，但旧误差已作废。'
    : '模型已修改；保留种子相位预览，误差尚未计算。') + reason;
}

function setDistance(plane) {
  const input = elements.distanceInputs[plane];
  const value = Number(input.value);
  if (!Number.isFinite(value) || value < 8 || value > 200) {
    input.value = String(project.distances[plane]);
    element('file-status').textContent = '深度须在 8–200 之间；工程与图样未更改。';
    return;
  }
  if (project.distances[plane] === value) return;
  project.distances[plane] = value;
  input.value = String(value);
  invalidateModel('新的两个目标深度已应用。');
}

function setSeed() {
  const input = element('seed');
  const value = Number(input.value);
  if (!Number.isInteger(value) || value < 1 || value > 4294967295) {
    input.value = String(project.seed);
    element('file-status').textContent = '种子须为 1–4294967295 的整数。';
    return;
  }
  if (value === project.seed) return;
  project.seed = value;
  if (project.phase === null) {
    workingPhase = initialPhase(project.size, project.seed);
    phaseIsMeaningful = false;
  }
  invalidateModel('新的种子仅用于尚无已保存相位时的起点。');
}

function setIterations() {
  const input = element('iterations');
  const value = Number(input.value);
  if (!Number.isInteger(value) || value < 1 || value > 500) {
    input.value = String(project.iterations);
    element('file-status').textContent = '每轮迭代须为 1–500 次。';
    return;
  }
  if (value === project.iterations) return;
  project.iterations = value;
  invalidateModel('已更新本轮计算预算。');
}

function paintAt(canvas, clientX, clientY) {
  const rectangle = canvas.getBoundingClientRect();
  const column = Math.max(0, Math.min(project.size - 1,
    Math.floor((clientX - rectangle.left) * project.size / rectangle.width)));
  const row = Math.max(0, Math.min(project.size - 1,
    Math.floor((clientY - rectangle.top) * project.size / rectangle.height)));
  const radius = Number(element('brush-size').value) - 1;
  const replacement = drawingMode === 'draw' ? 1 : 0;
  let changed = false;
  const previous = drawLast ?? { column, row };
  const steps = Math.max(1, Math.abs(column - previous.column), Math.abs(row - previous.row));
  for (let step = 0; step <= steps; step += 1) {
    const brushX = Math.round(previous.column + (column - previous.column) * step / steps);
    const brushY = Math.round(previous.row + (row - previous.row) * step / steps);
    for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
      for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
        if (offsetX * offsetX + offsetY * offsetY > radius * radius) continue;
        const targetX = brushX + offsetX;
        const targetY = brushY + offsetY;
        if (targetX < 0 || targetY < 0 || targetX >= project.size || targetY >= project.size) continue;
        const index = targetY * project.size + targetX;
        if (project.targets[activePlane][index] === replacement) continue;
        project.targets[activePlane][index] = replacement;
        changed = true;
      }
    }
  }
  drawLast = { column, row };
  return changed;
}

function prepareDraw(canvas, event) {
  if (event.button !== 0 || drawPointer !== null) return;
  event.preventDefault();
  editRevision += 1;
  activePlane = elements.targetCanvases.indexOf(canvas);
  updateDrawingControls();
  drawLast = null;
  drawPointer = event.pointerId;
  canvas.setPointerCapture(drawPointer);
  if (paintAt(canvas, event.clientX, event.clientY)) {
    invalidateModel('当前目标已绘制；相位保留，须重新搜索才有新误差。');
    renderTarget(activePlane);
  }
}

function continueDraw(canvas, event) {
  if (drawPointer !== event.pointerId) return;
  if (paintAt(canvas, event.clientX, event.clientY)) {
    if (fitRevision === modelRevision) invalidateModel('当前目标已绘制；相位保留，须重新搜索才有新误差。');
    else {
      modelRevision += 1;
      editRevision += 1;
      quantizationCurve = null;
      quantizationDirty = true;
      currentResult = null;
      fitRevision = -1;
      refreshFieldViews();
      renderReadouts();
      element('fit-status').textContent = phaseIsMeaningful
        ? '当前目标已绘制；相位保留，旧误差已作废。' : '当前目标已绘制；种子相位供预览，误差待搜索。';
    }
    renderTarget(activePlane);
  }
}

function finishDraw(event) {
  if (drawPointer === event.pointerId) {
    drawPointer = null;
    drawLast = null;
    if (quantizationDirty) renderQuantization();
  }
}

function beginSearch() {
  if (activeRun !== null) return;
  editRevision += 1;
  const id = ++runSequence;
  const snapshot = validateProject({ ...project, phase: Array.from(workingPhase) });
  const method = element('search-method').value;
  const bits = Number(element('phase-bits').value);
  const worker = new Worker('./worker.mjs', { type: 'module' });
  const run = { id, worker, method, bits, complete: false, revision: modelRevision };
  activeRun = run;
  lastRunState = 'running';
  currentResult = null;
  fitRevision = modelRevision;
  element('progress-fill').style.width = '0%';
  element('search-progress').textContent = '正在计算起点';
  worker.addEventListener('message', event => {
    const message = event.data;
    if (message.id !== id || activeRun !== run || run.revision !== modelRevision) return;
    if (message.type === 'error') {
      stopWorker();
      element('fit-status').textContent = '本轮计算失败：' + message.error + '；原相位仍保留。';
      return;
    }
    workingPhase = Float64Array.from(message.phase);
    project.phase = Array.from(workingPhase);
    quantizationCurve = null;
    quantizationDirty = true;
    editRevision += 1;
    phaseIsMeaningful = true;
    currentResult = {
      errors: [...message.errors],
      initialErrors: [...message.initialErrors],
      iteration: message.iteration,
      bestIteration: message.bestIteration,
      method: run.method,
      bits: run.bits
    };
    fitRevision = modelRevision;
    refreshFieldViews();
    renderQuantization();
    if (message.type === 'complete') {
      run.complete = true;
      activeRun = null;
      lastRunState = 'complete';
      worker.terminate();
      renderReadouts();
      element('file-status').textContent = '计算结束；工程保留遇到的最低双目标平均残差相位。';
    } else renderReadouts();
  });
  worker.addEventListener('error', event => {
    if (activeRun !== run) return;
    stopWorker();
    element('fit-status').textContent = '工作线程错误：' + (event.message || '无法完成本轮计算') + '。';
  });
  worker.postMessage({ id, project: snapshot, method, bits });
  renderReadouts();
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function saveProject() {
  try {
    const clean = validateProject(project);
    downloadBlob(new Blob([JSON.stringify(clean) + String.fromCharCode(10)], { type: 'application/json' }), 'palimlight-project.json');
    element('file-status').textContent = '已主动下载完整工程 JSON；只含编辑条件与可选相位，不含搜索证明。';
  } catch (error) {
    element('file-status').textContent = '工程保存失败：' + error.message + '。当前编辑内容仍保留。';
  }
}

function exportPng() {
  const selectedDepth = Number(element('depth').value);
  const image = reconstruct(workingPhase, project.size, selectedDepth);
  const output = document.createElement('canvas');
  output.width = project.size;
  output.height = project.size;
  renderIntensity(output, image);
  output.toBlob(blob => {
    if (blob === null) {
      element('file-status').textContent = '浏览器无法编码 PNG；工程与当前草图未更改。';
      return;
    }
    const depthName = displayNumber(selectedDepth).replace('.', '-');
    downloadBlob(blob, 'palimlight-tau-' + depthName + '-64x64.png');
    element('file-status').textContent = '已下载 τ = ' + displayNumber(selectedDepth)
      + ' 的当前场强灰度 PNG；采用固定的 I / (1 + I) 显示映射。';
  }, 'image/png');
}

function openProjectFile(event) {
  const selected = event.currentTarget.files?.[0];
  const generation = ++importGeneration;
  const selectedRevision = editRevision;
  event.currentTarget.value = '';
  if (!selected) return;
  void selected.text().then(text => {
    if (generation !== importGeneration) return;
    if (selectedRevision !== editRevision) {
      element('file-status').textContent = '读取期间图样或计算条件已改变；导入已取消，当前工作保留。';
      return;
    }
    const clean = validateProject(JSON.parse(text));
    const nextPhase = clean.phase === null ? initialPhase(clean.size, clean.seed) : Float64Array.from(clean.phase);
    const nextErrors = errors(nextPhase, clean.size, clean.targets, clean.distances);
    if (generation !== importGeneration || selectedRevision !== editRevision) {
      element('file-status').textContent = '工程校验期间当前作品已改变；没有替换任何编辑。';
      return;
    }
    stopWorker();
    project = clean;
    workingPhase = nextPhase;
    quantizationCurve = null;
    quantizationDirty = true;
    phaseIsMeaningful = clean.phase !== null;
    modelRevision += 1;
    editRevision += 1;
    lastRunState = 'idle';
    currentResult = { errors: nextErrors, initialErrors: null, iteration: 0, bestIteration: 0 };
    fitRevision = modelRevision;
    activePlane = 0;
    elements.distanceInputs.forEach((input, index) => { input.value = String(clean.distances[index]); });
    element('seed').value = String(clean.seed);
    element('iterations').value = String(clean.iterations);
    element('depth').value = String(clean.distances[0]);
    updateDrawingControls();
    refreshFieldViews();
    renderQuantization();
    renderReadouts();
    element('file-status').textContent = clean.phase === null
      ? '已打开工程；依种子生成起点，已对两目标重新计算误差；没有恢复搜索记录。'
      : '已恢复工程相位并对当前两目标重新计算误差；未恢复搜索记录或最优性证明。';
  }).catch(error => {
    if (generation !== importGeneration) return;
    element('file-status').textContent = '导入失败，当前作品完整保留：' + error.message + '。';
  });
}

elements.targetCanvases.forEach(canvas => {
  canvas.addEventListener('pointerdown', event => prepareDraw(canvas, event));
  canvas.addEventListener('pointermove', event => continueDraw(canvas, event));
  canvas.addEventListener('pointerup', finishDraw);
  canvas.addEventListener('pointercancel', finishDraw);
  canvas.addEventListener('lostpointercapture', finishDraw);
});

elements.selectButtons.forEach((button, index) => button.addEventListener('click', () => {
  if (drawPointer !== null) return;
  editRevision += 1;
  activePlane = index;
  updateDrawingControls();
  if (depthFrame !== 0) cancelAnimationFrame(depthFrame);
  depthFrame = requestAnimationFrame(() => { depthFrame = 0; refreshFieldViews(); });
}));

element('draw-mode').addEventListener('click', () => {
  editRevision += 1;
  drawingMode = 'draw';
  updateDrawingControls();
});
element('erase-mode').addEventListener('click', () => {
  editRevision += 1;
  drawingMode = 'erase';
  updateDrawingControls();
});
element('brush-size').addEventListener('change', () => { editRevision += 1; });
elements.distanceInputs.forEach((_input, index) => {
  elements.distanceInputs[index].addEventListener('change', () => setDistance(index));
});
element('seed').addEventListener('change', setSeed);
element('iterations').addEventListener('change', setIterations);
for (const input of [...elements.distanceInputs, element('seed'), element('iterations')]) {
  input.addEventListener('input', () => { editRevision += 1; });
}
element('depth').addEventListener('input', () => {
  editRevision += 1;
  if (depthFrame !== 0) cancelAnimationFrame(depthFrame);
  depthFrame = requestAnimationFrame(() => { depthFrame = 0; refreshFieldViews(); });
});
element('phase-bits').addEventListener('input', renderQuantization);

element('restore-targets').addEventListener('click', () => {
  const starter = starterProject();
  project.targets = [starter.targets[0], starter.targets[1]];
  project.distances = [...starter.distances];
  elements.distanceInputs.forEach((input, index) => { input.value = String(project.distances[index]); });
  invalidateModel('已恢复两幅示例目标与初始目标深度。');
  updateDrawingControls();
});

element('swap-planes').addEventListener('click', () => {
  [project.targets[0], project.targets[1]] = [project.targets[1], project.targets[0]];
  [project.distances[0], project.distances[1]] = [project.distances[1], project.distances[0]];
  elements.distanceInputs.forEach((input, index) => { input.value = String(project.distances[index]); });
  invalidateModel('目标与对应深度已互换；仍使用同一张相位面。');
  updateDrawingControls();
});

element('start-search').addEventListener('click', () => {
  try { beginSearch(); }
  catch (error) {
    stopWorker();
    element('fit-status').textContent = '无法启动本轮计算：' + error.message + '；当前相位与图样保留。';
  }
});
element('stop-search').addEventListener('click', () => {
  stopWorker();
  element('file-status').textContent = '本轮已停止；保留最近计算快照中的最低残差相位，可继续续跑。';
});
element('save-project').addEventListener('click', saveProject);
element('export-depth').addEventListener('click', exportPng);
element('project-file').addEventListener('change', openProjectFile);

elements.distanceInputs.forEach((input, index) => { input.value = String(project.distances[index]); });
element('seed').value = String(project.seed);
element('iterations').value = String(project.iterations);
element('depth').value = String(project.distances[0]);
currentResult = { errors: errors(workingPhase, project.size, project.targets, project.distances),
  initialErrors: null, iteration: 0, bestIteration: 0 };
fitRevision = modelRevision;
updateDrawingControls();
refreshFieldViews();
renderQuantization();
renderReadouts();
