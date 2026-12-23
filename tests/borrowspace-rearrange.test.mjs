import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSpace, pathClearance, segmentRectangleDistance, validateScene } from '../public/borrowspace/engine.mjs';
import { rearrangeSpace, translationIsClear } from '../public/borrowspace/rearrange.mjs';

function scene(overrides = {}) {
  const obstacles = [3.4, 6.6].flatMap((x, index) => [
    { id: 'wall-' + index + '-upper', label: '隔墙 ' + (index + 1) + ' · 上', x, y: 1.25, width: 0.2, height: 2.5, movable: false },
    { id: 'wall-' + index + '-lower', label: '隔墙 ' + (index + 1) + ' · 下', x, y: 5.15, width: 0.2, height: 2.5, movable: false },
    { id: 'cart-' + index, label: '小推车 ' + (index + 1), x, y: 2.9, width: 0.7, height: 0.7, movable: true }
  ]);
  return {
    schemaVersion: 1,
    title: '两道门槛',
    room: { width: 10, height: 6.4 },
    start: { x: 0.75, y: 3.2 },
    goal: { x: 9.25, y: 3.2 },
    objects: obstacles,
    ...overrides
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function segmentIntersectsRectangle(start, end, rectangle) {
  let entry = 0;
  let exit = 1;
  for (const [axis, minimum, maximum] of [
    ['x', rectangle.left, rectangle.right],
    ['y', rectangle.top, rectangle.bottom]
  ]) {
    const delta = end[axis] - start[axis];
    if (delta === 0) {
      if (start[axis] < minimum || start[axis] > maximum) return false;
      continue;
    }
    const first = (minimum - start[axis]) / delta;
    const second = (maximum - start[axis]) / delta;
    entry = Math.max(entry, Math.min(first, second));
    exit = Math.min(exit, Math.max(first, second));
    if (entry > exit) return false;
  }
  return true;
}

function assertStepSweepsClear(input, step) {
  const mover = input.objects.find((object) => object.id === step.id);
  for (const point of step.path) {
    assert.ok(point.x >= mover.width / 2 - 1e-9);
    assert.ok(point.x <= input.room.width - mover.width / 2 + 1e-9);
    assert.ok(point.y >= mover.height / 2 - 1e-9);
    assert.ok(point.y <= input.room.height - mover.height / 2 + 1e-9);
  }
  for (let index = 1; index < step.path.length; index += 1) {
    const start = step.path[index - 1];
    const end = step.path[index];
    for (const obstacle of input.objects) {
      if (obstacle.id === step.id) continue;
      const contactTolerance = 1e-9;
      const rectangle = {
        left: obstacle.x - (obstacle.width + mover.width) / 2 + contactTolerance,
        right: obstacle.x + (obstacle.width + mover.width) / 2 - contactTolerance,
        top: obstacle.y - (obstacle.height + mover.height) / 2 + contactTolerance,
        bottom: obstacle.y + (obstacle.height + mover.height) / 2 - contactTolerance
      };
      assert.equal(segmentIntersectsRectangle(start, end, rectangle), false,
        step.id + ' crosses ' + obstacle.id + ' during the swept move');
    }
  }
}

const pairScene = scene();
const pairAnalysis = analyzeSpace(pairScene, { diameter: 0.85, cellSize: 0.1 });
const pairResult = rearrangeSpace(pairScene, {
  diameter: 0.85, cellSize: 0.1, placementStep: 0.1, analysis: pairAnalysis
});

test('two successive openings require moving both carts and leave a positive human route', () => {
  assert.equal(pairResult.status, 'rearranged');
  assert.equal(pairResult.steps.length, 2);
  assert.deepEqual(new Set(pairResult.steps.map((step) => step.id)), new Set(['cart-0', 'cart-1']));
  assert.equal(pairResult.route.found, true);
  assert.deepEqual(pairResult.route.path[0], pairResult.scene.start);
  assert.deepEqual(pairResult.route.path.at(-1), pairResult.scene.goal);
  assert.ok(pathClearance(pairResult.scene, pairResult.route.path) + 1e-9 >= 0.85 / 2);
});

test('each planned movement clears the exact swept rectangle against every current obstacle', () => {
  const current = structuredClone(pairScene);
  for (const step of pairResult.steps) {
    const object = current.objects.find((item) => item.id === step.id);
    assert.ok(object?.movable);
    assert.deepEqual({ x: object.x, y: object.y }, step.from);
    assert.deepEqual(step.path[0], step.from);
    assert.deepEqual(step.path.at(-1), step.to);
    assert.notDeepEqual(step.from, step.to);
    assertStepSweepsClear(current, step);
    assert.equal(translationIsClear(current, step.id, step.path), true);
    object.x = step.to.x;
    object.y = step.to.y;
  }
  assert.deepEqual(current, pairResult.scene);
});

test('rearrangement preserves object identity, dimensions, labels, fixed geometry, and endpoints', () => {
  assert.deepEqual(validateScene(pairResult.scene), []);
  assert.deepEqual(pairResult.scene.room, pairScene.room);
  assert.deepEqual(pairResult.scene.start, pairScene.start);
  assert.deepEqual(pairResult.scene.goal, pairScene.goal);
  assert.equal(pairResult.scene.title, pairScene.title);
  for (const original of pairScene.objects) {
    const arranged = pairResult.scene.objects.find((object) => object.id === original.id);
    assert.ok(arranged);
    for (const key of ['label', 'width', 'height', 'movable']) assert.equal(arranged[key], original[key]);
    if (!original.movable) assert.deepEqual(arranged, original);
  }
});

test('valid frozen input stays unchanged and successful output does not alias it', () => {
  const input = deepFreeze(scene({
    title: '小型不变性场景',
    room: { width: 4, height: 4 },
    start: { x: 0.5, y: 0.5 },
    goal: { x: 3.5, y: 3.5 },
    objects: []
  }));
  const before = structuredClone(input);
  const result = rearrangeSpace(input, { diameter: 0.3, cellSize: 0.2, placementStep: 0.2 });
  assert.equal(result.status, 'already-open');
  assert.deepEqual(input, before);
  assert.notStrictEqual(result.scene, input);
  assert.notStrictEqual(result.scene.room, input.room);
  assert.notStrictEqual(result.scene.start, input.start);
  assert.notStrictEqual(result.route.path[0], input.start);
  result.scene.start.x = -1;
  assert.deepEqual(input.start, before.start);
});

test('an already-open scene returns its existing route without rearrangement steps', () => {
  const input = scene({
    title: '留有直路',
    room: { width: 5, height: 4 },
    start: { x: 0.75, y: 1 },
    goal: { x: 4.25, y: 3 },
    objects: []
  });
  const result = rearrangeSpace(input);
  assert.equal(result.status, 'already-open');
  assert.deepEqual(result.steps, []);
  assert.equal(result.route.found, true);
  assert.deepEqual(result.route.path[0], input.start);
  assert.deepEqual(result.route.path.at(-1), input.goal);
  assert.ok(pathClearance(result.scene, result.route.path) + 1e-9 >= 0.85 / 2);
});

test('a fixed full-height barrier with no movable objects remains not-found', () => {
  const input = scene({
    objects: [{ id: 'partition', label: '固定隔墙', x: 5, y: 3.2, width: 0.2, height: 6.4, movable: false }]
  });
  const result = rearrangeSpace(input, { cellSize: 0.2 });
  assert.equal(result.status, 'not-found');
  assert.equal(result.route, null);
  assert.equal(result.scene, null);
  assert.deepEqual(result.steps, []);
});

test('a thin obstacle blocks swept movement and fixed or missing objects are rejected', () => {
  const input = scene({
    objects: [
      { id: 'thin-wall', label: '窄固定障碍', x: 2, y: 2, width: 0.02, height: 2, movable: false },
      { id: 'cart', label: '推车', x: 1, y: 2, width: 0.2, height: 0.2, movable: true }
    ]
  });
  const cart = input.objects.find((object) => object.id === 'cart');
  const wall = input.objects.find((object) => object.id === 'thin-wall');
  const start = { x: 1, y: 2 };
  const end = { x: 3, y: 2 };
  assert.ok(segmentRectangleDistance(start, start, wall) > cart.width / 2);
  assert.ok(segmentRectangleDistance(end, end, wall) > cart.width / 2);
  assert.equal(translationIsClear(input, 'cart', [start, end]), false);
  for (const objectId of ['thin-wall', 'missing']) {
    assert.throws(() => translationIsClear(input, objectId, [{ x: 1, y: 1 }, { x: 3, y: 3 }]),
      (error) => error.code === 'INVALID_INPUT');
  }
});

test('overlapping movable starting footprints report unsupported without partial output', () => {
  const input = scene({
    room: { width: 6, height: 4 },
    start: { x: 0.75, y: 2 },
    goal: { x: 5.25, y: 2 },
    objects: [
      { id: 'cart-a', label: '甲车', x: 2.2, y: 2, width: 0.8, height: 0.8, movable: true },
      { id: 'cart-b', label: '乙车', x: 2.8, y: 2, width: 0.8, height: 0.8, movable: true }
    ]
  });
  const result = rearrangeSpace(input, { cellSize: 0.2 });
  assert.equal(result.status, 'unsupported');
  assert.equal(result.scene, null);
  assert.equal(result.route, null);
  assert.deepEqual(result.steps, []);
});

test('invalid sampling, diameter, and placement values throw INVALID_INPUT', () => {
  for (const options of [
    { diameter: NaN },
    { diameter: 2 },
    { cellSize: 0 },
    { placementStep: 0 }
  ]) {
    assert.throws(() => rearrangeSpace(scene(), options), (error) => error.code === 'INVALID_INPUT');
  }
});
