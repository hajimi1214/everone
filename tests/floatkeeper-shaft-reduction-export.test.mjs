import assert from 'node:assert/strict';
import test from 'node:test';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';
import {reduceWholeDraftShafts} from '../public/floatkeeper/shaft-reduction.mjs';
import {exportReducedShaftWif} from '../public/floatkeeper/shaft-reduction-export.mjs';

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
