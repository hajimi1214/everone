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
  verifyReadingProgressContinuation,
  verifyReadingProgressThreadingRepair
} from '../public/floatkeeper/reading-progress.mjs';
import {parseWholeWif, replaceLiftplan, replaceThreading, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';
import {createReadingProgressSheet} from '../public/floatkeeper/reading-progress-sheet.mjs';

const identity = {
  wifSha256: '0123456789abcdef'.repeat(4),
  columns: 24,
  rows: 4,
  risingShed: true,
  shaftOrder: [3, 1, 4, 2]
};

const pankratzSource = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');

async function progressIdentityFor(source, shaftOrder = undefined) {
  const sheet = createPickSheet(source, 3, {shaftOrder});
  const identity = await createReadingIdentity(source, sheet);
  return {wifSha256: identity.wifSha256, columns: identity.columns, rows: identity.rows,
    risingShed: identity.risingShed, shaftOrder: identity.shaftOrder};
}

const previousThreadingLine = '\t02 \t=\u00a03, 01 \t; 同行注记';
const repairedThreadingLine = '\t02 \t=\u00a03,2 \t; 同行注记';
const repairPickLines = ['1=3', '2=0', '3=1', '4=3,1,2', '5=2', '6=3'];

function threadingRepairFixture(mode = 'both', risingShed = true) {
  const treadled = mode !== 'liftplan';
  const lifted = mode !== 'tieup';
  return [
    '\uFEFF[WIF]', 'Version=1.1\nSource Program=Fixture',
    '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'NOTES=yes',
    ...(treadled ? ['TIEUP=yes', 'TREADLING=yes'] : []), ...(lifted ? ['LIFTPLAN=yes'] : []),
    '[WEAVING]', 'Shafts=4', 'Treadles=' + (treadled ? 4 : 0), 'Rising Shed=' + (risingShed ? 'yes' : 'no'),
    '[WARP]', 'Threads=3', '[WEFT]', 'Threads=6',
    '[THREADING]', '1=1', previousThreadingLine, '3=3',
    ...(treadled ? ['[TIEUP]', '1=1', '2=2', '3=3', '4=1', '[TREADLING]', ...repairPickLines] : []),
    ...(lifted ? ['[LIFTPLAN]', ...repairPickLines] : []),
    '[NOTES]', '1=原稿备注'
  ].join('\r\n');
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

test('replaceThreading preserves every byte outside the selected assignment value', () => {
  const source = threadingRepairFixture();
  const repaired = replaceThreading(source, 2, [3, 2]);
  assert.equal(repaired, source.replace(previousThreadingLine, repairedThreadingLine));
  assert.deepEqual(parseWholeWif(repaired).threading, [1, [3, 2], 3]);
  assert.equal(replaceThreading(source, 2, [1, 3]), source);
  for (const column of [0, 4, 1.5, '2']) {
    assert.throws(() => replaceThreading(source, column, [2]), /经线编号/u);
  }
  for (const shafts of [2, [], [0], [5], [2, 2], ['2'], Array(1)]) {
    assert.throws(() => replaceThreading(source, 2, shafts), /综片|shafts/u);
  }
});

for (const [mode, risingShed] of [['liftplan', true], ['tieup', true], ['both', false]]) {
  test('carries a one-thread repair under ' + mode + ' with only future crossing changes', async () => {
    const previousSource = threadingRepairFixture(mode, risingShed);
    const currentSource = previousSource.replace(previousThreadingLine, repairedThreadingLine);
    const shaftOrder = [3, 1, 4, 2];
    const previousIdentity = await progressIdentityFor(previousSource, shaftOrder);
    const currentIdentity = await progressIdentityFor(currentSource, shaftOrder);
    const oldProgress = createReadingProgress(previousIdentity, 2);
    const text = serializeReadingProgress(oldProgress);

    const result = await verifyReadingProgressThreadingRepair(text, previousSource, currentSource, currentIdentity);

    assert.deepEqual(result, {progress: createReadingProgress(currentIdentity, 2),
      column: 2, previousShafts: [3, 1], repairedShafts: [3, 2], changedPicks: [3, 5]});
    assert.notEqual(result.progress.identity.shaftOrder, currentIdentity.shaftOrder);
    assert.equal(serializeReadingProgress(oldProgress), text);
  });
}

test('accepts a changed threading membership with no changed future crossings', async () => {
  const previousSource = threadingRepairFixture('liftplan');
  const currentSource = replaceThreading(previousSource, 1, [1, 4]);
  const previousIdentity = await progressIdentityFor(previousSource);
  const currentIdentity = await progressIdentityFor(currentSource);
  const count = previousIdentity.rows - 1;
  const text = serializeReadingProgress(createReadingProgress(previousIdentity, count));
  assert.deepEqual(await verifyReadingProgressThreadingRepair(text, previousSource, currentSource, currentIdentity), {
    progress: createReadingProgress(currentIdentity, count), column: 1,
    previousShafts: [1], repairedShafts: [1, 4], changedPicks: []
  });
});

test('one-end continuation reports a concrete public-draft future crossing witness', async () => {
  const currentSource = replaceThreading(pankratzSource, 1, [2]);
  const previousIdentity = await progressIdentityFor(pankratzSource);
  const currentIdentity = await progressIdentityFor(currentSource);
  const progress = serializeReadingProgress(createReadingProgress(previousIdentity, 1));
  const result = await verifyReadingProgressThreadingRepair(progress, pankratzSource, currentSource, currentIdentity);

  assert.equal(result.column, 1);
  assert.deepEqual(result.previousShafts, [1]);
  assert.deepEqual(result.repairedShafts, [2]);
  assert.equal(result.progress.completedThrough, 1);
  assert.deepEqual(result.changedPicks, [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24]);
});

test('rejects multiple ends, no membership change and any extra WIF edits', async () => {
  const previousSource = threadingRepairFixture();
  const repaired = replaceThreading(previousSource, 2, [3, 2]);
  const previousIdentity = await progressIdentityFor(previousSource);
  const text = serializeReadingProgress(createReadingProgress(previousIdentity, 2));
  const treadledBlock = repairPickLines.join('\r\n');
  for (const [currentSource, diagnostic] of [
    [previousSource, /完全相同/u],
    [previousSource.replace('3, 01', '1,3'), /综片集合发生变化/u],
    [replaceThreading(repaired, 1, [1, 4]), /只允许一根经线/u],
    [repaired.replace('原稿备注', '另一备注'), /精确生成/u],
    [repaired.replace(repairedThreadingLine, repairedThreadingLine.replace('3,2', '3, 2')), /精确生成/u],
    [repaired.replace('4=1\r\n[TREADLING]', '4=2\r\n[TREADLING]'), /TIEUP 系综.*发生变化/u],
    [repaired.replace('[TREADLING]\r\n' + treadledBlock,
      '[TREADLING]\r\n' + treadledBlock.replace('3=1', '3=4')), /TREADLING 踏法.*发生变化/u],
    [repaired.replace('[LIFTPLAN]\r\n' + treadledBlock,
      '[LIFTPLAN]\r\n' + treadledBlock.replace('4=3,1,2', '4=1,3,2')), /LIFTPLAN 提综.*发生变化/u],
    [repaired.replace('Treadles=4', 'Treadles=5'), /踏板数发生变化/u],
    [repaired.replace('Rising Shed=yes', 'Rising Shed=no'), /升沉综方向发生变化/u],
    [repaired.replace('LIFTPLAN=yes', 'LIFTPLAN=no'), /动作表示结构发生变化/u]
  ]) {
    const currentIdentity = await progressIdentityFor(currentSource);
    await assert.rejects(verifyReadingProgressThreadingRepair(text, previousSource, currentSource, currentIdentity), diagnostic);
  }
});

test('rejects a changed crossing on the last completed pick, as well as zero and full progress', async () => {
  const previousSource = threadingRepairFixture();
  const currentSource = replaceThreading(previousSource, 2, [3, 2]);
  const previousIdentity = await progressIdentityFor(previousSource);
  const currentIdentity = await progressIdentityFor(currentSource);
  for (const [count, diagnostic] of [[0, /仍为零/u], [3, /第 3 梭、第 2 根经线交点发生变化/u],
    [previousIdentity.rows, /全稿末尾/u]]) {
    const text = serializeReadingProgress(createReadingProgress(previousIdentity, count));
    await assert.rejects(verifyReadingProgressThreadingRepair(text, previousSource, currentSource, currentIdentity), diagnostic);
  }

  const actions = parseWholeWif(currentSource).treadling;
  actions[0] = [1, 3];
  const changedPrefix = replaceTreadling(currentSource, actions);
  const text = serializeReadingProgress(createReadingProgress(previousIdentity, 2));
  const changedIdentity = await progressIdentityFor(changedPrefix);
  await assert.rejects(verifyReadingProgressThreadingRepair(text, previousSource, changedPrefix, changedIdentity),
    /第 1 梭、第 1 根经线交点发生变化/u);
});

test('rejects invalid old records and mismatched source identities or shaft orders', async () => {
  const previousSource = threadingRepairFixture();
  const currentSource = replaceThreading(previousSource, 2, [3, 2]);
  const shaftOrder = [3, 1, 4, 2];
  const previousIdentity = await progressIdentityFor(previousSource, shaftOrder);
  const currentIdentity = await progressIdentityFor(currentSource, shaftOrder);
  const progress = createReadingProgress(previousIdentity, 2);
  const text = serializeReadingProgress(progress);
  for (const [oldText, targetIdentity, diagnostic] of [
    [JSON.stringify({...progress, nextPick: 3}), currentIdentity, /nextPick/u],
    [serializeReadingProgress(createReadingProgress(currentIdentity, 2)), currentIdentity, /不一致/u],
    [text, {...currentIdentity, wifSha256: previousIdentity.wifSha256}, /不一致/u],
    [text, {...currentIdentity, columns: 4}, /不一致/u],
    [text, {...currentIdentity, shaftOrder: [1, 2, 3, 4]}, /不一致/u]
  ]) {
    await assert.rejects(verifyReadingProgressThreadingRepair(oldText, previousSource, currentSource, targetIdentity), diagnostic);
  }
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
