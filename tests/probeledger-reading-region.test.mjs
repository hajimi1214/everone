import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultProbeLedger, evaluateProbePair } from '../public/probeledger/engine.mjs';

function fixture() {
  const source = defaultProbeLedger();
  source.baseModel.factors = [{ id: 'offset', min: -1, max: 1 }, { id: 'slope', min: -1, max: 1 }];
  source.baseModel.constraints = [];
  source.baseModel.rows.forEach(row => {
    row.uncertainty = 0;
    row.loadings = row.group === 'A' ? { offset: 1, slope: 1 } : { offset: 0, slope: 0 };
  });
  source.candidates = [
    { id: 'x', label: 'x', coefficients: { offset: 1, slope: 0 }, error: 0 },
    { id: 'y', label: 'y', coefficients: { offset: 0, slope: 1 }, error: 0 }
  ];
  return source;
}

function corners(region) { return region.map(point => [point.first.exact, point.second.exact]); }
function fraction(numerator, denominator = '1') { return { numerator, denominator }; }
function canonical(region) { return corners(region).map(point => point.map(value => value.numerator + '/' + value.denominator).join(',')).sort(); }

test('attainable readout domain equals exact projected-factor hull plus independent N', () => {
  const source = fixture();
  source.candidates.forEach(candidate => { candidate.error = 0.25; });
  const result = evaluateProbePair(source, 'x', 'y');
  assert.deepEqual(corners(result.readingRegion), [
    [fraction('-5', '4'), fraction('-5', '4')],
    [fraction('5', '4'), fraction('-5', '4')],
    [fraction('5', '4'), fraction('5', '4')],
    [fraction('-5', '4'), fraction('5', '4')]
  ]);
  assert.deepEqual(canonical(result.readingRegion), canonical(evaluateProbePair(source, 'y', 'x').readingRegion.map(({ first, second }) => ({ first: second, second: first }))));
});

test('perfect correlation yields a Minkowski zonotope, not the marginal rectangle', () => {
  const source = fixture();
  source.candidates.forEach(candidate => { candidate.error = 0.25; });
  const result = evaluateProbePair(source, 'x', 'y', { noiseCoupling: 'negative', sharedFraction: 1 });
  assert.deepEqual(corners(result.readingRegion), [
    [fraction('-5', '4'), fraction('-3', '4')],
    [fraction('-3', '4'), fraction('-5', '4')],
    [fraction('5', '4'), fraction('-5', '4')],
    [fraction('5', '4'), fraction('3', '4')],
    [fraction('3', '4'), fraction('5', '4')],
    [fraction('-5', '4'), fraction('5', '4')]
  ]);
  assert.notDeepEqual(corners(result.readingRegion), corners(evaluateProbePair(source, 'x', 'y').readingRegion));
});

test('parallel readout directions, factor points, lines and zero noise remain degenerate', () => {
  const source = fixture();
  source.candidates.forEach(candidate => { candidate.coefficients = { offset: 1 }; });
  assert.equal(evaluateProbePair(source, 'x', 'y').readingRegion.length, 2);
  source.baseModel.factors = [{ id: 'offset', min: 0, max: 0 }, { id: 'slope', min: 0, max: 0 }];
  assert.deepEqual(corners(evaluateProbePair(source, 'x', 'y').readingRegion), [[fraction('0'), fraction('0')]]);
  source.candidates.forEach(candidate => { candidate.error = 0.25; });
  assert.equal(evaluateProbePair(source, 'x', 'y').readingRegion.length, 4);
  source.candidates.forEach(candidate => { candidate.error = 0; });
  assert.equal(evaluateProbePair(source, 'x', 'y').readingRegion.length, 1);
});

test('nonterminating coefficient and error fractions survive the support hull', () => {
  const source = fixture();
  source.candidates = [
    { id: 'x', label: 'x', coefficients: { offset: 1 / 3 }, exactCoefficients: { offset: fraction('1', '3') }, error: 1 / 3, exactError: fraction('1', '3') },
    { id: 'y', label: 'y', coefficients: { slope: 0.5 }, exactCoefficients: { slope: fraction('1', '2') }, error: 0.25 }
  ];
  const result = evaluateProbePair(source, 'x', 'y');
  assert.deepEqual(corners(result.readingRegion), [
    [fraction('-2', '3'), fraction('-3', '4')],
    [fraction('2', '3'), fraction('-3', '4')],
    [fraction('2', '3'), fraction('3', '4')],
    [fraction('-2', '3'), fraction('3', '4')]
  ]);
});

test('empty base domain has no attainable readout pair', () => {
  const source = fixture();
  source.baseModel.constraints = [{ id: 'outside', coefficients: { offset: 1 }, min: 2, max: 3 }];
  const result = evaluateProbePair(source, 'x', 'y');
  assert.equal(result.status, 'infeasible');
  assert.deepEqual(result.readingRegion, []);
});
