import { buildProfileDemo, cloneProfileDraft, triangulateProfiles } from './stereo.mjs';

export function createProfileStudio(onAdopt) {
  const status = document.getElementById('profile-status');
  const baselineInput = document.getElementById('profile-baseline');
  const adoptButton = document.getElementById('profile-adopt');
  const exportButton = document.getElementById('profile-export');
  const importInput = document.getElementById('profile-load-file');
  let draft = buildProfileDemo();
  let candidate = null;
  const editors = ['anchor', 'side'].map(name => ({
    name,
    canvas: document.getElementById('profile-' + name),
    select: document.getElementById('profile-' + name + '-select'),
    input: document.getElementById('profile-' + name + '-u'),
    heightInput: document.getElementById('profile-' + name + '-v'),
    add: document.getElementById('profile-' + name + '-add'),
    remove: document.getElementById('profile-' + name + '-remove'),
    selected: 0,
    pointer: null
  }));

  function pointsFor(editor) {
    return editor.name === 'anchor' ? draft.anchorPoints : draft.sidePoints;
  }

  function coordinates(editor) {
    const rectangle = editor.canvas.getBoundingClientRect();
    return { rectangle, scale: Math.min(rectangle.width / 7.2, rectangle.height / 5) };
  }

  function paint(editor) {
    const { rectangle, scale } = coordinates(editor);
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = editor.canvas;
    const width = Math.max(1, Math.round(rectangle.width * ratio));
    const height = Math.max(1, Math.round(rectangle.height * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = '#f7f5ee';
    context.fillRect(0, 0, rectangle.width, rectangle.height);
    context.translate(rectangle.width / 2, rectangle.height / 2);
    context.lineWidth = 1;
    context.strokeStyle = '#dce2d9';
    for (let column = -3; column <= 3; column += 0.5) {
      context.beginPath();
      context.moveTo(column * scale, -2.5 * scale);
      context.lineTo(column * scale, 2.5 * scale);
      context.stroke();
    }
    for (let row = -2; row <= 2; row += 0.5) {
      context.beginPath();
      context.moveTo(-3.6 * scale, row * scale);
      context.lineTo(3.6 * scale, row * scale);
      context.stroke();
    }
    const points = pointsFor(editor);
    context.strokeStyle = editor.name === 'anchor' ? '#286d61' : '#b86244';
    context.lineWidth = 2.5;
    context.lineJoin = 'round';
    context.beginPath();
    points.forEach((point, index) => {
      if (index === 0) context.moveTo(point.u * scale, -point.v * scale);
      else context.lineTo(point.u * scale, -point.v * scale);
    });
    context.stroke();
    points.forEach((point, index) => {
      context.beginPath();
      context.arc(point.u * scale, -point.v * scale, index === editor.selected ? 6 : 4, 0, 2 * Math.PI);
      context.fillStyle = index === editor.selected ? '#172a28' : '#91a99a';
      context.fill();
    });
  }

  function renderEditor(editor) {
    const points = pointsFor(editor);
    editor.selected = Math.min(editor.selected, points.length - 1);
    editor.select.replaceChildren(...points.map((point, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = '点 ' + (index + 1) + ' / y=' + point.v.toFixed(3);
      return option;
    }));
    editor.select.value = String(editor.selected);
    editor.input.value = String(Number(points[editor.selected].u.toFixed(6)));
    editor.heightInput.value = String(Number(points[editor.selected].v.toFixed(6)));
    editor.remove.disabled = editor.selected === 0 || editor.selected === points.length - 1;
    editor.add.disabled = points.length >= 256;
    paint(editor);
  }

  function invalidate(message, pending = false) {
    candidate = null;
    adoptButton.disabled = true;
    if (pending) exportButton.disabled = true;
    status.textContent = message;
  }

  function solve() {
    try {
      cloneProfileDraft({ format: 'everone-sameview-profiles', schemaVersion: 1, ...draft, baseline: Number(baselineInput.value) });
      exportButton.disabled = false;
    } catch {
      exportButton.disabled = true;
    }
    try {
      const result = triangulateProfiles(draft.anchorPoints, draft.sidePoints, Number(baselineInput.value));
      if (baselineInput.value === '') throw new TypeError('请填写非零设计基线。');
      candidate = result.scene;
      adoptButton.disabled = false;
      const stats = result.stats;
      status.textContent = '可行：合并为 ' + stats.pointCount + ' 个空间顶点；深度 ' + stats.minDepth.toFixed(3) + '–' + stats.maxDepth.toFixed(3) + '。两图端点最大重投影误差 ' + Math.max(stats.maximumAnchorError, stats.maximumSideError).toExponential(2) + '。可行性还检查了所有折线段，不只原控制点。';
      if (stats.maximumSideEndpointAdjustment > 0) {
        status.textContent += ' 已将侧视高度端点对齐到前视，最大 Δy=' + stats.maximumSideEndpointAdjustment.toExponential(2) + '。';
      }
    } catch (error) {
      invalidate('不能组成当前深度范围内的同一条空间线。' + error.message + ' 上方线框保持不变。');
    }
  }

  function refresh() {
    editors.forEach(renderEditor);
    solve();
  }

  function insertPoint(editor, point) {
    const points = pointsFor(editor);
    if (points.length >= 256) return;
    const nextIndex = points.findIndex(existing => existing.v > point.v);
    if (nextIndex <= 0 || points.some(existing => Math.abs(existing.v - point.v) < 1e-6)) return;
    points.splice(nextIndex, 0, point);
    editor.selected = nextIndex;
  }

  for (const editor of editors) {
    editor.select.addEventListener('change', () => {
      editor.selected = Number(editor.select.value);
      renderEditor(editor);
    });
    editor.input.addEventListener('input', () => invalidate('水平位置尚未提交；按 Enter 或离开输入框后重新反求。', true));
    editor.input.addEventListener('change', () => {
      const value = editor.input.valueAsNumber;
      if (!Number.isFinite(value) || Math.abs(value) > 3) {
        invalidate('水平位置必须是 −3 到 3 的有限数；上方线框保持不变。');
        return;
      }
      pointsFor(editor)[editor.selected].u = value;
      refresh();
    });
    editor.heightInput.addEventListener('input', () => invalidate('高度尚未提交；按 Enter 或离开输入框后重新反求。', true));
    editor.heightInput.addEventListener('change', () => {
      const value = editor.heightInput.valueAsNumber;
      if (!Number.isFinite(value) || Math.abs(value) > 3) {
        invalidate('高度必须是 −3 到 3 的有限数；上方线框保持不变。');
        return;
      }
      pointsFor(editor)[editor.selected].v = value;
      refresh();
    });
    editor.add.addEventListener('click', () => {
      const points = pointsFor(editor);
      const before = Math.min(editor.selected, points.length - 2);
      insertPoint(editor, { u: (points[before].u + points[before + 1].u) / 2, v: (points[before].v + points[before + 1].v) / 2 });
      refresh();
    });
    editor.remove.addEventListener('click', () => {
      const points = pointsFor(editor);
      if (editor.selected <= 0 || editor.selected >= points.length - 1) return;
      points.splice(editor.selected, 1);
      editor.selected -= 1;
      refresh();
    });
    editor.canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      const { rectangle, scale } = coordinates(editor);
      const horizontal = (event.clientX - rectangle.left - rectangle.width / 2) / scale;
      const vertical = (rectangle.height / 2 - event.clientY + rectangle.top) / scale;
      if (Math.abs(horizontal) > 3) return;
      const points = pointsFor(editor);
      let nearest = -1;
      let distance = 16;
      points.forEach((point, index) => {
        const current = Math.hypot(point.u - horizontal, point.v - vertical) * scale;
        if (current < distance) { nearest = index; distance = current; }
      });
      if (nearest < 0) {
        insertPoint(editor, { u: horizontal, v: vertical });
      } else {
        editor.selected = nearest;
        editor.pointer = event.pointerId;
        editor.canvas.setPointerCapture(event.pointerId);
      }
      refresh();
    });
    editor.canvas.addEventListener('pointermove', event => {
      if (event.pointerId !== editor.pointer) return;
      const { rectangle, scale } = coordinates(editor);
      pointsFor(editor)[editor.selected].u = Math.max(-3, Math.min(3, (event.clientX - rectangle.left - rectangle.width / 2) / scale));
      refresh();
    });
    for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      editor.canvas.addEventListener(eventName, () => { editor.pointer = null; });
    }
  }

  baselineInput.addEventListener('input', () => invalidate('基线尚未提交；按 Enter 或离开输入框后重新反求。', true));
  baselineInput.addEventListener('change', solve);
  adoptButton.addEventListener('click', () => {
    if (!candidate) return;
    onAdopt(structuredClone(candidate));
    status.textContent += ' 已放入上方实验台；可以移动观察相机，或导出空间线框。';
  });
  document.getElementById('profile-export').addEventListener('click', () => {
    try {
      const payload = cloneProfileDraft({ format: 'everone-sameview-profiles', schemaVersion: 1, ...draft, baseline: Number(baselineInput.value) });
      const blob = new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'everone-sameview-profiles.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = '双图草稿已导出；上方线框和当前草图保持不变。';
    } catch (error) {
      status.textContent = '导出草稿失败；当前草图和上方线框保留。' + error.message;
    }
  });
  document.getElementById('profile-load').addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw new RangeError('草图文件不能超过 1 MiB。');
      const candidate = cloneProfileDraft(JSON.parse(await file.text()));
      draft = { baseline: candidate.baseline, anchorPoints: candidate.anchorPoints, sidePoints: candidate.sidePoints };
      baselineInput.value = String(candidate.baseline);
      editors.forEach(editor => { editor.selected = 0; editor.pointer = null; });
      refresh();
      status.textContent += ' 已从本机草稿恢复；这个草稿不会替换上方已放置的空间线。';
    } catch (error) {
      status.textContent = '导入双图草稿失败；当前两幅轮廓、基线和已放置线框全部保留。' + error.message;
    } finally {
      importInput.value = '';
    }
  });
  document.getElementById('profile-reset').addEventListener('click', () => {
    draft = buildProfileDemo();
    baselineInput.value = String(draft.baseline);
    editors.forEach(editor => { editor.selected = 0; editor.pointer = null; });
    refresh();
  });
  const resizeObserver = new ResizeObserver(() => editors.forEach(paint));
  editors.forEach(editor => resizeObserver.observe(editor.canvas));
  baselineInput.value = String(draft.baseline);
  refresh();
}
