import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as engine from '../public/probe/engine.mjs';

const { analyzeSelection, analyzeProbes, solveProbes, validateModel } = engine;
const SEARCH_CAP = 250000;
const TEST_CAP = 5;
const WITNESS_CAP = 100;
const DIAMOND_PATHS = [[0, 1, 3], [0, 2, 3], [0, 1, 2, 3], [0, 2, 1, 3]];
const DIAMOND_TRIPLETS = [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]];

function fixture(maxFaults = 1) {
  return { nodeCount: 4, edges: [[0, 1], [0, 2], [1, 3], [2, 3], [1, 2]], source: 0, sink: 3, maxFaults };
}

function largerFixture(edges) {
  return { nodeCount: 7, edges, source: 0, sink: 6, maxFaults: 1 };
}

function compareLists(first, second) {
  for (let index = 0; index < Math.min(first.length, second.length); index += 1) {
    if (first[index] !== second[index]) return first[index] - second[index];
  }
  return first.length - second.length;
}

function* subsets(size, count) {
  if (count > size) return;
  const indices = Array.from({ length: count }, (_unused, index) => index);
  while (true) {
    yield [...indices];
    let pivot = count - 1;
    while (pivot >= 0 && indices[pivot] === size - count + pivot) pivot -= 1;
    if (pivot < 0) return;
    indices[pivot] += 1;
    for (let index = pivot + 1; index < count; index += 1) indices[index] = indices[index - 1] + 1;
  }
}

function choose(size, count) {
  let value = 1;
  for (let index = 1; index <= count; index += 1) value = value * (size - index + 1) / index;
  return Math.round(value);
}

function independentModel(source) {
  return {
    nodeCount: source.nodeCount,
    edges: source.edges.map(edge => [...edge].sort((first, second) => first - second)).sort(compareLists),
    source: source.source, sink: source.sink, maxFaults: source.maxFaults
  };
}

function independentPaths(model) {
  const edgeIndices = new Map(model.edges.map((edge, index) => [edge.join(','), index]));
  const interior = Array.from({ length: model.nodeCount }, (_unused, index) => index)
    .filter(node => node !== model.source && node !== model.sink);
  const paths = [];
  function permute(prefix, remaining) {
    const nodes = [model.source, ...prefix, model.sink];
    const edges = nodes.slice(1).map((node, index) =>
      edgeIndices.get([nodes[index], node].sort((first, second) => first - second).join(',')));
    if (edges.every(index => index !== undefined)) paths.push({ nodes, edges });
    remaining.forEach((node, index) => permute([...prefix, node], remaining.filter((_other, offset) => offset !== index)));
  }
  permute([], interior);
  return paths.sort((first, second) => first.edges.length - second.edges.length || compareLists(first.nodes, second.nodes));
}

function independentHypotheses(model) {
  const hypotheses = [];
  for (let mask = 0; mask < 2 ** model.edges.length; mask += 1) {
    const faults = model.edges.flatMap((_edge, index) => mask & (1 << index) ? [index] : []);
    if (faults.length <= model.maxFaults) hypotheses.push({ id: faults.length ? faults.join(',') : 'clear', faults });
  }
  return hypotheses.sort((first, second) => first.faults.length - second.faults.length || compareLists(first.faults, second.faults));
}

function independentAnalysis(source) {
  const model = independentModel(source);
  return { model, paths: independentPaths(model), hypotheses: independentHypotheses(model) };
}

function binaryAnswer(hypothesis, path) {
  let faultCount = 0;
  for (const edge of path.edges) if (hypothesis.faults.includes(edge)) faultCount += 1;
  return faultCount > 0 ? 1 : 0;
}

function signatureFor(reference, hypothesis, pathIndices) {
  return pathIndices.map(index => binaryAnswer(hypothesis, reference.paths[index])).join('');
}

function independentGroups(reference, pathIndices) {
  const groups = new Map();
  for (const hypothesis of reference.hypotheses) {
    const signature = signatureFor(reference, hypothesis, pathIndices);
    if (!groups.has(signature)) groups.set(signature, []);
    groups.get(signature).push(hypothesis.id);
  }
  return [...groups].map(([signature, hypotheses]) => ({ signature, hypotheses }));
}

function normalizedGroups(groups) {
  return groups.map(group => ({ signature: group.signature, hypotheses: [...group.hypotheses].sort() }))
    .sort((first, second) => first.signature.localeCompare(second.signature));
}

function allIndices(reference) {
  return reference.paths.map((_path, index) => index);
}

function assertObservation(actual, reference, pathIndices) {
  const expectedGroups = independentGroups(reference, pathIndices);
  assert.deepEqual(actual.pathIndices, pathIndices);
  assert.deepEqual(actual.paths, pathIndices.map(index => reference.paths[index].nodes));
  for (const group of actual.groups) {
    assert.equal(typeof group.signature, 'string');
    assert.match(group.signature, /^[01]*$/);
    assert.equal(group.signature.length, pathIndices.length, 'each selected path contributes exactly one bit');
  }
  assert.deepEqual(normalizedGroups(actual.groups), normalizedGroups(expectedGroups));
  assert.deepEqual(actual.groups.flatMap(group => group.hypotheses).sort(), reference.hypotheses.map(hypothesis => hypothesis.id).sort());
  assert.equal(actual.distinguishable, expectedGroups.every(group => group.hypotheses.length === 1));
}

function assertAnalysis(actual, reference, pathIndices = []) {
  assert.deepEqual(actual.model, reference.model);
  assert.deepEqual(actual.paths, reference.paths);
  assert.deepEqual(actual.hypotheses, reference.hypotheses);
  assert.equal(new Set(actual.paths.map(path => path.nodes.join(','))).size, reference.paths.length);
  for (const path of actual.paths) {
    assert.equal(path.nodes[0], reference.model.source);
    assert.equal(path.nodes.at(-1), reference.model.sink);
    assert.equal(new Set(path.nodes).size, path.nodes.length);
    assert.equal(path.edges.length, path.nodes.length - 1);
    path.edges.forEach((edgeIndex, index) => {
      assert.deepEqual(reference.model.edges[edgeIndex], [path.nodes[index], path.nodes[index + 1]].sort((first, second) => first - second));
    });
  }
  assertObservation(actual.selected, reference, pathIndices);
  assertObservation(actual.fullObservation, reference, allIndices(reference));
}

function independentDesign(reference) {
  const result = { status: 'not-found-within-bound', minimumTests: null, count: 0, witnesses: [], levels: [], searchedCandidates: 0 };
  if (independentGroups(reference, allIndices(reference)).some(group => group.hypotheses.length > 1)) {
    result.status = 'observationally-impossible';
    return result;
  }
  const answers = reference.paths.map(path => reference.hypotheses.map(hypothesis => binaryAnswer(hypothesis, path)));
  for (let count = 0; count <= Math.min(TEST_CAP, reference.paths.length); count += 1) {
    const candidates = choose(reference.paths.length, count);
    if (result.searchedCandidates + candidates > SEARCH_CAP) {
      result.status = 'search-limit';
      return result;
    }
    const witnesses = [];
    for (const indices of subsets(reference.paths.length, count)) {
      const codes = Array(reference.hypotheses.length).fill(0);
      indices.forEach((pathIndex, position) => {
        answers[pathIndex].forEach((answer, hypothesisIndex) => { codes[hypothesisIndex] += answer * 2 ** position; });
      });
      if (new Set(codes).size === reference.hypotheses.length) witnesses.push(indices);
    }
    result.levels.push({ tests: count, candidates, distinguishable: witnesses.length });
    result.searchedCandidates += candidates;
    if (witnesses.length) return { ...result, status: 'found', minimumTests: count, count: witnesses.length, witnesses };
  }
  return result;
}

function assertObstruction(actual, reference) {
  const obstruction = actual.obstruction;
  assert.ok(obstruction && typeof obstruction === 'object');
  assert.equal(obstruction.hypothesisIds.length, 2);
  assert.notEqual(obstruction.hypothesisIds[0], obstruction.hypothesisIds[1]);
  const pair = obstruction.hypothesisIds.map(id => reference.hypotheses.find(hypothesis => hypothesis.id === id));
  assert.ok(pair.every(Boolean));
  const indices = allIndices(reference);
  const firstSignature = signatureFor(reference, pair[0], indices);
  const secondSignature = signatureFor(reference, pair[1], indices);
  assert.equal(firstSignature, secondSignature);
  assert.equal(obstruction.signature, firstSignature);
  assert.deepEqual(obstruction.pathIndices, indices);
  assert.deepEqual(obstruction.observations, reference.paths.map((path, pathIndex) => ({
    pathIndex, first: binaryAnswer(pair[0], path), second: binaryAnswer(pair[1], path)
  })));
}

function assertMinimum(actual, reference, expected) {
  assert.equal(actual.status, expected.status);
  assert.equal(actual.minimumTests, expected.minimumTests);
  assert.equal(actual.count, expected.count);
  assert.deepEqual(actual.levels, expected.levels);
  assert.equal(actual.searchedCandidates, expected.searchedCandidates);
  assert.ok(actual.searchedCandidates <= SEARCH_CAP);
  assert.equal(actual.searchedCandidates, actual.levels.reduce((sum, level) => sum + level.candidates, 0));
  assert.equal(actual.informationLowerBound, Math.ceil(Math.log2(reference.hypotheses.length)));
  assert.equal(actual.witnesses.length, Math.min(expected.count, WITNESS_CAP));
  const expectedKeys = new Set(expected.witnesses.map(indices => indices.join(',')));
  const actualKeys = [];
  for (const witness of actual.witnesses) {
    assert.equal(witness.pathIndices.length, expected.minimumTests);
    assert.deepEqual(witness.pathIndices, [...new Set(witness.pathIndices)].sort((first, second) => first - second));
    assert.deepEqual(witness.paths, witness.pathIndices.map(index => reference.paths[index].nodes));
    const key = witness.pathIndices.join(',');
    assert.ok(expectedKeys.has(key), 'every returned witness must be independently optimal');
    assert.equal(new Set(reference.hypotheses.map(hypothesis => signatureFor(reference, hypothesis, witness.pathIndices))).size, reference.hypotheses.length);
    actualKeys.push(key);
  }
  assert.equal(new Set(actualKeys).size, actualKeys.length);
  if (expected.count <= WITNESS_CAP) assert.deepEqual(actualKeys.sort(), [...expectedKeys].sort());
  if (expected.status === 'observationally-impossible') assertObstruction(actual, reference);
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

test('independent diamond truth table has one OR bit per path, six hypotheses and four optimal triplets', () => {
  const reference = independentAnalysis(fixture());
  assert.deepEqual(reference.model.edges, [[0, 1], [0, 2], [1, 2], [1, 3], [2, 3]]);
  assert.deepEqual(reference.paths.map(path => path.nodes), DIAMOND_PATHS);
  assert.deepEqual(reference.hypotheses.map(hypothesis => signatureFor(reference, hypothesis, allIndices(reference))),
    ['0000', '1010', '0101', '0011', '1001', '0110']);
  const expected = independentDesign(reference);
  assert.equal(expected.minimumTests, 3);
  assert.equal(expected.count, 4);
  assert.deepEqual(expected.witnesses, DIAMOND_TRIPLETS);
  assert.deepEqual(expected.levels, [
    { tests: 0, candidates: 1, distinguishable: 0 },
    { tests: 1, candidates: 4, distinguishable: 0 },
    { tests: 2, candidates: 6, distinguishable: 0 },
    { tests: 3, candidates: 4, distinguishable: 4 }
  ]);
  for (const pair of subsets(reference.paths.length, 2)) {
    assert.ok(independentGroups(reference, pair).length <= 4);
    assert.ok(independentGroups(reference, pair).length < reference.hypotheses.length);
  }
  const result = solveProbes(fixture());
  assertAnalysis(result, reference);
  assertMinimum(result.minimum, reference, expected);
  assert.equal(result.minimum.searchedCandidates, 15);
});

test('every diamond selection matches independent binary OR classes, including selected-path order', () => {
  for (const maxFaults of [1, 2]) {
    const source = fixture(maxFaults);
    const reference = independentAnalysis(source);
    const selections = Array.from({ length: 5 }, (_unused, count) => [...subsets(4, count)]).flat();
    selections.push([3, 0, 2], [3, 2, 1, 0]);
    for (const indices of selections) {
      const result = analyzeSelection(source, indices);
      assertAnalysis(result, reference, indices);
      assert.ok(result.selected.groups.length <= 2 ** indices.length);
      if (indices.length === 1) assert.equal(result.selected.groups.length, 2);
    }
  }
  const reference = independentAnalysis(fixture(2));
  const bothOnPath = reference.hypotheses.find(hypothesis => hypothesis.id === '0,3');
  assert.equal(signatureFor(reference, bothOnPath, [0]), '1');
  const result = analyzeSelection(fixture(2), [0]);
  assert.ok(result.selected.groups.find(group => group.signature === '1').hypotheses.includes('0,3'));
});

test('two-fault diamond exposes an independently replayable all-path impossibility obstruction', () => {
  const reference = independentAnalysis(fixture(2));
  assert.equal(reference.hypotheses.length, 16);
  assert.equal(signatureFor(reference, reference.hypotheses.find(hypothesis => hypothesis.id === '0,1'), [0, 1, 2, 3]), '1111');
  assert.equal(signatureFor(reference, reference.hypotheses.find(hypothesis => hypothesis.id === '3,4'), [0, 1, 2, 3]), '1111');
  assert.ok(independentGroups(reference, allIndices(reference)).some(group => group.hypotheses.length > 1));
  const expected = independentDesign(reference);
  const result = analyzeProbes(fixture(2), [3, 1]);
  assertAnalysis(result, reference, [3, 1]);
  assert.equal(result.fullObservation.distinguishable, false);
  assertMinimum(result.minimum, reference, expected);
  assert.equal(result.minimum.status, 'observationally-impossible');
  assert.equal(result.minimum.minimumTests, null);
  assert.equal(result.minimum.count, 0);
  assert.deepEqual(result.minimum.witnesses, []);
});

test('selection-only API returns exactly analysis fields and agrees with both design entry points', () => {
  const source = fixture();
  const reference = independentAnalysis(source);
  const expected = independentDesign(reference);
  const selected = analyzeSelection(source, [2, 0]);
  assert.deepEqual(Object.keys(selected).sort(), ['model', 'paths', 'hypotheses', 'selected', 'fullObservation'].sort());
  assert.equal(Object.hasOwn(selected, 'minimum'), false);
  assertAnalysis(selected, reference, [2, 0]);
  const analyzed = analyzeProbes(source, [2, 0]);
  const { minimum, ...analysis } = analyzed;
  assert.deepEqual(analysis, selected);
  assertMinimum(minimum, reference, expected);
  assert.deepEqual(solveProbes(source), analyzeProbes(source, []));
  assert.deepEqual(analyzeSelection(source), analyzeSelection(source, []));
});

test('empty selections and disconnected graphs preserve empty-signature ambiguity without inventing routes', () => {
  const models = [
    { nodeCount: 3, edges: [[0, 1]], source: 0, sink: 2, maxFaults: 1 },
    { nodeCount: 4, edges: [[0, 1], [2, 3]], source: 0, sink: 3, maxFaults: 2 },
    { nodeCount: 5, edges: [[0, 1], [1, 4], [2, 3]], source: 0, sink: 4, maxFaults: 1 }
  ];
  for (const source of models) {
    const reference = independentAnalysis(source);
    const expected = independentDesign(reference);
    assert.equal(expected.status, 'observationally-impossible');
    const result = analyzeProbes(source, []);
    assertAnalysis(result, reference);
    assert.deepEqual(result.selected.groups, [{ signature: '', hypotheses: reference.hypotheses.map(hypothesis => hypothesis.id) }]);
    assertMinimum(result.minimum, reference, expected);
    if (reference.paths.length === 0) {
      assert.deepEqual(result.paths, []);
      assert.deepEqual(result.fullObservation.pathIndices, []);
      assert.deepEqual(result.minimum.obstruction.observations, []);
      assert.equal(result.minimum.obstruction.signature, '');
    }
  }
});

test('edge orientation, input order and terminal reversal preserve binary distinguishability', () => {
  for (const maxFaults of [1, 2]) {
    const source = fixture(maxFaults);
    const reference = independentAnalysis(source);
    const expected = independentDesign(reference);
    const canonical = analyzeProbes(source);
    const reoriented = { ...source, edges: [...source.edges].reverse().map(edge => [...edge].reverse()) };
    assert.deepEqual(analyzeProbes(reoriented), canonical);
    const reversedSource = { ...reoriented, source: source.sink, sink: source.source };
    const reversedReference = independentAnalysis(reversedSource);
    const reversed = analyzeProbes(reversedSource);
    assertAnalysis(reversed, reversedReference);
    assertMinimum(reversed.minimum, reversedReference, independentDesign(reversedReference));
    assert.equal(reversed.minimum.status, expected.status);
    assert.equal(reversed.minimum.minimumTests, expected.minimumTests);
    assert.equal(reversed.minimum.count, expected.count);
    const mappedIndices = reference.paths.map(path => reversedReference.paths.findIndex(other => compareLists(other.nodes, [...path.nodes].reverse()) === 0));
    assert.ok(mappedIndices.every(index => index >= 0));
    for (let count = 0; count <= reference.paths.length; count += 1) {
      for (const indices of subsets(reference.paths.length, count)) {
        const forward = analyzeSelection(source, indices);
        const backward = analyzeSelection(reversedSource, indices.map(index => mappedIndices[index]));
        assert.deepEqual(normalizedGroups(backward.selected.groups), normalizedGroups(forward.selected.groups));
        assert.equal(backward.selected.distinguishable, forward.selected.distinguishable);
      }
    }
  }
});

test('seeded small graphs agree with independently enumerated simple paths, hypotheses, classes and optimal layers', () => {
  const random = seededRandom(0x71a4c02d);
  const statuses = new Set();
  for (let sample = 0; sample < 18; sample += 1) {
    const nodeCount = 3 + sample % 4;
    const edges = [];
    for (let first = 0; first < nodeCount; first += 1) {
      for (let second = first + 1; second < nodeCount; second += 1) {
        if (random() < 0.62 && edges.length < 9) edges.push(random() < 0.5 ? [first, second] : [second, first]);
      }
    }
    if (!edges.length) edges.push([0, 1]);
    const sourceNode = Math.floor(random() * nodeCount);
    const sink = (sourceNode + 1 + Math.floor(random() * (nodeCount - 1))) % nodeCount;
    for (const maxFaults of [1, 2]) {
      const source = { nodeCount, edges, source: sourceNode, sink, maxFaults };
      const reference = independentAnalysis(source);
      const expected = independentDesign(reference);
      statuses.add(expected.status);
      const indices = allIndices(reference).filter((_index, offset) => offset % 2 === 0).reverse();
      const result = analyzeProbes(source, indices);
      assertAnalysis(result, reference, indices);
      assertMinimum(result.minimum, reference, expected);
      assertAnalysis(analyzeSelection(source, allIndices(reference)), reference, allIndices(reference));
    }
  }
  assert.ok(statuses.has('found'));
  assert.ok(statuses.has('observationally-impossible'));
});

test('complete successful layer retains the exact optimum count while returning at most 100 distinct witnesses', () => {
  const source = largerFixture([[0, 2], [0, 3], [0, 5], [1, 2], [1, 3], [1, 4], [1, 6], [2, 3], [2, 5], [4, 5], [4, 6], [5, 6]]);
  const reference = independentAnalysis(source);
  assert.equal(reference.paths.length, 27);
  const expected = independentDesign(reference);
  assert.equal(expected.minimumTests, 5);
  assert.equal(expected.count, 1572);
  assert.equal(expected.searchedCandidates, 101584);
  const result = solveProbes(source);
  assertAnalysis(result, reference);
  assertMinimum(result.minimum, reference, expected);
  assert.equal(result.minimum.witnesses.length, 100);
  assert.equal(result.minimum.levels.at(-1).candidates, 80730);
  assert.equal(result.minimum.levels.at(-1).distinguishable, 1572);
});

test('search budget rejects a whole unaffordable layer before visiting any of it', () => {
  const source = largerFixture([[0, 1], [0, 2], [0, 5], [1, 2], [1, 3], [1, 5], [1, 6], [2, 3], [2, 5], [2, 6], [3, 5], [5, 6]]);
  const reference = independentAnalysis(source);
  assert.equal(reference.paths.length, 33);
  const expected = independentDesign(reference);
  assert.equal(expected.status, 'search-limit');
  assert.equal(expected.searchedCandidates, 46938);
  assert.equal(choose(33, 5), 237336);
  assert.ok(expected.searchedCandidates + choose(33, 5) > SEARCH_CAP);
  const result = solveProbes(source);
  assertAnalysis(result, reference);
  assert.equal(result.fullObservation.distinguishable, true);
  assertMinimum(result.minimum, reference, expected);
  assert.deepEqual(result.minimum.levels.map(level => level.tests), [0, 1, 2, 3, 4]);
  assert.equal(result.minimum.levels.some(level => level.tests === 5), false);
  assertObservation(analyzeSelection(source, [32, 0]).selected, reference, [32, 0]);
});

test('exhausting five affordable layers is not confused with an all-path impossibility proof or a search limit', () => {
  const source = largerFixture([[0, 1], [0, 2], [0, 5], [0, 6], [1, 3], [1, 6], [2, 4], [2, 5], [3, 4], [3, 5], [3, 6], [4, 5]]);
  const reference = independentAnalysis(source);
  const expected = independentDesign(reference);
  assert.equal(reference.paths.length, 17);
  assert.equal(expected.status, 'not-found-within-bound');
  assert.equal(expected.searchedCandidates, 9402);
  const result = solveProbes(source);
  assertAnalysis(result, reference);
  assert.equal(result.fullObservation.distinguishable, true);
  assertMinimum(result.minimum, reference, expected);
  assert.deepEqual(result.minimum.levels.map(level => level.tests), [0, 1, 2, 3, 4, 5]);
});

test('published limits remain explicit and path enumeration rejects the 65th path without truncating', async () => {
  assert.equal(engine.MAX_PATHS, 64);
  assert.equal(engine.MAX_TESTS, TEST_CAP);
  assert.equal(engine.MAX_SEARCH_CANDIDATES, SEARCH_CAP);
  assert.equal(engine.MAX_RETURNED_WITNESSES, WITNESS_CAP);
  const completeEdges = [];
  for (let first = 0; first < 7; first += 1) {
    for (let second = first + 1; second < 7; second += 1) completeEdges.push([first, second]);
  }
  const source = largerFixture(completeEdges);
  assert.equal(independentPaths(independentModel(source)).length, 326);
  assert.throws(() => analyzeSelection(source), RangeError);
  const moduleSource = await readFile(new URL('../public/probe/engine.mjs', import.meta.url), 'utf8');
  const edgeLimitDeclaration = /export const MAX_EDGES = 12;/;
  assert.match(moduleSource, edgeLimitDeclaration);
  const isolated = await import(`data:text/javascript;base64,${Buffer.from(moduleSource.replace(edgeLimitDeclaration, 'export const MAX_EDGES = 21;')).toString('base64')}`);
  assert.equal(isolated.MAX_PATHS, 64);
  assert.throws(() => isolated.analyzeSelection(source), error => error instanceof RangeError && /探路|路径|path/i.test(error.message));
  assert.throws(() => isolated.analyzeProbes(source), error => error instanceof RangeError && /探路|路径|path/i.test(error.message));
  const sixNodes = { nodeCount: 6, edges: completeEdges.filter(edge => edge[1] < 6), source: 0, sink: 5, maxFaults: 1 };
  assert.equal(independentPaths(independentModel(sixNodes)).length, 65);
  assert.throws(() => isolated.analyzeSelection(sixNodes), RangeError);
});

test('validation canonicalizes without mutation and rejects malformed, sparse or unsupported models at every entry point', () => {
  const source = { ...fixture(), edges: [[2, 1], [3, 2], [0, 2], [1, 0], [1, 3]] };
  const snapshot = structuredClone(source);
  const canonical = validateModel(source);
  assert.deepEqual(canonical, independentModel(source));
  assert.deepEqual(source, snapshot);
  canonical.edges[0][0] = 99;
  assert.deepEqual(source, snapshot);
  const sparseEdges = Array(3);
  sparseEdges[0] = [0, 1];
  sparseEdges[2] = [1, 3];
  const sparseEdge = Array(2);
  sparseEdge[0] = 0;
  const tooManyEdges = [];
  for (let first = 0; first < 6; first += 1) {
    for (let second = first + 1; second < 6; second += 1) tooManyEdges.push([first, second]);
  }
  const invalid = [
    null, undefined, [], {}, { ...fixture(), extra: true },
    { ...fixture(), nodeCount: 2 }, { ...fixture(), nodeCount: 8 }, { ...fixture(), nodeCount: 4.5 },
    { ...fixture(), nodeCount: NaN }, { ...fixture(), nodeCount: '4' },
    { ...fixture(), source: 3 }, { ...fixture(), source: -1 }, { ...fixture(), sink: 4 },
    { ...fixture(), source: Infinity }, { ...fixture(), sink: 1.5 },
    { ...fixture(), maxFaults: 0 }, { ...fixture(), maxFaults: 3 }, { ...fixture(), maxFaults: '1' },
    { ...fixture(), edges: null }, { ...fixture(), edges: {} }, { ...fixture(), edges: sparseEdges },
    { ...fixture(), edges: [[0, 0]] }, { ...fixture(), edges: [[0, 4]] }, { ...fixture(), edges: [[-1, 1]] },
    { ...fixture(), edges: [[0, NaN]] }, { ...fixture(), edges: [[0, Infinity]] },
    { ...fixture(), edges: [[0, 1.5]] }, { ...fixture(), edges: [[0, '1']] },
    { ...fixture(), edges: [[0]] }, { ...fixture(), edges: [[0, 1, 2]] },
    { ...fixture(), edges: [sparseEdge] }, { ...fixture(), edges: [null] },
    { ...fixture(), edges: [[0, 1], [1, 0]] },
    { ...fixture(), nodeCount: 6, edges: tooManyEdges }
  ];
  const missingField = fixture();
  delete missingField.sink;
  invalid.push(missingField);
  for (const [index, model] of invalid.entries()) {
    for (const entry of [validateModel, analyzeSelection, analyzeProbes, solveProbes]) {
      assert.throws(() => entry(model), undefined, `${entry.name} must reject invalid model ${index}`);
    }
  }
});

test('selection validation rejects sparse arrays, duplicate indices and every invalid scalar without changing inputs', () => {
  const source = fixture();
  const snapshot = structuredClone(source);
  const sparse = Array(2);
  sparse[1] = 0;
  const invalid = [null, 0, '0', {}, new Set([0]), new Uint8Array([0]), [0, 0], [-1], [4], [1.5], [NaN], [Infinity], [Number.MAX_SAFE_INTEGER + 1], ['0'], [null], [undefined], [false], [1n], Array(1), sparse];
  for (const indices of invalid) {
    const saved = structuredClone(indices);
    for (const entry of [analyzeSelection, analyzeProbes]) {
      assert.throws(() => entry(source, indices), TypeError);
      assert.deepEqual(indices, saved);
      assert.deepEqual(source, snapshot);
    }
  }
  const disconnected = { nodeCount: 3, edges: [[0, 1]], source: 0, sink: 2, maxFaults: 1 };
  assert.throws(() => analyzeSelection(disconnected, [0]), TypeError);
  assert.throws(() => analyzeProbes(disconnected, [0]), TypeError);
});

test('frozen inputs are accepted and result mutation cannot alter inputs, sibling observations or replayed witnesses', () => {
  const frozen = deepFreeze(fixture());
  const frozenIndices = Object.freeze([0, 2, 3]);
  const reference = independentAnalysis(frozen);
  const expected = independentDesign(reference);
  assert.deepEqual(validateModel(frozen), reference.model);
  assertAnalysis(analyzeSelection(frozen, frozenIndices), reference, [...frozenIndices]);
  assertAnalysis(analyzeProbes(frozen, frozenIndices), reference, [...frozenIndices]);
  assertMinimum(solveProbes(frozen).minimum, reference, expected);
  const input = fixture();
  const indices = [0, 2, 3];
  const inputSnapshot = structuredClone(input);
  const result = analyzeProbes(input, indices);
  const baseline = structuredClone(result);
  result.model.edges[0][0] = 90;
  assert.deepEqual(input, inputSnapshot);
  assert.deepEqual(result.paths, baseline.paths);
  result.paths[0].nodes[0] = 91;
  result.paths[0].edges[0] = 91;
  assert.deepEqual(result.selected, baseline.selected);
  assert.deepEqual(result.fullObservation, baseline.fullObservation);
  assert.deepEqual(result.minimum, baseline.minimum);
  result.selected.paths[0][0] = 92;
  result.selected.pathIndices[0] = 92;
  result.selected.groups[0].hypotheses.push('changed');
  assert.deepEqual(indices, [0, 2, 3]);
  assert.deepEqual(result.fullObservation, baseline.fullObservation);
  assert.deepEqual(result.minimum, baseline.minimum);
  result.fullObservation.paths[0][0] = 93;
  result.fullObservation.pathIndices[0] = 93;
  result.fullObservation.groups[0].hypotheses.push('changed-again');
  assert.deepEqual(result.minimum, baseline.minimum);
  result.minimum.witnesses[0].paths[0][0] = 94;
  result.minimum.witnesses[0].pathIndices[0] = 94;
  assert.deepEqual(result.minimum.witnesses.slice(1), baseline.minimum.witnesses.slice(1));
  assert.deepEqual(input, inputSnapshot);
  const detached = analyzeProbes(input, indices);
  const detachedSnapshot = structuredClone(detached);
  input.edges[0][0] = 95;
  indices[0] = 95;
  assert.deepEqual(detached, detachedSnapshot);
  assertAnalysis(analyzeSelection(frozen, frozenIndices), reference, [...frozenIndices]);
});
