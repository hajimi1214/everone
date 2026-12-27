import assert from 'node:assert/strict';
import test from 'node:test';
import {clearanceIntervals, placeInIntervals} from '../public/matchseam/continuous.mjs';
import {analyzeProject, inspect, SAMPLE, seamFrame} from '../public/matchseam/engine.mjs';

const rectangle = (length, height) => ({edge: 0, points: [[0, 0], [length, 0], [length, height], [0, height]]});
const notched = (length, left, right, depth, height) => ({
  edge: 0, points: [[0, 0], [length, 0], [length, height], [right, height], [right, depth], [left, depth], [left, height], [0, height]],
});

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    'expected ' + actual + ' to equal ' + expected + ' within ' + tolerance);
}

function closeIntervals(actual, expected) {
  assert.equal(actual.length, expected.length);
  for (const [index, interval] of expected.entries()) {
    close(actual[index][0], interval[0]);
    close(actual[index][1], interval[1]);
  }
}

function optimal(result, expected) {
  assert.equal(result.status, 'ready');
  assert.equal(result.precision, 1e-6);
  const [lower, upper] = result.gapBracket;
  assert.ok(lower <= expected + 1e-10, 'lower bracket must not exclude the analytic optimum');
  assert.ok(upper >= expected - 1e-10, 'upper bracket must not exclude the analytic optimum');
  assert.ok(upper >= lower && upper - lower <= 1e-6 + 1e-10, 'gap bracket must be at most 1e-6 wide');
  close(Math.max(...result.gaps), upper);
}

function exhaustiveSites(sites, length, count, minimumSpacing) {
  let minimum = Infinity;
  function visit(start, chosen) {
    if (chosen.length === count) {
      const gaps = [chosen[0], ...chosen.slice(1).map((position, index) => position - chosen[index]), length - chosen.at(-1)];
      minimum = Math.min(minimum, Math.max(...gaps));
      return;
    }
    for (let index = start; index < sites.length; index += 1) {
      if (chosen.length && sites[index] - chosen.at(-1) < minimumSpacing) continue;
      visit(index + 1, [...chosen, sites[index]]);
    }
  }
  visit(0, []);
  return minimum;
}

function independentMargin(point, points) {
  let winding = 0;
  let margin = Infinity;
  for (const [index, start] of points.entries()) {
    const end = points[(index + 1) % points.length];
    const horizontal = end[0] - start[0];
    const vertical = end[1] - start[1];
    const relativeX = point[0] - start[0];
    const relativeY = point[1] - start[1];
    const determinant = horizontal * relativeY - vertical * relativeX;
    if (start[1] <= point[1] && end[1] > point[1] && determinant > 0) winding += 1;
    if (start[1] > point[1] && end[1] <= point[1] && determinant < 0) winding -= 1;
    const projection = horizontal * relativeX + vertical * relativeY;
    const squaredLength = horizontal ** 2 + vertical ** 2;
    const distance = projection <= 0 ? Math.hypot(relativeX, relativeY)
      : projection >= squaredLength ? Math.hypot(point[0] - end[0], point[1] - end[1])
      : Math.abs(determinant) / Math.sqrt(squaredLength);
    margin = Math.min(margin, distance);
  }
  return {inside: winding !== 0, margin};
}

test('v2 defaults and rectangular clearance give the analytic endpoint-constrained optimum', () => {
  assert.equal(SAMPLE.version, 2);
  assert.equal(SAMPLE.placement, 'grid');
  assert.equal(SAMPLE.minimumSpacing, 3);
  const piece = rectangle(12, 12);
  closeIntervals(clearanceIntervals(seamFrame(piece), 5, 4, inspect), [[4, 8]]);
  const result = analyzeProject({...SAMPLE, pieces: [piece, piece], reverse: false, placement: 'continuous',
    offset: 5, clearance: 4, minimumSpacing: 2, count: 3});
  optimal(result, 4);
  for (const [index, position] of [4, 6, 8].entries()) close(result.distances[index], position, 1e-6);
  const unrestricted = placeInIntervals([[2, 10]], 12, 3, 1);
  optimal(unrestricted, 3);
  for (const [index, position] of [3, 6, 9].entries()) close(unrestricted.distances[index], position, 1e-6);
});

test('a concave notch has analytic circular capsule crossings rather than a rectangular exclusion', () => {
  const frame = seamFrame(notched(20, 8, 12, 6, 12));
  const radius = Math.sqrt(3 ** 2 - (6 - 4) ** 2);
  const expected = [[3, 8 - radius], [12 + radius, 17]];
  closeIntervals(clearanceIntervals(frame, 4, 3, inspect), expected);
  for (const boundary of [8 - radius, 12 + radius]) {
    close(independentMargin([boundary, 4], frame.edges.map(([start]) => start)).margin, 3);
    assert.equal(inspect(frame, boundary / 20, 4, 3).reason, null);
  }
  assert.equal(inspect(frame, (8 - radius + 1e-5) / 20, 4, 3).reason, 'clearance');
  assert.equal(inspect(frame, (12 + radius - 1e-5) / 20, 4, 3).reason, 'clearance');
});

test('tangent capsules do not cut the domain and an isolated allowed point remains usable', () => {
  closeIntervals(clearanceIntervals(seamFrame(notched(30, 9, 15, 10, 20)), 5, 5, inspect), [[5, 25]]);
  const frame = seamFrame(notched(30, 9, 15, 8, 20));
  const intervals = clearanceIntervals(frame, 5, 5, inspect);
  closeIntervals(intervals, [[5, 5], [19, 25]]);
  assert.equal(inspect(frame, 5 / 30, 5, 5).reason, null);
  assert.notEqual(inspect(frame, (5 - 1e-5) / 30, 5, 5).reason, null);
  assert.notEqual(inspect(frame, (5 + 1e-5) / 30, 5, 5).reason, null);
  const result = placeInIntervals(intervals, 30, 2, 10);
  optimal(result, 14);
  close(result.distances[0], 5);
  close(result.distances[1], 19, 1e-6);
});

test('winding reversal, paired seam reversal and rigid motion preserve the physical safe layout', () => {
  const piece = notched(24, 7, 11, 6, 12);
  const expected = [[3, 7 - Math.sqrt(5)], [11 + Math.sqrt(5), 21]];
  const reversed = {edge: piece.points.length - 2, points: piece.points.toReversed()};
  closeIntervals(clearanceIntervals(seamFrame(reversed), 4, 3, inspect), expected.toReversed().map(([start, end]) => [24 - end, 24 - start]));
  const project = {...SAMPLE, placement: 'continuous', pieces: [piece, piece], reverse: false,
    offset: 4, clearance: 3, minimumSpacing: 3, count: 3};
  const ordinary = analyzeProject(project);
  const paired = analyzeProject({...project, pieces: [piece, reversed], reverse: true});
  const transform = ([horizontal, vertical]) => [50 - vertical, 20 + horizontal];
  const moved = analyzeProject({...project, pieces: [piece, reversed].map(part => ({...part, points: part.points.map(transform)})), reverse: true});
  for (const result of [ordinary, paired, moved]) {
    optimal(result, 4 + 2 * Math.sqrt(5));
    closeIntervals(result.intervals, expected);
    for (const [index, mark] of result.marks.entries()) {
      close(mark.position, ordinary.marks[index].position, 2e-6);
      for (const axis of [0, 1]) close(mark.checks[0].point[axis], mark.checks[1].point[axis]);
    }
  }
  for (const [index, mark] of ordinary.marks.entries()) {
    const expectedPoint = transform(mark.checks[0].point);
    for (const axis of [0, 1]) close(moved.marks[index].checks[0].point[axis], expectedPoint[axis], 2e-6);
  }
});

test('minimum spacing detects a real packing shortfall and retains alternative reachable components', () => {
  assert.equal(placeInIntervals([[1, 3], [9, 11]], 12, 3, 3).status, 'shortfall');
  const acrossComponents = placeInIntervals([[2, 2], [4, 4], [7, 7]], 9, 2, 5);
  optimal(acrossComponents, 5);
  assert.deepEqual(acrossComponents.distances, [2, 7]);
  const backtracked = placeInIntervals([[1, 2], [4, 5], [9, 10]], 12, 3, 4);
  optimal(backtracked, 4);
  for (const [index, position] of [1, 5, 9].entries()) close(backtracked.distances[index], position, 1e-6);
  const piece = rectangle(10, 10);
  const impossible = analyzeProject({...SAMPLE, pieces: [piece, piece], placement: 'continuous',
    offset: 5, clearance: 4, minimumSpacing: 3, count: 2});
  assert.equal(impossible.status, 'shortfall');
  assert.deepEqual(impossible.marks, []);
  closeIntervals(impossible.intervals, [[4, 6]]);
});

test('continuous reachability agrees with exhaustive combinations on independently finite safe sets', () => {
  const sites = [1, 2.5, 4, 6.5, 9];
  const intervals = Object.freeze(sites.map(position => Object.freeze([position, position])));
  for (const count of [1, 2, 3, 4]) {
    for (const minimumSpacing of [0.5, 2.5, 4]) {
      const expected = exhaustiveSites(sites, 10, count, minimumSpacing);
      const result = placeInIntervals(intervals, 10, count, minimumSpacing);
      if (!Number.isFinite(expected)) {
        assert.equal(result.status, 'shortfall');
        continue;
      }
      optimal(result, expected);
      assert.equal(result.distances.length, count);
      for (const [index, position] of result.distances.entries()) {
        assert.ok(sites.includes(position), 'selected mark must belong to an original isolated site');
        if (index) assert.ok(position - result.distances[index - 1] >= minimumSpacing);
      }
      const actualGaps = [result.distances[0], ...result.distances.slice(1).map((position, index) => position - result.distances[index]), 10 - result.distances.at(-1)];
      assert.deepEqual(result.gaps, actualGaps);
      close(Math.max(...actualGaps), expected, 1e-6);
    }
  }
  assert.deepEqual(intervals, sites.map(position => [position, position]));
});

test('every returned paired mark independently lies inside both outlines with the requested edge clearance', () => {
  const projects = [
    {...SAMPLE, placement: 'continuous'},
    {...SAMPLE, placement: 'continuous', reverse: false, minimumSpacing: 1.5, count: 4},
    {...SAMPLE, placement: 'continuous', pieces: [rectangle(18, 12), rectangle(18, 12)],
      offset: 4, clearance: 3, count: 3, minimumSpacing: 3},
  ];
  for (const project of projects) {
    const result = analyzeProject(project);
    assert.equal(result.status, 'ready');
    assert.equal(result.marks.length, project.count);
    for (const [index, mark] of result.marks.entries()) {
      if (index) assert.ok(mark.position - result.marks[index - 1].position >= project.minimumSpacing - 1e-9);
      for (const [side, piece] of project.pieces.entries()) {
        const check = mark.checks[side];
        const independent = independentMargin(check.point, piece.points);
        assert.ok(independent.inside);
        assert.ok(independent.margin >= project.clearance - 2e-8);
        close(check.margin, independent.margin);
        assert.equal(check.reason, null);
        const start = piece.points[piece.edge];
        const end = piece.points[(piece.edge + 1) % piece.points.length];
        const edgeLength = Math.hypot(end[0] - start[0], end[1] - start[1]);
        const fromStart = ((check.point[0] - start[0]) * (end[0] - start[0])
          + (check.point[1] - start[1]) * (end[1] - start[1])) / edgeLength;
        close(fromStart, side && project.reverse ? edgeLength - mark.position : mark.position);
        const fromSeam = Math.abs((end[0] - start[0]) * (check.point[1] - start[1])
          - (end[1] - start[1]) * (check.point[0] - start[0])) / edgeLength;
        close(fromSeam, project.offset);
      }
    }
  }
});

test('a coarse grid has too few marks while continuous placement fits the analytic two-endpoint layout', () => {
  const piece = rectangle(10, 10);
  const project = {...SAMPLE, pieces: [piece, piece], offset: 5, clearance: 4,
    divisions: 2, minimumSpacing: 2, count: 2};
  const grid = analyzeProject({...project, placement: 'grid'});
  assert.equal(grid.status, 'shortfall');
  assert.equal(grid.commonCount, 1);
  assert.deepEqual(grid.marks, []);
  const continuous = analyzeProject({...project, placement: 'continuous'});
  optimal(continuous, 4);
  closeIntervals(continuous.intervals, [[4, 6]]);
  for (const [index, position] of [4, 6].entries()) close(continuous.marks[index].position, position, 1e-6);
});
