import test from 'node:test';
import assert from 'node:assert/strict';
import { parseManualPath, physicalPoints, svgDimensions } from '../public/jumpweave/path.mjs';

test('manual path retains direction, repeated vertices and every declared stitch', () => {
  assert.deepEqual(parseManualPath('M0,1 L2-3 2,-3 L.5 1e1'), [[0, 1], [2, -3], [2, -3], [.5, 10]]);
  assert.throws(() => parseManualPath('M0 0 L1 1 M2 2 L3 3'));
  assert.throws(() => parseManualPath('M0 0 C1 1 2 2 3 3'));
  assert.throws(() => parseManualPath('M0 0 L1'));
});

test('explicit physical dimensions map SVG endpoints to millimetres without assuming pixels', () => {
  const dimensions = svgDimensions({ width: '100mm', height: '40mm', viewBox: '-10 -20 200 80' });
  assert.deepEqual(physicalPoints([[-10, -20], [190, 60], [90, 20]], dimensions), [[0, 0], [100, 40], [50, 20]]);
  assert.throws(() => svgDimensions({ width: '100', height: '40mm', viewBox: '0 0 100 40' }));
  assert.throws(() => physicalPoints([[200, 70]], dimensions));
});
