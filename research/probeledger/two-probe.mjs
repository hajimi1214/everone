const q = (numerator, denominator = 1n) => {
  if (denominator === 0n) throw new RangeError('zero denominator');
  if (denominator < 0n) [numerator, denominator] = [-numerator, -denominator];
  let left = numerator < 0n ? -numerator : numerator;
  let right = denominator;
  while (right) [left, right] = [right, left % right];
  return { numerator: numerator / left, denominator: denominator / left };
};

const parse = value => {
  if (typeof value === 'bigint') return q(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new TypeError('numbers must be safe integers in this experiment');
    return q(BigInt(value));
  }
  if (typeof value !== 'string' || !/^-?\d+(?:\/-?\d+)?$/.test(value)) throw new TypeError('expected exact integer or n/d');
  const [numerator, denominator = '1'] = value.split('/');
  return q(BigInt(numerator), BigInt(denominator));
};

const add = (first, second) => q(first.numerator * second.denominator + second.numerator * first.denominator, first.denominator * second.denominator);
const neg = value => q(-value.numerator, value.denominator);
const sub = (first, second) => add(first, neg(second));
const mul = (first, second) => q(first.numerator * second.numerator, first.denominator * second.denominator);
const div = (first, second) => q(first.numerator * second.denominator, first.denominator * second.numerator);
const abs = value => value.numerator < 0n ? neg(value) : value;
const cmp = (first, second) => {
  const difference = first.numerator * second.denominator - second.numerator * first.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
};
const equal = (first, second) => cmp(first, second) === 0;
const zero = () => q(0n);
const dot = (first, second) => first.reduce((total, value, index) => add(total, mul(value, second[index])), zero());
const exact = value => ({ numerator: String(value.numerator), denominator: String(value.denominator) });
const ratio = value => value.numerator + (value.denominator === 1n ? '' : '/' + value.denominator);
const pointKey = point => point.map(ratio).join(',');
const pointCompare = (first, second) => cmp(first[0], second[0]) || cmp(first[1], second[1]);
const cross = (first, second, third) => sub(mul(sub(second[0], first[0]), sub(third[1], first[1])), mul(sub(second[1], first[1]), sub(third[0], first[0])));

function hull(points) {
  const sorted = [...new Map(points.map(point => [pointKey(point), point])).values()].sort(pointCompare);
  if (sorted.length <= 2) return sorted;
  const chain = entries => {
    const result = [];
    for (const point of entries) {
      while (result.length >= 2 && cross(result.at(-2), result.at(-1), point).numerator <= 0n) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  };
  return [...chain(sorted), ...chain([...sorted].reverse())];
}

function clip(polygon, normal, limit) {
  if (!polygon.length) return [];
  const clipped = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const previous = polygon[(index + polygon.length - 1) % polygon.length];
    const current = polygon[index];
    const previousDistance = sub(dot(normal, previous), limit);
    const currentDistance = sub(dot(normal, current), limit);
    const previousInside = previousDistance.numerator <= 0n;
    const currentInside = currentDistance.numerator <= 0n;
    if (previousInside !== currentInside) {
      const interpolation = div(previousDistance, sub(previousDistance, currentDistance));
      clipped.push(previous.map((coordinate, axis) => add(coordinate, mul(interpolation, sub(current[axis], coordinate)))));
    }
    if (currentInside) clipped.push(current);
  }
  return hull(clipped);
}

function support(polygon, direction) {
  if (!polygon.length) return null;
  return polygon.map(vertex => dot(direction, vertex)).reduce((best, value) => cmp(value, best) > 0 ? value : best);
}

function differenceBody(vertices) {
  return hull(vertices.flatMap(left => vertices.map(right => left.map((coordinate, axis) => sub(coordinate, right[axis])))));
}

function cutByMeasurement(polygon, measurement) {
  const halfWidth = mul(q(2n), measurement.h);
  const direction = measurement.a;
  return clip(clip(polygon, direction, halfWidth), direction.map(neg), halfWidth);
}

function l1Norm(direction) { return add(abs(direction[0]), abs(direction[1])); }
function formatPoint(point) { return point.map(ratio); }

function analyzePair(example, first, second) {
  const d = differenceBody(example.p);
  const baselineShared = support(d, example.g);
  const firstBody = cutByMeasurement(d, first);
  const pairBody = cutByMeasurement(firstBody, second);
  const reversedBody = cutByMeasurement(cutByMeasurement(d, second), first);
  const firstShared = support(firstBody, example.g);
  const pairShared = support(pairBody, example.g);
  const reversedShared = support(reversedBody, example.g);
  if (pairShared === null || reversedShared === null) throw new Error(`${first.id}/${second.id}: empty pair body`);
  if (!equal(pairShared, reversedShared)) throw new Error(`${first.id}/${second.id}: order changed exact width`);
  if (cmp(pairShared, firstShared) > 0) throw new Error(`${first.id}/${second.id}: second measurement widened the feasible body`);
  const baselineWidth = add(mul(q(2n), example.r), baselineShared);
  const firstWidth = add(mul(q(2n), example.r), firstShared);
  const pairWidth = add(mul(q(2n), example.r), pairShared);
  return {
    pair: [first.id, second.id],
    directions: [formatPoint(first.a), formatPoint(second.a)],
    budgets: [ratio(first.budget), ratio(second.budget)],
    l1Norms: [ratio(l1Norm(first.a)), ratio(l1Norm(second.a))],
    baselineSharedWidth: ratio(baselineShared),
    firstSharedWidth: ratio(firstShared),
    pairSharedWidth: ratio(pairShared),
    baselineTargetWidth: ratio(baselineWidth),
    firstTargetWidth: ratio(firstWidth),
    pairTargetWidth: ratio(pairWidth),
    secondStrictlyImproves: cmp(pairWidth, firstWidth) < 0,
    repeatedDirectionIneffective: pointKey(first.a) === pointKey(second.a) && equal(first.h, second.h) && equal(pairShared, firstShared),
    orderIndependent: equal(pairShared, reversedShared),
    dVertices: d.length,
    pairVertices: pairBody.length
  };
}

function makeMeasurement(id, a, h, budget = '1') {
  const direction = a.map(parse);
  const limit = parse(budget);
  if (cmp(l1Norm(direction), limit) > 0) throw new Error(`${id}: direction exceeds coefficient budget`);
  return { id, a: direction, h: parse(h), budget: limit };
}

function runExample(example, pairs) {
  const reports = pairs.map(([first, second]) => analyzePair(example, first, second));
  const strictImprovement = reports.filter(report => report.secondStrictlyImproves).length;
  const ineffectiveRepeat = reports.filter(report => report.repeatedDirectionIneffective).length;
  const orderChecks = reports.filter(report => report.orderIndependent).length;
  if (!strictImprovement) throw new Error(`${example.name}: no strict second-measurement improvement was found`);
  if (!ineffectiveRepeat) throw new Error(`${example.name}: no ineffective repeated direction was found`);
  if (orderChecks !== reports.length) throw new Error(`${example.name}: an order-independence check failed`);
  return {
    name: example.name,
    pVertices: example.p.length,
    g: formatPoint(example.g),
    r: ratio(example.r),
    reports,
    strictSecondImprovements: strictImprovement,
    ineffectiveRepeatedDirections: ineffectiveRepeat,
    orderIndependentPairs: orderChecks
  };
}

const x = makeMeasurement('axis-x', ['1', '0'], '1/4');
const y = makeMeasurement('axis-y', ['0', '1'], '1/4');
const target = makeMeasurement('target-aligned', ['1/2', '1/2'], '1/4');
const oblique = makeMeasurement('oblique', ['2/3', '1/3'], '1/4');
const repeatedX = makeMeasurement('axis-x-repeat', ['1', '0'], '1/4');

const examples = [
  {
    name: 'square axes and diagonals',
    p: [['-1', '-1'], ['1', '-1'], ['1', '1'], ['-1', '1']].map(point => point.map(parse)),
    g: ['1', '1'].map(parse),
    r: parse('1/10'),
    pairs: [[x, y], [y, x], [x, repeatedX], [target, oblique], [x, target]]
  },
  {
    name: 'oblique triangle',
    p: [['0', '0'], ['2', '0'], ['0', '1']].map(point => point.map(parse)),
    g: ['1', '2'].map(parse),
    r: parse('1/5'),
    pairs: [[x, y], [target, oblique], [target, target]]
  }
];

const results = examples.map(example => runExample(example, example.pairs));
const exactChecks = results.reduce((total, example) => total + example.reports.length, 0);
console.log(JSON.stringify({
  exactPairChecks: exactChecks,
  claimsChecked: ['strict second-measurement improvement', 'pair order independence', 'ineffective repeated direction'],
  results
}, null, 2));
