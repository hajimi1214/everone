import { STORY } from './story.mjs';

const $ = (id) => document.getElementById(id);
const pageIds = new Set(STORY.moments.flatMap((moment) => moment.pages.map((page) => page.id)));
const state = { current: -1, selected: [], visited: new Set(), started: false, ended: false };

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
}

function download(name, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function notice(message) { if ($('notice')) $('notice').textContent = message; }
function pagesAt(index) { return index < 0 ? [] : STORY.moments[index].pages; }
function selectedPage() {
  if (state.current < 0) return null;
  return pagesAt(state.current).find((page) => page.id === state.selected[state.current]) || pagesAt(state.current)[0];
}
function ensureSelection(index) {
  if (index < 0 || index >= STORY.moments.length) return;
  state.selected[index] ||= STORY.moments[index].pages[0].id;
  state.visited.add(state.selected[index]);
}

function renderRoute() {
  const route = $('route-map');
  if (!route) return;
  route.innerHTML = '<span class="route-label">夜里的位置</span>';
  STORY.moments.forEach((moment, index) => {
    const button = document.createElement('button');
    button.type = 'button'; button.dataset.moment = String(index);
    button.className = index === state.current ? 'active' : '';
    button.setAttribute('aria-label', moment.time + ' ' + moment.title);
    button.innerHTML = '<span>' + escapeHtml(moment.time) + '</span><strong>' + escapeHtml(moment.title) + '</strong>';
    button.addEventListener('click', () => { if (!state.started) startReading(); state.current = index; state.ended = false; ensureSelection(index); render(); });
    route.append(button);
  });
}

function renderPage(page) {
  const label = $('passage-label'); const body = $('passage-body');
  if (!label || !body) return;
  if (!page) {
    label.textContent = '序章';
    body.innerHTML = STORY.prologue.map((paragraph) => '<p>' + escapeHtml(paragraph) + '</p>').join('');
    return;
  }
  label.textContent = page.person + ' · ' + page.place;
  body.innerHTML = page.paragraphs.map((paragraph) => '<p>' + escapeHtml(paragraph) + '</p>').join('');
}

function renderOptions() {
  const options = $('perspective-options');
  if (!options) return;
  options.innerHTML = '';
  if (state.current < 0 || state.ended) { options.hidden = true; return; }
  options.hidden = false;
  const selectedId = state.selected[state.current];
  pagesAt(state.current).forEach((page) => {
    const button = document.createElement('button');
    button.type = 'button'; button.dataset.page = page.id;
    button.className = page.id === selectedId ? 'selected' : '';
    button.setAttribute('aria-pressed', String(page.id === selectedId));
    button.innerHTML = '<span>' + escapeHtml(page.person) + '</span><strong>' + escapeHtml(page.prompt) + '</strong><small>' + escapeHtml(page.place) + '</small>';
    button.addEventListener('click', () => { state.selected[state.current] = page.id; state.visited.add(page.id); render(); $('passage')?.focus(); });
    options.append(button);
  });
}

function renderMissed() {
  const target = $('all-pages'); if (!target) return;
  const missed = STORY.moments.flatMap((moment) => moment.pages.filter((page) => !state.visited.has(page.id)));
  target.innerHTML = missed.length ? missed.map((page) => '<article class="missed-page"><p class="page-kicker">' + escapeHtml(page.person) + ' · ' + escapeHtml(page.place) + '</p><h4>' + escapeHtml(page.prompt) + '</h4>' + page.paragraphs.map((paragraph) => '<p>' + escapeHtml(paragraph) + '</p>').join('') + '</article>').join('') : '<p>没有未读页。你已经把两条视线都翻过了。</p>';
}

function renderEnding() {
  const panel = $('ending-panel'); if (!panel) return;
  panel.hidden = !state.ended;
  if (!state.ended) return;
  $('epilogue').innerHTML = STORY.epilogue.map((paragraph) => '<p>' + escapeHtml(paragraph) + '</p>').join('');
  $('ending-summary').textContent = '你读过 ' + state.visited.size + ' / ' + pageIds.size + ' 页。未读的页仍在这本夜里，没有被判定为错误。';
}

function render() {
  const panel = $('reading-panel'); if (panel) panel.hidden = !state.started || state.ended;
  const intro = $('intro-panel'); if (intro) intro.hidden = state.started;
  const index = $('moment-index'); const time = $('moment-time'); const title = $('moment-title');
  const back = $('back'); const next = $('continue'); const other = $('read-other'); const note = $('reading-note');
  if (state.current < 0) {
    if (index) index.textContent = '序章 / 先从门口看进去'; if (time) time.textContent = '19:05'; if (title) title.textContent = '明早交还钥匙';
    if (next) next.textContent = '进入第一刻'; if (back) back.disabled = true; if (other) other.hidden = true;
    if (note) note.textContent = '你将只改变阅读的视野，不改变这一夜已经发生的事。';
  } else {
    const moment = STORY.moments[state.current]; const page = selectedPage();
    if (index) index.textContent = '第 ' + (state.current + 1) + ' / ' + STORY.moments.length + ' 刻'; if (time) time.textContent = moment.time; if (title) title.textContent = moment.title;
    if (next) next.textContent = state.current === STORY.moments.length - 1 ? '读到结尾' : '下一刻'; if (back) back.disabled = false;
    if (other) { other.hidden = false; const another = pagesAt(state.current).find((candidate) => candidate.id !== page.id); other.textContent = '翻看 ' + (another ? another.person : '另一页'); }
    if (note) note.textContent = page.person + '，' + page.place + '。你可以改选另一页，已读内容不会消失。';
  }
  renderPage(selectedPage()); renderOptions(); renderRoute(); renderEnding(); renderMissed();
}

function startReading() { state.started = true; state.ended = false; if ($('start-reading')) $('start-reading').hidden = true; render(); $('passage')?.focus(); }
function move(delta) {
  if (!state.started) startReading(); if (state.ended) return;
  const next = state.current + delta; if (next < -1) return;
  if (next >= STORY.moments.length) { state.ended = true; render(); $('ending-panel')?.scrollIntoView({ block: 'start' }); return; }
  state.current = next; if (next >= 0) ensureSelection(next); render(); $('passage')?.focus();
}
function saveBookmark() {
  const payload = { format: 'everone-nextedition-reading', version: 1, story: STORY.id, current: state.current, selected: state.selected, visited: [...state.visited], started: state.started, ended: state.ended };
  download('nextedition-reading.json', JSON.stringify(payload, null, 2), 'application/json'); notice('书签已保存为一个本地 JSON 文件。');
}
function validBookmark(value) {
  return value && value.format === 'everone-nextedition-reading' && value.version === 1 && value.story === STORY.id && Number.isInteger(value.current) && value.current >= -1 && value.current < STORY.moments.length && Array.isArray(value.selected) && value.selected.length <= STORY.moments.length && Array.isArray(value.visited) && value.visited.every((id) => pageIds.has(id)) && value.selected.every((id, index) => id == null || STORY.moments[index]?.pages.some((page) => page.id === id)) && typeof value.started === 'boolean' && typeof value.ended === 'boolean' && (!value.ended || (value.started && value.current === STORY.moments.length - 1)) && (value.started || value.current === -1);
}
async function restore(file) {
  try {
    const value = JSON.parse(await file.text()); if (!validBookmark(value)) throw new Error('invalid');
    state.current = value.current; state.selected = [...value.selected]; state.visited = new Set(value.visited); state.started = value.started; state.ended = value.ended;
    if (state.current >= 0) ensureSelection(state.current); if ($('start-reading')) $('start-reading').hidden = state.started; render(); notice('已恢复书签；阅读状态只保存在当前页面。');
  } catch { notice('这个书签不是《下一版不带蓝色》的完整阅读文件，原阅读没有改变。'); }
}
function exportBook() {
  const pages = STORY.moments.map((moment, index) => moment.pages.find((page) => page.id === state.selected[index])).filter(Boolean).map((page, index) => '<article><p class="kicker">' + escapeHtml(page.person) + ' · ' + escapeHtml(page.place) + '</p><h2>' + (index + 1) + '. ' + escapeHtml(page.prompt) + '</h2>' + page.paragraphs.map((paragraph) => '<p>' + escapeHtml(paragraph) + '</p>').join('') + '</article>').join('');
  const prologue = STORY.prologue.map((paragraph) => '<p>' + escapeHtml(paragraph) + '</p>').join('');
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeHtml(STORY.title) + '</title><style>body{max-width:680px;margin:3rem auto;padding:0 1.2rem;color:#202329;background:#f4f0e7;font:17px/1.9 system-ui,sans-serif}h1{font-family:Georgia,serif;font-weight:500}.kicker{color:#245d88;font-size:.8rem;letter-spacing:.08em}article{border-top:1px solid #b8c5cc;padding:2rem 0}footer{border-top:1px solid #b8c5cc;margin-top:2rem;padding-top:1rem;color:#53616a;font-size:.85rem}</style></head><body><header><p>EVERONE / ' + escapeHtml(STORY.englishTitle) + '</p><h1>' + escapeHtml(STORY.title) + '</h1><p>' + escapeHtml(STORY.subtitle) + '</p>' + prologue + '</header>' + pages + '<section><h2>尾声</h2>' + STORY.epilogue.map((paragraph) => '<p>' + escapeHtml(paragraph) + '</p>').join('') + '</section><footer>' + escapeHtml(STORY.colophon) + '</footer></body></html>';
  download('nextedition-reading.html', html, 'text/html;charset=utf-8'); notice('已导出当前选择的阅读版；它是独立 HTML，不依赖本页。');
}

$('start-reading')?.addEventListener('click', startReading);
$('continue')?.addEventListener('click', () => move(1)); $('back')?.addEventListener('click', () => move(-1));
$('read-other')?.addEventListener('click', () => { const other = pagesAt(state.current).find((page) => page.id !== selectedPage()?.id); if (!other) return; state.selected[state.current] = other.id; state.visited.add(other.id); render(); $('passage')?.focus(); });
$('read-missed')?.addEventListener('click', () => { renderMissed(); $('complete-text')?.setAttribute('open', ''); });
$('restart')?.addEventListener('click', () => { state.current = -1; state.selected = []; state.visited.clear(); state.started = true; state.ended = false; render(); $('passage')?.focus(); });
$('save-reading')?.addEventListener('click', saveBookmark); $('export-book')?.addEventListener('click', exportBook);
$('resume-file')?.addEventListener('change', (event) => { const file = event.target.files?.[0]; if (file) restore(file); event.target.value = ''; });
render();
