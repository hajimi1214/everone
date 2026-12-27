import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzeEdit, extractSource, firstTriangleCollapse, fitTransform, projectTarget } from '../public/mapmargin/engine.mjs';

const annotation = JSON.parse(await readFile(new URL('../public/mapmargin/source.json', import.meta.url), 'utf8'));
const source = extractSource(annotation);

test('pinned annotation extracts only the finite source geometry and preserves its dimensions', () => {
  assert.deepEqual([source.width, source.height], [30387, 8460]);
  assert.equal(source.points.length, 13);
  assert.equal(source.mask.length, 5);
  assert.deepEqual(source.points[2].source, [15112, 4202]);
  assert.ok(Math.abs(source.points[2].target[0] + 73.95037078550585) < 1e-14);
});

test('each fit reproduces every target landmark at its own source coordinate', () => {
  for (const method of ['tps', 'mls1', 'mls2']) {
    const fit = fitTransform(source, method);
    source.points.forEach(point => {
      const expected = projectTarget(point.target);
      const actual = fit.evaluate(point.source);
      assert.ok(Math.hypot(actual[0] - expected[0], actual[1] - expected[1]) < 1e-6, method + ' landmark reproduction');
    });
  }
});

test('real default edit returns the three independent finite-budget witnesses', () => {
  const result = analyzeEdit(source);
  assert.deepEqual(result.options, { pointIndex: 2, east: 100, north: 0, protectionRadius: 6000, budget: 10 });
  assert.equal(result.grid.points.length, 2145);
  assert.equal(result.grid.protectedIndices.length, 978);
  assert.equal(result.grid.triangles.length, 2976);
  const expected = [35.735175641185876, 4.260377503183463, 20.042335819832566];
  result.models.forEach((model, index) => {
    assert.ok(Math.abs(model.maximumProtectedDisplacement - expected[index]) < 1e-9);
    assert.ok(Math.abs(model.budgetFraction - Math.min(1, 10 / expected[index])) < 1e-12);
    assert.ok(model.witness.index >= 0 && result.grid.protectedIndices.includes(model.witness.index));
    assert.ok(Math.abs(Math.hypot(...model.witness.displacement) - model.maximumProtectedDisplacement) < 1e-12);
    assert.equal(model.firstCollapse, null);
  });
  assert.deepEqual(result.models[0].witness.source, [20416.265625, 1057.5]);
});

test('a single target edit scales every displacement and the budget fraction inversely', () => {
  const one = analyzeEdit(source, { east: 100, north: 0, protectionRadius: 6000, budget: 10, pointIndex: 2 });
  const two = analyzeEdit(source, { east: 200, north: 0, protectionRadius: 6000, budget: 10, pointIndex: 2 });
  one.models.forEach((model, index) => {
    assert.ok(Math.abs(two.models[index].maximumProtectedDisplacement - model.maximumProtectedDisplacement * 2) < 1e-8);
    assert.ok(Math.abs(two.models[index].budgetFraction - Math.min(1, 10 / (model.maximumProtectedDisplacement * 2))) < 1e-12);
  });
});

test('firstTriangleCollapse reports an exact interior quadratic root and rejects no false root', () => {
  const baseline = [[0, 0], [1, 0], [0, 1]];
  const displacement = [[0, 0], [0, 0], [1, -1]];
  const collapse = firstTriangleCollapse(baseline, displacement, [[0, 1, 2]]);
  assert.ok(collapse);
  assert.ok(Math.abs(collapse.fraction - 1) < 1e-12);
  assert.deepEqual(firstTriangleCollapse(baseline, [[0, 0], [0, 0], [0, 0]], [[0, 1, 2]]), null);
});

test('invalid bounds fail before partial results and returned arrays are detached', () => {
  assert.throws(() => analyzeEdit(source, { pointIndex: 99 }), /Landmark index/);
  assert.throws(() => analyzeEdit(source, { budget: -1 }), /预算/);
  const result = analyzeEdit(source);
  const before = source.points[0].source[0];
  result.grid.points[0][0] = 999;
  result.models[0].displacements[0][0] = 999;
  assert.equal(source.points[0].source[0], before);
});
