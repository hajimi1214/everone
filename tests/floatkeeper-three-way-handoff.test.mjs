import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {mergeThreeWayWifHandoff, reviewThreeWayWifHandoff, suggestReturnedPickInsertions} from '../public/floatkeeper/three-way-handoff.mjs';
import {scanWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {parseWholeWif, replacePickSequence, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

function source({actions = ['1=1', '2=2', '3=1', '4=2'], tieup = ['1=1', '2=2'],
  treadles = 2, note = 'local notes'} = {}) {
  return ['[WIF]', 'Version=1.1', 'Source Program=three-way test', '[CONTENTS]', 'WEAVING=yes',
    'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', 'NOTES=yes',
    '[WEAVING]', 'Shafts=2', 'Treadles=' + treadles, 'Rising Shed=yes', '[WARP]', 'Threads=4',
    '[WEFT]', 'Threads=4', '[THREADING]', '1=1', '2=1', '3=2', '4=2', '[TIEUP]',
    ...tieup, '[TREADLING]', ...actions, '[NOTES]', '1=' + note, ''].join('\n');
}

function row(model, index) {
  return model.cells.slice(index * model.columns, (index + 1) * model.columns);
}

test('real Pankratz herringbone survives a CAD-style treadle permutation without false pick changes', async () => {
  const base = (await readFile(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8'))
    .replaceAll('\r\n', '\n');
  const model = parseWholeWif(base);
  const cadTieup = base.replace('[TIEUP]\n1=1,2\n2=2,3\n3=3,4\n4=1,4', '[TIEUP]\n1=4,3\n2=2,1\n3=4,1\n4=3,2');
  const map = [3, 1, 4, 2];
  const returned = replaceTreadling(cadTieup, model.treadling.map(pick => pick.map(treadle => map.indexOf(treadle) + 1)));
  assert.equal(model.cells.length, 1152);
  assert.deepEqual(parseWholeWif(returned).cells, model.cells);
  const localPicks = model.treadling.map((pick, index) => index === 1 ? [1] : pick);
  const local = replaceTreadling(base, localPicks);
  const review = reviewThreeWayWifHandoff(base, local, returned);
  assert.deepEqual(review.returnedTreadleMap, map);
  assert.deepEqual(review.entries.map(entry => [entry.row, entry.kind]), [[1, 'local-only']]);
  const merged = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned, lockedPicks: [1]});
  assert.equal(merged.source, local);
  assert.equal(merged.changedCells, 0);
});

test('normalized dual representations preserve the actual CAD edit and local locks', () => {
  const dual = (wif, lifts) => wif.replace('TIEUP=yes', 'TIEUP=yes\nLIFTPLAN=yes')
    + '[LIFTPLAN]\n' + lifts.map((pick, index) => (index + 1) + '=' + pick).join('\n') + '\n';
  const base = dual(source(), ['1', '2', '1', '2']);
  const local = replaceTreadling(base, [[1], [1], [1], [2]]);
  const returned = dual(source({tieup: ['1=2', '2=1'], actions: ['1=2', '2=1', '3=1,2', '4=1']}), ['1', '2', '1,2', '2']);
  const reviewed = reviewThreeWayWifHandoff(base, local, returned);
  assert.deepEqual(reviewed.returnedTreadleMap, [2, 1]);
  assert.deepEqual(reviewed.automaticallyImportedRows, [2]);
  const options = {baseWif: base, localWif: local, returnedWif: returned, lockedPicks: [1]};
  const merged = parseWholeWif(mergeThreeWayWifHandoff(options).source);
  assert.deepEqual(merged.tieup, [[1], [2]]);
  assert.deepEqual(merged.treadling, [[1], [1], [1, 2], [2]]);
  assert.deepEqual(merged.liftplan, merged.treadling);
  assert.throws(() => mergeThreeWayWifHandoff({...options,
    protectedRegions: [{startRow: 2, endRow: 2, startColumn: 2, endColumn: 3}]}), /保护花块内/u);
});

test('changed tie-up sets reject and duplicate treadle signatures wait for an explicit mapping', () => {
  const base = source();
  const different = source({tieup: ['1=1,2', '2=2']});
  assert.throws(() => reviewThreeWayWifHandoff(base, base, different), /不能按梭合并/u);
  assert.throws(() => reviewThreeWayWifHandoff(base, base, different, {returnedTreadleMap: [1, 2]}), /不能按给定踏板映射/u);

  const duplicate = source({treadles: 3, tieup: ['1=1', '2=1', '3=2'], actions: ['1=1', '2=2', '3=1', '4=3']});
  const returned = source({treadles: 3, tieup: ['1=2', '2=1', '3=1'], actions: ['1=2', '2=3', '3=1', '4=1']});
  const pending = reviewThreeWayWifHandoff(duplicate, duplicate, returned);
  assert.equal(pending.status, 'treadle-mapping-required');
  assert.equal(pending.entries, undefined);
  assert.deepEqual(pending.treadleMappingChoices, [[3], [1, 2], [1, 2]]);
  assert.deepEqual(pending.uniqueTreadleMap, [3, null, null]);

  const options = {baseWif: duplicate, localWif: duplicate, returnedWif: returned};
  assert.throws(() => mergeThreeWayWifHandoff(options), /请先逐项指定/u);
  assert.throws(() => mergeThreeWayWifHandoff({...options, returnedTreadleMap: [3, 1, 1]}), /恰好对应一次/u);
  assert.throws(() => mergeThreeWayWifHandoff({...options, returnedTreadleMap: [2, 1, 3]}), /受动综集合必须完全一致/u);
  const first = reviewThreeWayWifHandoff(duplicate, duplicate, returned, {returnedTreadleMap: [3, 1, 2]});
  assert.equal(first.explicitTreadleMap, true);
  assert.deepEqual(first.automaticallyImportedRows, [2]);
  const second = reviewThreeWayWifHandoff(duplicate, duplicate, returned, {returnedTreadleMap: [3, 2, 1]});
  assert.deepEqual(second.automaticallyImportedRows, [0, 1, 2]);
  const kept = mergeThreeWayWifHandoff({...options, returnedTreadleMap: [3, 2, 1], lockedPicks: [0]});
  const candidate = parseWholeWif(kept.source);
  assert.deepEqual(candidate.tieup, [[1], [1], [2]]);
  assert.deepEqual(candidate.treadling, [[1], [1], [3], [3]]);
  assert.deepEqual(kept.skippedLockedRows, [0]);
  assert.equal(kept.changedCells, 4);
});


test('three-way comparison identifies independent, converged and pick-level conflicting edits', () => {
  const base = source();
  const local = source({actions: ['1=2', '2=2', '3=1', '4=2']});
  const returned = source({actions: ['1=1', '2=0', '3=1', '4=1']});
  const review = reviewThreeWayWifHandoff(base, local, returned);
  assert.deepEqual(review.counts, {unchanged: 1, localOnly: 1, returnedOnly: 2, converged: 0, conflict: 0, composed: 0});
  assert.deepEqual(review.automaticallyImportedRows, [1, 3]);
  assert.deepEqual(review.conflictRows, []);
  assert.deepEqual(review.entries.map(entry => [entry.row, entry.kind]), [[0, 'local-only'], [1, 'returned-only'], [3, 'returned-only']]);

  const converged = reviewThreeWayWifHandoff(base,
    source({actions: ['1=1', '2=0', '3=1', '4=2']}), returned);
  assert.equal(converged.counts.converged, 1);
  assert.equal(converged.entries.find(entry => entry.row === 1).kind, 'converged');

  const conflict = reviewThreeWayWifHandoff(base, local,
    source({actions: ['1=0', '2=2', '3=1', '4=2']}));
  assert.equal(conflict.counts.conflict, 1);
  assert.deepEqual(conflict.conflictRows, [0]);
  assert.equal(conflict.entries.find(entry => entry.row === 0).branchDisagreementCells > 0, true);
});

test('one manually aligned CAD insertion survives three-way merge while existing picks follow their base identities', () => {
  const base = source();
  const local = source({actions: ['1=2', '2=2', '3=1', '4=2']});
  const returned = source().replace('[WEFT]\nThreads=4', '[WEFT]\nThreads=5')
    .replace('[TREADLING]\n1=1\n2=2\n3=1\n4=2', '[TREADLING]\n1=1\n2=2\n3=0\n4=1\n5=1');
  const suggestions = suggestReturnedPickInsertions(base, returned);
  assert.equal(suggestions.returnedRows, 5);
  assert.equal(suggestions.candidates.length, 5);
  assert.equal(suggestions.candidates.find(entry => entry.returnedInsertedPick === 3).best, true);
  const required = reviewThreeWayWifHandoff(base, local, returned);
  assert.equal(required.status, 'alignment-required');
  assert.equal(required.counts, undefined);
  const review = reviewThreeWayWifHandoff(base, local, returned, {returnedInsertionIndex: 2});
  assert.equal(review.returnedInsertedPick, 3);
  assert.equal(review.rows, 4);
  assert.equal(review.returnedRows, 5);
  assert.equal(review.counts.localOnly, 1);
  assert.equal(review.counts.returnedOnly, 1);
  assert.equal(review.selectableReturnedSections.includes('WEFT'), false);

  const merged = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    returnedInsertionIndex: 2});
  const parsed = parseWholeWif(merged.source);
  assert.equal(parsed.rows, 5);
  assert.deepEqual(parsed.treadling, [[2], [2], [], [1], [1]]);
  assert.deepEqual(merged.changedRows.map(entry => entry.row), [3]);
  assert.equal(merged.returnedInsertedPick, 3);
  assert.throws(() => mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    returnedInsertionIndex: 2, protectedRegions: [{startRow: 1, endRow: 3, startColumn: 0, endColumn: 3}]}), /插入梭落在保护花块内/u);
  const perPickColors = base.replace('WEFT=yes', 'WEFT=yes\nWEFT COLORS=yes').replace('[TIEUP]', '[WEFT COLORS]\n2=1\n[TIEUP]');
  const returnedWithColors = returned.replace('WEFT=yes', 'WEFT=yes\nWEFT COLORS=yes').replace('[TIEUP]', '[WEFT COLORS]\n2=1\n[TIEUP]');
  assert.throws(() => reviewThreeWayWifHandoff(perPickColors, perPickColors, returnedWithColors), /逐梭编号/u);
});

test('one manually aligned CAD deletion removes only an unchanged base pick and preserves local edits around it', () => {
  const base = source();
  const local = source({actions: ['1=2', '2=2', '3=1', '4=2']});
  const returned = replacePickSequence(base, parseWholeWif(base).treadling.filter((_pick, row) => row !== 2));
  const required = reviewThreeWayWifHandoff(base, local, returned);
  assert.equal(required.status, 'alignment-required');
  assert.equal(required.alignmentKind, 'deletion');
  assert.equal(required.alignmentCandidates.length, 4);
  const review = reviewThreeWayWifHandoff(base, local, returned, {returnedDeletionIndex: 2});
  assert.equal(review.returnedDeletedPick, 3);
  assert.equal(review.rows, 3);
  assert.equal(review.returnedRows, 3);
  const merged = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    returnedDeletionIndex: 2});
  const parsed = parseWholeWif(merged.source);
  assert.equal(parsed.rows, 3);
  assert.deepEqual(parsed.treadling, [[2], [2], [2]]);
  assert.equal(merged.returnedDeletedPick, 3);
  assert.throws(() => mergeThreeWayWifHandoff({baseWif: base, localWif: replaceTreadling(local, [[1], [2], [2], [2]]),
    returnedWif: returned, returnedDeletionIndex: 2}), /本机分支修改/u);
  assert.throws(() => mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    returnedDeletionIndex: 2, protectedRegions: [{startRow: 2, endRow: 2, startColumn: 0, endColumn: 3}]}), /保护花块/u);
});

test('review names non-action section changes while the merged WIF keeps all local text', () => {
  const base = source({note: 'base note'});
  const local = source({note: 'local note'}).replace('Threads=4\n[WEFT]', 'Threads=4 ; local winding note\n[WEFT]');
  const returned = source({note: 'CAD note'}).replace('Source Program=three-way test', 'Source Program=CAD return');
  const localModel = parseWholeWif(local);
  const localActions = localModel.treadling.map((actions, index) => index === 0 ? [2] : actions);
  const localWithAction = replaceTreadling(local, localActions);
  const review = reviewThreeWayWifHandoff(base, localWithAction, returned);
  assert.deepEqual(review.sourceSectionChanges, {localOnly: ['WARP'], returnedOnly: ['WIF'],
    converged: [], divergent: ['NOTES']});
  assert.equal(['TREADLING', 'LIFTPLAN'].some(name => Object.values(review.sourceSectionChanges).flat().includes(name)), false);
  const merged = mergeThreeWayWifHandoff({baseWif: base, localWif: localWithAction, returnedWif: returned});
  assert.equal(merged.source, localWithAction);
  assert.match(merged.source, /Source Program=three-way test/u);
  assert.match(merged.source, /local winding note/u);
  assert.match(merged.source, /1=local note/u);
  assert.doesNotMatch(merged.source, /CAD return|CAD note/u);
});

test('explicitly selected eligible CAD sections replace only those local source sections', () => {
  const base = source({note: 'base note'});
  const local = source({note: 'local note'});
  const returned = source({note: 'CAD note'}).replace('Source Program=three-way test', 'Source Program=CAD return');
  const review = reviewThreeWayWifHandoff(base, local, returned);
  assert.deepEqual(review.selectableReturnedSections, ['NOTES', 'WIF']);
  const kept = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned});
  assert.equal(kept.source, local);
  const selected = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    returnedSections: ['NOTES']});
  assert.equal(selected.source.includes('1=CAD note'), true);
  assert.equal(selected.source.includes('Source Program=three-way test'), true);
  assert.deepEqual(selected.selectedReturnedSections, ['NOTES']);
  assert.deepEqual(parseWholeWif(selected.source).cells, parseWholeWif(local).cells);
  const returnedWithoutNotes = returned.replace('NOTES=yes', 'NOTES=no').replace('[NOTES]\n1=CAD note\n', '');
  const removed = mergeThreeWayWifHandoff({baseWif: base, localWif: local,
    returnedWif: returnedWithoutNotes, returnedSections: ['CONTENTS', 'NOTES']});
  assert.doesNotMatch(removed.source, /1=local note/u);
  const localWithFollowingSection = local + '[WARP COLORS]\n1=1\n';
  const returnedWithoutFinalNewline = returned.replace(/\n$/u, '');
  const replacedBeforeLocalSection = mergeThreeWayWifHandoff({baseWif: base, localWif: localWithFollowingSection,
    returnedWif: returnedWithoutFinalNewline, returnedSections: ['NOTES']});
  assert.match(replacedBeforeLocalSection.source, /1=CAD note\n\[WARP COLORS\]/u);
  assert.deepEqual(parseWholeWif(replacedBeforeLocalSection.source).cells, parseWholeWif(local).cells);
  assert.throws(() => mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    returnedSections: ['WEAVING']}), /非动作 WIF 节/u);
});

test('merge applies returned-only picks, keeps local edits and preserves local non-action WIF text', () => {
  const base = source({note: 'base note'});
  const local = source({actions: ['1=2', '2=2', '3=1', '4=2'], note: 'private local note'});
  const returned = source({actions: ['1=1', '2=0', '3=1', '4=1'], note: 'CAD return note'});
  const merged = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned});
  const result = parseWholeWif(merged.source);
  assert.equal(result.cells.length, 16);
  assert.deepEqual(row(result, 0), row(parseWholeWif(local), 0));
  assert.deepEqual(row(result, 1), row(parseWholeWif(returned), 1));
  assert.deepEqual(row(result, 3), row(parseWholeWif(returned), 3));
  assert.match(merged.source, /1=private local note/u);
  assert.doesNotMatch(merged.source, /CAD return note/u);
  assert.deepEqual(merged.selectedRows, [1, 3]);
  assert.deepEqual(merged.automaticallyImportedRows, [1, 3]);
  assert.equal(merged.changedCells > 0, true);
});

test('conflict choices default to local and importing one is explicit and fully rechecked', () => {
  const base = source();
  const local = source({actions: ['1=2', '2=2', '3=1', '4=2']});
  const returned = source({actions: ['1=0', '2=2', '3=1', '4=2']});
  const kept = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned});
  assert.equal(kept.source, local);
  assert.deepEqual(kept.keptLocalConflictRows, [0]);
  assert.deepEqual(kept.returnedConflictRows, []);
  const chosen = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    returnedConflictRows: [0]});
  assert.deepEqual(row(parseWholeWif(chosen.source), 0), row(parseWholeWif(returned), 0));
  assert.deepEqual(chosen.returnedConflictRows, [0]);
  assert.deepEqual(chosen.keptLocalConflictRows, []);
  assert.throws(() => mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    returnedConflictRows: [1]}), /互相冲突/u);
  assert.throws(() => mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    returnedConflictRows: [0, 0]}), /不能重复/u);
});

test('protected picks, protected blocks and changed structure reject before returning a merge', () => {
  const base = source();
  const local = source();
  const returned = source({actions: ['1=1', '2=2', '3=1', '4=1']});
  const keptLocked = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    lockedPicks: [3]});
  assert.deepEqual(keptLocked.skippedLockedRows, [3]);
  assert.deepEqual(keptLocked.automaticallyImportedRows, []);
  assert.equal(keptLocked.source, local);
  assert.throws(() => mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    protectedRegions: [{startRow: 3, endRow: 3, startColumn: 0, endColumn: 3}]}), /保护花块/u);
  assert.throws(() => reviewThreeWayWifHandoff(base, local,
    source({actions: ['1=1', '2=2', '3=1', '4=1']}).replace('[TIEUP]\n1=1', '[TIEUP]\n1=2')),
  /动作表示|系综/u);
  const oneDeleted = reviewThreeWayWifHandoff(base, local,
    source({actions: ['1=1', '2=2', '3=1', '4=1']}).replace('[WEFT]\nThreads=4', '[WEFT]\nThreads=3')
      .replace('3=1\n4=1', '3=1'));
  assert.equal(oneDeleted.status, 'alignment-required');
  assert.equal(oneDeleted.alignmentKind, 'deletion');
});

test('individually valid branch edits can create a new F violation only after merging', () => {
  const make = actions => ['[WIF]', 'Version=1.1', 'Source Program=merge-boundary test', '[CONTENTS]',
    'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes',
    '[WEAVING]', 'Shafts=2', 'Treadles=2', 'Rising Shed=yes', '[WARP]', 'Threads=1',
    '[WEFT]', 'Threads=4', '[THREADING]', '1=1', '[TIEUP]', '1=1', '2=2', '[TREADLING]',
    ...actions.map((action, index) => (index + 1) + '=' + action), ''].join('\n');
  const base = make(['2', '1', '1', '2']);
  const local = make(['2', '2', '1', '2']);
  const returned = make(['2', '1', '2', '2']);
  const merge = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned, floatLimit: 3});
  const scan = draft => scanWholeDraft({columns: draft.columns, rows: draft.rows, cells: draft.cells}, 3);
  assert.equal(scan(parseWholeWif(local)).violationCount, 0);
  assert.equal(scan(parseWholeWif(returned)).violationCount, 0);
  const merged = scan(parseWholeWif(merge.source));
  assert.equal(merged.violationCount, 1);
  assert.equal(merged.longestWarp, 4);
  assert.equal(merge.changedRows.length, 1);
});

test('action-only branch changes are still merged when duplicate treadles leave the binary drawdown identical', () => {
  const base = source({tieup: ['1=1', '2=1']});
  const local = source({tieup: ['1=1', '2=1'], actions: ['1=2', '2=2', '3=1', '4=2']});
  const returned = source({tieup: ['1=1', '2=1']});
  const review = reviewThreeWayWifHandoff(base, local, returned);
  assert.equal(review.counts.localOnly, 1);
  assert.equal(review.entries[0].localChangedCells, 0);
  assert.equal(review.entries[0].localActionChanged, true);
  const merge = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned});
  assert.deepEqual(parseWholeWif(merge.source).treadling[0], [2]);
  assert.equal(merge.source, local);
});

test('disjoint same-pick action edits compose only when the recomputed row matches the binary three-way result', () => {
  const base = source({actions: ['1=0', '2=0', '3=0', '4=0']});
  const local = source({actions: ['1=1', '2=0', '3=0', '4=0']});
  const returned = source({actions: ['1=2', '2=0', '3=0', '4=0']});
  const review = reviewThreeWayWifHandoff(base, local, returned);
  assert.deepEqual(review.counts, {unchanged: 3, localOnly: 0, returnedOnly: 0, converged: 0, conflict: 0, composed: 1});
  assert.deepEqual(review.automaticallyComposedRows, [0]);
  assert.deepEqual(review.conflictRows, []);
  assert.deepEqual(review.entries[0].composedActions, [1, 2]);

  const merged = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned});
  const parsed = parseWholeWif(merged.source);
  assert.deepEqual(parsed.treadling[0], [1, 2]);
  assert.deepEqual(parsed.cells.slice(0, 4), [1, 1, 1, 1]);
  assert.deepEqual(merged.automaticallyComposedRows, [0]);
  assert.deepEqual(merged.selectedRows, []);
  assert.notEqual(merged.source, local);

  const locked = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned, lockedPicks: [0]});
  assert.equal(locked.source, local);
  assert.deepEqual(locked.skippedLockedRows, [0]);
  assert.deepEqual(locked.automaticallyComposedRows, []);

  const shared = source({tieup: ['1=1', '2=1', '3=2'], treadles: 3,
    actions: ['1=0', '2=0', '3=0', '4=0']});
  const sharedLocal = source({tieup: ['1=1', '2=1', '3=2'], treadles: 3,
    actions: ['1=1', '2=0', '3=0', '4=0']});
  const sharedReturned = source({tieup: ['1=1', '2=1', '3=2'], treadles: 3,
    actions: ['1=2', '2=0', '3=0', '4=0']});
  assert.equal(reviewThreeWayWifHandoff(shared, sharedLocal, sharedReturned).entries[0].kind, 'composed');
});

test('overlapping action-selector changes remain conflicts', () => {
  const base = source({actions: ['1=1', '2=0', '3=0', '4=0']});
  const local = source({actions: ['1=0', '2=0', '3=0', '4=0']});
  const returned = source({actions: ['1=2', '2=0', '3=0', '4=0']});
  const review = reviewThreeWayWifHandoff(base, local, returned);
  assert.equal(review.counts.conflict, 1);
  assert.deepEqual(review.automaticallyComposedRows, []);
  assert.deepEqual(review.conflictRows, [0]);
});

test('same-drawdown treadle choices still produce an explicit action conflict', () => {
  const sharedTieup = ['1=1', '2=1', '3=1'];
  const base = source({tieup: sharedTieup, treadles: 3});
  const local = source({tieup: sharedTieup, treadles: 3, actions: ['1=2', '2=2', '3=1', '4=2']});
  const returned = source({tieup: sharedTieup, treadles: 3, actions: ['1=3', '2=2', '3=1', '4=2']});
  const review = reviewThreeWayWifHandoff(base, local, returned);
  assert.equal(review.counts.conflict, 1);
  assert.equal(review.entries[0].branchDisagreementCells, 0);
  assert.equal(review.entries[0].branchActionsDiffer, true);
  const selected = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned,
    returnedConflictRows: [0]});
  assert.deepEqual(parseWholeWif(selected.source).treadling[0], [3]);
});

test('dual-representation WIF merges treadle actions and synchronizes the corresponding liftplan', () => {
  const addLiftplan = wif => {
    const model = parseWholeWif(wif);
    const source = wif.replace('TREADLING=yes', 'TREADLING=yes\nLIFTPLAN=yes')
      + '[LIFTPLAN]\n' + model.effectiveLiftplan.map((action, row) => (row + 1) + '=' + action.join(',')).join('\n') + '\n';
    return source;
  };
  const base = addLiftplan(source());
  const baseModel = parseWholeWif(base);
  const actions = baseModel.treadling.map(row => [...row]);
  actions[0] = [2];
  const local = replaceTreadling(base, actions);
  const returned = base;
  const merged = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned});
  assert.equal(merged.source, local);
  const parsed = parseWholeWif(merged.source);
  assert.deepEqual(parsed.liftplan[0], parsed.effectiveLiftplan[0]);
  assert.equal(parsed.mode, 'both');
});

test('dual-representation WIF composes disjoint treadles and synchronizes its liftplan', () => {
  const addLiftplan = wif => {
    const model = parseWholeWif(wif);
    return wif.replace('TREADLING=yes', 'TREADLING=yes\nLIFTPLAN=yes')
      + '[LIFTPLAN]\n' + model.effectiveLiftplan.map((action, row) => (row + 1) + '=' + action.join(',')).join('\n') + '\n';
  };
  const base = addLiftplan(source({actions: ['1=0', '2=0', '3=0', '4=0']}));
  const local = replaceTreadling(base, [[1], [], [], []]);
  const returned = replaceTreadling(base, [[2], [], [], []]);
  const merged = mergeThreeWayWifHandoff({baseWif: base, localWif: local, returnedWif: returned});
  const parsed = parseWholeWif(merged.source);
  assert.deepEqual(parsed.treadling[0], [1, 2]);
  assert.deepEqual(parsed.liftplan[0], [1, 2]);
  assert.deepEqual(parsed.effectiveLiftplan[0], [1, 2]);
  assert.equal(parsed.mode, 'both');
});
