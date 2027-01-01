import assert from 'node:assert/strict';
import test from 'node:test';
import {appendAdaCadProjectDraft, createAdaCadProjectExport} from '../public/floatkeeper/adacad-project-export.mjs';
import {createAdaCadRecoveredWif, inspectAdaCadRestoration, readAdaCadDraftRecovery} from '../public/floatkeeper/adacad-recovery.mjs';
import {readWifColors} from '../public/floatkeeper/source-colors.mjs';
import {parseWholeWifForSequenceRecord, replaceTieupAction, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

const frame = [
  '[WIF]', 'Version=1.1', 'Source Program=private-name.wif', '',
  '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', 'NOTES=yes', '',
  '[WEAVING]', 'Shafts=4', 'Treadles=5', 'Rising Shed=yes', '',
  '[WARP]', 'Threads=5', 'Units=Inches', 'Spacing=0.125', '', '[WEFT]', 'Threads=4', '',
  '[THREADING]', '1=1', '2=2', '3=3', '4=1', '5=3', '',
  '[TIEUP]', '1=1', '2=3,2', '3=4,1,2', '4=0', '5=4', '',
  '[TREADLING]', '1=3,1', '2=2', '3=0', '4=4', '', '[NOTES]', '1=private comment', ''
].join('\r\n');

const direct = [
  '[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'LIFTPLAN=yes',
  '[WEAVING]', 'Shafts=5', 'Treadles=0', 'Rising Shed=yes', '[WARP]', 'Threads=4', '[WEFT]', 'Threads=3',
  '[THREADING]', '1=1', '2=4', '3=2', '4=4', '[LIFTPLAN]', '1=4,2,5', '3=1', ''
].join('\n');

const coloredFrame = frame.replace('NOTES=yes', ['NOTES=yes', 'COLOR PALETTE=yes', 'COLOR TABLE=yes',
  'WARP COLORS=yes', 'WEFT COLORS=yes'].join('\r\n')).replace('Threads=5', 'Threads=5\r\nColor=2')
  .replace('[WEFT]\r\nThreads=4', '[WEFT]\r\nThreads=4\r\nColor=1')
  + ['[COLOR PALETTE] ; comment', 'Entries=3', 'Form=RGB', 'Range=0,255', '[COLOR TABLE]', '1=255,0,0',
    '2=16,64,128', '3=255,0,0', '[WARP COLORS]', '1=3,255,0,0', '3=1', '[WEFT COLORS]', '2=3', '4=2', ''].join('\r\n');

function readSingleSavedDraft(result) {
  const {version, recoverable, skipped} = readAdaCadDraftRecovery(result.source);
  assert.equal(version, '5.1.9');
  assert.equal(skipped.length, 0);
  assert.equal(recoverable.length, 1);
  assert.equal(recoverable[0].draftId, result.draftId);
  assert.equal(recoverable[0].nodeId, result.draftId);
  assert.equal(result.byteLength, Buffer.byteLength(result.source));
  return recoverable[0];
}

test('loom-only AdaCAD projects restore their exact grid and actions without storing duplicate crossings', () => {
  const compact = createAdaCadProjectExport(coloredFrame);
  const draft = JSON.parse(compact.source).draft_nodes[0];
  assert.equal(compact.storage, 'loom-only');
  assert.equal(Object.hasOwn(draft.compressed_draft, 'compressed_drawdown'), false);
  const restored = readSingleSavedDraft(compact);
  assert.equal(restored.sourceEncoding, 'complete-loom');
  const wif = createAdaCadRecoveredWif(restored);
  assert.deepEqual(parseWholeWifForSequenceRecord(wif.source).cells, parseWholeWifForSequenceRecord(coloredFrame).cells);
  assert.deepEqual(readWifColors(wif.source), readWifColors(coloredFrame));

  const compatible = createAdaCadProjectExport(coloredFrame, {includeDrawdown: true});
  const compatibilityDraft = JSON.parse(compatible.source).draft_nodes[0];
  assert.equal(compatible.storage, 'loom-and-drawdown');
  assert.equal(compatible.byteLength > compact.byteLength, true);
  assert.equal(Object.hasOwn(compatibilityDraft.compressed_draft, 'compressed_drawdown'), true);
  assert.deepEqual([...readSingleSavedDraft(compatible).cells], [...restored.cells]);

  const damaged = JSON.parse(compact.source);
  damaged.draft_nodes[0].loom.threading.pop();
  const result = readAdaCadDraftRecovery(JSON.stringify(damaged));
  assert.equal(result.recoverable.length, 0);
  assert.match(result.skipped[0].skippedReason, /穿综|尺寸/u);
  const inactiveLoom = JSON.parse(compact.source);
  inactiveLoom.draft_nodes[0].draft_editing_source = 'drawdown';
  assert.equal(readAdaCadDraftRecovery(JSON.stringify(inactiveLoom)).recoverable.length, 0);
});

test('exports the adopted frame edits as one saved seed with exact crossings and numbered actions', () => {
  const before = parseWholeWifForSequenceRecord(coloredFrame);
  const adopted = replaceTreadling(replaceTieupAction(coloredFrame, 5, [1, 4]), [[5, 2], [1], [], [2, 3]]);
  const result = createAdaCadProjectExport(adopted);
  assert.deepEqual([result.columns, result.rows, result.shafts, result.loomKind, result.verifiedCrossings, result.colorsPreserved],
    [5, 4, 4, 'frame', 20, true]);
  const save = JSON.parse(result.source);
  assert.deepEqual(Object.keys(save).sort(), ['draft_nodes', 'indexed_image_data', 'materials', 'nodes', 'notes', 'ops', 'tree', 'type', 'version']);
  assert.equal(save.type, 'mixer');
  assert.deepEqual(save.nodes, [{node_id: result.draftId, type: 'draft', topleft: {x: 0, y: 0}}]);
  assert.deepEqual(save.tree, [{node: result.draftId, parent: -1, inputs: [], outputs: []}]);
  assert.deepEqual([save.ops, save.notes, save.indexed_image_data], [[], [], []]);
  assert.doesNotMatch(result.source, /private-name|private comment|0\.125/u);
  const [seed] = save.draft_nodes;
  assert.equal(seed.render_colors, true);
  assert.deepEqual(seed.loom.threading, [2, 0, 2, 1, 0]);
  assert.deepEqual(seed.loom.tieup, [[true, false, true, false, true], [false, true, true, false, false],
    [false, true, false, false, false], [false, false, true, false, true]]);
  assert.deepEqual(seed.loom.treadling, [[4, 1], [0], [-1], [1, 2]]);
  const saved = readSingleSavedDraft(result);
  assert.deepEqual([...saved.cells], [1, 1, 1, 1, 1, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
  const {source} = createAdaCadRecoveredWif(saved);
  const replay = parseWholeWifForSequenceRecord(source);
  assert.notDeepEqual(replay.cells, before.cells);
  assert.deepEqual(replay.cells, parseWholeWifForSequenceRecord(adopted).cells);
  assert.deepEqual(replay.threading, [1, 2, 3, 1, 3]);
  assert.deepEqual(replay.tieup, [[1], [2, 3], [1, 2, 4], [], [1, 4]]);
  assert.deepEqual(replay.treadling, [[5, 2], [1], [], [2, 3]]);
  assert.deepEqual(seed.compressed_draft.colShuttleMapping, [1, 1, 0, 1, 2]);
  assert.deepEqual(seed.compressed_draft.rowShuttleMapping, [0, 2, 0, 1]);
  assert.deepEqual(inspectAdaCadRestoration(saved).colors.palette, [
    {materialId: 0, rgb: [255, 0, 0]}, {materialId: 1, rgb: [16, 64, 128]}, {materialId: 2, rgb: [255, 0, 0]}]);
  assert.deepEqual(readWifColors(source), readWifColors(coloredFrame));
});

test('exports direct lifts including a numbered unthreaded shaft and empty pick; disables default colors', () => {
  const colorDisabled = direct.replace('THREADING=yes', 'THREADING=yes\nCOLOR TABLE=no') + '[COLOR TABLE]\n1=255,0,0\n';
  const result = createAdaCadProjectExport(colorDisabled);
  assert.deepEqual([result.loomKind, result.shafts, result.verifiedCrossings, result.colorsPreserved], ['direct', 5, 12, false]);
  const save = JSON.parse(result.source);
  const [seed] = save.draft_nodes;
  assert.equal(seed.render_colors, false);
  assert.deepEqual(seed.loom_settings, {type: 'direct', frames: 5, treadles: -1, epi: 12, ppi: 12, units: 'in'});
  assert.deepEqual(seed.loom.tieup, [[true, false, false, false, false], [false, true, false, false, false],
    [false, false, true, false, false], [false, false, false, true, false], [false, false, false, false, true]]);
  assert.deepEqual(seed.loom.treadling, [[3, 1, 4], [-1], [0]]);
  assert.deepEqual(seed.compressed_draft.colShuttleMapping, [0, 0, 0, 0]);
  assert.deepEqual(seed.compressed_draft.rowShuttleMapping, [1, 1, 1]);
  assert.equal(Object.hasOwn(save, 'materials'), false);
  const saved = readSingleSavedDraft(result);
  assert.deepEqual([...saved.cells], [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(inspectAdaCadRestoration(saved).colors.status, 'missing');
  const {source} = createAdaCadRecoveredWif(saved);
  assert.equal(readWifColors(source).available, false);
  const replay = parseWholeWifForSequenceRecord(source);
  assert.equal(replay.mode, 'liftplan');
  assert.deepEqual(replay.liftplan, [[4, 2, 5], [], [1]]);
  assert.deepEqual(replay.cells, parseWholeWifForSequenceRecord(direct).cells);
});

test('accepts a complete changed dimension and current exact colors directly from WIF', () => {
  const adopted = coloredFrame.replace('[WEFT]\r\nThreads=4\r\nColor=1', '[WEFT]\r\nThreads=5\r\nColor=1')
    .replace('[NOTES]', '5=5\r\n[NOTES]').replace('Range=0,255', 'Range=0,510')
    .replaceAll('255,0,0', '510,0,0').replace('2=16,64,128', '2=40,140,260');
  const result = createAdaCadProjectExport(adopted);
  assert.equal(result.verifiedCrossings, 25);
  const {loom, colors} = inspectAdaCadRestoration(readSingleSavedDraft(result));
  assert.equal(parseWholeWifForSequenceRecord(loom.source).rows, 5);
  assert.deepEqual(colors.palette[1].rgb, [20, 70, 130]);
});

test('adds a disconnected draft with a fresh ID and offset colors without changing the source project', () => {
  const original = JSON.parse(createAdaCadProjectExport(coloredFrame).source);
  const seedId = original.nodes[0].node_id;
  original.version = '4.3.3';
  original.nodes.push({node_id: seedId + 1, type: 'op', topleft: {x: 750, y: 100}});
  original.tree.push({node: seedId + 1, parent: -1, inputs: [{tn: seedId, ndx: 0}], outputs: []});
  original.tree[0].outputs.push({tn: seedId + 1, ndx: 0});
  original.ops.push({node_id: seedId + 1, name: 'trim', params: [1, 2, 3, 4], inlets: [0]});
  original.workspace = {origin: 3};
  const adopted = replaceTreadling(coloredFrame, [[5, 2], [1], [], [2, 3]]);
  const originalText = JSON.stringify(original);
  const result = appendAdaCadProjectDraft(originalText, adopted);
  assert.equal(JSON.parse(result.source).version, '4.3.3');
  const appended = JSON.parse(result.source);
  assert.equal(result.draftId, seedId + 2);
  assert.deepEqual(appended.nodes.pop(), {node_id: result.draftId, type: 'draft', topleft: {x: 1350, y: 0}});
  assert.deepEqual(appended.tree.pop(), {node: result.draftId, parent: -1, inputs: [], outputs: []});
  assert.equal(appended.draft_nodes.pop().compressed_draft.id, result.draftId);
  assert.deepEqual(appended.materials.splice(original.materials.length).map(item => item.id), [3, 4, 5]);
  assert.deepEqual(appended, original);
  const added = readAdaCadDraftRecovery(result.source).recoverable.find(draft => draft.nodeId === result.draftId);
  const recovered = createAdaCadRecoveredWif(added).source;
  assert.deepEqual(parseWholeWifForSequenceRecord(recovered).cells, parseWholeWifForSequenceRecord(adopted).cells);
  assert.deepEqual(readWifColors(recovered), readWifColors(adopted));
  assert.throws(() => appendAdaCadProjectDraft(JSON.stringify({...original, version: '5.0.1'}), adopted), /4\.x 或/u);
  assert.throws(() => appendAdaCadProjectDraft(JSON.stringify({...original, materials: undefined}), adopted), /未明确保存调色板/u);
});

test('rejects incomplete or contradictory enabled colors and channels needing rounding', () => {
  const invalid = [
    coloredFrame.replace('COLOR TABLE=yes', 'COLOR TABLE=no'),
    coloredFrame.replace('Threads=5\r\nColor=2', 'Threads=5'),
    coloredFrame.replace('4=2\r\n', '4=4\r\n'),
    coloredFrame.replace('1=3,255,0,0', '1=3,254,0,0'),
    coloredFrame.replace('Entries=3', 'Entries=4'),
    coloredFrame.replace('Range=0,255', 'Range=0,256')
  ];
  for (const source of invalid) assert.throws(() => createAdaCadProjectExport(source), /颜色不能无损保存/u);
});

test('rejects unsupported action domains and incomplete or out-of-range structure before export', () => {
  assert.throws(() => createAdaCadProjectExport({source: frame}), /WIF 必须是文本/u);
  assert.throws(() => createAdaCadProjectExport(frame.replace('Rising Shed=yes', 'Rising Shed=no')), /只支持升口/u);
  assert.throws(() => createAdaCadProjectExport(frame.replace('1=1', '1=1,4')), /每根经线仅穿一片综/u);
  assert.throws(() => createAdaCadProjectExport(frame.replace('Threads=5', 'Threads=6')), /必须明确穿入/u);
  assert.throws(() => createAdaCadProjectExport(direct.replace('3=1', '3=6')), /必须在 0–5 以内/u);
  assert.throws(() => createAdaCadProjectExport(direct.replace('Treadles=0', 'Treadles=2')), /不带踏板及系综/u);
  const dual = frame.replace('TREADLING=yes', 'TREADLING=yes\r\nLIFTPLAN=yes')
    + ['[LIFTPLAN]', '1=1,2,4', '2=2,3', '3=0', '4=0', ''].join('\r\n');
  assert.equal(parseWholeWifForSequenceRecord(dual).mode, 'both');
  assert.throws(() => createAdaCadProjectExport(dual), /不能同时保存两套动作表示/u);
});
