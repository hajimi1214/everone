function lengthText(mm) {
  return mm === null ? '未分配' : (mm / 1000).toFixed(3).replace(/\.?0+$/u, '') + ' 米';
}

function endRange(firstEnd, lastEnd) {
  return firstEnd === lastEnd ? String(firstEnd) : firstEnd + ' → ' + lastEnd;
}

function yarnLabel({paletteIndex, rgb}) {
  if (paletteIndex === null) return '未分配色槽 · 逐根核对用纱';
  const color = rgb === null ? null : '#' + rgb.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase();
  return 'WIF 色槽 #' + paletteIndex + (color === null ? ' · RGB 未提供'
    : ' <span class="color-code"><span class="swatch" style="background-color:' + color + '" aria-hidden="true"></span>' + color + '</span>');
}

function tallyTable(yarns, caption, verify = false) {
  return `<table class="tally"><caption>${caption}</caption><thead><tr>
    <th scope="col">WIF 色槽</th><th scope="col">计划根数</th><th scope="col">计划长度</th>
    ${verify ? '<th scope="col">实绕根数</th>' : ''}</tr></thead><tbody>
    ${yarns.map(yarn => `<tr><th scope="row">${yarnLabel(yarn)}</th><td>${yarn.ends}</td><td>${lengthText(yarn.lengthMm)}</td>${verify ? '<td class="write">&nbsp;</td>' : ''}</tr>`).join('\n')}
    </tbody></table>`;
}

function boutSection({number, firstEnd, lastEnd, ends, runs, yarns}) {
  return `<section class="bout" aria-labelledby="bout-${number}">
    <h2 id="bout-${number}">第 ${number} 束 · WIF 经线 ${endRange(firstEnd, lastEnd)} · ${ends} 根</h2>
    <table class="runs"><caption>逐段整经 · 每绕完一段手工勾记</caption><thead><tr>
      <th scope="col">勾记</th><th scope="col">WIF 经线号</th><th scope="col">WIF 色槽</th><th scope="col">根数</th>
    </tr></thead><tbody>
    ${runs.map(run => `<tr><td class="check"><span class="box" aria-hidden="true"></span></td><th scope="row">${endRange(run.firstEnd, run.lastEnd)}</th><td>${yarnLabel(run)}</td><td>${run.ends}</td></tr>`).join('\n')}
    </tbody></table>
    ${tallyTable(yarns, '本束数量复核 · 手填实绕根数', true)}
    <p class="verify"><span>本束实绕合计 <span class="blank"></span> / ${ends} 根</span><span>复核人／日期 <span class="blank"></span></span></p>
  </section>`;
}

export function createWarpWindingSheet(plan, {sourceName, sourceWifSha256}) {
  const {endCount, endsPerBout, order, lengthPerEndMm, totalLengthMm, unknownEnds, yarns, bouts} = plan;
  if (typeof sourceName !== 'string' || typeof sourceWifSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(sourceWifSha256)) {
    throw new TypeError('清单须绑定源 WIF 文件名和 SHA-256。');
  }
  const escapedSourceName = sourceName.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const direction = order === 'descending' ? '降序' : '升序';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>补纬 · 分束整经单</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #172620; background: #f3f5f2; font: 1rem/1.5 system-ui, "Microsoft YaHei", sans-serif; }
  main { max-width: 54rem; margin-inline: auto; padding: clamp(.75rem, 3vw, 2rem); background: #fff; }
  h1, h2, p { margin: 0; }
  h1 { font-size: 1.8rem; }
  h2 { font-size: 1.15rem; }
  .eyebrow { color: #38564a; font-weight: 700; letter-spacing: .06em; }
  .facts, .verify { display: flex; flex-wrap: wrap; gap: .35em 1.5em; margin-block: .6em; }
  .note { margin-block: .55em; }
  .bout { margin-top: 1.3em; padding-top: .65em; border-top: 1px solid #718279; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; margin-block: .5em .8em; }
  caption { text-align: left; font-weight: 700; padding-block: .2em; }
  th, td { padding: .3em .45em; border: 1px solid #87978e; text-align: left; overflow-wrap: anywhere; }
  thead th { background: #e7eee9; }
  .runs thead th:first-child, .runs thead th:last-child { width: 3.2em; }
  .runs thead th:nth-child(2) { width: 24%; }
  .tally thead th:first-child { width: 43%; }
  .check { text-align: center; }
  .box, .swatch { display: inline-block; vertical-align: middle; width: 1em; height: 1em; border: 1px solid currentColor; }
  .swatch { margin-inline-end: .25em; }
  .color-code { white-space: nowrap; font-weight: 400; }
  .write { height: 2em; }
  .blank { display: inline-block; width: 5em; height: 1em; border-bottom: 1px solid currentColor; }
  @media screen and (max-width: 36rem) {
    table { font-size: .875rem; }
    th, td { padding-inline: .25em; }
    .color-code { white-space: normal; }
  }
  @media print {
    body, main, thead th { color: #000; background: #fff; }
    body { font-size: 10pt; }
    main { padding: 0; max-width: none; }
    h1 { font-size: 18pt; }
    h2 { font-size: 12pt; }
    .eyebrow { color: inherit; }
    thead { display: table-header-group; }
    tr, .verify { break-inside: avoid; page-break-inside: avoid; }
    h2, caption { break-after: avoid; page-break-after: avoid; }
    .box { width: 4mm; height: 4mm; }
    .blank { width: 26mm; }
  }
</style></head><body><main>
  <header>
    <p class="eyebrow">补纬 / Floatkeeper · Warp Winding</p>
    <h1>分束整经单</h1>
    <p class="facts"><span>源稿文件名：<strong>${escapedSourceName}</strong></span><span>源 WIF 文本 SHA-256：<code>${sourceWifSha256}</code></span></p>
    <p class="facts"><span>全稿 <strong>${endCount}</strong> 根</span><span>每束最多 <strong>${endsPerBout}</strong> 根</span><span>共 <strong>${bouts.length}</strong> 束</span><span>WIF 编号${direction}</span></p>
    <p class="facts"><span>每根假定长度：<strong>${lengthText(lengthPerEndMm)}</strong></span><span>计划总长度：<strong>${lengthText(totalLengthMm)}</strong></span><span>未分配色槽：<strong>${unknownEnds}</strong> 根</span></p>
    <p class="note">经线号是原 WIF 的数字编号，不表示实体左右。每根采用同一假定长度，所需余量由操作者自行计入。长度只合计线性长度，不换算重量；此单不确认实际整经。</p>
    <p class="note">相同 RGB 的不同色槽分别列出。未分配色槽只汇总根数和计划长度；相邻未知经线列在同一段也不表示使用同一种纱。</p>
  </header>
  ${tallyTable(yarns, '全稿用纱计划 · 按 WIF 色槽统计')}
  ${bouts.map(boutSection).join('\n')}
</main></body></html>`;
}
