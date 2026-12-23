import { validateScene } from './engine.mjs';

const element = (id) => document.getElementById(id);
const plan = element('plan');
const maximumFileBytes = 256 * 1024;
const history = [];
const number = (value) => String(Number(value.toFixed(2)));
const clone = (value) => structuredClone(value);
const endpointLabels = { start: 'A · 起点', goal: 'B · 终点' };
function sample(kind) {
  const objects = [3.4, 6.6].flatMap((x, index) => [
    { id: `wall-${index}-upper`, label: `隔墙 ${index + 1} · 上`, x, y: 1.25, width: 0.2, height: 2.5, movable: false },
    { id: `wall-${index}-lower`, label: `隔墙 ${index + 1} · 下`, x, y: 5.15, width: 0.2, height: 2.5, movable: false },
    { id: `cart-${index}`, label: `小推车 ${index + 1}`, x, y: 2.9, width: 0.7, height: 0.7, movable: true }
  ]);
  return { schemaVersion: 1, title: { pair: '两道门槛', one: '只差一件', blank: '自己布置' }[kind],
    room: { width: 10, height: 6.4 }, start: { x: 0.75, y: 3.2 }, goal: { x: 9.25, y: 3.2 },
    objects: kind === 'blank' ? [] : objects.filter((object) => kind !== 'one' || object.id !== 'cart-1') };
}
function validateProject(project) {
  if (!project || project.format !== 'everone-borrowspace' || project.version !== 1) throw new Error('只支持 everone-borrowspace 版本 1 的平面文件。');
  if (!Number.isFinite(project.diameter) || project.diameter < 0.3 || project.diameter > 1.8) throw new Error('通行包络直径必须为 0.3–1.8 米。');
  const issues = validateScene(project.scene);
  if (issues.length) throw new Error(issues.slice(0, 6).map((issue) => `${issue.path}：${issue.message}`).join('；'));
  if (project.scene.objects.some((object) => object.id === 'start' || object.id === 'goal')) throw new Error('物件 ID start、goal 保留给端点，请更换物件 ID。');
  return { format: project.format, version: 1, diameter: project.diameter, scene: clone(project.scene) };
}
let project = validateProject({ format: 'everone-borrowspace', version: 1, diameter: 0.85, scene: sample('pair') });
let selected = 'cart-0', sampleKey = 'pair', result = null, rearrangement = null, view = 'before', generation = 0;
let worker = null, analysisTimer = 0, deadline = 0, analysisError = '', rearrangementError = '', rearrangementBusy = false, drag = null, animation = 0, importGeneration = 0;
let robustness = null, edgeTolerance = 0.05, robustnessBusy = false, robustnessError = '';
function addRearrangementPanel() {
  const panel = document.createElement('section');
  panel.className = 'rearrangement-card';
  const heading = Object.assign(document.createElement('h3'), { textContent: '不搬出去，能不能挪到里面？' });
  const introduction = Object.assign(document.createElement('p'), { textContent: '给出移动顺序、室内停放点与逐段扫掠净空。最多探索三件；方案可应用并撤销。' });
  const action = Object.assign(document.createElement('button'), { id: 'rearrange', type: 'button', disabled: true, textContent: '试着留在房内重摆 ↗' });
  const status = Object.assign(document.createElement('p'), { id: 'rearrangement-status', className: 'hint', textContent: '先得到有限网格中的移出提案，再搜索。' });
  status.setAttribute('role', 'status');
  const steps = Object.assign(document.createElement('ol'), { id: 'rearrangement-steps' });
  const apply = Object.assign(document.createElement('button'), { id: 'apply-rearrangement', className: 'primary', type: 'button', disabled: true, textContent: '把室内方案放进平面并撤销 ↶' });
  panel.append(heading, introduction, action, status, steps, apply);
  element('apply').after(panel);
}
addRearrangementPanel();
function addRobustnessPanel() {
  const panel = Object.assign(document.createElement('section'), { id: 'robustness-panel', className: 'edit-details' });
  panel.setAttribute('aria-labelledby', 'robustness-title');
  const heading = Object.assign(document.createElement('h3'), { id: 'robustness-title', textContent: '边界有偏移，最少要移出几件？' });
  const introduction = Object.assign(document.createElement('p'), { className: 'hint', textContent: '房间每条边与矩形每条边独立偏移 ±ε，取最坏情况；端点和圆形包络直径视为精确，不估计概率。' });
  const label = Object.assign(document.createElement('label'), { htmlFor: 'edge-tolerance', textContent: '边线偏移上限 ε / 厘米（0–30，步长 1）' });
  const tolerance = Object.assign(document.createElement('input'), { id: 'edge-tolerance', type: 'range', min: '0', max: '30', step: '1', value: '5' });
  const output = Object.assign(document.createElement('output'), { id: 'edge-tolerance-output', textContent: '±5 cm' });
  output.setAttribute('for', 'edge-tolerance');
  const action = Object.assign(document.createElement('button'), { id: 'robustness', type: 'button', disabled: true, textContent: '检查边界偏移' });
  const cancel = Object.assign(document.createElement('button'), { id: 'cancel-robustness', type: 'button', hidden: true, textContent: '停止检查' });
  const actions = Object.assign(document.createElement('div'), { className: 'edit-actions' });
  actions.append(action, cancel);
  const status = Object.assign(document.createElement('p'), { id: 'robustness-status', className: 'hint' });
  status.setAttribute('role', 'status');
  const details = Object.assign(document.createElement('div'), { id: 'robustness-details', hidden: true });
  const scope = Object.assign(document.createElement('p'), { className: 'hint', textContent: '比较原边线的最少移出提案与不确定性包络内独立搜索的移出提案，不验证当前室内重摆路线，也不代表原房间的任意摆放均成立。结果不应用到平面；件数最少仅限各自有限图，不作无障碍合规、工程或安全判断。' });
  panel.append(heading, introduction, label, tolerance, output, actions, status, details, scope);
  document.querySelector('.inspector').append(panel);
}
addRobustnessPanel();
const target = (scene, key) => key === 'start' || key === 'goal' ? scene[key] : scene.objects.find((object) => object.id === key);
const route = () => {
  const candidate = result?.[view === 'after' ? 'proposal' : 'original'];
  if (candidate?.found) return candidate;
  return view === 'before' && rearrangement?.status === 'rearranged' ? rearrangement.route : null;
};
function message(text, error = false) { element('message').textContent = text; element('message').classList.toggle('error', error); }
function remember(previous) { history.push(clone(previous)); if (history.length > 60) history.shift(); }
function stopPlayback() { cancelAnimationFrame(animation); animation = 0; element('play').textContent = '▷ 沿路线试走'; element('play').setAttribute('aria-pressed', 'false'); }
function invalidate(delay = 180) {
  generation += 1; clearTimeout(analysisTimer); clearTimeout(deadline); worker?.terminate(); worker = null;
  result = null; rearrangement = null; robustness = null; analysisError = ''; rearrangementError = ''; robustnessError = ''; rearrangementBusy = false; robustnessBusy = false; view = 'before'; stopPlayback(); element('progress').value = 0;
  render(); if (delay !== null) analysisTimer = setTimeout(analyze, delay);
}
function replace(next, text, { record = true, delay = 180, sample = null } = {}) {
  try {
    const validated = validateProject(next);
    if (record) remember(project);
    project = validated; sampleKey = sample;
    if (!target(project.scene, selected)) selected = 'start';
    invalidate(delay); message(text); return true;
  } catch (error) { message(`未修改平面：${error.message}`, true); return false; }
}
function analyze(operation = 'analyze') {
  const revision = generation, tolerance = edgeTolerance;
  try {
    const current = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
    worker = current;
    const finish = (reply) => {
      if (revision !== generation || worker !== current || reply?.generation !== revision || (reply.operation && reply.operation !== operation)) return;
      if (reply.ok && operation === 'robustness' && reply.result?.edgeTolerance !== tolerance) return;
      clearTimeout(deadline); current.terminate(); worker = null;
      if (reply.ok) {
        if (operation === 'robustness') { robustness = reply.result; robustnessError = ''; robustnessBusy = false; }
        else if (operation === 'rearrange') { rearrangement = reply.result; rearrangementError = ''; rearrangementBusy = false; }
        else result = reply.result;
      } else if (operation === 'robustness') {
        robustnessError = `${reply.error?.code ?? 'ANALYSIS_ERROR'}：${reply.error?.message ?? '无法读取计算结果。'}`; robustnessBusy = false;
      } else if (operation === 'rearrange') {
        rearrangementError = `${reply.error?.code ?? 'ANALYSIS_ERROR'}：${reply.error?.message ?? '无法读取计算结果。'}`; rearrangementBusy = false;
      } else analysisError = `${reply.error?.code ?? 'ANALYSIS_ERROR'}：${reply.error?.message ?? '无法读取计算结果。'}`;
      render();
    };
    current.onmessage = ({ data }) => finish(data);
    current.onerror = (event) => { event.preventDefault(); finish({ generation: revision, error: { message: '计算线程未能运行；请检查程序文件后重试。' } }); };
    current.onmessageerror = () => finish({ generation: revision, error: { message: '计算线程返回了无法读取的数据。' } });
    deadline = setTimeout(() => finish({ generation: revision, error: { code: 'TIMEOUT', message: `${operation === 'rearrange' ? '重摆搜索' : operation === 'robustness' ? '边界偏移检查' : '路线计算'}超过 15 秒，已停止。` } }), 15000);
    current.postMessage({ generation: revision, scene: project.scene, diameter: project.diameter, operation,
      edgeTolerance: operation === 'robustness' ? tolerance : undefined,
      analysis: operation === 'rearrange' || operation === 'robustness' ? result : undefined });
  } catch (error) {
    worker?.terminate(); worker = null; clearTimeout(deadline);
    if (operation === 'robustness') { robustnessError = error.message; robustnessBusy = false; }
    else if (operation === 'rearrange') { rearrangementError = error.message; rearrangementBusy = false; }
    else analysisError = error.message;
    render();
  }
}
function svgNode(name, attributes = {}, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}
function focusSelected() { [...plan.querySelectorAll('[data-key]')].find((node) => node.dataset.key === selected)?.focus({ preventScroll: true }); }
function draw() {
  const focused = document.activeElement?.closest('[data-key]')?.dataset.key;
  const { scene, diameter } = project, { width, height } = scene.room;
  plan.setAttribute('viewBox', `-0.65 -0.65 ${width + 1.3} ${height + 1.3}`);
  plan.setAttribute('font-family', 'Arial, sans-serif'); plan.setAttribute('font-size', '0.16');
  plan.setAttribute('aria-busy', String(!result && !analysisError)); plan.classList.toggle('stale', !result);
  plan.replaceChildren(svgNode('title', {}, `${scene.title}；米制平面，x 向右、y 向下`),
    svgNode('desc', {}, 'Tab 选择物件或端点。方向键移动 10 厘米，Shift 加方向键移动 50 厘米。也可用精确编辑表单。'),
    svgNode('rect', { width, height, fill: '#fbfcf8', stroke: '#87978a', 'stroke-width': 0.04 }));
  let grid = '';
  for (let position = 0; position <= width; position += 1) {
    grid += `M${position} 0V${height}`; plan.append(svgNode('text', { x: position, y: -0.22, fill: '#6c756e', 'text-anchor': 'middle' }, `${position}${position === width ? ' m' : ''}`));
  }
  for (let position = 0; position <= height; position += 1) {
    grid += `M0 ${position}H${width}`; plan.append(svgNode('text', { x: -0.18, y: position + 0.05, fill: '#6c756e', 'text-anchor': 'end' }, position));
  }
  plan.append(svgNode('path', { d: grid, fill: 'none', stroke: '#dce1d6', 'stroke-width': 0.012, 'pointer-events': 'none' }));
  const currentRoute = route();
  if (currentRoute) {
    const points = currentRoute.path.map((point) => `${point.x},${point.y}`).join(' ');
    plan.append(svgNode('polyline', { points, fill: 'none', stroke: '#337557', opacity: 0.13, 'stroke-width': diameter, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'pointer-events': 'none' }),
      svgNode('polyline', { points, class: 'route-line', fill: 'none', stroke: '#28704c', 'stroke-width': 0.04, 'stroke-dasharray': '.1 .07', 'pointer-events': 'none' }));
  }
  for (const object of [...scene.objects, { ...scene.start, id: 'start', label: endpointLabels.start }, { ...scene.goal, id: 'goal', label: endpointLabels.goal }]) {
    const endpoint = object.id === 'start' || object.id === 'goal';
    const removed = view === 'after' && result?.proposal.removedIds.includes(object.id);
    const label = `${object.label}；中心 ${number(object.x)}、${number(object.y)} 米${endpoint ? '' : `；尺寸 ${number(object.width)} × ${number(object.height)} 米；${object.movable ? '可移出' : '固定障碍'}`}${removed ? '；提案中移出' : ''}；方向键移动`;
    const group = svgNode('g', { 'data-key': object.id, tabindex: 0, role: 'button', 'aria-label': label, 'aria-pressed': String(selected === object.id), class: removed ? 'ghost' : '' });
    group.append(svgNode('title', {}, label));
    const stroke = selected === object.id ? '#b95c32' : endpoint ? '#28664b' : '#55695b';
    if (endpoint) {
      group.append(svgNode('circle', { cx: object.x, cy: object.y, r: diameter / 2, fill: '#c5dec6', 'fill-opacity': 0.3, stroke, 'stroke-width': 0.03, 'stroke-dasharray': '.07 .06' }),
        svgNode('circle', { cx: object.x, cy: object.y, r: 0.16, fill: '#28664b', stroke, 'stroke-width': 0.04 }));
    } else {
      group.append(svgNode('rect', { class: 'object-shape', x: object.x - object.width / 2, y: object.y - object.height / 2, width: object.width, height: object.height, rx: 0.025, fill: object.movable ? '#d6a17e' : '#65756b', stroke, 'stroke-width': selected === object.id ? 0.06 : 0.025, opacity: removed ? 0.35 : 1, 'stroke-dasharray': removed ? '.1 .08' : 'none' }));
    }
    if (endpoint || object.width > 0.5) group.append(svgNode('text', { x: object.x, y: object.y + (endpoint ? 0.65 : object.height / 2 + 0.22), fill: '#283830', 'text-anchor': 'middle', 'pointer-events': 'none' }, `${object.label.slice(0, 18)}${removed ? '（拟移出）' : ''}`));
    plan.append(group);
  }
  if (rearrangement?.status === 'rearranged' && view === 'before') {
    const preview = svgNode('g', { 'aria-hidden': 'true', 'pointer-events': 'none' });
    preview.append(svgNode('text', { x: 0, y: -0.34, fill: '#9b512f', 'font-size': 0.16 },
      '室内方案预览：橙色虚线为物件平移、半透明块为停放位置；绿色为保留路线（未应用）'));
    const points = rearrangement.route.path.map((point) => point.x + ',' + point.y).join(' ');
    preview.append(svgNode('polyline', { points, fill: 'none', stroke: '#3f8c69', opacity: 0.2,
      'stroke-width': diameter, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    svgNode('polyline', { points, fill: 'none', stroke: '#185d3d', 'stroke-width': 0.045,
      'stroke-dasharray': '.12 .08' }));
    for (const [index, step] of rearrangement.steps.entries()) {
      const object = project.scene.objects.find((item) => item.id === step.id);
      if (!object) continue;
      const path = step.path.map((point) => point.x + ',' + point.y).join(' ');
      preview.append(svgNode('polyline', { points: path, fill: 'none', stroke: '#bd663e', opacity: 0.75,
        'stroke-width': 0.045, 'stroke-dasharray': '.12 .08' }),
      svgNode('rect', { x: step.to.x - object.width / 2, y: step.to.y - object.height / 2,
        width: object.width, height: object.height, rx: 0.025, fill: '#e8aa83', 'fill-opacity': 0.55,
        stroke: '#bd663e', 'stroke-width': 0.035, 'stroke-dasharray': '.1 .07' }),
      svgNode('circle', { cx: step.from.x, cy: step.from.y, r: 0.095, fill: '#bd663e' }),
      svgNode('text', { x: step.from.x, y: step.from.y + 0.035, fill: '#fff', 'font-size': 0.1,
        'text-anchor': 'middle' }, String(index + 1)));
    }
    plan.append(preview);
  }
  drawTraveler(); if (focused) focusSelected();
}
function inspect() {
  const object = target(project.scene, selected), endpoint = selected === 'start' || selected === 'goal';
  const choices = [['start', endpointLabels.start], ['goal', endpointLabels.goal], ...project.scene.objects.map((item) => [item.id, item.label])];
  element('selection').replaceChildren(...choices.map(([key, label]) => new Option(label, key))); element('selection').value = selected;
  element('edit-label').value = endpoint ? endpointLabels[selected] : object.label; element('edit-label').disabled = endpoint;
  for (const axis of ['x', 'y']) { element(`edit-${axis}`).value = object[axis]; element(`edit-${axis}`).step = 'any'; }
  for (const dimension of ['width', 'height']) {
    element(`edit-${dimension}`).value = endpoint ? '' : object[dimension]; element(`edit-${dimension}`).disabled = endpoint;
    element(`edit-${dimension}`).step = 'any'; element(`edit-${dimension}`).min = '0.000001';
  }
  element('size-fields').hidden = endpoint; element('movable-field').hidden = endpoint;
  element('edit-movable').disabled = endpoint; element('edit-movable').checked = !endpoint && object.movable; element('delete').disabled = endpoint;
}
function renderRobustness() {
  element('edge-tolerance').value = edgeTolerance * 100;
  element('edge-tolerance-output').textContent = `±${number(edgeTolerance * 100)} cm`;
  element('robustness').disabled = !result || robustnessBusy || rearrangementBusy;
  element('robustness').textContent = robustnessBusy ? '正在检查边界偏移…' : robustness ? '重新检查边界偏移' : '检查边界偏移';
  element('cancel-robustness').hidden = !robustnessBusy;
  element('robustness-panel').setAttribute('aria-busy', String(robustnessBusy));
  const selectionChanged = robustness && robustness.edgeTolerance !== edgeTolerance;
  element('robustness-status').textContent = robustnessBusy
    ? `正在独立搜索 ±${number(edgeTolerance * 100)} cm 的最坏边线包络；当前平面与已完成结果保留。`
    : robustnessError ? `本次检查未完成：${robustnessError} 当前平面与已完成结果保留。`
      : !result ? '先完成当前平面分析；本项只在点击后计算。'
        : selectionChanged ? '所选偏移上限已改变，尚未重新计算；下方保留上次完成结果及其偏移上限。'
          : robustness ? '已完成独立比较；结果未应用，当前图面保持原有路线与重摆预览。' : '点击后单独计算；不会改变当前平面或重摆预览。';
  const details = element('robustness-details');
  details.hidden = !robustness; details.replaceChildren();
  if (!robustness) return;
  const statuses = {
    stable: '找到路线，最少移出数未增加',
    'extra-removals': '找到路线，需要更多移出',
    'grid-not-found': '本次有限图未找到路线',
    'no-baseline-route': '原边线提案无路线，无法比较',
    unsupported: '当前几何或工作预算不支持'
  };
  details.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: `上次完成结果 · ±${number(robustness.edgeTolerance * 100)} cm：${statuses[robustness.status]}` }));
  details.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: robustness.explanation }));
  for (const [key, label] of [['nominal', '原边线 · 最少移出提案'], ['robust', '最坏偏移包络 · 独立移出提案']]) {
    const candidate = robustness[key], witness = candidate?.route?.found ? candidate.route : null;
    const count = candidate?.removalCount;
    details.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: `${label}：${count === null || count === undefined ? '未得到移出件数' : `最少移出 ${count} 件`}` }));
    const metrics = Object.assign(document.createElement('dl'), { className: 'metrics' });
    for (const [title, value] of [['路线长度', witness ? `${witness.length.toFixed(2)} m` : '—'], ['沿路最窄包络直径', witness ? `${(witness.clearance * 2).toFixed(2)} m` : '—']]) {
      const metric = document.createElement('div');
      metric.append(Object.assign(document.createElement('dt'), { textContent: title }), Object.assign(document.createElement('dd'), { textContent: value }));
      metrics.append(metric);
    }
    details.append(metrics);
    if (key === 'robust' && witness) details.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: witness.removedIds.length ? `拟移出（未应用）：${witness.removedIds.map((id) => target(project.scene, id)?.label ?? id).join('、')}。` : '此独立提案无需移出物件。' }));
  }
  for (const limitation of robustness.limitations) details.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: limitation }));
}
function render() {
  element('room-title').value = project.scene.title;
  element('room-width').value = project.scene.room.width;
  element('room-height').value = project.scene.room.height;
  element('scene-name').textContent = project.scene.title; element('diameter').value = project.diameter * 100;
  element('diameter-output').replaceChildren(document.createTextNode(number(project.diameter * 100)), Object.assign(document.createElement('small'), { textContent: 'cm' }));
  element('undo').disabled = history.length === 0;
  for (const kind of ['pair', 'one', 'blank']) element(`sample-${kind}`).classList.toggle('active', sampleKey === kind);
  const titles = { open: '原来的摆放就有路', repairable: `移出 ${result?.minimalRemovalCount} 件，找到一条路`, unresolved: '本次网格中还没有找到路' };
  element('result-title').textContent = result ? titles[result.status] : analysisError ? '计算未完成' : '寻找一条路…';
  element('result-copy').textContent = result?.explanation ?? (analysisError || '平面已更新，正在检查当前包络与可移出组合。');
  element('removal-list').replaceChildren(...(result?.proposal.removedIds ?? []).map((id) => Object.assign(document.createElement('li'), { textContent: target(project.scene, id)?.label ?? id })));
  for (const name of ['before', 'after']) { element(`view-${name}`).classList.toggle('active', view === name); element(`view-${name}`).setAttribute('aria-pressed', String(view === name)); }
  element('view-after').disabled = !result?.proposal.found; element('apply').disabled = !result?.proposal.removedIds.length;
  const canRearrange = result?.proposal.found && result.proposal.removedIds.length > 0;
  element('rearrange').disabled = !canRearrange || rearrangementBusy || robustnessBusy;
  element('rearrange').textContent = rearrangementBusy ? '正在寻找室内停放位置…' : rearrangement ? '重新探索室内摆放' : '试着留在房内重摆 ↗';
  element('rearrangement-status').textContent = rearrangementBusy
    ? '检查几种物件次序、平面位置与无碰撞的拖移路线。'
    : rearrangement ? rearrangement.explanation + ' ' + (rearrangement.limitations?.slice(0, 2).join(' ') ?? '')
      : rearrangementError || (canRearrange ? '将单独探索；不会自动改变当前平面。' : '先得到有限网格中的移出提案，再搜索。');
  element('rearrangement-steps').replaceChildren(...(rearrangement?.steps ?? []).map((step) =>
    Object.assign(document.createElement('li'), {
      textContent: `${target(step.id === 'start' || step.id === 'goal' ? project.scene : { ...project.scene, objects: rearrangement.scene.objects }, step.id)?.label ?? step.id}：${number(step.from.x)}、${number(step.from.y)} → ${number(step.to.x)}、${number(step.to.y)} 米 · ${number(step.length)} 米拖移`
    })));
  element('apply-rearrangement').disabled = rearrangement?.status !== 'rearranged';
  element('export-svg').disabled = !result; element('play').disabled = !route(); element('progress').disabled = !route();
  element('route-length').textContent = route() ? `${route().length.toFixed(2)} m` : '—';
  element('route-clearance').textContent = route() ? `${(route().clearance * 2).toFixed(2)} m` : '—';
  element('model-detail').textContent = result ? `${number(result.cellSize * 100)} cm 网格 · ${result.nodeCount} 个格点 · 检查 ${result.subsetsEvaluated} 组移出组合。最少件数仅限本图；不是连续空间最短或合规判断。` : '10 cm 有限网格；每段检查整个圆盘；旧结果已清除。';
  element('drawing-status').textContent = rearrangement?.status === 'rearranged' && view === 'before'
    ? '室内方案预览 · 橙色虚线为物件平移，半透明块为新位置；绿线为保留路线（尚未应用）'
    : result ? `${view === 'after' ? '移出提案预览，尚未应用' : '现在的摆放'} · ${route() ? '当前包络下找到路线' : '此图未找到路线'}` : analysisError ? '计算已停止；当前平面仍保留' : '正在检查当前平面…';
  renderRobustness(); inspect(); draw();
}
function cancelRobustness(text) {
  if (!robustnessBusy) return;
  clearTimeout(deadline); worker?.terminate(); worker = null; robustnessBusy = false; robustnessError = text;
}
element('edge-tolerance').addEventListener('input', (event) => {
  const centimetres = event.target.valueAsNumber;
  if (!Number.isInteger(centimetres) || centimetres < 0 || centimetres > 30 || centimetres / 100 === edgeTolerance) return;
  cancelRobustness('偏移上限已改变，已停止旧检查；请点击重新计算。');
  edgeTolerance = centimetres / 100; render();
});
element('robustness').addEventListener('click', () => {
  if (!result || worker || robustnessBusy || rearrangementBusy || drag) return;
  robustnessBusy = true; robustnessError = ''; render(); analyze('robustness');
});
element('cancel-robustness').addEventListener('click', () => { cancelRobustness('已停止边界偏移检查。'); render(); });
element('rearrange').addEventListener('click', () => {
  if (!result?.proposal.found || !result.proposal.removedIds.length || rearrangementBusy || robustnessBusy || worker || drag) return;
  rearrangementBusy = true; rearrangement = null; rearrangementError = ''; render(); analyze('rearrange');
});
element('apply-rearrangement').addEventListener('click', () => {
  if (rearrangement?.status !== 'rearranged') return;
  const next = clone(project); next.scene = clone(rearrangement.scene);
  if (replace(next, '已应用室内重摆方案；所有物件仍在原房间，可撤销或继续编辑。')) {
    selected = next.scene.objects.some((object) => object.id === selected) ? selected : 'start';
  }
});
function drawTraveler() {
  plan.querySelector('[data-traveler]')?.remove();
  const current = route(); if (!current) { element('progress-label').textContent = 'A → B'; return; }
  const fraction = Number(element('progress').value) / 1000; let remaining = current.length * fraction, point = current.path[0];
  for (let index = 1; index < current.path.length; index += 1) {
    const start = current.path[index - 1], end = current.path[index], length = Math.hypot(end.x - start.x, end.y - start.y);
    point = end; if (remaining <= length && length > 0) { point = { x: start.x + (end.x - start.x) * remaining / length, y: start.y + (end.y - start.y) * remaining / length }; break; } remaining -= length;
  }
  plan.append(svgNode('circle', { 'data-traveler': '', cx: point.x, cy: point.y, r: project.diameter / 2, fill: '#6aaf89', 'fill-opacity': 0.22, stroke: '#28664b', 'stroke-width': 0.035, 'pointer-events': 'none' }));
  element('progress-label').textContent = `${Math.round(fraction * 100)}% · ${number(fraction * current.length)} m`;
}
function move(next, key, x, y) {
  const object = target(next.scene, key), halfWidth = (object.width ?? 0) / 2, halfHeight = (object.height ?? 0) / 2;
  object.x = Math.max(halfWidth, Math.min(next.scene.room.width - halfWidth, Math.round(x * 100) / 100));
  object.y = Math.max(halfHeight, Math.min(next.scene.room.height - halfHeight, Math.round(y * 100) / 100));
}
function select(key) { selected = key; inspect(); draw(); }
const pointer = (event) => new DOMPoint(event.clientX, event.clientY).matrixTransform(plan.getScreenCTM().inverse());
plan.addEventListener('focusin', (event) => { const key = event.target.closest('[data-key]')?.dataset.key; if (key && key !== selected) { select(key); focusSelected(); } });
plan.addEventListener('pointerdown', (event) => {
  const key = event.target.closest('[data-key]')?.dataset.key; if (!key || event.button !== 0 || drag) return;
  event.preventDefault();
  if (selected !== key) {
    selected = key; inspect();
    for (const group of plan.querySelectorAll('[data-key]')) {
      const active = group.dataset.key === key;
      group.setAttribute('aria-pressed', String(active));
      group.querySelector('.object-shape')?.setAttribute('stroke', active ? '#b95c32' : '#55695b');
      for (const marker of group.querySelectorAll('circle')) marker.setAttribute('stroke', active ? '#b95c32' : '#28664b');
    }
  }
  drag = { key, pointerId: event.pointerId, pointer: pointer(event), origin: clone(target(project.scene, key)), before: clone(project), changed: false };
  plan.setPointerCapture(event.pointerId);
});
plan.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const point = pointer(event), next = clone(project); move(next, drag.key, drag.origin.x + point.x - drag.pointer.x, drag.origin.y + point.y - drag.pointer.y);
  const moved = target(next.scene, drag.key), previous = target(project.scene, drag.key);
  if (moved.x !== previous.x || moved.y !== previous.y) drag.changed = replace(next, '位置已改变；松开后重新分析。', { record: false, delay: null }) || drag.changed;
});
function finishDrag(cancel = false) {
  const completed = drag; if (!completed) return; drag = null;
  if (plan.hasPointerCapture(completed.pointerId)) plan.releasePointerCapture(completed.pointerId);
  if (!completed.changed) return;
  if (cancel) replace(completed.before, '已取消本次拖动。', { record: false });
  else { remember(completed.before); element('undo').disabled = false; analysisTimer = setTimeout(analyze, 100); message('位置已更新；只在本标签页生效，可撤销。'); }
}
plan.addEventListener('pointerup', (event) => { if (event.pointerId === drag?.pointerId) finishDrag(); });
plan.addEventListener('pointercancel', () => finishDrag(true)); plan.addEventListener('lostpointercapture', () => finishDrag(true));
plan.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { finishDrag(true); return; }
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  const key = event.target.closest('[data-key]')?.dataset.key; if (!direction || !key || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault(); const next = clone(project), object = target(next.scene, key), step = event.shiftKey ? 0.5 : 0.1;
  move(next, key, object.x + direction[0] * step, object.y + direction[1] * step);
  replace(next, '已用键盘更新位置；可撤销。'); focusSelected();
});
element('selection').addEventListener('change', (event) => select(event.target.value));
element('edit-form').addEventListener('submit', (event) => {
  event.preventDefault(); const next = clone(project), object = target(next.scene, selected);
  object.x = element('edit-x').valueAsNumber; object.y = element('edit-y').valueAsNumber;
  if (selected !== 'start' && selected !== 'goal') Object.assign(object, { label: element('edit-label').value, width: element('edit-width').valueAsNumber, height: element('edit-height').valueAsNumber, movable: element('edit-movable').checked });
  replace(next, '精确位置与尺寸已更新；可撤销。');
});
for (const [id, movable] of [['add-item', true], ['add-wall', false]]) element(id).addEventListener('click', () => {
  const next = clone(project); let index = 1; while (next.scene.objects.some((object) => object.id === `item-${index}`)) index += 1;
  const key = `item-${index}`; next.scene.objects.push({ id: key, label: movable ? '新物件' : '新固定障碍', x: next.scene.room.width / 2, y: next.scene.room.height / 2, width: 0.8, height: 0.6, movable });
  if (replace(next, '已添加可编辑矩形；尺寸是占位假设。')) select(key);
});
element('delete').addEventListener('click', () => { if (selected === 'start' || selected === 'goal') return; const next = clone(project); next.scene.objects = next.scene.objects.filter((object) => object.id !== selected); replace(next, '物件已删除；可撤销。'); });
element('undo').addEventListener('click', () => { const previous = history.at(-1); if (previous && replace(previous, '已撤销；重新检查恢复的平面。', { record: false })) { history.pop(); element('undo').disabled = history.length === 0; } });
for (const kind of ['pair', 'one', 'blank']) element(`sample-${kind}`).addEventListener('click', () => replace({ ...project, diameter: 0.85, scene: sample(kind) }, '已载入虚构样例；原平面可在本页撤销。', { sample: kind }));
element('diameter').max = '180'; element('diameter').step = 'any'; document.querySelector('.range-captions span:last-child').textContent = '180 cm';
element('diameter').addEventListener('input', (event) => replace({ ...project, diameter: Number(event.target.value) / 100 }, '包络已改变；停止调节后重新计算。', { delay: 240 }));
for (const name of ['before', 'after']) element(`view-${name}`).addEventListener('click', () => { if (name === 'after' && !result?.proposal.found) return; view = name; stopPlayback(); element('progress').value = 0; render(); });
element('apply').addEventListener('click', () => {
  const ids = new Set(result?.proposal.removedIds ?? []); if (!ids.size) return;
  if ([...ids].some((id) => !project.scene.objects.find((object) => object.id === id && object.movable))) { message('提案已失效，请重新计算。', true); return; }
  const next = clone(project); next.scene.objects = next.scene.objects.filter((object) => !ids.has(object.id));
  replace(next, `已从本页区域移出 ${ids.size} 件物件；没有安排新存放位置，可撤销。`);
});
element('progress').addEventListener('input', () => { stopPlayback(); drawTraveler(); });
element('play').addEventListener('click', () => {
  if (animation) { stopPlayback(); return; } if (!route()) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { message('已遵循减少动画偏好；可拖动进度条检查包络。'); return; }
  let position = Number(element('progress').value), previous = performance.now(); if (position >= 1000) position = 0;
  element('play').textContent = 'Ⅱ 暂停试走'; element('play').setAttribute('aria-pressed', 'true');
  const tick = (now) => { position = Math.min(1000, position + (now - previous) / 10); previous = now; element('progress').value = position; drawTraveler(); if (position < 1000) animation = requestAnimationFrame(tick); else stopPlayback(); };
  animation = requestAnimationFrame(tick);
});
function download(contents, type, filename) {
  const url = URL.createObjectURL(new Blob([contents], { type })), link = document.createElement('a');
  link.href = url; link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
element('export-json').addEventListener('click', () => {
  try { download(JSON.stringify(validateProject(project), null, 2), 'application/json', 'borrowspace-plan.json'); message('已导出独立 JSON 文件；本页不会自动保存。'); } catch (error) { message(error.message, true); }
});
element('import').addEventListener('click', () => { message('选择 everone-borrowspace v1 JSON，最大 256 KiB；验证失败会保留当前平面。'); element('file').click(); });
element('file').addEventListener('change', async (event) => {
  const file = event.target.files[0], request = ++importGeneration, revision = generation; event.target.value = ''; if (!file) return;
  try {
    if (file.size > maximumFileBytes) throw new Error('文件超过 256 KiB 上限。');
    const imported = validateProject(JSON.parse(await file.text()));
    if (request !== importGeneration || revision !== generation) throw new Error('读取期间平面已有改动，请重新选择文件。');
    replace(imported, '已完整验证并导入；只替换本标签页平面，原平面可撤销。');
  } catch (error) { if (request === importGeneration) message(`导入失败，当前平面保持不变：${error.message}`, true); }
});
element('export-svg').addEventListener('click', () => {
  if (!result) return;
  const drawing = plan.cloneNode(true), output = svgNode('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 1000 940', width: 1000, height: 940, role: 'img', 'font-family': 'Arial, sans-serif' });
  for (const node of [drawing, ...drawing.querySelectorAll('*')]) for (const attribute of ['id', 'class', 'tabindex', 'data-key', 'aria-pressed', 'aria-busy']) node.removeAttribute(attribute);
  drawing.setAttribute('x', 30); drawing.setAttribute('y', 85); drawing.setAttribute('width', 940); drawing.setAttribute('height', 590);
  output.append(svgNode('title', {}, '借位 · 有限网格通路实验'), svgNode('rect', { width: 1000, height: 940, fill: '#fbfcf8' }),
    svgNode('text', { x: 40, y: 37, 'font-size': 23, fill: '#283830' }, `借位 / Borrowspace · ${project.scene.title.slice(0, 48)}`),
    svgNode('text', { x: 40, y: 66, 'font-size': 15 }, `${view === 'after' ? '移出提案预览，尚未应用' : '现在的摆放'} · 包络直径 ${number(project.diameter)} m · 房间 ${number(project.scene.room.width)} × ${number(project.scene.room.height)} m`), drawing);
  const notes = [result.explanation, `当前视图：${route() ? `路线 ${route().length.toFixed(2)} m；沿路最窄包络直径 ${(route().clearance * 2).toFixed(2)} m` : '本次图中未找到路线'}；${result.nodeCount} 格点 / ${result.subsetsEvaluated} 组移出组合。`,
    'SVG 绘出导出时本页的平面；绿色线为当前通路见证，物件中间搬运动作不作现实模拟。',
    '米制；x 向右、y 向下；矩形以中心定位。10 cm 有限网格，每段检查整个圆盘。',
    '最少移出仅限本搜索图；未找到路线不证明连续空间不可能；路线不是连续平面全局最短。',
    '圆盘只是假设尺度，不代表人体或轮椅标准；不模拟旋转、门扇、坡度、地面或人流。',
    '不作无障碍合规、应急疏散、安全或工程判断。虚构样例与输入平面均未经现场测量核实。'];
  notes.forEach((text, index) => output.append(svgNode('text', { x: 40, y: 708 + index * 30, 'font-size': 13, fill: '#445348' }, text)));
  download(new XMLSerializer().serializeToString(output), 'image/svg+xml', 'borrowspace-route.svg'); message('已导出含模型限制的独立 SVG；文件显示当前视图。');
});
element('offline').addEventListener('click', async () => {
  const button = element('offline'), status = element('offline-status'); button.disabled = true;
  try {
    if (!isSecureContext || !('serviceWorker' in navigator) || !('caches' in window)) throw new Error('需要 HTTPS 或可信本机地址，以及支持离线缓存的浏览器。');
    status.textContent = '正在准备本作品程序；不读取或保存平面。';
    const registration = await navigator.serviceWorker.register(new URL('./sw.js', import.meta.url), { scope: new URL('./', import.meta.url).href, updateViaCache: 'none' });
    const installing = registration.installing;
    if (installing) await new Promise((resolve, reject) => {
      const finish = () => { if (!['installed', 'activated', 'redundant'].includes(installing.state)) return; clearTimeout(timeout); installing.removeEventListener('statechange', finish); if (installing.state === 'redundant') reject(new Error('程序安装失败，请联网重试。')); else resolve(); };
      const timeout = setTimeout(() => { installing.removeEventListener('statechange', finish); reject(new Error('离线准备超时，请联网重试。')); }, 15000); installing.addEventListener('statechange', finish); finish();
    });
    if (!registration.active && !registration.waiting && installing?.state !== 'installed') throw new Error('离线程序尚未安装完成。');
    status.textContent = registration.waiting ? '新版等待启用；请先导出 JSON，再关闭本作品旧标签并重开。' : '程序已安装；浏览器可能清理缓存。平面不保存，离开前请导出 JSON。';
  } catch (error) { status.textContent = `离线准备未完成：${error.message}`; } finally { button.disabled = false; }
});
element('room-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const next = clone(project);
  next.scene.title = element('room-title').value.trim();
  next.scene.room = { width: Number(element('room-width').value), height: Number(element('room-height').value) };
  if (!next.scene.title) { message('请为这个空间起一个名字；平面未改动。', true); return; }
  replace(next, '房间参数已更新；所有端点和物件都完整保留。');
});
invalidate(0);
