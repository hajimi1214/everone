export const PLACEMENT_PRECISION = 1e-6;

const vector = (start, end) => [end[0] - start[0], end[1] - start[1]];
const scalar = (left, right) => left[0] * right[0] + left[1] * right[1];
const wedge = (left, right) => left[0] * right[1] - left[1] * right[0];

function joined(intervals) {
  const result = [];
  for (const [start, end] of intervals.toSorted((left, right) => left[0] - right[0])) {
    if (start > end) continue;
    if (result.length && start <= result.at(-1)[1]) result.at(-1)[1] = Math.max(end, result.at(-1)[1]);
    else result.push([start, end]);
  }
  return result;
}

export function intersectIntervals(left, right) {
  const result = [];
  let first = 0;
  let second = 0;
  while (first < left.length && second < right.length) {
    const start = Math.max(left[first][0], right[second][0]);
    const end = Math.min(left[first][1], right[second][1]);
    if (start <= end) result.push([start, end]);
    if (left[first][1] <= right[second][1]) first += 1;
    else second += 1;
  }
  return joined(result);
}

export function clearanceIntervals(frame, offset, clearance, inspect) {
  const origin = frame.start.map((coordinate, axis) => coordinate + offset * frame.normal[axis]);
  const unit = frame.direction.map(coordinate => coordinate / frame.length);
  const events = [0, frame.length];
  function add(value) {
    if (Number.isFinite(value) && value >= 0 && value <= frame.length) events.push(value);
  }
  for (const [start, end] of frame.edges) {
    const edge = vector(start, end);
    const relative = vector(start, origin);
    const denominator = wedge(edge, unit);
    if (denominator !== 0) {
      const signed = wedge(edge, relative);
      const reach = clearance * Math.hypot(...edge);
      add(-signed / denominator);
      add((reach - signed) / denominator);
      add((-reach - signed) / denominator);
    }
    for (const endpoint of [start, end]) {
      const toCenter = vector(origin, endpoint);
      const projection = scalar(unit, toCenter);
      const perpendicular = wedge(unit, toCenter);
      const discriminant = clearance ** 2 - perpendicular ** 2;
      if (discriminant < 0) continue;
      const radius = Math.sqrt(discriminant);
      add(projection - radius);
      add(projection + radius);
    }
  }
  const sorted = [...new Set(events)].sort((left, right) => left - right);
  const valid = position => inspect(frame, position / frame.length, offset, clearance).reason === null;
  const pieces = [];
  for (const [index, position] of sorted.entries()) {
    if (valid(position)) pieces.push([position, position]);
    const end = sorted[index + 1];
    if (end !== undefined && valid((position + end) / 2)) pieces.push([position, end]);
  }
  return joined(pieces);
}

function layersFor(intervals, length, count, minimumSpacing, maxGap) {
  if (count > 1 && minimumSpacing > maxGap) return null;
  const layers = [intersectIntervals(intervals, [[0, maxGap]])];
  for (let index = 1; index < count; index += 1) {
    if (!layers.at(-1).length) return null;
    const expanded = joined(layers.at(-1).map(([start, end]) => [start + minimumSpacing, end + maxGap]));
    layers.push(intersectIntervals(intervals, expanded));
  }
  const ending = intersectIntervals(layers.at(-1), [[length - maxGap, length]]);
  return ending.length ? {layers, ending} : null;
}

function nearest(intervals, target) {
  return intervals.map(([start, end]) => Math.max(start, Math.min(end, target)))
    .reduce((previous, next) => Math.abs(next - target) < Math.abs(previous - target) ? next : previous);
}

export function placeInIntervals(intervals, length, count, minimumSpacing) {
  const possible = layersFor(intervals, length, count, minimumSpacing, length);
  if (!possible) return {status: 'shortfall'};
  let lower = 0;
  let upper = length;
  for (let step = 0; step < 64 && upper - lower > PLACEMENT_PRECISION; step += 1) {
    const candidate = (lower + upper) / 2;
    if (layersFor(intervals, length, count, minimumSpacing, candidate)) upper = candidate;
    else lower = candidate;
  }
  const {layers, ending} = layersFor(intervals, length, count, minimumSpacing, upper);
  const selected = [nearest(ending, length * count / (count + 1))];
  for (let index = count - 2; index >= 0; index -= 1) {
    const next = selected[0];
    const domain = intersectIntervals(layers[index], [[next - upper, next - minimumSpacing]]);
    if (!domain.length) return {status: 'numerical-limit'};
    selected.unshift(nearest(domain, length * (index + 1) / (count + 1)));
  }
  const gaps = [selected[0], ...selected.slice(1).map((position, index) => position - selected[index]), length - selected.at(-1)];
  return {status: 'ready', distances: selected, gaps, gapBracket: [lower, Math.max(...gaps)], precision: PLACEMENT_PRECISION};
}

export function continuousLayout(frames, project, inspect) {
  const length = frames[0].length;
  const domains = frames.map(frame => clearanceIntervals(frame, project.offset, project.clearance, inspect));
  const second = project.reverse ? domains[1].map(([start, end]) => [length - end, length - start]).reverse() : domains[1];
  const intervals = intersectIntervals(domains[0], second);
  const placement = placeInIntervals(intervals, length, project.count, project.minimumSpacing);
  if (placement.status !== 'ready') return {...placement, intervals, domains, marks: []};
  const marks = placement.distances.map(position => ({position, checks: frames.map((frame, side) => inspect(
    frame, (side && project.reverse ? length - position : position) / length, project.offset, project.clearance,
  ))}));
  if (marks.some(mark => mark.checks.some(check => check.reason !== null))) {
    return {status: 'numerical-limit', intervals, domains, marks: []};
  }
  return {...placement, marks, intervals, domains};
}
