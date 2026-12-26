import assert from 'node:assert/strict';
import test from 'node:test';
import { LIMITS, projectPoint, validateScene } from '../public/sameview/engine.mjs';
import { buildProfileDemo, cloneProfileDraft, triangulateProfiles } from '../public/sameview/stereo.mjs';

function fixture() {
  return {
    anchorPoints: [
      { u: 0.2, v: -1.3 }, { u: 0.8, v: -0.4 },
      { u: 0.1, v: 0.6 }, { u: 0.6, v: 1.3 }
    ],
    sidePoints: [
      { u: -0.8, v: -1.3 }, { u: -0.5, v: -0.9 },
      { u: -1, v: 0.2 }, { u: -0.7, v: 1.3 }
    ],
    baseline: 1.3
  };
}

function interpolateProfile(points, height) {
  for (let index = 1; index < points.length; index += 1) {
    const first = points[index - 1];
    const second = points[index];
    if (height <= second.v) {
      return ((second.v - height) * first.u + (height - first.v) * second.u) / (second.v - first.v);
    }
  }
  assert.fail('独立投影超出输入折线的 y 范围。');
}

function worldPoint(point) {
  return { horizontal: point.u * point.depth, vertical: point.v * point.depth, distance: point.depth };
}

function assertCompleteProjection(scene, anchor, side, tolerance = 2e-12) {
  const points = scene.strokes[0].points;
  for (let index = 1; index < points.length; index += 1) {
    const first = worldPoint(points[index - 1]);
    const second = worldPoint(points[index]);
    for (const fraction of [0, 0.03125, 0.13, 0.37, 0.5, 0.79, 0.96875, 1]) {
      const position = Object.fromEntries(Object.keys(first).map((axis) =>
        [axis, first[axis] * (1 - fraction) + second[axis] * fraction]));
      const height = position.vertical / position.distance;
      const anchorU = position.horizontal / position.distance;
      const sideU = (position.horizontal - scene.cameraBaseline) / position.distance;
      assert.ok(height >= points[index - 1].v - tolerance && height <= points[index].v + tolerance);
      assert.ok(Math.abs(anchorU - interpolateProfile(anchor, height)) < tolerance,
        '三维线段内部必须投影回前视原折线，而非只匹配顶点。');
      assert.ok(Math.abs(sideU - interpolateProfile(side, height)) < tolerance,
        '三维线段内部必须投影回侧视原折线，而非只匹配顶点。');
    }
  }
}

function reconstruct(source) {
  return triangulateProfiles(source.anchorPoints, source.sidePoints, source.baseline);
}

function freezeProfile(points) {
  return Object.freeze(points.map((point) => Object.freeze({ ...point })));
}

test('different v knots are all retained and triangulate the complete common range', () => {
  const source = fixture();
  const { scene, stats } = reconstruct(source);
  assert.deepEqual(validateScene(scene), scene);
  assert.equal(scene.schemaVersion, 1);
  assert.equal(scene.cameraBaseline, source.baseline);
  assert.equal(scene.strokes.length, 1);
  const points = scene.strokes[0].points;
  assert.deepEqual(points.map((point) => point.v), [-1.3, -0.9, -0.4, 0.2, 0.6, 1.3]);
  assert.equal(stats.pointCount, 6);
  assert.equal(stats.minDepth, Math.min(...points.map((point) => point.depth)));
  assert.equal(stats.maxDepth, Math.max(...points.map((point) => point.depth)));
  for (const point of points) {
    const anchorU = interpolateProfile(source.anchorPoints, point.v);
    const sideU = interpolateProfile(source.sidePoints, point.v);
    assert.ok(Math.abs(point.u - anchorU) < 1e-14);
    assert.ok(Math.abs(point.depth - source.baseline / (anchorU - sideU)) < 1e-13);
  }
  assert.ok(stats.maximumAnchorError < 1e-14);
  assert.ok(stats.maximumSideError < 1e-14);
});

test('independently interpolated 3D segment interiors project onto both entire original polylines', () => {
  const source = fixture();
  const { scene } = reconstruct(source);
  assertCompleteProjection(scene, source.anchorPoints, source.sidePoints);
  const first = scene.strokes[0].points[0];
  const second = scene.strokes[0].points[1];
  const worldMiddle = (first.v * first.depth + second.v * second.depth) / (first.depth + second.depth);
  assert.ok(Math.abs(worldMiddle - (first.v + second.v) / 2) > 1e-3,
    '夹具须区分世界线段中点和图像线段中点，避免只检验线性图像插值。');
});

test('either or both profiles may run downwards without changing the reconstruction', () => {
  const source = fixture();
  const expected = reconstruct(source);
  for (const reverseAnchor of [false, true]) {
    for (const reverseSide of [false, true]) {
      const anchor = reverseAnchor ? [...source.anchorPoints].reverse() : source.anchorPoints;
      const side = reverseSide ? [...source.sidePoints].reverse() : source.sidePoints;
      assert.deepEqual(triangulateProfiles(anchor, side, source.baseline), expected);
    }
  }
});

test('only exactly equal breakpoints merge, preserving a real segment much shorter than endpoint tolerance', () => {
  const source = {
    anchorPoints: [{ u: 0.2, v: -1 }, { u: 0.2, v: 0 }, { u: 0.8, v: 1e-12 }, { u: 0.8, v: 1 }],
    sidePoints: [{ u: -0.8, v: -1 }, { u: -0.8, v: 0 }, { u: -0.5, v: 5e-13 }, { u: -0.5, v: 1 }],
    baseline: 1.3
  };
  const { scene } = reconstruct(source);
  assert.deepEqual(scene.strokes[0].points.map((point) => point.v), [-1, 0, 5e-13, 1e-12, 1]);
  assertCompleteProjection(scene, source.anchorPoints, source.sidePoints, 5e-12);
});

test('endpoint tolerance aligns only the copied side endpoints and discloses the adjustment', () => {
  const source = fixture();
  source.sidePoints[0].v -= 5e-9;
  source.sidePoints.at(-1).v += 5e-9;
  const saved = structuredClone(source);
  const aligned = structuredClone(source.sidePoints);
  aligned[0].v = source.anchorPoints[0].v;
  aligned.at(-1).v = source.anchorPoints.at(-1).v;
  const actual = reconstruct(source);
  const expected = triangulateProfiles(source.anchorPoints, aligned, source.baseline);
  assert.deepEqual(actual.scene, expected.scene);
  assert.ok(actual.stats.maximumSideEndpointAdjustment > 0);
  assert.ok(actual.stats.maximumSideEndpointAdjustment <= 1e-8);
  assert.deepEqual(source, saved);
  assertCompleteProjection(actual.scene, source.anchorPoints, aligned);
  const boundary = {
    anchorPoints: [{ u: 0.5, v: 0 }, { u: 0.5, v: 1 }],
    sidePoints: [{ u: -0.5, v: 1e-8 }, { u: -0.5, v: 1 }], baseline: 1
  };
  assert.equal(reconstruct(boundary).stats.maximumSideEndpointAdjustment, 1e-8);
  boundary.sidePoints[0].v = 1.000001e-8;
  assert.throws(() => reconstruct(boundary), /y 端点.*容差/);
});

test('range mismatch, partial overlap, turns, duplicate heights and collapsed alignment fail without clipping', () => {
  const source = fixture();
  for (const side of [
    source.sidePoints.map((point) => ({ ...point, v: point.v + 3 })),
    [{ u: -0.8, v: -1 }, { u: -0.7, v: 1.3 }],
    [{ u: -0.8, v: -1.3 }, { u: -0.7, v: 1 }],
    [{ u: -0.8, v: -1.3 }, { u: -0.7, v: 0.4 }, { u: -0.6, v: 0.2 }, { u: -0.7, v: 1.3 }],
    [{ u: -0.8, v: -1.3 }, { u: -0.7, v: -1.3 }, { u: -0.7, v: 1.3 }]
  ]) {
    assert.throws(() => triangulateProfiles(source.anchorPoints, side, source.baseline), /范围|端点|严格单调/);
  }
  assert.throws(() => triangulateProfiles(
    [{ u: 0.5, v: 0 }, { u: 0.5, v: 1 }],
    [{ u: -0.5, v: -5e-9 }, { u: -0.5, v: -1e-9 }, { u: -0.5, v: 1 }], 1
  ), /端点对齐.*吞掉短线段/);
});

test('invalid baselines, profile sizes, nonfinite values and sparse points have readable Chinese errors', () => {
  const source = fixture();
  for (const baseline of [0, -1, LIMITS.maximumBaseline + 1e-8, NaN, Infinity, '1.3', null]) {
    assert.throws(() => triangulateProfiles(source.anchorPoints, source.sidePoints, baseline), /基线.*有限数值/);
  }
  const sparse = Array(2);
  sparse[0] = { u: 0, v: 0 };
  for (const invalid of [null, {}, [], [{ u: 0, v: 0 }], Array(257).fill({ u: 0, v: 0 }),
    sparse, [null, { u: 0, v: 1 }], [{ u: Infinity, v: 0 }, { u: 0, v: 1 }],
    [{ u: 0, v: NaN }, { u: 0, v: 1 }], [{ u: '0', v: 0 }, { u: 0, v: 1 }],
    [{ u: 3.01, v: 0 }, { u: 0, v: 1 }], [{ u: 0, v: -3.01 }, { u: 0, v: 1 }]]) {
    for (const anchorInvalid of [true, false]) {
      assert.throws(() => triangulateProfiles(anchorInvalid ? invalid : source.anchorPoints,
        anchorInvalid ? source.sidePoints : invalid, source.baseline), /折线.*(?:投影点|有限数值|坐标范围)/);
    }
  }
});

test('zero, negative and out-of-range disparities report the offending y and permitted interval', () => {
  for (const anchorU of [0, -1, 0.1, 2.7]) {
    assert.throws(() => triangulateProfiles(
      [{ u: anchorU, v: -1 }, { u: anchorU, v: 1 }],
      [{ u: 0, v: -1 }, { u: 0, v: 1 }], 1.3
    ), (error) => error instanceof RangeError && /y=-1/.test(error.message)
      && error.message.includes('允许视差区间为 [0.1625, 2.6]'));
  }
  assert.throws(() => triangulateProfiles(
    [{ u: 0.5, v: -1 }, { u: 0.5, v: 1 }],
    [{ u: -0.5, v: -1 }, { u: 0.4, v: 0.25 }, { u: -0.5, v: 1 }], 1.3
  ), /y=0.25.*允许视差区间/);
});

test('both depth boundaries work and only explicitly reported relative roundoff can be snapped', () => {
  const source = {
    anchorPoints: [{ u: 0.5, v: -1 }, { u: 0.5, v: 1 }],
    sidePoints: [{ u: 0.5 - 1.3 / LIMITS.maximumDepth, v: -1 },
      { u: 0.5 - 1.3 / LIMITS.minimumDepth, v: 1 }], baseline: 1.3
  };
  const { scene, stats } = reconstruct(source);
  assert.ok(Math.abs(stats.minDepth - LIMITS.minimumDepth) < 1e-14);
  assert.ok(Math.abs(stats.maxDepth - LIMITS.maximumDepth) < 1e-14);
  assert.deepEqual(validateScene(scene), scene);
  assertCompleteProjection(scene, source.anchorPoints, source.sidePoints);
  const roundoff = {
    anchorPoints: [{ u: 0.4, v: -1 }, { u: 0.4, v: 1 }],
    sidePoints: [{ u: 0.4 - 1.3 / (LIMITS.maximumDepth * (1 + Number.EPSILON)), v: -1 },
      { u: 0.4 - 1.3 / (LIMITS.maximumDepth * (1 + Number.EPSILON)), v: 1 }], baseline: 1.3
  };
  const adjusted = reconstruct(roundoff);
  assert.equal(adjusted.stats.depthBoundaryAdjustments, 2);
  assert.ok(adjusted.stats.maximumDepthBoundaryAdjustment > 0);
  assert.ok(adjusted.stats.maximumDepthBoundaryAdjustment <= adjusted.stats.depthBoundaryRelativeTolerance * LIMITS.maximumDepth);
  for (const depth of [LIMITS.minimumDepth * (1 - 1e-8), LIMITS.maximumDepth * (1 + 1e-8)]) {
    const side = roundoff.anchorPoints.map((point) => ({ ...point, u: point.u - roundoff.baseline / depth }));
    assert.throws(() => triangulateProfiles(roundoff.anchorPoints, side, roundoff.baseline), /允许视差区间/);
  }
});

test('the maximum two profiles fit one version-1 stroke with all 510 distinct knots', () => {
  const anchor = Array.from({ length: 256 }, (_unused, index) => ({
    u: 0.4 + 0.1 * Math.sin(index), v: -1 + 2 * index / 255
  }));
  const side = Array.from({ length: 256 }, (_unused, index) => ({
    u: -0.8 + 0.1 * Math.cos(index),
    v: index === 0 ? -1 : index === 255 ? 1 : -1 + 2 * (index - 0.3) / 255
  }));
  const { scene, stats } = triangulateProfiles(anchor, side, LIMITS.maximumBaseline);
  assert.equal(stats.pointCount, 510);
  assert.deepEqual(validateScene(scene), scene);
  assertCompleteProjection(scene, anchor, side);
});

test('inputs including frozen descending profiles are untouched and results are detached', () => {
  const source = fixture();
  const saved = structuredClone(source);
  const first = reconstruct(source);
  assert.deepEqual(source, saved);
  const frozenAnchor = freezeProfile([...source.anchorPoints].reverse());
  const frozenSide = freezeProfile([...source.sidePoints].reverse());
  assert.deepEqual(triangulateProfiles(frozenAnchor, frozenSide, source.baseline), first);
  first.scene.strokes[0].points[0].u = 99;
  first.stats.minDepth = 99;
  assert.deepEqual(source, saved);
  assert.notEqual(reconstruct(source).scene.strokes[0].points[0].u, 99);
  source.anchorPoints[0].u = 2;
  assert.notEqual(first.scene.strokes[0].points[0].u, 2);
});

test('the S-shaped demo and side polyline are feasible, independently reproducible and freshly allocated', () => {
  const source = buildProfileDemo();
  const saved = structuredClone(source);
  assert.equal(source.baseline, 1.3);
  for (const profile of [source.anchorPoints, source.sidePoints]) {
    assert.equal(profile[0].v, -1.3);
    assert.equal(profile.at(-1).v, 1.3);
  }
  const { scene, stats } = reconstruct(source);
  assert.ok(stats.minDepth >= LIMITS.minimumDepth);
  assert.ok(stats.maxDepth <= LIMITS.maximumDepth);
  assert.ok(stats.maximumAnchorError < 1e-14);
  assert.ok(stats.maximumSideError < 1e-14);
  assertCompleteProjection(scene, source.anchorPoints, source.sidePoints);
  assert.deepEqual(source, saved);
  source.anchorPoints[0].u = 99;
  source.sidePoints[0].u = 99;
  assert.deepEqual(buildProfileDemo(), saved);
  for (const point of scene.strokes[0].points) assert.ok(Number.isFinite(projectPoint(point, source.baseline).u));
});

test('editable drafts round-trip without solving, losing mismatches or sharing mutable profile arrays', () => {
  const profile = buildProfileDemo();
  const draft = {
    format: 'everone-sameview-profiles',
    schemaVersion: 1,
    baseline: profile.baseline,
    anchorPoints: profile.anchorPoints,
    sidePoints: profile.sidePoints.map((point) => ({ ...point, v: point.v + 0.02 }))
  };
  const original = structuredClone(draft);
  const restored = cloneProfileDraft(draft);

  assert.deepEqual(restored, draft);
  assert.throws(() => triangulateProfiles(restored.anchorPoints, restored.sidePoints, restored.baseline), /端点/);
  restored.anchorPoints[0].u = 99;
  restored.sidePoints[0].v = 99;
  assert.deepEqual(draft, original);
  assert.equal(buildProfileDemo().anchorPoints[0].u, original.anchorPoints[0].u);
});

test('draft import rejects late invalid data and preserves caller input', () => {
  const valid = { format: 'everone-sameview-profiles', schemaVersion: 1, ...buildProfileDemo() };
  const badPoint = structuredClone(valid);
  badPoint.sidePoints.at(-1).u = Infinity;
  const sparse = structuredClone(valid);
  sparse.sidePoints = Array(3);
  sparse.sidePoints[0] = { u: 0, v: -1 };
  sparse.sidePoints[2] = { u: 0, v: 1 };
  const invalid = [
    null, [], {}, { ...valid, format: 'other' }, { ...valid, schemaVersion: 2 },
    { ...valid, baseline: 0 }, { ...valid, baseline: Infinity }, { ...valid, baseline: LIMITS.maximumBaseline + 1 },
    { ...valid, anchorPoints: [{ u: 0, v: 0 }] }, { ...valid, anchorPoints: Array(257).fill({ u: 0, v: 0 }) },
    { ...valid, anchorPoints: [{ u: 0, v: -1 }, { u: 3.01, v: 1 }] },
    badPoint, sparse
  ];

  for (const draft of invalid) {
    const original = structuredClone(draft);
    assert.throws(() => cloneProfileDraft(draft));
    assert.deepEqual(draft, original);
  }
});
