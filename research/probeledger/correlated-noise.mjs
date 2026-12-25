const q = (numerator, denominator = 1n) => {
  if (denominator === 0n) throw new RangeError('zero denominator');
  if (denominator < 0n) [numerator, denominator] = [-numerator, -denominator];
  let left = numerator < 0n ? -numerator : numerator;
  let right = denominator;
  while (right) [left, right] = [right, left % right];
  return { numerator: numerator / left, denominator: denominator / left };
};
const add = (a, b) => q(a.numerator * b.denominator + b.numerator * a.denominator, a.denominator * b.denominator);
const neg = a => q(-a.numerator, a.denominator);
const sub = (a, b) => add(a, neg(b));
const mul = (a, b) => q(a.numerator * b.numerator, a.denominator * b.denominator);
const div = (a, b) => q(a.numerator * b.denominator, a.denominator * b.numerator);
const cmp = (a, b) => { const value = a.numerator * b.denominator - b.numerator * a.denominator; return value < 0n ? -1 : value > 0n ? 1 : 0; };
const dot = (a, b) => a.reduce((total, value, index) => add(total, mul(value, b[index])), q(0n));
const key = point => point.map(value => value.numerator + '/' + value.denominator).join(',');
const exact = value => ({ numerator: String(value.numerator), denominator: String(value.denominator) });
const ratio = value => value.numerator + (value.denominator === 1n ? '' : '/' + value.denominator);
const abs = value => value.numerator < 0n ? neg(value) : value;
const parse = value => typeof value === 'bigint' ? q(value) : q(BigInt(value));
const comparePoint = (a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]);
const cross = (a, b, c) => sub(mul(sub(b[0], a[0]), sub(c[1], a[1])), mul(sub(b[1], a[1]), sub(c[0], a[0])));

function hull(points) {
  const sorted = [...new Map(points.map(point => [key(point), point])).values()].sort(comparePoint);
  if (sorted.length <= 2) return sorted;
  const chain = entries => { const result = []; for (const point of entries) { while (result.length >= 2 && cross(result.at(-2), result.at(-1), point).numerator <= 0n) result.pop(); result.push(point); } return result.slice(0, -1); };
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
    const previousInside = previousDistance.numerator <= 0n;
    const currentInside = currentDistance.numerator <= 0n;
    if (previousInside !== currentInside) {
      const fraction = div(previousDistance, sub(previousDistance, currentDistance));
      result.push(previous.map((value, axis) => add(value, mul(fraction, sub(current[axis], value)))));
    }
    if (currentInside) result.push(current);
  }
  return hull(result);
}

function support(polygon, direction) { if (!polygon.length) return null; return polygon.map(point => dot(direction, point)).reduce((best, value) => cmp(value, best) > 0 ? value : best); }

const differenceBody = [[-4n, -4n], [4n, -4n], [4n, 4n], [-4n, 4n]].map(point => point.map(parse));
const target = [q(1n), q(1n)];
const differenceNoiseHalfWidth = q(1n, 2n);
const axisX = [q(1n), q(0n)];
const axisY = [q(0n), q(1n)];

function independentAxes() {
  let result = differenceBody;
  for (const axis of [axisX, axisY]) { result = clip(result, axis, differenceNoiseHalfWidth); result = clip(result, axis.map(neg), differenceNoiseHalfWidth); }
  return result;
}

function correlated(sign) {
  let result = differenceBody;
  const relation = sign === 'anti' ? [q(1n), q(1n)] : [q(1n), q(-1n)];
  result = clip(result, relation, q(0n));
  result = clip(result, relation.map(neg), q(0n));
  result = clip(result, axisX, differenceNoiseHalfWidth);
  result = clip(result, axisX.map(neg), differenceNoiseHalfWidth);
  return result;
}

function report(name, polygon) {
  const sharedWidth = support(polygon, target);
  if (sharedWidth === null) throw new Error(name + ': empty compatible domain');
  return { name, vertices: polygon.length, sharedWidth: ratio(sharedWidth), targetWidth: ratio(sharedWidth), exactVertices: polygon.map(point => point.map(exact)) };
}

const cases = [
  report('baseline: no reading', differenceBody),
  report('best independent single direction lower bound', independentAxes()),
  report('two axis readings with independent noise', independentAxes()),
  report('two axis readings with positively correlated noise', correlated('positive')),
  report('two axis readings with anti-correlated noise', correlated('anti'))
];
if (cases[4].sharedWidth !== '0' || cases[1].sharedWidth !== '1' || cases[2].sharedWidth !== cases[1].sharedWidth) throw new Error('correlated-noise exact checks failed');
const correlatedNoiseWitness = {
  firstFactors: [q(1n, 4n), q(-1n, 4n)], secondFactors: [q(-1n, 4n), q(1n, 4n)],
  firstNoise: [q(-1n, 4n), q(1n, 4n)], secondNoise: [q(1n, 4n), q(-1n, 4n)]
};
const firstReadings = [add(correlatedNoiseWitness.firstFactors[0], correlatedNoiseWitness.firstNoise[0]), add(correlatedNoiseWitness.firstFactors[1], correlatedNoiseWitness.firstNoise[1])];
const secondReadings = [add(correlatedNoiseWitness.secondFactors[0], correlatedNoiseWitness.secondNoise[0]), add(correlatedNoiseWitness.secondFactors[1], correlatedNoiseWitness.secondNoise[1])];
const firstTarget = dot(target, correlatedNoiseWitness.firstFactors);
const secondTarget = dot(target, correlatedNoiseWitness.secondFactors);
if (firstReadings.some((value, index) => cmp(value, secondReadings[index]) !== 0)) throw new Error('correlated witness readings differ');
if (cmp(firstTarget, q(0n)) !== 0 || cmp(secondTarget, q(0n)) !== 0) throw new Error('correlated witness target is not zero');
for (const factor of [...correlatedNoiseWitness.firstFactors, ...correlatedNoiseWitness.secondFactors]) {
  if (cmp(abs(factor), q(2n)) > 0) throw new Error('correlated witness factor is outside P');
}
for (const noise of [...correlatedNoiseWitness.firstNoise, ...correlatedNoiseWitness.secondNoise]) {
  if (cmp(abs(noise), q(1n, 4n)) > 0) throw new Error('correlated witness noise is outside its marginal half-width');
}
if (cmp(correlatedNoiseWitness.secondNoise[0], neg(correlatedNoiseWitness.firstNoise[0])) !== 0
  || cmp(correlatedNoiseWitness.secondNoise[1], neg(correlatedNoiseWitness.firstNoise[1])) !== 0) throw new Error('correlated witness noise is not anti-correlated');
console.log(JSON.stringify({
  model: 'P=[-2,2]^2, D=P-P=[-4,4]^2, g=(1,1), axis L1 budget 1, marginal noise half-width 1/4',
  noiseDifferenceHalfWidth: ratio(differenceNoiseHalfWidth), cases,
  correlatedNoiseWitness: Object.fromEntries(Object.entries(correlatedNoiseWitness).map(([name, values]) => [name, values.map(ratio)])),
  commonReadings: firstReadings.map(ratio), targetValues: [ratio(firstTarget), ratio(secondTarget)],
  strictCorrelatedGain: cases[4].sharedWidth !== cases[1].sharedWidth,
  interpretation: 'anti-correlated noise satisfies eta1 + eta2 = 0 for the two-world noise difference; this is outside the independent-box theorem.'
}, null, 2));
