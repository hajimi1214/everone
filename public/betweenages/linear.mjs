import { add, compare, decimal, divide, exact, multiply, subtract } from './rational.mjs';

const ZERO = decimal(0);
const ONE = decimal(1);
const NEGATIVE_ONE = decimal(-1);
const negate = value => multiply(NEGATIVE_ONE, value);

function expressionValue(constraint, point) {
  return subtract(add(multiply(constraint.left, point[0]), multiply(constraint.right, point[1])), constraint.bound);
}

function uniquePoints(points) {
  const seen = new Set();
  return points.filter(point => {
    const key = exact(point[0]) + ',' + exact(point[1]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function clip(points, constraint) {
  if (!points.length) return [];
  const result = [];
  let previous = points.at(-1);
  let previousValue = expressionValue(constraint, previous);
  for (const current of points) {
    const currentValue = expressionValue(constraint, current);
    const previousInside = compare(previousValue, ZERO) <= 0;
    const currentInside = compare(currentValue, ZERO) <= 0;
    if (previousInside !== currentInside) {
      const proportion = divide(previousValue, subtract(previousValue, currentValue));
      result.push([
        add(previous[0], multiply(proportion, subtract(current[0], previous[0]))),
        add(previous[1], multiply(proportion, subtract(current[1], previous[1])))
      ]);
    }
    if (currentInside) result.push(current);
    previous = current;
    previousValue = currentValue;
  }
  return uniquePoints(result);
}

function hasStrictInterior(points, constraints) {
  return points.length > 0 && constraints.every(constraint => !constraint.strict
    || points.some(point => compare(expressionValue(constraint, point), ZERO) < 0));
}

function interval(lower, upper, lowerOpen = false, upperOpen = false) {
  return { lower, upper, lowerOpen, upperOpen };
}

function boundsConstraints(previous, next) {
  return [
    { left: NEGATIVE_ONE, right: ZERO, bound: negate(previous.lower), strict: previous.lowerOpen },
    { left: ONE, right: ZERO, bound: previous.upper, strict: previous.upperOpen },
    { left: ZERO, right: NEGATIVE_ONE, bound: negate(next.lower), strict: false },
    { left: ZERO, right: ONE, bound: next.upper, strict: false },
    { left: ONE, right: NEGATIVE_ONE, bound: ZERO, strict: false }
  ];
}

function project(previous, next, events) {
  const constraints = [...boundsConstraints(previous, next), ...events];
  let polygon = uniquePoints([
    [previous.lower, next.lower], [previous.upper, next.lower],
    [previous.upper, next.upper], [previous.lower, next.upper]
  ]);
  for (const constraint of constraints) {
    polygon = clip(polygon, constraint);
    if (!polygon.length) return null;
  }
  if (!hasStrictInterior(polygon, constraints)) return null;
  let lower = polygon[0][1];
  let upper = lower;
  for (const point of polygon) {
    if (compare(point[1], lower) < 0) lower = point[1];
    if (compare(point[1], upper) > 0) upper = point[1];
  }
  const lowerOpen = !hasStrictInterior(polygon.filter(point => compare(point[1], lower) === 0), constraints);
  const upperOpen = !hasStrictInterior(polygon.filter(point => compare(point[1], upper) === 0), constraints);
  return interval(lower, upper, lowerOpen, upperOpen);
}

function restrict(target, side, value, open) {
  const difference = compare(value, target[side]);
  if (side === 'lower' ? difference > 0 : difference < 0) {
    target[side] = value;
    target[side + 'Open'] = open;
  } else if (difference === 0) target[side + 'Open'] ||= open;
}

function choose(target) {
  if (compare(target.lower, target.upper) > 0 || compare(target.lower, target.upper) === 0 && (target.lowerOpen || target.upperOpen)) return null;
  return target.lowerOpen ? divide(add(target.lower, target.upper), decimal(2)) : target.lower;
}

function previousAt(nextAge, previous, next, events) {
  const candidate = { ...previous };
  for (const constraint of [...boundsConstraints(previous, next), ...events]) {
    const remainder = subtract(constraint.bound, multiply(constraint.right, nextAge));
    const sign = compare(constraint.left, ZERO);
    if (sign === 0) {
      const gap = compare(remainder, ZERO);
      if (gap < 0 || gap === 0 && constraint.strict) return null;
    } else restrict(candidate, sign > 0 ? 'upper' : 'lower', divide(remainder, constraint.left), constraint.strict);
  }
  return choose(candidate);
}

export function createLinearDomain(nodes, events) {
  const controls = nodes.filter(node => node.controls.length > 0);
  const ranges = controls.map(node => interval(decimal(node.lower), decimal(node.upper)));
  const eventExpressions = events.map((event, index) => {
    const rightIndex = controls.findIndex(node => node.depth >= event.depth);
    const segment = Math.max(0, rightIndex - 1);
    const left = controls[segment];
    const right = controls[segment + 1];
    const proportion = divide(subtract(decimal(event.depth), decimal(left.depth)), subtract(decimal(right.depth), decimal(left.depth)));
    return { index, segment, left: subtract(ONE, proportion), right: proportion };
  });
  function agesAtNodes(controlAges) {
    return nodes.map(node => {
      const rightIndex = controls.findIndex(control => control.depth >= node.depth);
      if (controls[rightIndex].depth === node.depth) return controlAges[rightIndex];
      const leftIndex = rightIndex - 1;
      const proportion = divide(subtract(decimal(node.depth), decimal(controls[leftIndex].depth)), subtract(decimal(controls[rightIndex].depth), decimal(controls[leftIndex].depth)));
      return add(controlAges[leftIndex], multiply(proportion, subtract(controlAges[rightIndex], controlAges[leftIndex])));
    });
  }
  function solve(first, last, window) {
    const groups = Array.from({ length: controls.length - 1 }, () => []);
    const start = decimal(window.start);
    const end = decimal(window.end);
    for (const event of eventExpressions) {
      if (event.index < first) groups[event.segment].push({ ...event, bound: start, strict: true });
      else if (event.index < last) {
        groups[event.segment].push({ ...event, bound: end, strict: true });
        groups[event.segment].push({ left: negate(event.left), right: negate(event.right), bound: negate(start), strict: false });
      } else groups[event.segment].push({ left: negate(event.left), right: negate(event.right), bound: negate(end), strict: false });
    }
    const messages = [ranges[0]];
    for (let index = 0; index < groups.length; index += 1) {
      const message = project(messages[index], ranges[index + 1], groups[index]);
      if (!message) return null;
      messages.push(message);
    }
    const ages = Array(controls.length);
    ages[ages.length - 1] = choose(messages.at(-1));
    if (!ages.at(-1)) return null;
    for (let index = controls.length - 2; index >= 0; index -= 1) {
      ages[index] = previousAt(ages[index + 1], messages[index], ranges[index + 1], groups[index]);
      if (!ages[index]) throw new Error('线性控制曲线的投影与回溯不一致。');
    }
    return agesAtNodes(ages);
  }
  return { solve, lower: agesAtNodes(ranges.map(range => range.lower)), upper: agesAtNodes(ranges.map(range => range.upper)) };
}
