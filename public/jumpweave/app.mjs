import { optimizeOrder } from './route.mjs';
import { makeDemoSvg, parseStitchSvg, reorderStitchSvg } from './svg.mjs';

const NS = 'http://www.w3.org/2000/svg';
const get = id => document.getElementById(id);
const state = { model: null, before: [], result: null, selected: null, request: 0 };

function svgNode(tag, attributes = {}, label) {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (label !== undefined) element.textContent = String(label);
  return element;
}

function status(message, error = false) {
  get('status').textContent = message;
  get('status').classList.toggle('is-error', error);
}

function escapeXml(text) {
  return String(text).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);
}

function invalidate(message) {
  state.result = null;
  get('export-svg').disabled = true;
  get('export-json').disabled = true;
  get('baseline-distance').textContent = '—';
  get('optimized-distance').textContent = '—';
  get('saving').textContent = '—';
  renderBlocks();
  draw();
  status(message);
}

function currentOrigin() {
  const origin = [Number(get('origin-x').value), Number(get('origin-y').value)];
  if (!origin.every(value => Number.isFinite(value) && Math.abs(value) <= 100_000)) throw new RangeError('起针原点必须是 ±100000 mm 范围内的有限坐标。');
  return origin;
}

function measured(result) { return result.toFixed(2) + ' mm'; }

function renderConstraints() {
  const list = get('constraints');
  const from = get('before-first');
  const to = get('before-last');
  from.replaceChildren(new Option('选择针迹块', ''));
  to.replaceChildren(new Option('选择针迹块', ''));
  for (const block of state.model?.blocks ?? []) {
    from.add(new Option(block.id, block.id));
    to.add(new Option(block.id, block.id));
  }
  list.replaceChildren();
  if (!state.before.length) {
    const empty = document.createElement('li');
    empty.textContent = '没有额外先后关系。';
    list.append(empty);
  }
  for (const [index, [earlier, later]] of state.before.entries()) {
    const item = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = earlier + ' → ' + later;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '移除';
    remove.setAttribute('aria-label', '移除前置关系 ' + earlier + ' 在 ' + later + ' 之前');
    remove.addEventListener('click', () => {
      state.before.splice(index, 1);
      invalidate('前置关系已改变；旧求解与导出已失效。');
      renderConstraints();
    });
    item.append(text, remove);
    list.append(item);
  }
  get('add-before').disabled = !state.model || state.model.blocks.length < 2;
}

function renderBlocks() {
  const list = get('block-list');
  list.replaceChildren();
  if (!state.model) {
    list.append(Object.assign(document.createElement('p'), { className: 'empty-hint', textContent: '尚未载入针迹块。\n导入 SVG，或从示例开始。' }));
    get('solve').disabled = true;
    return;
  }
  get('solve').disabled = false;
  const order = state.result?.order ?? state.model.blocks.map(block => block.id);
  const ordered = new Map(order.map((id, index) => [id, index]));
  for (const block of [...state.model.blocks].sort((a, b) => ordered.get(a.id) - ordered.get(b.id))) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'block-row' + (block.id === state.selected ? ' is-selected' : '');
    button.setAttribute('aria-pressed', String(block.id === state.selected));
    const number = document.createElement('span');
    number.className = 'block-number';
    number.textContent = String(ordered.get(block.id) + 1).padStart(2, '0');
    const id = document.createElement('strong');
    id.textContent = block.id;
    const endpoints = document.createElement('small');
    endpoints.textContent = '入口 ' + block.entry.map(value => value.toFixed(2)).join(', ') + ' · 出口 ' + block.exit.map(value => value.toFixed(2)).join(', ') + ' mm';
    button.append(number, id, endpoints);
    button.addEventListener('click', () => {
      state.selected = state.selected === block.id ? null : block.id;
      renderBlocks();
      draw();
    });
    list.append(button);
  }
}

function draw() {
  const canvas = get('canvas');
  canvas.replaceChildren();
  if (!state.model) {
    canvas.setAttribute('aria-label', '针迹块编辑画布；尚未载入设计');
    return;
  }
  const { widthMm, heightMm, blocks } = state.model;
  const area = { width: 840, height: 500 };
  const scale = Math.min(area.width / widthMm, area.height / heightMm);
  const offsetX = 30 + (area.width - widthMm * scale) / 2;
  const offsetY = 38 + (area.height - heightMm * scale) / 2;
  const xy = point => [offsetX + point[0] * scale, offsetY + point[1] * scale];
  const ordered = new Map((state.result?.order ?? blocks.map(block => block.id)).map((id, index) => [id, index]));
  canvas.setAttribute('aria-label', blocks.length + ' 个固定手工针迹块，画幅 ' + widthMm + ' 乘 ' + heightMm + ' 毫米' + (state.result ? '；连接顺序已优化' : '；当前使用原顺序'));
  canvas.append(svgNode('title', {}, blocks.length + ' 个固定的同色手工针迹块'));
  canvas.append(svgNode('rect', { x: offsetX, y: offsetY, width: widthMm * scale, height: heightMm * scale, class: 'fabric' }));
  for (let x = 0; x <= widthMm + 1e-9; x += Math.max(1, widthMm / 10)) {
    const point = xy([x, 0]);
    canvas.append(svgNode('line', { x1: point[0], x2: point[0], y1: offsetY, y2: offsetY + heightMm * scale, class: 'grid-line' }));
  }
  for (let y = 0; y <= heightMm + 1e-9; y += Math.max(1, heightMm / 8)) {
    const point = xy([0, y]);
    canvas.append(svgNode('line', { x1: offsetX, x2: offsetX + widthMm * scale, y1: point[1], y2: point[1], class: 'grid-line' }));
  }
  if (state.result && get('play-order').checked) {
    for (const segment of state.result.segments) {
      const first = xy(segment.from);
      const second = xy(segment.to);
      canvas.append(svgNode('line', { x1: first[0], y1: first[1], x2: second[0], y2: second[1], class: 'jump-line' }));
    }
  }
  const scaleGroup = document.createElementNS(NS, 'g');
  scaleGroup.setAttribute('transform', 'translate(' + offsetX + ' ' + offsetY + ') scale(' + scale + ')');
  for (const block of blocks) {
    const points = block.points.map(point => point.join(',')).join(' ');
    const group = svgNode('g', { class: 'stitch-block' + (state.selected === block.id ? ' is-selected' : ''), tabindex: '0', role: 'button', 'aria-label': block.id + '；' + block.points.length + ' 个固定针迹；入口 ' + block.entry.map(value => value.toFixed(2)).join(', ') + ' 毫米；出口 ' + block.exit.map(value => value.toFixed(2)).join(', ') + ' 毫米' });
    const path = svgNode('polyline', { points, class: 'stitch-path', 'vector-effect': 'non-scaling-stroke' });
    group.append(path);
    const entry = svgNode('circle', { cx: block.entry[0], cy: block.entry[1], r: 1.2, class: 'entry-dot', 'vector-effect': 'non-scaling-stroke' });
    const exit = svgNode('circle', { cx: block.exit[0], cy: block.exit[1], r: 1.7, class: 'exit-dot', 'vector-effect': 'non-scaling-stroke' });
    group.append(entry, exit);
    if (state.result) {
      const location = xy(block.entry);
      group.append(svgNode('text', { x: (location[0] - offsetX) / scale + .8, y: (location[1] - offsetY) / scale - .8, class: 'order-label' }, String(ordered.get(block.id) + 1).padStart(2, '0')));
    }
    group.addEventListener('click', () => { state.selected = state.selected === block.id ? null : block.id; renderBlocks(); draw(); });
    group.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        state.selected = state.selected === block.id ? null : block.id;
        renderBlocks();
        draw();
      }
    });
    scaleGroup.append(group);
  }
  canvas.append(scaleGroup);
  if (state.selected) {
    const block = blocks.find(item => item.id === state.selected);
    const first = xy(block.entry);
    const second = xy(block.exit);
    canvas.append(svgNode('text', { x: 38, y: 570, class: 'selected-note' }, block.id + ' · ' + block.points.length + ' 个针迹点 · 入口 (' + block.entry.map(value => value.toFixed(2)).join(', ') + ') · 出口 (' + block.exit.map(value => value.toFixed(2)).join(', ') + ') mm'));
    canvas.append(svgNode('circle', { cx: first[0], cy: first[1], r: 5, class: 'entry-ring' }), svgNode('circle', { cx: second[0], cy: second[1], r: 5, class: 'exit-ring' }));
  }
  get('play-order').disabled = !state.result;
}

function adopt(model, message, { before = [], origin = [0, 0] } = {}) {
  state.model = model;
  state.before = before;
  state.result = null;
  state.selected = model.blocks[0]?.id ?? null;
  get('origin-x').value = String(origin[0]);
  get('origin-y').value = String(origin[1]);
  get('play-order').checked = false;
  get('play-order').disabled = true;
  get('baseline-distance').textContent = '—';
  get('optimized-distance').textContent = '—';
  get('saving').textContent = '—';
  get('export-svg').disabled = true;
  get('export-json').disabled = true;
  get('source-text').value = model.svgText;
  renderConstraints();
  renderBlocks();
  draw();
  status(message);
}

function loadText(text, label) {
  const model = parseStitchSvg(text);
  adopt(model, label + ' · ' + model.blocks.length + ' 个固定同色块 · ' + model.widthMm + ' × ' + model.heightMm + ' mm。当前顺序是唯一的起始参照，不表示制造商默认顺序。');
}

function loadProject(text, label) {
  const project = JSON.parse(text);
  if (!project || typeof project !== 'object' || project.format !== 'everone-jumpweave-project' || project.version !== 1
    || !project.model || typeof project.model.svgText !== 'string' || !Array.isArray(project.before)) {
    throw new TypeError('不是受支持的 Jumpweave 项目 JSON；当前工程保留。');
  }
  const model = parseStitchSvg(project.model.svgText);
  const probe = optimizeOrder({ blocks: model.blocks, before: project.before, origin: project.origin });
  if (probe.status !== 'optimal') throw new TypeError('项目中的前置关系无可行次序；当前工程保留。');
  adopt(model, '已验证项目 SVG、用户前置关系与起针原点；存档中的派生路线不被信任，按当前引擎重新计算。', { before: structuredClone(project.before), origin: [...project.origin] });
  solve();
  if (state.result) status(label + ' · 已重算 ' + state.result.order.length + ' 个针迹块；不接受项目文件里保存的求解结果作为可信证据。');
}

function exportBlob(name, content, mime) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function solve() {
  if (!state.model) return;
  try {
    const origin = currentOrigin();
    const result = optimizeOrder({ blocks: state.model.blocks, before: state.before, origin });
    state.result = result.status === 'optimal' ? result : null;
    get('baseline-distance').textContent = measured(result.baselineDistance);
    get('optimized-distance').textContent = result.status === 'optimal' ? measured(result.distance) : '无可行顺序';
    get('saving').textContent = result.status === 'optimal' ? measured(result.baselineDistance - result.distance) : '—';
    if (result.status === 'optimal') {
      get('export-svg').disabled = false;
      get('export-json').disabled = false;
      get('play-order').disabled = false;
      status('在声明的前置关系下找到固定端点次序的数值最优排列。基线 ' + (result.baselineFeasible ? '满足约束' : '不满足前置关系') + ' · ' + result.states.toLocaleString('en-US') + ' 个可达 DP 状态 · 距离只计起点与块间连接。');
    } else {
      get('export-svg').disabled = true;
      get('export-json').disabled = true;
      get('play-order').disabled = true;
      status('前置关系形成有向环：' + result.conflictCycle.join(' → ') + '。无可行次序，不生成导出。', true);
    }
    renderBlocks();
    draw();
  } catch (error) {
    state.result = null;
    get('export-svg').disabled = true;
    get('export-json').disabled = true;
    status(error instanceof Error ? error.message : '求解失败；源设计保留。', true);
  }
}

get('demo').addEventListener('click', () => {
  try { loadText(makeDemoSvg(), '原创固定针迹示例已载入'); }
  catch (error) { status(error.message, true); }
});

get('reset').addEventListener('click', () => {
  state.request += 1;
  state.model = null;
  state.before = [];
  state.result = null;
  state.selected = null;
  get('import-svg').value = '';
  get('source-text').value = '';
  get('origin-x').value = '0';
  get('origin-y').value = '0';
  get('play-order').checked = false;
  get('play-order').disabled = true;
  renderConstraints();
  renderBlocks();
  draw();
  invalidate('已重置到空工作台；未写入或删除任何外部设计文件。');
});

get('import-svg').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  const request = ++state.request;
  try {
    if (file.size > 2097152) throw new RangeError('文件超过 2 MiB；当前工程保留。');
    const text = await file.text();
    if (request !== state.request) return;
    if (file.name.toLowerCase().endsWith('.json')) loadProject(text, '已重新打开本地项目：' + file.name);
    else loadText(text, '已读取本地 SVG：' + file.name);
  } catch (error) {
    if (request === state.request) status((error instanceof Error ? error.message : '导入失败') + ' 当前工程与已有结果保留。', true);
  }
});

get('add-before').addEventListener('click', () => {
  const earlier = get('before-first').value;
  const later = get('before-last').value;
  if (!earlier || !later || earlier === later || state.before.some(pair => pair[0] === earlier && pair[1] === later)) {
    status('选择两个不同的针迹块，并避免重复关系。当前顺序保留。', true);
    return;
  }
  state.before.push([earlier, later]);
  renderConstraints();
  invalidate('前置关系已添加；请重新求解。');
});

for (const id of ['origin-x', 'origin-y']) get(id).addEventListener('input', () => {
  if (state.model) invalidate('起针原点已改变；旧求解与导出已失效。');
});

get('solve').addEventListener('click', solve);
get('play-order').addEventListener('change', draw);

get('export-svg').addEventListener('click', () => {
  if (!state.model || !state.result) return;
  try {
    const svg = reorderStitchSvg(state.model, state.result.order);
    exportBlob('jumpweave-' + state.result.order.length + '-blocks.svg', svg, 'image/svg+xml;charset=utf-8');
    status('已导出按求解次序排列的可编辑 SVG；块内坐标不变，并明确写入零短针合并、零长度过滤与无锁针设置。没有运行 Ink/Stitch 或机台验证。');
  } catch (error) { status(error.message, true); }
});

get('export-json').addEventListener('click', () => {
  if (!state.model || !state.result) return;
  const project = { format: 'everone-jumpweave-project', version: 1, model: { svgText: state.model.svgText }, before: structuredClone(state.before), origin: currentOrigin(), result: structuredClone(state.result) };
  exportBlob('jumpweave-project.json', JSON.stringify(project, null, 2) + '\n', 'application/json;charset=utf-8');
  status('已导出源 SVG、固定块、约束、起针原点与当前求解的 JSON；只生成本地文件。');
});

renderConstraints();
renderBlocks();
draw();
