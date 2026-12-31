import assert from 'node:assert/strict';
import test from 'node:test';
import {createAdaCadRecoveredWif, readAdaCadDraftRecovery} from '../public/floatkeeper/adacad-recovery.mjs';
import {parseWholeWifForSequenceRecord} from '../public/floatkeeper/whole-wif.mjs';

function projectFixture() {
  return {version: '5.1.9', type: 'mixer', nodes: [{node_id: 17}, {node_id: 25}], draft_nodes: [
    {node_id: 17, draft_id: 17, gen_name: 'woven input', ud_name: '', compressed_draft: {
      warps: 3, wefts: 2, compressed_drawdown: [1, 0, 0, 1, 1, 0]}},
    {node_id: 25, draft_id: 25, gen_name: 'binary packing', compressed_draft: {
      warps: 2, wefts: 2, super_compressed_drawdown: [190]}},
    {node_id: 36, draft_id: 36, gen_name: 'derived operation', compressed_draft: null},
    {node_id: 49, draft_id: 49, gen_name: 'unset draft', compressed_draft: {
      warps: 2, wefts: 1, compressed_drawdown: [1, 2]}}
  ], ops: [{node_id: 36, name: 'image weaving'}], tree: [{node: 17}, {node: 25}, {node: 36}]};
}

test('AdaCAD rescue extracts only complete stored binary draws without changing project data', () => {
  const project = projectFixture();
  const before = structuredClone(project);
  const recovery = readAdaCadDraftRecovery(JSON.stringify(project));
  assert.equal(recovery.version, '5.1.9');
  assert.equal(recovery.draftNodeCount, 4);
  assert.deepEqual(recovery.recoverable.map(draft => [draft.nodeId, draft.columns, draft.rows, [...draft.cells]]), [
    [17, 3, 2, [1, 0, 0, 1, 1, 0]], [25, 2, 2, [0, 1, 1, 0]]
  ]);
  assert.equal(recovery.skipped.length, 2);
  assert.match(recovery.skipped[0].skippedReason, /运算图/u);
  assert.match(recovery.skipped[1].skippedReason, /不会补猜/u);
  assert.deepEqual(project, before);

  const olderProject = structuredClone(project);
  olderProject.version = '4.3.3';
  assert.equal(readAdaCadDraftRecovery(JSON.stringify(olderProject)).recoverable.length, 2);

  const wif = createAdaCadRecoveredWif(recovery.recoverable[0]);
  const parsed = parseWholeWifForSequenceRecord(wif.source);
  assert.equal(parsed.columns, 3);
  assert.equal(parsed.rows, 2);
  assert.deepEqual([...parsed.cells], [1, 0, 0, 1, 1, 0]);
  assert.match(wif.source, /adacad-saved-node-17/u);
  assert.doesNotMatch(wif.source, /woven input|image weaving/u);
});

test('AdaCAD rescue rejects broken files and skips ambiguous or out-of-bound stored matrices', () => {
  assert.throws(() => readAdaCadDraftRecovery('{broken'), /完整有效/u);
  assert.throws(() => readAdaCadDraftRecovery(JSON.stringify({version: '5.1.9', nodes: []})), /draft_nodes/u);
  assert.throws(() => readAdaCadDraftRecovery(JSON.stringify({version: '6.0.0', draft_nodes: []})), /未知编码/u);
  const project = projectFixture();
  project.draft_nodes.push({node_id: 70, compressed_draft: {warps: 2, wefts: 2,
    compressed_drawdown: [1, 0, 1]}});
  project.draft_nodes.push({node_id: 71, compressed_draft: {warps: 1, wefts: 1025,
    compressed_drawdown: []}});
  const recovery = readAdaCadDraftRecovery(JSON.stringify(project));
  assert.equal(recovery.recoverable.length, 2);
  assert.equal(recovery.skipped.length, 4);
  assert.match(recovery.skipped[2].skippedReason, /尺寸不一致/u);
  assert.match(recovery.skipped[3].skippedReason, /1–1024/u);
});
