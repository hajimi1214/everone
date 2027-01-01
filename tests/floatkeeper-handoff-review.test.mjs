import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {applyHandoffPickPatch} from '../public/floatkeeper/handoff-patch.mjs';
import {createWifHandoffReview, renderLegacyHandoffHtml} from '../public/floatkeeper/handoff-review.mjs';
import {convertToLiftplan} from '../public/floatkeeper/liftplan-export.mjs';

const lineBreak = '\n';
const pankratzWif = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
const floatProfile = {warpFace: 2, warpBack: 3, weftFace: 1, weftBack: 4};

function makeWif({threading = [1, 1, 2, 2], tieup = [[1], [2]], treadling = [[1], [2], [], [1, 2]],
  liftplan = null, both = false, shafts = 2, risingShed = true,
  colors = true, note = 'PRIVATE NOTE', metadata = 'PRIVATE AUTHOR'} = {}) {
  const hasTreadling = liftplan === null || both;
  const rows = hasTreadling ? treadling.length : liftplan.length;
  const entries = assignments => assignments.map((ids, index) => (index + 1) + '='
    + (Array.isArray(ids) ? ids.join(',') || '0' : ids));
  const sections = [
    ['WEAVING', ['Shafts=' + shafts, 'Treadles=' + (hasTreadling ? tieup.length : 0), 'Rising Shed=' + (risingShed ? 'yes' : 'no')]],
    ['WARP', ['Threads=' + threading.length, ...(colors ? ['Color=1'] : [])]],
    ['WEFT', ['Threads=' + rows, ...(colors ? ['Color=2'] : [])]],
    ['THREADING', entries(threading)],
    ...(hasTreadling ? [['TIEUP', entries(tieup)], ['TREADLING', entries(treadling)]] : []),
    ...(liftplan === null ? [] : [['LIFTPLAN', entries(liftplan)]]),
    ...(colors ? [['COLOR PALETTE', ['Entries=2', 'Range=0,255']], ['COLOR TABLE', ['1=12,34,56', '2=210,180,90']]] : []),
    ['TEXT', ['Title=' + metadata, 'Author=' + metadata]], ['NOTES', ['1=' + note]],
  ];
  return ['[WIF]', 'Version=1.1', 'Source Program=PRIVATE PROGRAM', 'Source Version=PRIVATE VERSION',
    '[CONTENTS]', ...sections.map(([name]) => name + '=yes'),
    ...sections.flatMap(([name, lines]) => ['[' + name + ']', ...lines]), ''].join(lineBreak);
}

function structureDiffs(result) {
  return result.structure.filter(item => !item.same).map(item => item.id);
}

function withYarnColors(source, section, assignments) {
  return source.replace('[WEAVING]', section + '=yes\n[WEAVING]')
    + '[' + section + ']\n' + assignments.join(lineBreak) + lineBreak;
}

function colorSection(html) {
  const section = /<h2\b[^>]*>逐线颜色核对<\/h2>([\s\S]*?)<\/section>/u.exec(html);
  assert.ok(section, '报告包含独立的逐线颜色核对区');
  return section[1];
}

function htmlText(html) {
  return html.replace(/<[^>]*>/gu, ' ').replace(/\s+/gu, ' ').trim();
}

function matrixWif(cells) {
  const columns = cells[0].length;
  return makeWif({threading: Array.from({length: columns}, (_unused, index) => index + 1),
    tieup: Array.from({length: columns}, (_unused, index) => [index + 1]),
    treadling: cells.map(row => row.flatMap((value, index) => value ? [index + 1] : [])),
    shafts: columns, colors: false});
}

function mapCells(cells, {transposed, reversePicks, reverseEnds}) {
  let mapped = cells.map(row => [...row]);
  if (reversePicks) mapped.reverse();
  if (reverseEnds) mapped = mapped.map(row => row.toReversed());
  if (transposed) mapped = mapped[0].map((_unused, column) => mapped.map(row => row[column]));
  return mapped;
}

test('完全相同与仅注释变化不改变按原顺序重建的组织或已解析颜色', () => {
  const source = makeWif();
  const exact = createWifHandoffReview(source, source);
  assert.deepEqual(exact.before, {columns: 4, rows: 4, shafts: 2, treadles: 2, risingShed: true, mode: 'tieup'});
  assert.deepEqual(exact.after, exact.before);
  assert.equal(exact.sameText, true);
  assert.equal(exact.sameDimensions, true);
  assert.equal(exact.sameCrossings, true);
  assert.equal(exact.changedCells, 0);
  assert.deepEqual(exact.changedRows, []);
  assert.ok(exact.structure.every(item => item.same));
  const annotated = source + '; PRIVATE SECOND NOTE' + lineBreak;
  const comments = createWifHandoffReview(source, annotated);
  assert.equal(comments.sameText, false);
  assert.equal(comments.sameCrossings, true);
  assert.ok(comments.structure.every(item => item.same));
  assert.match(comments.html, /组织相同不等于文件相同/u);
  assert.match(comments.html, /只按两份文件顺序核对/u);
});

test('handoff comparison reports opaque private-section byte differences without exposing their contents', () => {
  const source = makeWif();
  const current = source + '[PRIVATE WEAVER_X DRAFT CACHE]\nSecret=source-only\n';
  const same = createWifHandoffReview(current, current);
  assert.equal(same.structure.find(item => item.id === 'private-sections').same, true);
  const changed = createWifHandoffReview(current,
    source + '[PRIVATE WEAVER_X DRAFT CACHE]\nSecret=returned-only\n');
  const row = changed.structure.find(item => item.id === 'private-sections');
  assert.equal(row.same, false);
  assert.match(row.detail, /内容不解释/u);
  assert.doesNotMatch(changed.html, /source-only|returned-only/u);
});

test('动作改变返回精确交点数、零基行号和含端点连续经线范围', () => {
  const threading = [1, 2, 1, 1, 2, 1];
  const source = makeWif({threading});
  const result = createWifHandoffReview(source, makeWif({threading, treadling: [[], [2], [2], [1, 2]]}));
  assert.equal(result.sameCrossings, false);
  assert.equal(result.changedCells, 6);
  assert.deepEqual(result.changedRows, [
    {row: 0, changedCells: 4, ranges: [{start: 0, end: 0}, {start: 2, end: 3}, {start: 5, end: 5}]},
    {row: 2, changedCells: 2, ranges: [{start: 1, end: 1}, {start: 4, end: 4}]},
  ]);
  assert.deepEqual(structureDiffs(result), ['actions', 'effectiveLiftplan']);
  assert.match(result.html, /1、3–4、6/u);
  assert.match(result.html, /2 梭、6 个交点变化/u);
  const reversed = createWifHandoffReview(makeWif(), makeWif({threading: [2, 2, 1, 1]}));
  assert.equal(reversed.sameCrossings, false);
  assert.equal(reversed.changedCells, 8);
});

test('direction diagnostics enumerate original order, both reflections and axis swap without changing strict adoption', () => {
  const cells = [[1, 0, 0, 1], [0, 1, 1, 0], [1, 1, 0, 0]];
  const source = matrixWif(cells);
  const hypotheses = [
    {id: 'source-order', transposed: false, reversePicks: false, reverseEnds: false},
    {id: 'reverse-picks', transposed: false, reversePicks: true, reverseEnds: false},
    {id: 'reverse-ends', transposed: false, reversePicks: false, reverseEnds: true},
    {id: 'reverse-both', transposed: false, reversePicks: true, reverseEnds: true},
    {id: 'transpose', transposed: true, reversePicks: false, reverseEnds: false},
    {id: 'transpose-reverse-picks', transposed: true, reversePicks: true, reverseEnds: false},
    {id: 'transpose-reverse-ends', transposed: true, reversePicks: false, reverseEnds: true},
    {id: 'transpose-reverse-both', transposed: true, reversePicks: true, reverseEnds: true},
  ];
  const expectedGrids = [
    [[1, 0, 0, 1], [0, 1, 1, 0], [1, 1, 0, 0]],
    [[1, 1, 0, 0], [0, 1, 1, 0], [1, 0, 0, 1]],
    [[1, 0, 0, 1], [0, 1, 1, 0], [0, 0, 1, 1]],
    [[0, 0, 1, 1], [0, 1, 1, 0], [1, 0, 0, 1]],
    [[1, 0, 1], [0, 1, 1], [0, 1, 0], [1, 0, 0]],
    [[1, 0, 1], [1, 1, 0], [0, 1, 0], [0, 0, 1]],
    [[1, 0, 0], [0, 1, 0], [0, 1, 1], [1, 0, 1]],
    [[0, 0, 1], [0, 1, 0], [1, 1, 0], [1, 0, 1]],
  ];
  assert.equal(new Set(expectedGrids.map(grid => JSON.stringify(grid))).size, 8);
  for (const hypothesis of hypotheses) {
    const expected = expectedGrids[hypotheses.indexOf(hypothesis)];
    assert.deepEqual(mapCells(cells, hypothesis), expected);
    const returned = matrixWif(expected);
    const result = createWifHandoffReview(source, returned);
    assert.equal(result.orientationHypotheses.length, 8);
    assert.equal(new Set(result.orientationHypotheses.map(candidate => candidate.id)).size, 8);
    for (let index = 0; index < expectedGrids.length; index += 1) {
      const template = expectedGrids[index];
      const expectedScore = template.length !== expected.length ? null
        : template.flat().filter((cell, position) => cell !== expected.flat()[position]).length;
      assert.equal(result.orientationHypotheses[index].changedCells, expectedScore);
    }
    const match = result.orientationHypotheses.find(candidate => candidate.id === hypothesis.id);
    assert.equal(match.compatibleDimensions, true);
    assert.equal(match.changedCells, 0, hypothesis.id);
    assert.equal(result.sameCrossings, hypothesis.transposed ? null : hypothesis.id === 'source-order');
    if (hypothesis.transposed) {
      assert.equal(result.after.columns, 3);
      assert.equal(result.after.rows, 4);
    }
    assert.match(result.html, /有限方向假设 · 只读/u);
    assert.match(result.html, /不证明 WIF、踏板、穿综方向或实际织机物理等价/u);
  }
  const identity = createWifHandoffReview(source, source);
  assert.equal(identity.sameCrossings, true);
  assert.equal(identity.orientationHypotheses.find(candidate => candidate.id === 'source-order').changedCells, 0);
  assert.equal(identity.orientationHypotheses[5].label, '原梭序倒置后轴互换');
  assert.equal(identity.orientationHypotheses[6].label, '原经序倒置后轴互换');
  const square = [[1, 0, 0, 0], [1, 1, 0, 1], [0, 0, 1, 1], [1, 0, 0, 1]];
  const squareSource = matrixWif(square);
  for (const hypothesis of hypotheses) {
    const returnedCells = mapCells(square, hypothesis);
    returnedCells[1][2] = 1 - returnedCells[1][2];
    const result = createWifHandoffReview(squareSource, matrixWif(returnedCells));
    for (const candidate of result.orientationHypotheses) {
      const expected = mapCells(square, candidate).flat();
      const mismatch = returnedCells.flat().filter((cell, index) => cell !== expected[index]).length;
      assert.equal(candidate.changedCells, mismatch);
    }
  }
});

test('direction search does not align unrelated dimensions or enable them for adoption', () => {
  const source = makeWif({treadling: [[1], [2], [], [1, 2]]});
  const unrelated = makeWif({threading: [1, 2], treadling: [[1], [2], [1], [2]]});
  const result = createWifHandoffReview(source, unrelated);
  assert.equal(result.sameCrossings, null);
  assert.equal(result.changedCells, null);
  assert.equal(result.orientationHypotheses.filter(candidate => candidate.compatibleDimensions).length, 0);
  assert.match(result.html, /原尺寸及其轴互换形式均不吻合/u);
});

test('集合内部顺序无关，但综号或踏板重编号仍是结构变化', () => {
  const dual = {threading: [[1, 2], 1, 2, 1], tieup: [[1, 2], [2]],
    treadling: [[1, 2], [2], [], [1, 2]], liftplan: [[1, 2], [2], [], [1, 2]], both: true};
  const ordered = makeWif(dual);
  const reordered = makeWif({...dual, threading: [[2, 1], 1, 2, 1], tieup: [[2, 1], [2]],
    treadling: [[2, 1], [2], [], [2, 1]], liftplan: [[2, 1], [2], [], [2, 1]]});
  const sameSets = createWifHandoffReview(ordered, reordered);
  assert.equal(sameSets.sameText, false);
  assert.equal(sameSets.before.mode, 'both');
  assert.equal(sameSets.sameCrossings, true);
  assert.deepEqual(structureDiffs(sameSets), []);
  const source = makeWif();
  const shaftSwap = createWifHandoffReview(source, makeWif({threading: [2, 2, 1, 1], tieup: [[2], [1]]}));
  assert.equal(shaftSwap.sameCrossings, true);
  assert.deepEqual(structureDiffs(shaftSwap), ['threading', 'tieup', 'effectiveLiftplan']);
  const treadleSwap = createWifHandoffReview(source, makeWif({tieup: [[2], [1]], treadling: [[2], [1], [], [2, 1]]}));
  assert.equal(treadleSwap.sameCrossings, true);
  assert.deepEqual(structureDiffs(treadleSwap), ['tieup', 'actions']);
});

test('升沉综反向并逐梭补偿动作时组织相同但两项结构改动明确', () => {
  const source = makeWif();
  const compensated = makeWif({risingShed: false, treadling: [[2], [1], [1, 2], []]});
  const result = createWifHandoffReview(source, compensated);
  assert.equal(result.sameCrossings, true);
  assert.deepEqual(structureDiffs(result), ['actions', 'effectiveLiftplan', 'risingShed']);
  assert.match(result.html, /升综 → 沉综/u);
});

test('shaft correspondence maps a unique same-grid threading permutation', () => {
  const result = createWifHandoffReview(makeWif(), makeWif({threading: [2, 2, 1, 1]}));
  assert.deepEqual(result.shaftCorrespondence, {
    status: 'unique', basis: 'threading', order: [2, 1], ambiguous: [],
  });
});

test('consistent pick actions uniquely separate shared-threading and empty shafts', () => {
  const shaftMap = [2, 1, 3, 5, 4];
  const threading = [[1, 2], [1, 2], 3, 3];
  const treadling = [[1], [2], [3], [4], [5]];
  const source = makeWif({threading, shafts: 5, tieup: [[1], [2], [3], [4], [5]], treadling});
  const returnedThreading = threading.map(shafts => (Array.isArray(shafts) ? shafts : [shafts])
    .map(shaft => shaftMap[shaft - 1]));
  const returned = makeWif({threading: returnedThreading, shafts: 5,
    tieup: shaftMap.map(shaft => [shaft]), treadling});
  const result = createWifHandoffReview(source, returned);
  assert.deepEqual(result.shaftCorrespondence, {
    status: 'unique', basis: 'threading-and-actions', order: shaftMap, ambiguous: [],
  });
});

test('identical threading and action signatures remain explicitly ambiguous', () => {
  const threading = [[1, 2], [1, 2], 3, 3];
  const source = makeWif({threading, shafts: 4, tieup: [[1, 2], [3]], treadling: [[1], [1], [2], [2]]});
  const result = createWifHandoffReview(source, source);
  assert.deepEqual(result.shaftCorrespondence, {
    status: 'ambiguous', basis: 'threading-and-actions', order: [null, null, 3, 4],
    ambiguous: [{current: [1, 2], returned: [1, 2]}],
  });
});

test('changed actions do not invent a shaft mapping for a shared threading group', () => {
  const threading = [[1, 2], [1, 2], 3, 3];
  const source = makeWif({threading, shafts: 4, tieup: [[1, 2], [3]], treadling: [[1], [1], [2], [2]]});
  const returned = makeWif({threading, shafts: 4, tieup: [[1], [3]], treadling: [[1], [1], [2], [2]]});
  const result = createWifHandoffReview(source, returned);
  assert.deepEqual(result.shaftCorrespondence, {
    status: 'ambiguous', basis: 'threading', order: [null, null, 3, 4],
    ambiguous: [{current: [1, 2], returned: [1, 2]}],
  });
});

test('same dimensions and shaft count with different threading groups do not match', () => {
  const result = createWifHandoffReview(makeWif(), makeWif({threading: [1, 2, 2, 2]}));
  assert.deepEqual(result.shaftCorrespondence, {
    status: 'no-match', basis: 'threading', order: null, ambiguous: [],
  });
});

test('shaft correspondence is unavailable when the drawdown dimensions differ', () => {
  const result = createWifHandoffReview(makeWif(), makeWif({threading: [1, 2]}));
  assert.deepEqual(result.shaftCorrespondence, {
    status: 'unavailable', basis: null, order: null, ambiguous: [],
  });
});

test('shaft correspondence is unavailable when shaft counts differ at the same dimensions', () => {
  const result = createWifHandoffReview(makeWif(), makeWif({shafts: 3}));
  assert.deepEqual(result.shaftCorrespondence, {
    status: 'unavailable', basis: null, order: null, ambiguous: [],
  });
});

test('踏法回导为 LIFTPLAN 后逐格对照原组织且单独标出表示变化', () => {
  const source = makeWif();
  const {source: returned} = convertToLiftplan(source);
  const result = createWifHandoffReview(source, returned);
  assert.equal(result.sameText, false);
  assert.equal(result.sameCrossings, true);
  assert.equal(result.before.mode, 'tieup');
  assert.equal(result.after.mode, 'liftplan');
  assert.deepEqual(structureDiffs(result), ['treadles', 'tieup', 'mode', 'actions']);
  assert.equal(result.after.treadles, 0);
  assert.match(result.html, /踏法（TIEUP \+ TREADLING） → 提综（LIFTPLAN）/u);
  const unusedShaft = createWifHandoffReview(source, makeWif({shafts: 3}));
  assert.equal(unusedShaft.sameCrossings, true);
  assert.deepEqual(structureDiffs(unusedShaft), ['shafts']);
});

test('RGB 核对使用归一后的显示值，并保留未知位置', () => {
  const source = makeWif();
  const shifted = source.replace('1=12,34,56', '1=34,12,56');
  const changed = createWifHandoffReview(source, shifted);
  assert.equal(changed.sameCrossings, true);
  assert.deepEqual(structureDiffs(changed), ['colors']);
  const rescaled = source.replace('Range=0,255', 'Range=0,510')
    .replace('1=12,34,56', '1=24,68,112').replace('2=210,180,90', '2=420,360,180');
  assert.deepEqual(structureDiffs(createWifHandoffReview(source, rescaled)), []);
  const unknown = source.replace('Color=2', 'Color=99');
  const partlyKnown = createWifHandoffReview(source, unknown);
  assert.deepEqual(structureDiffs(partlyKnown), ['colors']);
  assert.match(partlyKnown.html, /未知线程：0 → 4/u);
  const sameUnknowns = createWifHandoffReview(unknown, unknown.replace('Color=99', 'Color=98'));
  assert.deepEqual(structureDiffs(sameUnknowns), []);
  assert.match(sameUnknowns.html, /未知线程：4 → 4/u);
  assert.match(sameUnknowns.html, /不能据此认定全文件色彩无损/u);
});

test('尺寸不同返回 null 并拒绝按索引局部或截断对比', () => {
  const result = createWifHandoffReview(makeWif({treadling: [[1], [2]]}), makeWif({threading: [1, 2]}));
  assert.equal(result.sameDimensions, false);
  assert.equal(result.sameCrossings, null);
  assert.equal(result.changedCells, null);
  assert.deepEqual(result.changedRows, []);
  assert.equal(result.floatComparison.limit, 3);
  assert.equal(result.floatComparison.before.violationCount, 0);
  assert.equal(result.floatComparison.returned.violationCount, 0);
  assert.match(result.html, /未逐格比较/u);
});

test('逐线比较按归一 RGB 对照显式覆盖和默认色，不按调色板编号', () => {
  const source = makeWif();
  const current = withYarnColors(withYarnColors(source, 'WARP COLORS', ['2=2']), 'WEFT COLORS', ['4=1']);
  const renumbered = source.replace('Color=1', 'Color=2')
    .replace(/(\[WEFT\]\nThreads=4\n)Color=2/u, '$1Color=1')
    .replace('Range=0,255', 'Range=10,520')
    .replace('1=12,34,56\n2=210,180,90', '1=430,370,190\n2=34,78,122');
  const returned = withYarnColors(withYarnColors(renumbered, 'WARP COLORS', ['2=1']), 'WEFT COLORS', ['4=2']);
  const {colorComparison} = createWifHandoffReview(current, returned);
  const allKnown = {changed: 0, unknownCurrent: 0, unknownReturned: 0, known: 4};
  assert.deepEqual(colorComparison, {status: 'compared', counts: {warp: allKnown, weft: allKnown},
    entries: [], omittedCount: 0});
});

test('WIF 间距厚度缩放读取默认值与稀疏覆写并区分等值换单位', () => {
  const base = makeWif().replace('[CONTENTS]', '[CONTENTS]\nWARP SPACING=yes\nWEFT THICKNESS ZOOM=yes')
    .replace('[WARP]\nThreads=4\nColor=1', '[WARP]\nThreads=4\nColor=1\nUnits=Inches\nSpacing=1')
    .replace('[WEFT]\nThreads=4\nColor=2', '[WEFT]\nThreads=4\nColor=2\nThickness Zoom=100')
    + '[WARP SPACING]\n2=0.5\n[WEFT THICKNESS ZOOM]\n3=120\n';
  const returned = base.replace('Units=Inches', 'Units=Centimeters').replace('Spacing=1', 'Spacing=2.54')
    .replace('2=0.5', '2=1.27').replace('3=120', '3=130');
  const result = createWifHandoffReview(base, returned);
  assert.equal(result.physicalSettings.status, 'changed');
  const spacing = result.physicalSettings.fields.find(field => field.id === 'warp-spacing');
  assert.equal(spacing.status, 'changed');
  assert.equal(spacing.default.comparison.status, 'same');
  assert.equal(spacing.counts.changed, 0);
  assert.match(spacing.detail, /单位 Inches → Centimeters/u);
  const thicknessZoom = result.physicalSettings.fields.find(field => field.id === 'weft-thicknessZoom');
  assert.equal(thicknessZoom.counts.changed, 1);
  assert.deepEqual(thicknessZoom.examples.map(entry => [entry.index, entry.current.raw, entry.returned.raw]), [[2, '120', '130']]);
  assert.deepEqual(structureDiffs(result), ['thread-settings']);
  assert.match(result.html, /经线间距/u);
  assert.match(result.html, /第 3 梭/u);
  assert.doesNotThrow(() => JSON.stringify(result.physicalSettings));
});

test('unlisted, disabled and malformed thread metadata stays explicit rather than being guessed', () => {
  const base = makeWif().replace('[WARP]\nThreads=4\nColor=1',
    '[WARP]\nThreads=4\nColor=1\nUnits=unlisted-unit\nSpacing=not-a-number')
    .replace('[CONTENTS]\n', '[CONTENTS]\nWARP SPACING=no\n')
    + '[WARP SPACING]\n2=0.5\n';
  const returned = base.replace('WARP SPACING=no', 'WARP SPACING=yes');
  const result = createWifHandoffReview(base, returned).physicalSettings;
  const spacing = result.fields.find(field => field.id === 'warp-spacing');
  assert.equal(spacing.status, 'incomplete');
  assert.equal(spacing.current.ignoredOverrides, 1);
  assert.equal(spacing.default.comparison.status, 'unresolved');
  assert.ok(spacing.counts.unresolved > 0);
  assert.match(spacing.detail, /无法确认/u);
  const zoom = result.fields.find(field => field.id === 'warp-spacingZoom');
  assert.equal(zoom.current.flag, 'unlisted');
  assert.equal(zoom.current.unit, null);
});

test('thread settings do not compare a common index prefix across unequal dimensions', () => {
  const result = createWifHandoffReview(makeWif(), makeWif({threading: [1, 2]}));
  assert.equal(result.physicalSettings.status, 'unavailable');
  assert.deepEqual(result.physicalSettings.fields, []);
  assert.match(result.html, /尺寸不同.*不按原经线／梭号比较/u);
});

test('仅改一根经线或一梭颜色时定位原 WIF 编号，网格、综号与选梭采用依据不变', () => {
  const current = makeWif();
  const unchanged = createWifHandoffReview(current, current);
  const changedPick = makeWif({treadling: [[1], [2], [], [1]]});
  const expectedPatch = applyHandoffPickPatch(current, changedPick, [3]);
  const known = rgb => ({status: 'known', rgb, reason: null});
  for (const [axis, index, section, paletteId, beforeRgb, afterRgb, label] of [
    ['warp', 2, 'WARP COLORS', 2, [12, 34, 56], [210, 180, 90], /第 ?3 ?根经线|经线 ?(?:第 ?)?3(?![0-9])/u],
    ['weft', 3, 'WEFT COLORS', 1, [210, 180, 90], [12, 34, 56], /第 ?4 ?梭|纬线 ?(?:第 ?)?4(?![0-9])/u],
  ]) {
    const returned = withYarnColors(current, section, [(index + 1) + '=' + paletteId]);
    const result = createWifHandoffReview(current, returned);
    assert.equal(result.colorComparison.status, 'compared');
    assert.deepEqual(result.colorComparison.entries, [{axis, index, kind: 'changed',
      current: known(beforeRgb), returned: known(afterRgb)}]);
    assert.deepEqual(result.colorComparison.counts, {
      warp: {changed: axis === 'warp' ? 1 : 0, unknownCurrent: 0, unknownReturned: 0, known: 4},
      weft: {changed: axis === 'weft' ? 1 : 0, unknownCurrent: 0, unknownReturned: 0, known: 4},
    });
    assert.match(htmlText(colorSection(result.html)), label);
    for (const field of ['sameDimensions', 'sameCrossings', 'changedCells', 'changedRows', 'afterCells',
      'shaftCorrespondence', 'orientationHypotheses']) assert.deepEqual(result[field], unchanged[field], field);
    assert.deepEqual(structureDiffs(result), ['colors']);
    assert.throws(() => applyHandoffPickPatch(current, returned, [index]), /没有回导交点变化/u);
    const pickAndColor = withYarnColors(changedPick, section, [(index + 1) + '=' + paletteId]);
    assert.deepEqual(applyHandoffPickPatch(current, pickAndColor, [3]), expectedPatch);
  }
});

test('回导 COLOR PALETTE 缺少 Entries 时定位全部受影响经线和梭，不能误报色差', () => {
  const current = makeWif({threading: [1, 2, 1, 2, 1], treadling: [[1], [2], []]});
  const {colorComparison} = createWifHandoffReview(current, current.replace('Entries=2\n', ''));
  assert.equal(colorComparison.status, 'incomplete');
  assert.deepEqual(colorComparison.counts, {
    warp: {changed: 0, unknownCurrent: 0, unknownReturned: 5, known: 0},
    weft: {changed: 0, unknownCurrent: 0, unknownReturned: 3, known: 0},
  });
  assert.equal(colorComparison.omittedCount, 0);
  assert.deepEqual(colorComparison.entries, [['warp', 5, [12, 34, 56]], ['weft', 3, [210, 180, 90]]]
    .flatMap(([axis, count, rgb]) => Array.from({length: count}, (_unused, index) => ({axis, index,
      kind: 'unknown-returned', current: {status: 'known', rgb, reason: null},
      returned: {status: 'unknown', rgb: null, reason: 'invalid-entries'}}))));
});

test('一侧与双侧颜色未知独立计数，并保留各侧的失败原因', () => {
  const current = withYarnColors(makeWif(), 'WARP COLORS', ['1=99', '3=not-a-color']);
  const returned = withYarnColors(makeWif(), 'WARP COLORS', ['2=99', '3=99', '4=2']);
  const {colorComparison} = createWifHandoffReview(current, returned);
  assert.equal(colorComparison.status, 'incomplete');
  assert.deepEqual(colorComparison.counts, {
    warp: {changed: 1, unknownCurrent: 2, unknownReturned: 2, known: 1},
    weft: {changed: 0, unknownCurrent: 0, unknownReturned: 0, known: 4},
  });
  assert.deepEqual(colorComparison.entries.map(({axis, index, kind, current, returned}) =>
    [axis, index, kind, current.reason, returned.reason]), [
    ['warp', 0, 'unknown-current', 'invalid-palette-reference', null],
    ['warp', 1, 'unknown-returned', null, 'invalid-palette-reference'],
    ['warp', 2, 'unknown-both', 'invalid-assignment', 'invalid-palette-reference'],
    ['warp', 3, 'changed', null, null],
  ]);
});

test('尺寸不同时逐线颜色比较不可用，不把共同前缀当成可比位置', () => {
  const {colorComparison} = createWifHandoffReview(makeWif(), makeWif({threading: [1, 2]}));
  assert.equal(colorComparison.status, 'unavailable');
  assert.deepEqual(colorComparison.entries, []);
  assert.equal(colorComparison.omittedCount, 0);
});

test('逐线颜色 HTML 在经纬各列首 64 个位置，结构化结果不截断', () => {
  const current = makeWif({threading: Array.from({length: 67}, () => 1),
    treadling: Array.from({length: 68}, () => [1])});
  const returned = current.replace('1=12,34,56\n2=210,180,90', '1=1,2,3\n2=4,5,6');
  const {html, colorComparison} = createWifHandoffReview(current, returned);
  for (const [axis, count] of [['warp', 67], ['weft', 68]]) {
    const entries = colorComparison.entries.filter(entry => entry.axis === axis);
    assert.deepEqual(entries.map(entry => [entry.index, entry.kind]),
      Array.from({length: count}, (_unused, index) => [index, 'changed']));
  }
  assert.equal(colorComparison.omittedCount, 7);
  const report = colorSection(html);
  const evidenceRows = [...report.matchAll(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/gu)]
    .flatMap(([, body]) => [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gu)].map(([, row]) => row));
  const positions = evidenceRows.map(row => {
    const [, label] = /<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/u.exec(row);
    const match = /^第\s*(\d+)\s*(根经线|梭)$/u.exec(htmlText(label));
    assert.ok(match, '证据行显示原 WIF 的方向与编号');
    return {axis: match[2] === '根经线' ? 'warp' : 'weft', number: Number(match[1])};
  });
  for (const axis of ['warp', 'weft']) {
    assert.deepEqual(positions.filter(position => position.axis === axis).map(position => position.number),
      Array.from({length: 64}, (_unused, index) => index + 1), axis);
  }
});

test('四类限值独立扫描完整 Pankratz 样稿与回导稿，保留原 WIF 编号的首个见证', () => {
  const returnedWif = pankratzWif.replace(/\[TREADLING\][\s\S]*?(?=\[NOTES\])/u,
    block => block.replace(/^1=1$/mu, '1=2').replace(/^24=4$/mu, '24=1,3'));
  const globalOnly = createWifHandoffReview(pankratzWif, returnedWif, 3);
  const result = createWifHandoffReview(pankratzWif, returnedWif, 3, {floatProfile});
  assert.deepEqual(result.floatComparison, globalOnly.floatComparison);
  assert.equal(result.floatComparison.before.violationCount, 0);
  assert.equal(result.floatComparison.returned.violationCount, 1);
  assert.ok(!Object.hasOwn(globalOnly, 'profileComparison'));
  assert.deepEqual(result.profileComparison, {limits: floatProfile,
    before: {counts: {warpFace: 0, warpBack: 0, weftFace: 252, weftBack: 0},
      longest: {warpFace: 2, warpBack: 2, weftFace: 2, weftBack: 2}, violationCount: 252, penalty: 252,
      firstViolations: {warpFace: null, warpBack: null, weftFace: {line: 1, start: 3, length: 2}, weftBack: null}},
    returned: {counts: {warpFace: 24, warpBack: 0, weftFace: 240, weftBack: 1},
      longest: {warpFace: 3, warpBack: 3, weftFace: 2, weftBack: 48}, violationCount: 265, penalty: 308,
      firstViolations: {warpFace: {line: 3, start: 1, length: 3}, warpBack: null,
        weftFace: {line: 1, start: 4, length: 2}, weftBack: {line: 24, start: 1, length: 48}}}});
  const section = /<section><h2>四类独立浮长限值 · 全稿核对<\/h2>[\s\S]*?<\/section>/u.exec(result.html);
  assert.ok(section);
  assert.match(section[0], /经线 3，起于第 1 梭/u);
  assert.match(section[0], /第 24 梭，起于经线 1，长 48 格/u);
  assert.match(section[0], /首段：无超限/u);
  assert.equal(result.html.replace(section[0], ''), globalOnly.html);
  assert.equal(renderLegacyHandoffHtml(result), renderLegacyHandoffHtml(globalOnly));
});

test('两稿尺寸不同仍完整扫描各自范围，且浮线不跨首尾', () => {
  const result = createWifHandoffReview(pankratzWif, matrixWif([[0, 0, 1, 0]]), 3, {floatProfile});
  assert.equal(result.sameCrossings, null);
  assert.equal(result.profileComparison.before.counts.weftFace, 252);
  assert.deepEqual(result.profileComparison.returned, {
    counts: {warpFace: 0, warpBack: 0, weftFace: 1, weftBack: 0},
    longest: {warpFace: 1, warpBack: 1, weftFace: 2, weftBack: 1}, violationCount: 1, penalty: 1,
    firstViolations: {warpFace: null, warpBack: null, weftFace: {line: 1, start: 1, length: 2}, weftBack: null},
  });
});

test('四类限值沿用完整字段、数据属性及 1–64 整数规则', () => {
  const source = matrixWif([[1, 0]]);
  for (const invalid of [null, {warpFace: 2, warpBack: 3, weftFace: 1}, {...floatProfile, extra: 1},
    {...floatProfile, get warpFace() { throw new Error('不得读取访问器'); }}, Object.create(floatProfile)]) {
    assert.throws(() => createWifHandoffReview(source, source, 3, {floatProfile: invalid}), /浮线阈值剖面/u);
  }
  for (const invalid of [0, 65, 1.5, '3']) {
    assert.throws(() => createWifHandoffReview(source, source, 3,
      {floatProfile: {...floatProfile, warpFace: invalid}}), /warpFace 须为 1–64 格/u);
  }
});

test('invalid float caps are rejected before returning a handoff review', () => {
  const source = makeWif();
  assert.throws(() => createWifHandoffReview(source, source, 0), /1–64 格/u);
  assert.throws(() => createWifHandoffReview(source, source, 65), /1–64 格/u);
  assert.throws(() => createWifHandoffReview(source, source, 1.5), /1–64 格/u);
});

test('回导 WIF 任意解析失败均整体抛错且报告不外泄源文本', () => {
  const original = makeWif({metadata: 'PRIVATE original-file.wif', note: 'SECRET COMMENT <script>PRIVATE_PAYLOAD</script>'});
  const lateInvalidPick = makeWif({threading: [1, 2], treadling: [[1], [2], [], [99]]});
  assert.throws(() => createWifHandoffReview(original, lateInvalidPick), /\[TREADLING\] 4/u);
  const inconsistent = makeWif({both: true, liftplan: [[1], [2], [], [1]]});
  assert.throws(() => createWifHandoffReview(original, inconsistent), /逐梭受动综片不一致/u);
  assert.throws(() => createWifHandoffReview(null, original), /WIF 必须是文本/u);
  const result = createWifHandoffReview(original, makeWif({note: 'OTHER SECRET https://example.invalid/',
    metadata: 'OTHER PRIVATE returned-file.wif'}));
  assert.deepEqual(structuredClone(result), result);
  assert.match(result.html, /^<!doctype html>/u);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|SECRET|original-file\.wif|returned-file\.wif/u);
  assert.doesNotMatch(result.html, /<script\b|\b(?:src|href)\s*=|https?:\/\//iu);
});

test('报告最多列 200 个变化梭，完整结果保留其余坐标并交代省略数量', () => {
  const threading = [1, 2, 1, 2];
  const source = makeWif({threading, treadling: Array.from({length: 203}, () => [1])});
  const returned = makeWif({threading, treadling: Array.from({length: 203}, () => [])});
  const result = createWifHandoffReview(source, returned);
  assert.equal(result.changedCells, 406);
  assert.equal(result.changedRows.length, 203);
  assert.deepEqual(result.changedRows.at(-1), {row: 202, changedCells: 2, ranges: [{start: 0, end: 0}, {start: 2, end: 2}]});
  const changes = result.html.split('<h2>变化梭</h2>')[1];
  assert.equal([...changes.matchAll(/<tr><th scope="row">/gu)].length, 200);
  assert.match(changes, /<th scope="row">200<\/th><td>2<\/td><td>1、3<\/td>/u);
  assert.match(changes, /省略 3 梭（6 段经线范围）/u);
});
