import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {reconcileBitmapWif} from '../public/floatkeeper/bitmap-reconcile.mjs';
import {parseWholeWif, readWholeWifSections, replaceLiftplan, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

const sample = name => readFile(new URL('../public/floatkeeper/samples/' + name, import.meta.url), 'utf8');

function makeWif({shafts, threading, liftplan, treadling, tieup, risingShed = true}) {
  const entries = actions => actions.flatMap((action, index) => action === null ? []
    : [(index + 1) + ' = ' + ([].concat(action).join(',') || '0') + ' ; entry ' + (index + 1)]);
  return ['\uFEFF; unchanged preamble', '[WIF]', 'Version=1.1', 'Source Program=Reconcile fixture', '[CONTENTS]',
    'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'PRIVATE Test Metadata=yes',
    ...(treadling ? ['TIEUP=yes', 'TREADLING=yes'] : []), ...(liftplan ? ['LIFTPLAN=yes'] : []),
    '[WEAVING]', 'Shafts=' + shafts, 'Treadles=' + (tieup?.length ?? 0), 'Rising Shed=' + (risingShed ? 'yes' : 'no'),
    '[WARP]', 'Threads=' + threading.length, '[WEFT]', 'Threads=' + (liftplan ?? treadling).length,
    '[THREADING]', ...entries(threading), ...(tieup ? ['[TIEUP]', ...entries(tieup)] : []),
    ...(treadling ? ['[TREADLING]', ...entries(treadling)] : []), ...(liftplan ? ['[LIFTPLAN]', ...entries(liftplan)] : []),
    '[PRIVATE Test Metadata]', 'Opaque=keep me', ''].join('\r\n');
}

function bitmap(model) {
  return {columns: model.columns, rows: model.rows, cells: Uint8Array.from(model.cells)};
}

function assertReconciled(source, reference, changedRows, changedCells) {
  const result = reconcileBitmapWif(source, reference);
  assert.equal(result.status, 'reconciled');
  assert.deepEqual(result.changedRows, changedRows);
  assert.equal(result.changedCells, changedCells);
  assert.deepEqual(result.blockedRows, []);
  const model = parseWholeWif(source);
  const replay = parseWholeWif(result.source);
  assert.deepEqual(bitmap(replay), {...reference, cells: Uint8Array.from(reference.cells)});
  assert.equal(replay.mode, model.mode);
  const untouched = text => {
    const {prefix, sections} = readWholeWifSections(text);
    return {prefix, sections: sections.filter(({name}) => !(name === 'LIFTPLAN' && model.liftplan !== null)
      && !(name === 'TREADLING' && model.treadling !== null))};
  };
  assert.deepEqual(untouched(result.source), untouched(source));
  for (let row = 0; row < model.rows; row += 1) {
    if (changedRows.includes(row + 1)) continue;
    assert.deepEqual(replay.liftplan?.[row], model.liftplan?.[row]);
    assert.deepEqual(replay.treadling?.[row], model.treadling?.[row]);
  }
  return {result, replay};
}

test('public weaveDraft 30×24 LIFTPLAN: matching emits nothing, and a damaged pick is restored', async () => {
  const original = await sample('weavedraft-diamond-liftplan.wif');
  const model = parseWholeWif(original);
  const reference = bitmap(model);
  assert.deepEqual(reconcileBitmapWif(original, reference),
    {status: 'matching', source: null, changedRows: [], changedCells: 0, blockedRows: []});
  const source = replaceLiftplan(original, model.liftplan.map((action, row) => row === 0 ? [] : action));
  const {result} = assertReconciled(source, reference, [1], 15);
  assert.equal(result.source, original);
  assert.deepEqual(reconcileBitmapWif(source, reference, {allowNewPairs: true}), result);
});

test('public sinking-shed Turkey-Foot TREADLING: restores an edit without changing tie-up', async () => {
  const original = await sample('atwater-turkey-foot.wif');
  const model = parseWholeWif(original);
  const source = replaceTreadling(original, model.treadling.map((action, row) => row === 23 ? [] : action));
  const {result} = assertReconciled(source, bitmap(model), [24], 12);
  assert.equal(result.source, original);
});

test('multi-shaft OR retains legal original shafts in order and fills coverage in both shed directions', () => {
  for (const risingShed of [true, false]) {
    const source = makeWif({shafts: 6, threading: [[2, 1], [1, 3], [3, 4], 5], risingShed,
      liftplan: [[6, 5, 4], [3, 1], [5], null]});
    const toCells = affected => affected.map(value => risingShed ? value : 1 - value);
    const reference = {columns: 4, rows: 4, cells: toCells([1, 1, 1, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0])};
    const {result, replay} = assertReconciled(source, reference, [1, 3], 4);
    assert.deepEqual(replay.liftplan, [[6, 4, 1], [3, 1], [], []]);
    assert.match(result.source, /1 = 6,4,1 ; entry 1\r\n2 = 3,1 ; entry 2\r\n3 = 0 ; entry 3\r\n\[PRIVATE/u);
    assert.deepEqual(replay.actionRowDiagnostics.LIFTPLAN.missingRows, [4]);
  }
});

test('reports every blocked liftplan pick and withholds an otherwise possible partial edit', () => {
  const source = makeWif({shafts: 3, threading: [[1, 2], 1, 2, 3], liftplan: [[], [], [1, 2], []]});
  const reference = {columns: 4, rows: 4, cells: [0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0]};
  const result = reconcileBitmapWif(source, reference);
  assert.equal(result.status, 'unrepresentable');
  assert.equal(result.source, null);
  assert.deepEqual(result.changedRows, [1, 2, 3]);
  assert.equal(result.changedCells, 3);
  assert.deepEqual(result.blockedRows.map(({pick}) => pick), [2, 3]);
  assert.match(result.blockedRows[0].reason, /第 1 经.*第 1 综会牵动第 2 经.*第 2 综会牵动第 3 经/u);
  assert.match(result.blockedRows[1].reason, /第 2 经.*第 1 综会牵动第 1 经/u);
});

test('dual representation reuses an existing combination and empty action, but never invents a combination', () => {
  const source = makeWif({shafts: 3, threading: [[1, 2], 1, 2, 3], tieup: [[1], [2], [3], [1]],
    treadling: [[2, 1], [4], [2], [4]], liftplan: [[2, 1], [1], [2], [1]]});
  const reference = {columns: 4, rows: 4, cells: [1, 1, 1, 0, 1, 1, 1, 0, 0, 0, 0, 0, 1, 1, 0, 0]};
  const {result, replay} = assertReconciled(source, reference, [2, 3], 3);
  assert.deepEqual(replay.treadling, [[2, 1], [1, 2], [], [4]]);
  assert.deepEqual(replay.liftplan, [[2, 1], [1, 2], [], [1]]);
  assert.match(result.source, /\[TREADLING\]\r\n1 = 2,1 ; entry 1/u);
  assert.match(result.source, /\[LIFTPLAN\]\r\n1 = 2,1 ; entry 1/u);
  const newCombination = reference.cells.slice();
  newCombination.splice(4, 4, 1, 1, 0, 1);
  const blocked = reconcileBitmapWif(source, {...reference, cells: newCombination});
  assert.equal(blocked.status, 'unrepresentable');
  assert.equal(blocked.source, null);
  assert.deepEqual(blocked.blockedRows.map(({pick}) => pick), [2]);
  assert.match(blocked.blockedRows[0].reason, /原稿已用组合/u);
});

test('public Pankratz 48×24 requires the new pair [1, 2] on pick 1 only', async () => {
  const source = await sample('pankratz-herringbone.wif');
  const original = parseWholeWif(source);
  assert.equal(original.columns, 48);
  assert.equal(original.rows, 24);
  const expectedWif = replaceTreadling(source, original.treadling.map((action, index) => index === 0 ? [1, 2] : action));
  const reference = bitmap(parseWholeWif(expectedWif));
  const defaultResult = {status: 'unrepresentable', source: null, changedRows: [1], changedCells: 12,
    blockedRows: [{pick: 1, reason: '单踏板、原稿已用组合及空动作均不能精确匹配该梭。'}]};
  assert.deepEqual(reconcileBitmapWif(source, reference), defaultResult);
  assert.deepEqual(reconcileBitmapWif(source, reference, {allowNewPairs: false}), defaultResult);
  assert.deepEqual(reconcileBitmapWif(source, reference, {allowNewPairs: true}), {
    status: 'reconciled', source: expectedWif, changedRows: [1], changedCells: 12,
    blockedRows: [], newPairs: [{pick: 1, treadles: [1, 2]}]
  });
});

test('pair fallback respects numeric order, multi-shaft coverage and prior actions in a sinking-shed dual WIF', () => {
  const source = makeWif({shafts: 4, threading: [[1, 2], 1, 2, 3, 4], risingShed: false,
    tieup: [[1], [2], [3], [4], [], [], [], [], [], [1], [2]],
    treadling: [[4, 3, 11], [4], [4], [4], [4], [4]], liftplan: [[4, 3, 2], [4], [4], [4], [4], [4]]});
  const reference = {columns: 5, rows: 6, cells: [
    0, 1, 0, 0, 0,
    0, 1, 0, 0, 0,
    0, 0, 0, 1, 1,
    0, 0, 1, 0, 1,
    0, 0, 0, 1, 1,
    1, 1, 1, 0, 1
  ]};
  const result = reconcileBitmapWif(source, reference, {allowNewPairs: true});
  assert.equal(result.status, 'reconciled');
  assert.deepEqual(result.newPairs, [{pick: 3, treadles: [1, 2]}, {pick: 4, treadles: [1, 3]}, {pick: 5, treadles: [1, 2]}]);
  const replay = parseWholeWif(result.source);
  assert.equal(replay.mode, 'both');
  assert.equal(replay.risingShed, false);
  assert.deepEqual(bitmap(replay), {...reference, cells: Uint8Array.from(reference.cells)});
  assert.deepEqual(replay.treadling, [[4, 3, 11], [3, 4, 11], [1, 2], [1, 3], [1, 2], [3]]);
  assert.deepEqual(replay.liftplan, [[4, 3, 2], [2, 3, 4], [1, 2], [1, 3], [1, 2], [3]]);
  const staticSections = text => readWholeWifSections(text).sections.filter(({name}) => !['TREADLING', 'LIFTPLAN'].includes(name));
  assert.deepEqual(staticSections(result.source), staticSections(source));

  const matching = reconcileBitmapWif(result.source, reference, {allowNewPairs: true});
  assert.equal(matching.status, 'matching');
  assert.deepEqual(matching.newPairs, []);
  const blockedReference = {...reference, cells: [...reference.cells.slice(0, 25), 0, 0, 0, 0, 1]};
  const blocked = reconcileBitmapWif(source, blockedReference, {allowNewPairs: true});
  assert.equal(blocked.status, 'unrepresentable');
  assert.equal(blocked.source, null);
  assert.equal(Object.hasOwn(blocked, 'newPairs'), false);
  assert.deepEqual(blocked.blockedRows.map(({pick}) => pick), [6]);
  assert.match(blocked.blockedRows[0].reason, /任意两块原踏板/u);
});

test('pair fallback enforces the shared budget before emitting any WIF', () => {
  const columns = 1024;
  const rows = 865;
  const source = makeWif({shafts: 6, threading: Array(columns).fill([1, 2, 3, 4, 5, 6]),
    tieup: Array(512).fill([1]), treadling: Array(rows).fill([])});
  const cells = new Uint8Array(columns * rows);
  cells[0] = 1;
  const reference = {columns, rows, cells};
  assert.equal(reconcileBitmapWif(source, reference).status, 'unrepresentable');
  assert.throws(() => reconcileBitmapWif(source, reference, {allowNewPairs: true}), /超出预算；未生成候选/u);
});

test('rejects mismatched shape, sparse/nonbinary data and inconsistent dual WIF', () => {
  const source = makeWif({shafts: 2, threading: [1, 2], liftplan: [[1]]});
  assert.throws(() => reconcileBitmapWif(source, {columns: 1, rows: 2, cells: [1, 0]}), /尺寸必须相同/u);
  assert.throws(() => reconcileBitmapWif(source, {columns: 2, rows: 1, cells: [1]}), /交点数.*尺寸/u);
  for (const cells of [[1, true], [1, ,], Uint8Array.of(1, 2)]) {
    assert.throws(() => reconcileBitmapWif(source, {columns: 2, rows: 1, cells}), /逐格为 0 或 1/u);
  }
  const inconsistent = makeWif({shafts: 2, threading: [1, 1], tieup: [[1]], treadling: [[1]], liftplan: [[1, 2]]});
  assert.throws(() => reconcileBitmapWif(inconsistent, {columns: 2, rows: 1, cells: [1, 1]}), /受动综片不一致/u);
});

test('rejects a dense rewrite beyond budget instead of returning a partial result', () => {
  const columns = 1000;
  const rows = 128;
  const shafts = 64;
  const threading = Array(columns).fill(Array.from({length: shafts}, (_unused, index) => index + 1));
  const source = makeWif({shafts, threading, liftplan: Array(rows).fill([])});
  const cells = new Uint8Array(columns * rows).fill(1, 0, columns);
  assert.throws(() => reconcileBitmapWif(source, {columns, rows, cells}), /超出预算；未生成候选/u);
});
