import {readFullProject} from './full-project.mjs';
import {compareWholeDraft} from './whole-analysis.mjs';
import {parseWholeWif} from './whole-wif.mjs';

function escapeHtml(text) {
  const entities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
  return text.replace(/[&<>"']/gu, character => entities[character]);
}

function sameActions(before, after) {
  return before.length === after.length && before.every((action, index) => action === after[index]);
}

function changedCrossings(before, after, row) {
  const changedEnds = [];
  let changedCells = 0;
  const offset = row * before.columns;
  for (let column = 0; column < before.columns; column += 1) {
    if (before.cells[offset + column] === after.cells[offset + column]) continue;
    changedCells += 1;
    const previous = changedEnds[changedEnds.length - 1];
    if (previous && previous[1] === column) previous[1] = column + 1;
    else changedEnds.push([column + 1, column + 1]);
  }
  return {changedCells, changedEnds};
}

function actionsText(actions) {
  return actions.length ? actions.join('、') : '无';
}

function rangesText(ranges) {
  return ranges.length ? ranges.map(([first, last]) => first === last ? String(first) : first + '–' + last).join('、') : '无';
}

function penalty(analysis) {
  return analysis.violations.reduce((sum, span) => sum + span.length - analysis.limit, 0);
}

function renderReview(review, name) {
  const {comparison, rows, actionLabel, risingShed, columns, picks, lockedPicks} = review;
  const title = escapeHtml(name);
  const actionChanges = rows.filter(row => !sameActions(row.before, row.after)).length;
  const metrics = [
    ['超长段数', comparison.before.violationCount, comparison.after.violationCount],
    ['最长连续段', Math.max(comparison.before.longestWarp, comparison.before.longestWeft),
      Math.max(comparison.after.longestWarp, comparison.after.longestWeft)],
    ['经向最长 / 纬向最长', comparison.before.longestWarp + ' / ' + comparison.before.longestWeft,
      comparison.after.longestWarp + ' / ' + comparison.after.longestWeft],
    ['超长罚分', penalty(comparison.before), penalty(comparison.after)],
  ];
  const metricRows = metrics.map(([label, before, after]) => `<tr><th scope="row">${label}</th><td>${before}</td><td>${after}</td></tr>`).join('');
  const changeRows = rows.map(row => `<tr><th scope="row">${row.pick}</th><td>${actionsText(row.before)}</td><td>${actionsText(row.after)}</td><td>${row.changedCells}</td><td class="range">${rangesText(row.changedEnds)}</td><td>${row.protected ? '已保护' : '未标记'}</td></tr>`).join('');
  const protectedText = lockedPicks.length ? lockedPicks.map(row => row + 1).join('、') : '无';
  const modeText = actionLabel === '踏板'
    ? '踏法模式（TIEUP + TREADLING）：动作列使用原踏板编号集合。'
    : '原生 LIFTPLAN 模式：动作列使用原受动综片编号集合，' + (risingShed ? '表示升起的综片。' : '表示沉下的综片，不是最终升起的综片。');
  const status = comparison.after.valid
    ? '当前稿在 F = ' + comparison.limit + ' 下未发现超长段，已通过本次数值模型的全稿浮长检查。'
    : '当前稿在 F = ' + comparison.limit + ' 下仍有超长段：' + comparison.after.violationCount + ' 段；尚未通过全稿浮长检查。';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>补纬 · 累计修订清单 · ${title}</title>
<style>
@page { size: A4; margin: 14mm; }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 72rem; padding: 2rem; color: #23332c; background: #fff; font: 16px/1.65 system-ui, sans-serif; }
h1 { margin: 0 0 .5rem; font-size: 1.9rem; overflow-wrap: anywhere; }
h2 { margin: 1.6rem 0 .6rem; font-size: 1.2rem; }
p { margin: .6rem 0; overflow-wrap: anywhere; }
.muted { color: #4a5750; font-size: .92rem; }
.status { padding: .8rem 1rem; border: 2px solid #345c46; }
.warning { border-color: #8b481c; font-weight: 700; }
.table-scroll { max-width: 100%; overflow-x: auto; }
table { width: 100%; margin: .5rem 0; border-collapse: collapse; text-align: left; }
th, td { padding: .6rem; border: 1px solid #9ca89f; vertical-align: top; white-space: normal; overflow-wrap: anywhere; }
thead { background: #edf2eb; }
.changes { min-width: 44rem; table-layout: fixed; }
.changes th:first-child { width: 8%; }
.changes th:nth-child(2), .changes th:nth-child(3) { width: 21%; }
.changes th:nth-child(4) { width: 9%; }
.changes th:nth-child(5) { width: 28%; }
.changes th:nth-child(6) { width: 13%; }
.range { white-space: normal; overflow-wrap: anywhere; }
@media (max-width: 40rem) { body { padding: 1rem; } h1 { font-size: 1.5rem; } }
@media print {
  body { max-width: none; padding: 0; font-size: 10pt; color: #000; }
  .muted { color: #000; font-size: 9pt; }
  .table-scroll { overflow: visible; }
  .changes { min-width: 0; font-size: 9pt; }
  th, td { padding: 1.5mm; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  h2 { break-after: avoid; }
}
</style>
</head>
<body>
<main>
<h1>补纬 · 累计修订清单</h1>
<p>${title}</p>
<p><strong>原稿 → 已采用当前稿</strong>：累计对照，不是最近一步或尚未采用的候选；已撤回至原值的变化不计入。</p>
<p>${columns} 根经线 × ${picks} 梭 · ${risingShed ? '升综' : '沉综'} · 浮长上限 F = ${comparison.limit}。</p>
<p>${modeText}</p>
<p class="status${comparison.after.valid ? '' : ' warning'}">${status}</p>
<h2>两稿全稿检查</h2>
<p>检查两稿全部经纬交点上的同值连续段，涵盖正反两面，边界不回绕。长度按交点数计；罚分是所有超长段的（段长 − F）之和。</p>
<div class="table-scroll" tabindex="0" role="region" aria-label="两稿全稿浮长检查"><table>
<thead><tr><th scope="col">指标</th><th scope="col">原稿</th><th scope="col">已采用当前稿</th></tr></thead>
<tbody>${metricRows}</tbody></table></div>
<p>相对原稿累计修订 ${rows.length} 梭，其中动作集合变化 ${actionChanges} 梭、交点变化 ${comparison.changedRowCount} 梭；累计改格 ${comparison.changedCellCount} 格。</p>
<h2>累计动作与交点变化</h2>
<p class="muted">梭号、动作编号和经线编号均从 1 起；经线范围包含首尾。仅列表排序改变不列入。动作改变但交点未变的行仍保留；空动作与无改格范围均写为“无”。</p>
<div class="table-scroll" tabindex="0" role="region" aria-label="累计修订梭明细"><table class="changes">
<thead><tr><th scope="col">梭号</th><th scope="col">原稿${actionLabel}</th><th scope="col">已采用当前稿${actionLabel}</th><th scope="col">改格数</th><th scope="col">改格经线范围</th><th scope="col">当前保护</th></tr></thead>
<tbody>${changeRows || '<tr><td colspan="6">无累计动作或交点变化。</td></tr>'}</tbody></table></div>
<h2>当前保护梭</h2>
<p>${protectedText}（共 ${lockedPicks.length} 梭）</p>
<p>保护只代表当前标记，不代表这些梭在历史上从未修改；有累计变化的保护梭仍列入明细。</p>
<p class="muted">本清单不是所有 WIF 文本元数据的差异，不含原 WIF、作者、路径或 Notes 原文。它只记录二元交织模型的累计修订，不构成最优性、物理性能或机台适用证明。</p>
<p class="muted">可用浏览器 Ctrl+P 打印，纸张建议 A4。</p>
</main>
</body>
</html>`;
}

export function createFullReview(project, name = '未命名织稿') {
  const validated = readFullProject(project);
  const before = parseWholeWif(validated.originalSource);
  const after = parseWholeWif(validated.source);
  if (before.mode === 'both' || after.mode === 'both') {
    throw new RangeError('双表示（TREADLING 与 LIFTPLAN）暂不生成累计修订清单；仍可使用全稿诊断。');
  }
  if (typeof name !== 'string') throw new TypeError('织稿名称必须是文本。');
  const drawdown = model => ({columns: model.columns, rows: model.rows, cells: model.cells});
  const comparison = compareWholeDraft(drawdown(before), drawdown(after), validated.limit, {includeChangedRows: true});
  const lifting = after.mode === 'liftplan';
  const beforeActions = lifting ? before.liftplan : before.treadling;
  const afterActions = lifting ? after.liftplan : after.treadling;
  const protectedPicks = new Set(validated.lockedPicks);
  const rows = [];
  for (let row = 0; row < after.rows; row += 1) {
    const originalActions = [...beforeActions[row]].sort((left, right) => left - right);
    const currentActions = [...afterActions[row]].sort((left, right) => left - right);
    const {changedCells, changedEnds} = changedCrossings(before, after, row);
    if (sameActions(originalActions, currentActions) && changedCells === 0) continue;
    rows.push({pick: row + 1, before: originalActions, after: currentActions, changedCells, changedEnds,
      protected: protectedPicks.has(row)});
  }
  const review = {comparison, rows, actionLabel: lifting ? '受动综片' : '踏板', risingShed: after.risingShed,
    columns: after.columns, picks: after.rows, lockedPicks: [...validated.lockedPicks]};
  return {...review, html: renderReview(review, name)};
}
