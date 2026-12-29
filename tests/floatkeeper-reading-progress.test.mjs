import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createReadingProgress,
  parseReadingProgress,
  registerNextPick,
  returnPreviousPick,
  serializeReadingProgress,
  validateReadingProgress
} from '../public/floatkeeper/reading-progress.mjs';

const identity = {
  wifSha256: '0123456789abcdef'.repeat(4),
  columns: 24,
  rows: 4,
  risingShed: true,
  shaftOrder: [3, 1, 4, 2]
};

test('creates a detached zero cursor and round-trips the explicit JSON format', () => {
  const progress = createReadingProgress(identity);
  assert.deepEqual(progress, {
    format: 'everone-floatkeeper-reading-progress',
    version: 1,
    identity,
    completedThrough: 0,
    nextPick: 0
  });
  assert.notEqual(progress.identity, identity);
  assert.notEqual(progress.identity.shaftOrder, identity.shaftOrder);
  const text = serializeReadingProgress(progress);
  assert.deepEqual(parseReadingProgress(text, identity), progress);
  assert.doesNotMatch(text, /\[WIF\]|Version=1\.1|人员|author|timestamp|时间|自动/iu);
  assert.equal(text.includes('0123456789abcdef'.repeat(4)), true);
});

test('registers only the next 0-based pick and returns a new state, then steps back', () => {
  const initial = createReadingProgress(identity);
  const first = registerNextPick(initial);
  const second = registerNextPick(first, 1);
  assert.equal(initial.completedThrough, 0);
  assert.deepEqual(first, {...initial, completedThrough: 1, nextPick: 1});
  assert.deepEqual(second, {...initial, completedThrough: 2, nextPick: 2});
  const previous = returnPreviousPick(second);
  assert.deepEqual(previous, first);
  assert.throws(() => registerNextPick(first, 0), /nextPick|登记/u);
  assert.throws(() => returnPreviousPick(initial), /退回/u);
});

test('rejects a progress record bound to another WIF identity', () => {
  const progress = createReadingProgress(identity, 2);
  for (const change of [
    {wifSha256: 'f'.repeat(64)},
    {columns: 25},
    {rows: 5},
    {risingShed: false},
    {shaftOrder: [3, 2, 4, 1]},
    {shaftOrder: null}
  ]) {
    assert.throws(() => validateReadingProgress(progress, {...identity, ...change}), /不一致/u);
  }
  assert.throws(() => parseReadingProgress(serializeReadingProgress(progress), {...identity, rows: 3}), /不一致/u);
});

test('rejects tampering, extra fields, malformed identity and sparse data', () => {
  const progress = createReadingProgress(identity, 1);
  const json = serializeReadingProgress(progress);
  const mutations = [
    {...progress, completedThrough: 2},
    {...progress, nextPick: 2},
    {...progress, extra: true},
    {...progress, identity: {...identity, extra: true}},
    {...progress, identity: {...identity, shaftOrder: [3, 1, 4]}},
    {...progress, identity: {...identity, shaftOrder: [3, 1, 4, 4]}},
    {...progress, completedThrough: -1},
    {...progress, completedThrough: identity.rows + 1},
    {...progress, completedThrough: 1.5},
    {...progress, identity: {...identity, wifSha256: 'A'.repeat(64)}}
  ];
  for (const mutation of mutations) assert.throws(() => validateReadingProgress(mutation), /阅读进度|completedThrough|nextPick|身份|shaftOrder/u);
  for (const mutation of mutations) assert.throws(() => parseReadingProgress(JSON.stringify(mutation)), /阅读进度|completedThrough|nextPick|身份|shaftOrder/u);

  const sparse = [3, 1, 4, 2];
  delete sparse[1];
  assert.throws(() => createReadingProgress({...identity, shaftOrder: sparse}), /稠密|空项/u);
  const accessor = Object.defineProperty({...progress}, 'completedThrough', {enumerable: true, get() { throw new Error('read'); }});
  assert.throws(() => validateReadingProgress(accessor), /数据字段/u);
  const sparseRecord = {...progress, identity: {...identity, shaftOrder: sparse}};
  assert.throws(() => validateReadingProgress(sparseRecord), /稠密|空项/u);
});

test('reaches the full draft exactly and rejects movement beyond both boundaries', () => {
  let progress = createReadingProgress(identity);
  for (let pick = 0; pick < identity.rows; pick += 1) {
    assert.equal(progress.nextPick, pick);
    progress = registerNextPick(progress, pick);
  }
  assert.equal(progress.completedThrough, identity.rows);
  assert.equal(progress.nextPick, identity.rows);
  assert.throws(() => registerNextPick(progress), /全稿|下一梭/u);
  const beforeComplete = returnPreviousPick(progress);
  assert.equal(beforeComplete.completedThrough, identity.rows - 1);
  assert.equal(beforeComplete.nextPick, identity.rows - 1);
});
