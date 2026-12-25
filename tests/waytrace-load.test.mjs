import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const workerSource = (await readFile(new URL('../public/waytrace/worker.mjs', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?$/gm, '')
  .replaceAll('import.meta.url', "'https://example.test/waytrace/worker.mjs'");

for (const phase of ['headers', 'body']) {
  test('Waytrace archive deadline covers stalled ' + phase + ' before analysis', async () => {
    const messages = [];
    let receive;
    let deadline;
    let cleanup = false;
    let bodyRequested = false;
    let parseCalls = 0;
    let reachedPhase;
    const phaseStarted = new Promise(resolve => { reachedPhase = resolve; });
    const stalled = signal => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
    });
    const context = vm.createContext({
      self: { addEventListener(type, listener) { receive = listener; }, postMessage(message) { messages.push(message); } },
      manifest: { sourceFile: 'data/bremen-latest.osm.pbf' },
      parseWaytrace() { parseCalls += 1; throw new Error('must not analyze an incomplete archive'); },
      AbortController, URL,
      setTimeout(callback, delay) { assert.equal(delay, 30000); deadline = callback; return 1; },
      clearTimeout() { cleanup = true; },
      async fetch(url, { signal }) {
        if (phase === 'headers') { reachedPhase(); return stalled(signal); }
        return { ok: true, async arrayBuffer() { bodyRequested = true; reachedPhase(); return stalled(signal); } };
      }
    });
    new vm.Script(workerSource).runInContext(context);
    const pending = receive({ data: { type: 'LOAD_WAY' } });
    await phaseStarted;
    if (phase === 'body') assert.equal(bodyRequested, true);
    assert.equal(cleanup, false);
    deadline();
    await pending;
    assert.equal(cleanup, true);
    assert.equal(parseCalls, 0);
    assert.equal(messages.some(message => message.result), false);
    assert.match(messages.at(-1).error, /读取超时/);
  });
}
