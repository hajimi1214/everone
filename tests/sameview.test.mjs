import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { LIMITS, anchorDeviation, makeDemoScene, meanParallax, projectPoint, projectScene, validateScene } from '../public/sameview/engine.mjs';

test('depth changes cannot change the pinned pinhole view', () => {
  const points = [
    { u: -1.2, v: 0.8, depth: 0.55 },
    { u: 0.4, v: -0.8, depth: 1.7 },
    { u: 2.2, v: 1.1, depth: 7.9 }
  ];
  const original = points.map(point => projectPoint(point, 0));
  const depthChanged = points.map(point => projectPoint({ ...point, depth: LIMITS.maximumDepth }, 0));

  for (let index = 0; index < points.length; index += 1) {
    assert.ok(Math.abs(original[index].u - points[index].u) < 1e-12);
    assert.ok(Math.abs(original[index].v - points[index].v) < 1e-12);
    assert.ok(Math.abs(depthChanged[index].u - original[index].u) < 1e-12);
    assert.ok(Math.abs(depthChanged[index].v - original[index].v) < 1e-12);
  }
});

test('parallel camera translation exposes a calculable inverse-depth difference', () => {
  const near = { u: 0.4, v: 0.1, depth: 1 };
  const far = { u: 0.4, v: 0.1, depth: 4 };
  const baseline = 1.2;
  const nearShift = near.u - projectPoint(near, baseline).u;
  const farShift = far.u - projectPoint(far, baseline).u;

  assert.ok(Math.abs(nearShift - 1.2) < 1e-12);
  assert.ok(Math.abs(farShift - 0.3) < 1e-12);
  assert.ok(Math.abs(nearShift - farShift - baseline * (1 / near.depth - 1 / far.depth)) < 1e-12);
  assert.equal(projectPoint(near, baseline).v, projectPoint(far, baseline).v);
});

test('the default crossing has exact anchor overlap and separates at the second camera', () => {
  const scene = makeDemoScene();
  const first = scene.strokes[0].points;
  const second = scene.strokes[1].points;
  const anchor = projectScene(scene, 0);
  const moved = projectScene(scene);
  const anchorGapAtCrossing = Math.hypot(anchor[0][0].u + anchor[0][1].u - anchor[1][0].u - anchor[1][1].u, anchor[0][0].v + anchor[0][1].v - anchor[1][0].v - anchor[1][1].v);
  const movedHorizontalGap = Math.abs((moved[0][0].u + moved[0][1].u) / 2 - (moved[1][0].u + moved[1][1].u) / 2);

  assert.ok(anchorGapAtCrossing < 1e-12);
  assert.ok(movedHorizontalGap > 2.1);
  assert.ok(moved[0][1].u < moved[1][0].u);
  assert.ok(anchorDeviation(scene).maximum < 1e-12);
  assert.equal(anchorDeviation(scene).pointCount, 4);
  assert.ok(meanParallax(scene) > 0);
});

test('empty project is valid and reports no parallax rather than inventing a point', () => {
  const empty = validateScene({ schemaVersion: 1, cameraBaseline: 1.4, strokes: [] });

  assert.deepEqual(projectScene(empty), []);
  assert.deepEqual(anchorDeviation(empty), { maximum: 0, pointCount: 0 });
  assert.equal(meanParallax(empty), 0);
});

test('whole scene validation rejects invalid or oversized input and detaches valid geometry', () => {
  const scene = makeDemoScene();
  const original = structuredClone(scene);
  const detached = validateScene(scene);

  assert.deepEqual(scene, original);
  detached.strokes[0].points[0].depth = 5;
  assert.equal(scene.strokes[0].points[0].depth, 0.55);
  assert.throws(() => validateScene({ schemaVersion: 1, cameraBaseline: 0, strokes: [{ points: [{ u: 0, v: 0, depth: Number.NaN }] }] }), /finite|深度/);
  assert.throws(() => validateScene({ schemaVersion: 1, cameraBaseline: LIMITS.maximumBaseline + 0.01, strokes: [] }), /侧移/);
  assert.throws(() => validateScene({ schemaVersion: 1, cameraBaseline: 0, strokes: Array(LIMITS.maxStrokes + 1).fill({ points: [{ u: 0, v: 0, depth: 1 }] }) }), /线段组数量/);
});

test('page keeps the experiment local and states projection versus reconstruction', async () => {
  const page = await readFile(new URL('../public/sameview/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../public/sameview/app.mjs', import.meta.url), 'utf8');
  const studio = await readFile(new URL('../public/sameview/studio.mjs', import.meta.url), 'utf8');
  const stereo = await readFile(new URL('../public/sameview/stereo.mjs', import.meta.url), 'utf8');

  assert.match(page, /这不是从一张照片恢复真实物体/);
  assert.match(page, /profile-studio/);
  assert.match(page, /profile-export/);
  assert.match(page, /锚定视图最大投影误差/);
  assert.match(page, /相机侧移/);
  assert.match(app, /LIMITS.maxTotalPoints/);
  assert.match(app, /exportWireOBJ/);
  assert.match(studio, /triangulateProfiles/);
  assert.match(studio, /cloneProfileDraft/);
  assert.match(stereo, /export function cloneProfileDraft/);
  assert.doesNotMatch(app, /fetch\(/);
});
