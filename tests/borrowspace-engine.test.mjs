import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeSpace,
  pathClearance,
  segmentRectangleDistance,
  validateScene
} from '../public/borrowspace/engine.mjs';

function scene(overrides = {}) {
  return {
    schemaVersion: 1,
    title: '借位引擎测试',
    room: { width: 4, height: 4 },
    start: { x: 0.5, y: 0.5 },
    goal: { x: 3.5, y: 3.5 },
    objects: [],
    ...overrides
  };
}

function rectangle(overrides = {}) {
  return { id: 'blocker', label: '矩形障碍', x: 2, y: 2, width: 0.4, height: 0.4, movable: false, ...overrides };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function expectIssue(callback, code, path) {
  assert.throws(callback, (error) => {
    assert.equal(error.code, code);
    assert.ok(error.issues.some((issue) => issue.path === path), `${path} missing from ${error.message}`);
    return true;
  });
}

function assertWitness(input, witness, diameter, removedIds = []) {
  assert.equal(witness.found, true);
  assert.deepEqual(witness.path[0], input.start);
  assert.deepEqual(witness.path.at(-1), input.goal);
  let length = 0;
  for (let index = 0; index < witness.path.length; index += 1) {
    const start = witness.path[index];
    const end = witness.path[Math.min(index + 1, witness.path.length - 1)];
    assert.ok(Math.min(start.x, start.y, input.room.width - start.x, input.room.height - start.y)
      + 1e-9 >= diameter / 2);
    for (const object of input.objects) {
      if (!removedIds.includes(object.id)) {
        assert.ok(segmentRectangleDistance(start, end, object) + 1e-9 >= diameter / 2);
      }
    }
    length += Math.hypot(end.x - start.x, end.y - start.y);
  }
  assert.ok(Math.abs(witness.length - length) < 1e-11);
  assert.equal(witness.clearance, pathClearance(input, witness.path, { removedIds }));
}

function referenceShortestLength(input, diameter, cellSize) {
  const xs = Array.from({ length: Math.ceil(input.room.width / cellSize) + 1 },
    (_unused, index) => Math.min(input.room.width, index * cellSize));
  const ys = Array.from({ length: Math.ceil(input.room.height / cellSize) + 1 },
    (_unused, index) => Math.min(input.room.height, index * cellSize));
  const points = ys.flatMap((y) => xs.map((x) => ({ x, y })));
  const gridCount = points.length;
  points.push(input.start, input.goal);
  const links = points.map(() => []);
  const radius = diameter / 2;
  for (let first = 0; first < points.length; first += 1) {
    for (let second = first + 1; second < points.length; second += 1) {
      const start = points[first];
      const end = points[second];
      const length = Math.hypot(end.x - start.x, end.y - start.y);
      if (second < gridCount) {
        if (Math.abs(first % xs.length - second % xs.length) > 1
          || Math.abs(Math.floor(first / xs.length) - Math.floor(second / xs.length)) > 1) continue;
      } else if (first < gridCount && length > 2 * Math.SQRT2 * cellSize + 1e-12) continue;
      if ([start, end].some((point) => Math.min(point.x, point.y,
        input.room.width - point.x, input.room.height - point.y) + 1e-9 < radius)) continue;
      if (input.objects.some((object) => segmentRectangleDistance(start, end, object) + 1e-9 < radius)) continue;
      links[first].push({ index: second, length });
      links[second].push({ index: first, length });
    }
  }
  const distances = points.map(() => Infinity);
  const remaining = new Set(points.map((_point, index) => index));
  distances[gridCount] = 0;
  while (remaining.size > 0) {
    let closest = -1;
    for (const index of remaining) {
      if (closest === -1 || distances[index] < distances[closest]) closest = index;
    }
    if (distances[closest] === Infinity) return null;
    if (closest === gridCount + 1) return distances[closest];
    remaining.delete(closest);
    for (const link of links[closest]) {
      distances[link.index] = Math.min(distances[link.index], distances[closest] + link.length);
    }
  }
  return null;
}

test('scene validation aggregates errors without modifying the whole scene', () => {
  const invalid = deepFreeze(scene({
    room: { width: 1, height: 4 },
    start: { x: 8, y: NaN },
    objects: [rectangle({ id: 'bad id', x: 9 }), rectangle({ id: 'bad id' })]
  }));
  const issues = validateScene(invalid);
  assert.ok(issues.some((issue) => issue.path === 'scene.room.width'));
  assert.ok(issues.some((issue) => issue.path === 'scene.start.x'));
  assert.ok(issues.some((issue) => issue.path === 'scene.start.y'));
  assert.ok(issues.some((issue) => issue.path === 'scene.objects[0].id'));
  assert.ok(issues.some((issue) => issue.path === 'scene.objects[1].id'));
  expectIssue(() => analyzeSpace(invalid), 'INVALID_INPUT', 'scene.room.width');
  expectIssue(() => pathClearance(invalid, [{ x: 1, y: 1 }]), 'INVALID_INPUT', 'scene.room.width');
});

test('exact segment-to-rectangle distance detects arbitrarily narrow blockers', () => {
  assert.equal(segmentRectangleDistance(
    { x: 0.5, y: 1 }, { x: 3.5, y: 1 }, rectangle({ x: 2, y: 1, width: 0.000001, height: 0.000001 })
  ), 0);
  assert.ok(segmentRectangleDistance(
    { x: 0.5, y: 0.5 }, { x: 3.5, y: 0.5 }, rectangle({ x: 2, y: 2 })
  ) > 1);
});

test('rounded corners retain true Euclidean clearance instead of inflated box corners', () => {
  const object = rectangle({ x: 1, y: 1, width: 0.2, height: 0.2 });
  const point = { x: 0.6, y: 0.6 };
  const expected = Math.hypot(0.3, 0.3);
  assert.ok(Math.abs(segmentRectangleDistance(point, point, object) - expected) < 1e-12);
  assert.ok(segmentRectangleDistance(point, point, object) > 0.3);
});

test('a diagonally grazing segment fails clearance even when both endpoints clear the corner', () => {
  const object = rectangle({ x: 1.05, y: 1.25, width: 0.4, height: 0.4 });
  const start = { x: 1.3, y: 0.9 };
  const end = { x: 1.4, y: 1 };
  const radius = 0.15;
  assert.ok(segmentRectangleDistance(start, start, object) > radius);
  assert.ok(segmentRectangleDistance(end, end, object) > radius);
  assert.ok(segmentRectangleDistance(start, end, object) < radius);
});

test('a narrow passage permits contact but rejects a diameter larger than its exact width', () => {
  const input = scene({
    start: { x: 0.5, y: 2 },
    goal: { x: 3.5, y: 2 },
    objects: [
      rectangle({ id: 'upper-wall', x: 2, y: 0.8, width: 4, height: 1.6 }),
      rectangle({ id: 'lower-wall', x: 2, y: 3.2, width: 4, height: 1.6 })
    ]
  });
  const open = analyzeSpace(input, { diameter: 0.8, cellSize: 0.2 });
  assert.equal(open.status, 'open');
  assert.ok(Math.abs(open.original.clearance - 0.4) < 1e-12);
  const result = analyzeSpace(input, { diameter: 0.80000002, cellSize: 0.2 });
  assert.equal(result.status, 'unresolved');
  assert.equal(result.original.found, false);
  assert.equal(result.nodeCount, 441);
});

test('arbitrary endpoints remain exact and are never silently snapped to lattice points', () => {
  const input = scene({ start: { x: 1.03, y: 0.83 }, goal: { x: 2.97, y: 3.13 } });
  const result = analyzeSpace(input, { diameter: 0.3, cellSize: 0.2 });
  assert.equal(result.status, 'open');
  assert.deepEqual(result.original.path[0], input.start);
  assert.deepEqual(result.original.path.at(-1), input.goal);
  assert.deepEqual(result.proposal.path[0], input.start);
  assert.deepEqual(result.proposal.path.at(-1), input.goal);
  assert.ok(Math.abs(result.original.length - Math.hypot(1.94, 2.3)) < 1e-12);
});

test('two successive full-room blockers require removing both movable objects', () => {
  const input = scene({
    start: { x: 2, y: 0.5 },
    goal: { x: 2, y: 3.5 },
    objects: [
      rectangle({ id: 'near', x: 2, y: 1.4, width: 4, height: 0.2, movable: true }),
      rectangle({ id: 'far', x: 2, y: 2.6, width: 4, height: 0.2, movable: true })
    ]
  });
  const result = analyzeSpace(input, { diameter: 0.6, cellSize: 0.2 });
  assert.equal(result.status, 'repairable');
  assert.equal(result.original.found, false);
  assert.equal(result.minimalRemovalCount, 2);
  assert.deepEqual(result.proposal.removedIds, ['far', 'near']);
  assert.equal(result.subsetsEvaluated, 4);
  assert.ok(result.proposal.clearance + 1e-9 >= 0.3);
  assert.ok(pathClearance(input, result.proposal.path, { removedIds: result.proposal.removedIds }) + 1e-9 >= 0.3);
});

test('permanent barriers remain unresolved regardless of removable-object proposals', () => {
  const result = analyzeSpace(scene({
    start: { x: 2, y: 0.5 },
    goal: { x: 2, y: 3.5 },
    objects: [rectangle({ x: 2, y: 2, width: 4, height: 1, movable: false })]
  }), { diameter: 0.6, cellSize: 0.2 });
  assert.equal(result.status, 'unresolved');
  assert.equal(result.proposal.found, false);
  assert.equal(result.minimalRemovalCount, null);
  assert.deepEqual(result.proposal.removedIds, []);
});

test('equal-count, equal-length repairs break ties using sorted IDs', () => {
  const input = scene({
    start: { x: 2, y: 0.5 },
    goal: { x: 2, y: 3.5 },
    objects: [
      rectangle({ id: 'zeta', x: 1, y: 2, width: 2, height: 2, movable: true }),
      rectangle({ id: 'alpha', x: 3, y: 2, width: 2, height: 2, movable: true })
    ]
  });
  const first = analyzeSpace(input, { diameter: 0.3, cellSize: 0.2 });
  const second = analyzeSpace(input, { diameter: 0.3, cellSize: 0.2 });
  assert.equal(first.minimalRemovalCount, 1);
  assert.deepEqual(first.proposal.removedIds, ['alpha']);
  assert.deepEqual(first, second);
});

test('results are stable for deeply frozen scenes and expose no shared input points', () => {
  const input = deepFreeze(scene({
    start: { x: 1.03, y: 0.83 },
    goal: { x: 2.97, y: 3.13 }
  }));
  const result = analyzeSpace(input, { diameter: 0.3, cellSize: 0.2 });
  assert.notStrictEqual(result.proposal.path[0], input.start);
  assert.notStrictEqual(result.proposal.path.at(-1), input.goal);
  assert.notStrictEqual(result.proposal.path[0], result.original.path[0]);
  result.proposal.path[0].x = -10;
  assert.deepEqual(result.original.path[0], input.start);
  assert.deepEqual(input.start, { x: 1.03, y: 0.83 });
});

test('invalid dimensions, object counts and excessive grid budgets reject before searching', () => {
  expectIssue(() => analyzeSpace(scene({
    room: { width: 20, height: 20 },
    start: { x: 1, y: 1 },
    goal: { x: 19, y: 19 }
  }), { cellSize: 0.05 }), 'GRID_BUDGET_EXCEEDED', 'cellSize');
  const large = analyzeSpace(scene({
    room: { width: 20, height: 20 },
    start: { x: 1, y: 1 },
    goal: { x: 19, y: 1 },
    objects: Array.from({ length: 8 }, (_unused, index) => rectangle({
      id: `movable-${index}`, x: 2 + index, y: 10, width: 0.2, height: 0.2, movable: true
    }))
  }), { cellSize: 0.1 });
  expectIssue(() => analyzeSpace(scene({
    objects: Array.from({ length: 9 }, (_unused, index) => rectangle({
      id: `movable-${index}`, x: 0.5 + index * 0.3, y: 2, width: 0.2, height: 0.2, movable: true
    }))
  })), 'INVALID_INPUT', 'scene.objects');
  assert.equal(large.nodeCount, 40_401);
  assert.equal(large.status, 'open');
  assert.equal(large.subsetsEvaluated, 1);
  expectIssue(() => analyzeSpace(scene(), { cellSize: 0.01 }), 'INVALID_INPUT', 'cellSize');
});

test('segments are symmetric, handle degenerate paths, edge contact and interior endpoints exactly', () => {
  const object = rectangle({ x: 2, y: 2, width: 2, height: 2 });
  for (const [start, end, expected] of [
    [{ x: 0, y: 0 }, { x: 4, y: 0 }, 1],
    [{ x: 0, y: 1 }, { x: 4, y: 1 }, 0],
    [{ x: 2, y: 2 }, { x: 4, y: 4 }, 0],
    [{ x: 0, y: 0 }, { x: 0, y: 0 }, Math.SQRT2],
    [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, Math.SQRT1_2]
  ]) {
    assert.ok(Math.abs(segmentRectangleDistance(start, end, object) - expected) < 1e-12);
    assert.ok(Math.abs(segmentRectangleDistance(end, start, object) - expected) < 1e-12);
  }
  expectIssue(() => segmentRectangleDistance({ x: NaN, y: 1 }, { x: 0, y: 0 }, object),
    'INVALID_INPUT', 'start.x');
});

test('a thin fixed wall cannot be crossed between otherwise clear lattice nodes', () => {
  const input = scene({
    start: { x: 0.8, y: 2 },
    goal: { x: 3.2, y: 2 },
    objects: [rectangle({ x: 1.8, y: 2, width: 0.000001, height: 4 })]
  });
  const object = input.objects[0];
  assert.ok(segmentRectangleDistance({ x: 1.6, y: 2 }, { x: 1.6, y: 2 }, object) > 0.15);
  assert.ok(segmentRectangleDistance({ x: 2, y: 2 }, { x: 2, y: 2 }, object) > 0.15);
  const result = analyzeSpace(input, { diameter: 0.3, cellSize: 0.4 });
  assert.equal(result.status, 'unresolved');
});

test('corner cutting is excluded from both direct edges and reconstructed routes', () => {
  const input = scene({
    start: { x: 1.3, y: 0.9 },
    goal: { x: 1.4, y: 1 },
    objects: [rectangle({ x: 1.05, y: 1.25, width: 0.4, height: 0.4 })]
  });
  const result = analyzeSpace(input, { diameter: 0.3 });
  assert.equal(result.status, 'open');
  assert.ok(result.original.length > Math.hypot(0.1, 0.1) + 1e-6);
  assertWitness(input, result.original, 0.3);
});

test('A* agrees with independent Dijkstra on all endpoint connectors and weighted neighbors', () => {
  for (const object of [
    rectangle({ x: 1, y: 1, width: 0.2, height: 0.6 }),
    rectangle({ x: 1.1, y: 0.9, width: 0.6, height: 0.2 })
  ]) {
    const input = scene({
      room: { width: 2, height: 2 },
      start: { x: 0.33, y: 0.47 },
      goal: { x: 1.72, y: 1.61 },
      objects: [object]
    });
    const result = analyzeSpace(input, { diameter: 0.3, cellSize: 0.4 });
    const expected = referenceShortestLength(input, 0.3, 0.4);
    assert.notEqual(expected, null);
    assert.ok(Math.abs(result.original.length - expected) < 1e-12);
    assertWitness(input, result.original, 0.3);
  }
});

test('same-count repairs choose geometric length before lexicographic IDs', () => {
  const input = scene({
    start: { x: 3, y: 0.5 },
    goal: { x: 3, y: 3.5 },
    objects: [
      rectangle({ id: 'alpha', x: 1, y: 2, width: 2, height: 1.6, movable: true }),
      rectangle({ id: 'zeta', x: 3, y: 2, width: 2, height: 1.6, movable: true })
    ]
  });
  const result = analyzeSpace(input, { diameter: 0.3, cellSize: 0.2 });
  assert.equal(result.minimalRemovalCount, 1);
  assert.equal(result.subsetsEvaluated, 3);
  assert.deepEqual(result.proposal.removedIds, ['zeta']);
  assert.equal(result.proposal.length, 3);
  assertWitness(input, result.proposal, 0.3, ['zeta']);
  assert.deepEqual(analyzeSpace({ ...input, objects: [...input.objects].reverse() },
    { diameter: 0.3, cellSize: 0.2 }), result);
});

test('all 256 subsets remain supported with fourteen overlapping or sequential objects', () => {
  const input = scene({
    start: { x: 2, y: 0.5 },
    goal: { x: 2, y: 3.5 },
    objects: [
      ...Array.from({ length: 6 }, (_unused, index) => rectangle({
        id: `fixed-${index}`, x: 0.1, y: 0.2, width: 0.2, height: 0.2
      })),
      ...Array.from({ length: 8 }, (_unused, index) => rectangle({
        id: `movable-${index}`, x: 2, y: 1 + index * 0.25, width: 4, height: 0.02, movable: true
      }))
    ]
  });
  assert.deepEqual(validateScene(input), []);
  const result = analyzeSpace(input, { diameter: 0.3, cellSize: 0.2 });
  assert.equal(result.status, 'repairable');
  assert.equal(result.minimalRemovalCount, 8);
  assert.equal(result.subsetsEvaluated, 256);
  assertWitness(input, result.proposal, 0.3, result.proposal.removedIds);
});

test('an endpoint inside an obstacle requires its removal and never bypasses a fixed object', () => {
  const input = scene({
    start: { x: 2, y: 2 },
    goal: { x: 3.5, y: 2 },
    objects: [rectangle({ movable: true })]
  });
  assert.deepEqual(validateScene(input), []);
  const repaired = analyzeSpace(input, { diameter: 0.3 });
  assert.equal(repaired.minimalRemovalCount, 1);
  assertWitness(input, repaired.proposal, 0.3, ['blocker']);
  const fixed = analyzeSpace({ ...input, objects: [rectangle()] }, { diameter: 0.3 });
  assert.equal(fixed.status, 'unresolved');
  assert.equal(fixed.original.clearance, null);
});

test('room boundaries apply to arbitrary endpoints, including zero-length routes', () => {
  const blocked = analyzeSpace(scene({ start: { x: 0.05, y: 2 } }), { diameter: 0.3 });
  assert.equal(blocked.status, 'unresolved');
  const stationary = scene({ start: { x: 0.15, y: 2 }, goal: { x: 0.15, y: 2 } });
  const result = analyzeSpace(stationary, { diameter: 0.3 });
  assert.equal(result.status, 'open');
  assert.equal(result.original.length, 0);
  assert.equal(result.original.clearance, 0.15);
  assert.deepEqual(result.original.path, [stationary.start]);
  const closeEndpoints = scene({ start: { x: 1, y: 1 }, goal: { x: 1 + 1e-13, y: 1 } });
  const short = analyzeSpace(closeEndpoints, { diameter: 0.3 });
  assert.deepEqual(short.original.path, [closeEndpoints.start, closeEndpoints.goal]);
  assertWitness(closeEndpoints, short.original, 0.3);
});

test('pathClearance includes whole segments, zero-length segments, boundaries and only valid removals', () => {
  const input = scene({ objects: [rectangle({ movable: true })] });
  const path = [{ x: 1, y: 2 }, { x: 3, y: 2 }];
  assert.equal(pathClearance(input, path), 0);
  assert.equal(pathClearance(input, path, { removedIds: ['blocker'] }), 1);
  assert.equal(pathClearance(scene(), [{ x: 0.2, y: 1 }, { x: 3.8, y: 1 }]), 0.2);
  assert.equal(pathClearance(scene(), [{ x: -1, y: 1 }]), 0);
  assert.equal(pathClearance(input, [{ x: 2, y: 2 }]), 0);
  expectIssue(() => pathClearance(input, []), 'INVALID_INPUT', 'path');
  expectIssue(() => pathClearance(null, path), 'INVALID_INPUT', 'scene');
  expectIssue(() => pathClearance(input, path, { removedIds: null }), 'INVALID_INPUT', 'removedIds');
  expectIssue(() => pathClearance(input, path, { removedIds: ['unknown'] }), 'INVALID_INPUT', 'removedIds[0]');
  expectIssue(() => pathClearance(input, path, { removedIds: ['blocker', 'blocker'] }),
    'INVALID_INPUT', 'removedIds[1]');
  expectIssue(() => pathClearance(scene({ objects: [rectangle()] }), path, { removedIds: ['blocker'] }),
    'INVALID_INPUT', 'removedIds[0]');
});

test('the complete scene and options are validated even when a direct route would be trivial', () => {
  for (const [input, path] of [
    [null, 'scene'],
    [scene({ schemaVersion: 2 }), 'scene.schemaVersion'],
    [scene({ objects: [rectangle({ id: '__proto__' })] }), 'scene.objects[0].id'],
    [scene({ objects: [rectangle(), rectangle()] }), 'scene.objects[1].id'],
    [scene({ objects: [rectangle({ width: 0 })] }), 'scene.objects[0].width'],
    [scene({ objects: [rectangle({ x: 0 })] }), 'scene.objects[0]'],
    [scene({ objects: [rectangle({ movable: 1 })] }), 'scene.objects[0].movable'],
    [scene({ objects: Array.from({ length: 15 }, (_unused, index) => rectangle({ id: `fixed-${index}` })) }),
      'scene.objects']
  ]) {
    const before = structuredClone(input);
    expectIssue(() => analyzeSpace(input), 'INVALID_INPUT', path);
    assert.deepEqual(input, before);
    assert.ok(validateScene(input).every((issue) => Object.keys(issue).sort().join(',') === 'message,path'));
  }
  expectIssue(() => analyzeSpace(scene(), null), 'INVALID_INPUT', 'options');
  for (const diameter of [NaN, Infinity, '0.85', null, 0.299, 1.801]) {
    expectIssue(() => analyzeSpace(scene(), { diameter }), 'INVALID_INPUT', 'diameter');
  }
  for (const cellSize of [NaN, Infinity, '0.1', null, 0.049, 0.401]) {
    expectIssue(() => analyzeSpace(scene(), { cellSize }), 'INVALID_INPUT', 'cellSize');
  }
});

test('nonmultiple room boundaries are included and exactly 45000 grid nodes remain allowed', () => {
  const irregular = analyzeSpace(scene({ room: { width: 4.05, height: 4.05 } }));
  assert.equal(irregular.cellSize, 0.1);
  assert.equal(irregular.diameter, 0.85);
  assert.equal(irregular.nodeCount, 42 * 42);
  const maximum = analyzeSpace(scene({ room: { width: 19.92, height: 14.32 } }), { cellSize: 0.08 });
  assert.equal(maximum.nodeCount, 45_000);
  assert.equal(maximum.status, 'open');
});
