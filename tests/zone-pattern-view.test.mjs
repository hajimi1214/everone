import assert from 'node:assert/strict';
import test from 'node:test';
import { createZonePatternStudy } from '../public/zone-pattern-view.mjs';

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.listeners = new Map();
    this.className = '';
    this.content = '';
    this.value = '';
    this.hidden = false;
    this.disabled = false;
    this.open = false;
  }

  get textContent() {
    return this.content + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value) {
    this.content = String(value);
    this.children = [];
  }

  set innerHTML(value) {
    throw new Error(`Use textContent for user labels: ${JSON.stringify(value)}`);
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
    const event = {
      type, defaultPrevented: false, ...properties,
      preventDefault() { this.defaultPrevented = true; }
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }
}

function scene() {
  return {
    schemaVersion: 1,
    id: 'zone-pattern-view-test',
    title: '活动区时段图交互测试',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 20, depth: 12 },
    objects: [{
      id: 'sail', kind: 'sail', x: 6, z: 4, width: 2, depth: 2,
      height: 3, transmission: 0.25, added: true
    }],
    zones: [{
      id: 'rest', label: '休憩组', color: '#6688aa', x: 6, z: 4,
      width: 5, depth: 3, people: 4, start: 10, end: 12
    }, {
      id: 'play', label: '等候组', color: '#aa8866', x: 14, z: 8,
      width: 5, depth: 3, people: 2, start: 10, end: 12
    }]
  };
}

function freezeInput(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeInput);
    Object.freeze(value);
  }
  return value;
}

function setup(initialScene = scene()) {
  const selectors = {
    '#zone-pattern-card': 'details',
    '#zone-pattern-zone': 'select',
    '#zone-pattern-run': 'button',
    '#zone-pattern-status': 'p',
    '#zone-pattern-results': 'div'
  };
  const elements = new Map(Object.entries(selectors).map(([selector, tagName]) => (
    [selector, new FakeElement(tagName)]
  )));
  const document = {
    querySelector(selector) {
      if (!elements.has(selector)) throw new Error(`Unexpected selector: ${selector}`);
      return elements.get(selector);
    },
    createElement: (tagName) => new FakeElement(tagName),
    createElementNS: (namespace, tagName) => new FakeElement(tagName)
  };
  const find = (selector) => document.querySelector(selector);
  find('#zone-pattern-results').hidden = true;
  const state = { scene: initialScene, busy: false, preview: false, hour: 12 };
  const requests = [];
  const study = createZonePatternStudy({
    document,
    getScene: () => state.scene,
    isBusy: () => state.busy,
    isPreview: () => state.preview,
    compute(snapshot, zoneId, signal) {
      const request = { snapshot, zoneId, signal };
      request.promise = new Promise((resolve, reject) => {
        Object.assign(request, { resolve, reject });
      });
      requests.push(request);
      return request.promise;
    }
  });
  study.render();
  return {
    study, state, requests, find,
    open() {
      find('#zone-pattern-card').open = true;
      find('#zone-pattern-card').dispatch('toggle');
    },
    close() {
      find('#zone-pattern-card').open = false;
      find('#zone-pattern-card').dispatch('toggle');
    }
  };
}

function resultFor(request) {
  const zone = request.snapshot.zones.find((item) => item.id === request.zoneId);
  const cells = Array.from({ length: 6 }, (_unused, index) => {
    const column = index % 3;
    const row = Math.floor(index / 3);
    const width = column === 2 ? 1 : 2;
    const depth = row === 1 ? 1 : 2;
    return {
      x: zone.x - zone.width / 2 + column * 2 + width / 2,
      z: zone.z - zone.depth / 2 + row * 2 + depth / 2,
      width, depth, area: width * depth,
      baselineExposureHours: 1 + index / 10,
      proposalExposureHours: index / 10
    };
  });
  return {
    status: 'ready', zoneId: zone.id,
    sampling: { stepMinutes: 30, cellSize: 2 }, scheduledHours: 2, cells,
    baseline: { exposureHours: 1.18 }, proposal: { exposureHours: 0.18 }
  };
}

async function complete(request, result = resultFor(request)) {
  request.resolve(result);
  await request.promise;
}

function maps(view) {
  const container = view.find('#zone-pattern-results').children.find((node) => node.className === 'zone-pattern-maps');
  return container?.children.map((figure) => figure.children.find((node) => node.tagName === 'svg')) ?? [];
}

function hasNoResults(view) {
  const results = view.find('#zone-pattern-results');
  return results.hidden && results.children.length === 0;
}

test('ZPV1: rendering closed details never starts computation, including empty and busy scenes', () => {
  const view = setup();
  view.study.render();
  view.state.busy = true;
  view.study.render();
  view.state.busy = false;
  view.state.scene.zones = [];
  view.study.render();
  view.find('#zone-pattern-run').dispatch('click');
  assert.equal(view.requests.length, 0);
});

test('ZPV2: opening renders literal suspicious labels and paired results without changing the scene', async () => {
  const input = scene();
  const label = '<img src=x onerror="alert(1)">休憩 & <script>alert(2)</script>';
  Object.assign(input.zones[0], { label, people: 0 });
  const original = structuredClone(input);
  const view = setup(freezeInput(input));
  view.state.preview = true;
  view.open();
  const request = view.requests[0];
  const detached = request.snapshot !== input && request.snapshot.zones[0] !== input.zones[0]
    && request.snapshot.objects[0] !== input.objects[0];
  request.snapshot.objects[0].x = 7;
  await complete(request);
  const results = view.find('#zone-pattern-results');
  assert.deepEqual({
    calls: view.requests.length,
    zoneId: request.zoneId,
    detached,
    optionText: view.find('#zone-pattern-zone').children[0].textContent,
    context: results.children[0]?.textContent,
    contextChildren: results.children[0]?.children.length,
    mean: results.children.find((node) => node.className === 'zone-pattern-mean')?.textContent,
    zeroPeople: results.children[1]?.textContent,
    cells: maps(view).map((map) => map.children.filter((node) => node.tagName === 'rect').length),
    hidden: results.hidden,
    scene: input
  }, {
    calls: 1, zoneId: 'rest', detached: true, optionText: label,
    context: `只读日期预览 · ${label} · 2026-03-20 · 10:00–12:00 · 固定 UTC+0。`,
    contextChildren: 0,
    mean: '活动区面积加权平均：现状 1.18 → 方案 0.18 等效直射小时；模型日间占用 2 h。',
    zeroPeople: '假设人数为 0，仅展示空间日照，不解释为有人受益。',
    cells: [6, 6], hidden: false, scene: original
  });
});

test('ZPV3: selection, in-place scene edits and busy renders clear old maps and reject late results', async () => {
  const outcomes = [];
  const invalidations = [
    ['selection', (view) => {
      const select = view.find('#zone-pattern-zone');
      select.value = select.value === 'rest' ? 'play' : 'rest';
      select.dispatch('change');
    }],
    ['scene edit', (view) => {
      view.state.scene.objects[0].x += 1;
      view.study.render();
    }],
    ['busy', (view) => {
      view.state.busy = true;
      view.study.render();
    }]
  ];
  for (const [name, invalidate] of invalidations) {
    const view = setup();
    view.open();
    await complete(view.requests[0]);
    invalidate(view);
    const acceptedCleared = hasNoResults(view);
    view.state.busy = false;
    view.study.render();
    view.find('#zone-pattern-run').dispatch('click');
    const stale = view.requests.at(-1);
    invalidate(view);
    const pendingCleared = hasNoResults(view);
    view.state.busy = false;
    view.study.render();
    view.find('#zone-pattern-run').dispatch('click');
    const current = view.requests.at(-1);
    await complete(stale);
    const lateIgnored = hasNoResults(view);
    await complete(current);
    outcomes.push({
      name, acceptedCleared, pendingCleared, aborted: stale.signal.aborted, lateIgnored,
      recovered: !view.find('#zone-pattern-results').hidden && maps(view).length === 2
    });
  }
  assert.deepEqual(outcomes, invalidations.map(([name]) => ({
    name, acceptedCleared: true, pendingCleared: true, aborted: true, lateIgnored: true, recovered: true
  })));
});

test('ZPV4: external hour changes reuse an accepted map while the scene stays unchanged', async () => {
  const input = freezeInput(scene());
  const original = structuredClone(input);
  const view = setup(input);
  view.open();
  await complete(view.requests[0]);
  const results = view.find('#zone-pattern-results');
  const header = results.children[0];
  const content = results.textContent;
  for (const hour of [0, 6.5, 20, 24]) {
    view.state.hour = hour;
    view.study.render();
    view.find('#zone-pattern-run').dispatch('click');
  }
  assert.deepEqual({
    calls: view.requests.length,
    sameHeader: results.children[0] === header,
    content: results.textContent,
    hidden: results.hidden,
    scene: input
  }, { calls: 1, sameHeader: true, content, hidden: false, scene: original });
});

test('ZPV5: Arrow, Home and End read the same cell in both maps and stay at grid edges', async () => {
  const view = setup();
  view.open();
  await complete(view.requests[0]);
  const grids = maps(view);
  const cells = grids.map((grid) => grid.children.filter((node) => node.tagName === 'rect'));
  const detail = view.find('#zone-pattern-results').children.find((node) => node.className === 'zone-pattern-cell');
  const scenarios = [
    { keys: ['ArrowRight'], index: 1 },
    { keys: ['ArrowDown'], index: 3 },
    { keys: ['ArrowDown', 'ArrowRight'], index: 4 },
    { keys: ['End'], index: 5 },
    { keys: ['End', 'ArrowUp'], index: 2 },
    { keys: ['End', 'Home'], index: 0 },
    { keys: ['ArrowLeft'], index: 0 },
    { keys: ['End', 'ArrowRight'], index: 5 },
    { keys: ['ArrowRight', 'ArrowUp'], index: 1 },
    { keys: ['End', 'ArrowLeft', 'ArrowDown'], index: 4 }
  ];
  const actual = [];
  const expected = [];
  const result = resultFor(view.requests[0]);
  for (const { keys, index } of scenarios) {
    grids[0].dispatch('keydown', { key: 'Home' });
    const events = keys.map((key, offset) => grids[offset % 2].dispatch('keydown', { key }));
    actual.push({
      keys,
      selected: cells.map((marks) => marks.flatMap((mark, cellIndex) => (
        mark.attributes.stroke === '#233a35' && mark.attributes['stroke-width'] === '2.5' ? [cellIndex] : []
      ))),
      detail: detail.textContent,
      prevented: events.every((event) => event.defaultPrevented)
    });
    const cell = result.cells[index];
    expected.push({
      keys, selected: [[index], [index]],
      detail: `所选采样格：中心 x=${cell.x}、z=${cell.z} m，实际尺寸 ${cell.width} × ${cell.depth} m；现状 ${cell.baselineExposureHours} → 方案 ${cell.proposalExposureHours} 等效直射小时。数值取格内中点，不是整格的实测。`,
      prevented: true
    });
  }
  assert.deepEqual(actual, expected);
});

test('ZPV6: no-daylight replaces old maps with an explanation and no spatial metrics', async () => {
  const input = scene();
  Object.assign(input.zones[1], { start: 0, end: 1 });
  const view = setup(freezeInput(input));
  view.open();
  await complete(view.requests[0]);
  const previousMapCount = maps(view).length;
  const select = view.find('#zone-pattern-zone');
  select.value = 'play';
  select.dispatch('change');
  await complete(view.requests[1], {
    status: 'no-daylight', zoneId: 'play',
    sampling: { stepMinutes: 30, cellSize: 2 }, scheduledHours: 0,
    cells: [], baseline: null, proposal: null
  });
  const results = view.find('#zone-pattern-results');
  assert.deepEqual({
    previousMapCount,
    hidden: results.hidden,
    tags: results.children.map((node) => node.tagName),
    context: results.children[0]?.textContent,
    explanation: results.children[1]?.textContent,
    maps: maps(view).length
  }, {
    previousMapCount: 2, hidden: false, tags: ['p', 'p'],
    context: '等候组 · 2026-03-20 · 00:00–01:00 · 固定 UTC+0。',
    explanation: '不适用：当前采样下没有模型日间占用；不把无日照解释为设施完全遮蔽。',
    maps: 0
  });
});

test('ZPV7: closing aborts a pending request and reopening ignores its late result before recovering', async () => {
  const view = setup();
  view.open();
  const stale = view.requests[0];
  view.close();
  const afterClose = {
    aborted: stale.signal.aborted,
    empty: hasNoResults(view),
    disabled: view.find('#zone-pattern-run').disabled
  };
  view.open();
  const current = view.requests[1];
  await complete(stale);
  const afterLate = {
    empty: hasNoResults(view),
    disabled: view.find('#zone-pattern-run').disabled,
    status: view.find('#zone-pattern-status').textContent
  };
  await complete(current);
  assert.deepEqual({
    afterClose, afterLate,
    calls: view.requests.length,
    maps: maps(view).length,
    hidden: view.find('#zone-pattern-results').hidden,
    disabled: view.find('#zone-pattern-run').disabled
  }, {
    afterClose: { aborted: true, empty: true, disabled: false },
    afterLate: { empty: true, disabled: true, status: '正在按这组时段计算现状与方案的空间格点…' },
    calls: 2, maps: 2, hidden: false, disabled: false
  });
});

test('ZPV8: reopening an unchanged completed scene reuses cached maps and the selected cell', async () => {
  const view = setup(freezeInput(scene()));
  view.open();
  await complete(view.requests[0]);
  const grids = maps(view);
  grids[0].dispatch('keydown', { key: 'End' });
  const results = view.find('#zone-pattern-results');
  const header = results.children[0];
  const content = results.textContent;
  view.close();
  view.study.render();
  view.open();
  assert.deepEqual({
    calls: view.requests.length,
    sameHeader: results.children[0] === header,
    sameMaps: maps(view).map((grid, index) => grid === grids[index]),
    content: results.textContent,
    hidden: results.hidden
  }, { calls: 1, sameHeader: true, sameMaps: [true, true], content, hidden: false });
});
