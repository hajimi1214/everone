import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { analyzePlan, optimizePlan } from '../../public/engine/analysis.mjs';
import { transmissionAt } from '../../public/engine/geometry.mjs';
import { sunPosition } from '../../public/engine/solar.mjs';
import { sampleScene } from '../../public/presets.mjs';
import { validateProject } from '../../public/project.mjs';

const OUTPUT = path.resolve(process.argv[2] ?? 'research/sampling/courtyard-heldout-results-v5.json');
if (existsSync(OUTPUT)) throw new Error(`Output exists; refusing overwrite: ${OUTPUT}`);
const CELL = 2;
const TIME_STEP_MINUTES = 30;
const OFFSETS_TRAIN = [0, 0.5, 1, 1.5];
const OFFSETS_HOLDOUT = [0.25, 0.75, 1.25, 1.75];
const TRAINING = OFFSETS_TRAIN.flatMap((x) => OFFSETS_TRAIN.map((z) => ({ x, z })));
const HOLDOUT = OFFSETS_HOLDOUT.flatMap((x) => OFFSETS_HOLDOUT.map((z) => ({ x, z })));
const EPSILON = 1e-10;

function candidatesFor(scene, width, depth) {
  const minimum = Math.min(scene.bounds.width, scene.bounds.depth);
  const spacing = Math.max(2, minimum / 8);
  function axis(extent, footprint, centers) {
    const lower = footprint / 2;
    const upper = extent - footprint / 2;
    const values = new Set([lower, upper]);
    for (let value = lower; value < upper - EPSILON; value += spacing) values.add(value);
    for (const center of centers) values.add(Math.max(lower, Math.min(upper, center)));
    return [...values].sort((a, b) => a - b);
  }
  const xs = axis(scene.bounds.width, width, scene.zones.map((zone) => zone.x));
  const zs = axis(scene.bounds.depth, depth, scene.zones.map((zone) => zone.z));
  const buildings = scene.objects.filter((object) => object.kind === 'building');
  return zs.flatMap((z) => xs.filter((x) => !buildings.some((building) =>
    Math.abs(x - building.x) < (width + building.width) / 2 - EPSILON
    && Math.abs(z - building.z) < (depth + building.depth) / 2 - EPSILON))
    .map((x) => ({ x, z })));
}

function phaseCells(minimum, maximum, cellSize, offset) {
  const boundaries = [minimum, maximum];
  let boundary = minimum + (offset === 0 ? cellSize : offset);
  while (boundary < maximum - EPSILON) {
    boundaries.push(boundary);
    boundary += cellSize;
  }
  const sorted = [...new Set(boundaries)].sort((a, b) => a - b);
  return sorted.slice(1).map((end, index) => ({
    start: sorted[index], end, midpoint: (sorted[index] + end) / 2
  }));
}

function analyzeAtPhase(scene, objects, offset) {
  let totalPersonHours = 0;
  let totalOccupiedPersonHours = 0;
  const zones = scene.zones.map((zone) => {
    const start = Math.max(6, zone.start);
    const end = Math.min(20, zone.end);
    const xs = phaseCells(zone.x - zone.width / 2, zone.x + zone.width / 2, CELL, offset.x);
    const zs = phaseCells(zone.z - zone.depth / 2, zone.z + zone.depth / 2, CELL, offset.z);
    let exposureHours = 0;
    let scheduledHours = 0;
    for (let bin = Math.floor((start - 6) * 60 / TIME_STEP_MINUTES);
      6 + bin * TIME_STEP_MINUTES / 60 < end; bin += 1) {
      const from = Math.max(start, 6 + bin * TIME_STEP_MINUTES / 60);
      const to = Math.min(end, 6 + (bin + 1) * TIME_STEP_MINUTES / 60);
      if (to <= from + EPSILON) continue;
      const sun = sunPosition(scene.site, (from + to) / 2);
      if (sun.up <= 0 || sun.altitude <= 0) continue;
      let areaTransmission = 0;
      for (const x of xs) for (const z of zs) {
        areaTransmission += transmissionAt(x.midpoint, z.midpoint, objects, sun)
          * (x.end - x.start) * (z.end - z.start);
      }
      const duration = to - from;
      scheduledHours += duration;
      exposureHours += areaTransmission / (zone.width * zone.depth) * duration;
    }
    exposureHours = Math.max(0, Math.min(scheduledHours, exposureHours));
    const personHours = zone.people * exposureHours;
    totalPersonHours += personHours;
    totalOccupiedPersonHours += zone.people * scheduledHours;
    return {
      id: zone.id, exposureHours, scheduledHours, personHours,
      shadeFraction: scheduledHours > 0 ? 1 - exposureHours / scheduledHours : 0
    };
  });
  return { zones, totalPersonHours, totalOccupiedPersonHours };
}

function fairMetrics(result) {
  const zones = result.zones.filter((zone) => zone.scheduledHours > 0);
  return {
    fractions: zones.map((zone) => zone.shadeFraction).sort((a, b) => a - b),
    shadedPersonHours: result.totalOccupiedPersonHours - result.totalPersonHours
  };
}

function compareFair(left, right) {
  for (let index = 0; index < left.fractions.length; index += 1) {
    const difference = left.fractions[index] - right.fractions[index];
    if (Math.abs(difference) > EPSILON) return difference;
  }
  return left.shadedPersonHours - right.shadedPersonHours;
}

function decisionLoss(selected, oracle) {
  const actual = fairMetrics(selected);
  const best = fairMetrics(oracle);
  for (let index = 0; index < best.fractions.length; index += 1) {
    const difference = best.fractions[index] - actual.fractions[index];
    if (Math.abs(difference) > EPSILON) return {
      worse: difference > 0,
      firstDifferenceLevel: index + 1,
      fractionLoss: Math.max(0, difference),
      shadePersonHourTieLoss: null
    };
  }
  const tieLoss = best.shadedPersonHours - actual.shadedPersonHours;
  return { worse: tieLoss > EPSILON, firstDifferenceLevel: null, fractionLoss: 0,
    shadePersonHourTieLoss: Math.max(0, tieLoss) };
}

function choose(records, objective, scoreFor) {
  let best = null;
  records.forEach((record, candidateIndex) => {
    const result = scoreFor(record);
    const score = objective === 'total' ? result.totalPersonHours : fairMetrics(result);
    if (!best || (objective === 'total'
      ? score < best.score - EPSILON
      : compareFair(score, best.score) > EPSILON)) {
      best = { candidateIndex, score, result };
    }
  });
  return best;
}

function greedyLayout(scene, kind, objective, facilityCount, positions, offsets) {
  const width = 6;
  const depth = 6;
  const height = kind === 'tree' ? 5 : 3.5;
  const transmission = kind === 'tree' ? 0.15 : 0;
  const selected = [];
  let evaluations = 0;
  for (let step = 0; step < facilityCount; step += 1) {
    const currentScores = offsets.map((offset) => analyzeAtPhase(scene,
      scene.objects.concat(selected), offset));
    const currentScore = offsets.length > 1 ? phaseAverage(currentScores) : currentScores[0];
    const records = positions.map((position, candidateIndex) => {
      const facility = { id: `heldout-${kind}-${facilityCount}-${step}-${candidateIndex}`,
        kind, ...position, width, depth, height, transmission, added: true };
      if (sourceIds.has(facility.id)) throw new Error(`Candidate ID collides with source: ${facility.id}`);
      const objects = scene.objects.concat(selected, facility);
      const phaseScores = offsets.map((offset) => analyzeAtPhase(scene, objects, offset));
      evaluations += 1;
      return { position, facility,
        score: offsets.length > 1 ? phaseAverage(phaseScores) : phaseScores[0] };
    });
    const winner = choose(records, objective, (record) => record.score);
    const selectedScore = records[winner.candidateIndex].score;
    const improves = objective === 'total'
      ? selectedScore.totalPersonHours < currentScore.totalPersonHours - EPSILON
      : compareFair(fairMetrics(selectedScore), fairMetrics(currentScore)) > EPSILON;
    if (!improves) break;
    selected.push(records[winner.candidateIndex].facility);
  }
  return { facilities: selected, positions: selected.map(({ x, z }) => ({ x, z })), evaluations };
}

function phaseAverage(results) {
  const count = results.length;
  const zones = results[0].zones.map((zone, index) => ({
    id: zone.id,
    exposureHours: results.reduce((sum, result) => sum + result.zones[index].exposureHours, 0) / count,
    scheduledHours: results.reduce((sum, result) => sum + result.zones[index].scheduledHours, 0) / count,
    personHours: results.reduce((sum, result) => sum + result.zones[index].personHours, 0) / count,
    shadeFraction: results.reduce((sum, result) => sum + result.zones[index].shadeFraction, 0) / count
  }));
  return {
    zones,
    totalPersonHours: results.reduce((sum, result) => sum + result.totalPersonHours, 0) / count,
    totalOccupiedPersonHours: results.reduce((sum, result) => sum + result.totalOccupiedPersonHours, 0) / count
  };
}

function finiteTree(value) {
  if (Array.isArray(value)) return value.every(finiteTree);
  if (!value || typeof value !== 'object') return typeof value !== 'number' || Number.isFinite(value);
  return Object.values(value).every(finiteTree);
}

const scene = structuredClone(sampleScene);
scene.objects = scene.objects.filter((object) => !object.added);
const sceneIssues = validateProject(scene);
if (sceneIssues.length) throw new Error(`Source scene preflight failed: ${sceneIssues.map((issue) => issue.message).join('; ')}`);
const sourceIds = new Set([...scene.objects, ...scene.zones].map((item) => item.id));
if (sourceIds.size !== scene.objects.length + scene.zones.length) throw new Error('Source IDs are not unique.');

const started = performance.now();
const configurations = [];
for (const facilityCount of [1, 2]) for (const kind of ['sail', 'tree']) for (const objective of ['total', 'fair']) {
  const width = 6;
  const depth = 6;
  const height = kind === 'tree' ? 5 : 3.5;
  const transmission = kind === 'tree' ? 0.15 : 0;
  const positions = candidatesFor(scene, width, depth);
  if (!positions.length) throw new Error(`No candidate positions for ${kind}.`);
  const productionLayout = greedyLayout(scene, kind, objective, facilityCount, positions, [{ x: 0, z: 0 }]);
  const phaseAverageLayout = greedyLayout(scene, kind, objective, facilityCount, positions, TRAINING);
  const holdoutMeanLayout = greedyLayout(scene, kind, objective, facilityCount, positions, HOLDOUT);
  const holdoutOracleLayouts = HOLDOUT.map((phase) => greedyLayout(scene, kind, objective,
    facilityCount, positions, [phase]));
  const productionPhaseResult = analyzeAtPhase(scene, scene.objects.concat(productionLayout.facilities),
    { x: 0, z: 0 });
  const productionParity = analyzePlan({ ...scene, objects: scene.objects.concat(productionLayout.facilities) },
    { stepMinutes: TIME_STEP_MINUTES, cellSize: CELL, grid: false });
  if (Math.abs(productionPhaseResult.totalPersonHours - productionParity.totalPersonHours) > 1e-9) {
    throw new Error(`Selected production layout does not match analyzePlan for ${kind}/${objective}/${facilityCount}.`);
  }
  const productionOptimizer = optimizePlan(scene, { count: facilityCount, kind, objective });
  const expectedProductionPositions = productionOptimizer.objects.filter((object) => object.added)
    .map(({ x, z }) => ({ x, z }));
  if (JSON.stringify(productionLayout.positions) !== JSON.stringify(expectedProductionPositions)) {
    throw new Error(`Zero-phase greedy layout differs from optimizePlan for ${kind}/${objective}/${facilityCount}: ${JSON.stringify({ actual: productionLayout.positions, expected: expectedProductionPositions })}`);
  }
  const productionResults = HOLDOUT.map((phase) => analyzeAtPhase(scene,
    scene.objects.concat(productionLayout.facilities), phase));
  const phaseAverageResults = HOLDOUT.map((phase) => analyzeAtPhase(scene,
    scene.objects.concat(phaseAverageLayout.facilities), phase));
  const holdoutOracleResults = holdoutOracleLayouts.map((layout, phaseIndex) =>
    analyzeAtPhase(scene, scene.objects.concat(layout.facilities), HOLDOUT[phaseIndex]));
  const holdoutMeanResults = HOLDOUT.map((phase) => analyzeAtPhase(scene,
    scene.objects.concat(holdoutMeanLayout.facilities), phase));
  const holdoutMeanResult = phaseAverage(holdoutMeanResults);
  const productionMeanResult = phaseAverage(productionResults);
  const phaseAverageMeanResult = phaseAverage(phaseAverageResults);
  const heldoutExpectedLoss = Object.fromEntries([
    ['productionPhase', productionMeanResult], ['phaseAverage', phaseAverageMeanResult]
  ].map(([label, selectedMean]) => [label, objective === 'total'
    ? { personHourRegret: Math.max(0, selectedMean.totalPersonHours - holdoutMeanResult.totalPersonHours) }
    : decisionLoss(selectedMean, holdoutMeanResult)]));
  const selectedConfigurations = [
    ['productionPhase', productionResults],
    ['phaseAverage', phaseAverageResults]
  ];
  const heldoutLoss = Object.fromEntries(selectedConfigurations.map(([label, results]) => {
    const losses = HOLDOUT.map((_, phaseIndex) => objective === 'total'
      ? Math.max(0, results[phaseIndex].totalPersonHours
        - holdoutOracleResults[phaseIndex].totalPersonHours)
      : decisionLoss(results[phaseIndex], holdoutOracleResults[phaseIndex]));
    return [label, objective === 'total' ? {
      meanPersonHourRegret: losses.reduce((sum, loss) => sum + loss, 0) / losses.length,
      maximumPersonHourRegret: Math.max(...losses)
    } : {
      worsePhaseCount: losses.filter((loss) => loss.worse).length,
      meanFirstDifferenceFractionLoss: losses.reduce((sum, loss) => sum + loss.fractionLoss, 0) / losses.length,
      maximumFirstDifferenceFractionLoss: Math.max(...losses.map((loss) => loss.fractionLoss)),
      tieLossPhaseCount: losses.filter((loss) => loss.shadePersonHourTieLoss > EPSILON).length
    }];
  }));
  configurations.push({
    kind, objective, maxFacilityCount: facilityCount, candidateCount: positions.length,
    productionFacilitiesPlaced: productionLayout.facilities.length,
    phaseAverageFacilitiesPlaced: phaseAverageLayout.facilities.length,
    productionLayout: productionLayout.positions,
    phaseAverageLayout: phaseAverageLayout.positions,
    holdoutMeanLayout: holdoutMeanLayout.positions,
    uniqueHoldoutOracleLayouts: new Set(holdoutOracleLayouts.map((layout) => JSON.stringify(layout.positions))).size,
    productionCandidateEvaluations: productionLayout.evaluations,
    phaseAverageCandidateEvaluations: phaseAverageLayout.evaluations,
    holdoutMeanCandidateEvaluations: holdoutMeanLayout.evaluations,
    holdoutOracleCandidateEvaluations: holdoutOracleLayouts.reduce((sum, layout) => sum + layout.evaluations, 0),
    heldoutLoss,
    heldoutExpectedLoss,
    fairSelectionDiagnostics: objective === 'fair' ? {
      productionUnderProductionPhase: fairMetrics(analyzeAtPhase(scene,
        scene.objects.concat(productionLayout.facilities), { x: 0, z: 0 })).fractions,
      phaseAverageUnderProductionPhase: fairMetrics(analyzeAtPhase(scene,
        scene.objects.concat(phaseAverageLayout.facilities), { x: 0, z: 0 })).fractions
    } : null
  });
}

const expectedKinds = new Set(['sail', 'tree']);
const expectedObjectives = new Set(['total', 'fair']);
if (configurations.length !== 8 || new Set(configurations.map((item) => `${item.maxFacilityCount}:${item.kind}:${item.objective}`)).size !== 8
  || configurations.some((item) => !expectedKinds.has(item.kind) || !expectedObjectives.has(item.objective)
    || ![1, 2].includes(item.maxFacilityCount) || !Number.isInteger(item.candidateCount)
    || item.candidateCount < 1 || item.productionLayout.length > item.maxFacilityCount
    || item.phaseAverageLayout.length > item.maxFacilityCount
    || item.holdoutMeanLayout.length > item.maxFacilityCount
    || item.productionFacilitiesPlaced !== item.productionLayout.length
    || item.phaseAverageFacilitiesPlaced !== item.phaseAverageLayout.length || !finiteTree(item))) {
  throw new Error(`Output preflight failed for eight kind/count/objective combinations: ${JSON.stringify(configurations)}`);
}
const payload = {
  study: 'Held-out spatial-phase stability in the fictional Commonshade courtyard',
  source: 'public/presets.mjs sampleScene; fixed buildings and existing trees retained; added facilities removed before candidate evaluation.',
  assumptions: {
    date: scene.site.date, fixedUtcOffset: scene.site.utcOffset,
    candidateSet: 'Same deterministic bounded placement candidates as optimizePlan for 6x6 m facilities; building footprints excluded. The two-facility condition uses sequential greedy placement.',
    trainingOffsets: OFFSETS_TRAIN,
    holdoutOffsets: OFFSETS_HOLDOUT,
    phasesPerSet: 16,
    temporalStepMinutes: TIME_STEP_MINUTES,
    temporalSampling: 'same occupancy-clipped 30-minute midpoint integration for all candidates and phases; spatial phase is the only varied sample coordinate.',
    geometry: 'Production sunPosition and transmissionAt with the fictional scene buildings, existing tree crowns, zones, schedules, and counts.',
    facilityTypes: 'Sail: 6x6 m, 3.5 m high, opaque. Tree: 6x6 m, 5 m high, 15% direct transmission.',
    oracle: 'Best candidate within this fixed finite candidate set for each held-out phase, not continuous-space or physical ground truth.',
    generalization: 'Also compare each selected fixed greedy layout averaged over the 16 held-out phases against a fixed layout selected using the 16 held-out phase mean; this expected-score comparison is distinct from per-phase oracle regret.',
    fairLoss: 'Leximin shade-fraction comparison first; shaded-person-hour tie-break separately. No total-person-hour regret is used for the fair objective.'
  },
  sourceScene: scene,
  outputPreflight: { sceneValid: true, sourceIdsUnique: true, expectedConfigurationCount: 8,
    actualConfigurationCount: configurations.length, identitiesUnique: true,
    finiteMetrics: configurations.every(finiteTree) },
  elapsedSeconds: (performance.now() - started) / 1000,
  configurations
};
await writeFile(OUTPUT, `${JSON.stringify(payload, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify({ output: OUTPUT, elapsedSeconds: payload.elapsedSeconds,
  configurations: configurations.map(({ kind, objective, maxFacilityCount, candidateCount,
    heldoutLoss, heldoutExpectedLoss }) =>
    ({ kind, objective, maxFacilityCount, candidateCount, heldoutLoss, heldoutExpectedLoss })) }, null, 2));
