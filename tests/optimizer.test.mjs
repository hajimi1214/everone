import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePlan, comparePlans, optimizePlan } from '../public/engine/analysis.mjs';
import { compareOptimizerSensitivity } from '../public/engine/optimizer-sensitivity.mjs';
import { sampleScene } from '../public/presets.mjs';

const reportOptions = { stepMinutes: 30, cellSize: 2, grid: false };

function fairnessFixture() {
  return {
    schemaVersion: 1,
    id: 'leximin-fixture',
    title: '遮荫排序夹具',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 48, depth: 20 },
    objects: [
      { id: 'fixed-sail', kind: 'sail', x: 39, z: 10, width: 6, depth: 6, height: 3.5, transmission: 0, added: false },
      { id: 'fixed-building', kind: 'building', x: 3, z: 3, width: 4, depth: 4, height: 6, transmission: 0, added: false }
    ],
    zones: [
      { id: 'few', label: '较少人', color: '#6688aa', x: 6, z: 10, width: 6, depth: 6, people: 2, start: 12, end: 13 },
      { id: 'many', label: '较多人', color: '#dd8352', x: 20, z: 10, width: 6, depth: 6, people: 20, start: 12, end: 13 },
      { id: 'long', label: '已有遮荫', color: '#819d9c', x: 39, z: 10, width: 12, depth: 6, people: 5, start: 9, end: 17 }
    ]
  };
}

function zoneMetrics(analysis, id) {
  return analysis.zones.find((zone) => zone.id === id);
}

function sortedShadeFractions(analysis) {
  return analysis.zones.map((zone) => zone.shadeFraction).sort((left, right) => left - right);
}

function totalPersonHoursFromZones(analysis) {
  return analysis.zones.reduce((sum, zone) => sum + zone.personHours, 0);
}

test('default fair optimization improves both initially unshaded groups', () => {
  const baseline = analyzePlan(sampleScene, reportOptions);
  const result = optimizePlan(sampleScene, { count: 2, kind: 'sail', objective: 'fair' });
  const proposal = result.comparison.proposal;

  assert.equal(zoneMetrics(baseline, 'older-rest').shadeFraction, 0);
  assert.equal(zoneMetrics(baseline, 'child-play').shadeFraction, 0);
  assert.ok(zoneMetrics(proposal, 'older-rest').shadeFraction > 0);
  assert.ok(zoneMetrics(proposal, 'child-play').shadeFraction > 0);
  assert.ok(Math.min(...proposal.zones.map((zone) => zone.shadeFraction))
    > Math.min(...baseline.zones.map((zone) => zone.shadeFraction)));
  assert.equal(proposal.stepMinutes, 30);
  assert.equal(proposal.cellSize, 2);
  assert.equal(proposal.totalPersonHours, totalPersonHoursFromZones(proposal));
  assert.equal(result.objects.filter((object) => object.added).length, 2);
});

test('fair fixture uses leximin first and people-shade hours as its tie-break', () => {
  const scene = fairnessFixture();
  const baseline = analyzePlan(scene, reportOptions);
  const fairOne = optimizePlan(scene, { count: 1, kind: 'sail', objective: 'fair' });
  const chosen = fairOne.objects.find((object) => object.added);
  const fewAlternative = {
    id: 'few-alternative',
    kind: 'sail',
    x: 6,
    z: 10,
    width: 6,
    depth: 6,
    height: 3.5,
    transmission: 0,
    added: true
  };
  const manyAlternative = { ...fewAlternative, id: 'many-alternative', x: 20 };
  const fewAnalysis = analyzePlan({ ...scene, objects: scene.objects.concat(fewAlternative) }, reportOptions);
  const manyAnalysis = analyzePlan({ ...scene, objects: scene.objects.concat(manyAlternative) }, reportOptions);

  assert.equal(zoneMetrics(baseline, 'few').shadeFraction, 0);
  assert.equal(zoneMetrics(baseline, 'many').shadeFraction, 0);
  assert.deepEqual(sortedShadeFractions(fewAnalysis), sortedShadeFractions(manyAnalysis));
  assert.ok(manyAnalysis.totalPersonHours < fewAnalysis.totalPersonHours);
  assert.deepEqual(chosen && { x: chosen.x, z: chosen.z }, { x: 20, z: 10 });

  const fairTwo = optimizePlan(scene, { count: 2, kind: 'sail', objective: 'fair' });
  const totalTwo = optimizePlan(scene, { count: 2, kind: 'sail', objective: 'total' });
  const fairProposal = fairTwo.comparison.proposal;
  const totalProposal = totalTwo.comparison.proposal;

  assert.ok(zoneMetrics(fairProposal, 'few').shadeFraction > 0);
  assert.ok(zoneMetrics(fairProposal, 'many').shadeFraction > 0);
  assert.ok(totalTwo.comparison.avoidedPersonHours > fairTwo.comparison.avoidedPersonHours);
  assert.equal(totalProposal.totalPersonHours, totalPersonHoursFromZones(totalProposal));
});

test('counts one through four stay deterministic, bounded, and clear of buildings', () => {
  const base = fairnessFixture();
  const scene = {
    ...base,
    objects: base.objects.concat({
      id: 'previous-proposal',
      kind: 'sail',
      x: 6,
      z: 10,
      width: 6,
      depth: 6,
      height: 3.5,
      transmission: 0,
      added: true
    })
  };
  const building = scene.objects.find((object) => object.kind === 'building');

  for (let requestedCount = 1; requestedCount <= 4; requestedCount += 1) {
    const options = { count: requestedCount, kind: 'sail', objective: 'fair' };
    const result = optimizePlan(scene, options);
    const repeated = optimizePlan(scene, options);
    const additions = result.objects.filter((object) => object.added);

    assert.deepEqual(result.objects, repeated.objects);
    assert.ok(additions.length <= requestedCount);
    assert.equal(result.objects.some((object) => object.id === 'previous-proposal'), false);
    assert.deepEqual(result.objects.filter((object) => !object.added), base.objects);

    for (const facility of additions) {
      assert.ok(facility.x - facility.width / 2 >= 0);
      assert.ok(facility.z - facility.depth / 2 >= 0);
      assert.ok(facility.x + facility.width / 2 <= scene.bounds.width);
      assert.ok(facility.z + facility.depth / 2 <= scene.bounds.depth);
      assert.ok(Math.abs(facility.x - building.x) >= (facility.width + building.width) / 2
        || Math.abs(facility.z - building.z) >= (facility.depth + building.depth) / 2);
    }
  }

  assert.throws(() => optimizePlan(scene, { count: 0 }), RangeError);
  assert.throws(() => optimizePlan(scene, { count: 5 }), RangeError);
});

test('optimizer sampling comparison preserves production 30-minute parity without mutating input', () => {
  const scene = structuredClone(sampleScene);
  const before = structuredClone(scene);
  const result = compareOptimizerSensitivity(scene, { count: 1, kind: 'sail' });
  const production = optimizePlan(scene, { count: 1, kind: 'sail', objective: 'total' });

  assert.equal(result.status, 'ready');
  assert.deepEqual(result.stepMinutes, [30, 5]);
  assert.equal(result.cellSize, 2);
  assert.ok(result.estimatedWork > 0 && result.estimatedWork <= 12_500_000);
  assert.equal(result.candidateCount, 125);
  for (const objective of ['fair', 'total']) {
    const optimized = objective === 'total' ? production
      : optimizePlan(scene, { count: 1, kind: 'sail', objective });
    const sampled = result.entries.find(entry => entry.stepMinutes === 30).objectives[objective];
    assert.deepEqual(sampled.objects, optimized.objects.filter(object => object.added).map(object => ({
      id: object.id,
      kind: object.kind,
      x: object.x,
      z: object.z,
      width: object.width,
      depth: object.depth,
      height: object.height,
      transmission: object.transmission
    })));
    assert.deepEqual(sampled.comparison, optimized.comparison);
    assert.equal(sampled.evaluated, optimized.evaluated);
    assert.equal(sampled.explanation, optimized.explanation);
  }
  assert.equal(result.crossEvaluations.length, 8);
  for (const row of result.crossEvaluations) {
    const objects = scene.objects.filter(object => !object.added)
      .concat(row.objects.map(object => ({ ...object, added: true })));
    const comparison = comparePlans({ ...scene, objects }, {
      stepMinutes: row.evaluationStepMinutes, cellSize: 2,
      grid: row.designStepMinutes === row.evaluationStepMinutes
    });
    assert.deepEqual(row.comparison, comparison);
  }
  assert.deepEqual(scene, before);
});

test('fair optimizer sampling comparison keeps the ordered fairness outcome inspectable', () => {
  const result = compareOptimizerSensitivity(fairnessFixture(), { count: 1, kind: 'sail' });
  assert.deepEqual(result.entries.map(entry => entry.objectives.fair.comparison.proposal.stepMinutes), [30, 5]);
  let crossStepDifference = false;
  for (const row of result.crossEvaluations.filter(item => item.objective === 'fair')) {
    assert.equal(row.totalRegretPersonHours, null);
    assert.equal(row.comparison.proposal.zones.length, 3);
    if (row.designStepMinutes === row.evaluationStepMinutes) {
      assert.equal(row.leximinRelationToEvaluationStepChoice, 'tie');
    } else if (row.leximinRelationToEvaluationStepChoice !== 'tie') crossStepDifference = true;
  }
  assert.ok(crossStepDifference);
});

test('optimizer sampling comparison rejects over-budget scenes before optimization', () => {
  const scene = structuredClone(sampleScene);
  scene.bounds = { width: 202, depth: 102 };
  scene.zones = [{ ...scene.zones[0], id: 'large', x: 101, z: 51, width: 201, depth: 101,
    start: 6, end: 20, people: 1 }];
  scene.objects = [];
  assert.throws(() => compareOptimizerSensitivity(scene, { count: 4, kind: 'sail' }),
    error => error instanceof RangeError && error.maximumWork === 12_500_000 && error.estimatedWork > error.maximumWork);
});

test('optimizer sampling comparison bounds candidate enumeration and detaches returned rows', () => {
  const scene = structuredClone(sampleScene);
  scene.bounds.width = 100_000;
  scene.zones[0].x = scene.bounds.width / 2;
  assert.throws(() => compareOptimizerSensitivity(scene, { count: 1 }), /candidate axis exceeds/);

  const ordinary = structuredClone(sampleScene);
  const result = compareOptimizerSensitivity(ordinary, { count: 1 });
  const diagonal = result.crossEvaluations.find(row => row.objective === 'total'
    && row.designStepMinutes === row.evaluationStepMinutes);
  const originalPosition = result.entries.find(entry => entry.stepMinutes === diagonal.designStepMinutes)
    .objectives.total.objects[0].x;
  diagonal.objects[0].x += 1;
  diagonal.comparison.proposal.totalPersonHours += 1;
  result.stepMinutes[0] = 5;
  assert.equal(result.entries.find(entry => entry.stepMinutes === diagonal.designStepMinutes)
    .objectives.total.objects[0].x, originalPosition);
  assert.notEqual(result.entries[0].stepMinutes, 5);
  assert.deepEqual(result.stepMinutes, [5, 5]);
  assert.deepEqual(compareOptimizerSensitivity(ordinary, { count: 1 }).stepMinutes, [30, 5]);
});

test('optimizer sampling comparison keeps inactive polar scenarios explicit', () => {
  const scene = structuredClone(sampleScene);
  scene.site = { latitude: 90, longitude: 0, utcOffset: 0, date: '2026-12-21' };
  scene.zones = scene.zones.map(zone => ({ ...zone, people: 0 }));
  const before = structuredClone(scene);
  const result = compareOptimizerSensitivity(scene, { count: 1, kind: 'sail' });

  assert.equal(result.status, 'ready');
  assert.equal(result.entries.length, 2);
  assert.equal(result.crossEvaluations.length, 8);
  for (const entry of result.entries) {
    for (const objective of ['fair', 'total']) {
      assert.deepEqual(entry.objectives[objective].objects, []);
      assert.equal(entry.objectives[objective].comparison.proposal.totalPersonHours, 0);
    }
  }
  assert.deepEqual(scene, before);
});
