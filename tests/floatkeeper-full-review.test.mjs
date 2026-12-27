import assert from 'node:assert/strict';
import test from 'node:test';
import {createFullProject} from '../public/floatkeeper/full-project.mjs';
import {createFullReview} from '../public/floatkeeper/full-review.mjs';
import {compareWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {parseWholeWif, replaceLiftplan, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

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
  assert.deepEqual(review.comparison, compareWholeDraft(drawdown(originalSource), drawdown(secondSource), 2, {includeChangedRows: true}));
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

test('双表示报告明确中文拒绝，原有全稿诊断仍可比对', () => {
  const originalSource = makeWif({mode: 'both'});
  const source = makeWif({mode: 'both', actions: [[2], [2], [1], [2]]});
  const project = makeProject(originalSource, source);
  assert.equal(parseWholeWif(source).mode, 'both');
  assert.throws(() => createFullReview(project), /双表示.*不生成累计修订清单.*仍可使用全稿诊断/u);
  const comparison = compareWholeDraft(drawdown(originalSource), drawdown(source), project.limit);
  assert.equal(comparison.changedRowCount, 1);
  assert.equal(comparison.changedCellCount, 4);
});
