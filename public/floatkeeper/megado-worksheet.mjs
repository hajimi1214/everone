import {isMegadoFilename} from './megado-handoff.mjs';

const encoder = new TextEncoder();
const hashPattern = /^[a-f0-9]{64}$/u;
const statuses = new Set(['needs-physical-order', 'needs-inventory', 'shortage', 'sufficient']);

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/gu, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? String(value) : '待现场填写';
}

function summary(status, totalShortfall) {
  if (status === 'shortage') return '按已记录库存，逐框短缺合计 ' + count(totalShortfall) + ' 根。短缺不能跨综框由多余综丝抵消。';
  if (status === 'sufficient') return '按已记录库存与使用者自定预留，未发现数量短缺；不表示综丝状态或机台已验。';
  if (status === 'needs-inventory') return '库存有空白项；本单保留为待完成，不可视为数量充足。';
  return '尚未声明 WIF 综到实体位置的完整映射；表内仅有源综需求，不能得出实体框库存结论。';
}

export function createMegadoHeddleWorksheet({filename, sourceWifSha256, targetWifSha256, capacity, reservePerShaft, comparison}) {
  if (!isMegadoFilename(filename)) {
    throw new TypeError('worksheet filename 必须为有效 Megado WIF 文件名。');
  }
  for (const [label, hash] of [['source WIF SHA-256', sourceWifSha256], ['target WIF SHA-256', targetWifSha256]]) {
    if (typeof hash !== 'string' || !hashPattern.test(hash)) throw new TypeError(label + ' 必须为 64 位小写 SHA-256。');
  }
  if (capacity !== 16 && capacity !== 32) throw new RangeError('worksheet capacity 必须为 16 或 32。');
  if (!Number.isSafeInteger(reservePerShaft) || reservePerShaft < 0 || reservePerShaft > 1000) {
    throw new RangeError('worksheet reservePerShaft 必须为 0–1000 整数。');
  }
  if (!comparison || !statuses.has(comparison.status) || comparison.capacity !== capacity
    || !Array.isArray(comparison.records)) throw new TypeError('worksheet comparison 必须为对应机型的库存结果。');
  const records = comparison.records;
  const sourceOnly = comparison.status === 'needs-physical-order';
  if (sourceOnly ? records.length < 1 && comparison.requiredTotal > 0 : records.length !== capacity) {
    throw new TypeError('worksheet inventory rows do not match the declared physical capacity.');
  }
  const rows = records.map(record => {
    const location = record.position === null ? '待映射' : count(record.position);
    const shaft = record.sourceShaft === null ? '未指定' : 'WIF ' + count(record.sourceShaft);
    const required = count(record.required);
    const installed = record.installed === null ? '未录／未知' : count(record.installed);
    const minimum = count(record.minimum);
    const missing = record.shortfall === null ? '未知' : count(record.shortfall);
    return '<tr><th>' + location + '</th><td>' + shaft + '</td><td>' + required
      + ' 根</td><td class="write-in">' + installed + '</td><td>' + minimum
      + ' 根</td><td class="shortage">' + missing + ' 根</td></tr>';
  }).join('');
  const generated = new Date().toISOString();
  const message = summary(comparison.status, comparison.totalShortfall);
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'
    + '<title>Megado 综丝库存清点</title><style>'
    + '@page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{margin:0;color:#22312d;font:10pt/1.45 system-ui,"Microsoft YaHei",sans-serif}'
    + 'h1{font-size:21pt;margin:0 0 3mm}h2{font-size:12pt;margin:6mm 0 2mm}.eyebrow{font-size:8pt;letter-spacing:.08em;color:#40624f}'
    + '.facts,.note{margin:2mm 0}.summary{margin:4mm 0;padding:3mm;border-left:2pt solid #315e47;background:#eef3e9}'
    + 'table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:9pt}thead{display:table-header-group}'
    + 'th,td{padding:2.2mm;border:.25mm solid #9ba99f;text-align:left;vertical-align:middle}thead th{background:#edf1eb}'
    + 'th:nth-child(1){width:19mm}th:nth-child(2){width:19mm}th:nth-child(3){width:19mm}th:nth-child(4){width:30mm}th:nth-child(5){width:24mm}th:nth-child(6){width:20mm}'
    + '.write-in{height:10mm}.shortage{font-weight:700}.muted{font-size:8pt;color:#4f5e55;overflow-wrap:anywhere}'
    + 'tr{break-inside:avoid;page-break-inside:avoid}.signature{display:grid;grid-template-columns:1fr 42mm;gap:8mm;margin-top:12mm}'
    + '.line{border-bottom:.3mm solid #536157;height:9mm}footer{margin-top:7mm;padding-top:2mm;border-top:.25mm solid #aab5ac}'
    + '@media print{h2,caption{break-after:avoid}.summary,.facts{break-inside:avoid}}'
    + '</style></head><body><main><p class="eyebrow">补纬 / FLOATKEEPER · OFFLINE WORKSHEET</p>'
    + '<h1>Megado 综丝库存清点</h1><p class="facts">目标文件：<strong>' + escapeHtml(filename)
    + '</strong> · 已声明综数：' + capacity + ' · 每使用综框额外预留：' + reservePerShaft + ' 根</p>'
    + '<p class="muted">本清点单仅记录 WIF 穿综推导数量与操作者填写的实体库存。WIF 来源 SHA-256：<code>'
    + sourceWifSha256 + '</code><br>目标 WIF SHA-256：<code>' + targetWifSha256 + '</code><br>清单生成时间：'
    + generated + '</p><p class="summary"><strong>' + escapeHtml(message) + '</strong></p>'
    + '<p class="note">WIF 综位必须由织者明确映射到从织者侧开始的实体位置；同一经穿入多片综时，每片各计一根。'
    + '本表映射仅用于清点，不改写 WIF 综号或控制器设置；上机前须核对控制器实际驱动的综框与本表一致。'
    + '每一行只比较所属实体综框，盈余不抵别框短缺。纸面改写只属于纸面，不会回存或改写 WIF、原工程或本机输入。</p>'
    + '<h2>逐框清点</h2><table><thead><tr><th>实体位置</th><th>对应源综</th><th>WIF 需求</th>'
    + '<th>实有综丝</th><th>含预留最低数</th><th>短缺</th></tr></thead><tbody>' + rows + '</tbody></table>'
    + '<section class="signature"><div><span>上机前现场核对</span><div class="line"></div></div><div><span>日期</span><div class="line"></div></div></section>'
    + '<footer class="muted">库存比较不是综丝状态检查、安装位置检测、上机兼容证明或织造可行性认证；实体数量、映射和可用状态均须由操作者核实。SHA-256 仅用于字节身份对照，不是来源签名。此页无脚本、账号、上传或外部资源。</footer></main></body></html>';
  if (encoder.encode(html).byteLength > 1024 * 1024) throw new RangeError('worksheet HTML exceeds 1 MiB.');
  return {html, filename: filename.slice(0, -4) + '_heddle-stock.html'};
}
