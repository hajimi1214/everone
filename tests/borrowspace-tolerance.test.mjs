import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSpace, segmentRectangleDistance } from '../public/borrowspace/engine.mjs';
import { analyzeEdgeUncertainty } from '../public/borrowspace/robustness.mjs';

function scene(overrides = {}) {
  return {
    schemaVersion: 1, title: '边线偏差测试', room: { width: 4, height: 4 },
    start: { x: 0.75, y: 2 }, goal: { x: 3.25, y: 2 }, objects: [],
    ...overrides
  };
}

function pairScene() {
  return scene({
    room: { width: 10, height: 6.4 },
    start: { x: 0.75, y: 3.2 }, goal: { x: 9.25, y: 3.2 },
    objects: [3.4, 6.6].flatMap((x, index) => [
      { id: `wall-${index}-upper`, label: '上隔墙', x, y: 1.25, width: 0.2, height: 2.5, movable: false },
      { id: `wall-${index}-lower`, label: '下隔墙', x, y: 5.15, width: 0.2, height: 2.5, movable: false },
      { id: `cart-${index}`, label: '推车', x, y: 2.9, width: 0.7, height: 0.7, movable: true }
    ])
  });
}

function gateScene() {
  return scene({
    objects: [{ id: 'cart-A_7', label: '长推车', x: 2, y: 2, width: 0.25, height: 2.75, movable: true }]
  });
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function assertEnvelopeRoute(input, route, diameter, tolerance, removedIds = []) {
  assert.equal(route.found, true);
  assert.deepEqual(route.path[0], input.start, 'route must start at the exact original endpoint');
  assert.deepEqual(route.path.at(-1), input.goal, 'route must end at the exact original endpoint');
  let clearance = Infinity;
  let length = 0;
  for (let index = 0; index < route.path.length; index += 1) {
    const first = route.path[index];
    const second = route.path[Math.min(index + 1, route.path.length - 1)];
    clearance = Math.min(clearance, first.x - tolerance, first.y - tolerance,
      input.room.width - tolerance - first.x, input.room.height - tolerance - first.y);
    for (const object of input.objects.filter((item) => !removedIds.includes(item.id))) {
      const left = Math.max(tolerance, object.x - object.width / 2 - tolerance);
      const right = Math.min(input.room.width - tolerance, object.x + object.width / 2 + tolerance);
      const top = Math.max(tolerance, object.y - object.height / 2 - tolerance);
      const bottom = Math.min(input.room.height - tolerance, object.y + object.height / 2 + tolerance);
      if (right <= left || bottom <= top) continue;
      clearance = Math.min(clearance, segmentRectangleDistance(first, second, {
        x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: bottom - top
      }));
    }
    length += Math.hypot(second.x - first.x, second.y - first.y);
  }
  assert.ok(clearance + 1e-9 >= diameter / 2, 'whole route must clear the uncertainty envelope');
  assert.ok(Math.abs(route.clearance - clearance) < 1e-9, 'clearance must describe the conservative envelope');
  assert.ok(Math.abs(route.length - length) < 1e-9, 'length must match the returned world-coordinate path');
}

test('TOL01: an empty room returns a stable positive route in original coordinates', () => {
  const input = scene();
  const result = analyzeEdgeUncertainty(input);
  assert.deepEqual([result.status, result.edgeTolerance, result.nominal.removalCount, result.robust.removalCount],
    ['stable', 0.05, 0, 0]);
  assertEnvelopeRoute(input, result.nominal.route, 0.85, 0);
  assertEnvelopeRoute(input, result.robust.route, 0.85, 0.05);
  assert.deepEqual(result.robust.route.removedIds, []);
  assert.equal(typeof result.explanation, 'string');
  assert.ok(result.explanation.length > 0 && result.limitations.length > 0);
});

test('TOL02: the default scene retains two removals through 27.5 cm but not at 30 cm', () => {
  const input = pairScene();
  for (const edgeTolerance of [0, 0.05, 0.275, 0.3]) {
    const result = analyzeEdgeUncertainty(input, { edgeTolerance });
    assert.equal(result.nominal.removalCount, 2);
    if (edgeTolerance === 0.3) {
      assert.deepEqual([result.status, result.robust], ['grid-not-found', { removalCount: null, route: null }]);
    } else {
      assert.deepEqual([result.status, result.robust.removalCount, result.robust.route.removedIds],
        ['stable', 2, ['cart-0', 'cart-1']], `edgeTolerance=${edgeTolerance}`);
      assertEnvelopeRoute(input, result.robust.route, 0.85, edgeTolerance, result.robust.route.removedIds);
    }
  }
});

test('TOL03: independent obstacle and room edge offsets can require an extra removal', () => {
  const input = gateScene();
  const result = analyzeEdgeUncertainty(input, { diameter: 0.5, cellSize: 0.125, edgeTolerance: 0.125 });
  assert.deepEqual([result.status, result.nominal.removalCount, result.robust.removalCount],
    ['extra-removals', 0, 1]);
  assert.deepEqual(result.robust.route.removedIds, ['cart-A_7']);
  assertEnvelopeRoute(input, result.nominal.route, 0.5, 0);
  assertEnvelopeRoute(input, result.robust.route, 0.5, 0.125, result.robust.route.removedIds);
});

test('TOL04: frozen scenes and cached analyses stay detached from both output routes', () => {
  const input = deepFreeze(gateScene());
  const options = deepFreeze({
    diameter: 0.5, cellSize: 0.125, edgeTolerance: 0.125,
    analysis: analyzeSpace(input, { diameter: 0.5, cellSize: 0.125 })
  });
  const before = structuredClone({ input, options });
  const result = analyzeEdgeUncertainty(input, options);
  const repeat = analyzeEdgeUncertainty(input, options);
  const expected = structuredClone(repeat);
  assert.deepEqual(result, repeat);
  result.nominal.route.path[0].x = -100;
  assert.deepEqual(result.robust.route.path[0], input.start);
  result.robust.route.path.at(-1).y = -100;
  result.robust.route.removedIds.push('changed');
  assert.deepEqual({ input, options }, before);
  assert.deepEqual(repeat, expected);
});

test('TOL05: an unremovable baseline barrier returns no-baseline-route and no witnesses', () => {
  const result = analyzeEdgeUncertainty(scene({
    objects: [{ id: 'fixed-wall', label: '固定隔墙', x: 2, y: 2, width: 0.25, height: 4, movable: false }]
  }));
  assert.deepEqual([result.status, result.nominal, result.robust], ['no-baseline-route',
    { removalCount: null, route: null }, { removalCount: null, route: null }]);
});

test('TOL06: complete input validation rejects invalid options and accepts tolerance limits', () => {
  for (const [options, path] of [
    [null, 'options'], [[], 'options'],
    ...[-0.0001, 0.5001, NaN, Infinity, '0.05', null].map((edgeTolerance) => [{ edgeTolerance }, 'edgeTolerance']),
    ...[0, 1.801, NaN, '0.85'].map((diameter) => [{ diameter }, 'diameter']),
    ...[0, 0.401, Infinity, '0.1'].map((cellSize) => [{ cellSize }, 'cellSize'])
  ]) {
    assert.throws(() => analyzeEdgeUncertainty(scene(), options),
      (error) => error.code === 'INVALID_INPUT' && error.issues.some((issue) => issue.path === path),
      `${path}: ${String(options?.[path] ?? options)}`);
  }
  assert.throws(() => analyzeEdgeUncertainty(null), { code: 'INVALID_INPUT' });
  for (const edgeTolerance of [0, 0.5]) {
    const result = analyzeEdgeUncertainty(scene(), { diameter: 0.3, edgeTolerance });
    assert.deepEqual([result.status, result.edgeTolerance], ['stable', edgeTolerance]);
  }
});

test('TOL07: wall-edge clipping preserves IDs and uses the translated rectangle dimensions', () => {
  const input = scene({
    room: { width: 6, height: 4 }, start: { x: 1, y: 2.5 }, goal: { x: 5, y: 2.5 },
    objects: [
      { id: 'upper-wall', label: '上墙', x: 3, y: 1, width: 0.4, height: 2, movable: false },
      { id: 'lower-wall', label: '下墙', x: 3, y: 3.5, width: 0.6, height: 1, movable: false },
      { id: 'cart-ID_42', label: '门口推车', x: 3, y: 2.5, width: 0.5, height: 0.5, movable: true }
    ]
  });
  const envelope = scene({
    room: { width: 5.5, height: 3.5 }, start: { x: 0.75, y: 2.25 }, goal: { x: 4.75, y: 2.25 },
    objects: [
      { ...input.objects[0], x: 2.75, y: 1, width: 0.9, height: 2 },
      { ...input.objects[1], x: 2.75, y: 3, width: 1.1, height: 1 },
      { ...input.objects[2], x: 2.75, y: 2.25, width: 1, height: 1 }
    ]
  });
  const reference = analyzeSpace(envelope, { diameter: 0.5, cellSize: 0.25 });
  const result = analyzeEdgeUncertainty(input, { diameter: 0.5, cellSize: 0.25, edgeTolerance: 0.25 });
  assert.deepEqual([result.status, result.robust.removalCount, result.robust.route.removedIds],
    ['stable', 1, ['cart-ID_42']]);
  assert.equal(result.robust.removalCount, reference.minimalRemovalCount);
  assert.deepEqual(result.robust.route.path, reference.proposal.path.map((point) => ({
    x: point.x + 0.25, y: point.y + 0.25
  })));
  assertEnvelopeRoute(input, result.robust.route, 0.5, 0.25, ['cart-ID_42']);
});

test('TOL08: only model limits are unsupported; an excluded exact endpoint is grid-not-found', () => {
  for (const [input, options, expected] of [
    [scene({ room: { width: 2, height: 4 }, goal: { x: 1.25, y: 2 } }),
      { edgeTolerance: 0.001 }, 'unsupported'],
    [scene({ room: { width: 2.25, height: 4 }, start: { x: 0.625, y: 2 }, goal: { x: 1.625, y: 2 } }),
      { edgeTolerance: 0.125 }, 'stable'],
    [scene({ room: { width: 20, height: 20 }, start: { x: 1, y: 1 }, goal: { x: 19, y: 19 } }),
      { cellSize: 0.05 }, 'unsupported'],
    [scene({ start: { x: 0.25, y: 2 } }),
      { diameter: 0.3, edgeTolerance: 0.5 }, 'grid-not-found']
  ]) {
    const result = analyzeEdgeUncertainty(input, options);
    assert.equal(result.status, expected, `${input.room.width} m room; ${JSON.stringify(options)}`);
    if (expected !== 'stable') assert.deepEqual(result.robust, { removalCount: null, route: null });
  }
});
