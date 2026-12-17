import assert from 'node:assert/strict';
import test from 'node:test';
import { createRouteStudy } from '../public/route-view.mjs';

function scene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'route-view-test',
    title: '地面检测线交互测试',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 20, depth: 12 },
    objects: [],
    zones: [],
    ...overrides
  };
}

function freezeInput(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeInput);
    Object.freeze(value);
  }
  return value;
}

class FakeElement {
  constructor(tagName, id = '') {
    this.tagName = tagName;
    this.id = id;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.attributes = {};
    this.listeners = new Map();
    this.value = '';
    this.hidden = false;
    this.disabled = false;
    this.content = '';
  }

  get textContent() {
    return this.content + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value) {
    this.content = String(value);
    this.children = [];
  }

  append(...children) {
    this.children.push(...children);
  }

  replaceChildren(...children) {
    this.content = '';
    this.children = [...children];
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  querySelectorAll(selector) {
    if (selector !== 'input') throw new Error(`Unexpected child selector: ${selector}`);
    return this.children.filter((child) => child.tagName === 'input');
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  dispatch(type) {
    const event = { type, preventDefault() { this.defaultPrevented = true; } };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }

  focus(options) {
    this.focusOptions = options;
  }

  scrollIntoView(options) {
    this.scrollOptions = options;
  }
}

function setup(initialScene = scene()) {
  const selectors = {
    '#route-pick': 'button',
    '#route-apply': 'button',
    '#route-cancel': 'button',
    '#route-clear': 'button',
    '#route-coordinate-form': 'form',
    '#route-start-x': 'input',
    '#route-start-z': 'input',
    '#route-end-x': 'input',
    '#route-end-z': 'input',
    '#route-results': 'div',
    '#route-status': 'p',
    '#route-legend': 'div',
    '#site-viewport': 'div',
    '#site-svg': 'svg'
  };
  const elements = new Map(Object.entries(selectors).map(([selector, tagName]) => (
    [selector, new FakeElement(tagName, selector.slice(1))]
  )));
  const document = {
    querySelector(selector) {
      if (!elements.has(selector)) throw new Error(`Unexpected selector: ${selector}`);
      return elements.get(selector);
    },
    createElement: (tagName) => new FakeElement(tagName)
  };
  const find = (selector) => document.querySelector(selector);
  const inputs = ['start-x', 'start-z', 'end-x', 'end-z'].map((name) => find(`#route-${name}`));
  find('#route-coordinate-form').append(...inputs);
  const state = { scene: freezeInput(initialScene), hour: 12, layer: 'shadows', busy: false, changes: 0 };
  const study = createRouteStudy({
    document,
    getScene: () => state.scene,
    getHour: () => state.hour,
    getLayer: () => state.layer,
    isBusy: () => state.busy,
    isPreview: () => false,
    preparePick: () => { state.layer = 'shadows'; },
    onChange() {
      state.changes += 1;
      study.render();
    }
  });
  study.render();
  return {
    study, state, find, inputs,
    begin: () => find('#route-pick').dispatch('click'),
    coordinates: () => inputs.map((input) => input.value),
    replaceScene: (nextScene) => { state.scene = freezeInput(nextScene); }
  };
}

function chooseStart(view, start = { x: 2, z: 2 }) {
  view.begin();
  view.study.moveCursor(start);
  view.study.point(view.study.render().cursor);
}

function complete(view, start = { x: 2, z: 2 }, end = { x: 10, z: 2 }) {
  chooseStart(view, start);
  view.study.moveCursor(end);
  view.study.point(view.study.render().cursor);
  return view.study.render();
}

test('RV1: picking starts at the centre of non-square bounds without accepting endpoints', () => {
  const view = setup();
  view.begin();
  assert.deepEqual(view.study.render(), {
    start: null, end: null, cursor: { x: 10, z: 6 }, pick: 'start', disabled: false, result: null
  });
});

test('RV1: starting a new pick uses the current scene bounds', () => {
  const view = setup();
  view.replaceScene(scene({ bounds: { width: 7, depth: 5 } }));
  view.begin();
  assert.deepEqual(view.study.render().cursor, { x: 3.5, z: 2.5 });
});

for (const [name, candidate, expected] of [
  ['fractional coordinates', { x: 0.5, z: 10.5 }, { x: 0.5, z: 10.5 }],
  ['zero boundary', { x: 0, z: 0 }, { x: 0, z: 0 }],
  ['upper boundary', { x: 20, z: 12 }, { x: 20, z: 12 }],
  ['extreme positive coordinates', { x: Number.MAX_VALUE, z: Number.MAX_VALUE }, { x: 20, z: 12 }],
  ['extreme negative coordinates', { x: -Number.MAX_VALUE, z: -Number.MAX_VALUE }, { x: 0, z: 0 }],
  ['opposite axis limits', { x: 21, z: -1 }, { x: 20, z: 0 }]
]) {
  test(`RV2: moveCursor clamps ${name} without accepting a point`, () => {
    const view = setup();
    view.begin();
    view.study.moveCursor(candidate);
    assert.deepEqual(view.study.render(), {
      start: null, end: null, cursor: expected, pick: 'start', disabled: false, result: null
    });
  });
}

const invalidCursors = [
  ['undefined', undefined],
  ['null', null],
  ['missing coordinates', {}],
  ['missing z', { x: 2 }],
  ['missing x', { z: 2 }]
];
for (const axis of ['x', 'z']) {
  for (const value of [NaN, Infinity, -Infinity, '2']) {
    invalidCursors.push([`${axis}=${String(value)} (${typeof value})`, { x: 2, z: 2, [axis]: value }]);
  }
}

for (const [name, candidate] of invalidCursors) {
  test(`RV2: moveCursor ignores ${name} without notifying or changing guidance`, () => {
    const view = setup();
    view.begin();
    view.study.moveCursor({ x: 3, z: 4 });
    const before = {
      overlay: structuredClone(view.study.render()),
      changes: view.state.changes,
      status: view.find('#route-status').textContent
    };
    view.study.moveCursor(candidate);
    assert.deepEqual({
      overlay: view.study.render(), changes: view.state.changes, status: view.find('#route-status').textContent
    }, before);
  });
}

test('RV2: moveCursor is inert before picking begins', () => {
  const view = setup();
  view.study.moveCursor({ x: 3, z: 4 });
  assert.deepEqual({ overlay: view.study.render(), changes: view.state.changes }, { overlay: null, changes: 0 });
});

for (const phase of ['start', 'end']) {
  test(`RV2: a busy scene prevents moving or accepting the ${phase} cursor`, () => {
    const view = setup();
    if (phase === 'end') chooseStart(view);
    else view.begin();
    view.state.busy = true;
    const before = { overlay: structuredClone(view.study.render()), changes: view.state.changes };
    view.study.moveCursor({ x: 3, z: 4 });
    view.study.point({ x: 3, z: 4 });
    assert.deepEqual({ overlay: view.study.render(), changes: view.state.changes }, before);
  });
}

test('RV3: the first confirmation starts the end cursor at the accepted point', () => {
  const view = setup();
  chooseStart(view, { x: 2.5, z: 3.5 });
  assert.deepEqual({ overlay: view.study.render(), coordinates: view.coordinates() }, {
    overlay: {
      start: { x: 2.5, z: 3.5 }, end: null, cursor: { x: 2.5, z: 3.5 },
      pick: 'end', disabled: false, result: null
    },
    coordinates: ['2.5', '3.5', '', '']
  });
});

test('RV3: moving the end cursor retains the accepted start and leaves the end unaccepted', () => {
  const view = setup();
  chooseStart(view);
  view.study.moveCursor({ x: 10, z: 4 });
  assert.deepEqual({ overlay: view.study.render(), coordinates: view.coordinates() }, {
    overlay: {
      start: { x: 2, z: 2 }, end: null, cursor: { x: 10, z: 4 },
      pick: 'end', disabled: false, result: null
    },
    coordinates: ['2', '2', '', '']
  });
});

test('RV4: a valid end completes picking and returns a real engine result', () => {
  const view = setup();
  const overlay = complete(view);
  assert.deepEqual({
    start: overlay.start, end: overlay.end, cursor: overlay.cursor, pick: overlay.pick,
    picking: view.study.isPicking(), status: overlay.result?.status,
    length: overlay.result?.lengthMetres, samples: overlay.result?.sampling.sampleCount,
    baseline: overlay.result?.baseline.equivalentSunlitMetres,
    proposal: overlay.result?.proposal.equivalentSunlitMetres,
    coordinates: view.coordinates()
  }, {
    start: { x: 2, z: 2 }, end: { x: 10, z: 2 }, cursor: { x: 10, z: 2 }, pick: null,
    picking: false, status: 'ready', length: 8, samples: 16, baseline: 8, proposal: 8,
    coordinates: ['2', '2', '10', '2']
  });
});

test('RV4: completing a line displays its current civil time, metrics and legend', () => {
  const view = setup();
  complete(view);
  assert.deepEqual({
    status: view.find('#route-status').textContent,
    tone: view.find('#route-status').dataset.tone,
    resultsHidden: view.find('#route-results').hidden,
    legendHidden: view.find('#route-legend').hidden,
    cancelHidden: view.find('#route-cancel').hidden,
    metrics: view.find('#route-results').children[0]?.children.map((column) => column.children[1].textContent)
  }, {
    status: '2026-03-20 12:00 · UTC+00:00 · 连线 8.0 米。', tone: 'neutral',
    resultsHidden: false, legendHidden: false, cancelHidden: true, metrics: ['8.0 m', '8.0 m']
  });
});

test('RV4: rendered proposal metrics use actual canopy transmission from the solar engine', () => {
  const view = setup(scene({ objects: [{
    id: 'sail', kind: 'sail', x: 10, z: 6, width: 18, depth: 10,
    height: 1, transmission: 0.25, added: true
  }] }));
  const overlay = complete(view);
  assert.deepEqual({
    baseline: overlay.result?.baseline.equivalentSunlitMetres,
    proposal: overlay.result?.proposal.equivalentSunlitMetres,
    avoided: overlay.result?.avoidedEquivalentSunlitMetres,
    metrics: view.find('#route-results').children[0]?.children.map((column) => column.children[1].textContent)
  }, { baseline: 8, proposal: 2, avoided: 6, metrics: ['8.0 m', '2.0 m'] });
});

const rejectedEnds = [
  { name: 'same point', scene: scene(), end: { x: 2, z: 6 }, message: /线段长度必须大于/ },
  {
    name: 'building crossing',
    scene: scene({ objects: [{
      id: 'building', kind: 'building', x: 10, z: 6, width: 2, depth: 2,
      height: 3, transmission: 0, added: false
    }] }),
    end: { x: 18, z: 6 },
    message: /线段与建筑占地相交或相切/
  }
];

for (const rejected of rejectedEnds) {
  test(`RV5: rejecting ${rejected.name} retains the start, end cursor and picking state`, () => {
    const view = setup(structuredClone(rejected.scene));
    chooseStart(view, { x: 2, z: 6 });
    view.study.moveCursor(rejected.end);
    const before = structuredClone(view.study.render());
    view.study.point(view.study.render().cursor);
    assert.deepEqual({
      overlay: view.study.render(), coordinates: view.coordinates(),
      tone: view.find('#route-status').dataset.tone,
      matchingError: rejected.message.test(view.find('#route-status').textContent),
      resultsHidden: view.find('#route-results').hidden, legendHidden: view.find('#route-legend').hidden
    }, {
      overlay: before, coordinates: ['2', '6', '', ''], tone: 'caution',
      matchingError: true, resultsHidden: true, legendHidden: true
    }, view.find('#route-status').textContent);
  });

  test(`RV5: moving after ${rejected.name} restores end-cursor guidance`, () => {
    const view = setup(structuredClone(rejected.scene));
    chooseStart(view, { x: 2, z: 6 });
    view.study.moveCursor({ x: 2, z: 10 });
    const guidance = view.find('#route-status').textContent;
    view.study.moveCursor(rejected.end);
    view.study.point(view.study.render().cursor);
    view.study.moveCursor({ x: 2, z: 10 });
    assert.deepEqual({
      overlay: view.study.render(), tone: view.find('#route-status').dataset.tone,
      status: view.find('#route-status').textContent
    }, {
      overlay: {
        start: { x: 2, z: 6 }, end: null, cursor: { x: 2, z: 10 },
        pick: 'end', disabled: false, result: null
      },
      tone: 'neutral', status: guidance
    });
  });

  test(`RV5: a valid correction after ${rejected.name} can complete the line`, () => {
    const view = setup(structuredClone(rejected.scene));
    chooseStart(view, { x: 2, z: 6 });
    view.study.moveCursor(rejected.end);
    view.study.point(view.study.render().cursor);
    view.study.moveCursor({ x: 2, z: 10 });
    view.study.point(view.study.render().cursor);
    const overlay = view.study.render();
    assert.deepEqual({ pick: overlay.pick, end: overlay.end, status: overlay.result?.status }, {
      pick: null, end: { x: 2, z: 10 }, status: 'ready'
    });
  });
}

for (const [name, cancel] of [
  ['#route-cancel button', (view) => view.find('#route-cancel').dispatch('click')],
  ['public cancelPick', (view) => view.study.cancelPick()]
]) {
  for (const phase of ['start', 'end']) {
    test(`RV6: ${name} discards an incomplete ${phase} pick and its cursor`, () => {
      const view = setup();
      const idleStatus = view.find('#route-status').textContent;
      if (phase === 'end') {
        chooseStart(view);
        view.study.point({ x: 2, z: 2 });
      } else view.begin();
      cancel(view);
      assert.deepEqual({
        overlay: view.study.render(), hasRoute: view.study.hasRoute(), picking: view.study.isPicking(),
        coordinates: view.coordinates(), cancelHidden: view.find('#route-cancel').hidden,
        tone: view.find('#route-status').dataset.tone, status: view.find('#route-status').textContent
      }, {
        overlay: null, hasRoute: false, picking: false, coordinates: ['', '', '', ''],
        cancelHidden: true, tone: 'neutral', status: idleStatus
      });
    });
  }

  test(`RV6: moveCursor cannot revive picking after ${name}`, () => {
    const view = setup();
    chooseStart(view);
    cancel(view);
    const changes = view.state.changes;
    view.study.moveCursor({ x: 3, z: 4 });
    view.study.point({ x: 3, z: 4 });
    assert.deepEqual({ overlay: view.study.render(), changes: view.state.changes }, { overlay: null, changes });
  });
}

test('RV6: cancelPick clears a completed cursor while retaining accepted endpoints', () => {
  const view = setup();
  complete(view);
  view.study.cancelPick();
  const overlay = view.study.render();
  assert.deepEqual({
    start: overlay.start, end: overlay.end, cursor: overlay.cursor, pick: overlay.pick,
    status: overlay.result?.status, coordinates: view.coordinates()
  }, {
    start: { x: 2, z: 2 }, end: { x: 10, z: 2 }, cursor: null, pick: null,
    status: 'ready', coordinates: ['2', '2', '10', '2']
  });
});

for (const phase of ['start', 'end']) {
  test(`RV7: render reclamps an active ${phase} cursor after bounds shrink without moving an accepted start`, () => {
    const view = setup();
    if (phase === 'end') chooseStart(view, { x: 14, z: 9 });
    else view.begin();
    view.study.moveCursor({ x: 19, z: 11 });
    view.replaceScene(scene({ bounds: { width: 8, depth: 6 } }));
    assert.deepEqual(view.study.render(), {
      start: phase === 'end' ? { x: 14, z: 9 } : null,
      end: null, cursor: { x: 8, z: 6 }, pick: phase, disabled: false, result: null
    });
  });
}

test('RV7: shrinking bounds revalidates completed endpoints without clamping or discarding them', () => {
  const view = setup();
  complete(view, { x: 2, z: 2 }, { x: 18, z: 9 });
  view.replaceScene(scene({ bounds: { width: 8, depth: 6 } }));
  const overlay = view.study.render();
  assert.deepEqual({
    start: overlay.start, end: overlay.end, result: overlay.result,
    coordinates: view.coordinates(), tone: view.find('#route-status').dataset.tone,
    resultsHidden: view.find('#route-results').hidden
  }, {
    start: { x: 2, z: 2 }, end: { x: 18, z: 9 }, result: null,
    coordinates: ['2', '2', '18', '9'], tone: 'caution', resultsHidden: true
  });
});

test('RV8: busy rendering clears metrics and disables route controls until a fresh idle render', () => {
  const view = setup();
  complete(view);
  view.state.busy = true;
  const overlay = view.study.render();
  assert.deepEqual({
    result: overlay.result, disabled: overlay.disabled,
    resultsHidden: view.find('#route-results').hidden,
    profileChildren: view.find('#route-results').children.length,
    legendHidden: view.find('#route-legend').hidden,
    controlsDisabled: [view.find('#route-pick'), view.find('#route-apply'), ...view.inputs].map((node) => node.disabled)
  }, {
    result: null, disabled: true, resultsHidden: true, profileChildren: 0,
    legendHidden: true, controlsDisabled: [true, true, true, true, true, true]
  });
});

test('RV8: returning from busy recomputes the route for the latest solar hour', () => {
  const view = setup();
  complete(view);
  view.state.busy = true;
  view.study.render();
  view.state.hour = 0;
  view.state.busy = false;
  const overlay = view.study.render();
  assert.deepEqual({
    status: overlay.result?.status, hour: overlay.result?.context.hour,
    samples: overlay.result?.samples, resultsHidden: view.find('#route-results').hidden,
    legendHidden: view.find('#route-legend').hidden,
    message: view.find('#route-results').children[0]?.textContent
  }, {
    status: 'no-sun', hour: 0, samples: [], resultsHidden: false, legendHidden: true,
    message: '此刻太阳不在地平线上方；两侧直射等效长度均为 0 米，遮挡比较不适用。不是设施带来的“全程遮阴”。'
  });
});

test('RV9: picking, rejected endpoints, solar results, cancellation and clearing never mutate the scene', () => {
  const input = scene({
    objects: [{
      id: 'building', kind: 'building', x: 10, z: 6, width: 2, depth: 2,
      height: 3, transmission: 0, added: false
    }, {
      id: 'sail', kind: 'sail', x: 6, z: 3, width: 6, depth: 4,
      height: 1, transmission: 0.25, added: true
    }],
    zones: [{
      id: 'rest', label: '休憩', color: '#dd8352', x: 3, z: 9,
      width: 2, depth: 2, people: 2, start: 10, end: 14
    }]
  });
  const original = structuredClone(input);
  const view = setup(input);
  chooseStart(view, { x: 2, z: 6 });
  view.study.moveCursor({ x: 18, z: 6 });
  view.study.point(view.study.render().cursor);
  view.study.moveCursor({ x: 2, z: 10 });
  view.study.point(view.study.render().cursor);
  view.state.busy = true;
  view.study.render();
  view.state.busy = false;
  view.study.render();
  view.study.cancelPick();
  view.find('#route-clear').dispatch('click');
  assert.deepEqual(input, original);
});
