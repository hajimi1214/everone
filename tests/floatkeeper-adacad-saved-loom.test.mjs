import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';
import {recoverAdaCadSavedLoom} from '../public/floatkeeper/adacad-saved-loom.mjs';
import {parseWholeWifForSequenceRecord} from '../public/floatkeeper/whole-wif.mjs';

const frame = {
  threading: [2, 0, 2, 1, 0],
  tieup: [[true, false, true, false, false], [false, true, true, false, false],
    [false, true, false, false, false], [false, false, true, false, true]],
  treadling: [[2, 0], [1], [-1], [3]]
};
const frameSettings = {type: 'frame', frames: 3, treadles: 5};
const frameDraft = {nodeId: 7, draftId: 4, index: 0, columns: 5, rows: 4,
  cells: Uint8Array.of(0, 1, 0, 1, 1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)};

const direct = {
  threading: [3, 1, 3, 0],
  tieup: Array.from({length: 5}, (_, shaft) => Array.from({length: 5}, (_, slot) => shaft === slot)),
  treadling: [[3, 1, 4], [], [0]]
};
const directSettings = {type: 'direct', frames: 4, treadles: 5};
const directDraft = {columns: 4, rows: 3, cells: Uint8Array.of(1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1)};

function verifiedWif(loom, settings, draft, shafts, treadles) {
  const result = recoverAdaCadSavedLoom(loom, settings, draft);
  assert.equal(result.status, 'available', result.reason);
  assert.deepEqual([result.kind, result.shafts, result.treadles], [settings.type, shafts, treadles]);
  assert.doesNotMatch(result.source, /^\[(?:COLOR (?:PALETTE|TABLE)|WARP COLORS|WEFT COLORS)\]/mu);
  const wif = parseWholeWifForSequenceRecord(result.source);
  assert.deepEqual([wif.columns, wif.rows, wif.shafts, wif.treadles, wif.risingShed],
    [draft.columns, draft.rows, shafts, treadles, true]);
  const expectedWifCells = [];
  for (let row = 0; row < draft.rows; row += 1) {
    for (let column = draft.columns - 1; column >= 0; column -= 1) {
      expectedWifCells.push(draft.cells[row * draft.columns + column]);
    }
  }
  assert.deepEqual(wif.cells, expectedWifCells);
  const savedThreading = Array.isArray(loom.threading) ? loom.threading
    : Object.keys(loom.threading).map(key => loom.threading[key]);
  assert.deepEqual(wif.threading, [...savedThreading].reverse().map(id => id + 1));
  assert.deepEqual(wif.warnings, []);
  const nativeThreading = [...wif.threading].reverse().map(id => id - 1);
  const nativeCells = [];
  for (let row = 0; row < wif.rows; row += 1) {
    for (let column = wif.columns - 1; column >= 0; column -= 1) {
      nativeCells.push(wif.cells[row * wif.columns + column]);
    }
  }
  assert.deepEqual(nativeThreading, savedThreading);
  assert.deepEqual(nativeCells, [...draft.cells]);
  return wif;
}

test('saved frame loom preserves raw axes, numbered inactive slots and actual picks', () => {
  const before = structuredClone([frame, frameSettings, frameDraft]);
  const wif = verifiedWif(frame, frameSettings, frameDraft, 4, 5);
  assert.equal(wif.mode, 'tieup');
  assert.match(wif.source.program, /adacad-saved-node-7/u);
  assert.deepEqual(wif.threading, [1, 2, 3, 1, 3]);
  assert.deepEqual(wif.tieup, [[1], [2, 3], [1, 2, 4], [], [4]]);
  assert.deepEqual(wif.treadling, [[3, 1], [2], [], [4]]);
  assert.equal(wif.liftplan, null);
  assert.equal(verifiedWif(frame, {...frameSettings, treadles: -1}, frameDraft, 4, 5).treadles, 5);
  assert.deepEqual([frame, frameSettings, frameDraft], before);
});

test('saved direct loom keeps numbered lifts only for an explicitly identical tie-up', () => {
  const wif = verifiedWif(direct, directSettings, directDraft, 5, 0);
  assert.equal(wif.mode, 'liftplan');
  assert.deepEqual(wif.threading, [1, 4, 2, 4]);
  assert.deepEqual(wif.liftplan, [[4, 2, 5], [], [1]]);
  assert.equal(wif.tieup, null);
  assert.equal(wif.treadling, null);

  const altered = structuredClone(direct);
  altered.tieup[2][4] = true;
  const result = recoverAdaCadSavedLoom(altered, directSettings, directDraft);
  assert.equal(result.status, 'invalid');
  assert.match(result.reason, /一一对应/u);
});

test('dense numeric storage keys are accepted only when every entry is explicit', () => {
  const asKeyed = value => Array.isArray(value)
    ? Object.fromEntries(value.map((item, index) => [index, asKeyed(item)])) : value;
  const keyed = Object.fromEntries(Object.entries(frame).map(([field, value]) => [field, asKeyed(value)]));
  assert.deepEqual(verifiedWif(keyed, frameSettings, frameDraft, 4, 5).treadling, [[3, 1], [2], [], [4]]);
  delete keyed.tieup[1][4];
  assert.equal(recoverAdaCadSavedLoom(keyed, frameSettings, frameDraft).status, 'invalid');
});

test('missing, malformed or unsupported setups fail closed without synthesizing references', () => {
  for (const loom of [undefined, null]) {
    const result = recoverAdaCadSavedLoom(loom, frameSettings, frameDraft);
    assert.equal(result.status, 'missing');
    assert.match(result.reason, /没有已保存/u);
  }
  for (const [loom, settings, draft] of [
    [{...frame, threading: [-1, 0, 2, 1, 0]}, frameSettings, frameDraft],
    [{...frame, threading: [4, 0, 2, 1, 0]}, frameSettings, frameDraft],
    [{...frame, tieup: [[true, false, 1, false, false], ...frame.tieup.slice(1)]}, frameSettings, frameDraft],
    [{...frame, tieup: undefined}, frameSettings, frameDraft],
    [{...frame, treadling: [[-1, 0], ...frame.treadling.slice(1)]}, frameSettings, frameDraft],
    [{...frame, treadling: [[0, 0], ...frame.treadling.slice(1)]}, frameSettings, frameDraft],
    [{...frame, treadling: [[5], ...frame.treadling.slice(1)]}, frameSettings, frameDraft],
    [{...frame, treadling: frame.treadling.slice(1)}, frameSettings, frameDraft],
    [frame, {...frameSettings, type: 'jacquard'}, frameDraft],
    [frame, {...frameSettings, risingShed: false}, frameDraft],
    [frame, {...frameSettings, frames: 5}, frameDraft],
    [frame, {...frameSettings, treadles: 6}, frameDraft],
    [frame, frameSettings, {...frameDraft, columns: 1025}]
  ]) {
    const result = recoverAdaCadSavedLoom(loom, settings, draft);
    assert.equal(result.status, 'invalid');
    assert.match(result.reason, /\p{Script=Han}/u);
    assert.equal(result.source, undefined);
  }
});

test('rejects the first different crossing instead of changing the saved grid order', () => {
  const draft = structuredClone(frameDraft);
  draft.cells[5] = 0;
  const result = recoverAdaCadSavedLoom(frame, frameSettings, draft);
  assert.equal(result.status, 'invalid');
  assert.match(result.reason, /第 2 梭、第 1 根经线/u);
});

for (const [sample, kind] of [['convert_loom', 'frame'], ['extract', 'direct']]) {
  const file = new URL('../artifacts/local/adacad-workflow/pinned/projects/docs/docs/reference/operations/style/'
    + sample + '/' + sample + '.ada', import.meta.url);
  test('pinned AdaCAD ' + sample + ' saved loom matches all 2500 crossings',
    {skip: !existsSync(file) && 'pinned local sources not present'}, () => {
      const {draft_nodes: [entry]} = JSON.parse(readFileSync(file, 'utf8'));
      const {warps: columns, wefts: rows, compressed_drawdown: cells} = entry.compressed_draft;
      assert.deepEqual([columns, rows, entry.loom_settings.type], [50, 50, kind]);
      const wif = verifiedWif(entry.loom, entry.loom_settings,
        {nodeId: entry.node_id, draftId: entry.draft_id, index: 0, columns, rows, cells},
        16, kind === 'frame' ? 16 : 0);
      assert.deepEqual(wif.threading, [...entry.loom.threading].reverse().map(id => id + 1));
      assert.deepEqual(kind === 'frame' ? wif.treadling : wif.liftplan,
        entry.loom.treadling.map(pick => pick.map(id => id + 1)));
      if (kind === 'frame') assert.deepEqual(wif.tieup[0], [1, 3, 4, 8, 9, 10, 13, 14]);
    });
}

