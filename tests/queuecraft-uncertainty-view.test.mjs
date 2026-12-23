import assert from 'node:assert/strict';
import test from 'node:test';
import { createExample } from '../public/queuecraft/engine.mjs';
import { createUncertaintyView } from '../public/queuecraft/uncertainty-view.mjs';

class FakeClassList {
  constructor(owner) { this.owner = owner; this.values = new Set(); }
  toggle(name, force) {
    const enabled = force === undefined ? !this.values.has(name) : Boolean(force);
    if (enabled) this.values.add(name); else this.values.delete(name);
    this.owner.className = [...this.values].join(' ');
    return enabled;
  }
  contains(name) { return this.values.has(name); }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName; this.children = []; this.listeners = new Map(); this.content = '';
    this.value = ''; this.checked = false; this.disabled = false; this.hidden = false; this.dataset = {};
    this.attributes = {}; this.className = ''; this.classList = new FakeClassList(this);
  }
  get textContent() { return this.content + this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.content = String(value); this.children = []; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.content = ''; this.children = [...children]; }
  addEventListener(type, listener) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  dispatch(type, properties = {}) {
    const event = { type, target: this, preventDefault() {}, ...properties };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  querySelector(selector) {
    if (selector === 'button') return this.children.find((child) => child.tagName === 'button') ?? null;
    return null;
  }
  querySelectorAll(selector) {
    if (selector === 'tbody tr') {
      const rows = [];
      const visit = (element) => {
        if (element.tagName === 'tbody') {
          rows.push(...element.children.filter((child) => child.tagName === 'tr'));
        } else {
          element.children.forEach(visit);
        }
      };
      visit(this);
      return rows;
    }
    return [];
  }
}

function setup() {
  const ids = [
    'minimum-total', 'maximum-total', 'segment-constraints', 'split-minute',
    'early-minimum', 'early-maximum', 'late-minimum', 'late-maximum',
    'solve-uncertainty', 'uncertainty-status',
    'uncertainty-coverage', 'uncertainty-cards', 'uncertainty-witness',
    'uncertainty-witness-title', 'uncertainty-path', 'uncertainty-path-note',
    'uncertainty-minute', 'uncertainty-minute-label', 'uncertainty-decision',
    'uncertainty-trace', 'add-uncertainty-witness'
  ];
  const elements = new Map(ids.map((id) => [id, new FakeElement(id.includes('button') ? 'button' : 'div')]));
  elements.get('solve-uncertainty').tagName = 'button';
  elements.get('add-uncertainty-witness').tagName = 'button';
  const document = {
    getElementById(id) {
      if (!elements.has(id)) throw new Error('unexpected element ' + id);
      return elements.get(id);
    },
    createElement(tagName) { return new FakeElement(tagName); }
  };
  const addedWitnesses = [];
  const view = createUncertaintyView(document, { onAddWitness: (arrivals) => addedWitnesses.push(arrivals) });
  const caseData = createExample('information-fork');
  view.reset(caseData);
  return { elements, view, caseData, addedWitnesses };
}

function clickPolicy(elements, id) {
  const card = elements.get('uncertainty-cards').children.find((entry) => entry.dataset.policy === id);
  assert.ok(card, `missing policy card ${id}`);
  const button = card.querySelector('button');
  assert.ok(button);
  button.dispatch('click');
  return button;
}

test('reset and update solve defaults and render a witness with trace rows', () => {
  const { elements, view, caseData } = setup();
  view.update(caseData, 2);
  assert.equal(elements.get('minimum-total').value, '6');
  assert.equal(elements.get('maximum-total').value, '6');
  assert.equal(elements.get('segment-constraints').checked, true);
  assert.deepEqual([elements.get('early-minimum').value, elements.get('early-maximum').value,
    elements.get('late-minimum').value, elements.get('late-maximum').value], ['2', '4', '2', '4']);
  assert.match(elements.get('uncertainty-status').textContent, /已精确覆盖/);
  assert.equal(elements.get('uncertainty-cards').children.length, 4);
  assert.equal(view.snapshot().analysis.scenarioCount, 636);
  assert.equal(view.snapshot().analysis.results.find(({ id }) => id === 'best-fixed').worstWaiting, 5);
  assert.equal(view.snapshot().analysis.includedScenarioIds.length, 2);
  assert.equal(elements.get('uncertainty-witness').hidden, false);
  assert.ok(elements.get('uncertainty-trace').querySelectorAll('tbody tr').length >= 8);
  assert.ok(view.snapshot());
});

test('changing a constraint draft immediately clears results and snapshot', () => {
  const { elements, view, caseData } = setup();
  view.update(caseData, 2);
  elements.get('minimum-total').value = '5';
  elements.get('minimum-total').dispatch('input');
  assert.equal(elements.get('uncertainty-cards').children.length, 0);
  assert.equal(elements.get('uncertainty-witness').hidden, true);
  assert.equal(elements.get('uncertainty-coverage').textContent, '');
  assert.equal(view.snapshot(), null);
});

test('turning off segment budgets widens the same total-six set and changes its fixed witness cost', () => {
  const { elements, view, caseData } = setup();
  view.update(caseData, 2);
  elements.get('segment-constraints').checked = false;
  elements.get('segment-constraints').dispatch('change');
  assert.equal(view.snapshot(), null);
  elements.get('solve-uncertainty').dispatch('click');
  const snapshot = view.snapshot();
  assert.equal(snapshot.analysis.scenarioCount, 784);
  assert.equal(snapshot.analysis.constraints.segments, undefined);
  assert.equal(snapshot.analysis.results.find(({ id }) => id === 'best-fixed').worstWaiting, 9);
  assert.equal(snapshot.analysis.results.find(({ id }) => id === 'robust').worstWaiting, 4);
});

test('editing a listed scenario does not silently rewrite the global or segment bounds', () => {
  const { elements, view, caseData } = setup();
  view.update(caseData, 2);
  const edited = structuredClone(caseData);
  edited.scenarios[0].arrivals[1] = 0;
  view.update(edited, 2);
  assert.equal(elements.get('minimum-total').value, '6');
  assert.equal(elements.get('maximum-total').value, '6');
  assert.deepEqual([elements.get('early-minimum').value, elements.get('early-maximum').value], ['2', '4']);
  assert.deepEqual(view.snapshot().analysis.includedScenarioIds, ['later-pressure']);
  assert.deepEqual(view.snapshot().analysis.excludedScenarioIds, ['early-pressure']);
});

test('invalid total constraints do not replace the active case and a valid solve recovers', () => {
  const { elements, view, caseData } = setup();
  view.update(caseData, 2);
  const before = view.snapshot();
  elements.get('minimum-total').value = '9';
  elements.get('maximum-total').value = '4';
  elements.get('solve-uncertainty').dispatch('click');
  assert.match(elements.get('uncertainty-status').textContent, /未求解/);
  assert.equal(view.snapshot(), null);
  elements.get('minimum-total').value = '6';
  elements.get('maximum-total').value = '6';
  elements.get('solve-uncertainty').dispatch('click');
  const recovered = view.snapshot();
  assert.ok(recovered);
  assert.deepEqual(recovered.analysis.includedScenarioIds, before.analysis.includedScenarioIds);
  assert.match(elements.get('uncertainty-status').textContent, /已精确覆盖/);
});

test('switching the displayed rule preserves the clicked button identity', () => {
  const { elements, view, caseData } = setup();
  view.update(caseData, 2);
  const button = clickPolicy(elements, 'threshold');
  assert.equal(elements.get('uncertainty-cards').children.find((card) => card.dataset.policy === 'threshold').querySelector('button'), button);
  assert.equal(button.attributes['aria-pressed'], 'true');
  assert.match(elements.get('uncertainty-witness-title').textContent, /所选队列阈值/);
});

test('adding an unlisted witness calls the callback with detached arrivals', () => {
  const { elements, view, caseData, addedWitnesses } = setup();
  view.update(caseData, 2);
  const snapshot = view.snapshot();
  const robustWitness = snapshot.analysis.results.find((entry) => entry.id === 'robust').witness.arrivals;
  assert.equal(caseData.scenarios.some((scenario) => scenario.arrivals.every((arrival, index) => arrival === robustWitness[index])), false);
  clickPolicy(elements, 'robust');
  elements.get('add-uncertainty-witness').dispatch('click');
  assert.deepEqual(addedWitnesses, [robustWitness]);
  assert.notStrictEqual(addedWitnesses[0], robustWitness);
  addedWitnesses[0][0] = 2;
  assert.notEqual(snapshot.analysis.results.find((entry) => entry.id === 'robust').witness.arrivals[0], 2);
});

test('snapshot analysis and constraints are detached from internal results', () => {
  const { view, caseData } = setup();
  view.update(caseData, 2);
  const snapshot = view.snapshot();
  snapshot.constraints.minimumTotal = 99;
  snapshot.analysis.results[0].witness.arrivals[0] = 2;
  snapshot.analysis.results[0].witness.trace[0].queueAfter = 99;
  const fresh = view.snapshot();
  assert.equal(fresh.constraints.minimumTotal, 6);
  assert.notEqual(fresh.analysis.results[0].witness.arrivals[0], 2);
  assert.notEqual(fresh.analysis.results[0].witness.trace[0].queueAfter, 99);
});

test('updating the same signature does not render new cards or replace focused buttons', () => {
  const { elements, view, caseData } = setup();
  view.update(caseData, 2);
  const button = clickPolicy(elements, 'threshold');
  const cards = elements.get('uncertainty-cards').children;
  const witness = elements.get('uncertainty-trace').children[0];
  view.update(caseData, 2);
  assert.strictEqual(elements.get('uncertainty-cards').children, cards);
  assert.strictEqual(elements.get('uncertainty-cards').children.find((card) => card.dataset.policy === 'threshold').querySelector('button'), button);
  assert.strictEqual(elements.get('uncertainty-trace').children[0], witness);
});
