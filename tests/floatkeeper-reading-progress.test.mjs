import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createPickSheet} from '../public/floatkeeper/pick-sheet.mjs';
import {createReadingIdentity} from '../public/floatkeeper/reading-bookmark.mjs';
import {
  createReadingProgress,
  parseReadingProgress,
  registerNextPick,
  returnPreviousPick,
  serializeReadingProgress,
  validateReadingProgress,
  verifyReadingProgressContinuation
} from '../public/floatkeeper/reading-progress.mjs';
import {parseWholeWif, replaceLiftplan, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';
import {createReadingProgressSheet} from '../public/floatkeeper/reading-progress-sheet.mjs';

const identity = {
  wifSha256: '0123456789abcdef'.repeat(4),
  columns: 24,
  rows: 4,
  risingShed: true,
  shaftOrder: [3, 1, 4, 2]
};

const pankratzSource = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');

async function progressIdentityFor(source) {
  const sheet = createPickSheet(source);
  const identity = await createReadingIdentity(source, sheet);
  return {wifSha256: identity.wifSha256, columns: identity.columns, rows: identity.rows,
    risingShed: identity.risingShed, shaftOrder: identity.shaftOrder};
}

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

test('continues the public Pankratz WIF only when a later action changes', async () => {
  const previous = parseWholeWif(pankratzSource);
  const actions = previous.treadling.map(pick => [...pick]);
  actions[4] = [2];
  const currentSource = replaceTreadling(pankratzSource, actions);
  const previousIdentity = await progressIdentityFor(pankratzSource);
  const currentIdentity = await progressIdentityFor(currentSource);
  const oldProgress = createReadingProgress(previousIdentity, 4);
  const snapshot = structuredClone(oldProgress);

  const continued = await verifyReadingProgressContinuation(serializeReadingProgress(oldProgress),
    pankratzSource, currentSource, currentIdentity);

  assert.deepEqual(continued, createReadingProgress(currentIdentity, 4));
  assert.deepEqual(oldProgress, snapshot);
  assert.notEqual(continued.identity.wifSha256, oldProgress.identity.wifSha256);
});

test('rejects an action edit inside the registered prefix', async () => {
  const previous = parseWholeWif(pankratzSource);
  const actions = previous.treadling.map(pick => [...pick]);
  actions[1] = [3];
  const currentSource = replaceTreadling(pankratzSource, actions);
  const currentIdentity = await progressIdentityFor(currentSource);
  const progress = createReadingProgress(await progressIdentityFor(pankratzSource), 4);

  await assert.rejects(verifyReadingProgressContinuation(serializeReadingProgress(progress),
    pankratzSource, currentSource, currentIdentity), /已登记前 4 梭.*原始动作/u);
});

test('rejects structure changes even when the changed action is after the prefix', async () => {
  const previous = parseWholeWif(pankratzSource);
  const actions = previous.treadling.map(pick => [...pick]);
  actions[4] = [2];
  const actionChanged = replaceTreadling(pankratzSource, actions);
  const structuralChanged = actionChanged.replace(/(\[THREADING\][\r\n]+1=)1/u, (_match, prefix) => prefix + '2');
  const currentIdentity = await progressIdentityFor(structuralChanged);
  const progress = createReadingProgress(await progressIdentityFor(pankratzSource), 4);

  await assert.rejects(verifyReadingProgressContinuation(serializeReadingProgress(progress),
    pankratzSource, structuralChanged, currentIdentity), /THREADING.*穿综结构/u);
});

test('rejects zero and full old progress before attempting continuation', async () => {
  const previous = parseWholeWif(pankratzSource);
  const actions = previous.treadling.map(pick => [...pick]);
  actions[4] = [2];
  const currentSource = replaceTreadling(pankratzSource, actions);
  const previousIdentity = await progressIdentityFor(pankratzSource);
  const currentIdentity = await progressIdentityFor(currentSource);

  await assert.rejects(verifyReadingProgressContinuation(serializeReadingProgress(
    createReadingProgress(previousIdentity, 0)), pankratzSource, currentSource, currentIdentity), /零.*不能续接/u);
  await assert.rejects(verifyReadingProgressContinuation(serializeReadingProgress(
    createReadingProgress(previousIdentity, previous.rows)), pankratzSource, currentSource, currentIdentity), /全稿末尾/u);
});

test('uses native LIFTPLAN actions and rejects a changed earlier row', async () => {
  const previousSource = `[WIF]\nVersion=1.1\nSource Program=Fixture\n[CONTENTS]\nWEAVING=yes\nWARP=yes\nWEFT=yes\nTHREADING=yes\nLIFTPLAN=yes\n[WEAVING]\nShafts=3\nTreadles=0\nRising Shed=yes\n[WARP]\nThreads=4\n[WEFT]\nThreads=5\n[THREADING]\n1=1\n2=2\n3=3\n4=1\n[LIFTPLAN]\n1=1\n2=2\n3=3\n4=1\n5=2\n`;
  const previous = parseWholeWif(previousSource);
  const actions = previous.liftplan.map(pick => [...pick]);
  actions[3] = [1, 3];
  const currentSource = replaceLiftplan(previousSource, actions);
  const previousIdentity = await progressIdentityFor(previousSource);
  const currentIdentity = await progressIdentityFor(currentSource);
  const progress = createReadingProgress(previousIdentity, 3);
  const continued = await verifyReadingProgressContinuation(serializeReadingProgress(progress),
    previousSource, currentSource, currentIdentity);

  assert.deepEqual(continued, createReadingProgress(currentIdentity, 3));

  const earlier = previous.liftplan.map(pick => [...pick]);
  earlier[1] = [1, 2];
  const earlierSource = replaceLiftplan(previousSource, earlier);
  const earlierIdentity = await progressIdentityFor(earlierSource);
  await assert.rejects(verifyReadingProgressContinuation(serializeReadingProgress(progress),
    previousSource, earlierSource, earlierIdentity), /已登记前 3 梭.*原始动作/u);
});

test('creates a printable continuation sheet bound to the current WIF and explicit progress', async () => {
  const sheet = createPickSheet(pankratzSource);
  const currentIdentity = await progressIdentityFor(pankratzSource);
  const progress = createReadingProgress(currentIdentity, 4);
  const html = await createReadingProgressSheet({sheet, progress, source: pankratzSource});

  assert.match(html, /现场续织清单/u);
  assert.match(html, /data-pick="1" data-state="completed"/u);
  assert.match(html, /data-pick="4" data-state="completed"/u);
  assert.match(html, /data-pick="5" data-state="next"/u);
  assert.match(html, /已登记连续完成第 1–4 梭；下一梭为第 5 梭/u);
  assert.match(html, new RegExp(currentIdentity.wifSha256, 'u'));
  assert.doesNotMatch(html, /\[WIF\]|Version=1.1|THREADING|TREADLING/u);
  assert.doesNotMatch(html, /javascript:/iu);
  assert.doesNotMatch(html, new RegExp('https?://', 'iu'));
  await assert.rejects(createReadingProgressSheet({sheet, progress, source: pankratzSource.replace('1=1', '1=2')}), /不一致/u);
});

test('creates a remaining original-treadle sheet without renumbering picks', async () => {
  const sheet = createPickSheet(pankratzSource);
  const identity = await progressIdentityFor(pankratzSource);
  const progress = createReadingProgress(identity, 2);
  const html = await createReadingProgressSheet({sheet, progress, source: pankratzSource, mode: 'treadles', scope: 'remaining'});

  assert.match(html, /范围：仅列剩余梭/u);
  assert.match(html, /逐梭动作 · 原稿踏板/u);
  assert.doesNotMatch(html, /data-pick="1"|data-pick="2"/u);
  assert.match(html, /data-pick="3" data-state="next"/u);
  assert.match(html, /踩 3/u);
  assert.match(html, /抬起综片（原 WIF 综号）/u);
  assert.doesNotMatch(html, /javascript:|https?:\/\//iu);

  await assert.rejects(createReadingProgressSheet({sheet, progress: createReadingProgress(identity, sheet.rows),
    source: pankratzSource, scope: 'remaining'}), /没有剩余梭/u);
});
