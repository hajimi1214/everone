import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_SCENE, FRAME_COLUMNS, FRAME_TIME_BASIS,
  createScene, validateScene, describeScene, evaluateScene, playbackTime, recordFrame
} from '../public/borrowedcause/engine.mjs';

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected);
}

function discById(pair, id) {
  return pair.discs.find(disc => disc.id === id);
}

function oracleAt(path, timeMs) {
  const piece = path.segments.find(entry => timeMs >= entry.startMs && timeMs <= entry.endMs);
  const fraction = (timeMs - piece.startMs) / (piece.endMs - piece.startMs);
  return {
    x: piece.from.x * (1 - fraction) + piece.to.x * fraction,
    y: piece.from.y * (1 - fraction) + piece.to.y * fraction
  };
}

function oracleMinimum(pair) {
  const firstPath = pair.paths[0];
  const secondPath = pair.paths[1];
  let best = { distance: Infinity, timeMs: null };
  for (const first of firstPath.segments) {
    for (const second of secondPath.segments) {
      const startMs = Math.max(first.startMs, second.startMs);
      const endMs = Math.min(first.endMs, second.endMs);
      if (startMs > endMs) continue;
      const firstPosition = oracleAt(firstPath, startMs);
      const secondPosition = oracleAt(secondPath, startMs);
      const offsetX = firstPosition.x - secondPosition.x;
      const offsetY = firstPosition.y - secondPosition.y;
      const velocityX = (first.to.x - first.from.x) / (first.endMs - first.startMs)
        - (second.to.x - second.from.x) / (second.endMs - second.startMs);
      const velocityY = (first.to.y - first.from.y) / (first.endMs - first.startMs)
        - (second.to.y - second.from.y) / (second.endMs - second.startMs);
      const quadratic = velocityX ** 2 + velocityY ** 2;
      const linear = 2 * (offsetX * velocityX + offsetY * velocityY);
      const candidates = [0, endMs - startMs];
      if (quadratic > 0) candidates.push(Math.max(0, Math.min(endMs - startMs, -linear / (2 * quadratic))));
      for (const elapsed of candidates) {
        const distance = Math.hypot(offsetX + velocityX * elapsed, offsetY + velocityY * elapsed);
        if (distance < best.distance) best = { distance, timeMs: startMs + elapsed };
      }
    }
  }
  return best;
}

test('default target is full overlap with A stopping and B departing in fixed B-then-A paint order', () => {
  const scene = createScene();
  assert.deepEqual(scene, DEFAULT_SCENE);
  assert.equal(scene.targetEventMs, 1200);
  assert.equal(scene.durationMs, 2400);
  const before = evaluateScene(scene, 1199.25).target;
  const event = evaluateScene(scene, 1200).target;
  const after = evaluateScene(scene, 1200.75).target;
  assert.deepEqual(event.drawOrder, ['B', 'A']);
  assert.deepEqual(event.discs.map(disc => disc.id), ['B', 'A']);
  for (const disc of event.discs) assert.deepEqual([disc.x, disc.y, disc.radius], [480, 184, 24]);
  assert.equal(discById(before, 'A').vx, 240);
  assert.equal(discById(before, 'B').vx, 0);
  assert.equal(discById(event, 'A').vx, 0);
  assert.equal(discById(event, 'B').vx, 240);
  assert.ok(discById(after, 'B').x > discById(after, 'A').x);
  assert.equal(evaluateScene(scene, 499.9).target.phase, 'waiting');
  assert.equal(evaluateScene(scene, 500).target.phase, 'approach');
  assert.equal(event.phase, 'depart');
  assert.equal(evaluateScene(scene, 1900).target.phase, 'finished');
});

test('all conditions have identical continuous target paths and bit-identical target frames', () => {
  const scenes = [
    createScene(), createScene({ context: 'launch' }),
    createScene({ context: 'launch', delayMs: -200 }),
    createScene({ context: 'launch', delayMs: -300 }),
    createScene({ context: 'launch', delayMs: 137.625 }),
    createScene({ context: 'launch', delayMs: 300 })
  ];
  const description = describeScene(scenes[0]);
  for (const scene of scenes) assert.deepEqual(describeScene(scene).target, description.target);
  const times = [0, 7.13, 184.721, 499.9999, 500, 1012.341, 1199.9999, 1200, 1200.0001, 1900, 2399.481, 2400];
  for (const timeMs of times) {
    const expected = evaluateScene(scenes[0], timeMs).target;
    for (const scene of scenes) assert.deepEqual(evaluateScene(scene, timeMs).target, expected);
  }
  assert.equal(describeScene(scenes[0]).context, null);
  assert.equal(describeScene(scenes[0]).contextEventMs, null);
  assert.equal(describeScene(scenes[1]).hasSynchronousLowerCollision, true);
  assert.equal(describeScene(scenes[2]).contextEventMs, 1000);
  assert.equal(describeScene(scenes[2]).hasSynchronousLowerCollision, false);
  assert.equal(evaluateScene(scenes[0], 1200).hasSynchronousLowerCollision, false);
  assert.equal(evaluateScene(scenes[1], 1200).hasSynchronousLowerCollision, true);
  assert.equal(evaluateScene(scenes[2], 1200).hasSynchronousLowerCollision, false);
});

test('independent continuous quadratic oracle proves complete overlap and unique lower tangency, including shifted events', () => {
  for (const radius of [16, 24, 27.125, 32]) {
    for (const speed of [160, 237.625, 400]) {
      for (const delayMs of [-300, -200, -100, -50, 0, 131.375, 300]) {
        const scene = createScene({ context: 'launch', radius, speed, delayMs });
        const description = describeScene(scene);
        const target = oracleMinimum(description.target);
        const lower = oracleMinimum(description.context);
        close(target.distance, 0);
        close(target.timeMs, 1200);
        close(lower.distance, 2 * radius);
        close(lower.timeMs, 1200 + delayMs);
        close(description.context.minimumCenterDistance, lower.distance);
        close(description.context.minimumAtMs, lower.timeMs);
        close(description.context.signedEdgeGapAtMinimum, 0);
        for (const timeMs of [0, 213.491, 751.792, 1200, 1421.315, 2400]) {
          const frame = evaluateScene(scene, timeMs);
          for (const [key, pair] of [['target', description.target], ['context', description.context]]) {
            for (const path of pair.paths) {
              const reference = oracleAt(path, timeMs);
              const rendered = discById(frame[key], path.id);
              close(rendered.x, reference.x);
              close(rendered.y, reference.y);
            }
          }
        }
        const atTarget = evaluateScene(scene, 1200);
        const lowerDistance = Math.abs(discById(atTarget.context, 'B').x - discById(atTarget.context, 'A').x);
        close(lowerDistance - 2 * radius, speed * Math.abs(delayMs) / 1000);
        assert.equal(description.hasSynchronousLowerCollision, delayMs === 0);
        if (delayMs !== 0) assert.ok(lowerDistance > 2 * radius);
      }
    }
  }
});

test('continuous paths are joined, stay in the stage, and have one diameter of blank space between rows', () => {
  for (const radius of [16, 32]) {
    for (const delayMs of [-300, 300]) {
      const scene = createScene({ context: 'launch', radius, speed: 400, delayMs });
      const description = describeScene(scene);
      assert.equal(description.rowCenterDistance, 4 * radius);
      assert.equal(description.blankGap, 2 * radius);
      for (const pair of [description.target, description.context]) {
        for (const path of pair.paths) {
          assert.equal(path.segments[0].startMs, 0);
          assert.equal(path.segments.at(-1).endMs, scene.durationMs);
          path.segments.forEach((piece, index) => {
            assert.ok(piece.startMs < piece.endMs);
            if (index > 0) {
              assert.equal(path.segments[index - 1].endMs, piece.startMs);
              assert.deepEqual(path.segments[index - 1].to, piece.from);
            }
            for (const point of [piece.from, piece.to]) {
              assert.ok(point.x - radius >= 0 && point.x + radius <= scene.width);
              assert.ok(point.y - radius >= 0 && point.y + radius <= scene.height);
            }
          });
        }
      }
      const frame = evaluateScene(scene, 1200);
      close(frame.context.discs[0].y - frame.target.discs[0].y - 2 * radius, 2 * radius);
      assert.deepEqual(description.identityReadings.passing.movingIds, ['A', 'B']);
      assert.equal(description.identityReadings.passing.requiresColorChange, true);
    }
  }
});

test('absolute playback phase and window clamp without auto-looping or frame-rate assumptions', () => {
  assert.equal(playbackTime(0), 0);
  assert.equal(playbackTime(1197.453), 1197.453);
  assert.equal(playbackTime(2416.824), 2400);
  assert.equal(playbackTime(999999), 2400);
  assert.equal(playbackTime(0, { startMs: 900, endMs: 1500 }), 900);
  close(playbackTime(13.875, { phaseMs: 1200, startMs: 900, endMs: 1500 }), 1213.875);
  assert.equal(playbackTime(800, { phaseMs: 1200, startMs: 900, endMs: 1500 }), 1500);
  for (const options of [{ startMs: 100, endMs: 100 }, { startMs: 100, endMs: 10 },
    { startMs: -1 }, { endMs: 2401 }, { phaseMs: 0, startMs: 100 },
    { phaseMs: NaN }, { endMs: undefined }, { loop: true }]) {
    assert.throws(() => playbackTime(10, options));
  }
  for (const value of [-1, NaN, Infinity, '10', null]) assert.throws(() => playbackTime(value));
});

test('callback record vector keeps observed fractional timestamps and absent context explicit', () => {
  const scene = createScene({ context: 'launch', delayMs: -200 });
  const before = recordFrame(scene, 1194.375, 8673.422);
  const after = recordFrame(scene, 1218.941, 8697.988);
  assert.equal(before.length, FRAME_COLUMNS.length);
  assert.deepEqual(before.slice(0, 2), [8673.422, 1194.375]);
  assert.deepEqual(after.slice(0, 2), [8697.988, 1218.941]);
  assert.ok(before[1] < scene.targetEventMs && after[1] > scene.targetEventMs);
  const frame = evaluateScene(scene, before[1]);
  assert.deepEqual(before.slice(2), [
    ...frame.target.discs.flatMap(disc => [disc.x, disc.y]),
    ...frame.context.discs.flatMap(disc => [disc.x, disc.y])
  ]);
  assert.deepEqual(FRAME_COLUMNS.slice(2, 6), ['target.B.x', 'target.B.y', 'target.A.x', 'target.A.y']);
  assert.deepEqual(recordFrame(createScene(), 1000, 4242.42).slice(6), [null, null, null, null]);
  assert.match(FRAME_TIME_BASIS, /回调.*不代表物理呈现/);
  for (const timestamp of [-1, Infinity, NaN, '100']) assert.throws(() => recordFrame(scene, 0, timestamp));
});

test('whole-scene validation rejects invalid values, unknown fields, and changed timing constants without mutation', () => {
  for (const options of [null, [], { context: 'early' }, { delayMs: -300.001 }, { delayMs: 301 },
    { radius: 15 }, { radius: 33 }, { speed: 159 }, { speed: 401 },
    { speed: '240' }, { radius: NaN }, { speed: Infinity }, { delayMs: undefined }, { seed: 1 }]) {
    assert.throws(() => createScene(options));
  }
  const scene = createScene({ context: 'launch', delayMs: -200 });
  const snapshot = structuredClone(scene);
  const invalidScenes = [
    { ...scene, durationMs: 2500 }, { ...scene, targetEventMs: 1300 },
    { ...scene, motionMs: 600 }, { ...scene, width: 1000 },
    { ...scene, schemaVersion: 2 }, { ...scene, color: 'red' }
  ];
  const missing = { ...scene };
  delete missing.radius;
  invalidScenes.push(missing);
  for (const invalid of invalidScenes) {
    assert.throws(() => validateScene(invalid));
    assert.throws(() => evaluateScene(invalid, 1000));
    assert.throws(() => describeScene(invalid));
  }
  for (const timeMs of [-0.01, 2400.01, NaN, Infinity, '1200', null]) {
    assert.throws(() => evaluateScene(scene, timeMs));
  }
  validateScene(scene).radius = 31;
  const description = describeScene(scene);
  description.target.paths[0].segments[0].from.x = -10000;
  const frame = evaluateScene(scene, 1200);
  frame.target.discs[0].x = -10000;
  frame.target.drawOrder.reverse();
  assert.deepEqual(scene, snapshot);
  assert.equal(evaluateScene(scene, 1200).target.discs[0].x, 480);
  assert.deepEqual(evaluateScene(scene, 1200).target.drawOrder, ['B', 'A']);
  assert.ok(Object.isFrozen(DEFAULT_SCENE));
  assert.ok(Object.isFrozen(FRAME_COLUMNS));
});
