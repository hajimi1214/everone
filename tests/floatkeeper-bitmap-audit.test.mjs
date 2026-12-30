import assert from 'node:assert/strict';
import test from 'node:test';
import {compareBitmapCells} from '../public/floatkeeper/bitmap-audit.mjs';

test('bitmap audit identifies exact, horizontal, vertical and inverse alignments', () => {
  const expected = [1, 0, 0, 0, 0, 0];
  assert.deepEqual(compareBitmapCells({expected, actual: expected, columns: 3, rows: 2}).bestTransforms, ['identity']);
  assert.deepEqual(compareBitmapCells({expected, actual: [0, 0, 1, 0, 0, 0], columns: 3, rows: 2}).bestTransforms, ['horizontal']);
  assert.deepEqual(compareBitmapCells({expected, actual: [0, 0, 0, 1, 0, 0], columns: 3, rows: 2}).bestTransforms, ['vertical']);
  assert.deepEqual(compareBitmapCells({expected, actual: [0, 1, 1, 1, 1, 1], columns: 3, rows: 2}).bestTransforms, ['inverse']);
});

test('bitmap audit keeps mismatch witnesses and rejects malformed dimensions', () => {
  const result = compareBitmapCells({expected: [1, 0, 1, 0], actual: [1, 1, 1, 0], columns: 2, rows: 2});
  assert.equal(result.exact, false);
  assert.equal(result.identityMismatchCount, 1);
  assert.equal(result.transforms[0].mismatches[0].row, 1);
  assert.throws(() => compareBitmapCells({expected: [0], actual: [0], columns: 0, rows: 1}));
  assert.throws(() => compareBitmapCells({expected: [0, 2], actual: [0, 1], columns: 2, rows: 1}));
});
