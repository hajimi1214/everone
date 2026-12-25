const q = (numerator, denominator = 1n) => {
  if (denominator === 0n) throw new RangeError('Zero denominator.');
  if (denominator < 0n) [numerator, denominator] = [-numerator, -denominator];
  let left = numerator < 0n ? -numerator : numerator;
  let right = denominator;
  while (right) [left, right] = [right, left % right];
  return { n: numerator / left, d: denominator / left };
};

const parse = value => {
  if (typeof value === 'bigint') return q(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new TypeError('Use safe integers or exact n/d strings.');
    return q(BigInt(value));
  }
  if (typeof value !== 'string' || !/^-?\d+(?:\/-?\d+)?$/.test(value)) throw new TypeError('Expected an integer or exact n/d string.');
  const [numerator, denominator = '1'] = value.split('/');
  return q(BigInt(numerator), BigInt(denominator));
};

const add = (a, b) => q(a.n * b.d + b.n * a.d, a.d * b.d);
const neg = a => q(-a.n, a.d);
const sub = (a, b) => add(a, neg(b));
const mul = (a, b) => q(a.n * b.n, a.d * b.d);
const div = (a, b) => q(a.n * b.d, a.d * b.n);
const abs = a => a.n < 0n ? neg(a) : a;
const cmp = (a, b) => { const difference = a.n * b.d - b.n * a.d; return difference < 0n ? -1 : difference > 0n ? 1 : 0; };
const equal = (a, b) => cmp(a, b) === 0;
const zero = () => q(0n);
const dot = (a, b) => a.reduce((total, value, index) => add(total, mul(value, b[index])), zero());
const key = point => point.map(value => value.n + '/' + value.d).join(',');
const pointCompare = (a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]);
const cross = (a, b, c) => sub(mul(sub(b[0], a[0]), sub(c[1], a[1])), mul(sub(b[1], a[1]), sub(c[0], a[0])));
const point = values => values.map(parse);

function hull(points) {
  const sorted = [...new Map(points.map(value => [key(value), value])).values()].sort(pointCompare);
  if (sorted.length <= 2) return sorted;
  const chain = entries => {
    const result = [];
    for (const value of entries) {
      while (result.length >= 2 && cross(result.at(-2), result.at(-1), value).n <= 0n) result.pop();
      result.push(value);
    }
    result.pop();
    return result;
  };
  return [...chain(sorted), ...chain([...sorted].reverse())];
}

function clip(polygon, normal, limit) {
  if (!polygon.length) return [];
  const result = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const previous = polygon[(index + polygon.length - 1) % polygon.length];
    const current = polygon[index];
    const previousDistance = sub(dot(normal, previous), limit);
    const currentDistance = sub(dot(normal, current), limit);
    const previousInside = previousDistance.n <= 0n;
    const currentInside = currentDistance.n <= 0n;
    if (previousInside !== currentInside) {
      const ratio = div(previousDistance, sub(previousDistance, currentDistance));
      result.push(previous.map((coordinate, axis) => add(coordinate, mul(ratio, sub(current[axis], coordinate)))));
    }
    if (currentInside) result.push(current);
  }
  return hull(result);
}

function intersectStrip(polygon, normal, halfWidth) {
  return clip(clip(polygon, normal, halfWidth), normal.map(neg), halfWidth);
}

function support(polygon, direction) {
  if (!polygon.length) return null;
  return polygon.map(vertex => dot(direction, vertex)).reduce((best, value) => cmp(value, best) > 0 ? value : best);
}

function differenceBody(source) {
  const p = source.map(point);
  return hull(p.flatMap(left => p.map(right => [sub(left[0], right[0]), sub(left[1], right[1])])));
}

function lineIntersection(first, second) {
  const determinant = sub(mul(first.normal[0], second.normal[1]), mul(first.normal[1], second.normal[0]));
  if (determinant.n === 0n) return null;
  return [
    div(sub(mul(first.limit, second.normal[1]), mul(first.normal[1], second.limit)), determinant),
    div(sub(mul(first.normal[0], second.limit), mul(first.limit, second.normal[0])), determinant)
  ];
}

function dualObjective(vertices, g, halfWidth, b) {
  const residualSupport = support(vertices, [sub(g[0], b[0]), sub(g[1], b[1])]);
  return add(residualSupport, mul(halfWidth, add(abs(b[0]), abs(b[1]))));
}

function designDirection(difference, g, halfWidth) {
  if (halfWidth.n === 0n) {
    const cost = add(abs(g[0]), abs(g[1]));
    return { b: g, a: cost.n === 0n ? [q(0n), q(0n)] : g.map(coordinate => div(coordinate, cost)), dualValue: zero(), method: 'zero-noise target-aligned direction' };
  }
  const arrangement = [
    { normal: [q(1n), q(0n)], limit: zero() },
    { normal: [q(0n), q(1n)], limit: zero() }
  ];
  for (let first = 0; first < difference.length; first += 1) {
    for (let second = first + 1; second < difference.length; second += 1) {
      const normal = difference[first].map((coordinate, axis) => sub(coordinate, difference[second][axis]));
      if (!normal.every(coordinate => coordinate.n === 0n)) arrangement.push({ normal, limit: dot(g, normal) });
    }
  }
  const candidates = [[zero(), zero()], g];
  for (let first = 0; first < arrangement.length; first += 1) {
    for (let second = first + 1; second < arrangement.length; second += 1) {
      const intersection = lineIntersection(arrangement[first], arrangement[second]);
      if (intersection) candidates.push(intersection);
    }
  }
  const best = [...new Map(candidates.map(candidate => [key(candidate), candidate])).values()]
    .map(b => ({ b, value: dualObjective(difference, g, halfWidth, b) }))
    .reduce((bestValue, candidate) => !bestValue || cmp(candidate.value, bestValue.value) < 0 ? candidate : bestValue, null);
  const norm = add(abs(best.b[0]), abs(best.b[1]));
  const a = norm.n === 0n ? [q(0n), q(0n)] : best.b.map(coordinate => div(coordinate, norm));
  return { b: best.b, a, dualValue: best.value, method: 'exact support-fan / coordinate-axis intersections' };
}

function ratio(value) { return value.n + (value.d === 1n ? '' : '/' + value.d); }
const formatPoint = value => `[${value.map(ratio).join(', ')}]`;

function originalPosterior(polygon, direction, g, h, reading) {
  const lower = sub(reading, h);
  const upper = add(reading, h);
  const values = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index];
    const next = polygon[(index + 1) % polygon.length];
    const start = dot(direction, current);
    const end = dot(direction, next);
    if (cmp(start, lower) >= 0 && cmp(start, upper) <= 0) values.push(dot(g, current));
    for (const boundary of [lower, upper]) {
      if (cmp(start, boundary) * cmp(end, boundary) < 0) {
        const weight = div(sub(boundary, start), sub(end, start));
        values.push(dot(g, current.map((coordinate, axis) => add(coordinate, mul(weight, sub(next[axis], coordinate))))));
      }
    }
  }
  if (!values.length) return null;
  values.sort(cmp);
  return sub(values.at(-1), values[0]);
}

function originalWorstWidth(polygon, direction, g, r, h) {
  const readings = polygon.flatMap(vertex => [sub(dot(direction, vertex), h), add(dot(direction, vertex), h)]);
  const widths = readings.map(reading => {
    const shared = originalPosterior(polygon, direction, g, h, reading);
    if (shared === null) throw new Error('A vertex-generated reading must be feasible.');
    return add(mul(q(2n), r), shared);
  });
  return widths.reduce((best, value) => cmp(value, best) > 0 ? value : best);
}

function checkExample(example, directionSteps) {
  const p = example.p.map(point);
  const g = point(example.g);
  const r = parse(example.r);
  const h = parse(example.h);
  const halfWidth = mul(q(2n), h);
  const difference = differenceBody(example.p);
  const boxed = clip(clip(clip(clip(difference, [q(1n), q(0n)], halfWidth), [q(-1n), q(0n)], halfWidth), [q(0n), q(1n)], halfWidth), [q(0n), q(-1n)], halfWidth);
  const boxedSupport = support(boxed, g);
  const design = designDirection(difference, g, halfWidth);
  const measuredSupport = support(intersectStrip(difference, design.a, halfWidth), g);
  if (!equal(design.dualValue, boxedSupport) || !equal(measuredSupport, boxedSupport)) throw new Error(`${example.name}: exact primal/dual equality failed.`);
  const worstWidth = add(mul(q(2n), r), measuredSupport);
  if (!equal(originalWorstWidth(p, design.a, g, r, h), worstWidth)) throw new Error(`${example.name}: original-P posterior disagreed at optimal direction.`);
  const gridWidths = Array.from({ length: directionSteps + 1 }, (_unused, index) => {
    const first = q(BigInt(2 * index - directionSteps), BigInt(directionSteps));
    const direction = [first, sub(q(1n), abs(first))];
    const measured = add(mul(q(2n), r), support(intersectStrip(difference, direction, halfWidth), g));
    const original = originalWorstWidth(p, direction, g, r, h);
    if (!equal(measured, original)) throw new Error(`${example.name}: fixed-direction difference-body formula failed.`);
    return original;
  });
  const gridMinimum = gridWidths.reduce((best, value) => cmp(value, best) < 0 ? value : best);
  if (cmp(gridMinimum, worstWidth) < 0) throw new Error(`${example.name}: independent direction grid beat the claimed optimum.`);
  return {
    case: example.name, pVertices: p.length, differenceVertices: difference.length,
    g: formatPoint(g), r: ratio(r), h: ratio(h),
    boxCutsDifferenceBody: difference.some(vertex => cmp(abs(vertex[0]), halfWidth) > 0 || cmp(abs(vertex[1]), halfWidth) > 0),
    dualB: formatPoint(design.b), optimalA: formatPoint(design.a),
    l1Budget: ratio(add(abs(design.a[0]), abs(design.a[1]))),
    boxSupport: ratio(boxedSupport), measuredSupport: ratio(measuredSupport),
    worstWidth: ratio(worstWidth), gridDirections: gridWidths.length,
    independentOriginalPGridMinimum: ratio(gridMinimum)
  };
}

const cases = [
  { name: 'oblique triangle', p: [['0', '0'], ['2', '0'], ['0', '1']], g: ['1', '2'], r: '1/5', h: '1/4' },
  { name: 'box inactive', p: [['-1/10', '-1/10'], ['1/10', '-1/10'], ['1/10', '1/10'], ['-1/10', '1/10']], g: ['1', '1'], r: '1/8', h: '1/2' },
  { name: 'zero noise', p: [['-1', '-1'], ['1', '-1'], ['1', '1'], ['-1', '1']], g: ['1', '2'], r: '1/7', h: '0' },
  { name: 'point region', p: [['2', '-3']], g: ['3', '-4'], r: '1/10', h: '1/5' },
  { name: 'line region', p: [['-1', '0'], ['1', '0']], g: ['1', '1'], r: '1/10', h: '1/4' },
  { name: 'correlated line beats target alignment', p: [['-1', '-1'], ['1', '1']], g: ['1', '-1/2'], r: '0', h: '1/4' },
  { name: 'zero target', p: [['-1', '-1'], ['1', '-1'], ['1', '1'], ['-1', '1']], g: ['0', '0'], r: '1/10', h: '1/4' },
  { name: 'line with zero noise', p: [['-1', '-1'], ['1', '1']], g: ['1', '-1/2'], r: '0', h: '0' }
];

let seed = 0x243f6a88;
const integer = maximum => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % maximum; };
const randomCases = Array.from({ length: 24 }, (_unused, index) => {
  const polygon = hull(Array.from({ length: 5 }, () => point([integer(9) - 4, integer(9) - 4])));
  return { name: 'seeded-' + index, p: polygon.map(vertex => vertex.map(ratio)), g: [integer(9) - 4, integer(9) - 4], r: String(integer(3)) + '/10', h: String(integer(5)) + '/4' };
});

const output = cases.map(example => checkExample(example, 600));
const randomized = randomCases.map(example => checkExample(example, 40));
console.log(JSON.stringify({
  exactPrimalDualChecks: output.length + randomized.length,
  exactFixedDirectionChecks: output.reduce((total, entry) => total + entry.gridDirections + 1, 0) + randomized.reduce((total, entry) => total + entry.gridDirections + 1, 0),
  gridScope: 'Full L1 boundary modulo a ~ -a; grids are cross-checks, not an optimality certificate.',
  results: output, seededRandomCasesPassed: randomized.length
}, null, 2));
