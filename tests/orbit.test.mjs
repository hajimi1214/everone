import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSymmetry, solveOrbit, toggleEdges, validateModel } from '../public/orbit/engine.mjs';
import { circlePositions, validateProject } from '../public/orbit/session.mjs';

const permutationCache = new Map();

function freezeDeep(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

function edgeKey([first, second]) {
  return first < second ? `${first}:${second}` : `${second}:${first}`;
}

function sortedEdges(edges) {
  return edges.map(edge => edgeKey(edge).split(':').map(Number))
    .sort((first, second) => first[0] - second[0] || first[1] - second[1]);
}

function allPairs(nodeCount) {
  const pairs = [];
  for (let first = 0; first < nodeCount; first += 1) {
    for (let second = first + 1; second < nodeCount; second += 1) pairs.push([first, second]);
  }
  return pairs;
}

function allPermutations(nodeCount) {
  if (permutationCache.has(nodeCount)) return permutationCache.get(nodeCount);
  const permutations = [];
  function visit(prefix, remaining) {
    if (remaining.length === 0) permutations.push(prefix);
    for (const [index, destination] of remaining.entries()) {
      visit([...prefix, destination], remaining.filter((_unused, otherIndex) => index !== otherIndex));
    }
  }
  visit([], Array.from({ length: nodeCount }, (_unused, index) => index));
  permutationCache.set(nodeCount, permutations);
  return permutations;
}

function bruteSymmetry(model) {
  const pairs = allPairs(model.nodeCount);
  const edges = new Set(model.edges.map(edgeKey));
  const automorphisms = allPermutations(model.nodeCount).filter(permutation => pairs.every(([first, second]) =>
    edges.has(edgeKey([first, second])) === edges.has(edgeKey([permutation[first], permutation[second]]))));
  const images = Array.from({ length: model.nodeCount }, (_unused, source) =>
    [...new Set(automorphisms.map(permutation => permutation[source]))].sort((first, second) => first - second));
  const orbits = images.filter((orbit, index) => orbit[0] === index);
  return { automorphismCount: automorphisms.length, orbits, targetOrbit: images[model.target] };
}

function applyToggles(model, toggles) {
  const edges = new Set(model.edges.map(edgeKey));
  for (const toggle of toggles) {
    const key = edgeKey(toggle);
    if (edges.has(key)) edges.delete(key);
    else edges.add(key);
  }
  return { ...model, edges: sortedEdges([...edges].map(key => key.split(':').map(Number))) };
}

function bruteBreaking(model, symmetry = bruteSymmetry(model)) {
  const pairs = allPairs(model.nodeCount);
  const levels = [];
  for (let edits = 0; edits <= 2; edits += 1) {
    const candidates = edits === 0 ? [[]] : edits === 1 ? pairs.map(pair => [pair])
      : pairs.flatMap((first, index) => pairs.slice(index + 1).map(second => [first, second]));
    let bestOrbitSize = null;
    const witnesses = [];
    for (const toggles of candidates) {
      const targetOrbit = edits === 0 ? symmetry.targetOrbit : bruteSymmetry(applyToggles(model, toggles)).targetOrbit;
      bestOrbitSize = Math.min(bestOrbitSize ?? Infinity, targetOrbit.length);
      if (targetOrbit.length === 1) witnesses.push({ toggles, targetOrbit });
    }
    levels.push({ edits, candidates: candidates.length, bestOrbitSize, singletonCount: witnesses.length });
    if (witnesses.length) return {
      status: edits === 0 ? 'already-unique' : 'found', maxEdits: 2, minimumEdits: edits,
      count: witnesses.length, witnesses, levels,
      searchedCandidates: levels.reduce((total, level) => total + level.candidates, 0)
    };
  }
  return {
    status: 'not-found-within-bound', maxEdits: 2, minimumEdits: null, count: 0, witnesses: [], levels,
    searchedCandidates: levels.reduce((total, level) => total + level.candidates, 0)
  };
}

function orbitKeys(orbits) {
  return orbits.map(orbit => [...orbit].sort((first, second) => first - second).join(':')).sort();
}

function toggleKey(toggles) {
  return toggles.map(edgeKey).sort().join('|');
}

function assertSymmetry(model, actual, expected = bruteSymmetry(model)) {
  assert.equal(actual.automorphismCount, expected.automorphismCount);
  assert.deepEqual(orbitKeys(actual.orbits), orbitKeys(expected.orbits));
  assert.deepEqual([...actual.orbits.flat()].sort((first, second) => first - second),
    Array.from({ length: model.nodeCount }, (_unused, index) => index));
  assert.deepEqual([...actual.targetOrbit].sort((first, second) => first - second), expected.targetOrbit);
  assert.deepEqual([...new Set(actual.witnesses.map(({ to }) => to))].sort((first, second) => first - second),
    expected.targetOrbit);
  const edges = new Set(model.edges.map(edgeKey));
  for (const { to, permutation } of actual.witnesses) {
    assert.deepEqual([...permutation].sort((first, second) => first - second),
      Array.from({ length: model.nodeCount }, (_unused, index) => index));
    assert.equal(permutation[model.target], to);
    for (const [first, second] of allPairs(model.nodeCount)) {
      assert.equal(edges.has(edgeKey([first, second])), edges.has(edgeKey([permutation[first], permutation[second]])));
    }
  }
}

function assertSolution(model, actual, expected = bruteBreaking(model)) {
  assert.deepEqual(actual.model, { ...model, edges: sortedEdges(model.edges) });
  assertSymmetry(model, actual.symmetry);
  assert.ok(actual.breaking.count <= 378);
  const { witnesses, ...summary } = actual.breaking;
  const { witnesses: expectedWitnesses, ...expectedSummary } = expected;
  assert.deepEqual(summary, expectedSummary);
  assert.equal(witnesses.length, actual.breaking.count);
  const keys = witnesses.map(({ toggles, targetOrbit }) => {
    assert.equal(toggles.length, actual.breaking.minimumEdits);
    assert.equal(new Set(toggles.map(edgeKey)).size, toggles.length);
    for (const edge of toggles) {
      assert.equal(edge.length, 2);
      assert.ok(edge.every(endpoint => Number.isInteger(endpoint) && endpoint >= 0 && endpoint < model.nodeCount));
      assert.notEqual(edge[0], edge[1]);
    }
    assert.deepEqual(targetOrbit, [model.target]);
    return toggleKey(toggles);
  });
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(keys.sort(), expectedWitnesses.map(({ toggles }) => toggleKey(toggles)).sort());
}

function projectFor(model, positions = circlePositions(model.nodeCount)) {
  return { format: 'everone-orbit', schemaVersion: 1, model, positions };
}

test('model validation canonicalizes unordered edges into a detached layout-free model', () => {
  const source = freezeDeep({ nodeCount: 4, target: 2, edges: [[3, 2], [1, 0], [2, 1]] });
  const canonical = validateModel(source);
  assert.deepEqual(canonical, { nodeCount: 4, target: 2, edges: [[0, 1], [1, 2], [2, 3]] });
  assert.notStrictEqual(canonical, source);
  assert.notStrictEqual(canonical.edges, source.edges);
  assert.ok(canonical.edges.every(edge => !source.edges.includes(edge)));
  assert.deepEqual(validateModel({ nodeCount: 2, target: 0, edges: [] }), { nodeCount: 2, target: 0, edges: [] });
  const maximum = { nodeCount: 8, target: 7, edges: allPairs(8) };
  assert.deepEqual(validateModel(maximum), maximum);
  for (const extra of [{ layout: [] }, { positions: circlePositions(4) }, { labels: [] }, { extra: undefined }]) {
    assert.throws(() => validateModel({ ...source, ...extra }));
  }
});

test('model validation rejects incomplete models, noninteger endpoints, loops, duplicates, and unknown fields', () => {
  const model = { nodeCount: 4, target: 0, edges: [[0, 1]] };
  const invalidModels = [
    undefined, null, [], 1, 'graph', {},
    { target: 0, edges: [] }, { nodeCount: 4, edges: [] }, { nodeCount: 4, target: 0 },
    ...[1, 9, 2.5, '4', NaN, Infinity, null].map(nodeCount => ({ ...model, nodeCount })),
    ...[-1, 4, 0.5, '0', NaN, Infinity, null].map(target => ({ ...model, target })),
    ...[undefined, null, {}, '01'].map(edges => ({ ...model, edges })),
    ...[null, {}, [], [0], [0, 1, 2], '01'].map(edge => ({ ...model, edges: [edge] })),
    ...[-1, 4, 1.5, '1', undefined, null, false, NaN, Infinity].flatMap(endpoint => [
      { ...model, edges: [[0, endpoint]] }, { ...model, edges: [[endpoint, 0]] }
    ]),
    { ...model, edges: [[1, 1]] },
    { ...model, edges: [[0, 1], [0, 1]] },
    { ...model, edges: [[0, 1], [1, 0]] },
    { ...model, layout: [{ x: 100, y: 100 }] }
  ];
  for (const invalid of invalidModels) assert.throws(() => validateModel(invalid));
  for (const invalid of invalidModels.slice(-4)) {
    assert.throws(() => analyzeSymmetry(invalid));
    assert.throws(() => solveOrbit(invalid));
  }
});

test('sparse edge arrays are rejected instead of becoming incomplete canonical models', () => {
  assert.throws(() => validateModel({ nodeCount: 4, target: 0, edges: new Array(1) }));
});

test('C4 has eight automorphisms and explicit edge-preserving images covering all four target destinations', () => {
  const model = { nodeCount: 4, target: 0, edges: [[0, 1], [1, 2], [2, 3], [3, 0]] };
  const symmetry = analyzeSymmetry(model);
  assertSymmetry(model, symmetry, { automorphismCount: 8, orbits: [[0, 1, 2, 3]], targetOrbit: [0, 1, 2, 3] });
  assert.ok(symmetry.witnesses.some(({ to, permutation }) => to !== model.target && permutation[model.target] !== model.target));
  const result = solveOrbit(model);
  assertSolution(model, result);
  assert.equal(result.breaking.minimumEdits, 2);
  assert.equal(result.breaking.count, 6);
  assert.deepEqual(result.breaking.levels.map(({ edits, candidates }) => [edits, candidates]), [[0, 1], [1, 6], [2, 15]]);
  assert.equal(result.breaking.searchedCandidates, 22);
  const originalEdges = new Set(model.edges.map(edgeKey));
  assert.ok(result.breaking.witnesses.some(({ toggles }) => toggles.every(edge => originalEdges.has(edgeKey(edge)))));
  assert.ok(result.breaking.witnesses.some(({ toggles }) => toggles.some(edge => !originalEdges.has(edgeKey(edge)))));
});

test('one edit can add or remove an edge away from the target and stops before the two-edit level', () => {
  for (const edges of [[], allPairs(3)]) {
    const model = { nodeCount: 3, target: 2, edges };
    const result = solveOrbit(model);
    assertSolution(model, result);
    assert.equal(result.breaking.minimumEdits, 1);
    assert.deepEqual(result.breaking.witnesses, [{ toggles: [[0, 1]], targetOrbit: [2] }]);
    assert.deepEqual(result.breaking.levels.map(({ edits }) => edits), [0, 1]);
    assert.equal(result.breaking.searchedCandidates, 4);
    assert.deepEqual(toggleEdges(model, [[0, 1]]), applyToggles(model, [[0, 1]]));
  }
});

test('both two-node edge states remain indistinguishable within the edit bound', () => {
  for (const edges of [[], [[0, 1]]]) {
    for (const target of [0, 1]) {
      const model = { nodeCount: 2, target, edges };
      const result = solveOrbit(model);
      assertSolution(model, result);
      assert.equal(result.breaking.status, 'not-found-within-bound');
      assert.equal(result.breaking.minimumEdits, null);
      assert.equal(result.breaking.searchedCandidates, 2);
      assert.deepEqual(result.breaking.levels.at(-1), { edits: 2, candidates: 0, bestOrbitSize: null, singletonCount: 0 });
    }
  }
});

test('an empty six-node graph needs two edits and returns every minimum witness without truncation', () => {
  const model = { nodeCount: 6, target: 0, edges: [] };
  const result = solveOrbit(model);
  assertSolution(model, result);
  assert.equal(result.symmetry.automorphismCount, 720);
  assert.deepEqual(result.symmetry.targetOrbit, [0, 1, 2, 3, 4, 5]);
  assert.equal(result.breaking.minimumEdits, 2);
  assert.equal(result.breaking.count, 10);
  assert.equal(result.breaking.searchedCandidates, 121);
  assert.deepEqual(result.breaking.levels.map(({ candidates }) => candidates), [1, 15, 105]);
});

test('an already unique target needs no edits even when other vertices remain symmetric', () => {
  const models = [
    { nodeCount: 3, target: 1, edges: [[0, 1], [1, 2]] },
    { nodeCount: 7, target: 0, edges: [[0, 1], [0, 2], [2, 3], [0, 4], [4, 5], [5, 6]] }
  ];
  for (const model of models) {
    const result = solveOrbit(model);
    assertSolution(model, result);
    assert.equal(result.breaking.status, 'already-unique');
    assert.equal(result.breaking.minimumEdits, 0);
    assert.equal(result.breaking.count, 1);
    assert.deepEqual(result.breaking.witnesses, [{ toggles: [], targetOrbit: [model.target] }]);
    assert.deepEqual(result.breaking.levels, [{ edits: 0, candidates: 1, bestOrbitSize: 1, singletonCount: 1 }]);
    assert.equal(result.breaking.searchedCandidates, 1);
  }
  assert.equal(analyzeSymmetry(models[0]).automorphismCount, 2);
  assertSymmetry(models[1], analyzeSymmetry(models[1]), {
    automorphismCount: 1, orbits: [[0], [1], [2], [3], [4], [5], [6]], targetOrbit: [0]
  });
});

test('a non-involutive relabeling maps every orbit and minimum toggle set using image permutations', () => {
  const model = { nodeCount: 5, target: 0, edges: [[0, 1], [1, 2], [2, 3], [3, 4]] };
  const permutation = [2, 0, 4, 1, 3];
  const relabeled = { ...model, target: permutation[model.target], edges: model.edges.map(edge => edge.map(node => permutation[node])) };
  const original = solveOrbit(model);
  const result = solveOrbit(relabeled);
  assertSolution(model, original);
  assertSolution(relabeled, result);
  assert.deepEqual(orbitKeys(result.symmetry.orbits), orbitKeys(original.symmetry.orbits.map(orbit => orbit.map(node => permutation[node]))));
  assert.deepEqual(result.symmetry.targetOrbit, [2, 3]);
  assert.equal(result.breaking.minimumEdits, original.breaking.minimumEdits);
  assert.deepEqual(result.breaking.witnesses.map(({ toggles }) => toggleKey(toggles)).sort(),
    original.breaking.witnesses.map(({ toggles }) => toggleKey(toggles.map(edge => edge.map(node => permutation[node])))).sort());
});

test('seeded small graphs agree with independent exhaustive permutations and all zero-, one-, and two-edge candidates', () => {
  let seed = 0x4f524249;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let nodeCount = 2; nodeCount <= 5; nodeCount += 1) {
    for (let caseIndex = 0; caseIndex < 4; caseIndex += 1) {
      const edges = allPairs(nodeCount).filter(() => random() < (caseIndex + 1) / 5);
      const model = { nodeCount, target: Math.floor(random() * nodeCount), edges };
      const expected = bruteSymmetry(model);
      assertSymmetry(model, analyzeSymmetry(model), expected);
      assertSolution(model, solveOrbit(model), bruteBreaking(model, expected));
    }
  }
});

test('toggleEdges applies unordered additions and removals once, is reversible, and returns detached canonical models', () => {
  const model = freezeDeep({ nodeCount: 4, target: 3, edges: [[2, 1], [1, 0]] });
  const toggles = freezeDeep([[1, 0], [3, 0]]);
  const result = toggleEdges(model, toggles);
  assert.deepEqual(result, { nodeCount: 4, target: 3, edges: [[0, 3], [1, 2]] });
  assert.deepEqual(toggleEdges(result, toggles), validateModel(model));
  assert.notStrictEqual(result.edges, model.edges);
  assert.ok(result.edges.every(edge => !model.edges.includes(edge) && !toggles.includes(edge)));
  const unchanged = toggleEdges(model, []);
  assert.deepEqual(unchanged, validateModel(model));
  assert.notStrictEqual(unchanged, model);
  assert.notStrictEqual(unchanged.edges, model.edges);
  for (const invalid of [undefined, null, {}, [[0, 0]], [[0, 4]], [[0, 1], [1, 0]], [[0]], [[0, '1']]]) {
    assert.throws(() => toggleEdges(model, invalid));
  }
  assert.throws(() => toggleEdges({ ...model, layout: [] }, []));
});

test('model, symmetry, solution, and toggle results remain isolated from mutable and frozen inputs', () => {
  const model = { nodeCount: 4, target: 0, edges: [[3, 0], [2, 3], [1, 2], [0, 1]] };
  const before = structuredClone(model);
  const toggles = [[0, 2]];
  const validated = validateModel(model);
  const symmetry = analyzeSymmetry(model);
  const result = solveOrbit(model);
  const changed = toggleEdges(model, toggles);
  const snapshots = structuredClone({ validated, symmetry, result, changed });
  assert.deepEqual(model, before);
  assert.deepEqual(toggles, [[0, 2]]);
  model.target = 3;
  model.edges[0][0] = 1;
  model.edges.pop();
  toggles[0][0] = 3;
  assert.deepEqual({ validated, symmetry, result, changed }, snapshots);
  assert.deepEqual(analyzeSymmetry(freezeDeep(structuredClone(before))), symmetry);
  assert.deepEqual(solveOrbit(freezeDeep(structuredClone(before))), result);
  validated.edges[0][0] = 99;
  symmetry.witnesses[0].permutation[0] = 99;
  result.model.edges[0][0] = 99;
  result.breaking.witnesses[0].toggles[0][0] = 99;
  changed.edges[0][0] = 99;
  assert.deepEqual(solveOrbit(before), snapshots.result);
  assert.deepEqual(analyzeSymmetry(before), snapshots.symmetry);
  assert.deepEqual(validateModel(before), snapshots.validated);
  assert.deepEqual(toggleEdges(before, [[0, 2]]), snapshots.changed);
});

test('circle positions are finite, distinct, in bounds, detached, and valid for every supported node count', () => {
  for (let nodeCount = 2; nodeCount <= 8; nodeCount += 1) {
    const positions = circlePositions(nodeCount);
    assert.equal(positions.length, nodeCount);
    assert.equal(new Set(positions.map(({ x, y }) => `${x}:${y}`)).size, nodeCount);
    for (const position of positions) {
      assert.deepEqual(Object.keys(position).sort(), ['x', 'y']);
      assert.ok(Number.isFinite(position.x) && position.x >= 35 && position.x <= 605);
      assert.ok(Number.isFinite(position.y) && position.y >= 35 && position.y <= 385);
    }
    const model = { nodeCount, target: nodeCount - 1, edges: [] };
    assert.deepEqual(validateProject(projectFor(model, positions)).positions, positions);
    positions[0].x = -1;
    assert.notEqual(circlePositions(nodeCount)[0].x, -1);
  }
});

test('valid projects clone the whole scene while layouts do not change graph symmetry or the edit search', () => {
  const model = { nodeCount: 4, target: 0, edges: [[3, 0], [2, 3], [1, 2], [0, 1]] };
  const positions = [{ x: 35, y: 35 }, { x: 605, y: 385 }, { x: 35.5, y: 385 }, { x: 605, y: 35.5 }];
  const source = projectFor(model, positions);
  const before = structuredClone(source);
  const validated = validateProject(source);
  assert.deepEqual(validated, projectFor(validateModel(model), positions));
  assert.notStrictEqual(validated, source);
  assert.notStrictEqual(validated.model, source.model);
  assert.notStrictEqual(validated.model.edges, source.model.edges);
  assert.ok(validated.model.edges.every(edge => !source.model.edges.includes(edge)));
  assert.notStrictEqual(validated.positions, source.positions);
  assert.ok(validated.positions.every((position, index) => position !== source.positions[index]));
  assert.deepEqual(validateProject(freezeDeep(structuredClone(source))), validated);
  const differentLayout = validateProject(projectFor(model, circlePositions(4)));
  assert.deepEqual(solveOrbit(validated.model), solveOrbit(differentLayout.model));
  assert.deepEqual(Object.keys(validated.model).sort(), ['edges', 'nodeCount', 'target']);
  const snapshot = structuredClone(validated);
  source.model.target = 3;
  source.model.edges[0][0] = 1;
  source.positions[0].x = 200;
  assert.deepEqual(validated, snapshot);
  validated.model.edges[0][0] = 99;
  validated.positions[0].y = 100;
  assert.deepEqual(validateProject(before), snapshot);
});

test('project validation rejects invalid headers, nested models, point counts, coordinates, and extra fields as a whole', () => {
  const project = projectFor({ nodeCount: 3, target: 0, edges: [[0, 1]] });
  const invalidPositions = [
    undefined, null, {}, [], project.positions.slice(1), [...project.positions, { x: 320, y: 210 }],
    ...[null, [], {}, { x: 35 }, { y: 35 }, { x: 35, y: 35, label: '点' }].map(position => [position, ...project.positions.slice(1)]),
    ...[NaN, Infinity, -Infinity, '35', null, undefined, 34.999, 605.001].map(x => [{ x, y: 100 }, ...project.positions.slice(1)]),
    ...[NaN, Infinity, -Infinity, '35', null, undefined, 34.999, 385.001].map(y => [{ x: 100, y }, ...project.positions.slice(1)]),
    [...project.positions.slice(0, 2), { x: 100, y: NaN }]
  ];
  const invalidProjects = [
    undefined, null, [], {},
    { ...project, format: 'orbit' }, { ...project, format: null },
    ...[0, 2, '1', null].map(schemaVersion => ({ ...project, schemaVersion })),
    { format: project.format, schemaVersion: 1, model: project.model },
    { format: project.format, schemaVersion: 1, positions: project.positions },
    { schemaVersion: 1, model: project.model, positions: project.positions },
    { format: project.format, model: project.model, positions: project.positions },
    { ...project, extra: true }, { ...project, extra: undefined },
    { ...project, model: { ...project.model, edges: [[0, 1], [1, 0]] } },
    { ...project, model: { ...project.model, positions: project.positions } },
    { ...project, model: { ...project.model, target: 3 } },
    ...invalidPositions.map(positions => ({ ...project, positions }))
  ];
  const accepted = validateProject(project);
  const before = structuredClone(accepted);
  for (const invalid of invalidProjects) {
    const invalidBefore = structuredClone(invalid);
    assert.throws(() => validateProject(invalid));
    assert.deepEqual(invalid, invalidBefore);
    assert.deepEqual(accepted, before);
  }
});

test('a sparse positions array cannot pass the one-coordinate-per-node project contract', () => {
  const source = projectFor({ nodeCount: 3, target: 0, edges: [] }, new Array(3));
  assert.throws(() => validateProject(source));
});
