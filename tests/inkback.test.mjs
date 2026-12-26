import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLines, defaultScene, inkColor, invertOperations, renderInkSvg, traceLine, transformPoint, validateScene } from '../public/inkback/engine.mjs';

const horizontal = { axis: 'x', center: -0.1, width: 0.3, amount: 0.4 };
const vertical = { axis: 'y', center: 0.25, width: 0.22, amount: -0.3 };
const distance = (first, second) => Math.hypot(first.x - second.x, first.y - second.y);

test('default score is deterministic, detached and contains an actual ordered composition', () => {
  const first = defaultScene();
  const second = defaultScene();
  assert.deepEqual(first, second);
  const clean = validateScene(first);
  first.operations[0].amount = 0;
  assert.notDeepEqual(first, clean);
  assert.deepEqual(clean, second);
  const output = buildLines(clean);
  assert.equal(output.lines.length, clean.lineCount);
  assert.equal(output.pointCount, output.lines.reduce((sum, line) => sum + line.length, 0));
  assert.equal(output.limited, false);
  assert.ok(output.lines.some(line => Math.max(...line.map(point => point.x)) - Math.min(...line.map(point => point.x)) > 0.1));
});

test('reverse-and-negate restores point coordinates, including points outside the paper window', () => {
  const operations = [...defaultScene().operations, horizontal, vertical];
  const inverse = invertOperations(operations);
  assert.equal(inverse.length, operations.length);
  for (let column = -5; column <= 5; column += 1) {
    for (let row = -5; row <= 5; row += 1) {
      const source = { x: column * 0.35, y: row * 0.31 };
      const restored = transformPoint(transformPoint(source, operations), inverse);
      assert.ok(distance(source, restored) < 2e-14);
    }
  }
  const far = transformPoint({ x: 5, y: 3 }, operations);
  assert.ok(far.x > 4 && far.y > 2);
  inverse[0].amount = 0;
  assert.notEqual(operations.at(-1).amount, 0);
});

test('cross-axis order changes the drawing and same-order negation is not the inverse', () => {
  const point = { x: 0.1, y: 0.2 };
  const forward = transformPoint(point, [horizontal, vertical]);
  const swapped = transformPoint(point, [vertical, horizontal]);
  assert.ok(distance(forward, swapped) > 0.01);
  const wrongReturn = transformPoint(forward, [horizontal, vertical].map(operation => ({ ...operation, amount: -operation.amount })));
  assert.ok(distance(wrongReturn, point) > 0.01);
  assert.ok(distance(transformPoint(forward, invertOperations([horizontal, vertical])), point) < 1e-14);
});

test('fractional cursor applies every prior step and scales only the next step', () => {
  const point = { x: 0.12, y: -0.25 };
  const afterFirst = { x: point.x + horizontal.amount * Math.exp(-0.5 * ((point.y - horizontal.center) / horizontal.width) ** 2), y: point.y };
  const expected = { x: afterFirst.x, y: afterFirst.y + vertical.amount * 0.5 * Math.exp(-0.5 * ((afterFirst.x - vertical.center) / vertical.width) ** 2) };
  assert.deepEqual(transformPoint(point, [horizontal, vertical], 0), point);
  assert.ok(distance(transformPoint(point, [horizontal, vertical], 1.5), expected) < 1e-15);
  for (const progress of [-1, 2.01, NaN, Infinity, '1']) {
    assert.throws(() => transformPoint(point, [horizontal, vertical], progress));
  }
});

function segmentDistance(point, start, end) {
  const horizontalSpan = end.x - start.x;
  const verticalSpan = end.y - start.y;
  const squareLength = horizontalSpan ** 2 + verticalSpan ** 2;
  const fraction = squareLength === 0 ? 0 : Math.max(0, Math.min(1,
    ((point.x - start.x) * horizontalSpan + (point.y - start.y) * verticalSpan) / squareLength));
  return distance(point, { x: start.x + fraction * horizontalSpan, y: start.y + fraction * verticalSpan });
}

test('adaptive polylines retain endpoints and approximate an independent dense point evaluation', () => {
  const scene = defaultScene();
  for (const lineIndex of [0, 11, 24, 47]) {
    const traced = traceLine(scene, lineIndex);
    const horizontalPosition = -0.92 + 1.84 * lineIndex / (scene.lineCount - 1);
    assert.equal(traced.limited, false);
    assert.deepEqual(traced.points[0], transformPoint({ x: horizontalPosition, y: -1.15 }, scene.operations));
    assert.deepEqual(traced.points.at(-1), transformPoint({ x: horizontalPosition, y: 1.15 }, scene.operations));
    assert.ok(traced.points.length <= 2049);
    for (let index = 0; index <= 512; index += 1) {
      const point = transformPoint({ x: horizontalPosition, y: -1.15 + 2.3 * index / 512 }, scene.operations);
      let minimum = Infinity;
      for (let segment = 1; segment < traced.points.length; segment += 1) {
        minimum = Math.min(minimum, segmentDistance(point, traced.points[segment - 1], traced.points[segment]));
      }
      assert.ok(minimum <= 0.0015, 'dense sample distance ' + minimum);
    }
  }
});

test('finite sampling budgets report unresolved detail rather than losing endpoints', () => {
  const scene = defaultScene();
  const capped = traceLine(scene, 24, { maxPoints: 17, tolerance: 1e-12 });
  assert.equal(capped.points.length, 17);
  assert.equal(capped.limited, true);
  const full = traceLine(scene, 24);
  assert.deepEqual(capped.points[0], full.points[0]);
  assert.deepEqual(capped.points.at(-1), full.points.at(-1));
  const returned = buildLines({ ...scene, operations: [...scene.operations, ...invertOperations(scene.operations)] });
  for (const line of returned.lines) assert.ok(Math.max(...line.map(point => point.x)) - Math.min(...line.map(point => point.x)) < 1e-13);
  for (const maxPoints of [0, 16, 2050, 17.5, '17']) assert.throws(() => traceLine(scene, 0, { maxPoints }));
});

test('SVG is deterministic actual line geometry, clips without outside assets and escapes source text', () => {
  const scene = { ...defaultScene(), title: '<script>not executable</script> & "print"' };
  const output = renderInkSvg(scene, { progress: 1.5 });
  assert.equal(output, renderInkSvg(scene, { progress: 1.5 }));
  assert.equal((output.match(/<path /g) ?? []).length, scene.lineCount);
  assert.ok(output.includes('&lt;script&gt;not executable&lt;/script&gt;'));
  assert.match(output, /&quot;progress&quot;:1.5/);
  assert.ok(output.includes('clip-path="url(#inkback-paper-clip)"'));
  assert.ok(output.includes(inkColor(scene.palette, 0, scene.lineCount)));
  assert.doesNotMatch(output, /<script|<image|<foreignObject|data:image|href=/i);
});

test('invalid or late-corrupt scores reject transactionally without running accessors', () => {
  const accepted = defaultScene();
  const before = structuredClone(accepted);
  let current = accepted;
  const sparse = [...accepted.operations];
  delete sparse[1];
  const accessor = { ...accepted };
  Object.defineProperty(accessor, 'lineCount', { enumerable: true, get() { throw new Error('must not run'); } });
  const invalid = [{ ...accepted, schemaVersion: 2 }, { ...accepted, lineCount: 65 },
    { ...accepted, seed: -1 }, { ...accepted, palette: 'unknown' }, { ...accepted, title: '字'.repeat(81) },
    { ...accepted, extra: true }, { ...accepted, operations: sparse }, accessor,
    { ...accepted, operations: [...accepted.operations, { ...vertical, width: 0 }] },
    { ...accepted, operations: [{ ...horizontal, axis: 'z' }] },
    { ...accepted, operations: [{ ...horizontal, extra: true }] },
    { ...accepted, operations: Array.from({ length: 25 }, () => ({ ...horizontal })) }];
  for (const candidate of invalid) {
    assert.throws(() => { current = validateScene(candidate); }, error => error.message !== 'must not run');
    assert.strictEqual(current, accepted);
    assert.deepEqual(accepted, before);
  }
  assert.deepEqual(validateScene(JSON.parse(JSON.stringify(accepted))), accepted);
});
