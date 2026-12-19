import assert from 'node:assert/strict';
import test from 'node:test';
import { createOperationalContextExport, createOperationalContextView } from '../public/operational-context-view.mjs';

class FakeElement {
  constructor(tagName) { this.tagName = tagName; this.children = []; this.listeners = new Map(); this.content = ''; this.value = ''; this.checked = false; this.disabled = false; this.dataset = {}; }
  get textContent() { return this.content + this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.content = String(value); this.children = []; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.content = ''; this.children = [...children]; }
  addEventListener(type, listener) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]); }
  dispatch(type, properties = {}) { const event = { type, preventDefault() {}, ...properties }; for (const listener of this.listeners.get(type) ?? []) listener(event); }
  querySelectorAll(selector) { return selector === 'input[name="operational-context-tag"]' ? this.tagInputs ?? [] : []; }
}

function scene() {
  return { schemaVersion: 1, id: 'context-test', title: '背景测试', site: { latitude: 31, longitude: 121, utcOffset: 8, date: '2026-06-21' }, bounds: { width: 20, depth: 12 }, objects: [], zones: [{ id: 'rest', label: '候车区', color: '#6688aa', x: 8, z: 5, width: 4, depth: 3, people: 4, start: 11, end: 15 }] };
}

function setup() {
  const ids = ['card', 'form', 'zone', 'note', 'basis', 'status', 'context', 'results', 'export', 'clear', 'submit'];
  const elements = new Map(ids.map((id) => ['#operational-context-' + id, new FakeElement(id === 'form' ? 'form' : 'div')]));
  const tagInputs = ['wait', 'queue', 'maintenance'].map((value) => { const input = new FakeElement('input'); input.value = value; return input; });
  elements.get('#operational-context-form').tagInputs = tagInputs;
  const document = { defaultView: {}, querySelector(selector) { if (selector === '#operational-context-card') return elements.get('#operational-context-card'); if (!elements.has(selector)) throw new Error('unexpected selector ' + selector); return elements.get(selector); }, createElement: (tag) => new FakeElement(tag) };
  const state = { scene: scene(), busy: false, preview: false };
  const exports = [];
  const view = createOperationalContextView({ document, getScene: () => state.scene, isBusy: () => state.busy, isPreview: () => state.preview, onExport: (payload) => exports.push(payload) });
  return { elements, tagInputs, state, exports, view };
}

test('records selected operational context without changing the scene', () => {
  const { elements, tagInputs, state, exports, view } = setup();
  tagInputs[0].checked = true; tagInputs[1].checked = true; elements.get('#operational-context-note').value = '班次少时停留更久';
  const before = structuredClone(state.scene);
  elements.get('#operational-context-form').dispatch('submit');
  const [record] = view.getRecords();
  assert.deepEqual(state.scene, before);
  assert.deepEqual(record.tags, ['wait', 'queue']);
  assert.deepEqual(record.tagLabels, ['必须等待', '排队或候车区']);
  assert.equal(record.note, '班次少时停留更久');
  view.render();
  assert.match(elements.get('#operational-context-status').textContent, /已记下 候车区/);
  elements.get('#operational-context-export').dispatch('click');
  assert.equal(exports[0].format, 'commonshade-operational-context');
  assert.equal(exports[0].formatVersion, 1);
  assert.deepEqual(Object.keys(exports[0].records[0]).sort(), ['date', 'id', 'note', 'sceneId', 'sceneTitle', 'tagLabels', 'tags', 'utcOffset', 'zoneId', 'zoneLabel']);
});

test('retains old context and marks changed scene conditions', () => {
  const { elements, tagInputs, state, view } = setup();
  tagInputs[2].checked = true; elements.get('#operational-context-form').dispatch('submit');
  state.scene = { ...state.scene, title: '改过的场景', site: { ...state.scene.site, date: '2026-12-21' } };
  view.render();
  assert.equal(view.getRecords()[0].sceneTitle, '背景测试');
  assert.match(elements.get('#operational-context-context').textContent, /来自其他场景条件/);
  assert.match(elements.get('#operational-context-results').textContent, /与当前场景不同/);
});

test('same-content scene replacement does not create a false difference', () => {
  const { elements, tagInputs, state, view } = setup();
  tagInputs[0].checked = true; elements.get('#operational-context-form').dispatch('submit');
  state.scene = structuredClone(state.scene);
  view.render();
  assert.equal(elements.get('#operational-context-context').textContent, '');
  assert.doesNotMatch(elements.get('#operational-context-results').textContent, /与当前场景不同/);
});

test('zone mutation marks a retained context as belonging to different conditions', () => {
  const { elements, tagInputs, state, view } = setup();
  tagInputs[0].checked = true; elements.get('#operational-context-form').dispatch('submit');
  state.scene.zones[0].label = '改名后的区域';
  view.render();
  assert.match(elements.get('#operational-context-context').textContent, /来自其他场景条件/);
  assert.match(elements.get('#operational-context-results').textContent, /与当前场景不同/);
});

test('preview locks the form without deleting session records', () => {
  const { elements, tagInputs, state, view } = setup();
  tagInputs[0].checked = true; elements.get('#operational-context-form').dispatch('submit');
  state.preview = true; view.render();
  assert.equal(elements.get('#operational-context-submit').disabled, true);
  assert.equal(elements.get('#operational-context-clear').disabled, true);
  const remove = elements.get('#operational-context-results').children[0].children.at(-1);
  assert.equal(remove.disabled, true);
  remove.dispatch('click');
  elements.get('#operational-context-clear').dispatch('click');
  elements.get('#operational-context-form').dispatch('submit');
  assert.equal(view.getRecords().length, 1);
  assert.match(elements.get('#operational-context-basis').textContent, /日期预览是只读/);
});

test('busy state prevents record changes and export even from dispatched events', () => {
  const { elements, tagInputs, state, exports, view } = setup();
  tagInputs[0].checked = true; elements.get('#operational-context-form').dispatch('submit');
  state.busy = true; view.render();
  assert.equal(elements.get('#operational-context-export').disabled, true);
  assert.equal(elements.get('#operational-context-submit').disabled, true);
  elements.get('#operational-context-results').children[0].children.at(-1).dispatch('click');
  elements.get('#operational-context-form').dispatch('submit');
  elements.get('#operational-context-clear').dispatch('click');
  elements.get('#operational-context-export').dispatch('click');
  assert.equal(view.getRecords().length, 1);
  assert.equal(exports.length, 0);
  state.busy = false; view.render();
  assert.equal(elements.get('#operational-context-submit').disabled, false);
  assert.match(elements.get('#operational-context-status').textContent, /已记下/);
});

test('export and public snapshots cannot rewrite retained records', () => {
  const { elements, tagInputs, exports, view } = setup();
  tagInputs[0].checked = true; elements.get('#operational-context-form').dispatch('submit');
  elements.get('#operational-context-export').dispatch('click');
  exports[0].records[0].tags.push('future');
  exports[0].records[0].tagLabels[0] = 'changed';
  const snapshot = view.getRecords();
  snapshot[0].tags.length = 0;
  snapshot[0].note = 'changed';
  assert.deepEqual(view.getRecords()[0].tags, ['wait']);
  assert.deepEqual(view.getRecords()[0].tagLabels, ['必须等待']);
  assert.equal(view.getRecords()[0].note, '');
});

test('empty and oversized notes are rejected without changing the draft', () => {
  const { elements, tagInputs, view } = setup();
  elements.get('#operational-context-form').dispatch('submit');
  assert.equal(view.getRecords().length, 0);
  assert.match(elements.get('#operational-context-status').textContent, /请选择至少一个/);
  tagInputs[0].checked = true;
  elements.get('#operational-context-note').value = '字'.repeat(501);
  elements.get('#operational-context-form').dispatch('submit');
  assert.equal(view.getRecords().length, 0);
  assert.equal(elements.get('#operational-context-note').value.length, 501);
  assert.equal(tagInputs[0].checked, true);
  elements.get('#operational-context-note').value = '字'.repeat(500);
  elements.get('#operational-context-form').dispatch('submit');
  assert.equal(view.getRecords().length, 1);
});

test('record deletion is explicit and clearing preserves the browser confirmation receiver', () => {
  const { elements, tagInputs, view } = setup();
  tagInputs[0].checked = true; elements.get('#operational-context-form').dispatch('submit');
  elements.get('#operational-context-results').children[0].children.at(-1).dispatch('click');
  assert.equal(view.getRecords().length, 0);
  assert.match(elements.get('#operational-context-status').textContent, /已删除/);
  tagInputs[0].checked = true; elements.get('#operational-context-form').dispatch('submit');
  elements.get('#operational-context-clear').dispatch('click');
  assert.equal(view.getRecords().length, 0);
  assert.match(elements.get('#operational-context-status').textContent, /已清空/);
});

test('export whitelist rejects non-array input', () => {
  assert.throws(() => createOperationalContextExport(null), /必须是数组/);
});
