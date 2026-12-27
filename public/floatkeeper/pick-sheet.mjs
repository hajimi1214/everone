import {parseWholeWif} from './whole-wif.mjs';
import {readWifColors} from './source-colors.mjs';
import {scanWholeDraft} from './whole-analysis.mjs';

const picksPerSheet = 24;
const endsPerSheet = 32;
const modeLabels = {
  tieup: '原绑综与踏法的逐梭并集；只列受动综片，不另选踏板组合。',
  liftplan: '按当前提综计划逐梭读取受动综片。',
  both: '提综计划与绑综／踏法已通过完整解析的一致性核对；此表只读输出受动综片。'
};

function shaftList(entry) {
  return Array.isArray(entry) ? entry : [entry];
}

function colorCell(color) {
  if (color === null) return '<td class="color">未知</td>';
  const hexadecimal = '#' + color.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase();
  return '<td class="color"><span class="swatch" aria-hidden="true" style="background:'
    + hexadecimal + '"></span><span>' + hexadecimal + '</span></td>';
}

function colorAttribute(color) {
  return color === null ? 'unknown' : color.join(',');
}

function shaftGrid(shafts, affected = null) {
  return '<span class="shaft-grid" aria-hidden="true">' + Array.from({length: shafts}, (_unused, index) =>
    '<span>' + (affected === null ? index + 1 : affected.has(index + 1) ? '✓' : '—') + '</span>').join('') + '</span>';
}

function renderPick(pick, index, color, shafts, action) {
  const numbers = pick.length ? pick.join(', ') : '<span class="empty">空动作（无' + action + '综片）</span>';
  const grid = shafts <= 16 ? '<td>' + shaftGrid(shafts, new Set(pick)) + '</td>' : '';
  return '<tr data-pick="' + (index + 1) + '" data-shafts="' + pick.join(',')
    + '" data-color="' + colorAttribute(color) + '"><th scope="row">' + (index + 1)
    + '</th><td class="numbers">' + numbers + '</td>' + grid + colorCell(color)
    + '<td class="paper-mark"></td></tr>';
}

function renderEnd(entry, index, color) {
  const numbers = shaftList(entry);
  return '<tr data-end="' + (index + 1) + '" data-shafts="' + numbers.join(',')
    + '" data-color="' + colorAttribute(color) + '"><th scope="row">' + (index + 1)
    + '</th><td class="numbers">' + numbers.join(', ') + '</td>' + colorCell(color)
    + '<td class="paper-mark"></td></tr>';
}

function header(draft, analysis, heading, first) {
  const status = analysis.valid ? '本次非周期扫描未见超长段。'
    : '仍有 ' + analysis.violationCount + ' 段超出 F=' + analysis.limit + '；导出不会消除浮线。';
  return '<header><p class="eyebrow">补纬 / FLOATKEEPER · 全稿逐梭阅读单</p>'
    + '<' + (first ? 'h1' : 'h2') + '>' + heading + '</' + (first ? 'h1' : 'h2') + '>'
    + '<p class="facts">' + draft.columns + ' 经 × ' + draft.rows + ' 梭 · ' + draft.shafts
    + ' 综 · ' + (draft.risingShed ? '升综：抬起' : '沉综：沉下') + '所列综片</p>'
    + '<p class="analysis">非周期 F=' + analysis.limit + ' · 超长段 ' + analysis.violationCount
    + ' · 经向 max ' + analysis.longestWarp + ' · 纬向 max ' + analysis.longestWeft + '</p>'
    + (first ? '<div class="instructions"><p><strong>' + status + '</strong></p>'
      + '<p>梭号、经号、综号均为原编号（1-based，从 1 起）；按源顺序递增，无上下或左右翻转。'
      + '读取完整当前稿，不裁切到搜索范围，也不读取未采用候选。综号不是杠杆位置；'
      + '请先核对自己的第一综靠近织者还是后梁，以及杠杆对应关系。</p>'
      + '<p>' + modeLabels[draft.mode] + ' ' + (draft.risingShed ? '所列综片抬起。'
        : '所列综片沉下，不是抬起列表。') + '空动作保留原梭号，不跳过该梭。</p>'
      + '<p>F 按经纬两向、两面的连续同态交点长度计，首尾不拼接。此单不修改交点，'
      + '不保证已消除浮线，也不构成织机适配、安全或可织造保证。</p>'
      + '<p>原稿颜色以 RGB 十六进制数字配色样呈现；无法读取时明确标为未知。'
      + '纸面记号栏仅供手写，文件不记录或保存阅读进度。</p></div>' : '')
    + '</header>';
}

function pickTable(draft, picks, colors, start, end, action) {
  const gridHeader = draft.shafts <= 16 ? '<th scope="col">' + action
    + '逐综记号' + shaftGrid(draft.shafts) + '</th>' : '';
  const gridColumn = draft.shafts <= 16 ? '<col class="grid-column">' : '';
  const body = picks.slice(start, end).map((pick, offset) =>
    renderPick(pick, start + offset, colors[start + offset], draft.shafts, action)).join('');
  return '<table><caption>第 ' + (start + 1) + '–' + end + ' 梭 · '
    + (draft.shafts <= 16 ? '✓＝' + action + '，—＝未受动；均为静态印刷符号，不是复选框。'
      : '综片较多，只列完整数字，不省略任何受动综号。')
    + '</caption><colgroup><col class="number-column"><col>' + gridColumn
    + '<col class="color-column"><col class="mark-column"></colgroup>'
    + '<thead><tr><th scope="col">原梭号</th><th scope="col">' + action
    + '综片（原编号）</th>' + gridHeader + '<th scope="col">原纬线色 · RGB</th>'
    + '<th scope="col">纸面记号</th></tr></thead><tbody>' + body + '</tbody></table>';
}

function threadingTable(threading, colors, start, end) {
  const body = threading.slice(start, end).map((entry, offset) =>
    renderEnd(entry, start + offset, colors[start + offset])).join('');
  return '<table class="threading"><caption>第 ' + (start + 1) + '–' + end
    + ' 经 · 多综穿入逐一列出，未重新分组或重编综号。</caption>'
    + '<colgroup><col class="number-column"><col><col class="color-column">'
    + '<col class="mark-column"></colgroup><thead><tr><th scope="col">原经号</th>'
    + '<th scope="col">穿入综片（全部原编号）</th><th scope="col">原经线色 · RGB</th>'
    + '<th scope="col">纸面记号</th></tr></thead><tbody>' + body + '</tbody></table>';
}

function styles() {
  return `
@page { size: A4 portrait; margin: 12mm; }
* { box-sizing: border-box; }
body { margin: 0; background: #eae9e4; color: #202c2b; font: 10pt/1.45 system-ui, sans-serif; }
main { margin: 0 auto; }
.sheet { width: 210mm; max-width: 100%; margin: 8mm auto; padding: 12mm; background: white; }
header { margin-bottom: 4mm; }
.eyebrow { color: #3e625b; font-size: 8pt; letter-spacing: .1em; margin: 0 0 2mm; }
h1, h2 { font-size: 20pt; line-height: 1.2; margin: 0 0 2mm; font-weight: 650; }
.facts { margin: 0 0 1mm; font-weight: 650; }
.analysis { margin: 0; font-size: 9pt; }
.instructions { margin-top: 3mm; border-left: 2pt solid #3e625b; padding-left: 3mm; font-size: 8pt; }
.instructions p { margin: 1mm 0; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 8pt; }
caption { text-align: left; font-size: 8pt; padding-bottom: 2mm; }
thead { display: table-header-group; }
th, td { border: .2mm solid #b7c2be; text-align: left; padding: 1.1mm 1.3mm; vertical-align: middle; }
thead th { background: #eef2ef; font-size: 7.5pt; }
tbody th { font-variant-numeric: tabular-nums; font-weight: 650; }
tbody tr { break-inside: avoid; page-break-inside: avoid; }
tbody tr:nth-child(even) { background: #f7f8f5; }
.number-column { width: 15mm; }
.color-column { width: 28mm; }
.mark-column { width: 12mm; }
.grid-column { width: 48mm; }
.numbers, .color { font-family: ui-monospace, monospace; font-variant-numeric: tabular-nums; }
.numbers { overflow-wrap: anywhere; line-height: 1.4; }
.empty { font-family: system-ui, sans-serif; }
.color { font-size: 7.5pt; white-space: nowrap; }
.swatch { display: inline-block; width: 3mm; height: 3mm; margin-right: 1mm; border: .2mm solid #7b8681; vertical-align: -.5mm; }
.shaft-grid { display: grid; grid-template-columns: repeat(var(--shaft-count), minmax(0, 1fr)); text-align: center; font-size: 7pt; line-height: 1.4; }
.shaft-grid span { border-right: .15mm solid #d5dcd7; }
.shaft-grid span:last-child { border: 0; }
.paper-mark { background: white; }
footer { margin-top: 3mm; padding-top: 2mm; border-top: .2mm solid #b7c2be; font-size: 7.5pt; color: #45534e; }
@media print {
  body { background: white; color: black; }
  .sheet { width: auto; max-width: none; padding: 0; margin: 0; break-after: page; page-break-after: always; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  header, caption, footer { break-inside: avoid; }
  h1, h2, caption { break-after: avoid; }
  .swatch { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
}
@media screen and (max-width: 700px) {
  .sheet { padding: 5mm 3mm; margin: 3mm 0; overflow-x: auto; }
  table { min-width: 180mm; }
}
`;
}

export function createPickSheet(source, limit = 3) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) {
    throw new RangeError('逐梭阅读单的 F 必须为 1–64 的整数。');
  }
  const draft = parseWholeWif(source);
  const sourceColors = readWifColors(source);
  const colors = {warp: sourceColors.warp, weft: sourceColors.weft,
    available: sourceColors.available, complete: sourceColors.complete};
  const analysis = scanWholeDraft({columns: draft.columns, rows: draft.rows, cells: draft.cells}, limit, {periodic: false});
  const picks = draft.effectiveLiftplan.map(pick => [...pick]);
  const threading = draft.threading.map(entry => Array.isArray(entry) ? [...entry] : entry);
  const action = draft.risingShed ? '抬起' : '沉下';
  const sheets = [];
  const sheetCount = Math.ceil(draft.rows / picksPerSheet) + Math.ceil(draft.columns / endsPerSheet);
  const footer = () => '<footer>阅读单分组 ' + (sheets.length + 1) + ' / ' + sheetCount
    + ' · A4 纵向打印 · 常规每组 24 梭／32 经；密集数字表可自然续页，续页重复表头且不裁字。'
    + '浏览器打印时可关闭其附加页眉页脚。</footer>';
  for (let start = 0; start < draft.rows; start += picksPerSheet) {
    const end = Math.min(start + picksPerSheet, draft.rows);
    sheets.push('<section class="sheet" data-kind="picks" data-from="' + (start + 1) + '" data-to="' + end + '">'
      + header(draft, analysis, '逐梭阅读 · 第 ' + (start + 1) + '–' + end + ' 梭', start === 0)
      + pickTable(draft, picks, colors.weft, start, end, action) + footer() + '</section>');
  }
  for (let start = 0; start < draft.columns; start += endsPerSheet) {
    const end = Math.min(start + endsPerSheet, draft.columns);
    sheets.push('<section class="sheet" data-kind="threading" data-from="' + (start + 1) + '" data-to="' + end + '">'
      + header(draft, analysis, '完整穿综 · 第 ' + (start + 1) + '–' + end + ' 经', false)
      + threadingTable(threading, colors.warp, start, end) + footer() + '</section>');
  }
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`
    + '<title>补纬 · 全稿逐梭阅读单</title><style>' + styles() + '</style></head>'
    + '<body style="--shaft-count:' + draft.shafts + '"><main>' + sheets.join('') + '</main></body></html>';
  return {html, columns: draft.columns, rows: draft.rows, shafts: draft.shafts, risingShed: draft.risingShed,
    mode: draft.mode, picks, threading, analysis, colors};
}
