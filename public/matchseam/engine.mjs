import {continuousLayout} from './continuous.mjs';

const EPS = 1e-8;
const COORDINATE_SCALE = 1000;

export const SAMPLE = {
  format: 'everone-matchseam', version: 2,
  pieces: [
    {edge: 0, points: [[0, 0], [96, 0], [96, 36], [70, 36], [70, 6], [60, 6], [60, 36], [0, 36]]},
    {edge: 0, points: [[96, 0], [0, 0], [0, 32], [22, 32], [22, 6], [33, 6], [33, 32], [96, 32]]},
  ],
  reverse: true, offset: 4, clearance: 3, divisions: 24, count: 5,
  placement: 'grid', minimumSpacing: 3,
};

const delta = (start, end) => [end[0] - start[0], end[1] - start[1]];
const square = ([horizontal, vertical]) => horizontal ** 2 + vertical ** 2;
const dot = (left, right) => left[0] * right[0] + left[1] * right[1];
const cross = (left, right) => left[0] * right[1] - left[1] * right[0];
const turn = (start, end, point) => cross(delta(start, end), delta(start, point));
const edgesOf = points => points.map((point, index) => [point, points[(index + 1) % points.length]]);
const fail = message => { throw new RangeError(message); };

function whole(value, minimum, maximum, label) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) fail(`${label}须为 ${minimum}–${maximum} 的整数。`);
  return value;
}

function gridCoordinate(value, label) {
  if (!Number.isFinite(value) || value < 0 || value > 190
    || Math.round(value * COORDINATE_SCALE) / COORDINATE_SCALE !== value) {
    fail(`${label}须为 0–190 mm，最多三位小数。`);
  }
  return Math.round(value * COORDINATE_SCALE);
}

function setting(value, minimum, maximum, label) {
  if (!Number.isFinite(value) || value < minimum || value > maximum || Math.round(value * 10) / 10 !== value) {
    fail(`${label}须为 ${minimum}–${maximum} mm，最多一位小数。`);
  }
  return value;
}

function hasPoint(start, end, point) {
  return point.every((coordinate, axis) => coordinate >= Math.min(start[axis], end[axis]) && coordinate <= Math.max(start[axis], end[axis]));
}

function intersects([start, end], [otherStart, otherEnd]) {
  const first = turn(start, end, otherStart);
  const second = turn(start, end, otherEnd);
  const third = turn(otherStart, otherEnd, start);
  const fourth = turn(otherStart, otherEnd, end);
  return (Math.sign(first) * Math.sign(second) < 0 && Math.sign(third) * Math.sign(fourth) < 0)
    || (first === 0 && hasPoint(start, end, otherStart)) || (second === 0 && hasPoint(start, end, otherEnd))
    || (third === 0 && hasPoint(otherStart, otherEnd, start)) || (fourth === 0 && hasPoint(otherStart, otherEnd, end));
}

function validatePiece(piece, index) {
  const name = ['A', 'B'][index];
  if (!piece || !Array.isArray(piece.points) || piece.points.length < 3 || piece.points.length > 20) fail(`${name} 片须有 3–20 个顶点。`);
  const points = Array.from(piece.points, point => {
    if (!Array.isArray(point) || point.length !== 2) fail(`${name} 片的顶点须为 [x,y]。`);
    return [gridCoordinate(point[0], '横坐标'), gridCoordinate(point[1], '纵坐标')];
  });
  if (new Set(points.map(point => point.join(','))).size !== points.length) fail(`${name} 片有重复顶点。`);
  const edges = edgesOf(points);
  for (const [current, [start, end]] of edges.entries()) {
    const next = points[(current + 2) % points.length];
    if (turn(start, end, next) === 0 && dot(delta(start, end), delta(end, next)) < 0) fail(`${name} 片有折回的边。`);
    for (let other = current + 2; other < edges.length; other += 1) {
      if (current === 0 && other === edges.length - 1) continue;
      if (intersects(edges[current], edges[other])) fail(`${name} 片的轮廓自相交或接触。`);
    }
  }
  if (!edges.reduce((area, [start, end]) => area + cross(start, end), 0)) fail(`${name} 片的内部面积为零。`);
  return {edge: whole(piece.edge, 0, points.length - 1, '缝边序号'),
    points: points.map(point => point.map(coordinate => coordinate / COORDINATE_SCALE))};
}

export function validateProject(project) {
  if (!project || project.format !== SAMPLE.format || ![1, 2].includes(project.version) || typeof project.reverse !== 'boolean'
    || !Array.isArray(project.pieces) || project.pieces.length !== 2) fail('不是版本 1 或 2 的合缝项目。');
  const placement = project.version === 1 ? 'grid' : project.placement;
  if (!['grid', 'continuous'].includes(placement)) fail('须明确选择格点或连续位置模式。');
  if (project.version === 1 && (project.placement !== undefined || project.minimumSpacing !== undefined)) fail('连续模式与孔间距须使用版本 2。');
  return {
    format: SAMPLE.format, version: 2, placement,
    minimumSpacing: setting(project.version === 1 ? 3 : project.minimumSpacing, 0.1, 100, '最小孔心间距'),
    pieces: [validatePiece(project.pieces[0], 0), validatePiece(project.pieces[1], 1)],
    reverse: project.reverse, offset: setting(project.offset, 1, 25, '内退距离'),
    clearance: setting(project.clearance, 0.5, 25, '最小边距'),
    divisions: whole(project.divisions, 2, 120, '等分数'), count: whole(project.count, 1, 30, '目标孔数'),
  };
}

function distanceToSegment(point, [start, end]) {
  const edge = delta(start, end);
  const relative = delta(start, point);
  const fraction = Math.max(0, Math.min(1, dot(relative, edge) / square(edge)));
  return Math.hypot(relative[0] - fraction * edge[0], relative[1] - fraction * edge[1]);
}

function contains(point, edges) {
  const [horizontal, vertical] = point;
  let inside = false;
  for (const [start, end] of edges) {
    if ((start[1] > vertical) === (end[1] > vertical)) continue;
    const intercept = start[0] + (end[0] - start[0]) * (vertical - start[1]) / (end[1] - start[1]);
    if (horizontal < intercept) inside = !inside;
  }
  return inside;
}

export function seamFrame(piece) {
  const edges = edgesOf(piece.points);
  const [start, end] = edges[piece.edge];
  const gridPoints = piece.points.map(point => point.map(coordinate => gridCoordinate(coordinate, '轮廓坐标')));
  const gridEdges = edgesOf(gridPoints);
  const gridDirection = delta(...gridEdges[piece.edge]);
  const gridLengthSquared = square(gridDirection);
  const direction = gridDirection.map(coordinate => coordinate / COORDINATE_SCALE);
  const lengthSquared = gridLengthSquared / COORDINATE_SCALE ** 2;
  const length = Math.sqrt(lengthSquared);
  const winding = Math.sign(gridEdges.reduce((area, [from, to]) => area + cross(from, to), 0));
  const normal = [-direction[1] * winding / length, direction[0] * winding / length];
  return {edges, start, end, direction, length, lengthSquared, gridLengthSquared, normal};
}

export function inspect(frame, fraction, offset, clearance) {
  const point = frame.start.map((coordinate, axis) => coordinate + fraction * frame.direction[axis] + offset * frame.normal[axis]);
  let margin = Infinity;
  let nearest = 0;
  for (const [index, edge] of frame.edges.entries()) {
    const distance = distanceToSegment(point, edge);
    if (distance < margin) { margin = distance; nearest = index; }
  }
  if (!contains(point, frame.edges)) return {point, margin, nearest, reason: 'outside'};
  return {point, margin, nearest, reason: margin + EPS < clearance ? 'clearance' : null};
}

function bestSpacing(sites, count, divisions, cap = null) {
  const ticks = [0, ...sites, divisions];
  const rows = Array.from({length: count + 2}, () => new Float64Array(ticks.length).fill(Infinity));
  const parent = rows.map(row => new Int16Array(row.length).fill(-1));
  rows[0][0] = 0;
  for (let hop = 1; hop <= count + 1; hop += 1) {
    const terminal = hop === count + 1;
    for (let next = terminal ? ticks.length - 1 : 1; next < ticks.length - Number(!terminal); next += 1) {
      for (let prev = 0; prev < next; prev += 1) {
        const distance = ticks[next] - ticks[prev];
        if (cap !== null && distance > cap) continue;
        const old = rows[hop - 1][prev];
        const cost = cap === null ? Math.max(old, distance) : old + distance ** 2;
        if (cost < rows[hop][next]) {
          rows[hop][next] = cost;
          parent[hop][next] = prev;
        }
      }
    }
  }
  const selected = [];
  let index = ticks.length - 1;
  for (let hop = count + 1; hop > 1; hop -= 1) {
    index = parent[hop][index];
    selected.push(ticks[index]);
  }
  return {selected: selected.reverse(), cost: rows[count + 1][ticks.length - 1]};
}

export function analyzeProject(input) {
  const project = validateProject(input);
  const frames = project.pieces.map(seamFrame);
  const lengths = frames.map(frame => frame.length);
  if (frames[0].gridLengthSquared !== frames[1].gridLengthSquared) return {project, frames, lengths, status: 'mismatch', sites: [], marks: []};
  const {offset, clearance, divisions, reverse, count} = project;
  const sites = Array.from({length: divisions - 1}, (_, index) => {
    const tick = index + 1;
    const checks = frames.map((frame, side) => inspect(frame, (side && reverse ? divisions - tick : tick) / divisions, offset, clearance));
    return {tick, checks, admissible: checks.every(check => check.reason === null)};
  });
  const common = sites.filter(site => site.admissible).map(site => site.tick);
  const base = {project, frames, lengths, sites, commonCount: common.length};
  if (project.placement === 'continuous') return {...base, ...continuousLayout(frames, project, inspect)};
  if (common.length < count) return {...base, status: 'shortfall', marks: []};
  const {cost: maxGap} = bestSpacing(common, count, divisions);
  const {selected, cost: squaredGapSum} = bestSpacing(common, count, divisions, maxGap);
  const marks = selected.map(tick => ({position: tick * lengths[0] / divisions, checks: sites[tick - 1].checks}));
  return {...base, selected, maxGap, squaredGapSum, marks, status: 'ready'};
}
