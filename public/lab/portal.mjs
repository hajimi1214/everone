import {categories, experiments} from './catalog.mjs';
import {createWeaveScene} from './weave-scene.mjs';
import {analyzeDraft} from '../floatkeeper/engine.mjs';

const legacyMode = new URLSearchParams(location.search);
if (legacyMode.has('try') || legacyMode.has('draft')) {
  const destination = new URL('./commonshade.html', location.href);
  destination.search = location.search;
  destination.hash = location.hash;
  location.replace(destination);
}

const get = id => document.getElementById(id);
const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};
const graphic = (tag, attributes) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
};

const cells = ['11110000', '11110000', '11001100', '11001100', '00111100', '00111100', '00001111', '00001111'].join('').split('').map(Number);
const original = {schemaVersion: 1, columns: 8, rows: 8, maxFloat: 3, cells, locked: Array(64).fill(false)};
const fallback = get('weave-fallback');
const canvas = get('weave-scene');
const view = get('scene-view');
let viewMode = 'perspective';
let scene;
let current = original;
let changes = [];
let solveJob = null;

function showFallback() {
  canvas.hidden = true;
  fallback.hidden = false;
  view.hidden = true;
  get('scene-help').textContent = '二维读图 · 同一份数据';
}

function drawFallback(draft, changed) {
  const points = new Set(changed);
  fallback.replaceChildren(graphic('rect', {x: 8, y: 8, width: 344, height: 344, rx: 3, fill: '#c8cec1'}));
  for (const [index, cell] of draft.cells.entries()) {
    const x = 24 + index % draft.columns * 40;
    const y = 24 + Math.floor(index / draft.columns) * 40;
    fallback.append(graphic('rect', {x, y, width: 31, height: 31, rx: 1, fill: cell ? '#274af0' : '#f9f7ea'}));
    if (points.has(index)) fallback.append(graphic('circle', {cx: x + 15.5, cy: y + 15.5, r: 4, fill: '#df7043'}));
  }
}

function render(draft, changed = [], status = '未求解') {
  current = draft;
  changes = changed;
  const info = analyzeDraft(draft);
  const marks = new Set(changed);
  const grid = get('demo-grid');
  grid.replaceChildren(...draft.cells.map((cell, index) => element('span', (cell ? 'warp ' : '') + (marks.has(index) ? 'edited' : ''))));
  grid.setAttribute('aria-label', '八乘八织物组织图，' + info.violationCount + ' 个超出浮长的窗口，' + changed.length + ' 处改动');
  get('violation-count').textContent = info.violationCount;
  get('edit-count').textContent = changed.length;
  get('solver-state').textContent = status;
  drawFallback(draft, changed);
  scene?.setDraft({...draft, changed});
}

function finishSolve(message) {
  solveJob?.terminate();
  solveJob = null;
  get('solve-demo').disabled = false;
  get('demo-status').textContent = message;
}

get('solve-demo').addEventListener('click', () => {
  if (solveJob) return;
  try {
    solveJob = new Worker(new URL('../floatkeeper/worker.mjs', import.meta.url), {type: 'module'});
    get('solve-demo').disabled = true;
    get('solver-state').textContent = '搜索中';
    get('demo-status').textContent = '正在本机搜索。原图不被改写。';
    solveJob.addEventListener('message', ({data}) => {
      if (data.error || !data.result?.cells) {
        get('solver-state').textContent = '未取得方案';
        finishSolve(data.error || '搜索未取得可展示方案，保留当前图。');
        return;
      }
      const result = data.result;
      render({...original, cells: result.cells}, result.changes, result.status === 'optimal' ? '已证最少改动' : '找到候选');
      finishSolve('原图 ' + analyzeDraft(original).violationCount + ' 个超长窗口 → 当前 ' + analyzeDraft(current).violationCount
        + ' 个；改动 ' + result.changes.length + ' 格，搜索下界 ' + result.lowerBound + ' 格。首屏同步显示这些交点。');
    }, {once: true});
    solveJob.addEventListener('error', () => {
      get('solver-state').textContent = '求解不可用';
      finishSolve('未能启动本机求解，原图未改变。');
    }, {once: true});
    solveJob.postMessage({id: 1, draft: original, maxNodes: 30_000, maxShafts: null});
  } catch {
    get('solver-state').textContent = '求解不可用';
    finishSolve('当前浏览器无法启动求解。');
  }
});
get('reset-demo').addEventListener('click', () => {
  finishSolve('同时限制经纬、正反两面的连续浮长，最多 3 格。橙色标记显示改动，不代表实体纱线。');
  render(original);
});
view.addEventListener('click', () => {
  viewMode = viewMode === 'perspective' ? 'top' : 'perspective';
  scene?.setView(viewMode);
  view.setAttribute('aria-pressed', String(viewMode === 'top'));
  view.firstChild.textContent = viewMode === 'top' ? '回到斜视 ' : '切到俯视 ';
});

render(original);
try {
  scene = createWeaveScene(canvas, {onUnavailable: showFallback});
  if (scene) scene.setDraft({...current, changed: changes});
  else showFallback();
} catch {
  showFallback();
}

const archive = get('archive-list');
const search = get('archive-search');
const more = get('archive-more');
const filters = ['全部', ...categories];
let selected = filters[0];
let expanded = false;
const pageSize = 9;
const collator = new Intl.Collator('zh-CN');
const entries = [...experiments].sort((left, right) => collator.compare(left.title, right.title));
const filterButtons = filters.map(label => {
  const button = element('button', '', label);
  button.type = 'button';
  button.addEventListener('click', () => {
    selected = label;
    expanded = false;
    renderArchive();
  });
  return button;
});
get('archive-categories').append(...filterButtons);

function renderArchive() {
  const query = search.value.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const results = entries.filter(entry => {
    const words = [entry.title, entry.english, entry.category, entry.summary, entry.slug].join(' ').toLowerCase();
    return (selected === filters[0] || selected === entry.category) && query.every(term => words.includes(term));
  });
  filterButtons.forEach(button => button.setAttribute('aria-pressed', String(button.textContent === selected)));
  const displayed = expanded || query.length > 0 || selected !== filters[0] ? results : results.slice(0, pageSize);
  archive.replaceChildren(...displayed.map((entry, index) => {
    const link = element('a', 'archive-row');
    link.href = entry.href;
    const name = element('span', 'archive-name', entry.title);
    name.append(element('small', '', entry.english));
    const arrow = element('span', 'archive-arrow', '↗');
    arrow.setAttribute('aria-hidden', 'true');
    link.append(element('span', 'archive-number', String(index + 1).padStart(2, '0')), name,
      element('span', 'archive-summary', entry.summary), element('span', 'archive-category', entry.category), arrow);
    return link;
  }));
  if (!displayed.length) archive.append(element('p', 'archive-empty', '没有符合的实验。可以更换搜索词或切回全部。'));
  get('archive-count').textContent = '显示 ' + displayed.length + ' / 匹配 ' + results.length + ' / 档案 ' + entries.length;
  more.hidden = displayed.length >= results.length || results.length <= pageSize;
  more.setAttribute('aria-expanded', String(expanded));
}
search.addEventListener('input', () => { expanded = false; renderArchive(); });
more.addEventListener('click', () => {
  const previousLength = archive.children.length;
  expanded = true;
  renderArchive();
  archive.children[previousLength]?.focus();
});
renderArchive();

const ink = graphic('svg', {viewBox: '0 0 400 270', preserveAspectRatio: 'xMidYMid slice'});
for (let index = 0; index < 26; index += 1) {
  const height = index * 11;
  const points = Array.from({length: 64}, (_, step) => {
    const x = step * 6.65 - 9;
    const y = height + 38 * Math.sin(x / 46) * Math.exp(-((height - 130 - .22 * x) ** 2) / 12500)
      + 16 * Math.cos(x / 29 + height / 35);
    return x + ',' + y;
  }).join(' ');
  ink.append(graphic('polyline', {points, fill: 'none', stroke: index % 7 === 0 ? '#b36b51' : '#3c5043', 'stroke-width': index % 7 === 0 ? 1.9 : 1}));
}
get('ink-art').append(ink);

const garden = graphic('svg', {viewBox: '0 0 240 230'});
for (const [row, columns] of [[0, [2, 3]], [1, [1, 2, 3, 4]], [2, [0, 1, 3, 4, 5]], [3, [0, 1, 2, 4]], [4, [1, 2, 3]], [5, [2]]]) {
  for (const column of columns) {
    const x = column * 34 + 22;
    const y = row * 30 + 18;
    garden.append(graphic('rect', {x: x + 4, y: y + 5, width: 28, height: 24, rx: 3, fill: '#7f9477'}),
      graphic('rect', {x, y, width: 28, height: 24, rx: 3, fill: (row + column) % 3 ? '#e1e8d1' : '#9eaf93'}));
  }
}
garden.append(graphic('circle', {cx: 37, cy: 89, r: 11, fill: '#394e50'}), graphic('circle', {cx: 171, cy: 59, r: 11, fill: '#a7704a'}));
get('garden-art').append(garden);

if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const groups = [...document.querySelectorAll('.workshop-heading, .product-panel, .selected-grid, .archive-heading, .lab-note')];
  const observer = new IntersectionObserver(records => {
    records.forEach(record => {
      if (!record.isIntersecting) return;
      record.target.classList.add('is-visible');
      observer.unobserve(record.target);
    });
  }, {rootMargin: '0px 0px -15px 0px'});
  for (const group of groups) {
    group.classList.add('reveal');
    if (group.getBoundingClientRect().top < innerHeight) group.classList.add('is-visible');
    else observer.observe(group);
  }
  document.body.classList.add('reveals-ready');
}
