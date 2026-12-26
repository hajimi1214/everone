import assert from 'node:assert/strict';
import test from 'node:test';
import { EXAMPLES, optimizeBatches, renderOrderSvg } from '../public/passwise/engine.mjs';
import { analyzeVisibleRectangles, renderVisibleSvg } from '../public/passwise/visible.mjs';

test('preserving only the final opaque image removes a fully hidden pairwise obstruction', () => {
  const source = EXAMPLES.greedyTrap;
  const pairwise = optimizeBatches(source);
  const visible = analyzeVisibleRectangles(source);
  assert.equal(pairwise.exact.batches, 4);
  assert.equal(visible.model, 'visible-rectangles');
  assert.equal(visible.exact.batches, 3);
  assert.equal(visible.exact.changes, 2);
  assert.equal(visible.exact.batches, visible.colorCount);
  assert.equal(visible.referenceLabel, 'source-order');
  assert.equal(visible.greedy.batches, 7);
  assert.equal(visible.dependencyCount, null);
  assert.ok(visible.cellCount > 0);
  assert.ok(visible.regionCount <= visible.cellCount);
  assert.doesNotThrow(() => renderVisibleSvg(source, visible.exact.steps));
  assert.throws(() => renderOrderSvg(source, visible.exact.steps), /先后关系/);
});

function colorOnRectangle(shapes, order, twiceHorizontal, twiceVertical) {
  let color = null;
  for (const index of order) {
    const shape = shapes[index];
    const horizontal = shape.points.map(point => point.x);
    const vertical = shape.points.map(point => point.y);
    if (2 * Math.min(...horizontal) < twiceHorizontal && twiceHorizontal < 2 * Math.max(...horizontal)
      && 2 * Math.min(...vertical) < twiceVertical && twiceVertical < 2 * Math.max(...vertical)) color = shape.color;
  }
  return color;
}

function bruteVisibleMinimum(shapes) {
  const horizontal = [...new Set(shapes.flatMap(shape => shape.points.map(point => point.x)))].sort((first, second) => first - second);
  const vertical = [...new Set(shapes.flatMap(shape => shape.points.map(point => point.y)))].sort((first, second) => first - second);
  const sourceOrder = shapes.map((shape, index) => index);
  const cells = [];
  for (let column = 0; column + 1 < horizontal.length; column += 1) {
    for (let row = 0; row + 1 < vertical.length; row += 1) {
      const twiceHorizontal = horizontal[column] + horizontal[column + 1];
      const twiceVertical = vertical[row] + vertical[row + 1];
      cells.push({ twiceHorizontal, twiceVertical, targetColor: colorOnRectangle(shapes, sourceOrder, twiceHorizontal, twiceVertical) });
    }
  }
  let best = Infinity;
  function permutation(prefix, remaining, batches) {
    if (batches >= best) return;
    if (!remaining.length) {
      if (cells.every(cell => colorOnRectangle(shapes, prefix, cell.twiceHorizontal, cell.twiceVertical) === cell.targetColor)) best = batches;
      return;
    }
    for (const index of remaining) {
      const additional = !prefix.length || shapes[prefix.at(-1)].color !== shapes[index].color ? 1 : 0;
      permutation([...prefix, index], remaining.filter(candidate => candidate !== index), batches + additional);
    }
  }
  permutation([], sourceOrder, 0);
  return best;
}

test('final-visibility dynamic programming agrees with all six-object permutations, not the pairwise DAG oracle', () => {
  for (let sample = 0; sample < 12; sample += 1) {
    let seed = 0x134d2 + sample * 0x1010;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const shapes = Array.from({ length: 6 }, (_, index) => {
      const left = Math.floor(random() * 5) * 10;
      const top = Math.floor(random() * 5) * 10;
      const width = 10 + Math.floor(random() * 3) * 10;
      const height = 10 + Math.floor(random() * 3) * 10;
      return { id: 'rect-' + index, color: ['#b7462d', '#2f6d79', '#d2a744'][Math.floor(random() * 3)],
        points: [{ x: left, y: top }, { x: left + width, y: top }, { x: left + width, y: top + height }, { x: left, y: top + height }] };
    });
    const design = { schemaVersion: 1, shapes };
    const result = analyzeVisibleRectangles(design);
    assert.equal(result.exact.batches, bruteVisibleMinimum(shapes), 'permutation sample ' + sample);
    assert.doesNotThrow(() => renderVisibleSvg(design, result.exact.steps));
    assert.doesNotThrow(() => renderVisibleSvg(design, result.greedy.steps));
  }
});

test('each fully hidden shape is still drawn exactly once in its original color', () => {
  const points = [{ x: 10, y: 10 }, { x: 70, y: 10 }, { x: 70, y: 70 }, { x: 10, y: 70 }];
  const raw = { schemaVersion: 1, shapes: [
    { id: 'red-first', color: '#b7462d', points },
    { id: 'blue-hidden', color: '#2f6d79', points },
    { id: 'red-last', color: '#b7462d', points }
  ] };
  const strict = optimizeBatches(raw);
  const result = analyzeVisibleRectangles(raw);
  assert.equal(strict.exact.batches, 3);
  assert.equal(result.exact.batches, 2);
  assert.equal(result.cellCount, 1);
  assert.equal(result.regionCount, 1);
  assert.deepEqual(new Set(result.exact.steps.flatMap(step => step.shapeIds)), new Set(raw.shapes.map(shape => shape.id)));
  assert.throws(() => renderVisibleSvg(raw, [
    { color: '#b7462d', shapeIds: ['red-first', 'red-last'] },
    { color: '#2f6d79', shapeIds: ['blue-hidden'] }
  ]), /最终实色/);
});

test('rectangle mode rejects nonrectangular polygons instead of approximating their bounding boxes', () => {
  assert.throws(() => analyzeVisibleRectangles(EXAMPLES.diagonalClearance), /轴对齐矩形/);
  assert.throws(() => analyzeVisibleRectangles({ schemaVersion: 1, shapes: [{ id: 'diamond', color: '#b7462d', points: [{ x: 20, y: 5 }, { x: 30, y: 20 }, { x: 20, y: 35 }, { x: 10, y: 20 }] }] }), /轴对齐矩形/);
});
