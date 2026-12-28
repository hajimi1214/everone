import assert from 'node:assert/strict';
import test from 'node:test';
import {reduceWholeDraftShafts} from '../public/floatkeeper/shaft-reduction.mjs';
import {optimizeReducedShaftFloats} from '../public/floatkeeper/shaft-reduction-float.mjs';
import {exportReducedShaftWif} from '../public/floatkeeper/shaft-reduction-export.mjs';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';
import {scanWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';

const LF = String.fromCharCode(10);

function source() {
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
    'TIEUP=yes', 'TREADLING=yes', 'NOTES=yes', '[WEAVING]', 'Shafts=2', 'Treadles=2', 'Rising Shed=yes',
    '[WARP]', 'Threads=4', '[WEFT]', 'Threads=4', '[THREADING]', '1=1', '2=2', '3=1', '4=2',
    '[TIEUP]', '1=1', '2=2', '[TREADLING]', '1=1', '2=2', '3=1', '4=2', '[NOTES]', '1=test', ''].join(LF);
}

test('fixed rethreaded threading DP finds the exact F-feasible least-edit liftplan', () => {
  const input = source(); const reduction = reduceWholeDraftShafts(input, 1);
  const result = optimizeReducedShaftFloats(input, reduction, 4, {lockedPicks: [], protectedRegions: []});
  assert.equal(result.status, 'optimal'); assert.equal(result.feasible, true);
  assert.equal(result.minimumPenalty, 0); assert.equal(result.changedCells, 8);
  assert.equal(result.scope, 'fixed-rethreaded-threading-all-picks'); assert.equal(result.sourceShafts.length, 2);
  const output = exportReducedShaftWif(input, result);
  assert.deepEqual(parseWholeWif(output.source).cells, result.cells);
});

test('fixed reduced-shaft DP matches a separate exhaustive all-picks action oracle', () => {
  const input = source(); const reduction = reduceWholeDraftShafts(input, 2); const limit = 3;
  const result = optimizeReducedShaftFloats(input, reduction, limit, {lockedPicks: [], protectedRegions: []});
  const original = parseWholeWif(input); let bestPenalty = Infinity; let bestEdits = Infinity;
  for (let path = 0; path < 1 << (reduction.shaftCount * original.rows); path += 1) {
    const liftplan = []; const cells = [];
    for (let row = 0; row < original.rows; row += 1) {
      const action = (path >>> (row * reduction.shaftCount)) & ((1 << reduction.shaftCount) - 1);
      const pick = [];
      for (let shaft = 1; shaft <= reduction.shaftCount; shaft += 1) if (action & (1 << (shaft - 1))) pick.push(shaft);
      liftplan.push(pick);
      for (const shaft of reduction.threading) cells.push(Number(pick.includes(shaft) === original.risingShed));
    }
    const analysis = scanWholeDraft({columns: original.columns, rows: original.rows, cells}, limit);
    const penalty = analysis.violations.reduce((sum, span) => sum + span.length - limit, 0);
    const edits = cells.reduce((sum, value, index) => sum + Number(value !== original.cells[index]), 0);
    if (penalty < bestPenalty || penalty === bestPenalty && edits < bestEdits) { bestPenalty = penalty; bestEdits = edits; }
  }
  assert.equal(result.minimumPenalty, bestPenalty);
  assert.equal(result.minimumChangedCells, bestEdits);
});

test('fixed rethreaded threading respects protected crossings and reports an infeasible domain', () => {
  const input = source(); const reduction = reduceWholeDraftShafts(input, 1);
  const result = optimizeReducedShaftFloats(input, reduction, 1, {lockedPicks: [0, 1, 2, 3], protectedRegions: []});
  assert.equal(result.status, 'infeasible'); assert.equal(result.reason, 'protected-crossing-conflict');
});
