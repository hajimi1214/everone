import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePlan, comparePlans, optimizePlan } from '../public/engine/analysis.mjs';
import { optimizeWithShadeFloor } from '../public/engine/floor.mjs';
import { compareDates } from '../public/engine/calendar.mjs';
import { compareResolutions } from '../public/engine/resolution.mjs';
import { compareTemporalSensitivity } from '../public/engine/temporal-sensitivity.mjs';
import { compareOptimizerSensitivity } from '../public/engine/optimizer-sensitivity.mjs';
import { compareOccupancyWindows } from '../public/engine/windows.mjs';
import { compareAvailableOccupancyWindows } from '../public/engine/availability-windows.mjs';
import { compareLayouts } from '../public/layouts.mjs';
import { cloneScene, sampleScene } from '../public/presets.mjs';
import { createReportHtml } from '../public/report.mjs';

function reportFixture() {
  const scene = {
    schemaVersion: 1,
    id: 'report-courtyard',
    title: '共享午后的小院',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 30, depth: 24 },
    objects: [
      { id: 'existing-tree', kind: 'tree', x: 26, z: 20, width: 2, depth: 2, height: 3, transmission: 0.15, added: false },
      { id: 'new-sail', kind: 'sail', x: 10, z: 10, width: 10, depth: 8, height: 1, transmission: 0.25, added: true }
    ],
    zones: [
      { id: 'rest', label: '休憩长椅', color: '#dd8352', x: 10, z: 10, width: 2, depth: 2, people: 4, start: 12.25, end: 13.75 },
      { id: 'queue', label: '等候区域', color: '#819d9c', x: 20, z: 10, width: 2, depth: 2, people: 2, start: 12, end: 13 }
    ]
  };
  return {
    scene,
    comparison: comparePlans(scene, { grid: false, stepMinutes: 15, cellSize: 0.5 }),
    hour: 12.5,
    objective: 'fair',
    explanation: '确定性贪心启发式；候选网格限制结果精度。',
    svgMarkup: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 80"><path d="M0,0L100,80" stroke="#39705b"/><text x="5" y="20">小院 &amp; 人们</text></svg>'
  };
}

function reportAlternatives(input, fairExposure, totalExposure, reverseFair = false) {
  const zonesFor = exposureById => input.scene.zones.map(zone => ({
    id: zone.id,
    exposureHours: exposureById[zone.id]
  }));
  const fairZones = zonesFor(fairExposure);
  if (reverseFair) fairZones.reverse();
  return {
    fair: { comparison: { proposal: { zones: fairZones } } },
    total: { comparison: { proposal: { zones: zonesFor(totalExposure) } } }
  };
}

function reportCalendar(input, dates = ['2026-06-21']) {
  const comparison = input.comparison;
  return {
    entries: dates.map(date => ({ date, comparison: structuredClone(comparison) })),
    stepMinutes: comparison.proposal.stepMinutes,
    cellSize: comparison.proposal.cellSize
  };
}

function reportOccupancyWindow() {
  const scene = cloneScene(sampleScene);
  scene.objects = optimizePlan(scene, { count: 2, kind: 'sail', objective: 'fair' }).objects;
  const comparison = comparePlans(scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  const occupancyWindow = compareOccupancyWindows(scene, { zoneId: 'child-play', maxShiftHours: 1.5 });
  return { scene, comparison, occupancyWindow };
}

function rowContaining(html, text) {
  const row = html.match(/<tr>[\s\S]*?<\/tr>/g)?.find(candidate => candidate.includes(text));
  assert.ok(row, `expected a table row containing ${text}`);
  return row;
}

function diagramOf(html) {
  return html.match(/<figure>([\s\S]*?)<figcaption>/)?.[1] ?? '';
}

function sensitivitySectionOf(html) {
  return html.match(/<section aria-labelledby="sensitivity-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';
}

function calendarSectionOf(html) {
  return html.match(/<section aria-labelledby="calendar-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';
}

function resolutionSectionOf(html) {
  return html.match(/<section aria-labelledby="resolution-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';
}

function temporalSensitivitySectionOf(html) {
  return html.match(/<section aria-labelledby="temporal-sensitivity-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';
}

function optimizerSensitivitySectionOf(html) {
  return html.match(/<section aria-labelledby="optimizer-sensitivity-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';
}

function layoutStudySectionOf(html) {
  return html.match(/<section aria-labelledby="layout-study-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';
}

function layoutStudyFixture() {
  const base = cloneScene(sampleScene);
  const sceneA = { ...base, objects: optimizePlan(base, { count: 1, kind: 'sail', objective: 'fair' }).objects };
  const sceneB = { ...base, objects: optimizePlan(base, { count: 1, kind: 'sail', objective: 'total' }).objects };
  sceneA.objects.find(object => object.added).id = 'manual-sail-a';
  sceneB.objects.find(object => object.added).id = 'manual-sail-b';
  const comparison = comparePlans(sceneA, { grid: false, stepMinutes: 30, cellSize: 2 });
  return {
    scene: structuredClone(sceneA),
    comparison,
    hour: 12.5,
    layoutStudy: {
      a: sceneA,
      b: sceneB,
      svgA: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="shade-a"><stop offset="0%" stop-color="#39705b"/></linearGradient></defs><path d="M0,0L10,10" fill="url(#shade-a)"/><text x="1" y="2">A &amp; &lt;script&gt;</text><script>alert(1)</script></svg>',
      svgB: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="shade-b"><stop offset="0%" stop-color="#39705b"/></linearGradient></defs><path d="M0,0L10,10" fill="url(#shade-b)"/><text x="1" y="2">B &amp; &lt;img src=x&gt;</text><script>alert(1)</script></svg>'
    }
  };
}

function resolutionFixture(scene, cellSizes = [2, 1, 0.5]) {
  return {
    stepMinutes: 30,
    entries: cellSizes.map(cellSize => ({
      cellSize,
      comparison: comparePlans(scene, { stepMinutes: 30, cellSize, grid: false })
    }))
  };
}

test('report is a standalone Chinese print document with actual engine totals and group data', () => {
  const input = reportFixture();
  const html = createReportHtml(input);

  assert.equal(input.comparison.baseline.totalPersonHours, 8);
  assert.equal(input.comparison.proposal.totalPersonHours, 3.5);
  assert.equal(input.comparison.avoidedPersonHours, 4.5);
  assert.equal(input.comparison.improvementPercent, 56.25);
  assert.match(html, /^<!DOCTYPE html>\s*<html lang="zh-CN">/);
  assert.match(html, /<title>共享午后的小院 · 共荫场景报告<\/title>/);
  assert.match(html, /<dd>8\.00<\/dd>/);
  assert.match(html, /<dd>3\.50<\/dd>/);
  assert.match(html, /<dd>4\.50<\/dd>/);
  assert.match(html, /相对基准减少 56\.25%/);
  assert.match(html, /2026-03-20/);
  assert.match(html, /纬度 0\.00000° \/ 经度 0\.00000°/);
  assert.match(html, /UTC\+00:00/);
  assert.match(html, /12:30/);
  assert.match(html, /30\.00 × 24\.00 m · report-courtyard/);
  assert.match(html, /@page\s*\{\s*size: A4/);
  assert.match(html, /@media print/);
  assert.match(html, /table-header-group/);
  assert.doesNotMatch(html, /<script\b|<link\b|<img\b|<iframe\b/i);
  assert.doesNotMatch(html, /人数敏感性/);
  assert.doesNotMatch(html, /跨日期对照/);
  assert.match(html, /03 \/ 当前干预/);
  assert.match(html, /04 \/ 计算依据/);
  assert.match(html, /05 \/ 可核查来源/);

  const restRow = rowContaining(html, '休憩长椅');
  assert.match(restRow, /<th scope="row">/);
  assert.match(restRow, /<td class="numeric">4<\/td>/);
  assert.match(restRow, /12:15–13:45/);
  assert.match(restRow, /前 1\.50 h \/ 后 1\.50 h/);
  assert.match(restRow, /75\.00%/);
  assert.match(restRow, /0\.38<\/td>/);
  assert.match(restRow, /1\.13 h 等效遮阴 \/ 人/);
  assert.match(restRow, /6\.00<\/td>/);
  assert.match(restRow, /1\.50<\/td>/);
  assert.match(restRow, /较现状 \+75\.00 个百分点/);
  assert.match(restRow, /较现状少 4\.50 人时/);

  const queueRow = rowContaining(html, '等候区域');
  assert.match(queueRow, /<td class="numeric">2<\/td>/);
  assert.match(queueRow, /12:00–13:00/);
  assert.equal((queueRow.match(/0\.00%/g) ?? []).length, 2);
  assert.match(queueRow, /<td class="numeric">2\.00<\/td>/);
  assert.match(queueRow, /<td class="numeric">2\.00<small>组内人时不变<\/small><\/td>/);
});

test('layout-study omission leaves the existing report byte-for-byte unchanged', () => {
  const input = reportFixture();
  assert.equal(createReportHtml({ ...input, layoutStudy: undefined }), createReportHtml(input));
});

test('standalone report explicitly excludes a temporary route study when supplied', () => {
  const input = reportFixture();
  const ordinary = createReportHtml(input);
  const marked = createReportHtml({ ...input, routeStudyExcluded: true });
  assert.doesNotMatch(ordinary, /本报告未包含页面中的临时路线诊断/);
  assert.match(marked, /本报告未包含页面中的临时路线诊断/);
  assert.doesNotMatch(marked, /route-profile|直射等效长度|最长采样正透射段/);
});

test('manual one-sail fair/total report recomputes shared totals and preserves SVGs and inputs safely', () => {
  const input = layoutStudyFixture();
  const expected = compareLayouts(input.layoutStudy.a, input.layoutStudy.b);
  const html = createReportHtml(input);
  const section = layoutStudySectionOf(html);

  assert.ok(section);
  assert.match(section, /相同设施配置/);
  assert.match(section, /不是同等价格比较/);
  assert.match(section, /本页会话快照/);
  assert.match(section, /30 min/);
  assert.match(section, /2 m/);
  assert.match(section, /141\.73/);
  assert.match(section, /138\.43/);
  assert.match(section, /112\.06/);
  assert.match(section, /−26\.37 人时/);
  assert.match(section, /老人休憩/);
  assert.match(section, /公交候车/);
  assert.match(section, /儿童游戏/);
  assert.match(section, /遮蔽百分点/);
  assert.match(section, /用于复算的完整 A\/B 场景输入/);
  assert.match(section, /&quot;manual-sail-a&quot;/);
  assert.match(section, /&quot;manual-sail-b&quot;/);
  assert.match(section, /&lt;script&gt;/);
  assert.match(section, /&lt;img src=x&gt;/);
  assert.match(section, /<linearGradient id="report-layout-a-shade-a"/);
  assert.match(section, /<linearGradient id="report-layout-b-shade-b"/);
  assert.equal((section.match(/<svg\b/g) ?? []).length, 2);
  assert.doesNotMatch(section, /<script\b|<img\b|alert\(1\)|id="shade-[ab]"|url\(#shade-[ab]\)/i);
  assert.equal(expected.stepMinutes, 30);
  assert.equal(expected.cellSize, 2);
});

test('manual layout-study rejects common-input changes in the recomputed pair', () => {
  const input = layoutStudyFixture();
  input.layoutStudy.b.zones.find(zone => zone.id === 'child-play').people += 1;

  assert.throws(() => createReportHtml(input), /共同假设不同/);
});

test('manual layout-study marks polar-night groups inactive instead of reporting gains', () => {
  const input = layoutStudyFixture();
  for (const scene of [input.layoutStudy.a, input.layoutStudy.b, input.scene]) {
    scene.site.latitude = 90;
    scene.site.date = '2026-12-21';
  }
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 30, cellSize: 2 });

  const section = layoutStudySectionOf(createReportHtml(input));
  const row = rowContaining(section, '儿童游戏');

  assert.match(row, /非活动组：无模型日间占用/);
  assert.equal((row.match(/>—<\/td>/g) ?? []).length, 4);
  assert.match(row, /不计为收益/);
});

test('report records all added facility dimensions, method settings, assumptions and evidence', () => {
  const input = reportFixture();
  input.scene.objects.push({ id: 'new-tree', kind: 'tree', x: 25, z: 5, width: 3, depth: 4, height: 5.25, transmission: 0.15, added: true });
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 15, cellSize: 0.5 });
  input.comparison.proposal = analyzePlan(input.scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  const html = createReportHtml(input);

  const sailRow = rowContaining(html, 'new-sail');
  assert.match(sailRow, /遮阳帆/);
  assert.match(sailRow, /x 10\.00 \/ z 10\.00/);
  assert.match(sailRow, /10\.00 × 8\.00/);
  assert.match(sailRow, /1\.00<\/td>/);
  assert.match(sailRow, /25\.00%/);
  const treeRow = rowContaining(html, 'new-tree');
  assert.match(treeRow, /树冠/);
  assert.match(treeRow, /x 25\.00 \/ z 5\.00/);
  assert.match(treeRow, /3\.00 × 4\.00/);
  assert.match(treeRow, /5\.25<\/td>/);
  assert.match(treeRow, /15\.00%/);
  assert.doesNotMatch(html, /existing-tree/);
  assert.match(html, /2 项新增设施与 1 项既有设施/);
  assert.match(html, /照顾最晒的人/);
  assert.match(html, /确定性贪心启发式；候选网格限制结果精度。/);
  assert.match(rowContaining(html, '<th scope="row">实施前 · 基准'), /15\.00<\/td>.*0\.50<\/td>/);
  assert.match(rowContaining(html, '<th scope="row">实施后 · 当前方案'), /30\.00<\/td>.*2\.00<\/td>/);
  for (const detail of ['06:00–20:00', '区间中点', '按实际面积加权', '透射率相乘', '成熟冠幅', '不保证全局最优', '人数在时段内保持不变', '不推断温度', '紫外线（UV）剂量或健康安全', '工程适用性']) {
    assert.ok(html.includes(detail), `missing model detail: ${detail}`);
  }
  assert.match(html, /href="https:\/\/gml\.noaa\.gov\/grad\/solcalc\/calcdetails\.html"/);
  assert.match(html, /href="https:\/\/www\.epa\.gov\/heatislands\/using-trees-and-vegetation-reduce-heat-islands"/);
  assert.match(html, /scope="colgroup" colspan="3"/);
  assert.equal((html.match(/<colgroup span="3"><\/colgroup>/g) ?? []).length, 2);
  assert.match(html, /<caption>/);
});

test('groups are paired by ID despite reordered results and inputs are not mutated', () => {
  const input = reportFixture();
  input.comparison.baseline.zones.reverse();
  const before = structuredClone(input);
  const html = createReportHtml(input);

  assert.match(rowContaining(html, '休憩长椅'), /75\.00%/);
  assert.doesNotMatch(rowContaining(html, '等候区域'), /75\.00%/);
  assert.deepEqual(input, before);
  assert.equal(createReportHtml(input), html);
});

test('report does not round a small real shade change into a no-change claim', () => {
  const input = reportFixture();
  input.scene.objects[1].transmission = 0.9996;
  input.comparison = comparePlans(input.scene);
  const html = createReportHtml(input);
  const restRow = rowContaining(html, '休憩长椅');

  assert.match(restRow, /较现状 \+0\.04 个百分点/);
  assert.doesNotMatch(restRow, /显示精度内无变化/);
});

test('all dynamic text is escaped including titles, IDs, labels, objectives and explanations', () => {
  const input = reportFixture();
  const attack = '</title></style><script>alert("x")</script><img src=x onerror=alert(1)>&\'';
  const escaped = '&lt;/title&gt;&lt;/style&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;&amp;&#39;';
  input.scene.title = attack;
  input.scene.id = attack;
  input.scene.site.date = attack;
  input.scene.zones[0].label = attack;
  input.scene.zones[0].id = `${attack}-zone`;
  input.comparison.baseline.zones[0].id = `${attack}-zone`;
  input.comparison.proposal.zones[0].id = `${attack}-zone`;
  input.scene.objects[1].id = `${attack}-facility`;
  input.objective = attack;
  input.explanation = attack;
  const html = createReportHtml(input);

  assert.ok(html.includes(`<title>${escaped} · 共荫场景报告</title>`));
  assert.ok(html.includes(`<h1>${escaped}</h1>`));
  assert.ok(html.includes(`${escaped}-zone`));
  assert.ok(html.includes(`${escaped}-facility`));
  assert.ok(html.includes(`其他目标：${escaped}`));
  assert.ok(html.includes(`<p class="explanation">${escaped}</p>`));
  assert.doesNotMatch(html, /<script\b|<img\b|<\/title><\/style>/i);

  input.comparison.baseline.totalPersonHours = '<img src=x onerror=alert(1)>';
  assert.throws(() => createReportHtml(input), /comparison\.baseline\.totalPersonHours/);
});

test('SVG retains renderer geometry, gradients, filters and safely encoded text', () => {
  const input = reportFixture();
  input.svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 80" style="cursor:grab" tabindex="0">
    <defs><linearGradient id="paper" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#fffef9"/></linearGradient>
    <filter id="soft"><feGaussianBlur stdDeviation="0.9"/><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#2f493b" flood-opacity="0.1"/></filter>
    <clipPath id="ground" clipPathUnits="userSpaceOnUse"><path d="M0,0L100,0L100,80Z"/></clipPath></defs>
    <g font-family="&quot;PingFang SC&quot;, sans-serif" role="button" tabindex="0" clip-path="url(#ground)" transform="translate(2 3) scale(1)">
      <path d="M0,0L100,80" fill="url('#paper')" filter="url(#soft)"/>
      <text x="5" y="20" aria-label="3 > 2">小院 &amp; 人们 &lt;script&gt; &#x4e2d; &#39; &quot;</text>
    </g></svg>`;
  const diagram = diagramOf(createReportHtml(input));

  assert.match(diagram, /<svg[^>]*role="img"[^>]*viewBox="0 0 100 80"/);
  assert.match(diagram, /<linearGradient id="report-diagram-paper"/);
  assert.match(diagram, /fill="url\(#report-diagram-paper\)"/);
  assert.match(diagram, /filter="url\(#report-diagram-soft\)"/);
  assert.match(diagram, /clip-path="url\(#report-diagram-ground\)"/);
  assert.match(diagram, /<feGaussianBlur stdDeviation="0.9"><\/feGaussianBlur>/);
  assert.match(diagram, /<feDropShadow/);
  assert.match(diagram, /transform="translate\(2 3\) scale\(1\)"/);
  assert.match(diagram, /小院 &amp; 人们 &lt;script&gt; 中 &#39; &quot;/);
  assert.doesNotMatch(diagram, /style=|tabindex=|role="button"|<script\b|&amp;lt;/);
});

test('SVG strips scripts, embedded HTML, animation, CSS and all external references', () => {
  const input = reportFixture();
  input.svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 80" onload="alert(1)">
    <script>alert('active')</script><style>@import 'https://attacker.example/style';</style>
    <foreignObject><div><img src="https://attacker.example/pixel" onerror="alert(1)"/></div></foreignObject>
    <image href="https://attacker.example/image"/><use xlink:href="https://attacker.example/file#id"/>
    <a href="javascript:alert(1)"><text>bad link</text></a>
    <animate attributeName="href" values="javascript:alert(1)"/><set attributeName="onload" to="alert(1)"/>
    <filter id="unsafe"><feImage href="https://attacker.example/filter"/></filter>
    <path d="M0,0L1,1" onClick="alert(1)" href="javascript:alert(1)" style="fill:url(https://attacker.example/a)" fill="url(https://attacker.example/a)" stroke="u&#114;l(//attacker.example/a)" filter="url(data:image/svg+xml,bad)"/>
    <path d="M1,1L2,2" fill="u\\72l(//attacker.example/a)" clip-path="url(&quot;//attacker.example/a&quot;)"/>
    <text x="5" y="20">&lt;/text&gt;&lt;script&gt;alert(1)&lt;/script&gt;</text>
  </svg>`;
  const diagram = diagramOf(createReportHtml(input));

  assert.match(diagram, /<path d="M0,0L1,1"><\/path>/);
  assert.match(diagram, /<path d="M1,1L2,2"><\/path>/);
  assert.match(diagram, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(diagram, /<(?:script|style|foreignObject|image|use|a|animate|set|feImage)\b/i);
  assert.doesNotMatch(diagram, /\bon\w+\s*=|\b(?:href|src|style)=|attacker\.example|javascript:|data:image/i);
  assert.match(createReportHtml(input), /Content-Security-Policy/);
});

test('missing or malformed SVG fails closed while the complete numerical report stays usable', () => {
  for (const svgMarkup of ['', '<svg><g></svg>', '<svg><path fill=red /></svg>', '<!DOCTYPE svg [<!ENTITY remote SYSTEM "https://attacker.example">]><svg>&remote;</svg>', '<svg></svg><script>alert(1)</script>']) {
    const html = createReportHtml({ ...reportFixture(), svgMarkup });
    assert.match(html, /未附场地图，或图形未通过静态 SVG 检查/);
    assert.doesNotMatch(diagramOf(html), /<svg\b|<script\b|attacker\.example/);
    assert.match(html, /<dd>3\.50<\/dd>/);
  }
});

test('fractional fixed offsets and rounded clock minutes do not depend on host timezone', () => {
  const input = reportFixture();
  input.scene.site.utcOffset = 5.75;
  input.hour = 13.999;
  assert.match(createReportHtml(input), /UTC\+05:45/);
  assert.match(createReportHtml(input), /图 1 · 当前视图快照，14:00/);
  input.scene.site.utcOffset = -3.5;
  assert.match(createReportHtml(input), /UTC−03:30/);
  input.scene.site.utcOffset = 5.751;
  assert.match(createReportHtml(input), /UTC\+5\.751 小时/);
  assert.match(createReportHtml(input), /不自动切换夏令时/);
});

test('zero daylight, zero people and empty scenarios remain explicit without invalid ratios', () => {
  const input = reportFixture();
  input.scene.site = { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' };
  input.scene.zones[0].people = 0;
  input.scene.zones[0].start = 1;
  input.scene.zones[0].end = 3;
  input.comparison = comparePlans(input.scene, { grid: false });
  let html = createReportHtml(input);

  assert.match(html, /基准直射人时为 0；相对减少比例不适用/);
  assert.match(rowContaining(html, '休憩长椅'), /<td class="numeric">0<\/td>/);
  assert.match(rowContaining(html, '休憩长椅'), /01:00–03:00/);
  assert.match(rowContaining(html, '等候区域'), />—<small>/);
  assert.doesNotMatch(rowContaining(html, '休憩长椅'), /遮蔽比例未变|显示精度内无变化/);
  assert.doesNotMatch(html, /NaN|Infinity|100\.00%/);

  input.scene.zones = [];
  input.scene.objects = [];
  input.comparison = comparePlans(input.scene, { grid: false });
  input.explanation = '';
  html = createReportHtml(input);
  assert.match(html, /未设置使用区域/);
  assert.match(html, /没有新增设施/);
  assert.match(html, /未提供自动布置说明/);
});

test('incomplete, duplicate, unknown or nonfinite result records cannot silently omit a group', () => {
  const corruptions = [
    input => { input.comparison = null; },
    input => { input.comparison.proposal.zones.pop(); },
    input => { input.comparison.baseline.zones[1] = { ...input.comparison.baseline.zones[0] }; },
    input => { input.comparison.proposal.zones[0].id = 'unknown-zone'; },
    input => { delete input.comparison.baseline.zones[0].shadeHours; },
    input => { input.comparison.proposal.zones[0].personHours = NaN; },
    input => { input.comparison.baseline.totalPersonHours = Infinity; },
    input => { input.comparison.proposal.stepMinutes = 0; },
    input => { input.scene.objects[1].transmission = 2; },
    input => { input.scene.zones[1].id = input.scene.zones[0].id; }
  ];
  for (const corrupt of corruptions) {
    const input = reportFixture();
    corrupt(input);
    const before = structuredClone(input);
    assert.throws(() => createReportHtml(input), TypeError);
    assert.deepEqual(input, before);
  }
});

test('occupancy sensitivity defaults to 25%, pairs layouts by ID and leaves inputs unchanged', () => {
  const input = reportFixture();
  const alternatives = reportAlternatives(input, { rest: 2, queue: 0 }, { rest: 1, queue: 1 }, true);
  const before = structuredClone({ input, alternatives });
  const html = createReportHtml({ ...input, alternatives });
  const sensitivity = sensitivitySectionOf(html);
  const restRow = rowContaining(sensitivity, '休憩长椅');
  const queueRow = rowContaining(sensitivity, '等候区域');

  assert.match(html, /03 \/ 人数敏感性/);
  assert.match(sensitivity, /上下浮动 25%/);
  assert.match(sensitivity, /只比较公平布局（fair）与总量布局（total）优化结果给出的两个固定布局/);
  assert.match(sensitivity, /各区域人数分别、独立地/);
  assert.match(sensitivity, /正差表示公平布局累计直射暴露较总量布局更多/);
  assert.match(sensitivity, /不是统计置信区间/);
  assert.match(sensitivity, /不重新运行优化/);
  assert.match(sensitivity, /公平 − 总量（fair − total）· 当前人数名义差<\/dt><dd>\+2\.000<\/dd>/);
  assert.match(sensitivity, /0\.000 至 \+4\.000/);
  assert.match(sensitivity, /范围触及 0/);
  assert.match(sensitivity, /可持平/);
  assert.doesNotMatch(sensitivity, /可能反转/);
  assert.match(restRow, /休憩长椅/);
  assert.match(restRow, /<td class="numeric">4<\/td>\s*<td class="numeric">3<\/td>\s*<td class="numeric">5<\/td>/);
  assert.match(restRow, /<td class="numeric">2\.000 h<\/td>\s*<td class="numeric">1\.000 h<\/td>/);
  assert.match(queueRow, /<td class="numeric">2<\/td>\s*<td class="numeric">1<\/td>\s*<td class="numeric">3<\/td>/);
  assert.match(queueRow, /<td class="numeric">0\.000 h<\/td>\s*<td class="numeric">1\.000 h<\/td>/);
  assert.deepEqual({ input, alternatives }, before);
  assert.equal(createReportHtml({ ...input, alternatives }), html);
  assert.doesNotMatch(html, /<script\b/i);
});

test('occupancy sensitivity reports strict sign crossings and zero-percent fixed counts', () => {
  const crossingInput = reportFixture();
  const crossingAlternatives = reportAlternatives(
    crossingInput,
    { rest: 0.5, queue: 0 },
    { rest: 0, queue: 1 }
  );
  const crossing = sensitivitySectionOf(createReportHtml({ ...crossingInput, alternatives: crossingAlternatives }));

  assert.match(crossing, /−1\.500 至 \+1\.500/);
  assert.match(crossing, /人·小时 \/ 分析日/);
  assert.match(crossing, /严格跨越 0/);
  assert.match(crossing, /可能反转/);

  const fixedInput = reportFixture();
  const fixedAlternatives = reportAlternatives(fixedInput, { rest: 2, queue: 0 }, { rest: 1, queue: 1 });
  fixedInput.objective = 'manual';
  const fixedHtml = createReportHtml({
    ...fixedInput,
    alternatives: fixedAlternatives,
    sensitivityPercentage: 0
  });
  const fixed = sensitivitySectionOf(fixedHtml);

  assert.match(fixed, /上下浮动 0%/);
  assert.match(rowContaining(fixed, '休憩长椅'), /<td class="numeric">4<\/td>\s*<td class="numeric">4<\/td>\s*<td class="numeric">4<\/td>/);
  assert.match(rowContaining(fixed, '等候区域'), /<td class="numeric">2<\/td>\s*<td class="numeric">2<\/td>\s*<td class="numeric">2<\/td>/);
  assert.match(fixed, /\+2\.000/);
  assert.match(fixedHtml, /手动方案：按当前布局评估，未指定自动优化目标/);
  assert.doesNotMatch(fixedHtml, /其他目标：manual/);
});

test('sensitivity section escapes dynamic labels and emits no executable markup', () => {
  const input = reportFixture();
  const attack = '</th><script>alert("x")</script>&';
  input.scene.zones[0].label = attack;
  const alternatives = reportAlternatives(input, { rest: 2, queue: 0 }, { rest: 1, queue: 1 });
  const html = createReportHtml({ ...input, alternatives });

  assert.ok(sensitivitySectionOf(html).includes('&lt;/th&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;'));
  assert.doesNotMatch(html, /<script\b|<img\b/i);
});

test('calendar report lists daily and per-zone results with stable optional numbering', () => {
  const input = reportFixture();
  const dates = ['2026-06-21', '2026-12-21'];
  const calendar = compareDates(input.scene, dates, { stepMinutes: 15, cellSize: 0.5 });
  calendar.entries[1].comparison.baseline.zones.reverse();
  const calendarBefore = structuredClone(calendar);
  const attack = '</th><script>alert("x")</script>&';
  input.scene.zones[0].label = attack;
  const sceneBefore = structuredClone(input.scene);
  const html = createReportHtml({ ...input, calendar });
  const section = calendarSectionOf(html);
  const firstComparison = calendar.entries[0].comparison;
  const dailyRows = section.match(/<caption>逐日直射日照人时[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
  const firstDayRow = rowContaining(dailyRows, dates[0]);
  const zoneRows = section.match(/<tr class="calendar-zone">[\s\S]*?<\/tr>/g) ?? [];
  const restRow = zoneRows.find(row => row.includes(dates[0]) && row.includes('rest'));

  assert.ok(section);
  assert.match(section, /各日仅替换分析日期/);
  assert.match(section, /场地几何、既有与新增设施布局、区域位置与人数及时段均固定/);
  assert.match(section, /固定民用时间偏移（UTC\+00:00）/);
  assert.match(section, /现状 \/ 基准/);
  assert.match(section, /当前布局/);
  assert.match(section, /减少量/);
  assert.match(section, /面积加权/);
  assert.match(section, /不外推全年或季节变化，也不据此推断舒适性/);
  assert.match(section, /2026-06-21/);
  assert.match(section, /2026-12-21/);
  assert.ok(firstDayRow.includes(firstComparison.baseline.totalPersonHours.toFixed(2)));
  assert.ok(firstDayRow.includes(firstComparison.proposal.totalPersonHours.toFixed(2)));
  assert.ok(firstDayRow.includes(firstComparison.avoidedPersonHours.toFixed(2)));
  assert.equal(zoneRows.length, dates.length * input.scene.zones.length);
  assert.ok(restRow);
  const baselineRest = firstComparison.baseline.zones.find(zone => zone.id === 'rest');
  const proposalRest = firstComparison.proposal.zones.find(zone => zone.id === 'rest');
  assert.ok(restRow.includes(`${baselineRest.scheduledHours.toFixed(2)} h`));
  assert.ok(restRow.includes(`${(baselineRest.shadeFraction * 100).toFixed(2)}%`));
  assert.ok(restRow.includes(`${baselineRest.exposureHours.toFixed(2)} h`));
  assert.ok(restRow.includes(`${proposalRest.scheduledHours.toFixed(2)} h`));
  assert.ok(restRow.includes(`${(proposalRest.shadeFraction * 100).toFixed(2)}%`));
  assert.ok(restRow.includes(`${proposalRest.exposureHours.toFixed(2)} h`));
  assert.ok(section.includes('&lt;/th&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;'));
  assert.doesNotMatch(html, /<script\b|<img\b/i);
  assert.deepEqual(calendar, calendarBefore);
  assert.deepEqual(input.scene, sceneBefore);

  assert.match(html, /03 \/ 跨日期对照/);
  assert.match(html, /04 \/ 当前干预/);
  assert.match(html, /05 \/ 计算依据/);
  assert.match(html, /06 \/ 可核查来源/);

  const alternatives = reportAlternatives(input, { rest: 2, queue: 0 }, { rest: 1, queue: 1 });
  const withSensitivity = createReportHtml({ ...input, alternatives, calendar });
  const sensitivityIndex = withSensitivity.indexOf('aria-labelledby="sensitivity-heading"');
  const calendarIndex = withSensitivity.indexOf('aria-labelledby="calendar-heading"');
  const facilitiesIndex = withSensitivity.indexOf('aria-labelledby="facilities-heading"');
  assert.ok(sensitivityIndex < calendarIndex && calendarIndex < facilitiesIndex);
  assert.match(withSensitivity, /03 \/ 人数敏感性/);
  assert.match(withSensitivity, /04 \/ 跨日期对照/);
  assert.match(withSensitivity, /05 \/ 当前干预/);
  assert.match(withSensitivity, /06 \/ 计算依据/);
  assert.match(withSensitivity, /07 \/ 可核查来源/);
});

test('calendar transmission assumptions vary by tree, qualify the date-only wording and escape tree IDs', () => {
  const input = reportFixture();
  const attack = 'tree-<script>alert("x")</script>&';
  Object.assign(input.scene.objects[0], { x: 10, z: 10, width: 4, depth: 4, height: 1 });
  input.scene.objects.push({
    id: attack, kind: 'tree', x: 20, z: 10, width: 4, depth: 4,
    height: 1, transmission: 0.4, added: true
  });
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 15, cellSize: 0.5 });
  const dates = ['2026-06-21', '2026-12-21'];
  const calendar = compareDates(input.scene, dates, {
    stepMinutes: 15, cellSize: 0.5,
    treeTransmissions: {
      [dates[0]]: { [attack]: 0.4, 'existing-tree': 0.25 },
      [dates[1]]: { [attack]: 1, 'existing-tree': 0 }
    }
  });
  const before = structuredClone({ input, calendar });

  const html = createReportHtml({ ...input, calendar });
  const section = calendarSectionOf(html);
  const transmissionTable = section.match(/<table class="compact-table">([\s\S]*?)<\/table>/)?.[1] ?? '';
  const escapedTreeId = 'tree-&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;';

  assert.match(section, /所选日期的日照差异（逐树有效直射透射率假设）/);
  assert.doesNotMatch(section, /各日仅替换分析日期/);
  assert.match(section, /现状基准仍移除全部新增设施/);
  assert.match(section, /现状基准与当前布局使用同日相同的有效直射透射率输入/);
  assert.match(transmissionTable, /<caption>逐日、逐树的有效直射透射率/);
  assert.match(transmissionTable, /existing-tree/);
  assert.ok(transmissionTable.includes(escapedTreeId));
  assert.match(transmissionTable, /2026-06-21/);
  assert.match(transmissionTable, /2026-12-21/);
  assert.match(transmissionTable, /25\.00%[\s\S]*40\.00%/);
  assert.match(transmissionTable, /0\.00%[\s\S]*100\.00%/);
  for (const detail of ['用户规划假设', '不是树种、月份或日期的预测', '不是实测', '不预测叶片季节变化或叶量', '不改变当前场景的日期设置', '不自动切换夏令时', '天气不在模型中']) {
    assert.ok(section.includes(detail), `missing calendar transmission limit: ${detail}`);
  }
  const dailyRows = section.match(/<caption>逐日直射日照人时[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
  for (const entry of calendar.entries) {
    const row = rowContaining(dailyRows, entry.date);
    for (const total of [entry.comparison.baseline.totalPersonHours, entry.comparison.proposal.totalPersonHours, entry.comparison.avoidedPersonHours]) {
      assert.ok(row.includes(`>${total.toFixed(2)}</td>`));
    }
  }
  assert.doesNotMatch(html, /<script\b/i);
  assert.deepEqual({ input, calendar }, before);
  assert.equal(createReportHtml({ ...input, calendar }), html);
});

test('older calendar entries fall back to each scene tree transmission', () => {
  const input = reportFixture();
  input.scene.objects.push({
    id: 'added-tree', kind: 'tree', x: 5, z: 20, width: 2, depth: 2,
    height: 3, transmission: 0.4, added: true
  });
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 15, cellSize: 0.5 });
  const calendar = reportCalendar(input, ['2026-06-21', '2026-12-21']);
  calendar.entries[1].treeTransmissions = { 'added-tree': 0.4, 'existing-tree': 0.15 };
  const before = structuredClone({ input, calendar });
  const section = calendarSectionOf(createReportHtml({ ...input, calendar }));
  const transmissionTable = section.match(/<table class="compact-table">([\s\S]*?)<\/table>/)?.[1] ?? '';

  assert.match(section, /各日仅替换分析日期/);
  assert.doesNotMatch(section, /所选日期的日照差异（逐树有效直射透射率假设）/);
  assert.equal((transmissionTable.match(/15\.00%/g) ?? []).length, 2);
  assert.equal((transmissionTable.match(/40\.00%/g) ?? []).length, 2);
  assert.match(transmissionTable, /未提供日历覆盖时沿用场景原值/);
  assert.deepEqual({ input, calendar }, before);
});

test('a calendar entry with no trees accepts only an empty transmission map', () => {
  const input = reportFixture();
  input.scene.objects = input.scene.objects.filter(object => object.kind !== 'tree');
  input.comparison = comparePlans(input.scene, { grid: false });
  const calendar = compareDates(input.scene, ['2026-06-21']);
  const section = calendarSectionOf(createReportHtml({ ...input, calendar }));

  assert.match(section, /场景没有树木/);
  assert.match(section, /各日仅替换分析日期/);
  calendar.entries[0].treeTransmissions = { 'new-sail': 0 };
  assert.throws(() => createReportHtml({ ...input, calendar }), /treeTransmissions 必须且只能包含场景中的树木 ID/);
});

test('calendar polar night marks shade ratios inapplicable when no daytime occupancy exists', () => {
  const input = reportFixture();
  input.scene.site = { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' };
  input.scene.zones.forEach(zone => { zone.start = 6; zone.end = 20; });
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 15, cellSize: 0.5 });
  const calendar = compareDates(input.scene, ['2026-12-21'], { stepMinutes: 15, cellSize: 0.5 });
  const section = calendarSectionOf(createReportHtml({ ...input, calendar }));
  const rows = section.match(/<tr class="calendar-zone">[\s\S]*?<\/tr>/g) ?? [];

  assert.equal(rows.length, input.scene.zones.length);
  for (const [index, row] of rows.entries()) {
    const baseline = calendar.entries[0].comparison.baseline.zones[index];
    const proposal = calendar.entries[0].comparison.proposal.zones[index];
    assert.equal(baseline.scheduledHours, 0);
    assert.equal(proposal.scheduledHours, 0);
    assert.match(row, /0\.00 h/);
    assert.equal((row.match(/—<small>无日间占用<\/small>/g) ?? []).length, 2);
    assert.doesNotMatch(row, /0\.00%/);
  }
  assert.match(section, /遮蔽率不适用/);
});

test('calendar transmission maps reject missing, extra, non-tree and invalid values without mutation', () => {
  const input = reportFixture();
  const corruptions = [
    { pattern: /treeTransmissions 必须且只能包含场景中的树木 ID/, value: {} },
    { pattern: /treeTransmissions 必须且只能包含场景中的树木 ID/, value: { 'existing-tree': 0.2, 'new-sail': 0.3 } },
    { pattern: /treeTransmissions 必须且只能包含场景中的树木 ID/, value: { 'existing-tree': 0.2, unknown: 0.3 } },
    { pattern: /treeTransmissions 必须且只能包含场景中的树木 ID/, value: { 'new-sail': 0.2 } },
    { pattern: /treeTransmissions 必须且只能包含场景中的树木 ID/, value: { 'existing-tree': 0.2, rest: 0.3 } },
    { pattern: /treeTransmissions 必须是对象/, value: null },
    { pattern: /treeTransmissions 必须是对象/, value: undefined },
    { pattern: /treeTransmissions 必须是对象/, value: [] },
    { pattern: /treeTransmissions\.existing-tree/, value: { 'existing-tree': -0.01 } },
    { pattern: /treeTransmissions\.existing-tree/, value: { 'existing-tree': 1.01 } },
    { pattern: /treeTransmissions\.existing-tree/, value: { 'existing-tree': NaN } },
    { pattern: /treeTransmissions\.existing-tree/, value: { 'existing-tree': Infinity } },
    { pattern: /treeTransmissions\.existing-tree/, value: { 'existing-tree': '0.2' } },
    { pattern: /treeTransmissions\.existing-tree/, value: { 'existing-tree': undefined } }
  ];

  for (const { pattern, value } of corruptions) {
    const calendar = reportCalendar(input);
    calendar.entries[0].treeTransmissions = value;
    const before = structuredClone(calendar);
    assert.throws(() => createReportHtml({ ...input, calendar }), pattern);
    assert.deepEqual(calendar, before);
  }
});

test('calendar report rejects invalid dates, counts, comparisons and zone metrics', () => {
  const input = reportFixture();
  const corruptions = [
    { pattern: /calendar\.entries 数量/, mutate: calendar => { calendar.entries = []; } },
    { pattern: /calendar\.entries 数量/, mutate: calendar => { calendar.entries = Array(13).fill(calendar.entries[0]); } },
    { pattern: /calendar\.entries 必须/, mutate: calendar => { calendar.entries = {}; } },
    { pattern: /entries\[0\]\.date 必须是有效/, mutate: calendar => { calendar.entries[0].date = '2026-02-30'; } },
    { pattern: /entries\[1\]\.date 不能重复/, mutate: calendar => { calendar.entries.push(structuredClone(calendar.entries[0])); } },
    { pattern: /entries\[0\]\.comparison\.baseline\.zones/, mutate: calendar => { calendar.entries[0].comparison.baseline.zones.pop(); } },
    { pattern: /zones\[0\]\.id 必须/, mutate: calendar => { calendar.entries[0].comparison.proposal.zones[0].id = 'unknown-zone'; } },
    { pattern: /zones\[1\]\.id 必须/, mutate: calendar => { calendar.entries[0].comparison.baseline.zones[1].id = calendar.entries[0].comparison.baseline.zones[0].id; } },
    { pattern: /baseline\.totalPersonHours/, mutate: calendar => { calendar.entries[0].comparison.baseline.totalPersonHours = -1; } },
    { pattern: /proposal\.zones\[0\]\.exposureHours/, mutate: calendar => { calendar.entries[0].comparison.proposal.zones[0].exposureHours = Infinity; } },
    { pattern: /avoidedPersonHours/, mutate: calendar => { calendar.entries[0].comparison.avoidedPersonHours = NaN; } },
    { pattern: /calendar\.cellSize/, mutate: calendar => { calendar.cellSize = 0; } },
    { pattern: /采样设置必须与 calendar 一致/, mutate: calendar => { calendar.entries[0].comparison.baseline.stepMinutes += 1; } }
  ];

  for (const { mutate, pattern } of corruptions) {
    const calendar = reportCalendar(input);
    mutate(calendar);
    assert.throws(() => createReportHtml({ ...input, calendar }), pattern);
  }
});

test('resolution report records fixed-layout sampling sensitivity, changed weakest group and escaped labels', () => {
  const scene = cloneScene(sampleScene);
  const fair = optimizePlan(scene, { count: 2, kind: 'sail', objective: 'fair' });
  scene.objects = fair.objects;
  const comparison = comparePlans(scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  const resolution = compareResolutions(scene);
  const attack = '</th><script>alert("x")</script>&';
  scene.zones.find(zone => zone.id === 'older-rest').label = attack;

  const html = createReportHtml({
    scene,
    comparison,
    hour: 12,
    objective: 'fair',
    explanation: fair.explanation,
    resolution
  });
  const section = resolutionSectionOf(html);

  assert.ok(section);
  assert.match(section, /空间采样敏感性核对/);
  assert.match(section, /2\.00 m/);
  assert.match(section, /1\.00 m/);
  assert.match(section, /0\.50 m/);
  assert.match(section, /bus-queue/);
  assert.ok(section.includes('&lt;\/th&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;\/script&gt;&amp;'));
  assert.match(section, /固定布局/);
  assert.match(section, /不重新优化/);
  assert.match(section, /不是真值、误差界或置信区间/);
  assert.match(section, /格网起算相位敏感性/);
  assert.match(section, /0、0\.25、0\.5、0\.75 米偏移/);
  assert.match(section, /16 组预设相位/);
  assert.match(section, /不是概率样本/);
  assert.match(section, /虚构小院/);
  assert.doesNotMatch(section, /<script\b/i);

  const summaryRows = section.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
  const twoMetre = rowContaining(summaryRows, '2.00 m');
  const halfMetre = rowContaining(summaryRows, '0.50 m');
  assert.match(twoMetre, /公交候车（bus-queue）/);
  assert.ok(halfMetre.includes(`${attack.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')}（older-rest）`));
});

test('temporal sensitivity report is optional, fixed-layout, and validates all five samples', () => {
  const input = reportFixture();
  const ordinary = createReportHtml(input);
  assert.equal(temporalSensitivitySectionOf(ordinary), '');

  const temporalSensitivity = compareTemporalSensitivity(input.scene);
  const html = createReportHtml({ ...input, temporalSensitivity });
  const section = temporalSensitivitySectionOf(html);
  assert.match(section, /时间步长敏感性核对/);
  assert.match(section, /30\.00 分钟[\s\S]*?15\.00 分钟[\s\S]*?10\.00 分钟[\s\S]*?5\.00 分钟[\s\S]*?1\.00 分钟/);
  assert.match(section, /休憩长椅/);
  assert.match(section, /不重新优化/);
  assert.match(section, /不是误差界/);
  assert.doesNotMatch(html, /<script\b/i);

  const invalidCases = [
    { pattern: /temporalSensitivity\.cellSize 必须为 2 米/, mutate: value => { value.cellSize = 1; } },
    { pattern: /temporalSensitivity\.entries 数量必须恰为 5 个/, mutate: value => { value.entries.pop(); } },
    { pattern: /stepMinutes 必须依序为 30、15、10、5、1 分钟/, mutate: value => { value.entries[1].stepMinutes = 20; } },
    { pattern: /temporalSensitivity\.entries\[2\]\.comparison\.proposal 的采样设置/, mutate: value => { value.entries[2].comparison.proposal.cellSize = 1; } },
    { pattern: /zones 必须完整覆盖全部区域/, mutate: value => { value.entries[3].comparison.proposal.zones.pop(); } }
  ];
  for (const { pattern, mutate } of invalidCases) {
    const candidate = structuredClone(temporalSensitivity);
    mutate(candidate);
    assert.throws(() => createReportHtml({ ...input, temporalSensitivity: candidate }), pattern);
  }
});

test('temporal sensitivity report calls out a short daylight window missed by 30-minute samples', () => {
  const input = reportFixture();
  input.scene.site = { latitude: 66.503, longitude: 25.73, utcOffset: 2, date: '2026-12-21' };
  input.scene.objects = [];
  input.scene.zones = [{ ...input.scene.zones[0], id: 'winter-rest', label: '冬季活动', x: 10, z: 10,
    width: 4, depth: 4, people: 20, start: 11.5, end: 12 }];
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  const temporalSensitivity = compareTemporalSensitivity(input.scene);
  const section = temporalSensitivitySectionOf(createReportHtml({ ...input, temporalSensitivity }));
  assert.match(section, /30 分钟为 0 小时/);
  assert.match(section, /较细步长最多显示/);
  assert.match(section, /可能漏掉短时日照/);
  assert.match(section, /不会替换主分析/);
});

test('optimizer placement sensitivity is optional and reports both objectives with escaped group data', () => {
  const input = reportFixture();
  const attack = '</th><script>alert("x")</script>&';
  input.scene.zones[0].label = attack;
  const ordinary = createReportHtml(input);
  assert.equal(optimizerSensitivitySectionOf(ordinary), '');

  const optimizerSensitivity = compareOptimizerSensitivity(input.scene, { count: 1, kind: 'sail' });
  const placementAttack = '</td><script>alert("placement")</script>&';
  for (const entry of optimizerSensitivity.entries) {
    for (const result of Object.values(entry.objectives)) {
      for (const object of result.objects) object.id = placementAttack;
    }
  }
  for (const evaluation of optimizerSensitivity.crossEvaluations) {
    for (const object of evaluation.objects) object.id = placementAttack;
  }
  const html = createReportHtml({ ...input, optimizerSensitivity });
  const section = optimizerSensitivitySectionOf(html);

  assert.match(section, /摆位敏感性核对/);
  assert.match(section, /公平目标（fair）/);
  assert.match(section, /总量目标（total）/);
  assert.match(section, /30 分钟/);
  assert.match(section, /5 分钟/);
  assert.equal((section.match(/class="optimizer-cross-evaluation"/g) ?? []).length, 8);
  assert.match(section, /30 → 30 分钟/);
  assert.match(section, /30 → 5 分钟/);
  assert.match(section, /5 → 30 分钟/);
  assert.match(section, /5 → 5 分钟/);
  assert.match(section, /等候区域/);
  assert.ok(section.includes('&lt;\/th&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;\/script&gt;&amp;'));
  assert.ok(section.includes('&lt;/td&gt;&lt;script&gt;alert(&quot;placement&quot;)&lt;/script&gt;&amp;'));
  assert.match(section, /有限候选贪心启发式/);
  assert.match(section, /5 分钟采样不是真值，也不是更准确的依据/);
  assert.match(section, /不给出误差界或置信区间/);
  assert.match(section, /不证明候选空间或连续空间中的全局最优/);
  assert.doesNotMatch(section, /<script\b/i);
});

test('optimizer placement report names the groups at the first fairness-rank difference', () => {
  const input = reportFixture();
  input.scene = structuredClone(sampleScene);
  const attack = '</td><script>alert("rank")</script>&';
  input.scene.zones.forEach(zone => { zone.label = attack; });
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  const optimizerSensitivity = compareOptimizerSensitivity(input.scene, { count: 1, kind: 'sail' });
  const section = optimizerSensitivitySectionOf(createReportHtml({ ...input, optimizerSensitivity }));
  const crossRows = section.match(/<tr class="optimizer-cross-evaluation">[\s\S]*?<\/tr>/g) ?? [];
  const rankDifference = crossRows.find(row => row.includes('公平目标（fair）') && row.includes(' ↔ 同位 '));

  assert.ok(rankDifference, 'a changed fair rank should identify both groups in that position');
  assert.match(rankDifference, /第 \d+ 位(?:更高|更低)（[^<>]+ ↔ 同位 [^<>]+）/);
  assert.doesNotMatch(rankDifference, /<script\b/i);
  assert.ok(rankDifference.includes('&lt;\/td&gt;&lt;script&gt;alert(&quot;rank&quot;)&lt;\/script&gt;&amp;'));
});

test('optimizer placement sensitivity rejects incomplete, duplicated, mismatched, and non-finite data', () => {
  const input = reportFixture();
  const optimizerSensitivity = compareOptimizerSensitivity(input.scene, { count: 1, kind: 'sail' });
  const corruptions = [
    { pattern: /stepMinutes 必须依序为 30、5 分钟/, mutate: value => { value.stepMinutes = [30, 30]; } },
    { pattern: /entries 必须恰有 2 个设计步长/, mutate: value => { value.entries.pop(); } },
    { pattern: /stepMinutes 必须依序唯一地为 30、5 分钟/, mutate: value => { value.entries[1].stepMinutes = 30; } },
    { pattern: /objectives 必须恰含 fair、total/, mutate: value => { delete value.entries[0].objectives.fair; } },
    { pattern: /必须使用 30 分钟和 2 米采样/, mutate: value => { value.entries[0].objectives.fair.comparison.proposal.cellSize = 1; } },
    { pattern: /必须包含符合场景的 2 米格网数据/, mutate: value => {
      value.entries[1].objectives.total.comparison.baseline.grid = null;
    } },
    { pattern: /grid 必须为 null/, mutate: value => {
      value.crossEvaluations[1].comparison.proposal.grid = structuredClone(
        value.entries[0].objectives.fair.comparison.proposal.grid
      );
    } },
    { pattern: /comparison\.proposal\.grid\.values\[0\]/, mutate: value => {
      value.crossEvaluations[0].comparison.proposal.grid = {
        cols: 15, rows: 12, cellSize: 2, values: Array(180).fill(Infinity)
      };
    } },
    { pattern: /zones\[1\]\.id 必须与场景区域一一对应且唯一/, mutate: value => {
      value.entries[0].objectives.fair.comparison.proposal.zones[1].id = 'rest';
    } },
    { pattern: /proposal\.zones\[0\]\.personHours/, mutate: value => {
      value.entries[1].objectives.total.comparison.proposal.zones[0].personHours = Infinity;
    } },
    { pattern: /crossEvaluations 必须完整覆盖 8 种/, mutate: value => { value.crossEvaluations.pop(); } },
    { pattern: /重复覆盖交叉评估组合/, mutate: value => {
      value.crossEvaluations[1].evaluationStepMinutes = value.crossEvaluations[0].evaluationStepMinutes;
    } },
    { pattern: /设计\/评估步长无效/, mutate: value => { value.crossEvaluations[0].evaluationStepMinutes = 15; } },
    { pattern: /objects 必须对应指定设计步长的摆位/, mutate: value => {
      value.crossEvaluations[0].objects[0].id = 'different-placement';
    } },
    { pattern: /comparison 必须与相同步长设计结果一致/, mutate: value => {
      value.crossEvaluations[0].comparison.proposal.totalPersonHours += 1;
    } },
    { pattern: /placementsChanged\.fair 与两种设计步长的摆位不一致/, mutate: value => {
      value.placementsChanged.fair = !value.placementsChanged.fair;
    } },
    { pattern: /totalRegretPersonHours 与交叉评估结果不一致/, mutate: value => {
      value.crossEvaluations.find(row => row.objective === 'total').totalRegretPersonHours += 1;
    } }
  ];

  for (const { mutate, pattern } of corruptions) {
    const candidate = structuredClone(optimizerSensitivity);
    mutate(candidate);
    assert.throws(() => createReportHtml({ ...input, optimizerSensitivity: candidate }), pattern);
  }
});

test('resolution report marks shade fractions and weakest group inapplicable during polar night', () => {
  const input = reportFixture();
  input.scene.site = { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' };
  input.scene.zones.forEach(zone => { zone.start = 6; zone.end = 20; });
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  const resolution = compareResolutions(input.scene);
  const section = resolutionSectionOf(createReportHtml({ ...input, resolution }));
  const rows = section.match(/<tr class="resolution-group">[\s\S]*?<\/tr>/g) ?? [];

  assert.equal(rows.length, input.scene.zones.length);
  for (const row of rows) {
    assert.equal((row.match(/<td class="numeric">—<\/td>/g) ?? []).length, 3);
    assert.doesNotMatch(row, /0\.00%/);
  }
  assert.equal((section.match(/<td>—<\/td>/g) ?? []).length, 3);
  assert.match(section, /“—”表示无日间占用/);
});

test('resolution report rejects invalid entry counts, IDs, size order and sampling mismatches', () => {
  const input = reportFixture();
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  const corruptions = [
    { pattern: /resolution\.entries 数量必须恰为 3 个/, mutate: value => { value.entries.pop(); } },
    { pattern: /resolution\.stepMinutes 必须为 30 分钟/, mutate: value => { value.stepMinutes = 15; } },
    { pattern: /cellSize 必须依序为 2、1、0\.5 米/, mutate: value => { [value.entries[0], value.entries[1]] = [value.entries[1], value.entries[0]]; } },
    { pattern: /cellSize 必须依序为 2、1、0\.5 米/, mutate: value => { value.entries[1].cellSize = 2; } },
    { pattern: /zones 必须完整覆盖全部区域/, mutate: value => { value.entries[0].comparison.proposal.zones.pop(); } },
    { pattern: /zones\[1\]\.id 必须与场景区域一一对应且唯一/, mutate: value => {
      value.entries[0].comparison.baseline.zones[1].id = value.entries[0].comparison.baseline.zones[0].id;
    } },
    { pattern: /zones\[0\]\.id 必须与场景区域一一对应且唯一/, mutate: value => {
      value.entries[0].comparison.proposal.zones[0].id = 'unknown-zone';
    } },
    { pattern: /resolution\.stepMinutes/, mutate: value => { value.stepMinutes = 0; } },
    { pattern: /采样设置必须与 calendar 一致/, mutate: value => { value.entries[2].comparison.proposal.cellSize = 1; } },
    { pattern: /采样设置必须与 calendar 一致/, mutate: value => { value.entries[1].comparison.baseline.stepMinutes = 15; } }
  ];

  for (const { mutate, pattern } of corruptions) {
    const resolution = resolutionFixture(input.scene);
    mutate(resolution);
    assert.throws(() => createReportHtml({ ...input, resolution }), pattern);
  }
});

test('phase report validates its lattice, per-zone ranges, and floor counts', () => {
  const input = reportFixture();
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  const resolution = compareResolutions(input.scene, { minimumShadeFraction: 0.05 });
  const valid = createReportHtml({ ...input, resolution });
  const section = resolutionSectionOf(valid);
  assert.match(section, /达到底线的相位/);
  assert.match(section, /所有有效组同时达到底线的相位为/);
  assert.match(section, /\/ 16/);

  const corruptions = [
    { pattern: /相位核对必须使用 1 米/, mutate: value => { value.phaseCheck.cellSize = 2; } },
    { pattern: /phaseValues 必须依序/, mutate: value => { value.phaseCheck.phaseValues[1] = 0.5; } },
    { pattern: /恰有 16 组结果/, mutate: value => { value.phaseCheck.phases.pop(); } },
    { pattern: /相位顺序无效/, mutate: value => { value.phaseCheck.phases[0].phaseXFraction = 0.25; } },
    { pattern: /与 16 组相位结果不一致/, mutate: value => {
      const range = value.phaseCheck.zoneRanges[0];
      range.maxShadeFraction = range.maxShadeFraction === 0 ? 1 : 0;
    } },
    { pattern: /相位计数与逐组结果不一致/, mutate: value => {
      const range = value.phaseCheck.zoneRanges[0];
      range.phasesMeetingFloor = range.phasesMeetingFloor === 16 ? 0 : 16;
    } }
  ];
  for (const { mutate, pattern } of corruptions) {
    const candidate = structuredClone(resolution);
    mutate(candidate);
    assert.throws(() => createReportHtml({ ...input, resolution: candidate }), pattern);
  }
});

test('report records a feasible user shade floor and its group results', () => {
  const scene = cloneScene(sampleScene);
  const floorCheck = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: 0.05, count: 2, kind: 'sail'
  });
  assert.equal(floorCheck.status, 'feasible');
  scene.objects = floorCheck.objects;
  const comparison = comparePlans(scene, { stepMinutes: 30, cellSize: 2, grid: false });
  const resolution = compareResolutions(scene, { minimumShadeFraction: floorCheck.minimumShadeFraction });
  const html = createReportHtml({
    scene, comparison, hour: 12, objective: 'floor', explanation: floorCheck.explanation,
    floorCheck, resolution
  });
  const section = html.match(/<section aria-labelledby="floor-check-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';

  assert.ok(section);
  assert.match(section, /用户设定的有效活动组遮蔽下限为 5\.00%/);
  assert.match(section, /找到的达标候选布局减少 47\.67 人时/);
  assert.match(section, /公交候车/);
  assert.match(section, /6\.30%/);
  assert.match(html, /先设遮蔽下限/);
  assert.doesNotMatch(section, /未达标、未应用/);
  const resolutionSection = resolutionSectionOf(html);
  assert.match(resolutionSection, /距底线/);
  assert.match(resolutionSection, /固定布局在 2、1、0\.5 米采样下均达到 5\.00% 底线/);
  assert.match(resolutionSection, /\+1\.30 个百分点/);
});

test('report distinguishes an infeasible floor from the unchanged current proposal', () => {
  const scene = cloneScene(sampleScene);
  const currentComparison = comparePlans(scene, { stepMinutes: 30, cellSize: 2, grid: false });
  const floorCheck = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: 1, count: 2, kind: 'sail'
  });
  assert.equal(floorCheck.status, 'infeasible');
  const html = createReportHtml({
    scene, comparison: currentComparison, hour: 12, objective: 'manual', floorCheck
  });
  const section = html.match(/<section aria-labelledby="floor-check-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';

  assert.match(html, /<dd>141\.73<\/dd>/);
  assert.match(section, /用户设定的有效活动组遮蔽下限为 100\.00%/);
  assert.match(section, /当前离散候选搜索中的最高可达最低组遮蔽比例：7\.13%/);
  assert.match(section, /仅供诊断、未应用的最高可达布局减少 32\.97 人时/);
  assert.match(section, /不证明连续空间全局最优/);
});

test('report exposes a small fine-resolution floor miss for the unchanged applied layout', () => {
  const scene = cloneScene(sampleScene);
  scene.zones.forEach(zone => { zone.width *= 0.75; zone.depth *= 0.75; });
  const floorCheck = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: 0.05, count: 2, kind: 'sail'
  });
  assert.equal(floorCheck.status, 'feasible');
  scene.objects = floorCheck.objects;
  const comparison = comparePlans(scene, { stepMinutes: 30, cellSize: 2, grid: false });
  const resolution = compareResolutions(scene, { minimumShadeFraction: floorCheck.minimumShadeFraction });
  const html = createReportHtml({
    scene, comparison, hour: 12, objective: 'floor', explanation: floorCheck.explanation,
    floorCheck, resolution
  });
  const section = resolutionSectionOf(html);

  assert.match(section, /细采样下未全部达到 5\.00% 底线/);
  assert.match(section, /公交候车（1\.00 m：−0\.41 个百分点）/);
  assert.match(section, /距底线/);
});

test('report preserves all occupancy-window choices including worse and unchanged windows', () => {
  const input = reportOccupancyWindow();
  assert.equal(input.occupancyWindow.status, 'ready');
  const html = createReportHtml({ ...input, occupancyWindow: input.occupancyWindow });
  const section = html.match(/<section aria-labelledby="occupancy-window-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';

  assert.ok(section);
  assert.match(section, /儿童游戏 · 等时窗口的直射人时/);
  assert.match(section, /12:00–16:00/);
  assert.match(section, /13:30–17:30/);
  assert.match(section, /多 /);
  assert.match(section, /与当前相同/);
  assert.doesNotMatch(section, /<button|<script|href=/i);
});

test('report keeps a small real occupancy-window change distinct from a tie', () => {
  const input = reportOccupancyWindow();
  const tiny = structuredClone(input.occupancyWindow);
  const choice = tiny.choices.find(candidate => candidate.shiftHours === -1.5);
  const proposalPersonHours = tiny.current.proposalPersonHours + 0.004;
  choice.proposalPersonHours = proposalPersonHours;
  choice.proposalShadeFraction = 1 - proposalPersonHours / (tiny.current.scheduledHours * input.scene.zones[1].people);
  choice.proposalChangePersonHours = 0.004;
  choice.avoidedPersonHours = choice.baselinePersonHours - proposalPersonHours;
  const html = createReportHtml({ ...input, occupancyWindow: tiny });
  const section = html.match(/<section aria-labelledby="occupancy-window-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';

  assert.match(section, /多 &lt;0\.01 人时|多 &lt;0\.01/);
});

test('report accepts arbitrary current clock boundaries while candidates retain half-hour offsets', () => {
  const input = reportOccupancyWindow();
  const zone = input.scene.zones.find(item => item.id === 'child-play');
  zone.start = 12.17;
  zone.end = 12.92;
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  input.occupancyWindow = compareOccupancyWindows(input.scene, { zoneId: zone.id, maxShiftHours: 1.5 });

  const html = createReportHtml({ ...input, occupancyWindow: input.occupancyWindow });
  const section = html.match(/<section aria-labelledby="occupancy-window-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';
  assert.match(section, /当前 12:10–12:55/);
  assert.match(section, /13:40–14:25/);

  const invalidOffset = structuredClone(input.occupancyWindow);
  const choice = invalidOffset.choices[0];
  choice.shiftHours = -1.4;
  choice.start = zone.start + choice.shiftHours;
  choice.end = zone.end + choice.shiftHours;
  assert.throws(() => createReportHtml({ ...input, occupancyWindow: invalidOffset }), /shiftHours 与时段不一致/);
});

test('report records an out-of-day current window when no eligible alternative exists', () => {
  const input = reportOccupancyWindow();
  const zone = input.scene.zones.find(item => item.id === 'child-play');
  zone.start = 3;
  zone.end = 21;
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  input.occupancyWindow = compareOccupancyWindows(input.scene, { zoneId: zone.id, maxShiftHours: 1.5 });
  assert.equal(input.occupancyWindow.status, 'no-equivalent-window');

  const html = createReportHtml({ ...input, occupancyWindow: input.occupancyWindow });
  const section = html.match(/<section aria-labelledby="occupancy-window-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';
  assert.match(section, /当前 03:00–21:00/);
  assert.match(section, /没有保持相同日间占用时长的候选窗口/);
  assert.doesNotMatch(section, /<table/);
});

test('report preserves the current row when availability has no movable alternatives', () => {
  const scene = cloneScene(sampleScene);
  scene.objects = optimizePlan(scene, { count: 2, kind: 'sail', objective: 'fair' }).objects;
  const comparison = comparePlans(scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  const occupancyWindow = compareAvailableOccupancyWindows(scene, {
    zoneId: 'child-play', maxShiftHours: 0.5, availabilityStart: 6, availabilityEnd: 10
  });
  assert.equal(occupancyWindow.status, 'no-equivalent-window');
  assert.equal(occupancyWindow.choices.length, 1);
  assert.equal(occupancyWindow.choices[0].shiftHours, 0);
  const html = createReportHtml({ scene, comparison, occupancyWindow });
  const section = html.match(/<section aria-labelledby="occupancy-window-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';

  assert.match(section, /可安排 06:00–10:00/);
  assert.match(section, /可安排时段内没有等日间占用候选/);
  assert.equal((section.match(/<th scope="row">当前 12:00–16:00<\/th>/g) ?? []).length, 1);
});

test('report records selected discrete start times and escapes their rendering', () => {
  const scene = cloneScene(sampleScene);
  scene.objects = optimizePlan(scene, { count: 2, kind: 'sail', objective: 'fair' }).objects;
  const comparison = comparePlans(scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  const occupancyWindow = compareAvailableOccupancyWindows(scene, {
    zoneId: 'child-play', maxShiftHours: 1.5, availabilityStart: 10, availabilityEnd: 18,
    allowedStarts: [13, 10.5]
  });
  const html = createReportHtml({ scene, comparison, occupancyWindow });
  const section = html.match(/<section aria-labelledby="occupancy-window-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';

  assert.match(section, /指定开始 10:30、13:00/);
  assert.match(section, /10:30–14:30/);
  assert.match(section, /13:00–17:00/);
  assert.doesNotMatch(section, /12:30–16:30/);
  assert.throws(() => createReportHtml({
    scene, comparison, occupancyWindow: { ...occupancyWindow, allowedStarts: [10.5, , 13] }
  }), /occupancyWindow.allowedStarts/);
});

test('report marks occupancy-window date previews as read-only and escapes labels', () => {
  const input = reportOccupancyWindow();
  input.scene.zones.find(zone => zone.id === 'child-play').label = '<img src=x onerror=alert(1)>';
  const html = createReportHtml({ ...input, occupancyWindow: input.occupancyWindow, occupancyWindowPreviewOnly: true });
  const section = html.match(/<section aria-labelledby="occupancy-window-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';

  assert.match(section, /只读日期预览/);
  assert.match(section, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(section, /<img|<button|<script/i);
});

test('report preserves non-ready occupancy-window statuses without candidate rows', () => {
  const input = reportOccupancyWindow();
  input.scene.zones.find(zone => zone.id === 'child-play').people = 0;
  input.comparison = comparePlans(input.scene, { grid: false, stepMinutes: 30, cellSize: 2 });
  input.occupancyWindow = compareOccupancyWindows(input.scene, { zoneId: 'child-play', maxShiftHours: 1.5 });
  assert.equal(input.occupancyWindow.status, 'inactive-zone');
  const html = createReportHtml({ ...input, occupancyWindow: input.occupancyWindow });
  const section = html.match(/<section aria-labelledby="occupancy-window-heading">([\s\S]*?)<\/section>/)?.[1] ?? '';

  assert.match(section, /人数假设为零/);
  assert.doesNotMatch(section, /<table/);
});

test('report rejects unknown groups, repeated candidates, and inconsistent person-hours', () => {
  const input = reportOccupancyWindow();
  const unknown = structuredClone(input.occupancyWindow);
  unknown.zoneId = 'not-in-scene';
  assert.throws(() => createReportHtml({ ...input, occupancyWindow: unknown }), /zoneId 必须引用场景/);

  const duplicate = structuredClone(input.occupancyWindow);
  duplicate.choices.push({ ...duplicate.choices[0], start: duplicate.choices[0].start });
  assert.throws(() => createReportHtml({ ...input, occupancyWindow: duplicate }), /start 重复/);

  const inconsistent = structuredClone(input.occupancyWindow);
  inconsistent.choices[0].proposalPersonHours += 1;
  assert.throws(() => createReportHtml({ ...input, occupancyWindow: inconsistent }), /proposalPersonHours 与人数/);
});
