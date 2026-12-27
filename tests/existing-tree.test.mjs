import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { comparePlans, optimizePlan } from '../public/engine/analysis.mjs';

const appSource = await readFile(new URL('../public/app.mjs', import.meta.url), 'utf8');
const htmlSource = await readFile(new URL('../public/commonshade.html', import.meta.url), 'utf8');

function scene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'existing-tree-test',
    title: '既有树冠测试',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 20, depth: 20 },
    objects: [],
    zones: [{
      id: 'rest', label: '休憩区', color: '#6688aa',
      x: 10, z: 10, width: 2, depth: 2, people: 4, start: 12, end: 13
    }],
    ...overrides
  };
}

function functionSource(name) {
  const start = appSource.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing app function ${name}`);
  const end = appSource.indexOf('\n}\n', start);
  assert.notEqual(end, -1, `could not find end of app function ${name}`);
  return appSource.slice(start, end + 2);
}

class FakeElement {
  constructor() {
    this.disabled = false;
    this.hidden = false;
    this.textContent = '';
    this.attributes = {};
    this.classes = new Set();
    this.classList = {
      toggle: (name, force) => {
        if (force) this.classes.add(name);
        else this.classes.delete(name);
      }
    };
  }

  setAttribute(name, value) { this.attributes[name] = String(value); }
  replaceChildren() {}
  append() {}
}

function createHarness({ initialScene = scene(), baseline = false, replaceSucceeds = true, placing = null } = {}) {
  const elements = new Map([
    ...['tree', 'sail', 'building', 'existing-tree'].map((kind) => [`#place-${kind}`, new FakeElement()]),
    ['#placement-hint', new FakeElement()],
    ['#baseline-button', new FakeElement()],
    ['#selection-chip', new FakeElement()]
  ]);
  const calls = { render: [], replace: [], opened: [], history: [], events: [] };
  const state = { scene: structuredClone(initialScene), placing, baseline, selectedId: null };
  const world = { render: (input) => calls.render.push(input) };
  state.world = world;
  const context = vm.createContext({
    state,
    objectNames: { tree: '树冠', sail: '遮阳棚', building: '建筑', 'existing-tree': '既有树冠' },
    structuredClone,
    Date: { now: () => 12345 },
    document: { createElement: () => new FakeElement() },
    $: (selector) => {
      if (!elements.has(selector)) elements.set(selector, new FakeElement());
      return elements.get(selector);
    },
    activeScene: () => state.scene,
    updateSunReadout() {},
    renderTimeline() {},
    openObjectEditor(id) { calls.events.push('open-editor'); calls.opened.push(id); },
    replaceScene(nextScene, message = '', remember = true) {
      calls.events.push('replace-scene');
      calls.replace.push({ nextScene: structuredClone(nextScene), message, remember, argumentCount: arguments.length });
      if (!replaceSucceeds) return false;
      if (remember) calls.history.push(structuredClone(state.scene));
      state.scene = structuredClone(nextScene);
      state.selectedId = null;
      state.placing = null;
      return true;
    },
    syncPlacementButtons: undefined,
    renderWorld: undefined
  });
  const declarations = [
    functionSource('syncPlacementButtons'),
    functionSource('renderWorld'),
    functionSource('togglePlacement'),
    functionSource('placeObject'),
    'globalThis.hooks = { syncPlacementButtons, renderWorld, togglePlacement, placeObject };'
  ].join('\n');
  new vm.Script(declarations, { filename: 'public/app.mjs placement functions' }).runInContext(context);
  return { state, elements, calls, hooks: context.hooks };
}

test('existing-tree button arms in site tools and renders as a tree placement without changing baseline', () => {
  assert.match(htmlSource, /<button[^>]*id="place-existing-tree"[^>]*>[^<]*录入既有树冠/);
  assert.match(appSource, /\$\('#place-existing-tree'\)\.addEventListener\('click', \(\) => togglePlacement\('existing-tree'\)\)/);

  const harness = createHarness({ baseline: true });
  harness.hooks.togglePlacement('existing-tree');

  assert.equal(harness.state.placing, 'existing-tree');
  assert.equal(harness.state.baseline, true);
  assert.equal(harness.calls.render.at(-1).placing, 'tree');
  assert.equal(harness.calls.render.at(-1).baseline, true);
  assert.equal(harness.elements.get('#place-existing-tree').attributes['aria-pressed'], 'true');
  assert.equal(harness.elements.get('#place-tree').attributes['aria-pressed'], 'false');
  assert.match(harness.elements.get('#placement-hint').textContent, /录入既有树冠/);
});

test('placement modes switch distinctly, cancel on a second click, and only new tree placement exits baseline', () => {
  const harness = createHarness({ baseline: true });

  harness.hooks.togglePlacement('existing-tree');
  assert.equal(harness.state.baseline, true);
  harness.hooks.togglePlacement('tree');
  assert.equal(harness.state.placing, 'tree');
  assert.equal(harness.state.baseline, false);
  assert.equal(harness.elements.get('#place-tree').attributes['aria-pressed'], 'true');
  assert.equal(harness.elements.get('#place-existing-tree').attributes['aria-pressed'], 'false');

  harness.state.baseline = true;
  harness.hooks.togglePlacement('existing-tree');
  assert.equal(harness.state.placing, 'existing-tree');
  assert.equal(harness.state.baseline, true);
  harness.hooks.togglePlacement('existing-tree');
  assert.equal(harness.state.placing, null);
  assert.equal(harness.state.baseline, true);
  assert.equal(harness.elements.get('#place-existing-tree').attributes['aria-pressed'], 'false');
  assert.equal(harness.elements.get('#placement-hint').hidden, true);
});

test('successful placements assign existing/new status and use the normal undoable replacement path', () => {
  const cases = [
    { kind: 'tree', placing: 'existing-tree', added: false },
    { kind: 'tree', placing: 'tree', added: true },
    { kind: 'sail', placing: 'sail', added: true },
    { kind: 'building', placing: 'building', added: false }
  ];

  for (const { kind, placing, added } of cases) {
    const before = scene();
    const harness = createHarness({ initialScene: before, placing });
    harness.hooks.placeObject(kind, 8, 9);
    const placed = harness.state.scene.objects.at(-1);

    assert.equal(placed.kind, kind);
    assert.equal(placed.added, added);
    assert.deepEqual(harness.calls.history, [before]);
    assert.equal(harness.calls.replace.length, 1);
    assert.equal(harness.calls.replace[0].remember, true);
    assert.equal(harness.calls.replace[0].argumentCount, 2);
    if (placing === 'existing-tree') {
      assert.match(harness.calls.replace[0].message, /既有树冠已录入/);
      assert.deepEqual(harness.calls.opened, [placed.id]);
      assert.equal(harness.state.selectedId, placed.id);
      assert.deepEqual(harness.calls.events, ['replace-scene', 'open-editor']);
      assert.equal(harness.calls.render.length, 1);
    } else {
      assert.deepEqual(harness.calls.opened, []);
      assert.equal(harness.state.selectedId, null);
      assert.deepEqual(harness.calls.events, ['replace-scene']);
      assert.equal(harness.calls.render.length, 0);
    }
  }
});

test('failed existing-tree replacement preserves the armed mode and never selects or opens the editor', () => {
  const original = scene();
  const harness = createHarness({ initialScene: original, replaceSucceeds: false, placing: 'existing-tree' });

  harness.hooks.placeObject('tree', 8, 9);

  assert.deepEqual(harness.state.scene, original);
  assert.equal(harness.state.placing, 'existing-tree');
  assert.equal(harness.state.selectedId, null);
  assert.deepEqual(harness.calls.opened, []);
  assert.equal(harness.calls.render.length, 0);
  assert.deepEqual(harness.calls.history, []);
});

test('fixed existing trees shade both comparison layouts and remain fixed through optimization', () => {
  const existingTree = {
    id: 'existing-tree', kind: 'tree', x: 10, z: 10,
    width: 6, depth: 6, height: 5, transmission: 0.2, added: false
  };
  const withTree = scene({ objects: [existingTree] });
  const withoutTree = scene();
  const fixedComparison = comparePlans(withTree, { grid: false });
  const emptyComparison = comparePlans(withoutTree, { grid: false });

  assert.ok(fixedComparison.baseline.totalPersonHours < emptyComparison.baseline.totalPersonHours);
  assert.equal(fixedComparison.proposal.totalPersonHours, fixedComparison.baseline.totalPersonHours);
  assert.equal(fixedComparison.avoidedPersonHours, 0);

  const optimized = optimizePlan(withTree, { count: 1, kind: 'sail', objective: 'total' });
  assert.deepEqual(optimized.objects.find((object) => object.id === existingTree.id), existingTree);
  assert.equal(optimized.objects.find((object) => object.id === existingTree.id).added, false);
  assert.equal(optimized.comparison.baseline.totalPersonHours, fixedComparison.baseline.totalPersonHours);
  assert.equal(optimized.comparison.baseline.zones[0].personHours, fixedComparison.baseline.zones[0].personHours);
});
