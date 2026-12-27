import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createBlankTryDraft, loadTrySample, resolveTrySession } from '../public/try-session.mjs';
import { validateProject } from '../public/project.mjs';

const examples = new Map([
  ['removal-two-sails', 'removal-two-sails.json'],
  ['removal-overlap', 'removal-overlap.json'],
  ['zone-pattern-left', 'zone-pattern-left.json'],
  ['zone-pattern-right', 'zone-pattern-right.json']
]);

test('ordinary application URLs remain in saved-project mode', () => {
  assert.deepEqual(resolveTrySession(''), { mode: 'normal' });
  assert.deepEqual(resolveTrySession('?unrelated=1'), { mode: 'normal' });
});

test('temporary mode accepts only one allowlisted sample and never falls back to normal mode', () => {
  for (const [sample, file] of examples) {
    assert.deepEqual(resolveTrySession(`?try=${sample}`), { mode: 'temporary', kind: 'sample', sample, file });
  }

  for (const search of [
    '?try=unknown', '?try=', '?try=removal-two-sails&try=removal-overlap',
    '?draft=unknown', '?draft=blank&draft=blank', '?draft=blank&try=removal-two-sails'
  ]) {
    assert.equal(resolveTrySession(search).mode, 'invalid');
  }
  assert.deepEqual(resolveTrySession('?draft=blank'), { mode: 'temporary', kind: 'blank' });
});

test('blank draft is a valid empty scene with placeholder coordinates and no copied sample entities', async () => {
  const first = createBlankTryDraft();
  const second = createBlankTryDraft();

  assert.deepEqual(validateProject(first), []);
  assert.equal(first.title, '新建空白草稿');
  assert.deepEqual(first.site, { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-06-21' });
  assert.deepEqual(first.bounds, { width: 48, depth: 34 });
  assert.deepEqual(first.objects, []);
  assert.deepEqual(first.zones, []);
  first.bounds.width = 12;
  assert.equal(second.bounds.width, 48);
  await assert.rejects(loadTrySample(resolveTrySession('?draft=blank')), /链接无效/);
});

test('each temporary sample is fetched and fully validated before scene replacement', async () => {
  for (const [sample, file] of examples) {
    const session = resolveTrySession(`?try=${sample}`);
    let requestedUrl;
    const scene = await loadTrySample(session, async (url) => {
      requestedUrl = url;
      const text = await readFile(new URL(`../public/examples/${file}`, import.meta.url), 'utf8');
      return new Response(text, { status: 200 });
    });

    assert.equal(requestedUrl.pathname.endsWith(`/examples/${file}`), true);
    assert.equal(scene.schemaVersion, 1);
    assert.ok(scene.zones.length > 0);
  }
});

test('sample fetch and complete-project validation failures reject without a substitute scene', async () => {
  const session = resolveTrySession('?try=removal-two-sails');
  await assert.rejects(loadTrySample(session, async () => { throw new Error('offline'); }), /离线缓存不包含样例文件/);
  await assert.rejects(loadTrySample(session, async () => new Response('not json', { status: 200 })), /未通过完整场景校验/);
  await assert.rejects(loadTrySample(session, async () => new Response('', { status: 503 })), /HTTP 503/);
});

test('main-app persistence keeps all scene saves behind the temporary-mode guard', async () => {
  const app = await readFile(new URL('../public/app.mjs', import.meta.url), 'utf8');
  const html = await readFile(new URL('../public/commonshade.html', import.meta.url), 'utf8');
  const persistence = app.match(/function persistScene\(scene\) \{([\s\S]*?)\n\}/)?.[1];

  assert.ok(persistence);
  assert.match(persistence, /state\.trySession\?\.mode === 'temporary'/);
  assert.match(persistence, /if \(issues\.length\) throw/);
  assert.equal((app.match(/saveProject\(/g) ?? []).length, 1);
  assert.match(app, /state\.scene = state\.trySession\.mode === 'temporary'\s*\? state\.trySession\.kind === 'blank'\s*\? createBlankTryDraft\(\)\s*: await loadTrySample\(state\.trySession\)\s*: makeScene\(\)/);
  assert.match(app, /state\.tryInitialScene = structuredClone\(state\.scene\)/);
  assert.match(app, /structuredClone\(state\.tryInitialScene\)/);
  assert.match(html, /不会读取或改写设备保存的场地/);
  assert.match(html, /id="scene-persistence-note"/);
  assert.match(html, /href="\.\/commonshade\.html\?draft=blank" target="_blank" rel="noopener"/);
});

test('startup hides the placeholder scene until the selected session is ready', async () => {
  const app = await readFile(new URL('../public/app.mjs', import.meta.url), 'utf8');
  const html = await readFile(new URL('../public/commonshade.html', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  const startup = app.slice(app.indexOf('async function start()'));
  const sceneReady = startup.indexOf('state.scene = state.trySession.mode === \'temporary\'');
  const initialSnapshot = startup.indexOf('state.tryInitialScene = structuredClone(state.scene)', sceneReady);
  const renderReady = startup.indexOf("renderWorld();\n    $('#main').setAttribute('aria-busy', 'false');", initialSnapshot);
  const reveal = startup.indexOf("$('#app-startup').hidden = true;", renderReady);
  const analysis = startup.indexOf('await requestAnalysis();', reveal);

  assert.match(html, /<body class="is-starting">/);
  assert.match(html, /id="app-startup" class="app-startup" role="status"/);
  assert.match(html, /<main id="main" class="layout" aria-busy="true">/);
  assert.match(styles, /body\.is-starting > :not\(#app-startup\) \{ visibility: hidden; \}/);
  assert.ok(sceneReady >= 0);
  assert.ok(initialSnapshot > sceneReady);
  assert.ok(renderReady > initialSnapshot);
  assert.ok(reveal > renderReady);
  assert.ok(analysis > reveal);
  assert.match(startup, /正在下载并完整校验虚构样例/);
  assert.match(app, /target\.setAttribute\('role', 'alert'\)/);
});
