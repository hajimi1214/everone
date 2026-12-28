import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';
import {scanWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {suggestTreadlingRepair} from '../public/floatkeeper/whole-repair.mjs';

test('licensed WIF matches every crossing from the complete published Pankratz parameters and needs no F=3 repair', () => {
  const source = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  const draft = parseWholeWif(source);
  const tieupByShaft = [[1, 0, 0, 1], [1, 1, 0, 0], [0, 1, 1, 0], [0, 0, 1, 1]];
  const threading = Array(3).fill([0, 1, 2, 3, 0, 1, 2, 3, 1, 0, 3, 2, 1, 0, 3, 2]).flat();
  const expectedCells = Array.from({length: 24}, (_unused, row) => threading.map(shaft => tieupByShaft[shaft][row % 4])).flat();
  assert.deepEqual({columns: draft.columns, rows: draft.rows, shafts: draft.shafts, treadles: draft.treadles},
    {columns: 48, rows: 24, shafts: 4, treadles: 4});
  assert.equal(draft.risingShed, true);
  assert.deepEqual(draft.threading, threading.map(shaft => shaft + 1));
  assert.deepEqual(draft.cells, expectedCells);
  const analysis = scanWholeDraft({columns: draft.columns, rows: draft.rows, cells: draft.cells}, 3);
  assert.equal(analysis.longestWarp, 2);
  assert.equal(analysis.longestWeft, 2);
  assert.equal(analysis.violations.length, 0);
  const repair = suggestTreadlingRepair(draft, 3, {startPick: 0, endPick: 23, maxChanges: 8});
  assert.deepEqual(repair.changes, []);
  assert.deepEqual(repair.cells, expectedCells);
  assert.match(source, /License: CC BY 4[.]0/u);
});
