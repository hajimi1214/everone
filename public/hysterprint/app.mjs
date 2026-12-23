import { createImprint, moveDrive } from './engine.mjs';
import { MAX_STROKES, capturePrint, decodeSession, encodePrint, encodeSession, printMarkup, replayDrives } from './session.mjs';
import { fitTarget } from './inverse.mjs';

const element = id => document.getElementById(id);
const svgNamespace = 'http://www.w3.org/2000/svg';
let imprint = createImprint();
let preview = null;
let draftAnchor = null;
let draftDirection = 0;
let palette = 'carbon';
let layout = 'scatter';
let stamp = null;
let loading = false;
let targetDraft = null;
let fittedTarget = null;
let beforeFit = null;
let paintGesture = null;

function svgNode(name, attributes = {}) {
  const node = document.createElementNS(svgNamespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function renderPath(source = imprint, { proposed = false } = {}) {
  const path = element('drive-path');
  const drives = [-1, ...source.history.map(event => event.to)];
  const positions = drives.map((drive, index) => [28 + index * 744 / Math.max(1, drives.length - 1), 75 - drive * 58]);
  path.replaceChildren(
    svgNode('line', { x1: 28, x2: 772, y1: 75, y2: 75, stroke: '#c4b8a2', 'stroke-dasharray': '3 4' }),
    svgNode('polyline', { points: positions.map(position => position.join(',')).join(' '), stroke: '#8d553e', 'stroke-width': 1.8, fill: 'none' }),
    ...positions.map(position => svgNode('circle', { cx: position[0], cy: position[1], r: 2.4, fill: '#8d553e' }))
  );
  element('path-caption').textContent = proposed
    ? '候选路径 ' + source.history.length + ' 笔 / 独立全关起点 −1；尚未采用。横轴是驱动笔序，不是时间。'
    : source.history.length + ' 笔 / 起点 −1；横轴是落笔序号，不是时间。每次单调段保留终点，往返转折也单独落笔。';
}

function render() {
  const current = preview ?? imprint;
  const total = current.cells.filter(cell => cell !== null).length;
  const drawing = targetDraft !== null;
  const shown = !drawing ? current : fittedTarget !== null ? fittedTarget.imprint : {
    ...imprint,
    cells: imprint.cells.map((cell, index) => cell === null ? null : { ...cell, state: targetDraft[index] }),
    onCount: targetDraft.reduce((count, cell) => count + (cell === 1 ? 1 : 0), 0)
  };
  element('print').innerHTML = printMarkup(shown, { palette, layout, interactive: drawing,
    differences: fittedTarget?.mismatchIndices ?? [], draft: drawing && fittedTarget === null });
  element('print').classList.toggle('target-editor', drawing);
  element('print-title').textContent = drawing ? fittedTarget === null ? '目标草图 / 尚非作品' : '最近可达预览 / 红边是差异' : '此刻的印面';
  element('print-meta').textContent = drawing
    ? fittedTarget === null ? targetDraft.filter(cell => cell === 1).length + ' 处墨 / 目标草图' : fittedTarget.imprint.onCount + ' 处墨 / 最近可达'
    : total + ' 个记忆单元 / ' + (layout === 'scatter' ? '散印' : '阈值面');
  element('active-count').textContent = shown.onCount + ' / ' + total;
  element('target-compare').hidden = !drawing || fittedTarget === null;
  if (drawing && fittedTarget !== null) {
    const wanted = { ...imprint, cells: targetDraft.map((state, index) => state === null ? null : { ...imprint.cells[index], state }),
      onCount: targetDraft.reduce((count, state) => count + (state === 1 ? 1 : 0), 0) };
    element('target-wish').innerHTML = printMarkup(wanted, { palette, layout, draft: true });
    element('target-on-count').textContent = wanted.onCount + ' / ' + total + ' 个目标单元';
  }
  element('drive-label').textContent = current.drive.toFixed(2);
  element('drive').value = String(Math.round(current.drive * 100));
  element('preview-note').hidden = preview === null;
  element('undo').disabled = loading || drawing || preview !== null || imprint.history.length === 0;
  for (const id of ['erase', 'gesture', 'stamp', 'export-svg', 'export-json']) element(id).disabled = loading || drawing || preview !== null;
  element('drive').disabled = loading || drawing;
  element('import-json').disabled = loading || drawing || preview !== null;
  element('return-input').disabled = loading || drawing || preview !== null || stamp === null;
  element('target-tools').hidden = !drawing;
  element('target-edit').setAttribute('aria-pressed', String(drawing));
  element('target-edit').disabled = loading || preview !== null;
  element('target-checker').disabled = loading || preview !== null;
  element('target-fit').disabled = loading || !drawing;
  element('target-apply').disabled = loading || fittedTarget === null;
  element('target-restore').disabled = loading || drawing || beforeFit === null;
  element('target-x').max = String(imprint.resolution); element('target-y').max = String(imprint.resolution);
  element('stamp-empty').hidden = stamp !== null;
  element('stamp-result').hidden = stamp === null;
  if (stamp !== null) {
    element('stamp-image').innerHTML = printMarkup(stamp.imprint, { palette: stamp.palette, layout: stamp.layout });
    const changed = current.cells.reduce((count, cell, index) => count + (cell !== null && cell.state !== stamp.imprint.cells[index]?.state ? 1 : 0), 0);
    const inputMatches = Math.abs(current.drive - stamp.imprint.drive) < 1e-12;
    element('stamp-comparison').textContent = '印记输入 ' + stamp.imprint.drive.toFixed(2) + '；现在 ' + current.drive.toFixed(2)
      + '。' + (inputMatches ? '输入相同，' : '输入不同，') + changed + ' / ' + total + ' 个单元与印记不同。'
      + (inputMatches && changed > 0 ? '归来的是输入，不是这张印面。' : changed === 0 ? '此刻状态逐格相同。' : '还未逐格回到印记。');
  }
  renderPath(drawing && fittedTarget !== null ? fittedTarget.imprint : imprint, { proposed: drawing && fittedTarget !== null });
}

function addStroke(drive) {
  if (drive === imprint.drive) return;
  if (imprint.history.length >= MAX_STROKES) throw new RangeError('这一张已满 1024 笔；请先保存，再撤回或另起一张。');
  const result = moveDrive(imprint, drive);
  imprint = result.imprint;
  beforeFit = null;
  element('stroke-status').textContent = '第 ' + imprint.history.length + ' 笔：u ' + result.transition.from.toFixed(2)
    + ' → ' + drive.toFixed(2) + '，新开启 ' + result.transition.switchedOn + '，关闭 ' + result.transition.switchedOff + '。其余单元保留先前状态。';
}

function previewInput() {
  const drive = Number(element('drive').value) / 100;
  const previous = preview ?? imprint;
  const direction = Math.sign(drive - previous.drive);
  if (direction === 0) return;
  try {
    if (draftAnchor === null) draftAnchor = imprint;
    if (draftDirection !== 0 && direction !== draftDirection) draftAnchor = previous;
    if (draftAnchor.history.length >= MAX_STROKES) throw new RangeError('这张印面已到 1024 笔；请先保存或撤回。');
    preview = moveDrive(draftAnchor, drive).imprint;
    draftDirection = direction;
    render();
  } catch (error) { cancelPreview(); element('stroke-status').textContent = error.message; }
}

function commitPreview() {
  if (preview === null) return;
  imprint = preview;
  beforeFit = null;
  preview = null; draftAnchor = null; draftDirection = 0;
  const event = imprint.history.at(-1);
  element('stroke-status').textContent = '落笔至 u ' + imprint.drive.toFixed(2) + '；本段新开启 ' + event.switchedOn
    + '、关闭 ' + event.switchedOff + '。共 ' + imprint.history.length + ' 笔，拖动中的转折也有保留。';
  render();
}

function cancelPreview() {
  preview = null; draftAnchor = null; draftDirection = 0;
  render();
}

function download(content, mime, filename) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement('a'); link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

element('drive').addEventListener('input', previewInput);
element('drive').addEventListener('change', commitPreview);
element('drive').addEventListener('blur', commitPreview);
element('drive').addEventListener('keydown', event => { if (event.key === 'Escape') { cancelPreview(); element('stroke-status').textContent = '预览已取消；上次落笔未变。'; } });
element('undo').addEventListener('click', () => {
  imprint = replayDrives(imprint.history.slice(0, -1).map(event => event.to), imprint.resolution);
  beforeFit = null;
  element('stroke-status').textContent = '已撤回最后一笔；从最初全关端复算其余 ' + imprint.history.length + ' 笔。'; render();
});
element('erase').addEventListener('click', () => {
  try { addStroke(-1); render(); } catch (error) { element('stroke-status').textContent = error.message; }
});
element('gesture').addEventListener('click', () => {
  try {
    if (imprint.history.length + 7 > MAX_STROKES) throw new RangeError('余下笔数不足以走完整条程序手势；本次没有改变。');
    for (const drive of [-1, 0.88, -0.5, 0.56, -0.2, 0.3, -0.2]) addStroke(drive);
    element('stroke-status').textContent = '程序手势已明确施加：−1 → 0.88 → −0.50 → 0.56 → −0.20 → 0.30 → −0.20。这不是此前的访客记录。'; render();
  } catch (error) { element('stroke-status').textContent = error.message; }
});
element('stamp').addEventListener('click', () => { stamp = capturePrint({ imprint, palette, layout }); render(); });
element('return-input').addEventListener('click', () => {
  if (stamp === null) return;
  try { addStroke(stamp.imprint.drive); render(); } catch (error) { element('stroke-status').textContent = error.message; }
});
element('palette').addEventListener('change', event => { palette = event.target.value; render(); });
element('layout').addEventListener('change', event => { layout = event.target.value; render(); });
element('export-svg').addEventListener('click', () => {
  try { download(encodePrint(imprint, { palette, layout }), 'image/svg+xml', 'hysterprint-' + imprint.history.length + '-strokes.svg'); element('file-status').textContent = '已生成独立矢量印面；SVG 元数据中包含同一驱动序列，没有发送文件。'; }
  catch (error) { element('file-status').textContent = '没有导出：' + error.message; }
});
element('export-json').addEventListener('click', () => {
  try { download(encodeSession({ imprint, palette, layout }), 'application/json', 'hysterprint-' + imprint.history.length + '-strokes.json'); element('file-status').textContent = '已生成续作 JSON；文件不含本页参考印记或身份信息。'; }
  catch (error) { element('file-status').textContent = '没有导出：' + error.message; }
});
element('import-json').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  loading = true; render();
  try {
    if (file.size > 100000) throw new RangeError('续作文件上限为 100,000 字节。');
    const next = decodeSession(await file.text());
    imprint = next.imprint; palette = next.palette; layout = next.layout; stamp = null;
    targetDraft = null; fittedTarget = null; beforeFit = null;
    element('palette').value = palette; element('layout').value = layout;
    element('file-status').textContent = '已从全关端复算 ' + imprint.history.length + ' 笔并接手续作；没有上传或自动保存。';
    element('stroke-status').textContent = '续作位于 u ' + imprint.drive.toFixed(2) + '；继续往返。';
  } catch (error) { element('file-status').textContent = '没有替换印面：' + error.message + ' 现有路径和参考印记仍在。'; }
  finally { loading = false; event.target.value = ''; render(); }
});

function beginTarget() {
  if (preview !== null || loading) return;
  if (targetDraft === null) targetDraft = imprint.cells.map(cell => cell?.state ?? null);
  fittedTarget = null;
  element('target-status').textContent = '正在编辑独立目标，当前驱动路径未变；你可点格，也可用阈值列／行选择精确格点。';
  render();
}

function paintTarget(index, value) {
  if (targetDraft === null || targetDraft[index] === null || targetDraft[index] === value) return;
  targetDraft[index] = value; fittedTarget = null;
  element('target-status').textContent = '目标已改变，尚未求解；当前作品没有被替换。';
  render();
}

element('target-edit').addEventListener('click', beginTarget);
element('target-checker').addEventListener('click', () => {
  if (targetDraft === null) beginTarget();
  const side = Math.ceil(Math.sqrt(imprint.cells.filter(cell => cell !== null).length));
  let ordinal = 0;
  targetDraft = imprint.cells.map((cell, index) => {
    if (cell === null) return null;
    const position = ordinal * (side * 2 + 1) % (side * side); ordinal += 1;
    const column = layout === 'scatter' ? position % side : index % imprint.resolution;
    const row = layout === 'scatter' ? Math.floor(position / side) : Math.floor(index / imprint.resolution);
    return (column + row) % 2;
  });
  fittedTarget = null; render();
});
element('target-toggle').addEventListener('click', () => {
  const column = Number(element('target-x').value) - 1; const row = Number(element('target-y').value) - 1;
  const size = imprint.resolution;
  if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || column >= size || row < 0 || row > column) {
    element('target-status').textContent = '行和列须是有效整数，且行不大于列；三角表外没有单元。'; return;
  }
  const index = row * size + column;
  paintTarget(index, 1 - targetDraft[index]);
});
element('target-close').addEventListener('click', () => {
  targetDraft = null; fittedTarget = null;
  element('target-status').textContent = '回到未改动的当前作品；这张目标草图未保存。'; render();
});
element('target-fit').addEventListener('click', () => {
  try {
    fittedTarget = fitTarget({ resolution: imprint.resolution, target: targetDraft });
    element('target-status').textContent = '精确最少差异：' + fittedTarget.mismatches + ' / '
      + targetDraft.filter(cell => cell !== null).length + ' 格；已构造 ' + fittedTarget.drives.length
      + ' 段从全关端开始的可复算驱动。红边是仍不同的单元。采用前，当前作品未变。'; render();
  } catch (error) { element('target-status').textContent = '未替换当前作品：' + error.message; }
});
element('target-apply').addEventListener('click', () => {
  if (fittedTarget === null) return;
  beforeFit = imprint;
  imprint = fittedTarget.imprint;
  targetDraft = null; fittedTarget = null;
  element('target-status').textContent = '已采用新的完整驱动路径；下一笔前可撤销整次采用，或带走当前作品。它不是在旧状态上补几笔。';
  element('stroke-status').textContent = '当前印面来自目标反求的 ' + imprint.history.length + ' 段驱动；驱动图记录完整路径。'; render();
});
element('target-restore').addEventListener('click', () => {
  if (beforeFit === null) return;
  imprint = beforeFit; beforeFit = null;
  element('target-status').textContent = '已撤销整次采用，恢复原来的印面与完整路径。'; render();
});
element('print').addEventListener('pointerdown', event => {
  if (targetDraft === null || event.button !== 0 || !event.isPrimary) return;
  const cell = event.target.closest('[data-cell-index]');
  if (!cell) return;
  event.preventDefault();
  const index = Number(cell.dataset.cellIndex);
  paintGesture = { pointerId: event.pointerId, value: 1 - targetDraft[index], visited: new Set([index]) };
  element('print').setPointerCapture(event.pointerId);
  paintTarget(index, paintGesture.value);
});
element('print').addEventListener('pointermove', event => {
  if (paintGesture === null || event.pointerId !== paintGesture.pointerId) return;
  const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-cell-index]');
  if (!cell || !element('print').contains(cell)) return;
  const index = Number(cell.dataset.cellIndex);
  if (paintGesture.visited.has(index)) return;
  paintGesture.visited.add(index); paintTarget(index, paintGesture.value);
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  element('print').addEventListener(name, () => { paintGesture = null; });
}
render();
