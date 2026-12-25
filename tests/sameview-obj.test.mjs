import assert from 'node:assert/strict';
import test from 'node:test';
import { LIMITS } from '../public/sameview/engine.mjs';
import { exportWireOBJ } from '../public/sameview/obj.mjs';

function makeScene() {
  return {
    schemaVersion: 1,
    cameraBaseline: 1.3,
    strokes: [
      { points: [{ u: -0.9, v: -0.4, depth: 0.55 }, { u: 0.9, v: 0.4, depth: 8 }] },
      { points: [{ u: 3, v: -3, depth: 0.5 }, { u: 1e-10, v: -1e-10, depth: 1.7 }] }
    ]
  };
}

function parseWireOBJ(source) {
  assert.equal(typeof source, 'string');
  assert.match(source, /^[\x20-\x7e\n]*$/);
  assert.ok(source.endsWith('\n'));
  const vertices = [];
  const elements = [];
  const comments = [];

  for (const record of source.trimEnd().split('\n')) {
    if (record.startsWith('# ')) {
      comments.push(record);
      continue;
    }
    const [kind, ...fields] = record.split(' ');
    if (kind === 'v') {
      assert.equal(fields.length, 3);
      for (const field of fields) {
        assert.match(field, /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/);
      }
      const coordinates = fields.map(Number);
      assert.ok(coordinates.every(Number.isFinite));
      vertices.push(coordinates);
    } else {
      assert.ok(kind === 'l' || kind === 'p', `Unexpected OBJ record: ${kind}`);
      assert.ok(kind === 'l' ? fields.length >= 2 : fields.length === 1);
      for (const field of fields) assert.match(field, /^[1-9]\d*$/);
      elements.push({ kind, indices: fields.map(Number) });
    }
  }

  for (const element of elements) {
    for (const index of element.indices) {
      assert.ok(Number.isSafeInteger(index) && index >= 1 && index <= vertices.length);
    }
  }
  return { vertices, elements, comments };
}

test('exported vertices reproduce the anchor and translated-camera projections', () => {
  const scene = makeScene();
  const parsed = parseWireOBJ(exportWireOBJ(scene));
  const points = scene.strokes.flatMap(stroke => stroke.points);

  assert.equal(parsed.vertices.length, points.length);
  for (const cameraBaseline of [0, scene.cameraBaseline]) {
    for (let pointIndex = 0; pointIndex < points.length; pointIndex += 1) {
      const point = points[pointIndex];
      const [worldX, worldY, worldZ] = parsed.vertices[pointIndex];
      assert.equal(worldZ, point.depth);
      assert.ok(Math.abs((worldX - cameraBaseline) / worldZ - (point.u - cameraBaseline / point.depth)) < 1e-12);
      assert.ok(Math.abs(worldY / worldZ - point.v) < 1e-12);
    }
  }
});

test('each stroke has its own globally indexed polyline or point, including repeated positions', () => {
  const scene = {
    schemaVersion: 1,
    cameraBaseline: 0,
    strokes: [
      { points: [{ u: 0, v: 0, depth: 1 }, { u: 1, v: 0, depth: 2 }, { u: 1, v: 1, depth: 3 }] },
      { points: [{ u: -1, v: 2, depth: 0.5 }] },
      { points: [{ u: 0, v: 0, depth: 1 }, { u: 0, v: -1, depth: 4 }] },
      { points: [{ u: 0, v: 0, depth: 1 }] }
    ]
  };
  const parsed = parseWireOBJ(exportWireOBJ(scene));

  assert.deepEqual(parsed.vertices, [[0, 0, 1], [2, 0, 2], [3, 3, 3], [-0.5, 1, 0.5], [0, 0, 1], [0, -4, 4], [0, 0, 1]]);
  assert.deepEqual(parsed.elements, [
    { kind: 'l', indices: [1, 2, 3] },
    { kind: 'p', indices: [4] },
    { kind: 'l', indices: [5, 6] },
    { kind: 'p', indices: [7] }
  ]);
});

test('only fixed ASCII comments and numeric wire records are exported, without camera state', () => {
  const scene = makeScene();
  scene.title = '同景\nmtllib untrusted.mtl\nf 1 2 3';
  scene.strokes[0].label = 'curv 0 1 1 2';
  const source = exportWireOBJ(scene);
  const parsed = parseWireOBJ(source);

  assert.deepEqual(parsed.comments, [
    '# Same View wire geometry',
    '# normalized units / y up / z forward / no camera stored',
    '# not manufacture-ready; points and polylines only; no printable solid'
  ]);
  assert.equal(source, exportWireOBJ({ ...scene, cameraBaseline: 0 }));
  assert.equal(source, exportWireOBJ({ ...scene, cameraBaseline: LIMITS.maximumBaseline }));
});

test('an empty validated scene exports only the wire header', () => {
  const parsed = parseWireOBJ(exportWireOBJ({ schemaVersion: 1, cameraBaseline: 0, strokes: [] }));

  assert.deepEqual(parsed.vertices, []);
  assert.deepEqual(parsed.elements, []);
  assert.equal(parsed.comments.length, 3);
});

test('export does not mutate even a deeply frozen valid scene', () => {
  const scene = makeScene();
  const original = structuredClone(scene);
  for (const stroke of scene.strokes) {
    for (const point of stroke.points) Object.freeze(point);
    Object.freeze(stroke.points);
    Object.freeze(stroke);
  }
  Object.freeze(scene.strokes);
  Object.freeze(scene);

  parseWireOBJ(exportWireOBJ(scene));
  assert.deepEqual(scene, original);
});

test('whole scene validation rejects invalid metadata, late geometry and budgets without mutation', () => {
  const valid = makeScene();
  const invalidPointScenes = [
    null,
    { u: Number.NaN, v: 0, depth: 1 },
    { u: 0, v: Number.POSITIVE_INFINITY, depth: 1 },
    { u: LIMITS.coordinate + 1, v: 0, depth: 1 },
    { u: 0, v: -LIMITS.coordinate - 1, depth: 1 },
    { u: 0, v: 0, depth: LIMITS.minimumDepth - 0.1 },
    { u: 0, v: 0, depth: LIMITS.maximumDepth + 1 },
    { u: 0, v: 0, depth: '1' },
    { u: 0, v: 0 }
  ].map(point => ({ ...valid, strokes: [...valid.strokes, { points: [point] }] }));
  const invalidScenes = [
    null,
    [],
    {},
    { ...valid, schemaVersion: 2 },
    { ...valid, cameraBaseline: Number.NaN },
    { ...valid, cameraBaseline: -0.1 },
    { ...valid, cameraBaseline: LIMITS.maximumBaseline + 1 },
    { ...valid, cameraBaseline: undefined },
    { ...valid, strokes: {} },
    { ...valid, strokes: [...valid.strokes, null] },
    { ...valid, strokes: [...valid.strokes, { points: [] }] },
    { ...valid, strokes: [...valid.strokes, { points: {} }] },
    { ...valid, strokes: Array.from({ length: LIMITS.maxStrokes + 1 }, () => ({ points: [{ u: 0, v: 0, depth: 1 }] })) },
    { ...valid, strokes: [{ points: Array.from({ length: LIMITS.maxPointsPerStroke + 1 }, () => ({ u: 0, v: 0, depth: 1 })) }] },
    { ...valid, strokes: Array.from({ length: Math.floor(LIMITS.maxTotalPoints / LIMITS.maxPointsPerStroke) + 1 }, () => ({ points: Array.from({ length: LIMITS.maxPointsPerStroke }, () => ({ u: 0, v: 0, depth: 1 })) })) },
    ...invalidPointScenes
  ];

  for (const scene of invalidScenes) {
    const original = structuredClone(scene);
    assert.throws(() => exportWireOBJ(scene), TypeError);
    assert.deepEqual(scene, original);
  }
});
