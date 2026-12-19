import assert from 'node:assert/strict';
import test from 'node:test';
import { createZoneContinuityStudy } from '../public/zone-continuity-view.mjs';

class FakeElement {
  constructor(tagName, document) { this.tagName = tagName; this.ownerDocument = document; this.children = []; this.attributes = {}; this.listeners = new Map(); this.className = ''; this.content = ''; this.value = ''; this.hidden = false; this.disabled = false; this.open = false; this.style = {}; }
  get textContent() { return this.content + this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.content = String(value); this.children = []; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.content = ''; this.children = [...children]; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  addEventListener(type, listener) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]); }
  focus() { this.ownerDocument.activeElement = this; this.dispatch('focus'); }
  dispatch(type, properties = {}) { const event = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...properties }; for (const listener of this.listeners.get(type) ?? []) listener(event); return event; }
}

function scene() { return { schemaVersion: 1, id: 'continuity-view', title: '连续性界面测试', site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' }, bounds: { width: 20, depth: 12 }, objects: [], zones: [{ id: 'queue', label: '候车组', color: '#6688aa', x: 6, z: 4, width: 4, depth: 2, people: 4, start: 10, end: 12 }] }; }

function setup() {
  const selectors = { '#zone-continuity-card': 'details', '#zone-continuity-zone': 'select', '#zone-continuity-step': 'select', '#zone-continuity-run': 'button', '#zone-continuity-status': 'p', '#zone-continuity-results': 'div' };
  const elements = new Map();
  const document = { activeElement: null, querySelector(selector) { if (!elements.has(selector)) throw new Error(`unexpected ${selector}`); return elements.get(selector); }, createElement: (tag) => new FakeElement(tag, document), createElementNS: (_namespace, tag) => new FakeElement(tag, document) };
  for (const [selector, tag] of Object.entries(selectors)) elements.set(selector, document.createElement(tag));
  elements.get('#zone-continuity-step').value = '30';
  const state = { scene: scene(), busy: false, preview: false }; const requests = [];
  const study = createZoneContinuityStudy({ document, getScene: () => state.scene, isBusy: () => state.busy, isPreview: () => state.preview, compute(snapshot, zoneId, options, signal) { const request = { snapshot, zoneId, options, signal }; request.promise = new Promise((resolve, reject) => Object.assign(request, { resolve, reject })); requests.push(request); return request.promise; } });
  study.render();
  return { document, elements, state, requests, study, open() { elements.get('#zone-continuity-card').open = true; elements.get('#zone-continuity-card').dispatch('toggle'); }, close() { elements.get('#zone-continuity-card').open = false; elements.get('#zone-continuity-card').dispatch('toggle'); } };
}

function descendants(root) { return root.children.flatMap((child) => [child, ...descendants(child)]); }
function findMatrix(root) { return descendants(root).find((child) => child.className === 'zone-continuity-grid'); }

function resultFor(request) {
  const slots = [0, 1, 0, 1].map((transmission, index) => ({ start: 10 + index / 2, end: 10.5 + index / 2, daylight: true, baselineTransmission: 1, proposalTransmission: transmission }));
  return { status: 'ready', zoneId: request.zoneId, sampling: { stepMinutes: request.options.stepMinutes, cellSize: 2 }, scheduledHours: 2, cells: [{ x: 5, z: 3, width: 2, depth: 2, area: 4, baseline: { exposureHours: 2, longestReducedDirectRunHours: 0, longestUnblockedDirectRunHours: 2 }, proposal: { exposureHours: 1, longestReducedDirectRunHours: 0.5, longestUnblockedDirectRunHours: 0.5 }, timeline: slots }, { x: 7, z: 3, width: 2, depth: 2, area: 4, baseline: { exposureHours: 2, longestReducedDirectRunHours: 0, longestUnblockedDirectRunHours: 2 }, proposal: { exposureHours: 1, longestReducedDirectRunHours: 0.5, longestUnblockedDirectRunHours: 0.5 }, timeline: slots }] };
}

test('closed continuity details do not start work', () => { const view = setup(); view.study.render(); view.elements.get('#zone-continuity-run').dispatch('click'); assert.equal(view.requests.length, 0); });

test('opening renders fixed-position rows and time cells without mutating scene', async () => { const view = setup(); const before = structuredClone(view.state.scene); view.open(); const request = view.requests[0]; request.resolve(resultFor(request)); await request.promise; const results = view.elements.get('#zone-continuity-results'); const matrix = findMatrix(results); assert.equal(results.hidden, false); assert.equal(matrix.children.filter((child) => child.className.includes('zone-continuity-row')).length, 3); assert.match(results.textContent, /现状 · 累计等效直射 2 h · 最长连续减弱 0 h · 最长连续未减弱 2 h/); assert.match(results.textContent, /10:00–10:30/); assert.equal(view.elements.get('#zone-continuity-status').textContent, '只读连续性矩阵已生成；仅描述固定采样点，不追踪等待者。'); assert.deepEqual(view.state.scene, before); });

test('busy state cancels the old matrix and ignores a late result', async () => { const view = setup(); view.open(); const request = view.requests[0]; view.state.busy = true; view.study.render(); assert.equal(view.elements.get('#zone-continuity-results').hidden, true); request.resolve(resultFor(request)); await request.promise; assert.equal(view.elements.get('#zone-continuity-results').hidden, true); });

async function readyView(transform = (result) => result) {
  const view = setup();
  view.open();
  const request = view.requests[0];
  request.resolve(transform(resultFor(request)));
  await request.promise;
  const results = view.elements.get('#zone-continuity-results');
  const matrix = findMatrix(results);
  return { ...view, results, matrix, rows: matrix.children.slice(1).map((row) => row.children.slice(1)) };
}

test('repeated arrow navigation keeps original nodes and focus on the selected time cell', async () => {
  const view = await readyView();
  const before = structuredClone(view.state.scene);
  view.rows[0][0].focus();
  assert.equal(view.document.activeElement.dispatch('keydown', { key: 'ArrowRight' }).defaultPrevented, true);
  assert.equal(view.document.activeElement, view.rows[0][1]);
  view.document.activeElement.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(view.document.activeElement, view.rows[0][2]);
  assert.equal(view.matrix.children[1].children[3], view.rows[0][2]);
  assert.match(view.results.textContent, /现状 · 所选采样区间 11:00–11:30：直射未减弱 · 等效直射 100%/);
  assert.equal(view.requests.length, 1);
  assert.deepEqual(view.state.scene, before);
});

test('grid has one tab stop, semantic headers and bounded two-row keyboard navigation', async () => {
  const view = await readyView();
  assert.ok(view.matrix.children[0].children.every((heading) => heading.attributes.role === 'columnheader'));
  assert.ok(view.matrix.children.slice(1).every((row) => row.children[0].attributes.role === 'rowheader'));
  assert.equal(view.rows.flat().filter((button) => button.tabIndex === 0).length, 1);
  view.rows[0][0].focus();
  view.document.activeElement.dispatch('keydown', { key: 'ArrowLeft' });
  assert.equal(view.document.activeElement, view.rows[0][0]);
  view.document.activeElement.dispatch('keydown', { key: 'End' });
  view.document.activeElement.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(view.document.activeElement, view.rows[0][3]);
  view.document.activeElement.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(view.document.activeElement, view.rows[1][3]);
  view.document.activeElement.dispatch('keydown', { key: 'Home' });
  assert.equal(view.document.activeElement, view.rows[1][0]);
  assert.match(view.results.textContent, /方案 · 所选采样区间 10:00–10:30：直射有所减弱 · 等效直射 0%/);
  view.document.activeElement.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(view.document.activeElement, view.rows[0][0]);
  assert.equal(view.rows.flat().filter((button) => button.tabIndex === 0).length, 1);
  assert.equal(view.document.activeElement.dispatch('keydown', { key: 'Tab' }).defaultPrevented, false);
});

test('clicking a baseline or proposal cell keeps focus and describes that exact layout', async () => {
  const view = await readyView();
  for (const rowIndex of [1, 0]) {
    const button = view.rows[rowIndex][0];
    button.focus();
    button.dispatch('click');
    assert.equal(view.document.activeElement, button);
    assert.equal(view.matrix.children[rowIndex + 1].children[1], button);
    assert.equal(button.attributes['aria-selected'], 'true');
    const expected = rowIndex === 0 ? /现状 · 所选采样区间 10:00–10:30：直射未减弱 · 等效直射 100%/ : /方案 · 所选采样区间 10:00–10:30：直射有所减弱 · 等效直射 0%/;
    assert.match(view.results.textContent, expected);
  }
});

test('equal continuous reduction does not hide opaque versus high-transmission exposure', async () => {
  for (const transmission of [0, 0.99]) {
    const view = await readyView((result) => {
      for (const cell of result.cells) {
        cell.timeline.forEach((slot) => { slot.proposalTransmission = transmission; });
        cell.proposal = { exposureHours: transmission * 2, longestReducedDirectRunHours: 2, longestUnblockedDirectRunHours: 0 };
      }
      return result;
    });
    assert.equal(view.rows[1][0].textContent, `直射有所减弱 · 等效直射 ${transmission * 100}%`);
    assert.ok(view.matrix.children[2].children[0].textContent.includes(`累计等效直射 ${transmission * 2} h`));
    assert.match(view.matrix.children[2].children[0].textContent, /最长连续减弱 2 h/);
  }
});

test('point map and coordinate selector share a position without resetting time or recalculating', async () => {
  const view = await readyView((result) => {
    result.cells[1].timeline = result.cells[1].timeline.map((slot) => ({ ...slot, proposalTransmission: 0.99 }));
    result.cells[1].proposal = { exposureHours: 1.98, longestReducedDirectRunHours: 2, longestUnblockedDirectRunHours: 0 };
    return result;
  });
  const before = structuredClone(view.state.scene);
  const nodes = descendants(view.results);
  const pointGrid = nodes.find((node) => node.attributes.id === 'zone-continuity-point-grid' || node.id === 'zone-continuity-point-grid');
  const pointCells = descendants(pointGrid).filter((node) => node.attributes.role === 'gridcell');
  const selector = nodes.find((node) => node.id === 'zone-continuity-cell');
  view.rows[1][2].focus();
  pointCells[1].dispatch('click');
  assert.equal(view.document.activeElement, pointGrid);
  assert.equal(selector.value, '1');
  assert.equal(pointGrid.attributes['aria-activedescendant'], 'zone-continuity-point-1');
  assert.match(view.results.textContent, /位置 x=7、z=3 m/);
  assert.match(view.results.textContent, /方案 · 所选采样区间 11:00–11:30：直射有所减弱 · 等效直射 99%/);
  selector.value = '0';
  selector.dispatch('change');
  assert.equal(pointGrid.attributes['aria-activedescendant'], 'zone-continuity-point-0');
  assert.match(view.results.textContent, /方案 · 所选采样区间 11:00–11:30：直射有所减弱 · 等效直射 0%/);
  assert.equal(view.requests.length, 1);
  assert.deepEqual(view.state.scene, before);
});

test('no-daylight results do not offer a location map or a continuity claim', async () => {
  const view = setup();
  view.open();
  const request = view.requests[0];
  request.resolve({ status: 'no-daylight', zoneId: request.zoneId, sampling: request.options, cells: [], slots: [], scheduledHours: 0 });
  await request.promise;
  const results = view.elements.get('#zone-continuity-results');
  assert.match(results.textContent, /没有模型日间直射/);
  assert.equal(descendants(results).some((node) => node.tagName === 'svg'), false);
  assert.equal(findMatrix(results), undefined);
});
