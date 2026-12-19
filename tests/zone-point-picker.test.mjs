import assert from 'node:assert/strict';
import test from 'node:test';
import { compareZoneContinuity } from '../public/engine/zone-continuity.mjs';
import { createZonePointPicker } from '../public/zone-point-picker.mjs';

class FakeElement {
  constructor(tagName, document, namespaceURI = null) {
    this.tagName = tagName;
    this.ownerDocument = document;
    this.namespaceURI = namespaceURI;
    this.children = [];
    this.attributes = {};
    this.listeners = new Map();
    this.className = '';
    this.content = '';
  }

  get textContent() { return this.content + this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.content = String(value); this.children = []; }
  set innerHTML(value) { throw new Error(`Use textContent: ${JSON.stringify(value)}`); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  append(...children) { for (const child of children) { child.parentNode = this; this.children.push(child); } }
  addEventListener(type, listener) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]); }
  focus() { this.ownerDocument.activeElement = this; }

  dispatch(type, properties = {}) {
    const event = { type, target: this, defaultPrevented: false, ...properties, preventDefault() { this.defaultPrevented = true; } };
    for (let node = this; node; node = node.parentNode) {
      for (const listener of node.listeners.get(type) ?? []) listener(event);
    }
    return event;
  }
}

function freezeInput(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeInput);
    Object.freeze(value);
  }
  return value;
}

function descendants(element) { return [element, ...element.children.flatMap(descendants)]; }
function near(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} should equal ${expected}`); }

function setup({ width = 5, depth = 3, label = '候车组' } = {}) {
  const zone = { id: 'queue', label, color: '#6688aa', x: 10, z: 8, width, depth, people: 4, start: 10, end: 12 };
  const scene = {
    schemaVersion: 1, id: 'point-picker', title: '采样位置测试',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 30, depth: 20 }, objects: [], zones: [zone]
  };
  const result = compareZoneContinuity(scene, zone.id);
  assert.equal(result.status, 'ready');
  freezeInput(zone);
  freezeInput(result.cells);
  const document = {
    activeElement: null,
    createElement: (tag) => new FakeElement(tag, document),
    createElementNS: (namespace, tag) => new FakeElement(tag, document, namespace)
  };
  const selections = [];
  const picker = createZonePointPicker({ document, zone, cells: result.cells, onSelect: (index) => selections.push(index) });
  const nodes = descendants(picker.element);
  const grid = nodes.find((node) => node.getAttribute('id') === 'zone-continuity-point-grid');
  const marks = nodes.filter((node) => node.getAttribute('role') === 'gridcell');
  return { picker, document, zone, cells: result.cells, selections, nodes, grid, marks };
}

function selectedIndex(view) {
  const selected = view.marks.flatMap((mark, index) => mark.getAttribute('aria-selected') === 'true' ? [index] : []);
  assert.equal(selected.length, 1);
  assert.equal(view.grid.getAttribute('aria-activedescendant'), `zone-continuity-point-${selected[0]}`);
  return selected[0];
}

test('maps every engine midpoint and clipped rectangle with one east/south scale', () => {
  for (const dimensions of [{ width: 5, depth: 3 }, { width: 3, depth: 5 }, { width: 1.25, depth: 0.75 }]) {
    const view = setup(dimensions);
    const outline = view.grid.children.find((node) => node.tagName === 'rect');
    const originX = Number(outline.getAttribute('x'));
    const originZ = Number(outline.getAttribute('y'));
    const scale = Number(outline.getAttribute('width')) / view.zone.width;
    near(Number(outline.getAttribute('height')) / view.zone.depth, scale);
    assert.equal(view.marks.length, view.cells.length);
    view.cells.forEach((cell, index) => {
      const rect = view.marks[index].children.find((node) => node.tagName === 'rect');
      const midpoint = view.marks[index].children.find((node) => node.tagName === 'circle');
      near(Number(rect.getAttribute('x')), originX + (cell.x - cell.width / 2 - view.zone.x + view.zone.width / 2) * scale);
      near(Number(rect.getAttribute('y')), originZ + (cell.z - cell.depth / 2 - view.zone.z + view.zone.depth / 2) * scale);
      near(Number(rect.getAttribute('width')), cell.width * scale);
      near(Number(rect.getAttribute('height')), cell.depth * scale);
      near(Number(midpoint.getAttribute('cx')), Number(rect.getAttribute('x')) + Number(rect.getAttribute('width')) / 2);
      near(Number(midpoint.getAttribute('cy')), Number(rect.getAttribute('y')) + Number(rect.getAttribute('height')) / 2);
      assert.equal(rect.getAttribute('fill'), 'transparent');
    });
    const last = view.marks.at(-1).children[0];
    near(Number(last.getAttribute('x')) + Number(last.getAttribute('width')), originX + Number(outline.getAttribute('width')));
    near(Number(last.getAttribute('y')) + Number(last.getAttribute('height')), originZ + Number(outline.getAttribute('height')));
  }
});

test('exposes Chinese coordinates, semantic rows, orientation and a single SVG tab stop', () => {
  const label = '<img src=x onerror=alert(1)>候车组';
  const view = setup({ label });
  assert.equal(view.picker.element.tagName, 'div');
  assert.equal(view.picker.element.className, 'zone-point-picker');
  assert.equal(view.grid.namespaceURI, 'http://www.w3.org/2000/svg');
  assert.equal(view.grid.getAttribute('role'), 'grid');
  assert.equal(view.grid.getAttribute('aria-rowcount'), '2');
  assert.equal(view.grid.getAttribute('aria-colcount'), '3');
  assert.ok(view.grid.getAttribute('aria-label').includes(label));
  assert.deepEqual(view.nodes.filter((node) => node.getAttribute('tabindex') === '0'), [view.grid]);
  assert.equal(view.nodes.filter((node) => node.getAttribute('role') === 'row').length, 2);
  assert.match(view.picker.element.textContent, /只示意活动区采样位置，不含设施、座椅或通行条件/);
  assert.match(view.grid.textContent, /北 N ↑ · 东 E →/);
  assert.ok(view.nodes.some((node) => node.getAttribute('id') === view.grid.getAttribute('aria-describedby')));
  view.marks.forEach((mark, index) => {
    const cell = view.cells[index];
    assert.equal(mark.getAttribute('id'), `zone-continuity-point-${index}`);
    assert.equal(mark.parentNode.getAttribute('role'), 'row');
    assert.equal(mark.getAttribute('aria-rowindex'), String(Math.floor(index / 3) + 1));
    assert.equal(mark.getAttribute('aria-colindex'), String(index % 3 + 1));
    assert.ok(mark.getAttribute('aria-label').includes(`中心 x=${cell.x}、z=${cell.z} 米`));
    assert.ok(mark.getAttribute('aria-label').includes(`宽 ${cell.width} 米、深 ${cell.depth} 米`));
    assert.equal(mark.getAttribute('tabindex'), null);
  });
  assert.equal(selectedIndex(view), 0);
  assert.deepEqual(view.selections, []);
});

test('clicking cell geometry selects once and keeps focus on the SVG', () => {
  const view = setup();
  view.marks[4].children[0].dispatch('click');
  assert.equal(selectedIndex(view), 4);
  assert.equal(view.document.activeElement, view.grid);
  view.marks[5].children[1].dispatch('click');
  view.marks[5].dispatch('click');
  assert.equal(selectedIndex(view), 5);
  assert.equal(view.document.activeElement, view.grid);
  assert.deepEqual(view.selections, [4, 5]);
});

test('arrows stay in their row or column; Home and End reach global endpoints', () => {
  const view = setup();
  view.grid.focus();
  const steps = [
    ['ArrowLeft', 0], ['ArrowUp', 0], ['ArrowRight', 1], ['ArrowRight', 2],
    ['ArrowRight', 2], ['ArrowDown', 5], ['ArrowDown', 5], ['ArrowRight', 5],
    ['ArrowLeft', 4], ['ArrowUp', 1], ['ArrowUp', 1], ['Home', 0], ['End', 5], ['End', 5], ['Home', 0]
  ];
  for (const [key, expected] of steps) {
    assert.equal(view.grid.dispatch('keydown', { key }).defaultPrevented, true);
    assert.equal(selectedIndex(view), expected, key);
    assert.equal(view.document.activeElement, view.grid);
  }
  assert.deepEqual(view.selections, [1, 2, 5, 4, 1, 0, 5, 0]);
  for (const properties of [{ key: 'Tab' }, { key: 'Tab', shiftKey: true }, { key: 'Enter' }, { key: 'a' }, { key: 'toString' }]) {
    assert.equal(view.grid.dispatch('keydown', properties).defaultPrevented, false);
  }
  assert.deepEqual(view.selections, [1, 2, 5, 4, 1, 0, 5, 0]);
});

test('single-row, single-column and single-cell grids preserve keyboard boundaries', () => {
  const cases = [
    { width: 5, depth: 1, expected: [1, 1, 2, 2, 2, 0] },
    { width: 1, depth: 5, expected: [0, 1, 2, 2, 1, 0] },
    { width: 1, depth: 1, expected: [0, 0, 0, 0, 0, 0] }
  ];
  const keys = ['ArrowRight', 'ArrowDown', 'End', 'ArrowDown', 'ArrowUp', 'Home'];
  for (const options of cases) {
    const view = setup(options);
    keys.forEach((key, index) => {
      view.grid.dispatch('keydown', { key });
      assert.equal(selectedIndex(view), options.expected[index]);
    });
  }
});

test('silent synchronization preserves DOM, input and external focus without callbacks', () => {
  const view = setup();
  const original = structuredClone({ zone: view.zone, cells: view.cells });
  const outside = view.document.createElement('button');
  outside.focus();
  view.picker.select(4);
  assert.equal(selectedIndex(view), 4);
  assert.equal(view.document.activeElement, outside);
  assert.deepEqual(view.selections, []);
  const attributes = view.nodes.map((node) => ({ ...node.attributes }));
  for (const index of [4, -1, view.cells.length, NaN, 1.5, '1', null, undefined]) view.picker.select(index);
  assert.deepEqual(view.nodes.map((node) => node.attributes), attributes);
  assert.deepEqual(descendants(view.picker.element), view.nodes);
  view.grid.focus();
  view.grid.dispatch('keydown', { key: 'ArrowUp' });
  view.picker.select(1);
  assert.equal(selectedIndex(view), 1);
  assert.deepEqual(view.selections, [1]);
  assert.deepEqual({ zone: view.zone, cells: view.cells }, original);
});
