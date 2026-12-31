import assert from 'node:assert/strict';
import test from 'node:test';
import {exportAdaCadStructure, inspectAdaCadHandoff} from '../public/floatkeeper/adacad-preflight.mjs';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';

const baseFindings = [['FILE_UPLOAD', 'privacy'], ['SOURCE_REBUILD', 'warning']];

function entries(selections) {
  return selections.map((selection, index) => {
    const value = Array.isArray(selection) ? selection.join(',') || '0' : selection;
    return (index + 1) + '=' + value;
  }).join('\n');
}

function makeWif({mode = 'tieup', risingShed = true, threading = [1, 2, 3, 4, 1, 2],
  shafts = 4, tieup = [[1, 3], [2, 4], [2]],
  treadling = [[1], [2], [1], [], [3]], liftplan = [[1, 3], [2, 4], [1, 3], [], [2]]} = {}) {
  const enabled = ['WEAVING', 'WARP', 'WEFT', 'THREADING'];
  if (mode !== 'liftplan') enabled.push('TIEUP', 'TREADLING');
  if (mode !== 'tieup') enabled.push('LIFTPLAN');
  const sections = [
    ['WIF', 'Version=1.1\nSource Program=Fixture'],
    ['CONTENTS', enabled.map(name => name + '=yes').join('\n')],
    ['WEAVING', 'Shafts=' + shafts + '\nTreadles=' + (mode === 'liftplan' ? 0 : tieup.length)
      + '\nRising Shed=' + (risingShed ? 'yes' : 'no')],
    ['WARP', 'Threads=' + threading.length],
    ['WEFT', 'Threads=' + (mode === 'liftplan' ? liftplan.length : treadling.length)],
    ['THREADING', entries(threading)]
  ];
  if (mode !== 'liftplan') sections.push(['TIEUP', entries(tieup)], ['TREADLING', entries(treadling)]);
  if (mode !== 'tieup') sections.push(['LIFTPLAN', entries(liftplan)]);
  return sections.map(([name, body]) => '[' + name + ']\n' + body).join('\n') + '\n';
}

function findingKinds(model) {
  return inspectAdaCadHandoff(model).findings.map(({code, severity}) => [code, severity]);
}

test('AC01 rising-shed WIF with at most one treadle per pick reports only baseline notices', () => {
  const model = parseWholeWif(makeWif());
  assert.deepEqual(findingKinds(model), baseFindings);
});

test('AC02 privacy notice discloses file upload, authorization and account saving', () => {
  const model = parseWholeWif(makeWif());
  const finding = inspectAdaCadHandoff(model).findings.find(item => item.code === 'FILE_UPLOAD');
  assert.match(finding?.text ?? '', /先上传.*Firebase Storage.*不要.*上传授权.*登录.*保存工作区/u);
});

test('AC03 reconstruction notice warns that exported WIF is not an original-source backup', () => {
  const model = parseWholeWif(makeWif());
  const finding = inspectAdaCadHandoff(model).findings.find(item => item.code === 'SOURCE_REBUILD');
  assert.match(finding?.text ?? '', /重建 WIF.*不保留.*逐字节.*注释.*来源章节.*不要.*原稿备份/u);
});

test('AC04 multi-shaft threading reports structural loss even on a later warp end', () => {
  const model = parseWholeWif(makeWif({threading: [1, 2, 3, 4, 1, [2, 4]]}));
  assert.deepEqual(findingKinds(model), [...baseFindings, ['MULTISHAFT_THREADING', 'loss']]);
});

test('AC05 simultaneous source treadles report loss without treating tie-up shafts as LIFTPLAN', () => {
  const model = parseWholeWif(makeWif({treadling: [[1], [2], [1, 2], [], [3]]}));
  assert.deepEqual(findingKinds(model), [...baseFindings, ['MULTIPLE_TREADLES', 'loss']]);
});

test('AC06 multiple source LIFTPLAN shafts report loss without inventing treadling', () => {
  const model = parseWholeWif(makeWif({mode: 'liftplan'}));
  assert.deepEqual(findingKinds(model), [...baseFindings, ['MULTIPLE_LIFTPLAN_SHAFTS', 'loss']]);
});

test('AC07 zero-action and single-shaft LIFTPLAN picks do not report multi-selection loss', () => {
  const model = parseWholeWif(makeWif({mode: 'liftplan', liftplan: [[], [1], [], [4], []]}));
  assert.deepEqual(findingKinds(model), baseFindings);
});

test('AC08 sinking-shed WIF reports orientation loss', () => {
  const model = parseWholeWif(makeWif({risingShed: false}));
  assert.deepEqual(findingKinds(model), [...baseFindings, ['SINKING_SHED', 'loss']]);
});

test('AC09 matching dual representations report the dual warning alongside applicable LIFTPLAN loss', () => {
  const model = parseWholeWif(makeWif({mode: 'both'}));
  assert.deepEqual(findingKinds(model), [...baseFindings,
    ['MULTIPLE_LIFTPLAN_SHAFTS', 'loss'],
    ['DUAL_REPRESENTATION', 'warning']]);
});

test('AC10 handoff inspection leaves the parsed WIF model unchanged', () => {
  const model = parseWholeWif(makeWif({mode: 'both', risingShed: false,
    threading: [[1, 2], 2, 3, 4, 1, 2]}));
  const original = structuredClone(model);
  inspectAdaCadHandoff(model);
  assert.deepEqual(model, original);
});

const parsedModel = parseWholeWif(makeWif());
test('AdaCAD preflight identifies explicit zero and multi-digit tie-up rows', () => {
  assert.deepEqual(findingKinds(parseWholeWif(makeWif({shafts: 10, tieup: [[1, 10], [2, 3], []]}))),
    [...baseFindings, ['MULTIDIGIT_TIEUP', 'loss'], ['EMPTY_TIEUP_ROW', 'loss']]);
});

test('AdaCAD exchange folds simultaneous treadles and zero picks into one exchange treadle each', () => {
  const source = makeWif({treadling: [[1, 2], [], [1, 2], [3], []]});
  const exportResult = exportAdaCadStructure(source);
  const original = parseWholeWif(source);
  const output = parseWholeWif(exportResult.source);
  assert.deepEqual(output.cells, original.cells);
  assert.deepEqual(output.threading, original.threading);
  assert.deepEqual(output.treadling, [[1], [], [1], [2], []]);
  assert.deepEqual(output.tieup, [[1, 2, 3, 4], [2]]);
  assert.equal(output.shafts, 4);
  assert.equal(exportResult.emptyPicks, 2);
  assert.deepEqual(findingKinds(output), baseFindings);
});

test('AdaCAD exchange complements sinking shed with the exact inverted action', () => {
  const source = makeWif({mode: 'liftplan', risingShed: false, threading: [1, 2, 1], liftplan: [[1, 2], [], [1]]});
  const exportResult = exportAdaCadStructure(source);
  const output = parseWholeWif(exportResult.source);
  assert.equal(exportResult.shedConverted, true);
  assert.equal(exportResult.emptyPicks, 1);
  assert.equal(output.risingShed, true);
  assert.deepEqual(output.tieup, [[1, 2], [2]]);
  assert.deepEqual(output.cells, parseWholeWif(source).cells);
});

test('AdaCAD exchange allows a lone double-digit shaft but refuses to silently truncate or change numbering', () => {
  const build = liftplan => makeWif({mode: 'liftplan', shafts: 10, threading: [1, 10], liftplan});
  assert.deepEqual(parseWholeWif(exportAdaCadStructure(build([[10]])).source).tieup, [[10]]);
  assert.throws(() => exportAdaCadStructure(build([[10, 1]])), /第 1 梭.*不重编号/u);
  assert.throws(() => exportAdaCadStructure(makeWif({threading: [[1, 2]]})), /多综穿经/u);
});
for (const [label, invalid] of [
  ['missing model', undefined],
  ['raw WIF text instead of a parsed model', makeWif()],
  ['unknown representation mode', {...parsedModel, mode: 'drawdown'}],
  ['non-boolean shed direction', {...parsedModel, risingShed: 'yes'}],
  ['missing threading array', {...parsedModel, threading: null}]
]) {
  test('AC11 rejects ' + label + ' with an actionable TypeError', () => {
    assert.throws(() => inspectAdaCadHandoff(invalid), {
      name: 'TypeError', message: /完整解析过.*WIF/u
    });
  });
}
