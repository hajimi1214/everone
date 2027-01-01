import assert from 'node:assert/strict';
import test from 'node:test';
import {ADACAD_SHARE_LIMITS, createAdaCadRecoveredWif, parseAdaCadShareUrl,
  readAdaCadDraftRecovery, readAdaCadShare} from '../public/floatkeeper/adacad-recovery.mjs';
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

test('AdaCAD 4.0 raw grids recover their bounded rectangular dimensions without guessing unset cells', () => {
  const grid = [[true, false, false], [false, true, true]];
  const result = readAdaCadDraftRecovery(JSON.stringify({version: '4.0.0', draft_nodes: [
    {node_id: 7, draft: {drawdown: grid}},
    {node_id: 8, draft: {drawdown: [grid[0], [false]]}},
    {node_id: 9, draft: {warps: 1, drawdown: grid}},
    {node_id: 10, draft: {drawdown: [[{is_set: false, is_up: false}]]}}
  ]}));
  assert.deepEqual(result.recoverable.map(draft => [draft.nodeId, draft.columns, draft.rows, [...draft.cells]]),
    [[7, 3, 2, [1, 0, 0, 0, 1, 1]]]);
  assert.equal(result.skipped.length, 3);
});

test('AdaCAD dense numeric-key objects recover only complete saved grids and flat encodings', () => {
  const result = readAdaCadDraftRecovery(JSON.stringify({version: '5.1.9', draft_nodes: [
    {node_id: 21, draft: {drawdown: {'0': {'0': false, '1': true}, '1': {'0': true, '1': false}}}},
    {node_id: 22, compressed_draft: {warps: 3, wefts: 2, compressed_drawdown: {'0': 1, '1': 0, '2': 0, '3': 1, '4': 1, '5': 0}}},
    {node_id: 23, draft: {drawdown: {'0': [false, true], '2': [true, false]}}},
    {node_id: 24, compressed_draft: {warps: 2, wefts: 1, super_compressed_drawdown: {'0': 224}}},
    {node_id: 25, compressed_draft: {warps: 2, wefts: 1, super_compressed_drawdown: {'0': 225}}}
  ]}));
  assert.deepEqual(result.recoverable.map(draft => [draft.nodeId, draft.columns, draft.rows, [...draft.cells]]), [
    [21, 2, 2, [0, 1, 1, 0]], [22, 3, 2, [1, 0, 0, 1, 1, 0]], [24, 2, 1, [1, 0]]
  ]);
  assert.equal(result.skipped.length, 2);
  assert.match(result.skipped[0].skippedReason, /数字索引不连续/u);
  assert.match(result.skipped[1].skippedReason, /填充位/u);
});

test('unversioned AdaCAD mixer recovery extracts only a uniquely matched saved pattern', () => {
  const pattern = [[{is_set: true, is_up: false}, {is_set: true, is_up: true}]];
  const project = {type: 'mixer', nodes: [{type: 'draft', node_id: 11, draft_name: 'Old draft'},
    {type: 'op', node_id: 12}, {type: 'draft', node_id: 13}, {type: 'draft', node_id: 13},
    {type: 'draft', node_id: 14}], drafts: [11, 12, 13, 14, 14].map(id => ({id, warps: 2, wefts: 1, pattern}))};
  const result = readAdaCadDraftRecovery(JSON.stringify(project));
  assert.equal(result.version, null);
  assert.equal(result.skipped.length, 4);
  assert.deepEqual(result.recoverable.map(draft => [draft.nodeId, draft.name, [...draft.cells]]), [[11, 'Old draft', [0, 1]]]);
  assert.throws(() => readAdaCadDraftRecovery(JSON.stringify({...project, version: '6.0.0'})), /不是受支持/u);
});

test('shared-link recovery fetches only its fixed ID and reuses verified saved-draft decoding', async () => {
  const calls = [];
  const values = {shared: {public: false, filename: 'private filename is not returned'},
    filedata: {ada: projectFixture()}};
  const result = await readAdaCadShare('https://adacad.org/?share=73', {fetchImpl: async (url, options) => {
    calls.push({url: String(url), options});
    return new Response(JSON.stringify(values[new URL(url).pathname.split('/')[1]]), {status: 200,
      headers: {'content-type': 'application/json'}});
  }});
  assert.equal(result.shareId, 73);
  assert.equal(result.recoverable.length, 2);
  assert.deepEqual(result.recoverable.map(draft => [draft.columns, draft.rows]), [[3, 2], [2, 2]]);
  assert.deepEqual(calls.map(call => call.url), [
    'https://adacad-beta-fa4dc-default-rtdb.firebaseio.com/shared/73.json',
    'https://adacad-beta-fa4dc-default-rtdb.firebaseio.com/filedata/73.json'
  ]);
  assert.equal(calls.every(call => call.options.credentials === 'omit' && call.options.redirect === 'error'), true);
  assert.equal(result.filename, undefined);
});

test('shared-link recovery reports when a cloud record contains no saved draft payload', async () => {
  const values = {shared: {public: true}, filedata: {ada: {
    version: '5.1.9', type: 'mixer', materials: [], notes: [], workspace: {}, zoom: {}
  }}};
  const result = await readAdaCadShare('https://adacad.org/?share=99256730', {
    fetchImpl: async url => new Response(JSON.stringify(values[new URL(url).pathname.split('/')[1]]), {status: 200})
  });
  assert.deepEqual({shareId: result.shareId, missingSavedDrafts: result.missingSavedDrafts,
    draftNodeCount: result.draftNodeCount, recoverable: result.recoverable.length,
    missingSavedFields: result.missingSavedFields},
  {shareId: 99256730, missingSavedDrafts: true, draftNodeCount: 0, recoverable: 0,
    missingSavedFields: ['nodes', 'draft_nodes', 'ops']});
});

test('shared-link recovery rejects other hosts, missing records and oversized responses before parsing', async () => {
  for (const input of ['http://adacad.org/?share=73', 'https://adacad.org.evil.example/?share=73',
    'https://adacad.org/projects/?share=73', 'https://adacad.org/?share=73&share=74',
    'https://adacad.org/?share=73&redirect=https%3A%2F%2Fevil.example', 'https://adacad.org/?share=0']) {
    await assert.rejects(readAdaCadShare(input, {fetchImpl: () => { throw new Error('fetch must not run'); }}), /只接受/u);
  }
  const calls = [];
  await assert.rejects(readAdaCadShare('https://adacad.org/?share=73', {fetchImpl: async url => {
    calls.push(String(url));
    return new Response('null', {status: 200});
  }}), /分享链接不存在或无权读取/u);
  assert.equal(calls.length, 1);

  let count = 0;
  await assert.rejects(readAdaCadShare('https://adacad.org/?share=73', {fetchImpl: async () => {
    count += 1;
    if (count === 1) return new Response(JSON.stringify({public: true}), {status: 200});
    return new Response('ignored', {status: 200,
      headers: {'content-length': String(ADACAD_SHARE_LIMITS.payloadBytes + 1)}});
  }}), /超过读取上限/u);
});

test('share parser preserves numeric identity and rejects unsupported data versions', () => {
  assert.equal(parseAdaCadShareUrl('https://adacad.org/?share=99256730'), 99256730);
  const values = {shared: {public: true}, filedata: {ada: {
    version: '6.0.0', type: 'mixer', draft_nodes: []
  }}};
  return assert.rejects(readAdaCadShare('https://adacad.org/?share=99256730', {
    fetchImpl: async url => new Response(JSON.stringify(values[new URL(url).pathname.split('/')[1]]), {status: 200})
  }), /不受支持/u);
});

test('share network failures return an actionable message without leaking raw browser errors', async () => {
  await assert.rejects(readAdaCadShare('https://adacad.org/?share=73', {
    fetchImpl: async () => { throw new TypeError('private network detail'); }
  }), error => error.message.includes('网络或跨域请求失败') && !error.message.includes('private network detail'));
});
