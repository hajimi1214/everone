import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import * as project from '../public/floatkeeper/full-project.mjs';

const moduleUrl = new URL('../public/floatkeeper/full-ui.mjs', import.meta.url);
const html = readFileSync(new URL('../public/floatkeeper/full.html', import.meta.url), 'utf8');
const source = readFileSync(moduleUrl, 'utf8');
let workerHandler;
const previousSelf = Object.getOwnPropertyDescriptor(globalThis, 'self');
try {
  globalThis.self = {addEventListener(_type, handler) { workerHandler = handler; }};
  await import('../public/floatkeeper/full-worker.mjs');
} finally {
  if (previousSelf) Object.defineProperty(globalThis, 'self', previousSelf);
  else delete globalThis.self;
}

function makeWif(name, size = 24) {
  const entries = Array.from({length: size}, (_unused, index) => (index + 1) + '=' + (index % 2 + 1));
  return ['[WIF]', 'Version=1.1', 'Source Program=' + name, '[CONTENTS]', 'WEAVING=yes',
    'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', 'NOTES=yes',
    '[WEAVING]', 'Shafts=2', 'Treadles=2', 'Rising Shed=yes', '[WARP]', 'Threads=' + size,
    '[WEFT]', 'Threads=' + size, '[THREADING]', ...entries, '[TIEUP]', '1=1', '2=2',
    '[TREADLING]', ...entries, '[NOTES]', '1=retain this source note', ''].join('\n');
}

class Element {
  constructor(tagName, document) {
    this.tagName = tagName;
    this.ownerDocument = document;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.dataset = {};
    this.disabled = false;
    this.hidden = false;
    this.checked = false;
    this.content = '';
    this.currentValue = '';
    const classes = new Set();
    this.classList = {
      toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); }
    };
  }

  get value() { return this.currentValue; }
  set value(value) { this.currentValue = String(value); }
  get options() { return this.children; }
  get textContent() { return this.content + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.content = String(value); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
  dispatch(type, properties = {}) {
    const event = {target: this, currentTarget: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, ...properties};
    for (const handler of this.listeners.get(type) ?? []) handler(event);
    return event;
  }
  append(...children) {
    for (const child of children) { child.parentNode = this; this.children.push(child); }
  }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  add(option) { this.append(option); }
  focus() { this.ownerDocument.activeElement = this; }
  reportValidity() { return true; }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  click() {
    if (this.disabled) return;
    if (this.tagName === 'a') {
      const blob = this.ownerDocument.blobs.get(this.href);
      assert.ok(blob instanceof Blob, 'download link must reference a generated Blob');
      this.ownerDocument.downloads.push({name: this.download, blob});
    }
    this.dispatch('click');
  }
  getBoundingClientRect() { return {left: 0, top: 0, width: 640, height: 400}; }
  getContext(type) {
    assert.equal(type, '2d');
    this.context ??= Object.fromEntries(['setTransform', 'clearRect', 'putImageData', 'drawImage',
      'fillText', 'setLineDash', 'strokeRect', 'fillRect', 'beginPath', 'moveTo', 'lineTo', 'stroke']
      .map(name => [name, () => {}]));
    this.context.createImageData = (width, height) => ({data: new Uint8ClampedArray(width * height * 4)});
    return this.context;
  }
}

function attributes(text) {
  return new Map([...text.matchAll(/([\w:-]+)(?:="([^"]*)")?/gu)].map(match => [match[1], match[2] ?? '']));
}

function createUI() {
  const elements = new Map();
  const frames = new Map();
  let nextFrame = 0;
  const document = {
    downloads: [], blobs: new Map(),
    getElementById(id) { return elements.get(id) ?? null; },
    createElement(tagName) { return new Element(tagName, document); }
  };
  document.body = document.createElement('body');
  for (const match of html.matchAll(/<([a-z][\w-]*)\b([^>]*)>/gu)) {
    const values = attributes(match[2]);
    if (!values.has('id')) continue;
    const element = document.createElement(match[1]);
    for (const [name, value] of values) element.setAttribute(name, value);
    for (const name of ['disabled', 'hidden', 'checked']) element[name] = values.has(name);
    element.value = values.get('value') ?? '';
    elements.set(values.get('id'), element);
  }
  for (const match of html.matchAll(/<select\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/gu)) {
    const select = elements.get(match[1]);
    for (const option of match[2].matchAll(/<option\b([^>]*)>([^<]*)<\/option>/gu)) {
      const element = document.createElement('option');
      element.value = attributes(option[1]).get('value') ?? option[2];
      element.textContent = option[2];
      select.add(element);
    }
    select.value = select.options[0]?.value ?? '';
  }
  const window = new Element('window', document);
  window.devicePixelRatio = 1;
  class LocalWorker {
    postMessage(payload) {
      const previous = Object.getOwnPropertyDescriptor(globalThis, 'self');
      globalThis.self = {postMessage: response => {
        const data = structuredClone(response);
        queueMicrotask(() => { if (!this.terminated) this.onmessage?.({data}); });
      }};
      try { workerHandler({data: structuredClone(payload)}); }
      finally {
        if (previous) Object.defineProperty(globalThis, 'self', previous);
        else delete globalThis.self;
      }
    }
    terminate() { this.terminated = true; }
  }
  class LocalURL extends URL {
    static createObjectURL(blob) {
      const url = 'blob:floatkeeper-' + document.blobs.size;
      document.blobs.set(url, blob);
      return url;
    }
    static revokeObjectURL(url) { document.blobs.delete(url); }
  }
  const importLine = /^import \{([^}]+)\} from '\.\/full-project\.mjs';\r?\n/u;
  assert.match(source, importLine);
  const script = source.replace(importLine, 'const {$1} = project;\n').replaceAll('import.meta.url', 'moduleUrl');
  new Function('project', 'document', 'window', 'Worker', 'Option', 'URL',
    'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'ResizeObserver', 'moduleUrl',
    '"use strict";\n' + script)(project, document, window, LocalWorker,
    function Option(text, value) {
      const element = document.createElement('option'); element.textContent = text; element.value = value; return element;
    }, LocalURL, callback => { frames.set(++nextFrame, callback); return nextFrame; },
    id => frames.delete(id), () => 0, undefined, moduleUrl.href);

  const get = id => { const element = elements.get(id); assert.ok(element, 'missing HTML element #' + id); return element; };
  async function settle() {
    await new Promise(resolve => setImmediate(resolve));
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback();
  }
  async function click(id) {
    assert.equal(get(id).disabled, false, '#' + id + ' must be enabled');
    get(id).click();
    await settle();
  }
  return {
    get, click, downloads: document.downloads,
    async open(name, text) {
      const bytes = new TextEncoder().encode(text);
      get('source-file').files = [{name, size: bytes.byteLength, async arrayBuffer() { return bytes.buffer; }}];
      assert.equal(get('source-file').disabled, false);
      get('source-file').dispatch('change');
      await settle();
    },
    async dispatch(id, type, properties) { const event = get(id).dispatch(type, properties); await settle(); return event; },
    async download(id) {
      const count = document.downloads.length;
      await click(id);
      assert.equal(document.downloads.length, count + 1);
      return document.downloads.at(-1).blob.text();
    },
    beforeUnload() { return window.dispatch('beforeunload'); }
  };
}

async function adoptFirstPick(ui) {
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.equal(ui.get('candidate-panel').hidden, false);
  await ui.click('accept-candidate');
  assert.equal(ui.get('candidate-panel').hidden, true);
  assert.equal(ui.get('undo-adoption').disabled, false);
}

test('canceling a validated replacement preserves adopted WIF, original, protection and working undo until explicit confirmation', async () => {
  const ui = createUI();
  const original = makeWif('Draft A');
  const replacement = makeWif('Draft B', 20);
  const edited = original.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  await ui.open('draft-a.wif', original);
  await adoptFirstPick(ui);
  await ui.click('lock-pick');
  assert.equal(await ui.download('download-current'), edited);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await ui.open('draft-b.wif', replacement);
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('source-name').textContent, 'draft-a.wif');
  await ui.click('replace-cancel');
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('source-name').textContent, 'draft-a.wif');
  assert.equal(ui.get('lock-pick').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('undo-adoption').disabled, false);
  assert.equal(await ui.download('download-current'), edited);
  assert.equal(await ui.download('download-original'), original);
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), original);
  assert.equal(ui.get('lock-pick').getAttribute('aria-pressed'), 'true');
  await ui.open('draft-b.wif', replacement);
  assert.equal(ui.get('replace-panel').hidden, false);
  await ui.click('replace-confirm');
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('source-name').textContent, 'draft-b.wif');
  assert.equal(ui.get('undo-adoption').disabled, true);
  assert.equal(ui.get('locked-picks').children.length, 0);
  assert.equal(await ui.download('download-current'), replacement);
  assert.equal(await ui.download('download-original'), replacement);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
});

test('save-before-replace downloads the old complete project without applying the pending source', async () => {
  const ui = createUI();
  const original = makeWif('Draft A');
  const replacement = makeWif('Draft B');
  await ui.open('draft-a.wif', original);
  await adoptFirstPick(ui);
  await ui.click('lock-pick');
  ui.get('float-limit').value = '4';
  await ui.dispatch('float-limit', 'input');
  await ui.open('draft-b.wif', replacement);
  assert.equal(ui.get('replace-panel').hidden, false);
  const saved = JSON.parse(await ui.download('replace-save'));
  assert.equal(saved.format, 'everday-full-weave');
  assert.equal(saved.version, 2);
  assert.equal(saved.source, original.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2'));
  assert.equal(saved.originalSource, original);
  assert.deepEqual(saved.lockedPicks, [0]);
  assert.equal(saved.limit, 4);
  assert.equal(ui.downloads.at(-1).name, 'draft-a-project.json');
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('source-name').textContent, 'draft-a.wif');
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  await ui.click('replace-cancel');
  assert.equal(ui.get('undo-adoption').disabled, false);
  await ui.open('draft-b.wif', replacement);
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(await ui.download('download-current'), replacement);
});

test('failed WIF and project imports never offer replacement or discard unexported work', async () => {
  const ui = createUI();
  const original = makeWif('Draft A');
  await ui.open('draft-a.wif', original);
  await adoptFirstPick(ui);
  await ui.click('lock-pick');
  for (const [name, text] of [['invalid.wif', original.replace('Version=1.1', 'Version=1.2')],
    ['invalid.json', '{'], ['invalid-project.json', JSON.stringify({format: 'everday-full-weave', version: 2})]]) {
    await ui.open(name, text);
    assert.equal(ui.get('task-status').dataset.tone, 'error');
    assert.equal(ui.get('replace-panel').hidden, true);
    assert.equal(ui.get('source-name').textContent, 'draft-a.wif');
    assert.equal(ui.get('lock-pick').getAttribute('aria-pressed'), 'true');
    assert.equal(ui.get('undo-adoption').disabled, false);
  }
  assert.equal(await ui.download('download-current'), original.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2'));
  assert.equal(await ui.download('download-original'), original);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
});

test('numeric location and shifted arrows synchronize both two-dimensional candidate views', async () => {
  const ui = createUI();
  await ui.open('draft-a.wif', makeWif('Draft A'));
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.equal(ui.get('detail-candidate-panel').hidden, false);
  ui.get('detail-row').value = '5';
  ui.get('detail-column').value = '6';
  await ui.dispatch('detail-locate', 'submit');
  const assertLocation = (row, column) => {
    assert.equal(ui.get('detail-row').value, String(row));
    assert.equal(ui.get('detail-column').value, String(column));
    for (const id of ['detail-current', 'detail-candidate']) {
      assert.ok(ui.get(id).getAttribute('aria-label').includes('选中第 ' + row + ' 梭、第 ' + column + ' 根经线'));
    }
    assert.ok(ui.get('selection-readout').textContent.startsWith('第 ' + row + ' 梭 · 第 ' + column + ' 根经线'));
  };
  assertLocation(5, 6);
  await ui.dispatch('detail-current', 'keydown', {key: 'ArrowRight', shiftKey: true});
  assertLocation(5, 14);
  await ui.dispatch('detail-candidate', 'keydown', {key: 'ArrowDown', shiftKey: true});
  assertLocation(13, 14);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
});
