import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as engine from '../public/sameorder/engine.mjs';

const appSource = readFileSync(new URL('../public/sameorder/app.mjs', import.meta.url), 'utf8');

function descendants(node) {
  return [node, ...node.children.flatMap(descendants)];
}

class FakeElement {
  constructor(tagName, document) {
    this.tagName = tagName;
    this.ownerDocument = document;
    this.parentNode = null;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = new Map();
    this.className = '';
    this.content = '';
    this.currentValue = '';
    this.disabled = false;
  }

  get textContent() { return this.content + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.content = String(value); }
  set innerHTML(_value) { throw new Error('User text must use textContent.'); }
  get value() { return this.currentValue; }
  set value(value) {
    const text = String(value);
    this.currentValue = this.tagName === 'textarea' ? text.replace(/\r\n?/gu, '\n')
      : this.tagName === 'input' && this.type === 'text' ? text.replace(/[\r\n]/gu, '') : text;
  }

  get classList() {
    return {
      toggle: (name, enabled) => {
        const names = new Set(this.className.split(/\s+/u).filter(Boolean));
        if (enabled) names.add(name);
        else names.delete(name);
        this.className = [...names].join(' ');
      }
    };
  }

  contains(node) { return descendants(this).includes(node); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  append(...children) {
    for (const child of children) {
      child.remove();
      child.parentNode = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children) {
    for (const child of [...this.children]) child.remove();
    this.content = '';
    this.append(...children);
  }
  remove() {
    if (!this.parentNode) return;
    if (this.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = this.ownerDocument.body;
    this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  focus() {
    if (!this.disabled && this.ownerDocument.body.contains(this)) this.ownerDocument.activeElement = this;
  }
  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  async dispatch(type, properties = {}) {
    const event = { type, target: this, isComposing: false, ...properties };
    await Promise.all((this.listeners.get(type) ?? []).map(listener => listener(event)));
  }
  async click() {
    if (this.disabled) return;
    if (this.tagName === 'a') this.ownerDocument.downloads.push(this.ownerDocument.blobs.get(this.href));
    await this.dispatch('click');
  }
}

function setup() {
  const document = {
    activeElement: null, downloads: [], blobs: new Map(),
    createElement: tagName => new FakeElement(tagName, document),
    getElementById: id => descendants(document.body).find(element => element.id === id) ?? null
  };
  document.body = document.createElement('body');
  for (const [id, tagName] of [
    ['subject', 'input'], ['voice-cards', 'div'], ['paired-labels', 'div'], ['status', 'p'],
    ['draft-file', 'input'], ['example-button', 'button'], ['save-button', 'button'], ['load-button', 'button']
  ]) {
    const element = document.createElement(tagName);
    element.id = id;
    if (id === 'subject') element.type = 'text';
    document.body.append(element);
  }
  vm.runInNewContext(appSource.replace(/^import .*;\r?$/gmu, ''), {
    ...engine, document, Blob,
    URL: {
      createObjectURL(blob) {
        const url = 'blob:sameorder-' + document.downloads.length;
        document.blobs.set(url, blob);
        return url;
      },
      revokeObjectURL(url) { document.blobs.delete(url); }
    },
    setTimeout(callback) { callback(); }
  });
  const element = id => document.getElementById(id);
  return {
    document, element,
    editors: () => descendants(element('voice-cards')).filter(node => node.tagName === 'input' || node.tagName === 'textarea'),
    boards: () => descendants(element('paired-labels')).filter(node => node.className === 'move-board'),
    panels: () => descendants(element('paired-labels')).filter(node => node.className === 'label-version'),
    async loadText(text) {
      element('draft-file').files = [{ size: Buffer.byteLength(text), text: async () => text }];
      await element('draft-file').dispatch('change');
    },
    async snapshot() {
      const count = document.downloads.length;
      await element('save-button').click();
      assert.equal(document.downloads.length, count + 1);
      return JSON.parse(await document.downloads.at(-1).text());
    }
  };
}

function renderedStatements(panel) {
  return descendants(panel).filter(node => node.tagName === 'li').map(item => item.children[0].textContent);
}

test('editing every voice leaves one attached move board and preserves editor focus', async () => {
  const view = setup();
  const board = view.boards()[0];
  const moveButton = view.element('move-甲--1');
  for (const [index, editor] of view.editors().entries()) {
    editor.focus();
    editor.value = '保留原话 ' + index;
    await editor.dispatch('input');
    assert.equal(view.boards().length, 1);
    assert.ok(view.boards()[0] === board);
    assert.equal(view.element('move-甲--1'), moveButton);
    assert.equal(view.document.activeElement, editor);
    assert.equal(descendants(board).filter(node => node.tagName === 'button').length, 6);
    assert.ok(view.panels().every(panel => renderedStatements(panel).includes(editor.value)));
  }
});

test('successive moves keep focus on an enabled button of the same voice, including at edges', async () => {
  const view = setup();
  const original = await view.snapshot();
  for (const [direction, expectedFocus, order] of [
    [-1, 1, ['甲', '乙', '丙']], [1, 1, ['乙', '甲', '丙']],
    [1, -1, ['乙', '丙', '甲']], [-1, -1, ['乙', '甲', '丙']]
  ]) {
    const button = view.element('move-甲-' + direction);
    button.focus();
    await button.click();
    const focused = view.element('move-甲-' + expectedFocus);
    assert.equal(view.document.activeElement, focused);
    assert.equal(focused.disabled, false);
    assert.equal(view.boards().length, 1);
    const snapshot = await view.snapshot();
    assert.deepEqual(snapshot.orderB, order);
    assert.deepEqual(snapshot.orderA, original.orderA);
    assert.deepEqual(snapshot.statements, original.statements);
  }
});

test('both label-subject titles synchronize literal subject text without markup or focus loss', async () => {
  const view = setup();
  const input = view.element('subject');
  const text = '一只 <img src=x onerror=alert(1)> & 杯子';
  input.focus();
  input.value = text;
  await input.dispatch('input');
  for (const panel of view.panels()) {
    const title = descendants(panel).find(node => node.className === 'label-subject');
    assert.ok(title);
    assert.equal(title.textContent, text);
    assert.equal(descendants(panel).some(node => node.tagName === 'img'), false);
  }
  assert.equal(view.document.activeElement, input);
  assert.equal(view.boards().length, 1);
  assert.equal((await view.snapshot()).subject, text);
});

test('multiline imports use two-row textareas and preserve original line endings through unrelated edits', async () => {
  const view = setup();
  const draft = engine.createDefaultDraft();
  draft.statements = [
    { voice: '甲', text: ' 前一行\n后一行 😀 ' },
    { voice: '乙', text: '原始\r\n换行' },
    { voice: '丙', text: '另一个\r换行' }
  ];
  await view.loadText(JSON.stringify(draft));
  for (const [index, editor] of view.editors().entries()) {
    assert.equal(editor.tagName, 'textarea');
    assert.equal(editor.rows, 2);
    assert.equal(editor.value, draft.statements[index].text.replace(/\r\n?/gu, '\n'));
  }
  const expected = new Map(draft.statements.map(statement => [statement.voice, statement.text]));
  for (const [index, panel] of view.panels().entries()) {
    assert.deepEqual(renderedStatements(panel), (index === 0 ? draft.orderA : draft.orderB).map(voice => expected.get(voice)));
  }
  view.element('subject').value = '换了标题';
  await view.element('subject').dispatch('input');
  await view.element('move-甲--1').click();
  assert.deepEqual((await view.snapshot()).statements, draft.statements);
  view.editors()[0].value = '编辑后的\n两行';
  await view.editors()[0].dispatch('input');
  const snapshot = await view.snapshot();
  assert.equal(snapshot.statements[0].text, '编辑后的\n两行');
  assert.equal(snapshot.statements[1].text, draft.statements[1].text);
});

test('IME composition retains all pending text and validates only when composition ends', async () => {
  const view = setup();
  const editor = view.editors()[0];
  const pending = '😀'.repeat(160) + 'e\u0301';
  editor.focus();
  await editor.dispatch('compositionstart');
  editor.value = pending;
  await editor.dispatch('input', { isComposing: true });
  assert.equal(editor.value, pending);
  assert.equal(view.element('save-button').disabled, true);
  assert.doesNotMatch(view.element('status').textContent, /超过|完整字符不会被拆开/u);
  await editor.dispatch('compositionend');
  assert.equal(editor.value, pending);
  assert.equal(view.document.activeElement, editor);
  assert.equal(view.element('save-button').disabled, true);
  assert.match(view.element('status').textContent, /160/u);
  await view.element('save-button').dispatch('click');
  assert.equal(view.document.downloads.length, 0);
  editor.value = '👩‍🔬'.repeat(53) + 'e';
  await editor.dispatch('input');
  assert.equal(view.element('save-button').disabled, false);
  assert.equal((await view.snapshot()).statements[0].text, editor.value);
});

test('overlong subjects and sentences remain editable and block exports until every field is repaired', async () => {
  const view = setup();
  const editor = view.editors()[1];
  const subject = view.element('subject');
  editor.value = '😀'.repeat(161);
  await editor.dispatch('input');
  subject.value = '𠮷'.repeat(61);
  await subject.dispatch('input');
  assert.equal(editor.value, '😀'.repeat(161));
  assert.equal(subject.value, '𠮷'.repeat(61));
  assert.equal(view.element('save-button').disabled, true);
  assert.equal(view.boards().length, 1);
  editor.value = '😀'.repeat(160);
  await editor.dispatch('input');
  assert.equal(view.element('save-button').disabled, true);
  subject.value = '𠮷'.repeat(60);
  await subject.dispatch('input');
  assert.equal(view.element('save-button').disabled, false);
  const snapshot = await view.snapshot();
  assert.equal(snapshot.subject, subject.value);
  assert.equal(snapshot.statements[1].text, editor.value);
  editor.value = '';
  await editor.dispatch('input');
  assert.equal((await view.snapshot()).statements[1].text, '');
});

test('failed imports keep pending edits and export blocking, while a valid load or example restores controls once', async () => {
  const view = setup();
  const editor = view.editors()[0];
  const pending = '未'.repeat(161);
  editor.value = pending;
  await editor.dispatch('input');
  await view.loadText('{');
  assert.equal(view.editors()[0], editor);
  assert.equal(editor.value, pending);
  assert.equal(view.element('save-button').disabled, true);
  await view.loadText(JSON.stringify(engine.createDefaultDraft()));
  assert.equal(view.element('save-button').disabled, false);
  assert.deepEqual((await view.snapshot()).statements, engine.createDefaultDraft().statements);
  await view.element('example-button').click();
  assert.equal(view.boards().length, 1);
  assert.equal(view.panels().length, 2);
  assert.equal(view.editors().length, 3);
});
