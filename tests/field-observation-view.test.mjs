import assert from 'node:assert/strict';
import test from 'node:test';
import { createFieldObservationView, modelDescription, parseClock } from '../public/field-observation-view.mjs';

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = new Map();
    this.content = '';
    this.value = '';
    this.disabled = false;
  }

  get textContent() {
    return this.content + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value) {
    this.content = String(value);
    this.children = [];
  }

  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.content = ''; this.children = [...children]; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }
  dispatch(type, properties = {}) {
    const event = { type, defaultPrevented: false, ...properties, preventDefault() { this.defaultPrevented = true; } };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }
}

function scene() {
  return {
    schemaVersion: 1,
    id: 'observation-test',
    title: '现场核对测试',
    site: { latitude: 31, longitude: 121, utcOffset: 8, date: '2026-06-21' },
    bounds: { width: 20, depth: 12 },
    objects: [],
    zones: [{ id: 'rest', label: '休憩区', color: '#6688aa', x: 8, z: 5, width: 4, depth: 3, people: 4, start: 11, end: 15 }]
  };
}

function timeline() {
  return {
    start: 6, end: 20, slots: [{ start: 12, end: 12.5 }],
    zones: [{ id: 'rest', slots: [{ occupied: true, daylight: true, scheduledHours: .5, baselineExposureHours: .4, proposalExposureHours: .1 }] }]
  };
}

function setup() {
  const selectors = [
    ['#field-observation-card', 'details'], ['#field-observation-form', 'form'],
    ['#field-observation-zone', 'select'], ['#field-observation-time', 'input'],
    ['#field-observation-state', 'select'], ['#field-observation-note', 'textarea'],
    ['#field-observation-status', 'p'], ['#field-observation-results', 'div'],
    ['#field-observation-export', 'button'], ['#field-observation-clear', 'button'],
    ['#field-observation-submit', 'button']
  ];
  const elements = new Map(selectors.map(([selector, tagName]) => [selector, new FakeElement(tagName)]));
  const document = {
    defaultView: {},
    querySelector(selector) {
      if (!elements.has(selector)) throw new Error(`Unexpected selector: ${selector}`);
      return elements.get(selector);
    },
    createElement: (tagName) => new FakeElement(tagName)
  };
  const state = { scene: scene(), timeline: timeline(), busy: false, preview: false };
  const exports = [];
  elements.get('#field-observation-state').value = 'sun';
  elements.get('#field-observation-time').value = '12:00';
  const view = createFieldObservationView({
    document,
    getScene: () => state.scene,
    getTimeline: () => state.timeline,
    isBusy: () => state.busy,
    isPreview: () => state.preview,
    onExport: (records, exportedScene) => exports.push({ records, scene: exportedScene })
  });
  return { elements, state, exports, view };
}

test('FOV1: clock validation accepts only half-hour local observations', () => {
  assert.equal(parseClock('12:00'), 12);
  assert.equal(parseClock('12:30'), 12.5);
  assert.equal(parseClock('12:15'), null);
  assert.equal(parseClock('24:30'), null);
  assert.equal(modelDescription(timeline(), 'rest', 12), '模型（12:00–12:30，现状 → 方案）：80% 等效直射 / 20% 等效遮蔽 → 20% 等效直射 / 80% 等效遮蔽');
});

test('FOV2: adding an observation keeps literal notes and exposes the model snapshot separately', () => {
  const view = setup();
  const { elements } = view;
  elements.get('#field-observation-time').value = '12:00';
  elements.get('#field-observation-state').value = 'shade';
  elements.get('#field-observation-note').value = '<b>只遮住北侧</b>';
  elements.get('#field-observation-form').dispatch('submit');
  const text = elements.get('#field-observation-results').textContent;
  assert.match(text, /休憩区 · 12:00/);
  assert.match(text, /现场看到：遮蔽较多/);
  assert.match(text, /模型（12:00–12:30，现状 → 方案）/);
  assert.match(text, /<b>只遮住北侧<\/b>/);
  assert.equal(view.view.getRecords().length, 1);
  assert.equal(elements.get('#field-observation-export').disabled, false);
});

test('FOV3: export is detached and page-only clear/preview/busy controls do not alter the scene', () => {
  const view = setup();
  const { elements, state, exports } = view;
  elements.get('#field-observation-form').dispatch('submit');
  elements.get('#field-observation-export').dispatch('click');
  assert.equal(exports.length, 1);
  exports[0].records[0].note = 'changed outside';
  assert.equal(view.view.getRecords()[0].note, '');
  const original = structuredClone(state.scene);
  state.preview = true;
  view.view.render();
  assert.equal(elements.get('#field-observation-submit').disabled, true);
  state.preview = false;
  state.busy = true;
  view.view.render();
  assert.equal(elements.get('#field-observation-clear').disabled, true);
  state.busy = false;
  view.view.render();
  assert.equal(elements.get('#field-observation-status').textContent, '记录你的观察，不修改模型。');
  assert.deepEqual(state.scene, original);
});
