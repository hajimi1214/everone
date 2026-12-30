import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createWarpWindingPlan} from '../public/floatkeeper/warp-winding.mjs';

const sample = name => readFileSync(new URL('../public/floatkeeper/samples/' + name + '.wif', import.meta.url), 'utf8');
const diamond = sample('weavedraft-diamond-liftplan');
const white = [255, 255, 255];
const ranges = plan => plan.bouts.map(({firstEnd, lastEnd, ends}) => [firstEnd, lastEnd, ends]);

test('public WIF preserves original numbers and exact lengths through short final bouts', () => {
  const plan = createWarpWindingPlan(diamond, {order: 'descending', endsPerBout: 8, lengthPerEndMm: 2750});
  assert.deepEqual(ranges(plan), [[30, 23, 8], [22, 15, 8], [14, 7, 8], [6, 1, 6]]);
  assert.deepEqual(plan.yarns, [{paletteIndex: 2, rgb: [150, 20, 20], ends: 30, lengthMm: 82500}]);
  assert.equal(plan.totalLengthMm, 82500);
  assert.deepEqual(plan.bouts.map(({runs}) => runs.map(run => [run.firstEnd, run.lastEnd, run.ends])),
    ranges(plan).map(range => [range]));
});

test('default, overrides, and unsupported colors remain distinct even if two slots display the same RGB', () => {
  const variant = diamond.replace('2=150,20,20', '2=255,255,255')
    .replace('[WARP COLORS]\n1=2\n2=2\n3=2\n4=2', '[WARP COLORS]\n2=9\n4=1');
  const plan = createWarpWindingPlan(variant, {order: 'ascending', endsPerBout: 3, lengthPerEndMm: 1234});
  assert.deepEqual(plan.bouts[0].runs.map(({firstEnd, lastEnd, paletteIndex}) => [firstEnd, lastEnd, paletteIndex]),
    [[1, 1, 1], [2, 2, null], [3, 3, 1]]);
  assert.deepEqual(plan.bouts[1].runs.map(({firstEnd, lastEnd, paletteIndex}) => [firstEnd, lastEnd, paletteIndex]),
    [[4, 4, 1], [5, 6, 2]]);
  assert.deepEqual(plan.yarns.map(({paletteIndex, rgb, ends, lengthMm}) => [paletteIndex, rgb, ends, lengthMm]),
    [[1, white, 3, 3702], [null, null, 1, 1234], [2, white, 26, 32084]]);
  assert.equal(plan.unknownEnds, 1);
});

test('colorless source is still countable without assuming color or length', () => {
  const plan = createWarpWindingPlan(sample('pankratz-herringbone'), {order: 'ascending', endsPerBout: 19});
  assert.deepEqual(ranges(plan), [[1, 19, 19], [20, 38, 19], [39, 48, 10]]);
  assert.deepEqual(plan.yarns, [{paletteIndex: null, rgb: null, ends: 48, lengthMm: null}]);
  assert.equal(plan.totalLengthMm, null);
  assert.equal(plan.unknownEnds, 48);
});
