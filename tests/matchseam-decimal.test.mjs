import assert from 'node:assert/strict';
import test from 'node:test';
import {analyzeProject, SAMPLE, seamFrame, validateProject} from '../public/matchseam/engine.mjs';

function decimalProject() {
  return {
    ...structuredClone(SAMPLE), reverse: false,
    pieces: [
      {edge: 0, points: [[1.001, 2.002], [13.004, 2.002], [13.004, 14.005], [1.001, 14.005]]},
      {edge: 0, points: [[100.123, 110.456], [112.126, 110.456], [112.126, 122.459], [100.123, 122.459]]},
    ],
  };
}

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    'expected ' + actual + ' to equal ' + expected + ' within ' + tolerance);
}

test('MS-D01: three-decimal outline coordinates include 0 and 190 mm without changing their values', () => {
  const project = decimalProject();
  project.pieces[0].points = [[0, 0], [190, 0], [190, 189.999], [1.001, 190], [0, 189.999]];
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(project))), project);
});

test('MS-D02: extra precision, nonnumeric coordinates and out-of-range values are rejected rather than rounded', () => {
  for (const value of [0.0001, 1.0001, 189.9999, 0.1 + 0.2, Number.EPSILON, -0.001, 190.001, NaN, Infinity, '1.001', null]) {
    for (const axis of [0, 1]) {
      const project = decimalProject();
      project.pieces[0].points[0][axis] = value;
      assert.throws(() => validateProject(project), /0–190 mm，最多三位小数/, 'coordinate ' + String(value) + ' on axis ' + axis);
      assert.throws(() => seamFrame(project.pieces[0]), /0–190 mm，最多三位小数/, 'direct frame coordinate ' + String(value));
    }
  }
});

test('MS-D03: repeated decimal vertices are rejected before geometry is adopted', () => {
  const project = decimalProject();
  project.pieces[0].points.splice(2, 0, [...project.pieces[0].points[0]]);
  assert.throws(() => validateProject(project), /重复顶点/);
});

test('MS-D04: decimal collinearity rejects an exact backtracking edge despite a nonzero binary determinant', () => {
  const project = decimalProject();
  project.pieces[0].points = [[0.1, 0.2], [0.4, 0.5], [0.3, 0.4], [2, 1], [1, 2]];
  const [start, end, next] = project.pieces[0].points;
  assert.notEqual((end[0] - start[0]) * (next[1] - start[1]) - (end[1] - start[1]) * (next[0] - start[0]), 0);
  assert.throws(() => validateProject(project), /折回的边/);
});

test('MS-D05: fractional crossing and nonadjacent touching edges both reject the whole outline', () => {
  for (const points of [
    [[0.001, 0.002], [30.004, 40.006], [0.001, 40.006], [30.004, 0.002]],
    [[0.1, 0.2], [30.4, 30.5], [30.4, 0.2], [10.2, 10.3], [0.1, 30.5]],
  ]) {
    const project = decimalProject();
    project.pieces[0].points = points;
    assert.throws(() => validateProject(project), /自相交或接触/);
  }
});

test('MS-D06: the smallest nonzero grid triangle retains its interior for either winding', () => {
  const project = decimalProject();
  project.pieces[0] = {edge: 0, points: [[189.998, 189.998], [189.999, 189.998], [189.998, 189.999]]};
  project.pieces[1] = {edge: 1, points: project.pieces[0].points.toReversed()};
  for (const piece of project.pieces) {
    const frame = seamFrame(piece);
    close(frame.length, 0.001);
    assert.equal(frame.normal[1], 1);
  }
  assert.deepEqual(validateProject(project).pieces, project.pieces);
});

test('MS-D07: translated decimal slanted seams compare equal exactly in both placement modes', () => {
  const project = decimalProject();
  project.pieces = [
    {edge: 0, points: [[10.001, 10.002], [40.004, 50.006], [32.004, 56.006], [2.001, 16.002]]},
    {edge: 0, points: [[100.123, 110.456], [130.126, 150.460], [122.126, 156.460], [92.123, 116.456]]},
  ];
  const rawSquares = project.pieces.map(({points}) => points[0].reduce((sum, coordinate, axis) =>
    sum + (points[1][axis] - coordinate) ** 2, 0));
  assert.notEqual(rawSquares[0], rawSquares[1], 'fixture must expose direct floating length comparison');
  for (const placement of ['grid', 'continuous']) {
    const result = analyzeProject({...project, placement});
    assert.equal(result.status, 'ready', placement);
    assert.equal(result.marks.length, project.count);
    for (const length of result.lengths) close(length, 50.005);
    for (const frame of result.frames) close(frame.lengthSquared, 2500.500025);
  }
});

test('MS-D08: a one-unit squared-grid difference stays a mismatch even below floating clearance tolerance', () => {
  const project = decimalProject();
  project.pieces = [
    {edge: 0, points: [[0, 0], [189, 0], [189, 10], [0, 10]]},
    {edge: 0, points: [[0, 0], [189, 0.001], [189, 10.001], [0, 10]]},
  ];
  for (const placement of ['grid', 'continuous']) {
    const result = analyzeProject({...project, placement});
    assert.ok(result.lengths[1] > result.lengths[0] && result.lengths[1] - result.lengths[0] < 1e-8);
    assert.deepEqual({status: result.status, sites: result.sites, marks: result.marks},
      {status: 'mismatch', sites: [], marks: []});
  }
});

test('MS-D09: v1 decimal projects retain the grid upgrade and version-specific option validation', () => {
  const {placement, minimumSpacing, ...legacyFields} = decimalProject();
  const legacy = {...legacyFields, version: 1};
  const upgraded = validateProject(legacy);
  assert.deepEqual(upgraded, {...legacyFields, version: 2, placement: 'grid', minimumSpacing: 3});
  assert.deepEqual(analyzeProject(legacy).selected, analyzeProject(decimalProject()).selected);
  assert.throws(() => validateProject({...legacy, placement: 'continuous'}), /版本 2/);
  assert.throws(() => validateProject({...legacy, minimumSpacing: 3}), /版本 2/);
  assert.equal(placement, 'grid');
  assert.equal(minimumSpacing, 3);
});

test('MS-D10: decimal outlines keep continuous solutions between input grid coordinates with the original precision', () => {
  const project = {...decimalProject(), placement: 'continuous', offset: 5, clearance: 4, minimumSpacing: 2, count: 3};
  const result = analyzeProject(project);
  assert.equal(result.status, 'ready');
  assert.equal(result.precision, 1e-6);
  assert.equal(result.intervals.length, 1);
  close(result.intervals[0][0], 4);
  close(result.intervals[0][1], 8.003);
  assert.ok(result.gapBracket[0] <= 4 && result.gapBracket[1] >= 4);
  assert.ok(result.gapBracket[1] - result.gapBracket[0] <= 1e-6);
  close(result.distances[1], 6.0015, 1e-6);
  assert.notEqual(Math.round(result.distances[1] * 1000) / 1000, result.distances[1]);
  for (const mark of result.marks) {
    for (const [side, check] of mark.checks.entries()) {
      const [left, bottom] = project.pieces[side].points[0];
      const right = project.pieces[side].points[1][0];
      const top = project.pieces[side].points[2][1];
      close(check.point[0] - left, mark.position);
      close(check.point[1] - bottom, project.offset);
      assert.ok(Math.min(check.point[0] - left, right - check.point[0], check.point[1] - bottom, top - check.point[1]) >= 4 - 1e-9);
    }
  }
});

test('MS-D11: decimal support preserves existing count, division, setting and vertex limits', () => {
  for (const [change, message] of [
    [{count: 31}, /目标孔数/], [{count: 0}, /目标孔数/], [{count: 1.5}, /目标孔数/],
    [{divisions: 121}, /等分数/], [{divisions: 1}, /等分数/],
    [{offset: 1.001}, /内退距离/], [{clearance: 0.501}, /最小边距/], [{minimumSpacing: 0.101}, /最小孔心间距/],
  ]) assert.throws(() => validateProject({...decimalProject(), ...change}), message);
  const tooManyVertices = decimalProject();
  tooManyVertices.pieces[0].points = Array.from({length: 21}, (_, index) => [index, 0]);
  assert.throws(() => validateProject(tooManyVertices), /3–20/);
});
