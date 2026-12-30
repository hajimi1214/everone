import assert from 'node:assert/strict';
import test from 'node:test';
import {createWifHandoffReview} from '../public/floatkeeper/handoff-review.mjs';
import {convertToLiftplan} from '../public/floatkeeper/liftplan-export.mjs';

const lineBreak = '\n';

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
