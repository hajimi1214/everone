import assert from 'node:assert/strict';
import {access, readFile} from 'node:fs/promises';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {experiments, categories} from '../public/lab/catalog.mjs';
import {analyzeDraft, solveDraft} from '../public/floatkeeper/engine.mjs';

const root = new URL('../public/', import.meta.url);

test('Lab root advertises the full local-first portal and preserved Commonshade route', async () => {
  const html = await readFile(new URL('index.html', root), 'utf8');
  for (const text of ['EVERDAY Lab', './lab/portal.mjs', './lab/portal.css', 'weave-scene', '打开补纬工作台', '实验档案']) {
    assert.ok(html.includes(text), text);
  }
  assert.ok(html.includes('./commonshade.html'));
  assert.ok(html.includes('href="./floatkeeper/full.html#sample-diamond"'));
  assert.ok(html.includes('href="./floatkeeper/full.html#bitmap-import"'));
  const workbench = await readFile(new URL('floatkeeper/full.html', root), 'utf8');
  assert.match(workbench, /id="bitmap-import"[^>]+>导入黑白位图/u);
  assert.ok(html.includes('/blob/main/docs/TRY_FLOATKEEPER.md'));
  assert.ok(html.includes('./lab/lab-mark.svg'));
  const feedbackForm = await readFile(new URL('../.github/ISSUE_TEMPLATE/floatkeeper-tryout.yml', import.meta.url), 'utf8');
  assert.match(feedbackForm, /账号名会公开/u);
  assert.match(feedbackForm, /请勿上传、粘贴或截图原稿／候选 WIF/u);
  assert.match(feedbackForm, /expected-actual/u);
});

test('portal keeps a working WebGL canvas visible while the real sample loads asynchronously', async () => {
  const source = await readFile(new URL('lab/portal.mjs', root), 'utf8');
  assert.ok(source.includes('if (scene && current) scene.setDraft(current);'));
  assert.ok(source.includes('else if (!scene) showFallback();'));
  assert.equal(source.includes('else showFallback();'), false);
});

test('the searchable archive contains every unique working page without hiding old routes', async () => {
  assert.equal(experiments.length, 66);
  assert.equal(new Set(experiments.map(item => item.slug)).size, experiments.length);
  assert.deepEqual(new Set(experiments.map(item => item.category)), new Set(categories));
  assert.deepEqual(experiments.filter(item => item.status === 'selected').map(item => item.slug), ['floatkeeper']);
  const flagship = experiments.find(item => item.slug === 'floatkeeper');
  assert.equal(flagship.href, './floatkeeper/full.html');
  assert.match(flagship.summary, /完整 WIF.*完整工程 ZIP.*交接包/u);
  for (const item of experiments) {
    assert.ok(item.title && item.english && item.summary, item.slug);
    assert.ok(item.href === './commonshade.html' || (item.href.startsWith('./')
      && (item.href.endsWith('/index.html') || item.href.endsWith('/full.html')) && !item.href.includes('..')), item.slug);
    await access(fileURLToPath(new URL(item.href, root)));
  }
});

test('embedded repair demo runs Floatkeeper on the exact woven cells shown in the portal', () => {
  const cells = ['11110000', '11110000', '11001100', '11001100', '00111100', '00111100', '00001111', '00001111']
    .join('').split('').map(Number);
  const draft = {schemaVersion: 1, columns: 8, rows: 8, maxFloat: 3, cells, locked: Array(64).fill(false)};
  const before = analyzeDraft(draft);
  const result = solveDraft(draft, {maxNodes: 30_000, maxShafts: null});
  const after = analyzeDraft({...draft, cells: result.cells});
  assert.equal(before.violationCount, 28);
  assert.equal(result.status, 'optimal');
  assert.equal(result.changes.length, 12);
  assert.equal(result.lowerBound, result.changes.length);
  assert.equal(after.violationCount, 0);
});
