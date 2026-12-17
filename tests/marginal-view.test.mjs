import assert from 'node:assert/strict';
import test from 'node:test';
import { createMarginalView } from '../public/marginal-view.mjs';

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.dataset = {};
    this.disabled = false;
    this.hidden = false;
    this.textContent = '';
    this.className = '';
  }

  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = [...children]; this.textContent = ''; }
}

function setup() {
  const elements = new Map(['#facility-removal-run', '#facility-removal-status', '#facility-removal-results']
    .map((selector) => [selector, new Element(selector.slice(1))]));
  const document = {
    querySelector: (selector) => elements.get(selector),
    createElement: (tagName) => new Element(tagName)
  };
  return { view: createMarginalView({ document }), elements };
}

const baseScene = {
  objects: [],
  zones: [{ id: 'rest', label: '休憩区' }]
};

test('no-added scene disables the one-at-a-time action with a clear reason', () => {
  const { view, elements } = setup();

  view.render({ scene: baseScene, result: null });

  assert.equal(elements.get('#facility-removal-run').disabled, true);
  assert.match(elements.get('#facility-removal-status').textContent, /没有新增设施/);
  assert.equal(elements.get('#facility-removal-results').hidden, true);
});

test('facility effects use text nodes, group labels and a non-additivity note', () => {
  const { view, elements } = setup();
  const result = {
    status: 'ready',
    totalAvoidedPersonHours: 32.97,
    proposalTotalPersonHours: 108.76,
    note: '逐座移除反事实，交互效应不可相加。',
    facilities: [{
      kind: 'sail', x: 20, z: 17, width: 6, depth: 6,
      conditionalAvoidedPersonHours: 3,
      withoutFacilityProposalPersonHours: 111.76,
      zones: [{
        zoneId: 'rest', active: true,
        withoutFacilityPersonHours: 36,
        proposalPersonHours: 33,
        conditionalAvoidedPersonHours: 3,
        proposalShadeFraction: 0.0833,
        withoutFacilityShadeFraction: 0
      }, {
        zoneId: 'empty', active: false,
        proposalPersonHours: 0, withoutFacilityPersonHours: 0,
        conditionalAvoidedPersonHours: 0,
        proposalShadeFraction: 0.4, withoutFacilityShadeFraction: 0.3
      }]
    }]
  };
  const scene = {
    objects: [{ id: 'sail-a', added: true }],
    zones: [
      { id: 'rest', label: '休憩区', people: 4, start: 12, end: 13 },
      { id: 'empty', label: '空区', people: 0, start: 6, end: 20 }
    ]
  };

  view.render({
    scene,
    result
  });

  const content = (node) => `${node.textContent} ${node.children.map(content).join(' ')}`;
  const rendered = content(elements.get('#facility-removal-results'));
  assert.match(rendered, /遮阳棚/);
  assert.match(rendered, /休憩区/);
  assert.match(rendered, /当前方案少 3\.00 人时/);
  assert.match(rendered, /空区.*0 人.*设定人数为 0，不计人时.*移除差值 0\.00 人时/);
  assert.doesNotMatch(rendered, /移除差值 0\.00 人时；/);
  assert.match(rendered, /交互效应不可相加/);
  assert.equal(elements.get('#facility-removal-results').hidden, false);
});

test('recomputing clears old results and disables a repeated request', () => {
  const { view, elements } = setup();
  const scene = { ...baseScene, objects: [{ id: 'tree-a', added: true }] };
  view.render({ scene, result: { status: 'ready', facilities: [], note: '' } });

  view.render({ scene, result: null, busy: true });

  assert.equal(elements.get('#facility-removal-run').disabled, true);
  assert.match(elements.get('#facility-removal-status').textContent, /正在逐一移除/);
  assert.equal(elements.get('#facility-removal-results').hidden, true);
  assert.equal(elements.get('#facility-removal-results').children.length, 0);
});
