import assert from 'node:assert/strict';
import test from 'node:test';
import {createWorkspace} from '../public/floatkeeper/workspace.mjs';

const visiblePanels = new Map([
  ['inspect', ['draft-workbench', 'detail-panel']],
  ['protect', ['detail-panel', 'region-panel']],
  ['repair', ['repair-panel']],
  ['compare', ['detail-panel', 'candidate-workspace']],
  ['deliver', ['review-panel', 'export-panel', 'handoff']]
]);
const panelIds = [...new Set([...visiblePanels.values()].flat())];

function createDocument() {
  const elements = new Map();
  const document = {getElementById(id) { return elements.get(id) ?? null; }};
  const ids = ['workspace-nav', 'workspace-content', 'workspace-title', 'workspace-help',
    ...[...visiblePanels.keys()].map(view => 'workspace-' + view), ...panelIds,
    'candidate-panel', 'detail-candidate-panel', 'selected-pick', 'lock-pick'];
  for (const id of ids) {
    const attributes = new Map();
    const listeners = new Map();
    elements.set(id, {
      hidden: false, disabled: false, dataset: {}, textContent: '',
      setAttribute(name, value) { attributes.set(name, String(value)); },
      getAttribute(name) { return attributes.get(name) ?? null; },
      addEventListener(type, listener) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(listener);
      },
      dispatch(type, properties = {}) {
        const event = {target: this, defaultPrevented: false,
          preventDefault() { this.defaultPrevented = true; }, ...properties};
        for (const listener of listeners.get(type) ?? []) listener(event);
        return event;
      },
      focus() { document.activeElement = this; }
    });
  }
  elements.get('workspace-nav').hidden = true;
  return {document, elements, get: id => elements.get(id)};
}

function assertView(fixture, workspace, view) {
  assert.equal(workspace.view, view);
  assert.equal(fixture.get('workspace-content').dataset.view, view);
  for (const id of panelIds) {
    assert.equal(fixture.get(id).hidden, !visiblePanels.get(view).includes(id), id + ' in ' + view);
  }
  for (const name of visiblePanels.keys()) {
    assert.equal(fixture.get('workspace-' + name).getAttribute('aria-pressed'), String(name === view));
  }
}

test('initializes inspect and switches exactly the declared top-level panels', () => {
  const fixture = createDocument();
  let changes = 0;
  const workspace = createWorkspace({document: fixture.document, onChange() { changes += 1; }});
  assertView(fixture, workspace, 'inspect');
  assert.equal(fixture.get('workspace-nav').hidden, false);
  assert.equal(fixture.get('workspace-title').getAttribute('tabindex'), '-1');
  assert.match(fixture.get('workspace-title').textContent, /[\u4e00-\u9fff]/u);
  assert.match(fixture.get('workspace-help').textContent, /[\u4e00-\u9fff]/u);
  assert.equal(changes, 0);
  workspace.render({candidateAvailable: true});
  for (const view of visiblePanels.keys()) {
    assert.equal(workspace.show(view), true);
    assertView(fixture, workspace, view);
  }
  assert.equal(changes, 4);
});

test('compare requires a candidate and losing availability returns once to inspect', () => {
  const fixture = createDocument();
  let changes = 0;
  const workspace = createWorkspace({document: fixture.document, onChange() { changes += 1; }});
  assert.equal(fixture.get('workspace-compare').disabled, true);
  assert.equal(workspace.show('compare'), false);
  fixture.get('workspace-compare').dispatch('click');
  assertView(fixture, workspace, 'inspect');
  assert.equal(changes, 0);
  workspace.render({candidateAvailable: true});
  assert.equal(fixture.get('workspace-compare').disabled, false);
  fixture.get('workspace-compare').dispatch('click');
  assertView(fixture, workspace, 'compare');
  workspace.render();
  assertView(fixture, workspace, 'inspect');
  assert.equal(fixture.get('workspace-compare').disabled, true);
  assert.equal(changes, 2);
  workspace.render({});
  workspace.render({candidateAvailable: true});
  assertView(fixture, workspace, 'inspect');
  assert.equal(changes, 2);
});

test('view changes leave candidate children, selection and locks untouched', () => {
  const fixture = createDocument();
  const workspace = createWorkspace({document: fixture.document});
  const selectedPick = fixture.get('selected-pick');
  selectedPick.value = '17';
  const lock = fixture.get('lock-pick');
  lock.setAttribute('aria-pressed', 'true');
  const candidate = fixture.get('candidate-panel');
  const detail = fixture.get('detail-candidate-panel');
  candidate.textContent = '尚未采用的候选';
  for (const hidden of [true, false]) {
    candidate.hidden = hidden;
    detail.hidden = !hidden;
    workspace.render({candidateAvailable: true});
    for (const view of visiblePanels.keys()) {
      workspace.show(view);
      assert.equal(candidate.hidden, hidden);
      assert.equal(detail.hidden, !hidden);
      assert.equal(candidate.textContent, '尚未采用的候选');
      assert.equal(selectedPick.value, '17');
      assert.equal(lock.getAttribute('aria-pressed'), 'true');
    }
    workspace.render({candidateAvailable: false});
    assert.equal(candidate.hidden, hidden);
    assert.equal(detail.hidden, !hidden);
  }
});

test('arrows and Home/End select and focus available navigation buttons', () => {
  const fixture = createDocument();
  const workspace = createWorkspace({document: fixture.document});
  function press(view, key, expected) {
    const event = fixture.get('workspace-' + view).dispatch('keydown', {key});
    assert.equal(event.defaultPrevented, true);
    assertView(fixture, workspace, expected);
    assert.equal(fixture.document.activeElement, fixture.get('workspace-' + expected));
  }
  press('inspect', 'ArrowRight', 'protect');
  press('protect', 'ArrowRight', 'repair');
  press('repair', 'ArrowRight', 'deliver');
  press('deliver', 'ArrowLeft', 'repair');
  press('repair', 'Home', 'inspect');
  press('inspect', 'ArrowLeft', 'deliver');
  press('deliver', 'ArrowRight', 'inspect');
  press('inspect', 'End', 'deliver');
  workspace.render({candidateAvailable: true});
  press('deliver', 'ArrowLeft', 'compare');
  press('compare', 'ArrowLeft', 'repair');
  press('repair', 'ArrowRight', 'compare');
});

test('navigation leaves unrelated keys, modified keys and input targets alone', () => {
  const fixture = createDocument();
  const workspace = createWorkspace({document: fixture.document});
  const button = fixture.get('workspace-inspect');
  for (const properties of [{key: 'ArrowRight', target: fixture.get('selected-pick')},
    {key: 'ArrowRight', ctrlKey: true}, {key: 'ArrowLeft', altKey: true},
    {key: 'Home', metaKey: true}, {key: 'End', shiftKey: true},
    {key: 'ArrowUp'}, {key: 'Tab'}, {key: 'Enter'}]) {
    assert.equal(button.dispatch('keydown', properties).defaultPrevented, false);
    assertView(fixture, workspace, 'inspect');
  }
  fixture.get('workspace-compare').dispatch('keydown', {key: 'End'});
  assertView(fixture, workspace, 'inspect');
  fixture.get('workspace-repair').dispatch('click');
  assertView(fixture, workspace, 'repair');
});

test('only real transitions notify, including with synchronous callback renders', () => {
  const fixture = createDocument();
  const changes = [];
  let candidateAvailable = true;
  const workspace = createWorkspace({document: fixture.document, onChange() {
    changes.push(workspace.view);
    assert.ok(changes.length <= 2, 'callback must not loop on a render or repeated show');
    workspace.render({candidateAvailable});
    workspace.show(workspace.view);
  }});
  workspace.render({candidateAvailable});
  workspace.show('inspect');
  workspace.show('compare');
  workspace.render({candidateAvailable});
  workspace.show('compare', {focus: true});
  assert.equal(fixture.document.activeElement, fixture.get('workspace-title'));
  assert.deepEqual(changes, ['compare']);
  candidateAvailable = false;
  workspace.render({candidateAvailable});
  workspace.render();
  workspace.show('inspect');
  assert.deepEqual(changes, ['compare', 'inspect']);
  for (const view of ['unknown', 'constructor', '__proto__']) {
    assert.equal(workspace.show(view, {focus: true}), false);
    assertView(fixture, workspace, 'inspect');
  }
});

test('a missing required element keeps progressive navigation hidden', () => {
  const fixture = createDocument();
  fixture.elements.delete('region-panel');
  assert.throws(() => createWorkspace({document: fixture.document}), /#region-panel/u);
  assert.equal(fixture.get('workspace-nav').hidden, true);
});
