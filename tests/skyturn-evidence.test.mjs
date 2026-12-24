import assert from 'node:assert/strict';
import test from 'node:test';
import { circularDifference } from '../public/skyturn/circular.mjs';
import { compareEvidence, describeCondition, evidenceSnapshot, FIELD_REVERSAL_SWEEP, findObservation, OBSERVATIONS, OUTDOOR_EXPERIMENTS, PROTOCOLS, RF_EXPERIMENT, SOURCES, STAR_REPETITION } from '../public/skyturn/evidence.mjs';

const selection = (season, sky, field = 'nulled') => ({ protocol: 'stars2025', season, sky, field, spectrum: 'full' });

test('six paper-caption summaries preserve group counts and circular means', () => {
  const expected = [
    ['spring', 'natural', 70, 168, 2.014, 6.3e-5],
    ['spring', 'rotated', 68, 355, 2.085, 2.7e-5],
    ['spring', 'scrambled', 58, null, 0.598, 0.35],
    ['autumn', 'natural', 54, 341, 2.512, 9.0e-9],
    ['autumn', 'rotated', 56, 167, 1.716, 1.8e-3],
    ['autumn', 'scrambled', 49, null, 0.016, 0.91]
  ];
  assert.equal(OBSERVATIONS.filter(record => record.protocol === 'stars2025').length, expected.length);
  for (const [season, sky, count, mean, statistic, p] of expected) {
    const record = findObservation(selection(season, sky));
    assert.ok(record);
    assert.deepEqual([record.count, record.meanDegrees, record.statisticValue, record.pValue], [count, mean, statistic, p]);
  }
});

test('separate 2026 magnetic records retain figure, season, and shortwave conditions', () => {
  const expected = [
    ['spring', 'natural', 'full', 122, 223, 2.234, 9.1e-6],
    ['autumn', 'natural', 'full', 126, 17, 2.068, 7.4e-5],
    ['spring', 'reversed', 'full', 128, 32, 2.949, 1.5e-10],
    ['autumn', 'reversed', 'full', 132, 222, 2.684, 1.3e-8],
    ['spring', 'nulled', 'full', 122, null, 0.593, 0.353],
    ['autumn', 'nulled', 'full', 124, null, 0.023, 0.998],
    ['spring', 'natural', 'filtered', 106, null, 0.258, 0.822],
    ['autumn', 'natural', 'filtered', 115, null, 0.206, 0.882]
  ];
  for (const [season, field, spectrum, count, mean, statistic, p] of expected) {
    const record = findObservation({ protocol: 'magnet2026', season, field, spectrum, sky: 'scrambled' });
    assert.ok(record);
    assert.deepEqual([record.count, record.meanDegrees, record.statisticValue, record.pValue], [count, mean, statistic, p]);
  }
  assert.equal(findObservation({ protocol: 'magnet2026', season: 'spring', sky: 'natural', field: 'nulled', spectrum: 'full' }), null);
  assert.equal(OBSERVATIONS.filter(record => record.protocol === 'magnet2026').length, 8);
});

test('repeated star-cue controls keep A1 B A2 sequence rather than one interchangeable full-spectrum cell', () => {
  assert.equal(STAR_REPETITION.count, 56);
  assert.equal(STAR_REPETITION.field, 'nulled');
  assert.deepEqual(STAR_REPETITION.records.map(record => [record.phase, record.spectrum, record.meanDegrees]), [['A1', 'full', 188], ['B', 'filtered', 158], ['A2', 'full', 182]]);
  assert.ok(STAR_REPETITION.boundary.includes('>500 nm'));
  assert.ok(STAR_REPETITION.boundary.includes('>480 nm'));
  assert.equal(circularDifference(STAR_REPETITION.records[1].meanDegrees, STAR_REPETITION.records[0].meanDegrees), -30);
  assert.equal(circularDifference(STAR_REPETITION.records[2].meanDegrees, STAR_REPETITION.records[0].meanDegrees), -6);
});

test('the independent field-vector sweep preserves all three published manipulations and headings', () => {
  assert.deepEqual(FIELD_REVERSAL_SWEEP.records.map(record => [record.label, record.meanDegrees, record.count, record.statisticValue, record.pLabel]), [
    ['当地自然磁场', 208, 77, 2.416, '1.1 × 10⁻⁷'],
    ['整体磁极反转', 213, 78, 1.925, '5.4 × 10⁻⁵'],
    ['仅磁倾角反转', 27, 76, 1.712, '5.4 × 10⁻⁴']
  ]);
  assert.match(FIELD_REVERSAL_SWEEP.records[1].note, /水平与垂直分量/);
  assert.match(FIELD_REVERSAL_SWEEP.records[2].note, /只翻转垂直分量/);
  assert.match(FIELD_REVERSAL_SWEEP.axis, /不再手动旋转 180°/);
});

test('Fig. 5 outdoor records stay divided by filter experiment and intensity control', () => {
  assert.deepEqual(OUTDOOR_EXPERIMENTS.map(experiment => experiment.id), ['outdoor-uv', 'outdoor-violet-blue', 'outdoor-intensity']);
  assert.deepEqual(OUTDOOR_EXPERIMENTS.flatMap(experiment => experiment.conditions.map(condition => [condition.panel, condition.n, condition.meanDegrees, condition.statisticValue, condition.pLabel])), [
    ['Fig. 5a', 105, 23, 1.841, '7.7 × 10⁻⁴'],
    ['Fig. 5b', 91, 24, 1.868, '5.8 × 10⁻⁴'],
    ['Fig. 5c', 122, 19, 2.197, '1.0 × 10⁻⁵'],
    ['Fig. 5d', 112, null, 0.119, '0.959'],
    ['Fig. 5e', 75, 11, 1.559, '0.013']
  ]);
  assert.equal(OUTDOOR_EXPERIMENTS[1].conditions[1].orientationSupported, false);
  assert.equal(OUTDOOR_EXPERIMENTS[1].conditions[1].figureAngleDegrees, 296);
  assert.match(OUTDOOR_EXPERIMENTS[0].design, /第二阶段交换/);
  assert.match(OUTDOOR_EXPERIMENTS[2].design, /强度控制/);
});

test('Fig. 6 RF noise observations retain both field orientations and suppress unsupported directions', () => {
  assert.deepEqual(RF_EXPERIMENT.comparisons.map(record => [record.panel, record.field, record.radio, record.count, record.meanDegrees, record.resultantStatistic, record.pLabel]), [
    ['Fig. 6a', 'NMF-0° · 磁北 0°', 'RF OFF · 待机背景', 64, 18, 1.729, '6.4 × 10⁻⁴'],
    ['Fig. 6b', 'NMF-0° · 磁北 0°', 'RF ON · broadband', 58, null, 0.319, '0.743'],
    ['Fig. 6c', 'NMF-180° · 磁北转 180°', 'RF OFF · 待机背景', 67, 217, 2.249, '1.4 × 10⁻⁶'],
    ['Fig. 6d', 'NMF-180° · 磁北转 180°', 'RF ON · broadband', 52, null, 0.273, '0.805']
  ]);
  assert.equal(RF_EXPERIMENT.comparisons.filter(record => record.orientationSupported).length, 2);
  assert.ok(RF_EXPERIMENT.comparisons.filter(record => !record.orientationSupported).every(record => record.plottedAngleDegrees !== undefined));
  assert.ok(RF_EXPERIMENT.stimulus.includes('2.9 pT/√Hz'));
  assert.ok(RF_EXPERIMENT.stimulus.includes('2.5 Vpp'));
  assert.ok(RF_EXPERIMENT.stimulus.includes('150 kHz'));
  assert.ok(RF_EXPERIMENT.stimulus.includes('110–60,000 kHz'));
  assert.ok(RF_EXPERIMENT.limit.includes('配对/交叉实验'));
  assert.ok(RF_EXPERIMENT.limit.includes('不能单独识别'));
});

test('the published rotated sky reversal is represented without fabricating tracks', () => {
  const spring = compareEvidence(findObservation(selection('spring', 'natural')), findObservation(selection('spring', 'rotated')));
  const autumn = compareEvidence(findObservation(selection('autumn', 'natural')), findObservation(selection('autumn', 'rotated')));
  assert.deepEqual([spring.kind, spring.degrees], ['same-context', -173]);
  assert.deepEqual([autumn.kind, autumn.degrees], ['same-context', -174]);
  assert.equal(findObservation(selection('spring', 'natural', 'natural')), null);
});

test('a nondirected or uncatalogued group never becomes a zero-degree arrow', () => {
  const natural = findObservation(selection('spring', 'natural'));
  const scrambled = findObservation(selection('spring', 'scrambled'));
  assert.deepEqual(compareEvidence(natural, scrambled), { kind: 'not-directed', degrees: null });
  assert.deepEqual(compareEvidence(natural, null), { kind: 'missing', degrees: null });
});

test('snapshots state their original sources, translation, and evidence boundary', () => {
  const choice = selection('spring', 'natural');
  const snapshot = evidenceSnapshot(choice, 'stars-spring-rotated');
  assert.equal(snapshot.kind, 'everone-skyturn');
  assert.equal(snapshot.current.id, 'stars-spring-natural');
  assert.equal(snapshot.pinned.id, 'stars-spring-rotated');
  assert.match(snapshot.boundary, /No individual bearings/);
  assert.equal(SOURCES.stars2025.license, 'https://creativecommons.org/licenses/by/4.0/');
  assert.equal(PROTOCOLS[0].skies.includes('scrambled'), true);
  assert.match(describeCondition(choice), /自然朝向星图/);
});
