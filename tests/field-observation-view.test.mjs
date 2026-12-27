import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  createFieldObservationExport,
  createFieldObservationView,
  modelDescription,
  parseClock
} from '../public/field-observation-view.mjs';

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
    stepMinutes: 30,
    start: 6, end: 20, slots: [{ start: 12, end: 12.5 }],
    zones: [{ id: 'rest', slots: [{ occupied: true, daylight: true, scheduledHours: .5, baselineExposureHours: .4, proposalExposureHours: .1 }] }]
  };
}

function alternateTimeline(stepMinutes = 15) {
  return {
    ...timeline(),
    stepMinutes,
    zones: [{ id: 'rest', slots: [{ occupied: true, daylight: true, scheduledHours: .5, baselineExposureHours: .05, proposalExposureHours: .45 }] }]
  };
}

function setup() {
  const selectors = [
    ['#field-observation-card', 'details'], ['#field-observation-form', 'form'],
    ['#field-observation-zone', 'select'], ['#field-observation-time', 'input'],
    ['#field-observation-state', 'select'], ['#field-observation-note', 'textarea'],
    ['#field-observation-context', 'p'], ['#field-observation-status', 'p'], ['#field-observation-results', 'div'],
    ['#field-observation-basis', 'p'], ['#field-observation-match', 'p'],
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
  const exportCalls = [];
  elements.get('#field-observation-state').value = 'sun';
  elements.get('#field-observation-time').value = '12:00';
  const view = createFieldObservationView({
    document,
    getScene: () => state.scene,
    getTimeline: () => state.timeline,
    isBusy: () => state.busy,
    isPreview: () => state.preview,
    onExport: (...args) => exportCalls.push(args)
  });
  return { elements, state, exportCalls, view };
}

test('FOV1: clock validation preserves any actual minute of the civil day', () => {
  assert.equal(parseClock('12:00'), 12);
  assert.equal(parseClock('12:30'), 12.5);
  assert.equal(parseClock('12:17'), 12 + 17 / 60);
  assert.equal(parseClock('06:00'), 6);
  assert.equal(parseClock('19:30'), 19.5);
  assert.equal(parseClock('00:00'), 0);
  assert.equal(parseClock('23:59'), 23 + 59 / 60);
  assert.equal(parseClock('20:00'), 20);
  assert.equal(parseClock('24:00'), null);
  assert.equal(parseClock('24:30'), null);
  for (const invalid of ['', '2:17', '12:60', '12:17:30', ' 12:17']) assert.equal(parseClock(invalid), null);
  assert.equal(modelDescription(timeline(), 'rest', 12), '模型（12:00–12:30，现状 → 方案）：80% 等效直射 / 20% 等效遮蔽 → 20% 等效直射 / 80% 等效遮蔽。这是该时段占用部分的区域均值，不是 12:00 的瞬时值。');
});

test('FOV4: observations outside modeled slots never borrow the final slot', () => {
  const lateTimeline = timeline();
  lateTimeline.slots = [{ start: 19.5, end: 20 }];
  assert.match(modelDescription(lateTimeline, 'rest', 19.5), /19:30–20:00/);
  for (const hour of [0, 6, 20, 23.5]) {
    assert.match(modelDescription(lateTimeline, 'rest', hour), /模型未覆盖这一时刻/);
  }
});

test('FOV2: an observation keeps scene context and a timeline-derived model snapshot', () => {
  const view = setup();
  const { elements } = view;
  elements.get('#field-observation-time').value = '12:00';
  elements.get('#field-observation-state').value = 'shade';
  elements.get('#field-observation-note').value = '<b>只遮住北侧</b>';
  view.state.timeline = alternateTimeline(15);
  elements.get('#field-observation-form').dispatch('submit');
  const text = elements.get('#field-observation-results').textContent;
  assert.match(text, /休憩区 · 12:00/);
  assert.match(text, /现场看到：遮蔽较多/);
  assert.match(text, /<b>只遮住北侧<\/b>/);
  const [record] = view.view.getRecords();
  assert.equal(record.sceneId, 'observation-test');
  assert.equal(record.sceneTitle, '现场核对测试');
  assert.equal(record.date, '2026-06-21');
  assert.equal(record.utcOffset, 8);
  assert.equal(record.zoneId, 'rest');
  assert.equal(record.zoneLabel, '休憩区');
  assert.equal(record.hour, 12);
  assert.equal(record.state, 'shade');
  assert.equal(record.stateLabel, '遮蔽较多');
  assert.equal(record.note, '<b>只遮住北侧</b>');
  assert.deepEqual(record.modelSnapshot, {
    description: '模型（12:00–12:30，现状 → 方案）：10% 等效直射 / 90% 等效遮蔽 → 90% 等效直射 / 10% 等效遮蔽。这是该时段占用部分的区域均值，不是 12:00 的瞬时值。',
    stepMinutes: 15,
    cellSize: 2
  });
  assert.ok(text.includes(record.modelSnapshot.description));
  assert.match(text, /2026-06-21/);
  assert.match(text, /UTC[^\d]*8/);
  assert.equal(elements.get('#field-observation-export').disabled, false);
});

test('FOV3: export sends one versioned whitelist payload without scene context or geometry', () => {
  const view = setup();
  const { elements, exportCalls } = view;
  elements.get('#field-observation-form').dispatch('submit');
  elements.get('#field-observation-export').dispatch('click');
  assert.equal(exportCalls.length, 1);
  assert.equal(exportCalls[0].length, 1);
  const payload = exportCalls[0][0];
  assert.deepEqual(payload, createFieldObservationExport(view.view.getRecords()));
  assert.deepEqual(Object.keys(payload).sort(), ['format', 'formatVersion', 'observations']);
  assert.equal(payload.format, 'commonshade-field-observations');
  assert.equal(payload.formatVersion, 2);
  assert.deepEqual(Object.keys(payload.observations[0]).sort(), [
    'date', 'hour', 'id', 'modelSnapshot', 'note', 'sceneId', 'sceneTitle',
    'state', 'stateLabel', 'utcOffset', 'zoneId', 'zoneLabel'
  ]);
  assert.equal(Object.hasOwn(payload, 'context'), false);
  assert.equal(Object.hasOwn(payload.observations[0], 'x'), false);
  assert.equal(Object.hasOwn(payload.observations[0], 'z'), false);
  assert.equal(Object.hasOwn(payload.observations[0], 'scene'), false);
  const untrustedFields = createFieldObservationExport([{
    ...view.view.getRecords()[0],
    x: 7,
    z: 9,
    scene: view.state.scene,
    unexpected: 'must not export'
  }]);
  assert.deepEqual(Object.keys(untrustedFields.observations[0]).sort(), Object.keys(payload.observations[0]).sort());
});

test('FOV5: stored records retain their original scene and model snapshot after scene and timeline changes', () => {
  const view = setup();
  const { elements, state } = view;
  elements.get('#field-observation-form').dispatch('submit');
  const originalRecord = view.view.getRecords()[0];

  state.scene.site.date = '2026-12-21';
  state.scene.site.utcOffset = 9;
  state.scene.title = '改过的场景标题';
  state.scene.zones[0].x = 17;
  state.scene.zones[0].z = 9;
  state.timeline = alternateTimeline(15);
  view.view.render();

  assert.deepEqual(view.view.getRecords()[0], originalRecord);
  const text = elements.get('#field-observation-results').textContent;
  assert.match(text, /2026-06-21/);
  assert.doesNotMatch(text, /2026-12-21/);
  assert.match(text, /模型（12:00–12:30，现状 → 方案）：80% 等效直射 \/ 20% 等效遮蔽 → 20% 等效直射 \/ 80% 等效遮蔽/);
  assert.doesNotMatch(text, /10% 等效直射/);
  assert.match(elements.get('#field-observation-context').textContent, /来自其他场景条件/);
  assert.match(text, /与当前场景不同/);
});

test('FOV6: date preview renders and exports the old record snapshot without applying preview date', () => {
  const view = setup();
  const { elements, state, exportCalls } = view;
  elements.get('#field-observation-form').dispatch('submit');
  const originalRecord = view.view.getRecords()[0];

  state.scene = {
    ...state.scene,
    title: '日期预览标题',
    site: { ...state.scene.site, date: '2026-12-21', utcOffset: 9 }
  };
  state.timeline = null;
  state.preview = true;
  view.view.render();

  const text = elements.get('#field-observation-results').textContent;
  assert.match(text, /2026-06-21/);
  assert.match(text, /模型（12:00–12:30，现状 → 方案）/);
  assert.doesNotMatch(text, /2026-12-21/);
  assert.match(elements.get('#field-observation-context').textContent, /来自其他场景条件/);
  assert.match(text, /与当前场景不同/);
  assert.equal(elements.get('#field-observation-submit').disabled, true);

  elements.get('#field-observation-export').dispatch('click');
  assert.equal(exportCalls.length, 1);
  assert.equal(exportCalls[0][0].observations[0].date, originalRecord.date);
  assert.equal(exportCalls[0][0].observations[0].utcOffset, originalRecord.utcOffset);
  assert.equal(exportCalls[0][0].observations[0].sceneTitle, originalRecord.sceneTitle);
  assert.deepEqual(exportCalls[0][0].observations[0].modelSnapshot, originalRecord.modelSnapshot);
});

test('FOV7: no timeline blocks adding, while clear permits a fresh record', () => {
  const view = setup();
  const { elements, state } = view;
  state.timeline = null;
  view.view.render();
  assert.equal(elements.get('#field-observation-submit').disabled, true);
  elements.get('#field-observation-form').dispatch('submit');
  assert.deepEqual(view.view.getRecords(), []);

  state.timeline = timeline();
  view.view.render();
  elements.get('#field-observation-form').dispatch('submit');
  assert.equal(view.view.getRecords().length, 1);
  elements.get('#field-observation-clear').dispatch('click');
  assert.deepEqual(view.view.getRecords(), []);
  assert.equal(elements.get('#field-observation-export').disabled, true);

  elements.get('#field-observation-form').dispatch('submit');
  assert.equal(view.view.getRecords().length, 1);
});

test('FOV8: getRecords and export helper return detached snapshots', () => {
  const view = setup();
  const { elements } = view;
  elements.get('#field-observation-form').dispatch('submit');
  const first = view.view.getRecords();
  const second = view.view.getRecords();
  assert.notStrictEqual(first, second);
  assert.notStrictEqual(first[0], second[0]);
  first[0].modelSnapshot.description = '外部修改';
  first[0].note = '外部修改';
  assert.notEqual(view.view.getRecords()[0].modelSnapshot.description, '外部修改');
  assert.notEqual(view.view.getRecords()[0].note, '外部修改');

  const payload = createFieldObservationExport(view.view.getRecords());
  payload.observations[0].modelSnapshot.description = '再次外部修改';
  assert.notEqual(view.view.getRecords()[0].modelSnapshot.description, '再次外部修改');
});

test('FOV9: an ordinary validated scene replacement no longer clears observations', async () => {
  const app = await readFile(new URL('../public/app.mjs', import.meta.url), 'utf8');
  const replacement = app.match(/function replaceScene\([\s\S]*?\n}\n\nfunction adoptExperience/);
  assert.ok(replacement, 'replaceScene integration should remain discoverable');
  assert.doesNotMatch(replacement[0], /fieldObservationView\?\.clear\(/);
});

test('FOV10: a minute-precise observation previews and exports the containing interval without rounding', () => {
  const { elements, view, exportCalls } = setup();
  elements.get('#field-observation-time').value = '12:17';
  elements.get('#field-observation-time').dispatch('input');
  const preview = elements.get('#field-observation-match').textContent;
  assert.match(preview, /12:00–12:30/);
  assert.match(preview, /不是 12:17 的瞬时值/);
  elements.get('#field-observation-form').dispatch('submit');
  assert.match(elements.get('#field-observation-results').textContent, /休憩区 · 12:17/);
  elements.get('#field-observation-export').dispatch('click');
  const [record] = exportCalls[0][0].observations;
  assert.equal(record.hour, 12 + 17 / 60);
  assert.equal(record.modelSnapshot.description, preview);
});

test('FOV11: an observation outside the analysis window remains evidence without a borrowed model slot', () => {
  const { elements, view } = setup();
  for (const value of ['00:00', '20:00', '23:59']) {
    elements.get('#field-observation-time').value = value;
    elements.get('#field-observation-form').dispatch('submit');
  }
  const records = view.getRecords();
  assert.deepEqual(records.map((record) => record.hour), [0, 20, 23 + 59 / 60]);
  records.forEach((record) => {
    assert.match(record.modelSnapshot.description, /不作模型比较/);
    assert.doesNotMatch(record.modelSnapshot.description, /等效直射/);
  });
  assert.match(elements.get('#field-observation-results').textContent, /23:59/);
});

test('FOV12: a partly occupied model interval is not misrepresented as occupancy at the observed minute', () => {
  const { elements, state, view } = setup();
  state.scene.zones[0].start = 12.25;
  state.scene.zones[0].end = 12.4;
  view.render();
  for (const value of ['12:05', '12:24']) {
    elements.get('#field-observation-time').value = value;
    elements.get('#field-observation-time').dispatch('change');
    const preview = elements.get('#field-observation-match').textContent;
    assert.match(preview, /不在该活动组的假设时段（12:15–12:24）/);
    assert.doesNotMatch(preview, /等效直射/);
    elements.get('#field-observation-form').dispatch('submit');
    assert.equal(view.getRecords().at(-1).modelSnapshot.description, preview);
  }
  elements.get('#field-observation-time').value = '12:15';
  elements.get('#field-observation-time').dispatch('input');
  assert.match(elements.get('#field-observation-match').textContent, /该时段占用部分的区域均值/);
});

test('FOV13: recording date and fixed offset are shown before saving and follow the current scene', () => {
  const { elements, state, view } = setup();
  const basis = elements.get('#field-observation-basis');
  assert.match(basis.textContent, /记录日期：2026-06-21 · UTC\+8/);
  assert.match(basis.textContent, /不是设备的当前日期或时间/);
  state.scene.site.date = '2026-12-21';
  state.scene.site.utcOffset = -3.5;
  view.render();
  assert.match(basis.textContent, /2026-12-21 · UTC-3.5/);
  state.busy = true;
  view.render();
  assert.doesNotMatch(elements.get('#field-observation-match').textContent, /等效直射/);
});

test('FOV14: field controls expose minute precision and use their responsive layout', async () => {
  const html = await readFile(new URL('../public/commonshade.html', import.meta.url), 'utf8');
  assert.match(html, /id="field-observation-form" class="field-observation-form"/);
  assert.match(html, /id="field-observation-time"[^>]+min="00:00"[^>]+max="23:59"[^>]+step="60"/);
  assert.match(html, /aria-describedby="field-observation-basis field-observation-match"/);
});
