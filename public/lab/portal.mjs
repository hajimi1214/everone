import {categories, experiments} from './catalog.mjs';
import {createWeaveScene} from './weave-scene.mjs';
import {parseWholeWif} from '../floatkeeper/whole-wif.mjs';
import {scanWholeDraft} from '../floatkeeper/whole-analysis.mjs';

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

const fallback = get('weave-fallback');
const canvas = get('weave-scene');
const view = get('scene-view');
let viewMode = 'perspective';
let scene;
let original = null;
let current = null;
let demoSource = null;
let demoBaselinePenalty = null;
let solveJob = null;

const penalty = analysis => analysis.violations.reduce((total, span) => total + span.length - 2, 0);

function draftAnalysis(draft) {
  return scanWholeDraft({columns: draft.columns, rows: draft.rows, cells: draft.cells}, 2);
}

function showFallback() {
  canvas.hidden = true;
  fallback.hidden = false;
  view.hidden = true;
  get('scene-help').textContent = '二维读图 · 同一份数据';
}

function drawFallback(draft, changed) {
  const points = new Set(changed);
  const cellSize = Math.min(328 / draft.columns, 328 / draft.rows);
  const width = draft.columns * cellSize;
  const height = draft.rows * cellSize;
  const left = (360 - width) / 2;
  const top = (360 - height) / 2;
  fallback.replaceChildren(graphic('rect', {x: left - 6, y: top - 6, width: width + 12,
    height: height + 12, rx: 3, fill: '#c8cec1'}));
  for (const [index, cell] of draft.cells.entries()) {
    const x = left + index % draft.columns * cellSize;
    const y = top + Math.floor(index / draft.columns) * cellSize;
    fallback.append(graphic('rect', {x, y, width: Math.max(1, cellSize - 1),
      height: Math.max(1, cellSize - 1), rx: .5, fill: cell ? '#274af0' : '#f9f7ea'}));
    if (points.has(index)) fallback.append(graphic('circle', {cx: x + cellSize / 2,
      cy: y + cellSize / 2, r: Math.max(1.25, cellSize * .22), fill: '#df7043'}));
  }
}

function render(draft, changed = []) {
  current = draft;
  const info = draftAnalysis(draft);
  const currentPenalty = penalty(info);
  const marks = new Set(changed);
  const grid = get('demo-grid');
  grid.replaceChildren(...draft.cells.map((cell, index) => element('span', (cell ? 'warp ' : '') + (marks.has(index) ? 'edited' : ''))));
  grid.style.setProperty('--demo-columns', String(draft.columns));
  grid.setAttribute('aria-label', draft.columns + ' 根经线、' + draft.rows + ' 梭的 WIF 织物组织图，'
    + info.violationCount + ' 个超过 F=2 的连续浮长段，' + changed.length + ' 个改动交点');
  get('violation-count').textContent = info.violationCount;
  get('edit-count').textContent = changed.length;
  get('penalty-state').textContent = changed.length ? demoBaselinePenalty + ' → ' + currentPenalty : currentPenalty;
  drawFallback(draft, changed);
    try { scene?.setDraft({...draft, changed}); }
    catch { showFallback(); }
}

function finishSolve(message, state) {
  solveJob?.terminate();
  solveJob = null;
  get('solve-demo').disabled = !original;
  get('reset-demo').disabled = !original;
  if (state) get('penalty-state').textContent = state;
  get('demo-status').textContent = message;
}

async function loadDemoSample() {
  try {
    const response = await fetch(new URL('../floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url));
    if (!response.ok) throw new Error('公开样稿暂不可用。');
    demoSource = await response.text();
    original = parseWholeWif(demoSource);
    demoBaselinePenalty = penalty(draftAnalysis(original));
    render(original);
    get('solve-demo').disabled = false;
    get('reset-demo').disabled = false;
    get('demo-status').textContent = '来自实际 30 × 24 原生提综 WIF；严格搜索将同时检查经、纬两向 F=2。'
      + '动作域为原四片综逐梭的全部子集；本机运行，不写回原稿。';
  } catch (error) {
    get('solve-demo').disabled = true;
    get('reset-demo').disabled = true;
    get('demo-status').textContent = '无法载入公开 WIF：' + error.message + '。全稿工作台仍可单独打开。';
  }
}

get('solve-demo').addEventListener('click', () => {
  if (solveJob || !original || !demoSource) return;
  try {
    solveJob = new Worker(new URL('../floatkeeper/full-worker.mjs', import.meta.url), {type: 'module'});
    get('solve-demo').disabled = true;
    get('demo-status').textContent = '正在本机穷举原有四片综的逐梭动作子集，联合检查两向 F=2 并最少化改格；原稿不动。';
    solveJob.addEventListener('message', ({data}) => {
      if (data.sequenceInfeasible) {
        finishSolve('该动作域没有找到同时满足两向 F=2 的方案。原始 WIF 保持不变。', String(demoBaselinePenalty));
        return;
      }
      const candidate = data.candidate;
      if (data.error || !candidate?.model?.cells) {
        finishSolve('严格搜索没有返回可核验候选；原始 WIF 保持不变。', String(demoBaselinePenalty));
        return;
      }
      const cells = Array.from(candidate.model.cells);
      const changed = original.cells.flatMap((cell, index) => cell === cells[index] ? [] : [index]);
      const sequence = candidate.sequence;
      const exactDomain = sequence?.mode === 'liftplan'
        && sequence.domain === 'per-pick-original-shaft-subsets'
        && sequence.complete === true
        && sequence.method === 'zero-window-pruned-dp'
        && sequence.requireZeroPenalty === true
        && sequence.minimumPenalty === 0
        && sequence.minimumChangedCells === changed.length
        && candidate.status === 'sequence-improved'
        && candidate.afterPenalty === 0
        && candidate.comparison?.changedCellCount === changed.length;
      if (!exactDomain) {
        finishSolve('严格求解证据未通过首页的字段核对；原始 WIF 保持不变。', String(demoBaselinePenalty));
        return;
      }
      render({...original, cells}, changed);
      const message = '真实公开 WIF：两向罚分 ' + candidate.beforePenalty + ' → 0；在原综片子集域中严格最少改 '
        + changed.length + ' 个交点、' + candidate.changes.length + ' 梭。域内已穷尽；候选仍未采用，'
        + '不评价纹样或实织结果。原始 WIF 未改。';
      finishSolve(message, candidate.beforePenalty + ' → 0');
    });
    solveJob.addEventListener('error', () => {
      finishSolve('未能启动本机求解，保留原稿。', String(demoBaselinePenalty));
    }, {once: true});
    solveJob.postMessage({id: 1, type: 'sequence', source: demoSource, limit: 2,
      startPick: 0, endPick: original.rows - 1, actionDomain: 'per-pick-original-shaft-subsets',
      requireZeroPenalty: true});
  } catch {
    finishSolve('当前浏览器无法启动本机求解。', original ? String(demoBaselinePenalty) : '—');
  }
});
get('reset-demo').addEventListener('click', () => {
  finishSolve('已恢复原始公开 WIF；候选从未写入下载文件。', String(demoBaselinePenalty));
  render(original);
});
window.addEventListener('pagehide', () => solveJob?.terminate());
view.addEventListener('click', () => {
  viewMode = viewMode === 'perspective' ? 'top' : 'perspective';
  scene?.setView(viewMode);
  view.setAttribute('aria-pressed', String(viewMode === 'top'));
  view.firstChild.textContent = viewMode === 'top' ? '回到斜视 ' : '切到俯视 ';
});

try {
  scene = createWeaveScene(canvas, {onUnavailable: showFallback});
  if (scene && current) scene.setDraft(current);
  else if (!scene) showFallback();
} catch {
  showFallback();
}
void loadDemoSample();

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
