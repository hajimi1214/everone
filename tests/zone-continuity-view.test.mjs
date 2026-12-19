import assert from 'node:assert/strict';
import test from 'node:test';
import { createZoneContinuityStudy } from '../public/zone-continuity-view.mjs';

class FakeElement {
  constructor(tagName) { this.tagName = tagName; this.children = []; this.attributes = {}; this.listeners = new Map(); this.className = ''; this.content = ''; this.value = ''; this.hidden = false; this.disabled = false; this.open = false; this.style = {}; }
  get textContent() { return this.content + this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.content = String(value); this.children = []; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.content = ''; this.children = [...children]; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, listener) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]); }
  dispatch(type, properties = {}) { const event = { type, preventDefault() {}, ...properties }; for (const listener of this.listeners.get(type) ?? []) listener(event); }
}

function scene() { return { schemaVersion: 1, id: 'continuity-view', title: '连续性界面测试', site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' }, bounds: { width: 20, depth: 12 }, objects: [], zones: [{ id: 'queue', label: '候车组', color: '#6688aa', x: 6, z: 4, width: 4, depth: 2, people: 4, start: 10, end: 12 }] }; }

function setup() {
  const selectors = { '#zone-continuity-card': 'details', '#zone-continuity-zone': 'select', '#zone-continuity-step': 'select', '#zone-continuity-run': 'button', '#zone-continuity-status': 'p', '#zone-continuity-results': 'div' };
  const elements = new Map(Object.entries(selectors).map(([selector, tag]) => [selector, new FakeElement(tag)]));
  elements.get('#zone-continuity-step').value = '30';
  const document = { querySelector(selector) { if (!elements.has(selector)) throw new Error(`unexpected ${selector}`); return elements.get(selector); }, createElement: (tag) => new FakeElement(tag) };
  const state = { scene: scene(), busy: false, preview: false }; const requests = [];
  const study = createZoneContinuityStudy({ document, getScene: () => state.scene, isBusy: () => state.busy, isPreview: () => state.preview, compute(snapshot, zoneId, options, signal) { const request = { snapshot, zoneId, options, signal }; request.promise = new Promise((resolve, reject) => Object.assign(request, { resolve, reject })); requests.push(request); return request.promise; } });
  study.render();
  return { elements, state, requests, study, open() { elements.get('#zone-continuity-card').open = true; elements.get('#zone-continuity-card').dispatch('toggle'); }, close() { elements.get('#zone-continuity-card').open = false; elements.get('#zone-continuity-card').dispatch('toggle'); } };
}

function resultFor(request) {
  const slots = [0, 1, 0, 1].map((transmission, index) => ({ start: 10 + index / 2, end: 10.5 + index / 2, daylight: true, baselineTransmission: 1, proposalTransmission: transmission }));
  return { status: 'ready', zoneId: request.zoneId, sampling: { stepMinutes: request.options.stepMinutes, cellSize: 2 }, scheduledHours: 2, cells: [{ x: 5, z: 3, width: 2, depth: 2, area: 4, baseline: { exposureHours: 2, longestReducedDirectRunHours: 0, longestUnblockedDirectRunHours: 2 }, proposal: { exposureHours: 1, longestReducedDirectRunHours: 0.5, longestUnblockedDirectRunHours: 0.5 }, timeline: slots }, { x: 7, z: 3, width: 2, depth: 2, area: 4, baseline: { exposureHours: 2, longestReducedDirectRunHours: 0, longestUnblockedDirectRunHours: 2 }, proposal: { exposureHours: 1, longestReducedDirectRunHours: 0.5, longestUnblockedDirectRunHours: 0.5 }, timeline: slots }] };
}

test('closed continuity details do not start work', () => { const view = setup(); view.study.render(); view.elements.get('#zone-continuity-run').dispatch('click'); assert.equal(view.requests.length, 0); });

test('opening renders fixed-position rows and time cells without mutating scene', async () => { const view = setup(); const before = structuredClone(view.state.scene); view.open(); const request = view.requests[0]; request.resolve(resultFor(request)); await request.promise; const results = view.elements.get('#zone-continuity-results'); const matrix = results.children.find((child) => child.className === 'zone-continuity-grid'); assert.equal(results.hidden, false); assert.equal(matrix.children.filter((child) => child.className.includes('zone-continuity-row')).length, 3); assert.match(results.textContent, /现状 · 最长连续直射减弱 0 h · 最长连续直射未减弱 2 h/); assert.match(results.textContent, /10:00–10:30/); assert.equal(view.elements.get('#zone-continuity-status').textContent, '只读连续性矩阵已生成；仅描述固定采样点，不追踪等待者。'); assert.deepEqual(view.state.scene, before); });

test('busy state cancels the old matrix and ignores a late result', async () => { const view = setup(); view.open(); const request = view.requests[0]; view.state.busy = true; view.study.render(); assert.equal(view.elements.get('#zone-continuity-results').hidden, true); request.resolve(resultFor(request)); await request.promise; assert.equal(view.elements.get('#zone-continuity-results').hidden, true); });
