import { CURATOR_GUIDE, DAYS, EDITIONS, EVENT } from './records.mjs';

const $ = (id) => document.getElementById(id);
const state = { selected: 0 };

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
}

function editionsAt(index) {
  return EDITIONS.filter((edition) => edition.date === DAYS[index].date);
}

function renderRails() {
  const paperRail = $('paper-rail');
  const stops = $('date-stops');
  paperRail.innerHTML = '';
  stops.innerHTML = '';

  DAYS.forEach((day, index) => {
    const editions = editionsAt(index);
    const paperStop = document.createElement('div');
    paperStop.className = 'paper-stop' + (index === state.selected ? ' active' : '') + (editions.length ? '' : ' empty');
    paperStop.setAttribute('aria-current', index === state.selected ? 'date' : 'false');
    paperStop.innerHTML = '<span>' + escapeHtml(day.label) + '</span><i aria-hidden="true"></i><small>' + (editions.length ? editions.length + ' 个版头' : '本展未选录') + '</small>';
    paperRail.append(paperStop);

    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = day.label;
    button.className = index === state.selected ? 'active' : '';
    button.setAttribute('aria-label', day.long + '，' + (editions.length ? '展出' + editions.length + '个馆藏题名' : '本展没有选录版头'));
    button.setAttribute('aria-current', index === state.selected ? 'date' : 'false');
    button.addEventListener('click', () => selectDay(index));
    stops.append(button);
  });
}

function renderEditions() {
  const selectedDate = DAYS[state.selected];
  const editions = editionsAt(state.selected);
  const selectedDay = Date.parse(selectedDate.date + 'T00:00:00Z');
  const eventDay = Date.parse(EVENT.localDate + 'T00:00:00Z');
  const calendarDays = Math.round((eventDay - selectedDay) / 86400000);
  $('selected-date').textContent = '1918 · 11 · ' + selectedDate.label;
  $('day-kicker').textContent = 'NOVEMBER ' + selectedDate.label + ' · 1918';
  $('day-title').textContent = [
    '同一天，两种题名',
    '“战争结束”之后一天',
    '这一天，本展未选录版头',
    '这一天，本展未选录版头',
    '停战生效这一天'
  ][state.selected];

  $('event-status').textContent = calendarDays > 0
    ? '距离停战生效：再过 ' + calendarDays + ' 个日历日'
    : '当日 ' + EVENT.easternTime + '（美国东部）／' + EVENT.parisTime + '（巴黎）起生效';
  $('event-mark-time').textContent = '11 月 11 日 · ' + EVENT.parisTime + ' 巴黎 / ' + EVENT.easternTime + ' 美国东部';

  if (!editions.length) {
    $('edition-pages').innerHTML = '<div class="empty-sheet"><span class="empty-mark" aria-hidden="true">—</span><h4>本展未选录这一天的版头</h4><p>空白只表示这份展件没有选中当日页面，不表示当日没有消息、没有报纸，或没有人知道发生了什么。</p><a href="' + escapeHtml(CURATOR_GUIDE) + '" rel="noreferrer">查看 LOC 馆藏指南里的其他选页 ↗</a></div>';
    return;
  }

  $('edition-pages').innerHTML = editions.map((edition, order) => {
    const sameDay = editions.length > 1;
    const kind = edition.kind === 'premature' ? ' lead' : '';
    return '<article class="issue' + kind + '" aria-labelledby="headline-' + escapeHtml(edition.id) + '">' +
      '<div class="issue-topline"><span>美国国会图书馆 · Chronicling America</span><span>' + (sameDay ? '同日选页 ' + (order + 1) + ' / ' + editions.length : selectedDate.label) + '</span></div>' +
      '<p class="issue-name">' + escapeHtml(edition.paper) + '</p>' +
      '<p class="issue-cn">' + escapeHtml(edition.chinesePaper) + ' <span>/</span> ' + escapeHtml(edition.place) + '</p>' +
      '<h4 id="headline-' + escapeHtml(edition.id) + '" class="issue-headline">' + escapeHtml(edition.headline) + '</h4>' +
      '<p class="issue-translation">' + escapeHtml(edition.chineseHeadline) + '</p>' +
      '<div class="issue-meta"><span>' + escapeHtml(edition.edition) + '</span><span>' + escapeHtml(edition.locator) + '</span></div>' +
      '<p class="issue-note">' + escapeHtml(edition.note) + '</p>' +
      '<a class="source-link" href="' + escapeHtml(edition.url) + '" rel="noreferrer">打开原版页 ↗</a>' +
      '</article>';
  }).join('');
}

function selectDay(index) {
  if (!Number.isInteger(index) || index < 0 || index >= DAYS.length) return;
  state.selected = index;
  $('date-scrubber').value = String(index);
  renderRails();
  renderEditions();
}

$('date-scrubber').addEventListener('input', (event) => selectDay(Number(event.currentTarget.value)));
renderRails();
renderEditions();
