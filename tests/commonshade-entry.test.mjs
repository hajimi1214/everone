import assert from 'node:assert/strict';
import {access, readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createBlankTryDraft, resolveTrySession} from '../public/try-session.mjs';
import {loadSavedProject, validateProject} from '../public/project.mjs';

const publicDirectory = new URL('../public/', import.meta.url);
const entryUrl = new URL('commonshade.html', publicDirectory);
const html = await readFile(entryUrl, 'utf8');
const application = await readFile(new URL('app.mjs', publicDirectory), 'utf8');
const projectModule = await readFile(new URL('project.mjs', publicDirectory), 'utf8');

test('Commonshade retains the original 239 UI identifiers without depending on the portal markup', () => {
  const identifiers = source => [...source.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  const duplicateIds = identifiers(html);

  assert.equal(duplicateIds.length, 239);
  assert.equal(new Set(duplicateIds).size, duplicateIds.length);
  assert.match(html, /href="\.\/commonshade\.html\?draft=blank"/);
  assert.match(html, /EVERDAY Lab · 作品档案/);
  assert.match(projectModule, /const STORAGE_KEY = 'commonshade\.project'/);
  assert.match(application, /resolveTrySession\(window\.location\.search\)/);
  assert.doesNotMatch(application, /window\.location\.pathname/);
});

test('relative Commonshade style and startup scripts resolve from the duplicate page', async () => {
  const resources = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["']/g)]
    .map(match => match[1]).filter(path => !path.startsWith('data:') && !path.startsWith('http:') && !path.startsWith('https:'));
  const urls = resources.map(resource => new URL(resource, entryUrl));

  assert.ok(resources.includes('./styles.css'));
  assert.ok(resources.includes('./app.mjs'));
  assert.ok(resources.includes('./offline.mjs'));
  for (const url of urls) await access(fileURLToPath(url));
  assert.equal(new URL('./app.mjs', entryUrl).href, new URL('app.mjs', publicDirectory).href);
  assert.equal(new URL('./offline.mjs', entryUrl).href, new URL('offline.mjs', publicDirectory).href);
});

test('Commonshade normal-mode scenes still use the same local save without changing its content', () => {
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const projectJson = JSON.stringify({
    format: 'commonshade', formatVersion: 1, scene: {
      schemaVersion: 1, id: 'entry-preservation-test', title: '保留的场景',
      site: {latitude: 31.23, longitude: 121.47, utcOffset: 8, date: '2026-06-21'},
      bounds: {width: 48, depth: 34}, objects: [],
      zones: [{id: 'test-zone', label: '停留处', color: '#d5815a', x: 20, z: 15, width: 8, depth: 6, people: 4, start: 12, end: 16}],
    }
  }, null, 2);
  const saved = new Map([['commonshade.project', projectJson]]);
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {
    getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value),
  }});

  try {
    const previous = loadSavedProject();
    const session = resolveTrySession(new URL('commonshade.html', entryUrl).search);
    const temporary = resolveTrySession(new URL('commonshade.html?draft=blank', entryUrl).search);
    const draft = createBlankTryDraft();

    assert.deepEqual(session, {mode: 'normal'});
    assert.deepEqual(temporary, {mode: 'temporary', kind: 'blank'});
    assert.deepEqual(validateProject(previous), []);
    assert.deepEqual(validateProject(draft), []);
    assert.equal(JSON.stringify(loadSavedProject()), JSON.stringify(previous));
    assert.equal(saved.get('commonshade.project'), projectJson);
  } finally {
    if (previousStorage === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, 'localStorage', previousStorage);
  }
});
