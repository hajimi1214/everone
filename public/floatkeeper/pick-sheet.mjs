import {parseWholeWif} from './whole-wif.mjs';
import {readWifColors} from './source-colors.mjs';
import {scanWholeDraft} from './whole-analysis.mjs';
import {knownDraftAttribution} from './sample-attribution.mjs';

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

function readMachineOrder(options, shafts) {
  if (!options || typeof options !== 'object' || Object.getPrototypeOf(options) !== Object.prototype
    || Reflect.ownKeys(options).some(key => key !== 'shaftOrder')) {
    throw new TypeError('阅读单 options 必须是仅含可选 shaftOrder 的普通对象。');
  }
  const field = Object.getOwnPropertyDescriptor(options, 'shaftOrder');
  if (!field) return null;
  if (!field.enumerable || !Object.hasOwn(field, 'value')) {
    throw new TypeError('shaftOrder 必须是可枚举的数据属性，不能使用访问器。');
  }
  const order = field.value;
  if (order === undefined) return null;
  if (!Array.isArray(order) || Object.getPrototypeOf(order) !== Array.prototype
    || (order.length !== 0 && order.length !== shafts) || Reflect.ownKeys(order).length !== order.length + 1) {
    throw new TypeError('shaftOrder 须为空数组或长度为 ' + shafts + ' 的普通稠密数组，不含额外字段。');
  }
  if (order.length === 0) return null;
  const seen = new Set();
  return Array.from({length: shafts}, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(order, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('shaftOrder 不能包含空项、访问器或不可枚举项。');
    }
    const shaft = descriptor.value;
    if (!Number.isSafeInteger(shaft) || shaft < 1 || shaft > shafts) {
      throw new RangeError('shaftOrder 必须是 1–' + shafts + ' 原 WIF 综片编号的完整置换。');
    }
    if (seen.has(shaft)) throw new TypeError('shaftOrder 必须是完整置换，不能重复或缺失原 WIF 综片编号。');
    seen.add(shaft);
    return shaft;
  });
}

function mapShafts(entry, positions) {
  if (!Array.isArray(entry)) return positions ? positions.get(entry) : entry;
  return positions ? entry.map(shaft => positions.get(shaft)).sort((left, right) => left - right) : [...entry];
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

function renderPick(pick, index, color, shafts, action, positions = null) {
  const displayed = positions ?? pick;
  const numbers = displayed.length ? displayed.join(', ') : '<span class="empty">空动作（无' + action + '综片）</span>';
  const grid = shafts <= 16 ? '<td>' + shaftGrid(shafts, new Set(displayed)) + '</td>' : '';
  return '<tr data-pick="' + (index + 1) + '" data-shafts="' + pick.join(',')
    + '" data-color="' + colorAttribute(color) + '"'
    + (positions === null ? '' : ' data-positions="' + displayed.join(',') + '"') + '><th scope="row">' + (index + 1)
    + '</th><td class="numbers">' + numbers + '</td>' + grid + colorCell(color)
    + '<td class="paper-mark"></td></tr>';
}

function renderEnd(entry, index, color, positions = null) {
  const numbers = shaftList(entry);
  const displayed = positions === null ? numbers : shaftList(positions);
  return '<tr data-end="' + (index + 1) + '" data-shafts="' + numbers.join(',')
    + '" data-color="' + colorAttribute(color) + '"'
    + (positions === null ? '' : ' data-positions="' + displayed.join(',') + '"') + '><th scope="row">' + (index + 1)
    + '</th><td class="numbers">' + displayed.join(', ') + '</td>' + colorCell(color)
    + '<td class="paper-mark"></td></tr>';
}

function header(draft, analysis, heading, first, mapped = false) {
  const status = analysis.valid ? '本次非周期扫描未见超长段。'
    : '仍有 ' + analysis.violationCount + ' 段超出 F=' + analysis.limit + '；导出不会消除浮线。';
  return '<header><p class="eyebrow">补纬 / FLOATKEEPER · 全稿逐梭阅读单</p>'
    + '<' + (first ? 'h1' : 'h2') + '>' + heading + '</' + (first ? 'h1' : 'h2') + '>'
    + '<p class="facts">' + draft.columns + ' 经 × ' + draft.rows + ' 梭 · ' + draft.shafts
    + ' 综 · ' + (draft.risingShed ? '升综：抬起' : '沉综：沉下') + '所列综片</p>'
    + '<p class="analysis">非周期 F=' + analysis.limit + ' · 超长段 ' + analysis.violationCount
    + ' · 经向 max ' + analysis.longestWarp + ' · 纬向 max ' + analysis.longestWeft + '</p>'
    + (mapped ? '<p class="facts">用户声明的机台物理综位：第 1 位在织者侧，最后一位在后梁侧；'
      + '非软件识别，原 WIF 综号见完整综位对照附表。</p>' : '')
    + (first ? '<div class="instructions"><p><strong>' + status + '</strong></p>'
      + (mapped ? '<p>梭号、经号保持原编号（1-based，从 1 起），按源顺序递增。'
        + '逐梭动作、勾号网格和穿综附表按映射后的机台物理综位显示。'
        + '读取完整当前稿，不裁切到搜索范围，也不读取未采用候选。</p>'
        + '<p>完整综位对照仅为用户针对本台机逐一声明的对应关系，不是软件识别或机型验证。'
        + '物理位置从织者侧至后梁方向编号，仅用于本次阅读单；不是扭转、翻轴或重新穿综工艺指令，'
        + '也不是杠杆或踏板位置。生成阅读单不写回或变换任何 WIF。</p>'
        : '<p>梭号、经号、综号均为原编号（1-based，从 1 起）；按源顺序递增，无上下或左右翻转。'
        + '读取完整当前稿，不裁切到搜索范围，也不读取未采用候选。综号不是杠杆位置；'
        + '请先核对自己的第一综靠近织者还是后梁，以及杠杆对应关系。</p>')
      + '<p>' + modeLabels[draft.mode] + ' ' + (draft.risingShed ? '所列综片抬起。'
        : '所列综片沉下，不是抬起列表。') + '空动作保留原梭号，不跳过该梭。</p>'
      + '<p>F 按经纬两向、两面的连续同态交点长度计，首尾不拼接。此单不修改交点，'
      + '不保证已消除浮线，也不构成织机适配、安全或可织造保证。</p>'
      + '<p>原稿颜色以 RGB 十六进制数字配色样呈现；无法读取时明确标为未知。'
      + '纸面记号栏仅供手写，文件不记录或保存阅读进度。</p></div>' : '')
    + '</header>';
}

function renderAttribution(attribution) {
  if (!attribution) return '';
  return '<aside class="instructions" aria-label="公开样稿署名" style="overflow-wrap:anywhere">'
    + '<p><strong>公开样稿署名 / Attribution</strong></p>'
    + '<p>Design parameters by ' + attribution.author + ' (' + attribution.year + ').</p>'
    + '<p>Source: <a href="' + attribution.sourceUrl + '">' + attribution.sourceUrl + '</a></p>'
    + '<p>License: <a href="' + attribution.licenseUrl + '">' + attribution.license + '</a> '
    + attribution.licenseUrl + '</p>'
    + '<p>初次 WIF 编码 / Adaptation: ' + attribution.adaptation + '</p>'
    + '<p>后续改动说明：' + attribution.notice + '</p></aside>';
}

function pickTable(draft, picks, colors, start, end, action, mappedPicks = null) {
  const gridHeader = draft.shafts <= 16 ? '<th scope="col">' + action
    + (mappedPicks ? '逐综位记号' : '逐综记号') + shaftGrid(draft.shafts) + '</th>' : '';
  const gridColumn = draft.shafts <= 16 ? '<col class="grid-column">' : '';
  const body = picks.slice(start, end).map((pick, offset) =>
    renderPick(pick, start + offset, colors[start + offset], draft.shafts, action, mappedPicks?.[start + offset] ?? null)).join('');
  return '<table><caption>第 ' + (start + 1) + '–' + end + ' 梭 · '
    + (mappedPicks ? '物理综位从织者侧至后梁，按用户声明映射；' : '')
    + (draft.shafts <= 16 ? '✓＝' + action + '，—＝未受动；均为静态印刷符号，不是复选框。'
      : '综片较多，只列完整数字，不省略任何受动综号。')
    + '</caption><colgroup><col class="number-column"><col>' + gridColumn
    + '<col class="color-column"><col class="mark-column"></colgroup>'
    + '<thead><tr><th scope="col">原梭号</th><th scope="col">' + action
    + (mappedPicks ? '综位（机台物理位置）' : '综片（原编号）') + '</th>'
    + gridHeader + '<th scope="col">原纬线色 · RGB</th>'
    + '<th scope="col">纸面记号</th></tr></thead><tbody>' + body + '</tbody></table>';
}

function threadingTable(threading, colors, start, end, mappedThreading = null) {
  const body = threading.slice(start, end).map((entry, offset) =>
    renderEnd(entry, start + offset, colors[start + offset], mappedThreading?.[start + offset] ?? null)).join('');
  return '<table class="threading"><caption>第 ' + (start + 1) + '–' + end
    + (mappedThreading ? ' 经 · 多综穿入逐一列出机台物理综位；原 WIF 综号见完整综位对照附表。'
      : ' 经 · 多综穿入逐一列出，未重新分组或重编综号。') + '</caption>'
    + '<colgroup><col class="number-column"><col><col class="color-column">'
    + '<col class="mark-column"></colgroup><thead><tr><th scope="col">原经号</th>'
    + '<th scope="col">' + (mappedThreading ? '穿入综位（全部机台物理位置）' : '穿入综片（全部原编号）')
    + '</th><th scope="col">原经线色 · RGB</th>'
    + '<th scope="col">纸面记号</th></tr></thead><tbody>' + body + '</tbody></table>';
}

function mappingTable(machineOrder, start, end) {
  const body = machineOrder.slice(start, end).map((shaft, offset) => {
    const position = start + offset + 1;
    return '<tr data-machine-position="' + position + '" data-wif-shaft="' + shaft
      + '"><th scope="row">' + position + '</th><td class="numbers">' + shaft + '</td></tr>';
  }).join('');
  return '<table><caption>第 ' + (start + 1) + '–' + end + ' 物理综位 · 完整一一对照，'
    + '包含本稿未受动或未穿入的综片；这是用户声明，不是软件识别。</caption>'
    + '<thead><tr><th scope="col">机台物理综位 · machine-position</th>'
    + '<th scope="col">原 WIF 综片编号 · WIF-shaft</th></tr></thead><tbody>' + body + '</tbody></table>';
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

export function createPickSheet(source, limit = 3, options = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) {
    throw new RangeError('逐梭阅读单的 F 必须为 1–64 的整数。');
  }
  const draft = parseWholeWif(source);
  const attribution = renderAttribution(knownDraftAttribution(source));
  const machineOrder = readMachineOrder(options, draft.shafts);
  const positions = machineOrder ? new Map(machineOrder.map((shaft, index) => [shaft, index + 1])) : null;
  const sourceColors = readWifColors(source);
  const colors = {warp: sourceColors.warp, weft: sourceColors.weft,
    available: sourceColors.available, complete: sourceColors.complete};
  const analysis = scanWholeDraft({columns: draft.columns, rows: draft.rows, cells: draft.cells}, limit, {periodic: false});
  const picks = draft.effectiveLiftplan.map(pick => [...pick]);
  const threading = draft.threading.map(entry => Array.isArray(entry) ? [...entry] : entry);
  const mappedPicks = picks.map(pick => mapShafts(pick, positions));
  const mappedThreading = threading.map(entry => mapShafts(entry, positions));
  const action = draft.risingShed ? '抬起' : '沉下';
  const sheets = [];
  const sheetCount = Math.ceil(draft.rows / picksPerSheet) + Math.ceil(draft.columns / endsPerSheet)
    + (machineOrder ? Math.ceil(draft.shafts / endsPerSheet) : 0);
  const footer = () => '<footer>阅读单分组 ' + (sheets.length + 1) + ' / ' + sheetCount
    + ' · A4 纵向打印 · 常规每组 24 梭／32 经；密集数字表可自然续页，续页重复表头且不裁字。'
    + '浏览器打印时可关闭其附加页眉页脚。</footer>';
  for (let start = 0; start < draft.rows; start += picksPerSheet) {
    const end = Math.min(start + picksPerSheet, draft.rows);
    sheets.push('<section class="sheet" data-kind="picks" data-from="' + (start + 1) + '" data-to="' + end + '">'
      + header(draft, analysis, '逐梭阅读 · 第 ' + (start + 1) + '–' + end + ' 梭', start === 0, machineOrder !== null)
      + (start === 0 ? attribution : '')
      + pickTable(draft, picks, colors.weft, start, end, action, machineOrder ? mappedPicks : null) + footer() + '</section>');
  }
  for (let start = 0; start < draft.columns; start += endsPerSheet) {
    const end = Math.min(start + endsPerSheet, draft.columns);
    sheets.push('<section class="sheet" data-kind="threading" data-from="' + (start + 1) + '" data-to="' + end + '">'
      + header(draft, analysis, '完整穿综 · 第 ' + (start + 1) + '–' + end + ' 经', false, machineOrder !== null)
      + threadingTable(threading, colors.warp, start, end, machineOrder ? mappedThreading : null) + footer() + '</section>');
  }
  if (machineOrder) {
    for (let start = 0; start < draft.shafts; start += endsPerSheet) {
      const end = Math.min(start + endsPerSheet, draft.shafts);
      sheets.push('<section class="sheet" data-kind="shaft-mapping" data-from="' + (start + 1) + '" data-to="' + end + '">'
        + header(draft, analysis, '完整综位对照 · 第 ' + (start + 1) + '–' + end + ' 位', false, true)
        + mappingTable(machineOrder, start, end) + footer() + '</section>');
    }
  }
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`
    + '<title>补纬 · 全稿逐梭阅读单</title><style>' + styles() + '</style></head>'
    + '<body style="--shaft-count:' + draft.shafts + '"><main>' + sheets.join('') + '</main></body></html>';
  return {html, columns: draft.columns, rows: draft.rows, shafts: draft.shafts, risingShed: draft.risingShed,
    mode: draft.mode, treadles: draft.treadles, treadling: draft.treadling?.map(pick => [...pick]) ?? null,
    picks, threading, analysis, colors, machineOrder, mappedPicks, mappedThreading};
}


export function createTreadlePickSheet(source, {maxTreadles, maxPressed}, limit = 3) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) throw new RangeError('踏板配置阅读单的 F 必须为 1–64 的整数。');
  if (!Number.isSafeInteger(maxTreadles) || maxTreadles < 1 || maxTreadles > 64 || ![1, 2].includes(maxPressed)) {
    throw new RangeError('踏板阅读单需要明确的 1–64 踏与每梭 1 或 2 踏上限。');
  }
  const draft = parseWholeWif(source);
  if (draft.tieup === null || draft.treadling === null || !['tieup', 'both'].includes(draft.mode)) {
    throw new TypeError('踏板阅读单需要完整的 TIEUP 与 TREADLING WIF。');
  }
  if (draft.treadles < 1 || draft.treadles > maxTreadles || draft.treadling.some(pick => pick.length > maxPressed)) {
    throw new RangeError('WIF 踏板数或逐梭同时动作数超过本次声明的配置。');
  }
  const analysis = scanWholeDraft({columns: draft.columns, rows: draft.rows, cells: draft.cells}, limit, {periodic: false});
  const sourceColors = readWifColors(source);
  const action = draft.risingShed ? '抬起' : '沉下';
  const sheets = [];
  const commonHeader = (heading, first = false) => '<header><p class="eyebrow">补纬 / FLOATKEEPER · 踏板配置阅读单</p>'
    + '<' + (first ? 'h1' : 'h2') + '>' + heading + '</' + (first ? 'h1' : 'h2') + '>'
    + '<p class="facts">' + draft.columns + ' 经 × ' + draft.rows + ' 梭 · ' + draft.shafts + ' 综 · '
    + draft.treadles + ' 踏 · ' + (draft.risingShed ? '升综：抬起' : '沉综：沉下') + '表中受动综片</p>'
    + '<p class="analysis">逐梭动作来自当前导出 WIF；' + draft.treadles + ' 个系综合并得出原受动综片集合。</p></header>';
  const footer = () => '<footer>独立静态 HTML · WIF 原综号保持不变 · 纸面记号不保存。打印前请核对同次导出的 WIF。</footer>';
  sheets.push('<section class="sheet" data-kind="tieup"><header><p class="eyebrow">SAME THREADING / NEW TIE-UP</p>'
    + '<h1>踏板系综对照</h1><p class="facts">' + draft.treadles + ' 个 WIF 踏板 · 用户声明可用上限 '
    + maxTreadles + ' · 每梭最多同时踩 ' + maxPressed + ' 踏</p>'
    + '<div class="instructions"><p><strong>踏板号按 WIF 的 1-based 编号。</strong>每个系综列出该踏板动作会令哪些原编号综片受动。</p>'
    + '<p>对同一梭同时踩下的多只踏板，将其系综受动综片取并集；本表保留此 WIF 的升综／沉综方向。'
    + '同时踩两踏是配置假设，不证明实体踏板可同时压下、踏法舒适或织机兼容；请先在目标软件与织机旁核对。</p>'
    + '<p>WIF 穿综和交点没有改写。此单不识别踏板物理位置，也不告诉织者侧脚序、联动机构或织造安全性。</p></div></header>'
    + '<table class="tieup"><caption>完整踏板系综 · WIF 原编号</caption><colgroup><col class="number-column"><col><col class="grid-column"></colgroup>'
    + '<thead><tr><th scope="col">踏板号</th><th scope="col">同时受动综片（原编号）</th>'
    + (draft.shafts <= 16 ? '<th scope="col">' + action + '记号 ' + shaftGrid(draft.shafts) + '</th>' : '')
    + '</tr></thead><tbody>' + draft.tieup.map((pick, index) => {
      const displayed = pick.join(', ') || '<span class="empty">空系综</span>';
      return '<tr data-treadle="' + (index + 1) + '" data-shafts="' + pick.join(',') + '"><th scope="row">'
        + (index + 1) + '</th><td class="numbers">' + displayed + '</td>'
        + (draft.shafts <= 16 ? '<td>' + shaftGrid(draft.shafts, new Set(pick)) + '</td>' : '') + '</tr>';
    }).join('') + '</tbody></table>' + footer() + '</section>');
  for (let start = 0; start < draft.rows; start += picksPerSheet) {
    const end = Math.min(start + picksPerSheet, draft.rows);
    const rows = draft.treadling.slice(start, end).map((pedals, offset) => {
      const pickIndex = start + offset;
      const liftSet = draft.effectiveLiftplan[pickIndex];
      return '<tr data-pick="' + (pickIndex + 1) + '" data-treadles="' + pedals.join(',')
        + '" data-shafts="' + liftSet.join(',') + '"><th scope="row">' + (pickIndex + 1)
        + '</th><td class="numbers">' + (pedals.length ? pedals.join(' + ') : '<span class="empty">不踩</span>')
        + '</td><td class="numbers">' + (liftSet.length ? liftSet.join(', ') : '<span class="empty">无受动综片</span>')
        + '</td>' + colorCell(sourceColors.weft[pickIndex]) + '<td class="paper-mark"></td></tr>';
    }).join('');
    sheets.push('<section class="sheet" data-kind="picks" data-from="' + (start + 1) + '" data-to="' + end + '">'
      + commonHeader('逐梭踏板 · 第 ' + (start + 1) + '–' + end + ' 梭', true)
      + '<p class="facts">非周期 F=' + analysis.limit + ' · 超长段 ' + analysis.violationCount
      + ' · 经向 max ' + analysis.longestWarp + ' · 纬向 max ' + analysis.longestWeft + '</p>'
      + '<p class="instructions">踏板列的 “+” 表示同一梭同时选择这些踏板；旁列是由完整 WIF 重建的实际受动综片。'
      + (draft.risingShed ? '这些综片抬起。' : '这些综片沉下，不是抬起列表。')
      + ' 这份对照不证明硬件能执行；序号按文件行序从 1 开始。</p>'
      + '<table class="picks"><caption>完整逐梭配置 · 数字不中途简写</caption><colgroup><col class="number-column"><col><col>'
      + '<col class="color-column"><col class="mark-column"></colgroup><thead><tr><th scope="col">原梭号</th>'
      + '<th scope="col">同时踩的 WIF 踏板号</th><th scope="col">重建的受动综片号</th><th scope="col">原纬线色 · RGB</th>'
      + '<th scope="col">纸面记号</th></tr></thead><tbody>' + rows + '</tbody></table>' + footer() + '</section>');
  }
  for (let start = 0; start < draft.columns; start += endsPerSheet) {
    const end = Math.min(start + endsPerSheet, draft.columns);
    const body = draft.threading.slice(start, end).map((entry, offset) =>
      renderEnd(entry, start + offset, sourceColors.warp[start + offset])).join('');
    sheets.push('<section class="sheet" data-kind="threading" data-from="' + (start + 1) + '" data-to="' + end + '">'
      + commonHeader('完整穿综 · 第 ' + (start + 1) + '–' + end + ' 经')
      + '<table class="threading"><caption>与上方踏板表配套的完整原 WIF 穿综</caption><colgroup><col class="number-column"><col>'
      + '<col class="color-column"><col class="mark-column"></colgroup><thead><tr><th scope="col">原经号</th>'
      + '<th scope="col">穿入综片（原编号）</th><th scope="col">原经线色 · RGB</th><th scope="col">纸面记号</th>'
      + '</tr></thead><tbody>' + body + '</tbody></table>' + footer() + '</section>');
  }
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'>'
    + '<title>补纬 · 踏板配置阅读单</title><style>' + styles() + '</style></head>'
    + '<body style="--shaft-count:' + draft.shafts + '"><main>' + sheets.join('') + '</main></body></html>';
  return {html, columns: draft.columns, rows: draft.rows, shafts: draft.shafts, treadles: draft.treadles,
    maxTreadles, maxPressed, risingShed: draft.risingShed, mode: draft.mode,
    tieup: draft.tieup.map(pick => [...pick]), treadling: draft.treadling.map(pick => [...pick]),
    picks: draft.effectiveLiftplan.map(pick => [...pick]), threading: draft.threading.map(entry => Array.isArray(entry) ? [...entry] : entry),
    analysis, colors: {warp: sourceColors.warp, weft: sourceColors.weft}};
}
