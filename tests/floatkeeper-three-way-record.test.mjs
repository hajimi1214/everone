import assert from 'node:assert/strict';
import test from 'node:test';
import {createThreeWayMergeRecord, verifyThreeWayMergeRecord} from '../public/floatkeeper/three-way-record.mjs';
import {parseWholeWif, replacePickSequence} from '../public/floatkeeper/whole-wif.mjs';
import {createThreeWayMergePackage, readThreeWayMergePackage} from '../public/floatkeeper/handoff-package.mjs';

function source(actions, note) {
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', '[WEAVING]', 'Shafts=2', 'Treadles=2',
    'Rising Shed=yes', '[WARP]', 'Threads=2', '[WEFT]', 'Threads=4', '[THREADING]', '1=1', '2=2',
    '[TIEUP]', '1=1', '2=2', '[TREADLING]', ...actions.map((action, row) => (row + 1) + '=' + action),
    '[NOTES]', '1=' + note, ''].join(String.fromCharCode(10));
}

test('version 7 handoff replays the reorder from the original CAD bytes and rejects a different map', async () => {
  const baseWif = source(['1', '2', '1', '2'], 'base');
  const localWif = source(['2', '2', '1', '2'], 'local');
  const returnedWif = source(['2', '1', '1', '1'], 'CAD').replace('[TIEUP]\n1=1\n2=2', '[TIEUP]\n1=2\n2=1');
  const options = {baseWif, localWif, returnedWif};
  const {record, mergedSource} = await createThreeWayMergeRecord(options);
  assert.equal(record.formatVersion, 7);
  assert.deepEqual(record.returnedTreadleMap, [2, 1]);
  assert.deepEqual(record.automaticallyImportedRows, [3]);
  const recordText = JSON.stringify(record);
  const archive = await createThreeWayMergePackage({...options, recordText});
  const reopened = await readThreeWayMergePackage(archive);
  assert.equal(reopened.mergedWif, mergedSource);
  assert.equal(reopened.returnedWif, returnedWif);
  assert.deepEqual(reopened.record.returnedTreadleMap, [2, 1]);
  const modified = JSON.stringify({...record, returnedTreadleMap: [1, 2]});
  await assert.rejects(verifyThreeWayMergeRecord({...options, recordText: modified}), /复算不一致/u);
});

test('version 8 replays an operator-confirmed mapping and its action-only distinctions from ZIP', async () => {
  const baseWif = source(['1', '2', '1', '3'], 'base').replace('Treadles=2', 'Treadles=3')
    .replace('[TIEUP]\n1=1\n2=2', '[TIEUP]\n1=1\n2=1\n3=2');
  const returnedWif = source(['2', '3', '1', '1'], 'CAD').replace('Treadles=2', 'Treadles=3')
    .replace('[TIEUP]\n1=1\n2=2', '[TIEUP]\n1=2\n2=1\n3=1');
  const paths = {baseWif, localWif: baseWif, returnedWif};
  const {record, mergedSource} = await createThreeWayMergeRecord({...paths, returnedTreadleMap: [3, 2, 1]});
  assert.equal(record.formatVersion, 8);
  assert.deepEqual(record.returnedTreadleMap, [3, 2, 1]);
  assert.deepEqual(record.classifications.map(({row, returnedChangedCells}) => [row, returnedChangedCells]), [[1, 0], [2, 0], [3, 2]]);
  const recordText = JSON.stringify(record);
  const reopened = await readThreeWayMergePackage(await createThreeWayMergePackage({...paths, recordText}));
  assert.equal(reopened.mergedWif, mergedSource);
  assert.deepEqual(reopened.record, record);
  const modified = JSON.stringify({...record, returnedTreadleMap: [3, 1, 2]});
  await assert.rejects(verifyThreeWayMergeRecord({...paths, recordText: modified}), /复算不一致/u);
});

test('three-way merge records replay four hashes, pick choices, protection and full-draft scans', async () => {
  const base = source(['1', '2', '1', '2'], 'base');
  const local = source(['2', '2', '1', '2'], 'local');
  const returned = source(['0', '2', '1', '1'], 'returned');
  const {record, mergedSource} = await createThreeWayMergeRecord({baseWif: base, localWif: local, returnedWif: returned,
    returnedConflictRows: [0], lockedPicks: [3], protectedRegions: [{startRow: 1, endRow: 1,
      startColumn: 0, endColumn: 1}], floatLimit: 3});
  assert.equal(typeof mergedSource, 'string');
  assert.equal(record.containsWifText, false);
  assert.equal(record.formatVersion, 4);
  assert.match(record.base.sha256, /^[0-9a-f]{64}$/u);
  assert.match(record.local.sha256, /^[0-9a-f]{64}$/u);
  assert.match(record.returned.sha256, /^[0-9a-f]{64}$/u);
  assert.match(record.candidate.sha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(record.selectedReturnedRows, [1]);
  assert.deepEqual(record.sourceSectionChanges, {localOnly: [], returnedOnly: [], converged: [], divergent: ['NOTES']});
  assert.deepEqual(record.automaticallyImportedRows, []);
  assert.deepEqual(record.skippedLockedRows, [4]);
  assert.deepEqual(record.lockedPicks, [4]);
  assert.equal((await verifyThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(record)})).verified, true);
  const changed = structuredClone(record);
  changed.metrics.merged.violationCount += 1;
  await assert.rejects(verifyThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(changed)}), /复算不一致/u);
  const falseSections = structuredClone(record);
  falseSections.sourceSectionChanges.divergent = [];
  await assert.rejects(verifyThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(falseSections)}), /复算不一致/u);
  await assert.rejects(verifyThreeWayMergeRecord({baseWif: base, localWif: local + ' ',
    returnedWif: returned, recordText: JSON.stringify(record)}), /复算不一致/u);
});

test('version 1, 2 and 3 audit records replay with their original section and pick policies', async () => {
  const base = source(['1', '2', '1', '2'], 'base');
  const local = source(['2', '2', '1', '2'], 'local');
  const returned = source(['0', '2', '1', '1'], 'returned');
  const {record} = await createThreeWayMergeRecord({baseWif: base, localWif: local, returnedWif: returned,
    returnedConflictRows: [0], lockedPicks: [3], protectedRegions: [{startRow: 1, endRow: 1,
      startColumn: 0, endColumn: 1}], floatLimit: 3});
  const versionTwo = structuredClone(record);
  versionTwo.formatVersion = 2;
  delete versionTwo.sourceSectionChanges;
  delete versionTwo.selectedReturnedSections;
  versionTwo.claims.splice(2, 2);
  assert.equal((await verifyThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(versionTwo)})).verified, true);

  const versionThree = structuredClone(record);
  versionThree.formatVersion = 3;
  delete versionThree.selectedReturnedSections;
  versionThree.claims.splice(3, 1);
  assert.equal((await verifyThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(versionThree)})).verified, true);

  const versionOne = structuredClone(versionTwo);
  versionOne.formatVersion = 1;
  delete versionOne.counts.composed;
  delete versionOne.automaticallyComposedRows;
  versionOne.claims[1] = 'The candidate was reparsed and each pick was checked against the selected branch.';
  assert.equal((await verifyThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(versionOne)})).verified, true);
});

test('version 4 record replays selected raw sections without embedding their text', async () => {
  const base = source(['1', '2', '1', '2'], 'base');
  const local = source(['2', '2', '1', '2'], 'local');
  const returned = source(['0', '2', '1', '1'], 'returned');
  const {record, mergedSource} = await createThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, returnedSections: ['NOTES'], lockedPicks: [3], floatLimit: 3});
  assert.equal(record.formatVersion, 4);
  assert.deepEqual(record.selectedReturnedSections, ['NOTES']);
  assert.equal(mergedSource.includes('1=returned'), true);
  assert.equal(mergedSource.includes('1=local'), false);
  assert.equal(JSON.stringify(record).includes('1=returned'), false);
  const verified = await verifyThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(record)});
  assert.equal(verified.verified, true);
  assert.equal(verified.mergedSource, mergedSource);
  const altered = structuredClone(record);
  altered.selectedReturnedSections = [];
  await assert.rejects(verifyThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(altered)}), /复算不一致/u);
});

test('version 5 replay record binds the explicitly selected inserted pick position', async () => {
  const base = source(['1', '2', '1', '2'], 'base');
  const local = source(['2', '2', '1', '2'], 'local');
  const returned = source(['1', '2', '0', '1', '1'], 'returned').replace('Threads=4', 'Threads=5');
  const {record, mergedSource} = await createThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, returnedInsertionIndex: 2, floatLimit: 3});
  assert.equal(record.formatVersion, 5);
  assert.deepEqual(record.alignment, {kind: 'one-returned-insertion', returnedInsertedPick: 3, basePicks: 4, returnedPicks: 5});
  assert.equal(JSON.stringify(record).includes('1=returned'), false);
  const verified = await verifyThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(record)});
  assert.equal(verified.verified, true);
  assert.equal(verified.mergedSource, mergedSource);
  const altered = structuredClone(record);
  altered.alignment.returnedInsertedPick = 2;
  await assert.rejects(verifyThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(altered)}), /复算不一致/u);
});

test('version 6 replay record binds the explicitly selected deleted base pick position', async () => {
  const base = source(['1', '2', '1', '2'], 'base');
  const local = source(['2', '2', '1', '2'], 'local');
  const returned = replacePickSequence(base, parseWholeWif(base).treadling.filter((_pick, row) => row !== 2));
  const {record, mergedSource} = await createThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, returnedDeletionIndex: 2, floatLimit: 3});
  assert.equal(record.formatVersion, 6);
  assert.deepEqual(record.alignment, {kind: 'one-returned-deletion', baseDeletedPick: 3, basePicks: 4, returnedPicks: 3});
  const verified = await verifyThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(record)});
  assert.equal(verified.verified, true);
  assert.equal(verified.mergedSource, mergedSource);
});
