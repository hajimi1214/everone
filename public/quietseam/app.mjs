import { validateScene, analyzeSchedule, reserveQuiet, createExample } from './engine.mjs';

const element = (id) => document.getElementById(id);
const graphic = element('schedule');
let scene = createExample('open');
let quiet = { start: 4, end: 12 };
let preview = null;
let history = [];
let drag = null;
let dirty = false;

function node(name, text) {
  const result = document.createElement(name);
  if (text !== undefined) result.textContent = text;
  return result;
}

function svgNode(name, attributes, text) {
  const result = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) result.setAttribute(key, String(value));
  if (text !== undefined) result.textContent = text;
  return result;
}

function format(value) { return Number(value.toFixed(3)).toString(); }
function position(minutes) { return 140 + minutes / scene.horizon * 810; }
function cloneState() { return { scene: validateScene(scene), quiet: { ...quiet } }; }
function notify(message) { element('notice').textContent = message; }

function syncDirty() {
  element('cancel-edits').disabled = !dirty;
  element('apply').disabled = dirty || preview?.status !== 'feasible';
  element('add-event').disabled = dirty || scene.events.length >= 12;
  element('export').disabled = dirty;
  element('import').disabled = dirty;
  element('example').disabled = dirty;
  element('undo').disabled = dirty || !history.length;
  for (const button of element('events').querySelectorAll('button')) button.disabled = dirty;
}

function draw() {
  const height = 190 + scene.events.length * 62;
  graphic.setAttribute('viewBox', '0 0 1000 ' + height);
  const content = [];
  const increment = Math.max(1, Math.ceil(scene.horizon / 12));
  for (let minute = 0; minute <= scene.horizon; minute += increment) {
    content.push(svgNode('path', { d: 'M' + position(minute) + ' 25V' + (height - 30), class: 'time-grid' }),
      svgNode('text', { x: position(minute), y: height - 10, 'text-anchor': 'middle', class: 'time-label' }, format(minute)));
  }
  content.push(svgNode('rect', { x: position(quiet.start), y: 24, width: position(quiet.end) - position(quiet.start), height: height - 54, class: 'gap-band', 'data-edge': 'move' }),
    svgNode('text', { x: 10, y: 50, class: 'event-label' }, '期望静隙'),
    svgNode('text', { x: Math.min(820, position(quiet.start) + 13), y: 50, class: 'gap-name' }, format(quiet.start) + '—' + format(quiet.end) + ' min'),
    svgNode('text', { x: 10, y: 102, class: 'event-label' }, '完整排程'));
  for (const event of scene.events) content.push(svgNode('rect', { x: position(event.start), y: 84, width: event.duration / scene.horizon * 810, height: 10, class: 'bar-before' }));
  if (preview.status === 'feasible') {
    for (const event of preview.scene.events) content.push(svgNode('rect', { x: position(event.start), y: 101, width: event.duration / scene.horizon * 810, height: 10, class: 'bar-after' }));
  }
  for (const [index, event] of scene.events.entries()) {
    const top = 140 + index * 62;
    content.push(svgNode('text', { x: 10, y: top + 17, class: 'event-label' }, event.label),
      svgNode('text', { x: 10, y: top + 34, class: 'time-label' }, format(event.duration) + ' 分钟'),
      svgNode('rect', { x: position(event.release), y: top, width: (event.deadline - event.release) / scene.horizon * 810, height: 40, rx: 2, class: 'window' + (preview.blockingIds.includes(event.id) ? ' blocked' : '') }),
      svgNode('rect', { x: position(event.start), y: top + 5, width: event.duration / scene.horizon * 810, height: 11, class: 'bar-before' }));
    const proposed = preview.scene?.events.find((candidate) => candidate.id === event.id);
    if (proposed) content.push(svgNode('rect', { x: position(proposed.start), y: top + 24, width: event.duration / scene.horizon * 810, height: 11, class: 'bar-after' }));
  }
  for (const edge of ['start', 'end']) {
    content.push(svgNode('path', { d: 'M' + position(quiet[edge]) + ' 25V' + (height - 30), class: 'gap-edge' }),
      svgNode('rect', { x: position(quiet[edge]) - 8, y: 20, width: 16, height: 46, rx: 4, class: 'gap-grip', 'data-edge': edge }));
  }
  graphic.replaceChildren(...content);
}

function renderPreview() {
  preview = reserveQuiet(scene, quiet);
  const current = analyzeSchedule(scene);
  const candidate = preview.scene ? analyzeSchedule(preview.scene) : null;
  element('quiet-start').max = String(scene.horizon - 0.25);
  element('quiet-end').max = String(scene.horizon);
  element('quiet-start').value = String(quiet.start);
  element('quiet-end').value = String(quiet.end);
  element('quiet-start-label').textContent = format(quiet.start) + ' 分钟';
  element('quiet-end-label').textContent = format(quiet.end) + ' 分钟';
  element('quiet-length').replaceChildren(document.createTextNode(format(quiet.end - quiet.start) + ' '), node('small', 'min'));
  element('result').classList.toggle('infeasible', !candidate);
  element('result').textContent = candidate
    ? '可以保住 ' + format(quiet.start) + '—' + format(quiet.end) + ' 分钟这段空白。绿色是完整候选排程；当前作业未被删除、缩短或移出各自时窗，尚未应用。'
    : '这些条件下无法保住整段静隙。一个任务数最少的联合阻挡集合是：'
      + preview.blockingIds.map((id) => scene.events.find((event) => event.id === id).label).join('、')
      + '。它们合起来排不进静隙两侧，不表示每一项都单独阻挡。';
  element('longest').textContent = format(current.longestQuietMinutes) + ' → ' + (candidate ? format(candidate.longestQuietMinutes) : '—');
  element('total-quiet').textContent = format(current.quietMinutes) + ' → ' + (candidate ? format(candidate.quietMinutes) : '—');
  element('total-busy').textContent = format(current.busyMinutes) + ' → ' + (candidate ? format(candidate.busyMinutes) : '—');
  draw(); syncDirty();
}

function renderForm() {
  element('scene-title').value = scene.title;
  element('horizon').value = String(scene.horizon);
  const rows = scene.events.map((event) => {
    const row = node('tr'); row.dataset.id = event.id;
    for (const key of ['label', 'duration', 'release', 'deadline', 'start']) {
      const cell = node('td');
      const input = node('input'); input.dataset.field = key;
      input.value = String(event[key]); input.type = key === 'label' ? 'text' : 'number'; input.required = true;
      if (key === 'label') input.maxLength = 60;
      else { input.min = '0'; input.step = 'any'; }
      input.setAttribute('aria-label', event.label + '：' + { label: '名称', duration: '持续分钟', release: '最早开始分钟', deadline: '最迟结束分钟', start: '当前开始分钟' }[key]);
      cell.append(input); row.append(cell);
    }
    const actions = node('td'); const remove = node('button', '移除'); remove.type = 'button';
    remove.setAttribute('aria-label', '移除' + event.label);
    remove.addEventListener('click', () => {
      replaceScene({ ...scene, events: scene.events.filter((candidate) => candidate.id !== event.id) }, quiet);
      notify('已移除一项假设作业；这改变了工作总量，不属于只重排同一批任务的对比。可撤回。');
    });
    actions.append(remove); row.append(actions); return row;
  });
  element('events').replaceChildren(...rows);
  dirty = false; syncDirty();
}

function replaceScene(next, requested, remember = true) {
  const validated = validateScene(next);
  reserveQuiet(validated, requested);
  if (remember) { history.push(cloneState()); history = history.slice(-20); }
  scene = validated; quiet = { ...requested }; dirty = false;
  renderPreview(); renderForm();
}

function updateGap(edge, value) {
  if (edge === 'start') quiet.start = Math.max(0, Math.min(quiet.end - 0.25, value));
  else quiet.end = Math.min(scene.horizon, Math.max(quiet.start + 0.25, value));
  renderPreview();
}

graphic.addEventListener('pointerdown', (event) => {
  const target = event.target.closest('[data-edge]');
  if (!target) return;
  const bounds = graphic.getBoundingClientRect();
  const anchor = ((event.clientX - bounds.left) / bounds.width * 1000 - 140) / 810 * scene.horizon;
  drag = { edge: target.dataset.edge, anchor, quiet: { ...quiet } };
  graphic.setPointerCapture(event.pointerId);
  event.preventDefault();
});
graphic.addEventListener('pointermove', (event) => {
  if (!drag) return;
  const bounds = graphic.getBoundingClientRect();
  const time = Math.round((((event.clientX - bounds.left) / bounds.width * 1000 - 140) / 810 * scene.horizon) * 4) / 4;
  if (drag.edge === 'move') {
    const length = drag.quiet.end - drag.quiet.start;
    const start = Math.max(0, Math.min(scene.horizon - length, Math.round((drag.quiet.start + time - drag.anchor) * 4) / 4));
    quiet = { start, end: start + length }; renderPreview();
  } else updateGap(drag.edge, time);
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) graphic.addEventListener(name, () => { drag = null; });
element('quiet-start').addEventListener('input', (event) => updateGap('start', Number(event.target.value)));
element('quiet-end').addEventListener('input', (event) => updateGap('end', Number(event.target.value)));
element('apply').addEventListener('click', () => {
  if (dirty || preview.status !== 'feasible') return;
  replaceScene(preview.scene, quiet);
  notify('已应用候选排程；只改变开始时刻。撤回可恢复上次生效条件，刷新会丢失本页排程。');
});
element('undo').addEventListener('click', () => {
  const previous = history.pop(); if (!previous) return;
  replaceScene(previous.scene, previous.quiet, false); notify('已恢复上次生效排程与当时请求的静隙。');
});
element('example').addEventListener('change', (event) => {
  replaceScene(createExample(event.target.value), event.target.value === 'open' ? { start: 4, end: 12 } : { start: 2, end: 5 });
  notify('已载入另一份虚构条件。此前排程仍可撤回；没有读取或上传实际作业资料。');
});
element('conditions-form').addEventListener('input', () => { dirty = true; syncDirty(); notify('表格修改尚未应用；图与求解仍按上次生效条件。请应用完整作业条件，或放弃未应用修改。'); });
element('conditions-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const events = [...element('events').querySelectorAll('tr')].map((row) => {
      const item = { id: row.dataset.id };
      for (const input of row.querySelectorAll('input')) item[input.dataset.field] = input.dataset.field === 'label' ? input.value : Number(input.value);
      return item;
    });
    const next = validateScene({ schemaVersion: 1, title: element('scene-title').value, horizon: Number(element('horizon').value), events });
    const end = Math.min(quiet.end, next.horizon);
    replaceScene(next, { start: Math.min(quiet.start, end - 0.25), end });
    notify('已完整校验并应用作业条件；改变时长或任务数后，不再是同一工作量的只重排对比。');
  } catch (error) { notify('未替换当前排程：' + error.message); }
});
element('cancel-edits').addEventListener('click', () => { renderForm(); notify('已放弃未应用的表格改动；生效排程与静隙请求保持不变。'); });
element('add-event').addEventListener('click', () => {
  const slot = analyzeSchedule(scene).quietIntervals.find((interval) => interval.end - interval.start >= 0.25);
  if (!slot) { notify('当前排程没有至少 0.25 分钟的空白可放入新任务；未添加或覆盖任何作业。'); return; }
  let counter = 1; while (scene.events.some((event) => event.id === 'task-' + counter)) counter += 1;
  replaceScene({ ...scene, events: [...scene.events, { id: 'task-' + counter, label: '新增作业 ' + counter, duration: Math.min(1, slot.end - slot.start), release: 0, deadline: scene.horizon, start: slot.start }] }, quiet);
  notify('已添加一项假设作业；这改变了工作总量。可在下表修改，也可撤回。');
});
element('export').addEventListener('click', () => {
  const output = { format: 'everone-quietseam', version: 1, scene: validateScene(scene), quiet: { ...quiet } };
  const url = URL.createObjectURL(new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' }));
  const link = node('a'); link.href = url; link.download = 'quietseam-schedule.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000); notify('已导出独立 JSON，包含生效排程和静隙请求；不包含真实录音或后台数据。');
});
element('import').addEventListener('change', async (event) => {
  const file = event.target.files[0]; if (!file) return;
  try {
    if (file.size > 64000) throw new Error('文件超过 64 KB 限制。');
    const input = JSON.parse(await file.text());
    if (input?.format !== 'everone-quietseam' || input.version !== 1) throw new Error('不是支持的静隙版本 1 文件。');
    replaceScene(input.scene, input.quiet);
    notify('已校验并导入整份排程；可撤回。文件只在本页读取，没有上传或自动保存。');
  } catch (error) { notify('导入失败，保留原排程与预览：' + error.message); }
  event.target.value = '';
});

renderPreview(); renderForm();
