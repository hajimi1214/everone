import assert from 'node:assert/strict';
import test from 'node:test';
import {createFullProject} from '../public/floatkeeper/full-project.mjs';
import {createCandidateReview, createFullReview, createRevisionRecord, verifyRevisionRecord} from '../public/floatkeeper/full-review.mjs';
import {compareWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {parseWholeWif, replaceLiftplan, replaceTieupAction, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

function makeWif({threading = [[1], [2], [1], [2]], actions = [[1], [2], [1], [2]],
  shafts = 2, tieup = [[1], [2]], risingShed = true, mode = 'tieup'} = {}) {
  const treadlingEnabled = mode !== 'liftplan';
  const liftplanEnabled = mode !== 'tieup';
  const enabled = ['WEAVING', 'WARP', 'WEFT', 'THREADING', 'TEXT', 'NOTES'];
  if (treadlingEnabled) enabled.push('TIEUP', 'TREADLING');
  if (liftplanEnabled) enabled.push('LIFTPLAN');
  const entries = selections => selections.map((selection, index) => (index + 1) + '='
    + (selection.length ? selection.join(',') : '0')).join('\n');
  const liftplan = mode === 'both'
    ? actions.map(selection => [...new Set(selection.flatMap(treadle => tieup[treadle - 1]))]) : actions;
  const sections = [
    ['WIF', 'Version=1.1\nSource Program=PRIVATE_PROGRAM'],
    ['CONTENTS', enabled.map(section => section + '=yes').join('\n')],
    ['WEAVING', 'Shafts=' + shafts + '\nTreadles=' + (treadlingEnabled ? tieup.length : 0)
      + '\nRising Shed=' + (risingShed ? 'yes' : 'no')],
    ['WARP', 'Threads=' + threading.length],
    ['WEFT', 'Threads=' + actions.length],
    ['THREADING', entries(threading)],
    ['TIEUP', entries(tieup)],
    ['TREADLING', entries(actions)],
    ['LIFTPLAN', entries(liftplan)],
    ['TEXT', 'Title=PRIVATE_TITLE\nAuthor=PRIVATE_AUTHOR\nPath=C:\\private\\secret.wif'],
    ['NOTES', '1=PRIVATE_NOTES <script>alert(1)</script>'],
  ].filter(([section]) => section === 'WIF' || section === 'CONTENTS' || enabled.includes(section));
  return sections.map(([section, content]) => '[' + section + ']\n' + content).join('\n') + '\n';
}

function makeProject(originalSource, source = originalSource, settings = {}) {
  return createFullProject({source, originalSource, limit: 2, startPick: 0,
    endPick: parseWholeWif(source).rows - 1, maxChanges: 8, lockedPicks: [], ...settings});
}

function drawdown(source) {
  const {columns, rows, cells} = parseWholeWif(source);
  return {columns, rows, cells};
}

test('累计两次采用相对原稿列全，并在撤回后排除已恢复的变化', () => {
  const originalSource = makeWif({threading: [[1], [1], [2], [1], [2], [2]],
    actions: [[1], [2], [1], [2], [1, 2]]});
  const firstActions = parseWholeWif(originalSource).treadling;
  firstActions[3] = [1];
  const firstSource = replaceTreadling(originalSource, firstActions);
  const secondActions = parseWholeWif(firstSource).treadling;
  secondActions[1] = [2, 1];
  const secondSource = replaceTreadling(firstSource, secondActions);
  const project = makeProject(originalSource, secondSource,
    {lockedPicks: [3, 0], startPick: 4, endPick: 4, maxChanges: 0});
  const snapshot = structuredClone(project);
  Object.freeze(project.lockedPicks);
  Object.freeze(project);
  const review = createFullReview(project, '累计修订');
  assert.deepEqual(review.rows, [
    {pick: 2, before: [2], after: [1, 2], changedCells: 3, changedEnds: [[1, 2], [4, 4]], protected: false},
    {pick: 4, before: [2], after: [1], changedCells: 6, changedEnds: [[1, 6]], protected: true},
  ]);
  const {floatChanges, ...wholeComparison} = review.comparison;
  assert.ok(floatChanges);
  assert.deepEqual(wholeComparison, compareWholeDraft(drawdown(originalSource), drawdown(secondSource), 2, {includeChangedRows: true}));
  assert.equal(review.comparison.changedCellCount, 9);
  assert.equal(review.comparison.changedRowCount, 2);
  assert.equal(review.comparison.periodic, false);
  assert.deepEqual(review.lockedPicks, [0, 3]);
  assert.equal(review.columns, 6);
  assert.equal(review.picks, 5);
  assert.equal(review.actionLabel, '踏板');
  assert.equal(review.risingShed, true);
  assert.match(review.html, /原稿 → 已采用当前稿/u);
  assert.match(review.html, /累计修订 2 梭.*累计改格 9 格/u);
  assert.match(review.html, /1、4（共 2 梭）/u);
  assert.match(review.html, /保护只代表当前标记，不代表这些梭在历史上从未修改/u);
  const undone = createFullReview({...project, source: firstSource});
  assert.deepEqual(undone.rows.map(row => row.pick), [4]);
  assert.equal(undone.comparison.changedCellCount, 6);
  assert.deepEqual(createFullReview({...project, source: originalSource}).rows, []);
  review.lockedPicks.push(2);
  assert.deepEqual(project, snapshot);
});

test('未采用候选清单明确区分当前稿、候选和系综改动', () => {
  const originalSource = makeWif({mode: 'both'});
  const candidateSource = replaceTieupAction(originalSource, 2, [1]);
  const review = createCandidateReview({currentSource: originalSource, candidateSource, limit: 2}, '候选 <稿>',
    {currentSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64)},
    {currentPng: 'data:image/png;base64,iVBORw0KGgoYQ==', candidatePng: 'data:image/png;base64,iVBORw0KGgoYg=='});
  assert.deepEqual(review.tieupChanges, [{treadle: 2, before: [2], after: [1]}]);
  assert.match(review.html, /未采用候选审阅清单/u);
  assert.match(review.html, /原稿 → 未采用候选/u);
  assert.match(review.html, /系综改动/u);
  assert.match(review.html, /交接稿身份/u);
  assert.match(review.html, /a{64}/u);
  assert.match(review.html, /b{64}/u);
  assert.match(review.html, /同坐标组织图/u);
  assert.match(review.html, /data:image\/png;base64,iVBORw0KGgoYQ==/u);
  assert.match(review.html, /候选 &lt;稿&gt;/u);
  assert.doesNotMatch(review.html, /PRIVATE_NOTES|<script|<a\b/iu);
  assert.throws(() => createCandidateReview({currentSource: originalSource, candidateSource, limit: 2}, '候选',
    {currentSha256: 'invalid', candidateSha256: 'b'.repeat(64)}), /SHA-256/u);
  assert.throws(() => createCandidateReview({currentSource: originalSource, candidateSource, limit: 2}, '候选',
    {currentSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64)},
    {currentPng: 'data:image/svg+xml;base64,invalid', candidatePng: 'data:image/png;base64,iVBORw0KGgoYg=='}), /独立 PNG/u);
});

test('结构化修订记录只输出可核对的梭级数据和 WIF 身份，不泄露来源文本', () => {
  const originalSource = makeWif({threading: [[1], [1], [2], [1], [2], [2]],
    actions: [[1], [2], [1], [2], [1, 2]]});
  const actions = parseWholeWif(originalSource).treadling; actions[1] = [1, 2];
  const currentSource = replaceTreadling(originalSource, actions);
  const review = createFullReview(makeProject(originalSource, currentSource, {lockedPicks: [0]}));
  const record = createRevisionRecord(review, {originalSha256: 'a'.repeat(64), currentSha256: 'b'.repeat(64)});
  assert.equal(record.format, 'everone-floatkeeper-revision-record');
  assert.equal(record.version, 1);
  assert.equal(record.identity.originalWifSha256, 'a'.repeat(64));
  assert.equal(record.identity.currentWifSha256, 'b'.repeat(64));
  assert.equal(record.comparison.changedCellCount, review.comparison.changedCellCount);
  assert.deepEqual(record.rows, review.rows);
  assert.deepEqual(record.protection.lockedPicks, [0]);
  assert.deepEqual(verifyRevisionRecord(record, review,
    {originalSha256: 'a'.repeat(64), currentSha256: 'b'.repeat(64)}),
  {format: record.format, version: 1, changedRows: record.rows.length, changedCells: record.comparison.changedCellCount,
    columns: record.identity.columns, picks: record.identity.picks});
  assert.throws(() => verifyRevisionRecord({...record, rows: []}, review,
    {originalSha256: 'a'.repeat(64), currentSha256: 'b'.repeat(64)}), /不一致/u);
  assert.throws(() => verifyRevisionRecord(record, review,
    {originalSha256: 'c'.repeat(64), currentSha256: 'b'.repeat(64)}), /不一致/u);
  const text = JSON.stringify(record);
  assert.equal(text.includes(originalSource), false);
  assert.equal(text.includes('PRIVATE_NOTES'), false);
  assert.throws(() => createRevisionRecord(review, {originalSha256: 'bad', currentSha256: 'b'.repeat(64)}), /SHA-256/u);
});

test('v3 累计报告分离当前保护花块，花块内历史改格仍按原稿累计', () => {
  const originalSource = makeWif();
  const source = replaceTreadling(originalSource, [[2], [2], [1], [2]]);
  const protectedRegions = [
    {startRow: 0, endRow: 1, startColumn: 0, endColumn: 2},
    {startRow: 1, endRow: 3, startColumn: 1, endColumn: 3},
  ];
  const project = makeProject(originalSource, source, {protectedRegions});
  const snapshot = structuredClone(project);
  const review = createFullReview(project);
  const unprotected = createFullReview(makeProject(originalSource, source));
  assert.deepEqual({regions: review.protectedRegions, rows: review.rows, comparison: review.comparison},
    {regions: protectedRegions, rows: unprotected.rows, comparison: unprotected.comparison});
  review.protectedRegions[0].endColumn = 1;
  review.protectedRegions.pop();
  assert.deepEqual(project, snapshot);
});

test('v3 HTML 完整列出从 1 起且含首尾的花块矩形，说明每次操作保护当前稿而非原稿', () => {
  const project = makeProject(makeWif(), undefined, {protectedRegions: [
    {startRow: 0, endRow: 2, startColumn: 1, endColumn: 3},
    {startRow: 3, endRow: 3, startColumn: 0, endColumn: 0},
  ]});
  const {html} = createFullReview(JSON.stringify(project));
  const table = html.split('<table class="protected-regions">')[1].split('</table>')[0];
  assert.equal([...table.matchAll(/<th scope="row">/gu)].length, 2);
  assert.match(table, /<th scope="row">1<\/th><td>第 1–3 梭<\/td><td>第 2–4 根经线<\/td>/u);
  assert.match(table, /<th scope="row">2<\/th><td>第 4–4 梭<\/td><td>第 1–1 根经线<\/td>/u);
  assert.match(html, /梭号与经线编号从 1 起，起止均含尾/u);
  assert.match(html, /保护值以每次操作开始时的当前稿为基准，而非最初原稿/u);
  assert.match(html, /当前保护不代表这些位置自最初原稿起从未修改；花块内已有累计变化仍列入明细/u);
});

test('多综掩蔽保留动作变化零格行，动作排序不产生变化且空动作明确为无', () => {
  const originalSource = makeWif({threading: [[1, 2], [1, 2], [1, 2], [1, 2]],
    actions: [[1], [1, 2], [1], []]});
  const source = replaceTreadling(originalSource, [[2, 1], [2, 1], [], []]);
  const review = createFullReview(makeProject(originalSource, source, {lockedPicks: [0, 1]}));
  assert.deepEqual(review.rows, [
    {pick: 1, before: [1], after: [1, 2], changedCells: 0, changedEnds: [], protected: true},
    {pick: 3, before: [1], after: [], changedCells: 4, changedEnds: [[1, 4]], protected: false},
  ]);
  assert.equal(review.comparison.changedRowCount, 1);
  assert.equal(review.comparison.changedCellCount, 4);
  assert.match(review.html, /动作集合变化 2 梭、交点变化 1 梭/u);
  assert.match(review.html, /<td>0<\/td><td class="range">无<\/td><td>已保护/u);
  assert.match(review.html, /<td>1<\/td><td>无<\/td><td>4<\/td>/u);
  assert.match(review.html, /仍有超长段/u);
  assert.equal(review.comparison.before.violationCount, 8);
  assert.equal(review.comparison.after.violationCount, 4);
  assert.match(review.html, /超长段数<\/th><td>8<\/td><td>4<\/td>/u);
  assert.match(review.html, /超长罚分<\/th><td>12<\/td><td>8<\/td>/u);
  assert.match(review.html, /最长连续段<\/th><td>4<\/td><td>4<\/td>/u);
});

test('沉综 LIFTPLAN 使用原受动综片，保留分离经线范围而非最终升综集合', () => {
  const originalSource = makeWif({mode: 'liftplan', risingShed: false, shafts: 3,
    threading: [[1], [2], [3], [1, 2], [2, 3]], actions: [[1], [], [2, 3], [1, 2, 3]]});
  const source = replaceLiftplan(originalSource, [[2], [1, 2, 3], [3, 2], []]);
  const review = createFullReview(makeProject(originalSource, source, {lockedPicks: [1]}));
  assert.equal(review.actionLabel, '受动综片');
  assert.equal(review.risingShed, false);
  assert.deepEqual(review.rows, [
    {pick: 1, before: [1], after: [2], changedCells: 3, changedEnds: [[1, 2], [5, 5]], protected: false},
    {pick: 2, before: [], after: [1, 2, 3], changedCells: 5, changedEnds: [[1, 5]], protected: true},
    {pick: 4, before: [1, 2, 3], after: [], changedCells: 5, changedEnds: [[1, 5]], protected: false},
  ]);
  assert.equal(review.comparison.changedRowCount, 3);
  assert.equal(review.comparison.changedCellCount, 13);
  assert.match(review.html, /原生 LIFTPLAN 模式/u);
  assert.match(review.html, /表示沉下的综片，不是最终升起的综片/u);
  assert.match(review.html, /1–2、5/u);
});

test('v1 清单完整转义名称且无脚本外链与原稿元数据，可独立打印并适配横滚', () => {
  const legacy = {format: 'everday-full-weave', version: 1, source: makeWif(),
    limit: 1, startPick: 0, endPick: 3, maxChanges: 2};
  const snapshot = structuredClone(legacy);
  const name = "<img src=\"https://invalid.example/x\" onerror=\"alert(1)\"> & '织稿'";
  const review = createFullReview(JSON.stringify(legacy), name);
  assert.deepEqual(review.rows, []);
  assert.deepEqual(review.lockedPicks, []);
  assert.equal(review.comparison.after.valid, true);
  assert.ok(review.html.includes('&lt;img src=&quot;https://invalid.example/x&quot; onerror=&quot;alert(1)&quot;&gt; &amp; &#39;织稿&#39;'));
  assert.ok(!review.html.includes(name));
  assert.doesNotMatch(review.html, /<(?:script|link|iframe|img|object|embed|base|a)\b/iu);
  assert.doesNotMatch(review.html, /<[^>]*\s(?:src|href|on[a-z]+)\s*=/iu);
  assert.doesNotMatch(review.html, /PRIVATE_PROGRAM|PRIVATE_TITLE|PRIVATE_AUTHOR|PRIVATE_NOTES|C:\\private|\[WIF\]/u);
  assert.match(review.html, /<html lang="zh-CN">/u);
  assert.match(review.html, /@page\s*\{[^}]*size:\s*A4/u);
  assert.match(review.html, /@media print/u);
  assert.match(review.html, /overflow-x:\s*auto/u);
  assert.match(review.html, /overflow-wrap:\s*anywhere/u);
  assert.match(review.html, /Ctrl\+P/u);
  assert.match(review.html, /已通过本次数值模型的全稿浮长检查/u);
  assert.match(review.html, /无累计动作或交点变化/u);
  assert.match(createFullReview(legacy).html, /未命名织稿/u);
  const metadataOnly = makeProject(legacy.source, legacy.source.replace('PRIVATE_NOTES', 'OTHER_PRIVATE_NOTES'));
  assert.deepEqual(createFullReview(metadataOnly).rows, []);
  assert.deepEqual(legacy, snapshot);
});

test('浮线报告给出局部变差坐标，且总罚分下降不掩盖新段或仍超长的伸长段', () => {
  const before = Array.from({length: 8}, (_unused, row) =>
    Array.from({length: 8}, (_ignored, column) => Number((row + column) % 2 === 0)));
  before[0] = [1, 1, 1, 1, 1, 1, 0, 0];
  before[4] = [1, 1, 1, 0, 1, 0, 1, 0];
  const after = before.map(row => [...row]);
  after[0] = [1, 0, 1, 0, 1, 0, 1, 0];
  after[4] = [1, 1, 1, 1, 0, 0, 1, 0];
  const sinkingActions = grid => grid.map(row => row.flatMap((cell, column) => cell === 0 ? [column + 1] : []));
  const originalSource = makeWif({mode: 'liftplan', risingShed: false, shafts: 8,
    threading: Array.from({length: 8}, (_unused, column) => [column + 1]), actions: sinkingActions(before)});
  const source = replaceLiftplan(originalSource, sinkingActions(after));
  const {comparison, html} = createFullReview(makeProject(originalSource, source));
  assert.deepEqual(comparison.floatChanges.counts, {resolved: 1, introduced: 2, reshaped: 1, unchanged: 1});
  assert.equal(comparison.floatChanges.beforeCount, 3);
  assert.equal(comparison.floatChanges.afterCount, 4);
  assert.ok(html.includes('超长罚分</th><td>6</td><td>5</td>'));
  assert.ok(html.includes('组内罚分上升 3 组，两项可能重叠'));
  assert.ok(html.includes('新出现证据：</strong>'));
  assert.ok(html.includes('罚分上升证据：</strong>'));
  assert.ok(html.includes('背面纬浮</td><td>第 1 梭 · 第 1–6 根经线（6 格）</td><td>无超 F 段</td><td>4 → 0</td><td>6 → 0'));
  assert.ok(html.includes('正面经浮</td><td>无超 F 段</td><td>第 4 根经线 · 第 4–6 梭（3 格）'));
  assert.ok(html.includes('背面经浮</td><td>无超 F 段</td><td>第 5 根经线 · 第 4–6 梭（3 格）'));
  assert.ok(html.includes('背面纬浮</td><td>第 5 梭 · 第 1–3 根经线（3 格）</td><td>第 5 梭 · 第 1–4 根经线（4 格）</td><td>1 → 2（上升）</td><td>3 → 4'));
  assert.ok(html.includes('短残段仍可存在'));
  assert.ok(html.includes('上述分类均按组计数，不是段数'));
  assert.ok(html.includes('省略 0 组'));
});

test('浮线坐标只显示前 200 组，省略组中的新增证据仍可见且全部动作行保留', () => {
  const originalActions = Array.from({length: 256}, (_unused, row) => row < 254
    ? row % 2 === 0 ? [1, 2] : [] : row % 2 === 0 ? [1] : [2]);
  const currentActions = Array.from({length: 256}, (_unused, row) => row < 254
    ? row % 2 === 0 ? [1] : [2] : row % 2 === 0 ? [1, 2] : []);
  const originalSource = makeWif({mode: 'liftplan', actions: originalActions});
  const source = replaceLiftplan(originalSource, currentActions);
  const review = createFullReview(makeProject(originalSource, source));
  const {entries, counts} = review.comparison.floatChanges;
  assert.equal(entries.length, 256);
  assert.deepEqual(counts, {resolved: 254, introduced: 2, reshaped: 0, unchanged: 0});
  const floatTable = review.html.split('<table class="float-changes">')[1].split('</table>')[0];
  assert.equal([...floatTable.matchAll(/data-float-change=/gu)].length, 200);
  assert.ok(!floatTable.includes('data-float-change="introduced"'));
  assert.ok(review.html.includes('显示前 200 个变化组，共 256 组，省略 56 组'));
  assert.ok(review.html.includes('新出现证据：</strong>第 255 组 · 背面纬浮'));
  assert.ok(review.html.includes('第 255 梭 · 第 1–4 根经线（4 格）'));
  assert.ok(review.html.includes('罚分上升证据：</strong>第 255 组'));
  const actionTable = review.html.split('<table class="changes">')[1].split('</table>')[0];
  assert.equal([...actionTable.matchAll(/<th scope="row">/gu)].length, 256);
  assert.ok(actionTable.includes('<th scope="row">256</th>'));
  assert.equal(review.rows.length, 256);
});

test('非法工程完整拒绝且不执行访问器、不改写调用方数据', () => {
  const project = makeProject(makeWif());
  const snapshot = structuredClone(project);
  const invalidProjects = [null, {}, {...project, version: 3}, {...project, candidate: {}},
    {...project, limit: 0}, {...project, lockedPicks: [1, 1]}, {...project, endPick: 99},
    {...project, source: project.source.replace('4=2\n', '4=3\n')},
    {...project, originalSource: project.originalSource.replace('Rising Shed=yes', 'Rising Shed=no')},
    {...project, originalSource: '[WIF]\nVersion=1.1\n'}];
  for (const invalid of invalidProjects) {
    const invalidSnapshot = structuredClone(invalid);
    assert.throws(() => createFullReview(invalid));
    assert.deepEqual(invalid, invalidSnapshot);
  }
  let invoked = false;
  const accessor = {...project};
  Object.defineProperty(accessor, 'source', {enumerable: true, get() { invoked = true; return project.source; }});
  assert.throws(() => createFullReview(accessor), /数据字段/u);
  assert.equal(invoked, false);
  assert.throws(() => createFullReview(project, {}), /名称必须是文本/u);
  assert.deepEqual(project, snapshot);
});

test('双表示累计报告使用原踏板编号并明确已核对同步提综', () => {
  const originalSource = makeWif({mode: 'both'});
  const source = makeWif({mode: 'both', actions: [[2], [2], [1], [2]]});
  const project = makeProject(originalSource, source);
  assert.equal(parseWholeWif(source).mode, 'both');
  const review = createFullReview(project);
  assert.equal(review.dualRepresentation, true);
  assert.equal(review.actionLabel, '踏板');
  assert.deepEqual(review.rows[0].before, [1]);
  assert.deepEqual(review.rows[0].after, [2]);
  assert.match(review.html, /提综按原系综同步/u);
  assert.equal(review.html.includes('PRIVATE_NOTES'), false);
  const comparison = compareWholeDraft(drawdown(originalSource), drawdown(source), project.limit);
  assert.equal(comparison.changedRowCount, 1);
  assert.equal(comparison.changedCellCount, 4);
});
