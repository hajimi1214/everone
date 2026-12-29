import {validateReadingProgress} from './reading-progress.mjs';
import {createReadingIdentity} from './reading-bookmark.mjs';

const picksPerPage = 24;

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

function renderRows(sheet, progress, start, end, mode, shaftAction, actionLabel) {
  const mapped = sheet.machineOrder !== null;
  const shaftPicks = mapped ? sheet.mappedPicks : sheet.picks;
  return Array.from({length: end - start}, (_unused, offset) => {
    const row = start + offset;
    const completed = row < progress.completedThrough;
    const next = row === progress.nextPick && progress.completedThrough < sheet.rows;
    const state = completed ? 'completed' : next ? 'next' : 'remaining';
    const label = completed ? '已登记' : next ? '下一梭' : '待织';
    const shafts = shaftPicks[row].join('、');
    let actions = escapeHtml(shafts || '空动作');
    if (mode === 'treadles') {
      const treadles = sheet.treadling[row];
      actions = escapeHtml(treadles.length ? '踩 ' + treadles.join(' + ') : '不踩踏板')
        + '<span class="companion">' + shaftAction + '（原 WIF 综号）：' + escapeHtml(sheet.picks[row].join('、') || '无')
        + (mapped ? '；机台综位：' + escapeHtml(shafts || '无') : '') + '</span>';
    }
    const color = colorText(sheet.colors.weft[row]);
    return '<tr class="' + state + '" data-pick="' + (row + 1) + '" data-state="' + state + '" role="row">'
      + '<th scope="row" role="rowheader"><span class="mobile-label" aria-hidden="true">原梭号 </span>' + (row + 1)
      + '</th><td class="status" role="cell">' + label + '</td><td class="numbers" role="cell">'
      + '<span class="mobile-label" aria-hidden="true">' + actionLabel + '</span>' + actions
      + '</td><td role="cell"><span class="mobile-label" aria-hidden="true">原纬线色 </span>' + escapeHtml(color)
      + '</td><td class="paper-mark" role="cell"><span class="mobile-label" aria-hidden="true">纸面记号</span></td></tr>';
  }).join('');
}

function styles() {
  return '<style>'
    + '@page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{margin:0;background:#eae9e4;color:#202c2b;font:10pt/1.45 system-ui,sans-serif;overflow-wrap:anywhere}.sheet{width:210mm;max-width:100%;margin:8mm auto;padding:12mm;background:#fff;break-after:page;page-break-after:always}.sheet:last-child{break-after:auto;page-break-after:auto}h1{font-size:20pt;line-height:1.2;margin:0 0 2mm}.eyebrow{color:#3e625b;font-size:8pt;letter-spacing:.1em;margin:0 0 2mm}.facts{margin:0 0 1mm;font-weight:650}.fingerprint{font-family:ui-monospace,monospace;font-variant-numeric:tabular-nums}.instructions{margin-top:3mm;border-left:2pt solid #3e625b;padding-left:3mm;font-size:8pt}.instructions p{margin:1mm 0}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:9pt}caption{text-align:left;font-size:8pt;padding-bottom:2mm}thead{display:table-header-group}th,td{border:.2mm solid #b7c2be;text-align:left;padding:1.1mm 1.3mm;vertical-align:middle}thead th{background:#eef2ef;font-size:8pt}tbody th{font-variant-numeric:tabular-nums;font-weight:650}.numbers{font-family:ui-monospace,monospace;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.companion{display:block;font:inherit;font-size:.9em}.paper-mark{background:#fff}.number-column{width:15mm}.status-column{width:24mm}.color-column{width:28mm}.mark-column{width:18mm}.completed{color:#405250;background:#edf1ef}.next{background:#fff0bf;outline:1pt solid #b67827;outline-offset:-1pt}.next .status{font-weight:700}.legend{display:flex;gap:2mm;flex-wrap:wrap;margin-top:3mm;font-size:8pt}.legend span{padding:1mm 2mm;border:1px solid #b7c2be}.legend .sample-complete{color:#405250;background:#edf1ef}.legend .sample-next{background:#fff0bf;border-color:#b67827}.mobile-label{display:none}footer{margin-top:3mm;padding-top:2mm;border-top:.2mm solid #b7c2be;font-size:7.5pt;color:#45534e}@media print{body{background:#fff;color:#000}.sheet{width:auto;max-width:none;padding:0;margin:0}header,caption,tr,footer{break-inside:avoid}h1,caption{break-after:avoid}}@media screen and (max-width:700px){.sheet{padding:1rem .75rem;margin:.75rem auto}table,caption,tbody{display:block}colgroup{display:none}thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}tbody tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:.5rem;border:1px solid #b7c2be}tbody th,td{min-width:0;border:0;padding:.45rem .55rem}.status{text-align:right}.numbers{grid-column:1/-1;border-block:1px solid #b7c2be}.mobile-label{display:inline;font:inherit;font-size:.9em;color:#45534e}.numbers .mobile-label{display:block}.paper-mark{border-left:1px solid #b7c2be}}'
    + '</style>';
}

export async function createReadingProgressSheet({sheet, progress, source, mode = 'shafts', scope = 'all'}) {
  if (mode !== 'shafts' && mode !== 'treadles') throw new TypeError('续织清单须选综片或原稿踏板读法。');
  if (scope !== 'all' && scope !== 'remaining') throw new TypeError('续织清单范围须为整稿或仅剩余梭。');
  const currentSheet = readSheet(sheet);
  const treadles = mode === 'treadles';
  if (treadles && (!Array.isArray(currentSheet.treadling) || currentSheet.treadling.length !== currentSheet.rows)) {
    throw new TypeError('当前稿没有完整的原稿踏板动作（TREADLING），不能生成踏板清单。');
  }
  const identity = await createReadingIdentity(source, currentSheet);
  const normalized = validateReadingProgress(progress, {wifSha256: identity.wifSha256,
    columns: identity.columns, rows: identity.rows, risingShed: identity.risingShed, shaftOrder: identity.shaftOrder});
  const remaining = scope === 'remaining';
  const first = remaining ? normalized.nextPick : 0;
  if (first === currentSheet.rows) throw new RangeError('已登记完成全稿，没有剩余梭可列入清单。');
  const shaftAction = currentSheet.risingShed ? '抬起综片' : '沉下综片';
  const actionLabel = treadles ? '原稿踏板' : shaftAction;
  const mapped = currentSheet.machineOrder !== null;
  const status = normalized.completedThrough === 0 ? '尚未登记任何已织梭；下一梭为第 1 梭。'
    : normalized.completedThrough === currentSheet.rows ? '已登记完成全稿。'
      : '已登记连续完成第 1–' + normalized.completedThrough + ' 梭；下一梭为第 ' + (normalized.nextPick + 1) + ' 梭。';
  const actionNote = treadles ? '踏板编号直接来自原稿 TREADLING，不是物理位置。“+”表示同时踩，不分先后；空动作写作“不踩踏板”。'
    + '各梭另列' + shaftAction + '原编号' + (mapped ? '及用户声明的机台综位' : '') + '。'
    : shaftAction + '编号为' + (mapped ? '用户声明的机台物理综位' : '原 WIF 综片编号') + '。';
  const sheets = [];
  for (let start = first; start < currentSheet.rows; start += picksPerPage) {
    const end = Math.min(start + picksPerPage, currentSheet.rows);
    sheets.push('<section class="sheet" data-from="' + (start + 1) + '" data-to="' + end + '"><header><p class="eyebrow">补纬 / FLOATKEEPER · 现场续织清单</p>'
      + '<h1>第 ' + (start + 1) + '–' + end + ' 梭</h1>'
      + '<p class="facts">' + currentSheet.columns + ' 经 × ' + currentSheet.rows + ' 梭 · '
      + currentSheet.shafts + ' 综 · ' + (currentSheet.risingShed ? '升综' : '沉综') + ' · 原 WIF SHA-256 '
      + '<span class="fingerprint">' + escapeHtml(normalized.identity.wifSha256) + '</span></p>'
      + '<div class="instructions"><p><strong>' + escapeHtml(status) + '</strong></p>'
      + '<p>' + (remaining ? '范围：仅列剩余梭，沿用整份稿件的原梭号。' : '范围：已采用当前稿的全部梭。') + actionNote + '</p>'
      + '<p>进度是织者主动填写的交接记录，不证明实际织造、没有漏梭／重复或机台可织性。纸面记号不会回写 JSON、WIF 或工程。</p></div>'
      + '<div class="legend">' + (remaining ? '' : '<span class="sample-complete">灰色 · 已登记</span>')
      + '<span class="sample-next">黄色 · 下一梭</span><span>白色 · 待织</span></div>'
      + '</header><table role="table"><caption>逐梭动作 · ' + actionLabel + ' · 原纬线色</caption><colgroup><col class="number-column"><col class="status-column"><col><col class="color-column"><col class="mark-column"></colgroup>'
      + '<thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">原梭号</th><th scope="col" role="columnheader">现场状态</th><th scope="col" role="columnheader">' + actionLabel + '</th><th scope="col" role="columnheader">原纬线色 · RGB</th><th scope="col" role="columnheader">纸面记号</th></tr></thead><tbody role="rowgroup">'
      + renderRows(currentSheet, normalized, start, end, mode, shaftAction, actionLabel) + '</tbody></table><footer>独立静态 HTML · 不含 WIF 文本 · 打印前请核对同次使用的 WIF 与现场进度 JSON。</footer></section>');
  }
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; base-uri &#39;none&#39;; form-action &#39;none&#39;"><title>补纬 · 现场续织清单</title>'
    + styles() + '</head><body>' + sheets.join('') + '</body></html>';
}
