import assert from 'node:assert/strict';
import test from 'node:test';
import { createTimelineView } from '../public/timeline-view.mjs';

class FakeElement {
  constructor(tagName, document) {
    this.tagName = tagName;
    this.ownerDocument = document;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.listeners = new Map();
    this.className = '';
    this.content = '';
    this.style = {
      setProperty: (name, value) => { this.style[name] = String(value); }
    };
    this.tabIndex = 0;
  }

  get textContent() { return this.content + this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.content = String(value); this.children = []; }

  get classList() {
    return {
      add: (...names) => {
        const current = new Set(this.className.split(/\s+/).filter(Boolean));
        names.forEach((name) => current.add(name));
        this.className = [...current].join(' ');
      }
    };
  }

  append(...children) {
    children.forEach((child) => {
      child.parentNode = this;
      this.children.push(child);
    });
  }

  replaceChildren(...children) {
    this.children.forEach((child) => { child.parentNode = null; });
    this.content = '';
    this.children = [];
    this.append(...children);
  }

  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }

  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  focus() { this.ownerDocument.activeElement = this; }

  dispatch(type, properties = {}) {
    const event = {
      type,
      target: this,
      defaultPrevented: false,
      ...properties,
      preventDefault() { this.defaultPrevented = true; }
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }

  contains(candidate) {
    return this.children.some((child) => child === candidate || child.contains(candidate));
  }

  querySelectorAll(selector) {
    const matches = [];
    const visit = (node) => {
      if (selector === 'button' && node.tagName === 'button') matches.push(node);
      if (selector === '[data-timeline-slot]' && node.dataset.timelineSlot) matches.push(node);
      node.children.forEach(visit);
    };
    visit(this);
    return matches;
  }
}

function setup() {
  const document = {
    activeElement: null,
    createElement: (tagName) => new FakeElement(tagName, document)
  };
  const container = new FakeElement('div', document);
  const selectedTimes = [];
  const view = createTimelineView(container, { onTime: (hour) => selectedTimes.push(hour) });
  return { document, container, selectedTimes, view };
}

function scene() {
  return {
    zones: [{
      id: 'queue', label: '候车组', color: '#6688aa', people: 4,
      start: 12.17, end: 12.92
    }]
  };
}

function timeline() {
  return {
    start: 12, end: 13.5, stepMinutes: 30,
    slots: [
      { start: 12, end: 12.5 },
      { start: 12.5, end: 13 },
      { start: 13, end: 13.5 }
    ],
    zones: [{
      id: 'queue',
      slots: [
        { occupied: true, daylight: true, scheduledHours: 0.33, baselineExposureHours: 0.264, proposalExposureHours: 0.066 },
        { occupied: true, daylight: false, scheduledHours: 0, baselineExposureHours: 0, proposalExposureHours: 0 },
        { occupied: false, daylight: false, scheduledHours: 0, baselineExposureHours: null, proposalExposureHours: null }
      ]
    }]
  };
}

function descendants(root) {
  return [root, ...root.children.flatMap(descendants)];
}

function buttons(container) {
  return descendants(container).filter((node) => node.tagName === 'button');
}

function bands(cell) {
  return cell.children[0].children;
}

test('each slot shows paired baseline and proposal bands with both values in its accessible name', () => {
  const { container, view } = setup();

  view.render({ scene: scene(), timeline: timeline(), hour: 12.25, baseline: false });

  const cells = buttons(container);
  assert.equal(cells.length, 3);
  assert.equal(bands(cells[0]).length, 2);
  assert.equal(bands(cells[0])[0].className.includes('baseline'), true);
  assert.equal(bands(cells[0])[1].className.includes('proposal'), true);
  assert.notEqual(bands(cells[0])[0].style.backgroundColor, bands(cells[0])[1].style.backgroundColor);
  assert.match(cells[0].getAttribute('aria-label'), /12:00–12:30/);
  assert.match(cells[0].getAttribute('aria-label'), /现状 80% 等效直射，20% 等效遮蔽/);
  assert.match(cells[0].getAttribute('aria-label'), /方案 20% 等效直射，80% 等效遮蔽/);
  assert.match(cells[0].getAttribute('aria-label'), /点击把沙盘切到 12:20 本地时刻/);

  view.render({ scene: scene(), timeline: timeline(), hour: 12.25, baseline: true });
  assert.match(buttons(container)[0].getAttribute('aria-label'), /现状 80% 等效直射/);
  assert.match(buttons(container)[0].getAttribute('aria-label'), /方案 20% 等效直射/);
});

test('unoccupied and no-daylight slots stay explicit in bands and accessible states', () => {
  const { container, view } = setup();

  view.render({ scene: scene(), timeline: timeline(), hour: 12 });

  const cells = buttons(container);
  assert.equal(cells[1].className.includes('is-night'), true);
  assert.equal(cells[2].className.includes('is-unoccupied'), true);
  assert.equal(bands(cells[1])[0].style.background, '#c1ced3');
  assert.equal(bands(cells[1])[1].style.background, '#c1ced3');
  assert.match(cells[1].getAttribute('aria-label'), /现状：活动时段内没有日间直射；方案：活动时段内没有日间直射/);
  assert.equal(bands(cells[2])[0].style.background.includes('repeating-linear-gradient'), true);
  assert.equal(bands(cells[2])[1].style.background.includes('repeating-linear-gradient'), true);
  assert.match(cells[2].getAttribute('aria-label'), /现状：未占用，不在假设的活动时段；方案：未占用，不在假设的活动时段/);
  assert.equal(cells[2].style.backgroundColor, undefined);
});

test('clicking a partial occupancy slot selects its clipped local time without recalculation', () => {
  const { container, selectedTimes, view } = setup();

  view.render({ scene: scene(), timeline: timeline(), hour: 12 });
  buttons(container)[0].dispatch('click');

  assert.deepEqual(selectedTimes, [(12.17 + 12.5) / 2]);
});

test('keyboard navigation keeps one tab stop per zone and restores focused slot after rerender', () => {
  const { document, container, view } = setup();

  view.render({ scene: scene(), timeline: timeline(), hour: 12.25 });
  let cells = buttons(container);
  assert.equal(cells.filter((cell) => cell.tabIndex === 0).length, 1);
  assert.equal(cells[0].tabIndex, 0);

  cells[0].focus();
  let event = cells[0].dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(document.activeElement, cells[1]);
  assert.equal(cells.filter((cell) => cell.tabIndex === 0).length, 1);

  event = cells[1].dispatch('keydown', { key: 'End' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(document.activeElement, cells[2]);
  cells[2].dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(document.activeElement, cells[2]);
  cells[2].dispatch('keydown', { key: 'Home' });
  assert.equal(document.activeElement, cells[0]);
  cells[0].dispatch('keydown', { key: 'ArrowLeft' });
  assert.equal(document.activeElement, cells[0]);

  view.render({ scene: scene(), timeline: timeline(), hour: 13.25 });
  cells = buttons(container);
  assert.equal(document.activeElement, cells[0]);
  assert.equal(document.activeElement.dataset.timelineSlot, 'queue:0');
  assert.equal(cells.filter((cell) => cell.tabIndex === 0).length, 1);
});

test('each group retains its own tab stop when the camera is outside the analysis window', () => {
  const { container, view } = setup();
  const inputScene = scene();
  inputScene.zones.push({ ...inputScene.zones[0], id: 'rest', label: '休憩组' });
  const inputTimeline = timeline();
  inputTimeline.zones.push({ ...inputTimeline.zones[0], id: 'rest' });

  view.render({ scene: inputScene, timeline: inputTimeline, hour: 20 });

  const cells = buttons(container);
  assert.deepEqual(cells.filter((cell) => cell.tabIndex === 0).map((cell) => cell.dataset.timelineSlot), ['queue:0', 'rest:0']);
  assert.equal(cells.every((cell) => cell.getAttribute('aria-pressed') === 'false'), true);
});
