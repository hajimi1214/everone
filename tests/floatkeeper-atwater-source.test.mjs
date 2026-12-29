import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';

const source = readFileSync(new URL('../public/floatkeeper/samples/atwater-turkey-foot.wif', import.meta.url), 'utf8');

test('Atwater Turkey-Foot No. 3 preserves the 24-end threading, pattern-only repeat, and six-treadle tie-up', () => {
  const draft = parseWholeWif(source);
  const threading = [1, 2, 1, 2, 1, 2, 3, 4, 3, 4, 3, 4, 3, 2, 3, 2, 3, 2, 1, 4, 1, 4, 1, 4];
  const patternOrder = [1, 3, 2, 4];
  const sourceDownPairs = [[1, 2], [2, 3], [3, 4], [1, 4], [2, 4], [1, 3]];
  assert.deepEqual({columns: draft.columns, rows: draft.rows, shafts: draft.shafts, treadles: draft.treadles, risingShed: draft.risingShed},
    {columns: 24, rows: 24, shafts: 4, treadles: 6, risingShed: false});
  assert.deepEqual(draft.threading, threading);
  assert.deepEqual(draft.tieup, sourceDownPairs);
  assert.deepEqual(draft.treadling, Array.from({length: 6}, () => patternOrder.map(treadle => [treadle])).flat());
  assert.deepEqual(draft.effectiveLiftplan, Array.from({length: 6}, () => patternOrder.map(treadle => sourceDownPairs[treadle - 1])).flat());
  assert.ok(draft.treadling.every(pick => pick.length === 1 && pick[0] <= 4));
  assert.equal(draft.mode, 'tieup');
  assert.match(source, /printed pp. 157-158/u);
  assert.match(source, /alternating tabby shots are understood/u);
  assert.match(source, /right-hand Begin mark toward the left/u);
  assert.match(source, /Preserve those down-pairs exactly and set Rising Shed=no/u);
  assert.match(source, /tabby A before pattern shot 1/u);
  assert.match(source, /page\/n116_w1200[.]jpg/u);
  assert.match(source, /source 1 to 3\+4, 2 to 1\+4, 3 to 1\+2, 4 to 2\+3/u);
});
