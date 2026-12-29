import assert from 'node:assert/strict';
import test from 'node:test';
import {paginateCandidateChanges} from '../public/floatkeeper/candidate-change-pages.mjs';

test('pages keep every candidate change exactly once with a bounded slice', () => {
  const changes = Array.from({length: 55}, (_unused, index) => ({row: index, value: 'change-' + index}));
  const pages = Array.from({length: 3}, (_unused, page) => paginateCandidateChanges(changes, page));

  assert.deepEqual(pages.map(result => [result.page, result.pageCount, result.start, result.end, result.items.length]),
    [[0, 3, 1, 24, 24], [1, 3, 25, 48, 24], [2, 3, 49, 55, 7]]);
  assert.deepEqual(pages.flatMap(result => result.items), changes);
  assert.equal(new Set(pages.flatMap(result => result.items)).size, changes.length);
});

test('an out-of-range page clamps to the final page and empty input has no page', () => {
  const changes = Array.from({length: 25}, (_unused, index) => index);
  assert.deepEqual(paginateCandidateChanges(changes, 100).items, [24]);
  assert.deepEqual(paginateCandidateChanges([], 0), {items: [], page: 0, pageCount: 0, total: 0, start: 0, end: 0});
});

test('rejects malformed pagination requests', () => {
  assert.throws(() => paginateCandidateChanges(null, 0), /array/u);
  assert.throws(() => paginateCandidateChanges([], -1), /nonnegative/u);
  assert.throws(() => paginateCandidateChanges([], 0, 0), /positive integer/u);
});
