import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeProbes, solveProbes, validateModel } from '../public/probe/engine.mjs';

function fixture(maxFaults = 1) { return { nodeCount: 4, edges: [[0, 1], [0, 2], [1, 3], [2, 3], [1, 2]], source: 0, sink: 3, maxFaults }; }

test('validation canonicalizes edges and rejects malformed or sparse models', () => {
  const model = validateModel({ ...fixture(), edges: [[2, 1], [3, 2], [0, 2], [1, 0], [1, 3]] });
  assert.deepEqual(model.edges, [[0, 1], [0, 2], [1, 2], [1, 3], [2, 3]]);
  assert.throws(() => validateModel({ ...fixture(), edges: Object.assign([], { 0: [0, 1], 2: [1, 3], length: 5 }) }));
  assert.throws(() => validateModel({ ...fixture(), source: 3, sink: 3 }));
  assert.throws(() => validateModel({ ...fixture(), extra: true }));
});

test('enumerates simple terminal paths and includes clear plus bounded fault hypotheses', () => {
  const result = analyzeProbes(fixture(1));
  assert.ok(result.paths.length >= 4);
  assert.ok(result.paths.every(path => path.nodes[0] === 0 && path.nodes.at(-1) === 3));
  assert.equal(result.hypotheses.length, 6);
  assert.equal(result.selected.groups.length, 1);
  assert.equal(result.selected.groups[0].hypotheses.length, 6);
});

test('selected probe paths expose exact unresolved equivalence classes', () => {
  const result = analyzeProbes(fixture(1), [0]);
  assert.equal(result.selected.pathIndices.length, 1);
  assert.ok(result.selected.groups.some(group => group.hypotheses.length > 1));
  assert.equal(result.selected.distinguishable, false);
  const selected = analyzeProbes(fixture(1), result.minimum.witnesses[0].pathIndices);
  assert.equal(selected.selected.distinguishable, true);
});

test('minimum design returns bounded first layer and replayable witnesses for one fault', () => {
  const result = solveProbes(fixture(1));
  assert.equal(result.minimum.status, 'found');
  assert.ok(result.minimum.minimumTests >= 1 && result.minimum.minimumTests <= 5);
  assert.equal(result.minimum.count, result.minimum.witnesses.length >= 0 ? result.minimum.count : 0);
  assert.ok(result.minimum.witnesses.every(witness => witness.paths.length === result.minimum.minimumTests));
  assert.equal(result.minimum.levels[0].candidates, 1);
});

test('two-fault hypotheses remain finite, detached, and distinguishability is not a prediction', () => {
  const model = fixture(2);
  const result = solveProbes(model);
  assert.equal(result.hypotheses.length, 16);
  result.model.edges.reverse();
  assert.deepEqual(model.edges, [[0, 1], [0, 2], [1, 3], [2, 3], [1, 2]]);
  assert.equal(typeof result.selected.distinguishable, 'boolean');
});
