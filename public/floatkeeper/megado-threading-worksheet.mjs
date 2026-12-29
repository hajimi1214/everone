import {analyzeMegadoHeddleStock} from './megado-heddles.mjs';
import {isMegadoFilename} from './megado-handoff.mjs';
import {parseWholeWif} from './whole-wif.mjs';

const encoder = new TextEncoder();
const hashPattern = /^[a-f0-9]{64}$/u;

function densePositions(input, count, capacity) {
  if (!Array.isArray(input) || input.length !== count || Reflect.ownKeys(input).length !== count + 1) {
    throw new TypeError('shaftPositions 须为完整的 WIF 综位映射。');
  }
  const positions = Array.from({length: count}, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw new TypeError('shaftPositions 不能含空项或访问器。');
    return descriptor.value;
  });
  const mapped = positions.filter(position => position !== null);
  if (mapped.some(position => !Number.isSafeInteger(position) || position < 1 || position > capacity)
    || new Set(mapped).size !== mapped.length) throw new RangeError('WIF 综位须映射到不重复的实体 Megado 位置。');
  return positions;
}

export function createMegadoThreadingWorksheet({filename, source, targetWifSha256, capacity, shaftPositions, segmentWidth}) {
  if (!isMegadoFilename(filename)) throw new TypeError('filename 须是有效 Megado WIF 文件名。');
  if (typeof source !== 'string') throw new TypeError('source 须为完整 WIF 文本。');
  if (typeof targetWifSha256 !== 'string' || !hashPattern.test(targetWifSha256)) {
    throw new TypeError('targetWifSha256 须为小写 64 位 SHA-256。');
  }
  if (capacity !== 16 && capacity !== 32) throw new RangeError('capacity 须为 16 或 32。');
  if (!Number.isSafeInteger(segmentWidth) || segmentWidth < 1 || segmentWidth > 4096) {
    throw new RangeError('segmentWidth 须为 1–4096 根经线。');
  }
  const draft = parseWholeWif(source);
  if (draft.shafts > capacity) throw new RangeError('WIF 声明综数超过所选 Megado 容量。');
  const positions = densePositions(shaftPositions, draft.shafts, capacity);
  const stock = analyzeMegadoHeddleStock(source, {capacity, shaftPositions: positions,
    installedCounts: Array(capacity).fill(null), reservePerShaft: 0});
  if (stock.status !== 'needs-inventory') throw new RangeError('请为每个已使用 WIF 综指定实体 Megado 位置。');
  const shaftByPosition = Array(capacity).fill(null);
  positions.forEach((position, index) => { if (position !== null) shaftByPosition[position - 1] = index + 1; });
  const mappedThreading = draft.threading.map(entry => Array.isArray(entry) ? [...entry] : [entry]);
  const segments = [];
  for (let start = 0; start < draft.columns; start += segmentWidth) {
    const end = Math.min(start + segmentWidth, draft.columns);
    const counts = Array(capacity).fill(0);
    const rows = mappedThreading.slice(start, end).map((shafts, offset) => {
      const physical = shafts.map(shaft => positions[shaft - 1]);
      for (const position of physical) counts[position - 1] += 1;
      return '<tr><td class="check">[&nbsp;&nbsp;]</td><th scope="row">' + (start + offset + 1)
        + '</th><td>' + shafts.join(' + ') + '</td><td>' + physical.join(' + ') + '</td></tr>';
    }).join('');
    const tally = counts.map((count, index) => count === 0 ? '' : '<tr><th scope="row">' + (index + 1)
      + '</th><td>WIF ' + shaftByPosition[index] + '</td><td>' + count + '</td><td class="write">&nbsp;</td><td class="write">&nbsp;</td></tr>')
      .filter(Boolean).join('');
    segments.push('<section class="segment"><h2>第 ' + (segments.length + 1) + ' 段 · 经线 ' + (start + 1) + '–' + end
      + ' · 共 ' + (end - start) + ' 根</h2><p class="facts">依次穿综并逐根勾记；完成本段后再核对右表分段数量。</p>'
      + '<div class="tables"><table><caption>本段经线顺序与实体综位</caption><thead><tr><th>已穿综</th><th>经线号</th>'
      + '<th>原 WIF 综号</th><th>声明的实体位置</th></tr></thead><tbody>' + rows + '</tbody></table>'
      + '<table><caption>本段各实体综框的数量核对（不是整稿总数）</caption><thead><tr><th>实体位置</th><th>来源综</th>'
      + '<th>本段应计</th><th>分段实际数</th><th>复核差额</th></tr></thead><tbody>' + tally + '</tbody></table></div>'
      + '<p class="facts">本段完成后复核：已穿综根数 ______ / ' + (end - start) + '　记录人与时间 ______________________________</p>'
      + '</section>');
  }
  const generated = new Date().toISOString();
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'
    + '<title>Megado 分段穿综核对单</title><style>'
    + '@page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{margin:0;color:#22312d;font:9pt/1.4 system-ui,"Microsoft YaHei",sans-serif}'
    + 'h1{font-size:19pt;margin:0 0 2mm}h2{font-size:12pt;margin:0 0 2mm}.eyebrow{font-size:8pt;letter-spacing:.08em;color:#40624f}'
    + '.facts{margin:2mm 0;overflow-wrap:anywhere}.summary{padding:2mm 3mm;border-left:2pt solid #315e47;background:#eef3e9}'
    + '.segment{break-before:page;page-break-before:always}.tables{display:grid;gap:4mm}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:8pt}'
    + 'caption{text-align:left;font-weight:700;padding:1.5mm 0}th,td{padding:1mm 1.5mm;border:.2mm solid #9ba99f;text-align:left;vertical-align:middle}'
    + 'thead th{background:#edf1eb}table:first-child th:nth-child(1){width:16mm}table:first-child th:nth-child(2){width:18mm}'
    + '.check,.write{width:24mm;text-align:center}.check{font-size:9pt}tr{break-inside:avoid;page-break-inside:avoid}'
    + '@media print{caption{break-after:avoid}}@media screen{body{max-width:210mm;margin:0 auto;padding:10mm}}'
    + '</style></head><body><main><p class="eyebrow">补纬 / FLOATKEEPER · MEGADO THREADING CHECK</p>'
    + '<h1>Megado 分段穿综核对单</h1><p class="facts">目标 WIF：<strong>' + filename + '</strong> · 已声明综数：' + capacity
    + ' · 每段经线：' + segmentWidth + ' 根 · 全稿：' + draft.columns + ' 根经线 · ' + segments.length + ' 段</p>'
    + '<p class="facts">目标 WIF SHA-256：<code>' + targetWifSha256 + '</code><br>生成时间：' + generated + '</p>'
    + '<p class="summary">按 WIF 原经线顺序分段；WIF 多综穿入时，每一片对应实体综位各计一根。实体映射是人工声明，不是织机探测。</p>'
    + segments.join('') + '<footer class="facts">依赖操作者逐根勾记与复核，不会检测真实穿综、综框方向或织机状态。映射只供核对，不改写 WIF、不配置控制器；SHA-256 仅标识文件字节，不认证来源或机台兼容性。此页无脚本、账号、上传或外部资源。</footer></main></body></html>';
  if (encoder.encode(html).byteLength > 16 * 1024 * 1024) throw new RangeError('穿综核对单超过 16 MiB 导出上限。');
  return {html, filename: filename.slice(0, -4) + '_threading-check.html', segmentCount: segments.length,
    columns: draft.columns, shaftPositions: positions};
}
