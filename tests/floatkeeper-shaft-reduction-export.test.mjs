import assert from 'node:assert/strict';
import test from 'node:test';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';
import {reduceWholeDraftShafts} from '../public/floatkeeper/shaft-reduction.mjs';
import {exportOrderedShaftWif, exportReducedShaftWif} from '../public/floatkeeper/shaft-reduction-export.mjs';

const LF = String.fromCharCode(10);

function makeWif({risingShed = true, notes = true} = {}) {
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
    'TIEUP=yes', 'TREADLING=yes', notes ? 'NOTES=yes' : '', '[WEAVING]', 'Shafts=2', 'Treadles=2',
    'Rising Shed=' + (risingShed ? 'yes' : 'no'), '[WARP]', 'Threads=4', '[WEFT]', 'Threads=4', '[THREADING]',
    '1=1', '2=2', '3=1', '4=2', '[TIEUP]', '1=1', '2=2', '[TREADLING]', '1=1', '2=2', '3=1', '4=2',
    notes ? '[NOTES]' : '', notes ? '1=keep source note' : ''].filter(line => line !== '').join(LF) + LF;
}

test('rethreaded WIF export preserves cells and source notes', () => {
  const source = makeWif(); const result = reduceWholeDraftShafts(source, 1);
  assert.equal(result.status, 'optimal');
  const output = exportReducedShaftWif(source, result); const parsed = parseWholeWif(output.source);
  assert.equal(parsed.mode, 'liftplan'); assert.equal(parsed.treadling, null); assert.equal(parsed.shafts, 1);
  assert.deepEqual(parsed.cells, result.cells); assert.deepEqual(parsed.threading, result.threading);
  assert.match(output.source, /keep source note/u); assert.match(output.source, /rethreaded derivative/u);
  assert.equal(output.source.includes('[TIEUP]'), false); assert.equal(output.source.includes('[TREADLING]'), false);
});

test('rethreaded WIF export preserves sinking shed and rejects forged result counts', () => {
  const source = makeWif({risingShed: false, notes: false}); const result = reduceWholeDraftShafts(source, 1);
  const output = exportReducedShaftWif(source, result); const parsed = parseWholeWif(output.source);
  assert.equal(parsed.risingShed, false); assert.deepEqual(parsed.cells, result.cells);
  assert.equal(output.source.includes('[NOTES]'), true);
  assert.throws(() => exportReducedShaftWif(source, {...result, changedCells: result.changedCells + 1}), /改格数/u);
});

test('explicit physical order remaps all shaft-bearing WIF sections and keeps the original drawdown', () => {
  for (const mode of ['tieup', 'liftplan', 'both']) {
    const base = makeWif();
    const source = mode === 'tieup' ? base
      : mode === 'both'
        ? base.replace('TIEUP=yes\nTREADLING=yes\nNOTES=yes', 'TIEUP=yes\nTREADLING=yes\nLIFTPLAN=yes\nNOTES=yes')
          .replace('[NOTES]', '[LIFTPLAN]\n1=1\n2=2\n3=1\n4=2\n[NOTES]')
        : base.replace('TIEUP=yes\nTREADLING=yes', 'LIFTPLAN=yes').replace('Treadles=2', 'Treadles=0')
          .replace('[TIEUP]\n1=1\n2=2\n[TREADLING]\n1=1\n2=2\n3=1\n4=2\n', '[LIFTPLAN]\n1=1\n2=2\n3=1\n4=2\n');
    const before = parseWholeWif(source);
    const mapped = exportOrderedShaftWif(source, [2, 1]);
    const after = parseWholeWif(mapped.source);
    assert.equal(after.mode, mode);
    assert.deepEqual(after.threading, before.threading.map(shaft => Array.isArray(shaft)
      ? shaft.map(value => 3 - value) : 3 - shaft));
    assert.deepEqual(after.effectiveLiftplan, before.effectiveLiftplan.map(pick => pick.map(value => 3 - value)
      .sort((left, right) => left - right)));
    assert.deepEqual(after.cells, before.cells);
    assert.equal(after.risingShed, before.risingShed);
    assert.deepEqual(after.treadling, before.treadling);
    assert.match(mapped.source, /output WIF shaft numbers follow user-declared position order/u);
  }
});

test('physical order conversion supports multi-shaft ends and fails closed on invalid orders or mapped comments', () => {
  const source = makeWif().replace('1=1\n2=2', '1=1,2\n2=2,1');
  const before = parseWholeWif(source);
  const mapped = exportOrderedShaftWif(source, [2, 1]);
  const after = parseWholeWif(mapped.source);
  assert.deepEqual(after.threading, before.threading.map(pick => Array.isArray(pick)
    ? pick.map(value => 3 - value) : 3 - pick));
  assert.deepEqual(after.cells, before.cells);
  assert.throws(() => exportOrderedShaftWif(source, [1, 1]), /完整置换/u);
  assert.throws(() => exportOrderedShaftWif(source.replace('[THREADING]', '[THREADING] ; frame 1 is rear'), [2, 1]), /注释/u);
  assert.equal(parseWholeWif(source).threading[0].includes(1), true);
});

test('shaft-number mapping fails closed when the source carries opaque private WIF sections', () => {
  const source = makeWif() + '\n[PRIVATE EXAMPLE CAD CACHE]\nShaftMap=unknown-to-this-editor\n';
  assert.throws(() => exportOrderedShaftWif(source, [2, 1]), /私有节.*不能保证/u);
});
