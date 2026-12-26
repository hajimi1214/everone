import { buildLines, defaultScene, inkColor, invertOperations, renderInkSvg, transformPoint, validateScene } from './engine.mjs';

const ids = ['paper', 'ink-lines', 'base-lines', 'brush-guide', 'status', 'progress', 'progress-label',
  'position-label', 'play', 'reverse', 'end', 'axis-x', 'axis-y', 'brush-width', 'width-value',
  'brush-center', 'center-value', 'brush-amount', 'amount-value', 'add', 'operations', 'step-count',
  'undo', 'redo', 'append-return', 'line-count', 'line-value', 'palette', 'print-title', 'export-svg',
  'export-score', 'load-score', 'file', 'clear', 'demo', 'show-base', 'sample-status', 'return-status'];
const nodes = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
const svgNamespace = 'http://www.w3.org/2000/svg';
let scene = defaultScene();
let cursor = scene.operations.length;
let axis = 'x';
let history = [];
let future = [];
let drag = null;
let animation = null;
let queued = false;
let limited = false;
let titleInvalid = false;
let revision = 0;
let importGeneration = 0;

function tell(message) {
  nodes.status.textContent = message;
}

function stopPlayback() {
  if (animation !== null) cancelAnimationFrame(animation.frame);
  animation = null;
  nodes.play.textContent = '从头回演 ▶';
}

function commit(next, message) {
  const clean = validateScene(next);
  stopPlayback();
  if (drag !== null) {
    const pointerId = drag.pointerId;
    drag = null;
    if (nodes.paper.hasPointerCapture(pointerId)) nodes.paper.releasePointerCapture(pointerId);
  }
  history.push(structuredClone(scene));
  if (history.length > 60) history.shift();
  future = [];
  scene = clean;
  cursor = scene.operations.length;
  titleInvalid = false;
  revision += 1;
  importGeneration += 1;
  render();
  tell(message);
}

function pathData(points) {
  return points.map((point, index) => (index ? 'L' : 'M')
    + (500 + point.x * 445).toFixed(3) + ',' + (500 + point.y * 445).toFixed(3)).join(' ');
}

function drawLines(group, lines, palette, base = false) {
  while (group.children.length > lines.length) group.lastElementChild.remove();
  lines.forEach((points, index) => {
    let path = group.children[index];
    if (!path) {
      path = document.createElementNS(svgNamespace, 'path');
      group.append(path);
    }
    path.setAttribute('d', pathData(points));
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', base ? '#8e9b90' : inkColor(palette, index, lines.length));
    path.setAttribute('stroke-width', base ? '0.8' : '1.5');
    if (base) path.setAttribute('stroke-dasharray', '3 6');
  });
}

function canAdd() {
  return drag === null && animation === null && Math.abs(cursor - scene.operations.length) < 1e-8
    && scene.operations.length < 24;
}

function render(updateControls = true) {
  const view = drag === null ? scene : { ...scene, operations: [...scene.operations, drag.operation] };
  const progress = drag === null ? cursor : view.operations.length;
  const sampled = buildLines(view, { progress, tolerance: 0.001, maxPoints: 2049 });
  limited = sampled.limited;
  drawLines(nodes['ink-lines'], sampled.lines, scene.palette);
  if (nodes['show-base'].checked) {
    const base = buildLines(scene, { progress: 0, tolerance: 0.001, maxPoints: 2049 });
    drawLines(nodes['base-lines'], base.lines, scene.palette, true);
  } else nodes['base-lines'].replaceChildren();
  if (drag !== null) {
    const position = 500 + drag.operation.center * 445;
    nodes['brush-guide'].setAttribute('d', axis === 'x'
      ? 'M55 ' + position + ' H945' : 'M' + position + ' 55 V945');
  } else nodes['brush-guide'].setAttribute('d', '');
  nodes['position-label'].textContent = drag !== null ? '下一笔 · 预览中'
    : '第 ' + cursor.toFixed(cursor % 1 ? 2 : 0) + ' / ' + scene.operations.length + ' 笔';
  nodes['progress-label'].textContent = cursor.toFixed(2) + ' / ' + scene.operations.length;
  nodes.progress.max = String(scene.operations.length || 1);
  nodes.progress.value = String(cursor);
  nodes.progress.disabled = drag !== null || scene.operations.length === 0;
  nodes['sample-status'].textContent = limited ? '曲线过密，采样到达上限；请减弱或减少笔触后再导出。'
    : scene.lineCount + ' 条线 · ' + sampled.pointCount.toLocaleString('zh-CN') + ' 个采样点';
  nodes['export-svg'].disabled = limited || drag !== null || animation !== null || titleInvalid;
  nodes['export-score'].disabled = drag !== null || titleInvalid;
  nodes.add.disabled = !canAdd();
  nodes['append-return'].disabled = drag !== null || animation !== null || scene.operations.length === 0
    || scene.operations.length > 12 || Math.abs(cursor - scene.operations.length) > 1e-8;
  nodes.undo.disabled = history.length === 0 || drag !== null;
  nodes.redo.disabled = future.length === 0 || drag !== null;
  nodes['step-count'].textContent = scene.operations.length + ' / 24';
  if (!updateControls) return;
  nodes['line-count'].value = String(scene.lineCount);
  nodes['line-value'].textContent = String(scene.lineCount);
  nodes.palette.value = scene.palette;
  nodes['print-title'].value = scene.title;
  nodes['print-title'].removeAttribute('aria-invalid');
  renderScore();
  const inverse = invertOperations(scene.operations);
  let maximum = 0;
  for (const point of [{ x: -0.8, y: -0.8 }, { x: 0, y: 0 }, { x: 0.8, y: 0.8 },
    { x: -0.4, y: 0.3 }, { x: 0.6, y: -0.2 }]) {
    const forward = transformPoint(point, scene.operations);
    const restored = transformPoint(forward, inverse);
    maximum = Math.max(maximum, Math.hypot(restored.x - point.x, restored.y - point.y));
  }
  nodes['return-status'].textContent = '本谱的五个核对点，逆序反推后最大回位差为 '
    + maximum.toExponential(2) + ' 个坐标单位。这是浮点点运算核对，不是整张折线画面的精度证明。';
}

function renderScore() {
  nodes.operations.replaceChildren();
  scene.operations.forEach((operation, index) => {
    const row = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'step-name';
    const number = document.createElement('strong');
    number.textContent = String(index + 1).padStart(2, '0');
    name.append(number, document.createTextNode((operation.axis === 'x' ? '横推' : '纵推') + ' '
      + (operation.amount >= 0 ? '+' : '') + operation.amount.toFixed(2)
      + ' · 中心 ' + operation.center.toFixed(2) + ' · 宽 ' + operation.width.toFixed(2)));
    const actions = document.createElement('div');
    actions.className = 'step-actions';
    for (const [action, label, meaning] of [['up', '↑', '前移'], ['down', '↓', '后移'],
      ['invert', '±', '反向'], ['delete', '移去', '移去']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.dataset.action = action;
      button.dataset.index = String(index);
      button.setAttribute('aria-label', meaning + '第 ' + (index + 1) + ' 笔');
      button.disabled = action === 'up' && index === 0 || action === 'down' && index === scene.operations.length - 1;
      actions.append(button);
    }
    row.append(name, actions);
    nodes.operations.append(row);
  });
  if (scene.operations.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-score';
    empty.textContent = '谱还是空的。给直线借一阵风。';
    nodes.operations.append(empty);
  }
}

function queuePaint() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; render(false); });
}

function brushValues() {
  return { axis, center: Number(nodes['brush-center'].value),
    width: Number(nodes['brush-width'].value), amount: Number(nodes['brush-amount'].value) };
}

function syncBrush() {
  nodes['width-value'].textContent = Number(nodes['brush-width'].value).toFixed(2);
  nodes['center-value'].textContent = Number(nodes['brush-center'].value).toFixed(2);
  nodes['amount-value'].textContent = Number(nodes['brush-amount'].value).toFixed(2);
}

for (const direction of ['x', 'y']) nodes['axis-' + direction].addEventListener('click', () => {
  axis = direction;
  for (const candidate of ['x', 'y']) {
    nodes['axis-' + candidate].classList.toggle('selected', candidate === direction);
    nodes['axis-' + candidate].setAttribute('aria-pressed', String(candidate === direction));
  }
});
for (const id of ['brush-width', 'brush-center', 'brush-amount']) nodes[id].addEventListener('input', syncBrush);
nodes.add.addEventListener('click', () => {
  if (!canAdd()) return;
  commit({ ...scene, operations: [...scene.operations, brushValues()] }, '已写入一笔。可重排，再看线怎样回应。');
});

function pointerCoordinate(event) {
  const rectangle = nodes.paper.getBoundingClientRect();
  return { x: ((event.clientX - rectangle.left) / rectangle.width * 1000 - 500) / 445,
    y: ((event.clientY - rectangle.top) / rectangle.height * 1000 - 500) / 445 };
}

nodes.paper.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary) return;
  if (!canAdd()) { tell('请先暂停、到末笔，或移去一些笔触；每份谱最多 24 笔。'); return; }
  const start = pointerCoordinate(event);
  if (Math.abs(start.x) > 1 || Math.abs(start.y) > 1) return;
  event.preventDefault();
  drag = { pointerId: event.pointerId, start, operation: { axis,
    center: axis === 'x' ? start.y : start.x, width: Number(nodes['brush-width'].value), amount: 0 } };
  nodes.paper.setPointerCapture(event.pointerId);
  nodes.paper.focus({ preventScroll: true });
  tell('拖动预览中；松开才写入谱。按 Escape 可取消。');
  render(false);
});
nodes.paper.addEventListener('pointermove', event => {
  if (drag === null || drag.pointerId !== event.pointerId) return;
  const point = pointerCoordinate(event);
  drag.operation.amount = Math.max(-0.65, Math.min(0.65, axis === 'x' ? point.x - drag.start.x : point.y - drag.start.y));
  queuePaint();
});
nodes.paper.addEventListener('pointerup', event => {
  if (drag === null || drag.pointerId !== event.pointerId) return;
  const operation = { ...drag.operation };
  drag = null;
  if (nodes.paper.hasPointerCapture(event.pointerId)) nodes.paper.releasePointerCapture(event.pointerId);
  if (Math.abs(operation.amount) < 0.005) { render(false); tell('这一笔太轻，未写入谱。'); return; }
  commit({ ...scene, operations: [...scene.operations, operation] }, '已留下这一笔风。');
});
function cancelGesture() {
  if (drag === null) return;
  const pointerId = drag.pointerId;
  drag = null;
  if (nodes.paper.hasPointerCapture(pointerId)) nodes.paper.releasePointerCapture(pointerId);
  render(false);
  tell('已取消这次拖动，谱未改变。');
}
nodes.paper.addEventListener('pointercancel', cancelGesture);
nodes.paper.addEventListener('lostpointercapture', cancelGesture);
document.addEventListener('keydown', event => { if (event.key === 'Escape') { cancelGesture(); stopPlayback(); render(false); } });

nodes.operations.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const index = Number(button.dataset.index);
  const operations = structuredClone(scene.operations);
  let focusIndex = index;
  if (button.dataset.action === 'up' || button.dataset.action === 'down') {
    focusIndex = index + (button.dataset.action === 'up' ? -1 : 1);
    [operations[index], operations[focusIndex]] = [operations[focusIndex], operations[index]];
  } else if (button.dataset.action === 'invert') operations[index].amount *= -1;
  else { operations.splice(index, 1); focusIndex = Math.min(index, operations.length - 1); }
  commit({ ...scene, operations }, '笔触谱已改写；先后与方向都会留在图里。');
  const target = nodes.operations.children[focusIndex]?.querySelector('button:not(:disabled)');
  if (target) target.focus({ preventScroll: true });
  else nodes.add.focus({ preventScroll: true });
});

function travel(destination) {
  if (drag !== null) return;
  stopPlayback();
  const start = cursor;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(start - destination) < 0.001) {
    cursor = destination;
    render(false);
    tell(destination === 0 ? '已沿原路退回起稿。' : '已到达谱的末笔。');
    return;
  }
  const duration = Math.max(900, Math.abs(destination - start) * 650);
  const started = performance.now();
  animation = { frame: 0 };
  const tick = now => {
    if (animation === null) return;
    const fraction = Math.max(0, Math.min(1, (now - started) / duration));
    cursor = start + (destination - start) * fraction;
    render(false);
    nodes.play.textContent = '暂停 ■';
    if (fraction < 1) animation.frame = requestAnimationFrame(tick);
    else {
      stopPlayback(); render(false);
      tell(destination === 0 ? '已沿原路退回起稿；笔触谱仍完整保留。' : '回演到达末笔，可继续推墨。');
    }
  };
  animation.frame = requestAnimationFrame(tick);
}
nodes.play.addEventListener('click', () => {
  if (animation !== null) { stopPlayback(); render(false); tell('已暂停，可翻阅此刻或下载 SVG。'); return; }
  cursor = 0;
  travel(scene.operations.length);
});
nodes.reverse.addEventListener('click', () => travel(0));
nodes.end.addEventListener('click', () => { stopPlayback(); cancelGesture(); cursor = scene.operations.length; render(false); tell('已到末笔。'); });
nodes.progress.addEventListener('input', () => { stopPlayback(); cursor = Number(nodes.progress.value); render(false); });
nodes['append-return'].addEventListener('click', () => {
  if (nodes['append-return'].disabled) return;
  commit({ ...scene, operations: [...scene.operations, ...invertOperations(scene.operations)] }, '已把逆序、反向的归路追加到谱里。可从头回演这个来回。');
});
for (const direction of ['undo', 'redo']) nodes[direction].addEventListener('click', () => {
  const from = direction === 'undo' ? history : future;
  const to = direction === 'undo' ? future : history;
  if (!from.length) return;
  stopPlayback(); cancelGesture(); to.push(structuredClone(scene)); scene = from.pop();
  cursor = scene.operations.length; revision += 1; importGeneration += 1; titleInvalid = false;
  render(); tell(direction === 'undo' ? '已撤销，原谱回来了。' : '已重做。');
});
nodes['line-count'].addEventListener('change', () => commit({ ...scene, lineCount: Number(nodes['line-count'].value) }, '已换一束线；笔触顺序未改。'));
nodes['line-count'].addEventListener('input', () => { nodes['line-value'].textContent = nodes['line-count'].value; });
nodes.palette.addEventListener('change', () => commit({ ...scene, palette: nodes.palette.value }, '墨色已换，变形与谱未改。'));
nodes['show-base'].addEventListener('change', () => render(false));
nodes['print-title'].addEventListener('input', () => {
  titleInvalid = true; revision += 1;
  nodes['export-svg'].disabled = true; nodes['export-score'].disabled = true;
});
nodes['print-title'].addEventListener('change', () => {
  try { commit({ ...scene, title: nodes['print-title'].value }, '印版已命名。'); }
  catch (error) { nodes['print-title'].setAttribute('aria-invalid', 'true'); tell('名字尚未采用：' + error.message); }
});

function download(text, mime, filename) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
nodes['export-score'].addEventListener('click', () => {
  try { download(JSON.stringify(validateScene(scene), null, 2) + String.fromCharCode(10), 'application/json', 'inkback-score.json'); tell('完整笔触谱已另存 JSON；也保留当前游标之后的操作，不是当前回放截图。'); }
  catch (error) { tell('保存失败：' + error.message); }
});
nodes['export-svg'].addEventListener('click', () => {
  if (limited || drag !== null || animation !== null || titleInvalid) return;
  try { download(renderInkSvg(scene, { progress: cursor }), 'image/svg+xml', 'inkback-print.svg'); tell('已下载进度 ' + cursor.toFixed(2) + ' 的矢量线稿。它是采样路径，不是位图截图。'); }
  catch (error) { tell('SVG 未导出：' + error.message); }
});
nodes['load-score'].addEventListener('click', () => nodes.file.click());
nodes.file.addEventListener('change', async () => {
  const file = nodes.file.files?.[0]; nodes.file.value = '';
  if (!file) return;
  const generation = ++importGeneration;
  const expected = revision;
  if (file.size > 65536) { tell('谱超过 64 KiB，原作未改。'); return; }
  try {
    const text = await file.text();
    if (generation !== importGeneration) return;
    if (expected !== revision || drag !== null) { tell('读取期间有过编辑，未替换当前作。请重新选择文件以明确导入。'); return; }
    const candidate = validateScene(JSON.parse(text));
    commit(candidate, '谱已完整导入；来源文件未改，可在本页撤销这次替换。');
  } catch (error) { if (generation === importGeneration) tell('导入未采用，原作完整保留：' + error.message); }
});
nodes.clear.addEventListener('click', () => commit({ ...scene, operations: [] }, '已换成直线起稿；本页可撤销。'));
nodes.demo.addEventListener('click', () => commit(defaultScene(), '演示谱已载入；本页可撤销替换。'));
document.addEventListener('visibilitychange', () => { if (document.hidden) { stopPlayback(); cancelGesture(); render(false); } });
syncBrush();
render();
tell('演示谱已展开。可拖动纸面再借一阵风，或从头回演它的来路。');
