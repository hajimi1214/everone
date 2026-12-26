import assert from 'node:assert/strict';
import test from 'node:test';
import { solveDraft } from '../public/floatkeeper/engine.mjs';
import { deriveTreadleChoices, renderWeavingWif } from '../public/floatkeeper/loom.mjs';
import { validateWeavingProject } from '../public/floatkeeper/project.mjs';

function project() {
  const fixedTieup = { shafts: 6, risingShed: false, threading: [1, 3, 5, 2, 4, 6], ties: [[1, 2], [3, 4], [5, 6]] };
  const rowPatterns = deriveTreadleChoices(fixedTieup, 2);
  const cells = [0, 0, 1, 1, 2, 2].flatMap(index => rowPatterns[index].cells);
  const draft = { schemaVersion: 1, columns: 6, rows: 6, maxFloat: 2, cells, locked: Array(36).fill(false) };
  return { format: 'everone-floatkeeper-project', schemaVersion: 1, draft,
    sourceWeaving: { columns: 6, rows: 6, threading: [1, 2, 3, 4, 5, 6], fixedTieup },
    repeat: { sourceColumns: 24, sourceRows: 18, columns: 6, rows: 6, columnCopies: 4, rowCopies: 3 },
    settings: { maxShafts: 6, keepThreading: true, keepTieup: true, maxPresses: 1, requireInterlaced: true, maxNodes: 12000 },
    originalDraft: null };
}

test('complete repair project round-trips the current grid, locks, mechanisms, shed semantics, constraints and repeat scope', () => {
  const input = project();
  input.draft.locked[2] = true;
  input.originalDraft = structuredClone(input.draft);
  input.originalDraft.cells[3] = 1 - input.originalDraft.cells[3];
  const clean = validateWeavingProject(input);
  assert.deepEqual(clean, input);
  assert.deepEqual(validateWeavingProject(JSON.parse(JSON.stringify(clean))), input);
  clean.draft.cells[0] = 1 - clean.draft.cells[0];
  clean.sourceWeaving.fixedTieup.threading[0] = 6;
  clean.sourceWeaving.fixedTieup.ties[0].length = 0;
  clean.originalDraft.locked[2] = false;
  clean.settings.keepTieup = false;
  clean.repeat.sourceColumns = 6;
  assert.notDeepEqual(clean, input);
  assert.deepEqual(validateWeavingProject(input), input);
});

test('unfinished drafts remain saveable even if a row conflicts with the active fixed tie-up and a shaft cap', () => {
  const input = project();
  input.settings.maxShafts = 2;
  input.draft.cells[0] = 1 - input.draft.cells[0];
  assert.throws(() => renderWeavingWif(input.draft, { threading: input.sourceWeaving.threading,
    fixedTieup: input.sourceWeaving.fixedTieup, maxPresses: input.settings.maxPresses }));
  assert.doesNotThrow(() => validateWeavingProject(input));
  const clean = validateWeavingProject(input);
  assert.equal(clean.settings.maxShafts, 2);
  assert.equal(clean.draft.cells[0], input.draft.cells[0]);
});

test('the restored project re-derives the exact same row domains and solver result, not a saved certificate', () => {
  const source = project();
  source.settings.requireInterlaced = false;
  source.settings.maxPresses = 2;
  const expectedOptions = { maxNodes: source.settings.maxNodes, maxShafts: source.settings.maxShafts,
    threading: source.sourceWeaving.threading, requireInterlaced: source.settings.requireInterlaced,
    rowPatterns: deriveTreadleChoices(source.sourceWeaving.fixedTieup, source.settings.maxPresses).map(choice => choice.cells) };
  const expected = solveDraft(source.draft, expectedOptions);
  const restored = validateWeavingProject(JSON.parse(JSON.stringify(source)));
  const actual = solveDraft(restored.draft, { maxNodes: restored.settings.maxNodes, maxShafts: restored.settings.maxShafts,
    threading: restored.sourceWeaving.threading, requireInterlaced: restored.settings.requireInterlaced,
    rowPatterns: deriveTreadleChoices(restored.sourceWeaving.fixedTieup, restored.settings.maxPresses).map(choice => choice.cells) });
  assert.deepEqual(actual, expected);
  assert.equal(Object.hasOwn(restored, 'solution'), false);
});

test('inactive original mechanisms are retained for re-enabling, including more than sixteen source treadles', () => {
  const input = project();
  input.sourceWeaving.fixedTieup.ties = Array.from({ length: 20 }, (_, index) => [index % 6 + 1]);
  input.settings.keepThreading = false;
  input.settings.keepTieup = false;
  const clean = validateWeavingProject(input);
  assert.equal(clean.sourceWeaving.fixedTieup.ties.length, 20);
  assert.deepEqual(clean.sourceWeaving.fixedTieup.threading, [1, 3, 5, 2, 4, 6]);
  assert.equal(clean.settings.keepThreading, false);
  input.settings.keepThreading = true;
  input.settings.keepTieup = true;
  assert.throws(() => validateWeavingProject(input), /16/);
});

test('a project without a WIF source remains a valid complete editable project', () => {
  const input = project();
  input.sourceWeaving = null;
  input.repeat = null;
  input.settings.keepThreading = false;
  input.settings.keepTieup = false;
  input.settings.maxShafts = null;
  assert.deepEqual(validateWeavingProject(input), input);
});

test('late malformed project fields fail transactionally instead of silently clearing active conditions', () => {
  const bad = [
    input => { input.settings.keepThreading = false; },
    input => { input.sourceWeaving = null; },
    input => { input.sourceWeaving.threading[5] = 1; },
    input => { input.sourceWeaving.fixedTieup.ties[2] = [5, 5]; },
    input => { input.sourceWeaving.fixedTieup.risingShed = 'false'; },
    input => { input.sourceWeaving.fixedTieup.threading[5] = 7; },
    input => { input.repeat.columnCopies = 3; },
    input => { input.settings.maxNodes = 1000000; },
    input => { input.settings.maxShafts = 7; },
    input => { input.settings.requireInterlaced = 0; },
    input => { input.draft.locked[35] = 'false'; },
    input => { input.solverClaim = 'optimal'; },
    input => { delete input.originalDraft; }
  ];
  for (const corrupt of bad) {
    const input = project();
    corrupt(input);
    const before = JSON.stringify(input);
    assert.throws(() => validateWeavingProject(input));
    assert.equal(JSON.stringify(input), before);
  }
});

test('dense arrays and plain data fields do not evaluate imported getters or accept sparse source ties', () => {
  const accessor = project();
  let invoked = false;
  Object.defineProperty(accessor.settings, 'maxNodes', { enumerable: true, get() { invoked = true; return 12000; } });
  assert.throws(() => validateWeavingProject(accessor));
  assert.equal(invoked, false);
  const sparse = project();
  delete sparse.sourceWeaving.fixedTieup.ties[2];
  assert.throws(() => validateWeavingProject(sparse));
});
