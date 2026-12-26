import assert from 'node:assert/strict';
import test from 'node:test';
import { EXAMPLES, interiorsOverlap, optimizeBatches, renderOrderSvg, validateDesign } from '../public/passwise/engine.mjs';

test('the ten-object precedence example proves the largest-enabled-color greedy choice is globally suboptimal', () => {
  const result = optimizeBatches(EXAMPLES.greedyTrap);
  assert.deepEqual([result.objectCount, result.colorCount, result.dependencyCount], [10, 3, 7]);
  assert.equal(result.exact.batches, 4);
  assert.equal(result.exact.changes, 3);
  assert.equal(result.greedy.batches, 6);
  assert.equal(result.greedy.changes, 5);
  assert.equal(result.visitedStates, 24);
  assert.equal(result.totalPossibleStates, 1024);
  assert.deepEqual(result.exact.steps.map(step => [step.color, step.shapeIds]), [
    ['#b7462d', ['shape-2', 'shape-8']],
    ['#2f6d79', ['shape-3']],
    ['#d2a744', ['shape-1', 'shape-4', 'shape-7']],
    ['#b7462d', ['shape-5', 'shape-6', 'shape-9', 'shape-10']]
  ]);
});

test('convex polygon interiors separate a harmless triangular bounding-box collision', () => {
  const design = EXAMPLES.diagonalClearance;
  assert.equal(interiorsOverlap(design.shapes[0].points, design.shapes[1].points), false);
  assert.equal(interiorsOverlap(design.shapes[1].points, design.shapes[2].points), false);
  const result = optimizeBatches(design);
  assert.equal(result.dependencyCount, 0);
  assert.equal(result.exact.batches, 2);
  assert.equal(result.greedy.batches, 2);
});

test('six-object solver minima agree with an independent enumeration of every valid object permutation', () => {
  function bruteMinimum(shapes) {
    const chosen = new Array(shapes.length).fill(false);
    let best = Infinity;
    function visit(order) {
      if (order.length === shapes.length) {
        let batches = 1;
        for (let index = 1; index < order.length; index += 1) {
          if (shapes[order[index]].color !== shapes[order[index - 1]].color) batches += 1;
        }
        best = Math.min(best, batches);
        return;
      }
      for (let candidate = 0; candidate < shapes.length; candidate += 1) {
        if (chosen[candidate]) continue;
        let valid = true;
        for (const alreadyPlaced of order) {
          if (alreadyPlaced > candidate && shapes[alreadyPlaced].color !== shapes[candidate].color
            && interiorsOverlap(shapes[alreadyPlaced].points, shapes[candidate].points)) {
            valid = false;
            break;
          }
        }
        if (valid) {
          chosen[candidate] = true;
          visit([...order, candidate]);
          chosen[candidate] = false;
        }
      }
    }
    visit([]);
    return best;
  }

  for (let sample = 0; sample < 15; sample += 1) {
    let seed = (0x132d8a + sample * 0x10101) >>> 0;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const shapes = Array.from({ length: 6 }, (_, index) => {
      const x = Math.floor(random() * 7) * 8;
      const y = Math.floor(random() * 6) * 10;
      const width = 14 + Math.floor(random() * 4) * 4;
      const height = 14 + Math.floor(random() * 3) * 6;
      return { id: 'sample-' + sample + '-' + index, color: ['#b7462d', '#2f6d79', '#d2a744'][Math.floor(random() * 3)],
        points: [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }] };
    });
    const design = { schemaVersion: 1, shapes };
    assert.equal(optimizeBatches(design).exact.batches, bruteMinimum(shapes), 'six-object permutation oracle sample ' + sample);
  }
});

test('touching edges are not positive-area overlap and positive-area intersections remain ordered', () => {
  const first = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }];
  const touching = [{ x: 4, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 4 }, { x: 4, y: 4 }];
  const overlap = [{ x: 3, y: 0 }, { x: 7, y: 0 }, { x: 7, y: 4 }, { x: 3, y: 4 }];
  assert.equal(interiorsOverlap(first, touching), false);
  assert.equal(interiorsOverlap(first, overlap), true);
  const touchingDesign = validateDesign({ schemaVersion: 1, shapes: [
    { id: 'red', color: '#aa0000', points: first }, { id: 'blue', color: '#0000aa', points: touching }
  ] });
  assert.equal(optimizeBatches(touchingDesign).dependencyCount, 0);
  assert.equal(optimizeBatches({ schemaVersion: 1, shapes: [
    { id: 'red', color: '#aa0000', points: first }, { id: 'blue', color: '#0000aa', points: overlap }
  ] }).dependencyCount, 1);
});

function sampleColor(shapes, order, x, y) {
  let color = null;
  for (const id of order) {
    const shape = shapes.find(candidate => candidate.id === id);
    let positive = false;
    let negative = false;
    for (let index = 0; index < shape.points.length; index += 1) {
      const start = shape.points[index];
      const end = shape.points[(index + 1) % shape.points.length];
      const side = (end.x - start.x) * (y - start.y) - (end.y - start.y) * (x - start.x);
      positive ||= side > 0;
      negative ||= side < 0;
    }
    if (!(positive && negative)) color = shape.color;
  }
  return color;
}

test('exact batched SVG order keeps every sampled point identical to the source paint order', () => {
  for (const design of Object.values(EXAMPLES)) {
    const result = optimizeBatches(design);
    const sourceOrder = design.shapes.map(shape => shape.id);
    const optimizedOrder = result.exact.steps.flatMap(step => step.shapeIds);
    for (let y = 0.5; y < 100; y += 1) {
      for (let x = 0.5; x < 100; x += 1) {
        assert.equal(sampleColor(design.shapes, optimizedOrder, x, y), sampleColor(design.shapes, sourceOrder, x, y));
      }
    }
    const svg = renderOrderSvg(design, result.exact.steps);
    assert.match(svg, /^<svg xmlns=/);
    for (const shape of design.shapes) assert.equal((svg.match(new RegExp(`<polygon id="${shape.id}"`, 'g')) ?? []).length, 1);
  }
});

test('export rejects a complete but visually wrong order that reverses an overlap dependency', () => {
  const design = { schemaVersion: 1, shapes: [
    { id: 'lower', color: '#aa0000', points: [{ x: 5, y: 5 }, { x: 55, y: 5 }, { x: 55, y: 55 }, { x: 5, y: 55 }] },
    { id: 'upper', color: '#0000aa', points: [{ x: 30, y: 30 }, { x: 85, y: 30 }, { x: 85, y: 85 }, { x: 30, y: 85 }] }
  ] };
  assert.throws(() => renderOrderSvg(design, [
    { color: '#0000aa', shapeIds: ['upper'] }, { color: '#aa0000', shapeIds: ['lower'] }
  ]), /先后关系/);
});

test('invalid schedules reject omissions, duplicated or recolored shapes', () => {
  const design = EXAMPLES.diagonalClearance;
  for (const schedule of [
    [{ color: '#b7462d', shapeIds: ['red-under'] }],
    [{ color: '#b7462d', shapeIds: ['red-under', 'red-under'] }, { color: '#2f6d79', shapeIds: ['blue-between'] }, { color: '#b7462d', shapeIds: ['red-later'] }],
    [{ color: '#000000', shapeIds: ['red-under'] }, { color: '#2f6d79', shapeIds: ['blue-between'] }, { color: '#b7462d', shapeIds: ['red-later'] }]
  ]) assert.throws(() => renderOrderSvg(design, schedule));
});

test('strict import rejects duplicate IDs, concavity, collinearity, extra off-board vertices and oversized drafts', () => {
  const invalidDesigns = [
    { schemaVersion: 1, shapes: [EXAMPLES.diagonalClearance.shapes[0], { ...EXAMPLES.diagonalClearance.shapes[1], id: 'red-under' }] },
    { schemaVersion: 1, shapes: [{ id: 'concave', color: '#abcdef', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 3 }, { x: 10, y: 10 }, { x: 0, y: 10 }] }] },
    { schemaVersion: 1, shapes: [{ id: 'collinear', color: '#abcdef', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }] }] },
    { schemaVersion: 1, shapes: [{ id: 'pentagram', color: '#abcdef', points: [{ x: 50, y: 0 }, { x: 80, y: 95 }, { x: 0, y: 36 }, { x: 100, y: 36 }, { x: 20, y: 95 }] }] },
    { schemaVersion: 1, shapes: [{ id: 'offboard', color: '#abcdef', points: [{ x: 0, y: 0 }, { x: 101, y: 0 }, { x: 0, y: 5 }] }] },
    { schemaVersion: 1, shapes: Array.from({ length: 17 }, (_, index) => ({ id: `shape-${index}`, color: '#abcdef', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }] })) }
  ];
  for (const design of invalidDesigns) assert.throws(() => validateDesign(design));
});

test('design and optimization are detached from mutable caller data', () => {
  const input = structuredClone(EXAMPLES.greedyTrap);
  const before = JSON.stringify(input);
  const optimized = optimizeBatches(input);
  optimized.exact.steps[0].shapeIds.length = 0;
  optimized.greedy.steps[0].shapeIds[0] = 'changed';
  const validated = validateDesign(input);
  validated.shapes[0].points[0].x = 1;
  assert.equal(JSON.stringify(input), before);
  assert.equal(optimizeBatches(input).exact.batches, 4);
});

test('one-color and one-shape designs do not pay fictional between-color changes', () => {
  const sameColor = { schemaVersion: 1, shapes: [
    { id: 'a', color: '#123456', points: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }, { x: 1, y: 5 }] },
    { id: 'b', color: '#123456', points: [{ x: 4, y: 4 }, { x: 8, y: 4 }, { x: 8, y: 8 }, { x: 4, y: 8 }] }
  ] };
  const result = optimizeBatches(sameColor);
  assert.deepEqual([result.exact.batches, result.exact.changes, result.dependencyCount], [1, 0, 0]);
  assert.equal(optimizeBatches({ schemaVersion: 1, shapes: [sameColor.shapes[0]] }).exact.batches, 1);
});
