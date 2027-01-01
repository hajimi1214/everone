import {readFullProject} from './full-project.mjs';
import {compareFloatChanges} from './float-changes.mjs';
import {compareWholeDraftProfile, summarizeFloatProfile} from './whole-analysis.mjs';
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

function floatLabel(entry) {
  const warp = entry.axis === 'warp';
  const front = warp ? entry.value === 1 : entry.value === 0;
  return (front ? '正面' : '背面') + (warp ? '经浮' : '纬浮');
}

function floatCoordinates(spans) {
  return spans.length ? spans.map(span => {
    const range = (span.start + 1) + '–' + (span.start + span.length);
    return (span.axis === 'warp'
      ? '第 ' + (span.line + 1) + ' 根经线 · 第 ' + range + ' 梭'
      : '第 ' + (span.line + 1) + ' 梭 · 第 ' + range + ' 根经线') + '（' + span.length + ' 格）';
  }).join('；') : '无超 F 段';
}

function floatEvidence(entry, index, afterLabel = '当前') {
  return '第 ' + (index + 1) + ' 组 · ' + floatLabel(entry) + '：原稿 ' + floatCoordinates(entry.before)
    + ' → ' + afterLabel + ' ' + floatCoordinates(entry.after) + '；组内罚分 '
    + entry.beforePenalty + ' → ' + entry.afterPenalty + '。';
}

function renderFloatChanges(comparison, afterLabel = '当前') {
  const {entries, counts, beforeCount, afterCount} = comparison.floatChanges;
  const visible = entries.slice(0, 200);
  const omitted = entries.length - visible.length;
  const kinds = {resolved: '原段无超长后继', introduced: '新出现超长段', reshaped: '仍超长／形状变化'};
  const increased = entries.filter(entry => entry.afterPenalty > entry.beforePenalty);
  const introducedIndex = entries.findIndex(entry => entry.kind === 'introduced');
  const increasedIndex = entries.findIndex(entry => entry.kind !== 'introduced' && entry.afterPenalty > entry.beforePenalty);
  const penaltyIndex = increasedIndex >= 0 ? increasedIndex
    : entries.findIndex(entry => entry.afterPenalty > entry.beforePenalty);
  const evidence = [
    introducedIndex >= 0 ? '<p><strong>新出现证据：</strong>' + floatEvidence(entries[introducedIndex], introducedIndex, afterLabel) + '</p>' : '',
    penaltyIndex >= 0 ? '<p><strong>罚分上升证据：</strong>' + floatEvidence(entries[penaltyIndex], penaltyIndex, afterLabel) + '</p>' : '',
  ].join('');
  const tableRows = visible.map((entry, index) => '<tr data-float-change="' + entry.kind + '"'
    + (entry.afterPenalty > entry.beforePenalty ? ' class="float-worse"' : '')
    + '><th scope="row">' + (index + 1) + '</th><td>' + kinds[entry.kind] + '<br>' + floatLabel(entry)
    + '</td><td>' + floatCoordinates(entry.before) + '</td><td>' + floatCoordinates(entry.after)
    + '</td><td>' + entry.beforePenalty + ' → ' + entry.afterPenalty
    + (entry.afterPenalty > entry.beforePenalty ? '（上升）' : '') + '</td><td>'
    + entry.beforeLongest + ' → ' + entry.afterLongest + '</td></tr>').join('');
  return [
    '<h2>浮线变化与局部代价</h2>',
    '<p>超 F 段：原稿 ' + beforeCount + ' 段 → ' + afterLabel + ' ' + afterCount + ' 段。原段无超长后继 '
      + counts.resolved + ' 组；新出现 ' + counts.introduced + ' 组；形状变化 ' + counts.reshaped
      + ' 组；完全未变 ' + counts.unchanged + ' 组。上述分类均按组计数，不是段数。</p>',
    '<p class="muted">仅将同方向、同线、同值且区间严格相交的前后超 F 段连成一组，仅端点相接不匹配。原段无超长后继（resolved）表示原超 F 段不再与' + afterLabel + '超 F 段相交，短残段仍可存在；新出现（introduced）表示' + afterLabel + '超 F 段不与原超 F 段相交；形状变化（reshaped）表示前后都有超 F 段，但发生分裂、合并或伸缩。完全未变组不列明细。这些分类不表示浮线全部修完。</p>',
    '<p' + (counts.introduced || increased.length ? ' class="warning"' : '')
      + '>需核对：新出现超长段 ' + counts.introduced + ' 组；组内罚分上升 ' + increased.length
      + ' 组，两项可能重叠。全稿总罚分下降也不能排除局部变差。</p>',
    evidence,
    '<p class="muted">浮线坐标表按比较结果顺序显示前 ' + visible.length + ' 个变化组，共 ' + entries.length
      + ' 组，省略 ' + omitted + ' 组。坐标从 1 起，起止均含尾；同组全部超 F 段分别列出。最长段与罚分仅统计组内超 F 段，无超 F 段记为 0，不代表没有短残段。下方累计动作与交点变化表不受 200 组限制。</p>',
    '<div class="table-scroll" tabindex="0" role="region" aria-label="浮线变化坐标与罚分证据"><table class="float-changes">',
    '<thead><tr><th scope="col">组号</th><th scope="col">变化／所在面与方向</th><th scope="col">原稿超 F 段坐标</th><th scope="col">' + afterLabel + '超 F 段坐标</th><th scope="col">组内罚分</th><th scope="col">组内最长（格）</th></tr></thead>',
    '<tbody>' + (tableRows || '<tr><td colspan="6">无超 F 段变化组；完全未变组不列坐标。</td></tr>') + '</tbody></table></div>',
  ].join('');
}

function renderReview(review, name) {
  const {comparison, rows, actionLabel, risingShed, columns, picks, lockedPicks, protectedRegions} = review;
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
  const regionRows = protectedRegions.map((region, index) => '<tr><th scope="row">' + (index + 1)
    + '</th><td>第 ' + (region.startRow + 1) + '–' + (region.endRow + 1) + ' 梭</td><td>第 '
    + (region.startColumn + 1) + '–' + (region.endColumn + 1) + ' 根经线</td></tr>').join('');
  const modeText = review.dualRepresentation
    ? '双表示模式（TIEUP + TREADLING + LIFTPLAN）：动作列使用原踏板编号集合，提综按原系综同步；原稿和当前稿均已逐梭核对两份表示一致。'
    : actionLabel === '踏板'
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
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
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
.float-changes { min-width: 46rem; }
.float-worse { background: #fff3e8; }
.drawdown-panels { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
.drawdown-panels figure { min-width: 0; margin: 0; }
.drawdown-panels figcaption { margin: .5rem 0; font-weight: 700; }
.drawdown-panels img { display: block; width: 100%; height: auto; image-rendering: pixelated; border: 1px solid #66746a; background: #f1eadb; }
@media (max-width: 40rem) { .drawdown-panels { grid-template-columns: 1fr; } }
@media (max-width: 40rem) { body { padding: 1rem; } h1 { font-size: 1.5rem; } }
@media print {
  body { max-width: none; padding: 0; font-size: 10pt; color: #000; }
  .muted { color: #000; font-size: 9pt; }
  .table-scroll { overflow: visible; }
  .changes { min-width: 0; font-size: 9pt; }
  .float-changes { min-width: 0; font-size: 9pt; }
  .drawdown-panels { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3mm; }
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
${renderFloatChanges(comparison)}
<h2>累计动作与交点变化</h2>
<p class="muted">梭号、动作编号和经线编号均从 1 起；经线范围包含首尾。仅列表排序改变不列入。动作改变但交点未变的行仍保留；空动作与无改格范围均写为“无”。</p>
<div class="table-scroll" tabindex="0" role="region" aria-label="累计修订梭明细"><table class="changes">
<thead><tr><th scope="col">梭号</th><th scope="col">原稿${actionLabel}</th><th scope="col">已采用当前稿${actionLabel}</th><th scope="col">改格数</th><th scope="col">改格经线范围</th><th scope="col">当前保护</th></tr></thead>
<tbody>${changeRows || '<tr><td colspan="6">无累计动作或交点变化。</td></tr>'}</tbody></table></div>
<h2>当前保护梭</h2>
<p>${protectedText}（共 ${lockedPicks.length} 梭）</p>
<p>保护只代表当前标记，不代表这些梭在历史上从未修改；有累计变化的保护梭仍列入明细。</p>
<h2>当前保护花块</h2>
<p>共 ${protectedRegions.length} 块，以下列出全部矩形。梭号与经线编号从 1 起，起止均含尾；相交花块分别保留。</p>
<div class="table-scroll" tabindex="0" role="region" aria-label="当前保护花块完整坐标"><table class="protected-regions">
<thead><tr><th scope="col">块号</th><th scope="col">起止梭号</th><th scope="col">起止经线</th></tr></thead>
<tbody>${regionRows || '<tr><td colspan="3">无当前保护花块。</td></tr>'}</tbody></table></div>
<p>保护值以每次操作开始时的当前稿为基准，而非最初原稿。当前保护不代表这些位置自最初原稿起从未修改；花块内已有累计变化仍列入明细。</p>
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
  if (typeof name !== 'string') throw new TypeError('织稿名称必须是文本。');
  const drawdown = model => ({columns: model.columns, rows: model.rows, cells: model.cells});
  const comparison = compareFloatChanges(drawdown(before), drawdown(after), validated.limit, {includeChangedRows: true});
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
    columns: after.columns, picks: after.rows, lockedPicks: [...validated.lockedPicks],
    protectedRegions: (validated.protectedRegions ?? []).map(region => ({...region})),
    ...(after.mode === 'both' ? {dualRepresentation: true} : {})};
  return {...review, html: renderReview(review, name)};
}

const parsedCandidateDrawdowns = new WeakSet();

export function readCandidateReviewDrawdowns(project) {
  const currentSource = project?.currentSource ?? project?.originalSource;
  const candidateSource = project?.candidateSource ?? project?.source;
  if (typeof currentSource !== 'string' || typeof candidateSource !== 'string') {
    throw new TypeError('候选审阅需要两份完整 WIF。');
  }
  const current = parseWholeWif(currentSource);
  const candidate = parseWholeWif(candidateSource);
  if (current.columns !== candidate.columns || current.rows !== candidate.rows || current.mode !== candidate.mode
    || current.risingShed !== candidate.risingShed || current.shafts !== candidate.shafts || current.treadles !== candidate.treadles
    || current.tieup?.length !== candidate.tieup?.length || !sameActions(current.threading, candidate.threading)) {
    throw new RangeError('候选与当前稿的尺寸、穿综、升沉综方向和表示模式须一致。');
  }
  const result = {current, candidate};
  parsedCandidateDrawdowns.add(result);
  return result;
}

export function createCandidateReview(project, name = '未命名候选', identity, drawdowns = null, parsedModels = null) {
  const currentSource = project?.currentSource ?? project?.originalSource;
  const candidateSource = project?.candidateSource ?? project?.source;
  const limit = project?.limit;
  if (typeof currentSource !== 'string' || typeof candidateSource !== 'string'
    || !Number.isSafeInteger(limit) || limit < 1 || limit > 64) {
    throw new TypeError('候选审阅需要当前 WIF、候选 WIF 和 1–64 的浮长上限。');
  }
  if (typeof name !== 'string') throw new TypeError('候选名称必须是文本。');
  if (!identity || typeof identity.currentSha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(identity.currentSha256)
    || typeof identity.candidateSha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(identity.candidateSha256)) {
    throw new TypeError('候选审阅清单需要当前稿与候选稿的完整 UTF-8 SHA-256。');
  }
  if (drawdowns !== null && (!drawdowns || typeof drawdowns.currentPng !== 'string'
    || typeof drawdowns.candidatePng !== 'string'
    || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/u.test(drawdowns.currentPng)
    || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/u.test(drawdowns.candidatePng)
    || drawdowns.currentPng.length > 12 * 1024 * 1024 || drawdowns.candidatePng.length > 12 * 1024 * 1024)) {
    throw new TypeError('候选清单的两幅组织图必须是 12 MiB 以内的独立 PNG。');
  }
  const {current: before, candidate: after} = parsedModels === null
    ? readCandidateReviewDrawdowns(project)
    : parsedCandidateDrawdowns.has(parsedModels) ? parsedModels
      : (() => { throw new TypeError('候选审阅组织图需要由完整 WIF 解析生成。'); })();
  const drawdown = model => ({columns: model.columns, rows: model.rows, cells: model.cells});
  const comparison = compareFloatChanges(drawdown(before), drawdown(after), limit, {includeChangedRows: true});
  const lifting = after.mode === 'liftplan';
  const beforeActions = lifting ? before.liftplan : before.treadling;
  const afterActions = lifting ? after.liftplan : after.treadling;
  const lockedPicks = Array.isArray(project?.lockedPicks) ? [...project.lockedPicks] : [];
  const protectedRegions = Array.isArray(project?.protectedRegions)
    ? project.protectedRegions.map(region => ({...region})) : [];
  const protectedPicks = new Set(lockedPicks);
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
    columns: after.columns, picks: after.rows, lockedPicks, protectedRegions,
    ...(after.mode === 'both' ? {dualRepresentation: true} : {})};
  const profileScan = project.floatProfile === undefined ? null
    : compareWholeDraftProfile(drawdown(before), drawdown(after), project.floatProfile, {periodic: false});
  const profileComparison = profileScan === null ? null : {limits: profileScan.limits,
    before: summarizeFloatProfile(profileScan.before), after: summarizeFloatProfile(profileScan.after)};
  const tieupChanges = ['tieup', 'both'].includes(after.mode)
    ? after.tieup.map((action, index) => ({treadle: index + 1, before: [...before.tieup[index]], after: [...action]}))
      .filter(change => !sameActions(change.before, change.after))
    : [];
  const tieupSection = tieupChanges.length
    ? '<h2>系综改动</h2><p class="muted">以下是候选显式改动的原踏板系综；受影响梭仍在下方逐梭列出。这里不推断踏板含义，也不证明目标 CAD 或织机兼容。</p>'
      + '<div class="table-scroll" tabindex="0" role="region" aria-label="候选系综改动"><table><thead><tr><th scope="col">原踏板</th><th scope="col">当前系综</th><th scope="col">候选系综</th></tr></thead><tbody>'
      + tieupChanges.map(change => '<tr><th scope="row">' + change.treadle + '</th><td>' + actionsText(change.before) + '</td><td>'
        + actionsText(change.after) + '</td></tr>').join('') + '</tbody></table></div>'
    : '';
  const html = renderReview({...review, tieupChanges}, name)
    .replace('原稿和当前稿均已逐梭核对两份表示一致。', '原稿和候选稿均已逐梭核对两份表示一致。')
    .replace('补纬 · 累计修订清单 · ', '补纬 · 候选审阅清单 · ')
    .replace('<h1>补纬 · 累计修订清单</h1>', '<h1>补纬 · 未采用候选审阅清单</h1>')
    .replace('<p><strong>原稿 → 已采用当前稿</strong>：累计对照，不是最近一步或尚未采用的候选；已撤回至原值的变化不计入。</p>', '<p><strong>原稿 → 未采用候选</strong>：这是一次未采用的候选对照，不会改变当前工程。</p>')
    .replace('当前稿在 F = ', '候选在 F = ')
    .replace('相对原稿累计修订 ', '相对当前稿候选改动 ')
    .replace('已采用当前稿' + review.actionLabel, '未采用候选' + review.actionLabel)
    .replaceAll('→ 当前 ', '→ 候选 ')
    .replace('本清单不是所有 WIF 文本元数据的差异，不含原 WIF、作者、路径或 Notes 原文。它只记录二元交织模型的累计修订，不构成最优性、物理性能或机台适用证明。', '本清单不是所有 WIF 文本元数据的差异，不含原 WIF、作者、路径或 Notes 原文。它只记录二元交织模型的候选对照，不构成最优性、物理性能或机台适用证明。')
    .replace(/<h2>累计动作与交点变化<\/h2>/u, tieupSection + '<h2>动作与交点变化</h2>');
  const identitySection = '<h2>交接稿身份</h2><p>以下 SHA-256 绑定本次打印清单比对的完整 UTF-8 WIF 文本；接收者可对手头 WIF 重算，以确认文件匹配。本指纹不证明来源、作者或软件兼容。</p>'
    + '<div class="table-scroll" tabindex="0" role="region" aria-label="当前稿与候选稿 WIF 字节指纹"><table><thead><tr><th scope="col">WIF</th><th scope="col">SHA-256</th></tr></thead><tbody>'
    + '<tr><th scope="row">当前稿／报告原稿</th><td class="range">' + identity.currentSha256 + '</td></tr>'
    + '<tr><th scope="row">未采用候选</th><td class="range">' + identity.candidateSha256 + '</td></tr></tbody></table></div>';
  const profileSection = profileComparison === null ? ''
    : '<h2>四类浮长上限复核</h2><p>按本次单独填写的经面、经背、纬面、纬背上限分别重扫两份完整组织。此剖面不由统一 F 推断，报告不声明候选已达四类上限。</p><div class="table-scroll" tabindex="0" role="region" aria-label="当前稿与未采用候选四类浮长检查"><table><thead><tr><th scope="col">浮长方向</th><th scope="col">上限</th><th scope="col">当前稿</th><th scope="col">未采用候选</th></tr></thead><tbody>'
      + [['warpFace', '经面'], ['warpBack', '经背'], ['weftFace', '纬面'], ['weftBack', '纬背']].map(([key, label]) =>
        '<tr><th scope="row">' + label + '</th><td>' + profileComparison.limits[key] + ' 格</td><td>超限 '
          + profileComparison.before.counts[key] + ' 段 · 最长 ' + profileComparison.before.longest[key] + ' 格</td><td>超限 '
          + profileComparison.after.counts[key] + ' 段 · 最长 ' + profileComparison.after.longest[key] + ' 格</td></tr>').join('')
      + '</tbody></table></div>';
  const drawdownSection = drawdowns === null ? ''
    : '<section class="drawdown-review" aria-labelledby="drawdown-review-title"><h2 id="drawdown-review-title">同坐标组织图</h2>'
      + '<p>每格对应一个经／纬交点；暗色为经线在上，浅色为纬线在上。两图使用相同网格比例和原 WIF 行列顺序，不另作缩放采样。图为有限二值交织，不包含纱线形貌或材料外观。</p>'
      + '<div class="drawdown-panels"><figure><figcaption>当前稿 · 原始交接 WIF</figcaption><img src="' + drawdowns.currentPng
      + '" alt="当前稿全稿二值交织图；暗色表示经线在上，浅色表示纬线在上。"></figure><figure><figcaption>未采用候选 · 审阅 WIF</figcaption><img src="'
      + drawdowns.candidatePng + '" alt="未采用候选全稿二值交织图；暗色表示经线在上，浅色表示纬线在上。"></figure></div></section>';
  return {...review, tieupChanges, identity: {...identity}, ...(profileComparison === null ? {} : {profileComparison}),
    html: html.replace('<h2>两稿全稿检查</h2>', profileSection + drawdownSection + identitySection + '<h2>两稿全稿检查</h2>')};
}

function scanRecord(scan) {
  return {limit: scan.limit, valid: scan.valid, violationCount: scan.violationCount,
    violatingCellCount: scan.violatingCellCount, longestWarp: scan.longestWarp, longestWeft: scan.longestWeft,
    penalty: penalty(scan)};
}

function sha256Record(value, label) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/u.test(value)) {
    throw new TypeError(label + ' 必须是 64 位小写 SHA-256。');
  }
  return value;
}

export function createRevisionRecord(review, {originalSha256, currentSha256} = {}) {
  if (!review || typeof review !== 'object' || !review.comparison || !Array.isArray(review.rows)
    || !Number.isSafeInteger(review.columns) || !Number.isSafeInteger(review.picks)
    || typeof review.actionLabel !== 'string' || typeof review.risingShed !== 'boolean') {
    throw new TypeError('累计修订结果不完整，不能生成 JSON 记录。');
  }
  const comparison = review.comparison;
  return {
    format: 'everone-floatkeeper-revision-record',
    version: 1,
    identity: {originalWifSha256: sha256Record(originalSha256, '原稿 SHA-256'),
      currentWifSha256: sha256Record(currentSha256, '当前稿 SHA-256'), columns: review.columns, picks: review.picks,
      actionLabel: review.actionLabel, risingShed: review.risingShed,
      ...(review.dualRepresentation ? {dualRepresentation: true} : {})},
    comparison: {limit: comparison.limit, periodic: comparison.periodic,
      changedRowCount: comparison.changedRowCount, changedCellCount: comparison.changedCellCount,
      before: scanRecord(comparison.before), after: scanRecord(comparison.after)},
    rows: review.rows.map(row => ({pick: row.pick, before: [...row.before], after: [...row.after],
      changedCells: row.changedCells, changedEnds: row.changedEnds.map(range => [...range]), protected: row.protected})),
    protection: {lockedPicks: [...review.lockedPicks],
      protectedRegions: review.protectedRegions.map(region => ({...region}))},
    claims: ['记录只描述两个已采用 WIF 的有限二元交织比较，不包含 WIF 文本、路径、作者、Notes 或颜色元数据。',
      'SHA-256 只用于匹配外部保存的 WIF 字节，不证明来源、最优性、织机兼容性或物理性能。',
      '改格范围按 1-based 经线编号且首尾包含；保护字段反映当前标记，不证明历史上从未修改。']
  };
}

function sameJson(value, expected) {
  if (value === expected) return true;
  if (expected === null || typeof expected !== 'object') return false;
  if (Array.isArray(expected)) {
    return Array.isArray(value) && value.length === expected.length
      && value.every((entry, index) => sameJson(entry, expected[index]));
  }
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false;
  if (Object.getOwnPropertySymbols(value).length) return false;
  const expectedKeys = Object.keys(expected).sort();
  const valueKeys = Reflect.ownKeys(value).sort();
  if (expectedKeys.length !== valueKeys.length || expectedKeys.some((key, index) => key !== valueKeys[index])) return false;
  return expectedKeys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable && Object.hasOwn(descriptor, 'value') && sameJson(descriptor.value, expected[key]);
  });
}

export function verifyRevisionRecord(record, review, identities) {
  const expected = createRevisionRecord(review, identities);
  if (!sameJson(record, expected)) {
    throw new RangeError('修订记录与当前工程中的原稿／已采用稿、保护设置或重算结果不一致。');
  }
  return {format: expected.format, version: expected.version, changedRows: expected.rows.length,
    changedCells: expected.comparison.changedCellCount, columns: expected.identity.columns, picks: expected.identity.picks};
}
