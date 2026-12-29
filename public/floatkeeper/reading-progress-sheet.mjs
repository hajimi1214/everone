import {validateReadingProgress} from './reading-progress.mjs';
import {createReadingIdentity} from './reading-bookmark.mjs';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/gu, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));
}

function readSheet(sheet) {
  if (!sheet || typeof sheet !== 'object' || !Number.isSafeInteger(sheet.columns)
    || !Number.isSafeInteger(sheet.rows) || !Number.isSafeInteger(sheet.shafts)
    || typeof sheet.risingShed !== 'boolean' || !Array.isArray(sheet.picks)
    || sheet.picks.length !== sheet.rows || !sheet.colors?.weft || sheet.colors.weft.length !== sheet.rows) {
    throw new TypeError('逐梭阅读单不完整，不能生成现场续织清单。');
  }
  if (sheet.machineOrder !== null && (!Array.isArray(sheet.machineOrder) || sheet.machineOrder.length !== sheet.shafts)) {
    throw new TypeError('逐梭阅读单的综位声明不完整，不能生成现场续织清单。');
  }
  if (sheet.machineOrder !== null && (!Array.isArray(sheet.mappedPicks) || sheet.mappedPicks.length !== sheet.rows)) {
    throw new TypeError('逐梭阅读单的机台综位动作不完整，不能生成现场续织清单。');
  }
  return sheet;
}

function colorText(color) {
  if (!Array.isArray(color) || color.length !== 3 || color.some(channel => !Number.isSafeInteger(channel) || channel < 0 || channel > 255)) {
    return '未知';
  }
  return '#' + color.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function renderRows(sheet, progress, start, end) {
  const mapped = sheet.machineOrder ? sheet.mappedPicks : sheet.picks;
  return Array.from({length: end - start}, (_unused, offset) => {
    const row = start + offset;
    const completed = row < progress.completedThrough;
    const next = row === progress.nextPick && progress.completedThrough < sheet.rows;
    const state = completed ? 'completed' : next ? 'next' : 'remaining';
    const label = completed ? '已登记' : next ? '下一梭' : '待织';
    const actions = mapped[row].length ? mapped[row].join('、') : '空动作';
    const color = colorText(sheet.colors.weft[row]);
    return '<tr class="' + state + '" data-pick="' + (row + 1) + '" data-state="' + state + '">'
      + '<th scope="row">' + (row + 1) + '</th><td>' + label + '</td><td class="numbers">'
      + escapeHtml(actions) + '</td><td>' + escapeHtml(color) + '</td><td class="paper-mark"></td></tr>';
  }).join('');
}

function styles() {
  return '<style>'
    + '@page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{margin:0;background:#eae9e4;color:#202c2b;font:10pt/1.45 system-ui,sans-serif}.sheet{width:210mm;max-width:100%;margin:8mm auto;padding:12mm;background:#fff;break-after:page;page-break-after:always}.sheet:last-child{break-after:auto;page-break-after:auto}h1{font-size:20pt;line-height:1.2;margin:0 0 2mm}.eyebrow{color:#3e625b;font-size:8pt;letter-spacing:.1em;margin:0 0 2mm}.facts{margin:0 0 1mm;font-weight:650}.instructions{margin-top:3mm;border-left:2pt solid #3e625b;padding-left:3mm;font-size:8pt}.instructions p{margin:1mm 0}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:9pt}caption{text-align:left;font-size:8pt;padding-bottom:2mm}thead{display:table-header-group}th,td{border:.2mm solid #b7c2be;text-align:left;padding:1.1mm 1.3mm;vertical-align:middle}thead th{background:#eef2ef;font-size:8pt}tbody th{font-variant-numeric:tabular-nums;font-weight:650}.numbers{font-family:ui-monospace,monospace;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.paper-mark{background:#fff}.number-column{width:15mm}.status-column{width:24mm}.color-column{width:28mm}.mark-column{width:18mm}.complete{opacity:.55}.next{background:#fff0bf!important;outline:1pt solid #b67827;outline-offset:-1pt}.next td:first-of-type{font-weight:700}.legend{display:flex;gap:4mm;flex-wrap:wrap;margin-top:3mm;font-size:8pt}.legend span{padding:1mm 2mm;border:1px solid #b7c2be}.legend .sample-complete{opacity:.55}.legend .sample-next{background:#fff0bf;border-color:#b67827}footer{margin-top:3mm;padding-top:2mm;border-top:.2mm solid #b7c2be;font-size:7.5pt;color:#45534e}@media print{body{background:#fff;color:#000}.sheet{width:auto;max-width:none;padding:0;margin:0}header,caption,footer{break-inside:avoid}h1,caption{break-after:avoid}}@media screen and (max-width:700px){.sheet{padding:5mm 3mm;margin:3mm 0;overflow-x:auto}table{min-width:170mm}}'
    + '</style>';
}

export async function createReadingProgressSheet({sheet, progress, source}) {
  const currentSheet = readSheet(sheet);
  const identity = await createReadingIdentity(source, currentSheet);
  const normalized = validateReadingProgress(progress, {wifSha256: identity.wifSha256,
    columns: identity.columns, rows: identity.rows, risingShed: identity.risingShed, shaftOrder: identity.shaftOrder});
  const action = currentSheet.risingShed ? '抬起综片' : '沉下综片';
  const mapped = currentSheet.machineOrder !== null;
  const status = normalized.completedThrough === currentSheet.rows
    ? '已登记完成全稿。' : '已登记连续完成第 1–' + normalized.completedThrough + ' 梭；下一梭为第 ' + (normalized.nextPick + 1) + ' 梭。';
  const sheets = [];
  for (let start = 0; start < currentSheet.rows; start += 24) {
    const end = Math.min(start + 24, currentSheet.rows);
    sheets.push('<section class="sheet"><header><p class="eyebrow">补纬 / FLOATKEEPER · 现场续织清单</p>'
      + '<h1>第 ' + (start + 1) + '–' + end + ' 梭</h1>'
      + '<p class="facts">' + currentSheet.columns + ' 经 × ' + currentSheet.rows + ' 梭 · '
      + currentSheet.shafts + ' 综 · ' + (currentSheet.risingShed ? '升综' : '沉综') + ' · 原 WIF SHA-256 '
      + escapeHtml(normalized.identity.wifSha256) + '</p>'
      + '<div class="instructions"><p><strong>' + escapeHtml(status) + '</strong></p>'
      + '<p>本单只列已采用当前稿的逐梭动作；' + action + '编号为 '
      + (mapped ? '用户声明机台物理综位' : '原 WIF 综片') + '。黄色行是下一梭，灰色行是已登记前缀。</p>'
      + '<p>进度是织者主动填写的交接记录，不证明实际织造、没有漏梭／重复或机台可织性。纸面记号不会回写 JSON、WIF 或工程。</p></div>'
      + '<div class="legend"><span class="sample-complete">灰色 · 已登记</span><span class="sample-next">黄色 · 下一梭</span><span>白色 · 待织</span></div>'
      + '</header><table><caption>逐梭动作 · ' + escapeHtml(action) + ' · 原纬线色</caption><colgroup><col class="number-column"><col class="status-column"><col><col class="color-column"><col class="mark-column"></colgroup>'
      + '<thead><tr><th scope="col">原梭号</th><th scope="col">现场状态</th><th scope="col">' + escapeHtml(action) + '</th><th scope="col">原纬线色 · RGB</th><th scope="col">纸面记号</th></tr></thead><tbody>'
      + renderRows(currentSheet, normalized, start, end) + '</tbody></table><footer>独立静态 HTML · 不含 WIF 文本 · 打印前请核对同次使用的 WIF 与现场进度 JSON。</footer></section>');
  }
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; base-uri &#39;none&#39;; form-action &#39;none&#39;"><title>补纬 · 现场续织清单</title>'
    + styles() + '</head><body>' + sheets.join('') + '</body></html>';
}
