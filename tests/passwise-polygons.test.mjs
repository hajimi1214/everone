import assert from 'node:assert/strict';
import test from 'node:test';
import { convexCells } from '../public/passwise/arrangement.mjs';
import { optimizeBatches } from '../public/passwise/engine.mjs';
import { analyzeVisiblePolygons, renderVisibleSvg } from '../public/passwise/visible.mjs';

const RED = '#b7462d';
const BLUE = '#2f6d79';
const GOLD = '#d2a744';

function shape(id, color, coordinates) {
  return { id, color, points: coordinates.map(([horizontal, vertical]) => ({ x: horizontal, y: vertical })) };
}

function narrowDesign() {
  return { schemaVersion: 1, shapes: [
    shape('thin-red', RED, [[0, 0], [100, 99], [99, 98]]),
    shape('blue-window', BLUE, [[50, 49], [51, 49], [51, 51], [50, 51]])
  ] };
}

function coincidentDesign() {
  return { schemaVersion: 1, shapes: [
    shape('red-first', RED, [[10, 10], [90, 20], [20, 90]]),
    shape('blue-hidden', BLUE, [[10, 10], [90, 20], [20, 90]]),
    shape('red-last', RED, [[10, 10], [90, 20], [20, 90]])
  ] };
}

function touchingDesign() {
  return { schemaVersion: 1, shapes: [
    shape('edge-red', RED, [[0, 0], [4, 0], [0, 4]]),
    shape('edge-blue', BLUE, [[4, 0], [4, 4], [0, 4]]),
    shape('vertex-red', RED, [[4, 4], [8, 4], [4, 8]])
  ] };
}

function slantedDesign() {
  return { schemaVersion: 1, shapes: [
    shape('red-under', RED, [[10, 10], [45, 10], [10, 45]]),
    shape('blue-bridge', BLUE, [[20, 15], [80, 20], [75, 75], [15, 70]]),
    shape('red-over', RED, [[60, 40], [95, 40], [95, 85]]),
    shape('gold-diamond', GOLD, [[35, 30], [60, 45], [45, 70], [20, 55]]),
    shape('red-repeat', RED, [[60, 40], [95, 40], [95, 85]])
  ] };
}

function greatestCommonDivisor(first, second) {
  first = first < 0n ? -first : first;
  second = second < 0n ? -second : second;
  while (second) [first, second] = [second, first % second];
  return first;
}

function rationalPoint(horizontal, vertical, denominator = 1n) {
  assert.notEqual(denominator, 0n, 'oracle point must have a finite denominator');
  const divisor = greatestCommonDivisor(greatestCommonDivisor(horizontal, vertical), denominator)
    * (denominator < 0n ? -1n : 1n);
  return { x: horizontal / divisor, y: vertical / divisor, denominator: denominator / divisor };
}

function edgeLine(start, end) {
  return { horizontal: BigInt(start.y - end.y), vertical: BigInt(end.x - start.x),
    constant: BigInt(start.x * end.y - end.x * start.y) };
}

function lineValue(line, point) {
  return line.horizontal * point.x + line.vertical * point.y + line.constant * point.denominator;
}

function pointRelation(points, point) {
  const values = points.map((start, index) => lineValue(edgeLine(start, points[(index + 1) % points.length]), point));
  if (values.some(value => value > 0n) && values.some(value => value < 0n)) return 'outside';
  return values.some(value => value === 0n) ? 'boundary' : 'inside';
}

function clipHalfPlane(polygon, line, side) {
  const clipped = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const start = polygon[index];
    const end = polygon[(index + 1) % polygon.length];
    const startValue = lineValue(line, start) * side;
    const endValue = lineValue(line, end) * side;
    if (startValue >= 0n) clipped.push(start);
    if (startValue * endValue < 0n) {
      clipped.push(rationalPoint(
        startValue * end.x - endValue * start.x,
        startValue * end.y - endValue * start.y,
        startValue * end.denominator - endValue * start.denominator
      ));
    }
  }
  return clipped;
}

function hasInterior(polygon) {
  if (polygon.length < 3) return false;
  const origin = polygon[0];
  return polygon.slice(1, -1).some((middle, index) => {
    const end = polygon[index + 2];
    return (middle.x * origin.denominator - origin.x * middle.denominator)
      * (end.y * origin.denominator - origin.y * end.denominator)
      !== (middle.y * origin.denominator - origin.y * middle.denominator)
      * (end.x * origin.denominator - origin.x * end.denominator);
  });
}

function interiorPoint(polygon) {
  const denominator = polygon.reduce((product, point) => product * point.denominator, 1n);
  return rationalPoint(
    polygon.reduce((sum, point) => sum + point.x * (denominator / point.denominator), 0n),
    polygon.reduce((sum, point) => sum + point.y * (denominator / point.denominator), 0n),
    denominator * BigInt(polygon.length)
  );
}

function independentCells(shapes) {
  let cells = [[[0n, 0n], [100n, 0n], [100n, 100n], [0n, 100n]]
    .map(([horizontal, vertical]) => rationalPoint(horizontal, vertical))];
  for (const polygon of shapes) {
    for (let index = 0; index < polygon.points.length; index += 1) {
      const line = edgeLine(polygon.points[index], polygon.points[(index + 1) % polygon.points.length]);
      cells = cells.flatMap(cell => [clipHalfPlane(cell, line, 1n), clipHalfPlane(cell, line, -1n)].filter(hasInterior));
    }
  }
  return cells.map(interiorPoint).map(point => shapes.flatMap((polygon, index) =>
    pointRelation(polygon.points, point) === 'inside' ? [index] : []));
}

function finalColors(shapes, cells, order) {
  return cells.map(covering => {
    const last = order.findLast(index => covering.includes(index));
    return last === undefined ? null : shapes[last].color;
  });
}

function allPermutationOracle(shapes) {
  const cells = independentCells(shapes);
  const source = shapes.map((polygon, index) => index);
  const target = finalColors(shapes, cells, source);
  let minimum = Infinity;
  let permutations = 0;
  function visit(order, remaining) {
    if (!remaining.length) {
      permutations += 1;
      if (finalColors(shapes, cells, order).every((color, index) => color === target[index])) {
        const batches = order.reduce((total, index, position) =>
          total + Number(position === 0 || shapes[order[position - 1]].color !== shapes[index].color), 0);
        minimum = Math.min(minimum, batches);
      }
      return;
    }
    for (const candidate of remaining) visit([...order, candidate], remaining.filter(index => index !== candidate));
  }
  visit([], source);
  return { minimum, permutations, cells, target };
}

function regionSignatures(regions) {
  return regions.map(({ coveringMask, targetMask, targetColor }) => ({ coveringMask, targetMask, targetColor }))
    .sort((first, second) => first.coveringMask - second.coveringMask);
}

test('PW-P01: exact rational witnesses retain the 101/19800-area slanted intersection', () => {
  const raw = narrowDesign();
  const result = convexCells(raw);
  assert.deepEqual(regionSignatures(result.regions), [
    { coveringMask: 1, targetMask: 1, targetColor: RED },
    { coveringMask: 2, targetMask: 2, targetColor: BLUE },
    { coveringMask: 3, targetMask: 2, targetColor: BLUE }
  ]);
  for (const region of result.regions) {
    for (const coordinate of [region.witness.x, region.witness.y]) {
      assert.equal(coordinate.length, 2);
      assert.equal(typeof coordinate[0], 'string');
      assert.equal(typeof coordinate[1], 'string');
      assert.match(coordinate[0], /^-?\d+$/);
      assert.match(coordinate[1], /^[1-9]\d*$/);
    }
    const [horizontal, horizontalDenominator] = region.witness.x.map(BigInt);
    const [vertical, verticalDenominator] = region.witness.y.map(BigInt);
    const point = rationalPoint(horizontal * verticalDenominator, vertical * horizontalDenominator,
      horizontalDenominator * verticalDenominator);
    const relations = raw.shapes.map(polygon => pointRelation(polygon.points, point));
    assert.ok(!relations.includes('boundary'), 'a region witness must lie in an open two-dimensional region');
    assert.equal(relations.reduce((mask, relation, index) => mask | (relation === 'inside' ? 1 << index : 0), 0),
      region.coveringMask, 'rational witness must independently reproduce its covering mask');
  }
});

test('PW-P02: identical red-blue-red triangles need two visible batches versus three pairwise batches', () => {
  const raw = coincidentDesign();
  const result = analyzeVisiblePolygons(raw);
  const svg = renderVisibleSvg(raw, result.exact.steps);
  assert.deepEqual({
    pairwise: optimizeBatches(raw).exact.batches, visible: result.exact.batches,
    scheduled: result.exact.steps.flatMap(step => step.shapeIds.map(id => [id, step.color])).sort(),
    exported: [...svg.matchAll(/<polygon id="([^"]+)"[^>]* fill="([^"]+)"/g)]
      .map(match => [match[1], match[2]]).sort()
  }, {
    pairwise: 3, visible: 2,
    scheduled: raw.shapes.map(polygon => [polygon.id, polygon.color]).sort(),
    exported: raw.shapes.map(polygon => [polygon.id, polygon.color]).sort()
  });
});

test('PW-P03: shared diagonal edges and vertex tangencies create no positive-area overlap region', () => {
  const raw = touchingDesign();
  assert.match(renderVisibleSvg(raw, [
    { color: BLUE, shapeIds: ['edge-blue'] },
    { color: RED, shapeIds: ['edge-red', 'vertex-red'] }
  ]), /^<svg xmlns=/);
  assert.deepEqual({
    regions: regionSignatures(convexCells(raw).regions),
    batches: analyzeVisiblePolygons(raw).exact.batches
  }, {
    regions: [
      { coveringMask: 1, targetMask: 1, targetColor: RED },
      { coveringMask: 2, targetMask: 2, targetColor: BLUE },
      { coveringMask: 4, targetMask: 4, targetColor: RED }
    ],
    batches: 2
  });
});

test('PW-P04: reversing all or selected polygon windings preserves exact visibility and the four-batch optimum', () => {
  const raw = slantedDesign();
  const expected = regionSignatures(convexCells(raw).regions);
  for (const reverse of [() => true, index => index % 2 === 0]) {
    const changed = structuredClone(raw);
    changed.shapes.forEach((polygon, index) => { if (reverse(index)) polygon.points.reverse(); });
    assert.deepEqual({
      regions: regionSignatures(convexCells(changed).regions),
      batches: analyzeVisiblePolygons(changed).exact.batches
    }, { regions: expected, batches: 4 });
  }
});

test('PW-P05: SVG export rejects an order whose only color error lies in the narrow rational intersection', () => {
  const raw = narrowDesign();
  assert.match(renderVisibleSvg(raw, [
    { color: RED, shapeIds: ['thin-red'] },
    { color: BLUE, shapeIds: ['blue-window'] }
  ]), /^<svg xmlns=/);
  assert.throws(() => renderVisibleSvg(raw, [
    { color: BLUE, shapeIds: ['blue-window'] },
    { color: RED, shapeIds: ['thin-red'] }
  ]), /最终实色/);
});

test('PW-P06: all small-scene permutations agree with an independent BigInt supporting-line clipping oracle', () => {
  const exposed = slantedDesign();
  exposed.shapes = exposed.shapes.slice(0, 3);
  const cases = [
    { label: 'hidden identical triangles', raw: coincidentDesign(), minimum: 2, permutations: 6 },
    { label: 'narrow rational intersection', raw: narrowDesign(), minimum: 2, permutations: 2 },
    { label: 'exposed alternating colors', raw: exposed, minimum: 3, permutations: 6 },
    { label: 'slanted five-object scene', raw: slantedDesign(), minimum: 4, permutations: 120 }
  ];
  for (const entry of cases) {
    const oracle = allPermutationOracle(entry.raw.shapes);
    const result = analyzeVisiblePolygons(entry.raw);
    const order = result.exact.steps.flatMap(step => step.shapeIds.map(id => {
      const index = entry.raw.shapes.findIndex(polygon => polygon.id === id);
      assert.ok(index >= 0 && entry.raw.shapes[index].color === step.color, entry.label + ': original object/color required');
      return index;
    }));
    assert.deepEqual({
      oracleMinimum: oracle.minimum, permutations: oracle.permutations, solverMinimum: result.exact.batches,
      reportedSteps: result.exact.steps.length,
      objects: order.toSorted((first, second) => first - second),
      colors: finalColors(entry.raw.shapes, oracle.cells, order)
    }, {
      oracleMinimum: entry.minimum, permutations: entry.permutations, solverMinimum: entry.minimum,
      reportedSteps: entry.minimum,
      objects: entry.raw.shapes.map((polygon, index) => index),
      colors: oracle.target
    }, entry.label);
  }
});
