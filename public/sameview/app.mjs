import { LIMITS, anchorDeviation, cloneScene, makeDemoScene, meanParallax, projectPoint, validateScene } from './engine.mjs';
import { exportWireOBJ } from './obj.mjs';
import { createProfileStudio } from './studio.mjs';

const nodes = Object.fromEntries([
  'anchor-canvas', 'parallax-canvas', 'draw-button', 'clear-button', 'demo-button', 'flatten-button', 'camera-offset',
  'camera-value', 'depth-input', 'depth-value', 'selection-label', 'point-count', 'anchor-error', 'parallax-value',
  'scene-description',
  'feedback', 'export-button', 'obj-button', 'import-button', 'import-file'
].map(id => [id.replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase()), document.getElementById(id)]));

let scene = makeDemoScene();
let selected = { strokeIndex: 0, pointIndex: 0 };
let drawing = false;
let activeStroke = -1;
let activePointer = null;
let resizeQueued = false;

function selectedPoint() {
  return scene.strokes[selected.strokeIndex]?.points[selected.pointIndex] ?? null;
}

function canvasPoint(canvas, event) {
  const rectangle = canvas.getBoundingClientRect();
  const scale = Math.min(rectangle.width / 7.2, rectangle.height / 5.0);
  return {
    u: (event.clientX - rectangle.left - rectangle.width / 2) / scale,
    v: (rectangle.height / 2 - (event.clientY - rectangle.top)) / scale
  };
}

function screenPoint(canvas, point, cameraX) {
  const rectangle = canvas.getBoundingClientRect();
  const projected = projectPoint(point, cameraX);
  const scale = Math.min(rectangle.width / 7.2, rectangle.height / 5.0);
  return {
    x: rectangle.width / 2 + projected.u * scale,
    y: rectangle.height / 2 - projected.v * scale,
    scale
  };
}

function paint(canvas, cameraX) {
  const context = canvas.getContext('2d');
  const rectangle = canvas.getBoundingClientRect();
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(rectangle.width * pixelRatio));
  const height = Math.max(1, Math.round(rectangle.height * pixelRatio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, rectangle.width, rectangle.height);
  context.fillStyle = '#f7f5ee';
  context.fillRect(0, 0, rectangle.width, rectangle.height);

  const scale = Math.min(rectangle.width / 7.2, rectangle.height / 5.0);
  context.save();
  context.translate(rectangle.width / 2, rectangle.height / 2);
  context.strokeStyle = '#dde1d8';
  context.lineWidth = 1;
  context.setLineDash([3, 7]);
  for (let line = -3.5; line <= 3.5; line += 0.5) {
    context.beginPath();
    context.moveTo(line * scale, -2.5 * scale);
    context.lineTo(line * scale, 2.5 * scale);
    context.stroke();
  }
  for (let line = -2.5; line <= 2.5; line += 0.5) {
    context.beginPath();
    context.moveTo(-3.5 * scale, line * scale);
    context.lineTo(3.5 * scale, line * scale);
    context.stroke();
  }
  context.setLineDash([]);
  context.strokeStyle = '#81918a';
  context.lineWidth = 1.2;
  context.beginPath();
  context.moveTo(-3.6 * scale, 0);
  context.lineTo(3.6 * scale, 0);
  context.moveTo(0, -2.6 * scale);
  context.lineTo(0, 2.6 * scale);
  context.stroke();
  context.restore();

  for (let strokeIndex = 0; strokeIndex < scene.strokes.length; strokeIndex += 1) {
    const points = scene.strokes[strokeIndex].points;
    context.beginPath();
    for (let pointIndex = 0; pointIndex < points.length; pointIndex += 1) {
      const pixel = screenPoint(canvas, points[pointIndex], cameraX);
      if (pointIndex === 0) context.moveTo(pixel.x, pixel.y);
      else context.lineTo(pixel.x, pixel.y);
    }
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.lineWidth = 2.5;
    context.strokeStyle = '#286d61';
    context.stroke();
    for (let pointIndex = 0; pointIndex < points.length; pointIndex += 1) {
      const pixel = screenPoint(canvas, points[pointIndex], cameraX);
      const isSelected = strokeIndex === selected.strokeIndex && pointIndex === selected.pointIndex;
      context.beginPath();
      context.arc(pixel.x, pixel.y, isSelected ? 5 : 2.3, 0, Math.PI * 2);
      context.fillStyle = isSelected ? '#172a28' : '#83a89c';
      context.fill();
      if (isSelected) {
        context.strokeStyle = '#f7f5ee';
        context.lineWidth = 1.5;
        context.stroke();
      }
    }
  }
}

function render() {
  paint(nodes.anchorCanvas, 0);
  paint(nodes.parallaxCanvas, scene.cameraBaseline);
  const point = selectedPoint();
  if (point) {
    nodes.depthInput.disabled = false;
    nodes.depthInput.value = String(point.depth);
    nodes.depthValue.textContent = point.depth.toFixed(2);
    nodes.selectionLabel.textContent = '线段 ' + (selected.strokeIndex + 1) + ' · 点 ' + (selected.pointIndex + 1);
  } else {
    nodes.depthInput.disabled = true;
    nodes.depthValue.textContent = '—';
    nodes.selectionLabel.textContent = '先画一笔或点击一个点';
  }
  nodes.cameraOffset.value = String(scene.cameraBaseline);
  nodes.cameraValue.textContent = scene.cameraBaseline.toFixed(2);
  const pointCount = scene.strokes.reduce((sum, stroke) => sum + stroke.points.length, 0);
  nodes.pointCount.textContent = pointCount.toLocaleString('zh-CN');
  const invariant = anchorDeviation(scene);
  nodes.anchorError.textContent = invariant.maximum.toExponential(2);
  nodes.parallaxValue.textContent = meanParallax(scene).toFixed(3);
  nodes.clearButton.disabled = scene.strokes.length === 0;
}

function nearestPoint(canvas, event) {
  const click = { x: event.clientX - canvas.getBoundingClientRect().left, y: event.clientY - canvas.getBoundingClientRect().top };
  let best = null;
  for (let strokeIndex = 0; strokeIndex < scene.strokes.length; strokeIndex += 1) {
    const points = scene.strokes[strokeIndex].points;
    for (let pointIndex = 0; pointIndex < points.length; pointIndex += 1) {
      const pixel = screenPoint(canvas, points[pointIndex], 0);
      const distance = Math.hypot(pixel.x - click.x, pixel.y - click.y);
      if (!best || distance < best.distance) best = { strokeIndex, pointIndex, distance };
    }
  }
  return best && best.distance <= 16 ? best : null;
}

function handlePointerDown(event) {
  if (drawing) {
    const totalPoints = scene.strokes.reduce((sum, stroke) => sum + stroke.points.length, 0);
    if (totalPoints >= LIMITS.maxTotalPoints) {
      nodes.feedback.textContent = '线框已达到 ' + LIMITS.maxTotalPoints + ' 个顶点的计算上限。';
      return;
    }
    if (scene.strokes.length >= LIMITS.maxStrokes) {
      nodes.feedback.textContent = '最多保留 ' + LIMITS.maxStrokes + ' 笔。';
      return;
    }
    const point = canvasPoint(nodes.anchorCanvas, event);
    if (Math.abs(point.u) > LIMITS.coordinate || Math.abs(point.v) > LIMITS.coordinate) return;
    scene.strokes.push({ points: [{ u: point.u, v: point.v, depth: 2.5 }] });
    activeStroke = scene.strokes.length - 1;
    activePointer = event.pointerId;
    nodes.anchorCanvas.setPointerCapture(event.pointerId);
    selected = { strokeIndex: activeStroke, pointIndex: 0 };
    nodes.feedback.textContent = '沿画布拖动，松开即可结束这一笔。顶点默认为深度 2.50。';
    render();
    return;
  }
  const nearest = nearestPoint(nodes.anchorCanvas, event);
  if (nearest) {
    selected = { strokeIndex: nearest.strokeIndex, pointIndex: nearest.pointIndex };
    nodes.feedback.textContent = '改深度不会动原相机里的点；旁移相机会改变它的视差。';
    render();
  }
}

function handlePointerMove(event) {
  if (!drawing || event.pointerId !== activePointer || activeStroke < 0) return;
  const point = canvasPoint(nodes.anchorCanvas, event);
  if (Math.abs(point.u) > LIMITS.coordinate || Math.abs(point.v) > LIMITS.coordinate) return;
  const points = scene.strokes[activeStroke].points;
  const previous = points[points.length - 1];
  const canvasScale = Math.min(nodes.anchorCanvas.clientWidth / 7.2, nodes.anchorCanvas.clientHeight / 5.0);
  if (Math.hypot(point.u - previous.u, point.v - previous.v) * canvasScale < 4) return;
  if (points.length >= LIMITS.maxPointsPerStroke) {
    nodes.feedback.textContent = '单笔最多 ' + LIMITS.maxPointsPerStroke + ' 个点。';
    return;
  }
  const totalPoints = scene.strokes.reduce((sum, stroke) => sum + stroke.points.length, 0);
  if (totalPoints >= LIMITS.maxTotalPoints) {
    nodes.feedback.textContent = '线框已达到 ' + LIMITS.maxTotalPoints + ' 个顶点的计算上限。';
    return;
  }
  points.push({ u: point.u, v: point.v, depth: selectedPoint()?.depth ?? 2.5 });
  selected = { strokeIndex: activeStroke, pointIndex: points.length - 1 };
  render();
}

function handlePointerUp(event) {
  if (event.pointerId !== activePointer) return;
  activePointer = null;
  activeStroke = -1;
  nodes.feedback.textContent = '画笔仍开启；点击“选择点”后可逐个调整深度。';
}

nodes.anchorCanvas.addEventListener('pointerdown', handlePointerDown);
nodes.anchorCanvas.addEventListener('pointermove', handlePointerMove);
nodes.anchorCanvas.addEventListener('pointerup', handlePointerUp);
nodes.anchorCanvas.addEventListener('pointercancel', handlePointerUp);
nodes.anchorCanvas.addEventListener('keydown', event => {
  const point = selectedPoint();
  if (!point) return;
  const step = event.shiftKey ? 0.1 : 0.02;
  const movements = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
  const movement = movements[event.key];
  if (!movement) return;
  event.preventDefault();
  point.u = Math.max(-LIMITS.coordinate, Math.min(LIMITS.coordinate, point.u + movement[0]));
  point.v = Math.max(-LIMITS.coordinate, Math.min(LIMITS.coordinate, point.v + movement[1]));
  render();
});

nodes.drawButton.addEventListener('click', () => {
  drawing = !drawing;
  nodes.drawButton.setAttribute('aria-pressed', String(drawing));
  nodes.drawButton.textContent = drawing ? '画笔开启 · 点击完成' : '画一笔';
  nodes.feedback.textContent = drawing ? '在锚定视图拖动，松开结束这一笔。' : '选择状态：点选一个锚定顶点并调整它的深度。';
});

nodes.cameraOffset.addEventListener('input', () => {
  scene.cameraBaseline = Number(nodes.cameraOffset.value);
  render();
});

nodes.depthInput.addEventListener('input', () => {
  const point = selectedPoint();
  if (!point) return;
  point.depth = Number(nodes.depthInput.value);
  render();
});

nodes.clearButton.addEventListener('click', () => {
  scene.strokes = [];
  selected = { strokeIndex: -1, pointIndex: -1 };
  nodes.sceneDescription.textContent = '两台平行相机分别显示同一组用户指定的线框。当前为空；可以重新画线，或在下方反求一条新的空间曲线。';
  nodes.feedback.textContent = '画布已清空；现在可以用画笔创建自己的投影雕塑。';
  render();
});

nodes.demoButton.addEventListener('click', () => {
  scene = makeDemoScene();
  nodes.sceneDescription.textContent = '左边的相机固定在 x=0。右边的相机只沿 x 轴平移，光轴保持平行。默认的两笔在左边交叉；它们的深度差足够大，右边会变成两条不相交的短线。';
  selected = { strokeIndex: 0, pointIndex: 0 };
  drawing = false;
  nodes.drawButton.textContent = '画一笔';
  nodes.drawButton.setAttribute('aria-pressed', 'false');
  nodes.feedback.textContent = '两条交叉线在锚定视图相遇；默认侧移后会变成两条不相交的线。';
  render();
});

nodes.flattenButton.addEventListener('click', () => {
  for (const stroke of scene.strokes) for (const point of stroke.points) point.depth = 2.5;
  nodes.feedback.textContent = '所有点现在在同一深度层；旁移仍会整体移动图形，但点与点之间不再产生深度视差。';
  render();
});

function downloadFile(contents, type, filename) {
  const blob = new Blob([contents], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

nodes.exportButton.addEventListener('click', () => {
  const payload = { format: 'everone-sameview', ...cloneScene(scene), limits: 'Normalized perspective rays; this is a line-wire projection sculpture, not a recovered real-world object.' };
  downloadFile(JSON.stringify(payload, null, 2) + '\n', 'application/json;charset=utf-8', 'everone-sameview.json');
});

nodes.objButton.addEventListener('click', () => {
  downloadFile(exportWireOBJ(scene), 'text/plain;charset=utf-8', 'everone-sameview.obj');
});

nodes.importButton.addEventListener('click', () => nodes.importFile.click());
nodes.importFile.addEventListener('change', async () => {
  const file = nodes.importFile.files?.[0];
  if (!file) return;
  try {
    if (file.size > 1024 * 1024) throw new TypeError('JSON 文件不能超过 1 MiB。');
    const decoded = JSON.parse(await file.text());
    if (decoded.format !== 'everone-sameview') throw new TypeError('文件不是同景导出的证词。');
    const candidate = validateScene(decoded);
    scene = candidate;
    nodes.sceneDescription.textContent = '已导入 ' + candidate.strokes.length + ' 笔有界线框。两台相机保持平行；从 JSON 恢复的深度和基线都可以继续编辑。';
    selected = { strokeIndex: 0, pointIndex: 0 };
    drawing = false;
    nodes.drawButton.setAttribute('aria-pressed', 'false');
    nodes.drawButton.textContent = '画一笔';
    nodes.feedback.textContent = '导入 ' + candidate.strokes.length + ' 笔 · ' + candidate.strokes.reduce((sum, stroke) => sum + stroke.points.length, 0) + ' 点。所有顶点和相机侧移已整体验证。';
    render();
  } catch (error) {
    nodes.feedback.textContent = '导入失败；当前雕塑保留不变。' + error.message;
  } finally {
    nodes.importFile.value = '';
  }
});

const resizeObserver = new ResizeObserver(() => {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => {
    resizeQueued = false;
    render();
  });
});
resizeObserver.observe(nodes.anchorCanvas);
resizeObserver.observe(nodes.parallaxCanvas);

createProfileStudio(candidate => {
  scene = candidate;
  nodes.sceneDescription.textContent = '双图反求线已放入上方：两台相机分别对准刚才编辑的轮廓。移动相机或修改深度会改变目标侧视图。';
  selected = { strokeIndex: 0, pointIndex: 0 };
  drawing = false;
  activePointer = null;
  activeStroke = -1;
  nodes.drawButton.setAttribute('aria-pressed', 'false');
  nodes.drawButton.textContent = '画一笔';
  nodes.feedback.textContent = '双图反求已放入：当前两相机分别显示两条目标折线。改变观察基线可看见它们之间的过渡；再改深度将不再保持第二目标图。';
  render();
});

render();
