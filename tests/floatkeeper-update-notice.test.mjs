import assert from 'node:assert/strict';
import test from 'node:test';
import {createUpdateNotice} from '../public/floatkeeper/update-notice.mjs';

function createElement() {
  const listeners = new Map();
  return {
    hidden: true,
    textContent: '',
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    dispatch(type) {
      for (const listener of listeners.get(type) ?? []) listener();
    }
  };
}

function createHarness({waiting = null, installing = null, afterUpdate = null} = {}) {
  const panel = createElement();
  const registrationListeners = new Map();
  const registration = {
    waiting,
    installing,
    updateCount: 0,
    addEventListener(type, listener) {
      if (!registrationListeners.has(type)) registrationListeners.set(type, []);
      registrationListeners.get(type).push(listener);
    },
    async update() {
      this.updateCount += 1;
      afterUpdate?.(this);
    },
    dispatch(type) {
      for (const listener of registrationListeners.get(type) ?? []) listener();
    }
  };
  const worker = installing ?? createElement();
  const document = {getElementById(id) { return id === 'update-notice' ? panel : null; }};
  const serviceWorker = {async getRegistration() { return registration; }};
  const notice = createUpdateNotice({document, serviceWorker});
  return {panel, registration, worker, notice};
}

async function settle() {
  await new Promise(resolve => setImmediate(resolve));
}

test('a waiting edition prompts an explicit save and reopen without reloading', async () => {
  const fixture = createHarness({waiting: {state: 'installed'}});
  await settle();
  assert.equal(fixture.registration.updateCount, 1);
  assert.equal(fixture.panel.hidden, false);
  assert.match(fixture.panel.textContent, /先保存工程/u);
  assert.match(fixture.panel.textContent, /关闭旧标签并重新打开/u);
  assert.match(fixture.panel.textContent, /不会自动刷新/u);
});

test('no registration or no update keeps the notice hidden', async () => {
  const panel = createElement();
  const noRegistration = createUpdateNotice({document: {getElementById: () => panel},
    serviceWorker: {async getRegistration() { return null; }}});
  await settle();
  assert.ok(noRegistration);
  assert.equal(panel.hidden, true);
  const noUpdate = createHarness();
  await settle();
  assert.equal(noUpdate.panel.hidden, true);
});

test('an update discovered while the page stays open shows only waiting guidance', async () => {
  const fixture = createHarness();
  const installing = createElement();
  fixture.registration.installing = installing;
  fixture.registration.dispatch('updatefound');
  await settle();
  assert.equal(fixture.panel.hidden, false);
  assert.match(fixture.panel.textContent, /准备完整离线文件/u);
  fixture.registration.waiting = {state: 'installed'};
  fixture.registration.installing = null;
  installing.dispatch('statechange');
  await settle();
  assert.match(fixture.panel.textContent, /旧缓存脚本与新页面/u);
  assert.equal(fixture.panel.textContent.includes('reload'), false);
});
