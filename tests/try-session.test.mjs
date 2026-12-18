import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadTrySample, resolveTrySession } from '../public/try-session.mjs';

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
    assert.deepEqual(resolveTrySession(`?try=${sample}`), { mode: 'temporary', sample, file });
  }

  for (const search of ['?try=unknown', '?try=', '?try=removal-two-sails&try=removal-overlap']) {
    assert.equal(resolveTrySession(search).mode, 'invalid');
  }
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
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const persistence = app.match(/function persistScene\(scene\) \{([\s\S]*?)\n\}/)?.[1];

  assert.ok(persistence);
  assert.match(persistence, /state\.trySession\?\.mode === 'temporary'/);
  assert.match(persistence, /if \(issues\.length\) throw/);
  assert.equal((app.match(/saveProject\(/g) ?? []).length, 1);
  assert.match(app, /state\.scene = state\.trySession\.mode === 'temporary'\s*\? await loadTrySample\(state\.trySession\)\s*: makeScene\(\)/);
  assert.match(html, /不会读取或改写设备保存的场地/);
  assert.match(html, /id="scene-persistence-note"/);
});
