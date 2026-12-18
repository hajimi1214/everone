import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePlan, candidatePositions, optimizePlan } from '../../public/engine/analysis.mjs';
import { transmissionAt } from '../../public/engine/geometry.mjs';
import { sunPosition } from '../../public/engine/solar.mjs';
import { validateProject } from '../../public/project.mjs';
import { sampleScene } from '../../public/presets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outputPath = path.join(ROOT, 'research/sampling/mixed-default-phase-transfer-v2.json');
const sourcePaths = [
  'research/sampling/mixed-default-phase-transfer.mjs',
  'public/presets.mjs',
  'public/engine/analysis.mjs',
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'public/project.mjs'
];
const trainingAxis = [0, 0.5, 1, 1.5];
const holdoutAxis = [0.25, 0.75, 1.25, 1.75];
const trainingPhases = trainingAxis.flatMap(x => trainingAxis.map(z => ({ x, z, group: 'training' })));
const mixedPhases = [
  ...trainingAxis.flatMap(x => holdoutAxis.map(z => ({ x, z, group: 'training-x/holdout-z' }))),
  ...holdoutAxis.flatMap(x => trainingAxis.map(z => ({ x, z, group: 'holdout-x/training-z' })))
];
const cellSize = 2;
const stepMinutes = 30;
const maximumFacilities = 2;
const epsilon = 1e-10;
const preflightMode = process.argv[2] === '--preflight';
const verifyMode = process.argv[2] === '--verify';
const verificationPath = verifyMode ? path.resolve(ROOT, process.argv[3] ?? '') : null;
if (verifyMode ? process.argv.length !== 4 : process.argv.length !== (preflightMode ? 3 : 2)) {
  throw new Error('Usage: node mixed-default-phase-transfer.mjs --preflight | --verify <result.json>');
}
if (verifyMode && verificationPath !== outputPath) {
  throw new Error(`Verification requires the recorded result: ${outputPath}`);
}
const storedResult = verifyMode ? JSON.parse(await readFile(verificationPath, 'utf8')) : null;
if (verifyMode ? !existsSync(outputPath) : !preflightMode && existsSync(outputPath)) {
  throw new Error(verifyMode ? `Verification input does not exist: ${outputPath}` : `Output exists; refusing overwrite: ${outputPath}`);
}

function round(value) {
  return Number(value.toPrecision(12));
}

function finite(value) {
  return Array.isArray(value) ? value.every(finite)
    : value && typeof value === 'object'
      ? Object.values(value).every(finite)
      : typeof value !== 'number' || Number.isFinite(value);
}

function phaseCells(minimum, maximum, offset) {
  const boundaries = [minimum, maximum];
  let boundary = minimum + (offset === 0 ? cellSize : offset);
  while (boundary < maximum - epsilon) {
    boundaries.push(boundary);
    boundary += cellSize;
  }
  const sorted = [...new Set(boundaries)].sort((left, right) => left - right);
  return sorted.slice(1).map((end, index) => ({
    end,
    start: sorted[index],
    midpoint: (sorted[index] + end) / 2
  }));
}

function timeIntervals(zone) {
  const start = Math.max(6, zone.start);
  const end = Math.min(20, zone.end);
  const intervals = [];
  for (let bin = Math.floor((start - 6) * 60 / stepMinutes);
    6 + bin * stepMinutes / 60 < end; bin += 1) {
    const from = Math.max(start, 6 + bin * stepMinutes / 60);
    const to = Math.min(end, 6 + (bin + 1) * stepMinutes / 60);
    if (to > from + epsilon) intervals.push({ midpoint: (from + to) / 2, duration: to - from });
  }
  return intervals;
}

function evaluatePhase(scene, objects, phase) {
  let totalPersonHours = 0;
  let totalOccupiedPersonHours = 0;
  const zones = scene.zones.map(zone => {
    const west = zone.x - zone.width / 2;
    const east = zone.x + zone.width / 2;
    const north = zone.z - zone.depth / 2;
    const south = zone.z + zone.depth / 2;
    const xs = phaseCells(west, east, phase.x);
    const zs = phaseCells(north, south, phase.z);
    let exposureHours = 0;
    let scheduledHours = 0;
    for (const interval of timeIntervals(zone)) {
      const sun = sunPosition(scene.site, interval.midpoint);
      if (sun.up <= 0 || sun.altitude <= 0) continue;
      let areaTransmission = 0;
      for (const x of xs) for (const z of zs) {
        areaTransmission += transmissionAt(x.midpoint, z.midpoint, objects, sun)
          * (x.end - x.start) * (z.end - z.start);
      }
      scheduledHours += interval.duration;
      exposureHours += areaTransmission / (zone.width * zone.depth) * interval.duration;
    }
    exposureHours = Math.max(0, Math.min(scheduledHours, exposureHours));
    const personHours = exposureHours * zone.people;
    totalPersonHours += personHours;
    totalOccupiedPersonHours += scheduledHours * zone.people;
    return {
      id: zone.id,
      exposureHours,
      scheduledHours,
      shadeFraction: scheduledHours > 0 ? 1 - exposureHours / scheduledHours : 0,
      personHours
    };
  });
  return { zones, totalPersonHours, totalOccupiedPersonHours };
}

function averageResults(results) {
  return {
    zones: results[0].zones.map((zone, index) => ({
      id: zone.id,
      exposureHours: results.reduce((sum, result) => sum + result.zones[index].exposureHours, 0) / results.length,
      scheduledHours: results.reduce((sum, result) => sum + result.zones[index].scheduledHours, 0) / results.length,
      shadeFraction: results.reduce((sum, result) => sum + result.zones[index].shadeFraction, 0) / results.length,
      personHours: results.reduce((sum, result) => sum + result.zones[index].personHours, 0) / results.length
    })),
    totalPersonHours: results.reduce((sum, result) => sum + result.totalPersonHours, 0) / results.length,
    totalOccupiedPersonHours: results.reduce((sum, result) => sum + result.totalOccupiedPersonHours, 0) / results.length
  };
}

function fairMetrics(analysis, scene) {
  const activeIds = new Set(scene.zones.filter(zone => zone.people > 0).map(zone => zone.id));
  const zones = analysis.zones.filter(zone => activeIds.has(zone.id) && zone.scheduledHours > 0);
  return {
    fractions: zones.map(zone => zone.shadeFraction).sort((left, right) => left - right),
    shadedPersonHours: analysis.totalOccupiedPersonHours - analysis.totalPersonHours
  };
}

function compareFair(left, right) {
  for (let index = 0; index < Math.min(left.fractions.length, right.fractions.length); index += 1) {
    const difference = left.fractions[index] - right.fractions[index];
    if (Math.abs(difference) > epsilon) return difference;
  }
  if (left.fractions.length !== right.fractions.length) return left.fractions.length - right.fractions.length;
  return left.shadedPersonHours - right.shadedPersonHours;
}

function isBetter(objective, candidate, current, scene) {
  return objective === 'total'
    ? candidate.totalPersonHours < current.totalPersonHours - epsilon
    : compareFair(fairMetrics(candidate, scene), fairMetrics(current, scene)) > epsilon;
}

function layoutObjects(scene, positions) {
  const fixedObjects = scene.objects.filter(object => !object.added);
  const width = Math.min(6, scene.bounds.width);
  const depth = Math.min(6, scene.bounds.depth);
  return fixedObjects.concat(positions.map((position, index) => ({
    id: `commonshade-sail-${index + 1}`,
    kind: 'sail',
    x: position.x,
    z: position.z,
    width,
    depth,
    height: 3.5,
    transmission: 0,
    added: true
  })));
}

function scoreObjects(scene, objects, phases) {
  return averageResults(phases.map(phase => evaluatePhase(scene, objects, phase)));
}

function candidateCenters(scene) {
  const width = Math.min(6, scene.bounds.width);
  const depth = Math.min(6, scene.bounds.depth);
  const spacing = Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8);
  const buildings = scene.objects.filter(object => !object.added && object.kind === 'building');
  return candidatePositions(scene, width, depth, spacing).filter(candidate => !buildings.some(building => (
    Math.abs(candidate.x - building.x) < (width + building.width) / 2 - epsilon
      && Math.abs(candidate.z - building.z) < (depth + building.depth) / 2 - epsilon
  )));
}

function greedyLayout(scene, objective, candidates, phases) {
  let positions = [];
  let current = scoreObjects(scene, layoutObjects(scene, positions), phases);
  let evaluated = 0;
  for (let placement = 0; placement < maximumFacilities; placement += 1) {
    let best = null;
    for (const candidate of candidates) {
      if (positions.some(position => position.x === candidate.x && position.z === candidate.z)) continue;
      const candidatePositions = positions.concat(candidate);
      const analysis = scoreObjects(scene, layoutObjects(scene, candidatePositions), phases);
      evaluated += 1;
      if (!isBetter(objective, analysis, current, scene)) continue;
      if (!best || isBetter(objective, analysis, best.analysis, scene)) {
        best = { position: candidate, analysis };
      }
    }
    if (!best) break;
    positions = positions.concat(best.position);
    current = best.analysis;
  }
  return { positions, evaluated, result: current };
}

function serializeAnalysis(analysis) {
  return {
    totalPersonHours: round(analysis.totalPersonHours),
    totalOccupiedPersonHours: round(analysis.totalOccupiedPersonHours),
    zones: analysis.zones.map(zone => ({
      id: zone.id,
      exposureHours: round(zone.exposureHours),
      scheduledHours: round(zone.scheduledHours),
      shadeFraction: round(zone.shadeFraction),
      personHours: round(zone.personHours)
    }))
  };
}

function serializePhaseResults(results) {
  return results.map(({ phase, result }) => ({
    phase,
    totalPersonHours: round(result.totalPersonHours),
    zones: result.zones.map(zone => ({
      id: zone.id,
      exposureHours: round(zone.exposureHours),
      scheduledHours: round(zone.scheduledHours),
      shadeFraction: round(zone.shadeFraction),
      personHours: round(zone.personHours)
    }))
  }));
}

function validateAnalysis(analysis, scene, context) {
  if (analysis.zones.length !== scene.zones.length
    || analysis.zones.some((zone, index) => zone.id !== scene.zones[index].id)
    || !Number.isFinite(analysis.totalPersonHours)
    || !Number.isFinite(analysis.totalOccupiedPersonHours)) {
    throw new Error(`Invalid analysis shape: ${context}`);
  }
  const personHours = analysis.zones.reduce((sum, zone) => sum + zone.personHours, 0);
  const occupiedPersonHours = analysis.zones.reduce((sum, zone, index) => (
    sum + zone.scheduledHours * scene.zones[index].people
  ), 0);
  if (Math.abs(personHours - analysis.totalPersonHours) > 1e-7
    || Math.abs(occupiedPersonHours - analysis.totalOccupiedPersonHours) > 1e-7) {
    throw new Error(`Per-zone totals differ: ${context}`);
  }
}

const scene = structuredClone(sampleScene);
const validationIssues = validateProject(scene);
if (validationIssues.length) throw new Error(`Default scene invalid: ${validationIssues[0].message}`);
if (scene.objects.filter(object => object.kind === 'building').length !== 2
  || scene.objects.filter(object => object.kind === 'tree').length !== 2
  || scene.zones.length !== 3) {
  throw new Error('Default-scene transfer preflight expected two buildings, two trees, and three zones.');
}
const candidates = candidateCenters(scene);
if (candidates.length < 1) throw new Error('No legal sail candidate centers.');
const objectives = {};
for (const objective of ['total', 'fair']) {
  const production = optimizePlan(scene, { count: maximumFacilities, kind: 'sail', objective });
  const productionPositions = production.objects.filter(object => object.added)
    .map(({ x, z }) => ({ x, z }));
  const single = greedyLayout(scene, objective, candidates, [{ x: 0, z: 0 }]);
  const training = greedyLayout(scene, objective, candidates, trainingPhases);
  if (JSON.stringify(single.positions) !== JSON.stringify(productionPositions)) {
    throw new Error(`Single-phase layout does not match the product optimizer for ${objective}.`);
  }
  validateAnalysis(analyzePlan({ ...scene, objects: layoutObjects(scene, single.positions) }, {
    stepMinutes, cellSize, grid: false
  }), scene, `${objective}/single production parity`);

  const singleMixedResults = mixedPhases.map(phase => ({
    phase,
    result: evaluatePhase(scene, layoutObjects(scene, single.positions), phase)
  }));
  const trainingMixedResults = mixedPhases.map(phase => ({
    phase,
    result: evaluatePhase(scene, layoutObjects(scene, training.positions), phase)
  }));
  const singleMixedMean = averageResults(singleMixedResults.map(item => item.result));
  const trainingMixedMean = averageResults(trainingMixedResults.map(item => item.result));
  const fineResults = {};
  for (const fineCellSize of [0.5, 0.25]) {
    const singleAnalysis = analyzePlan({ ...scene, objects: layoutObjects(scene, single.positions) }, {
      stepMinutes, cellSize: fineCellSize, grid: false
    });
    const trainingAnalysis = analyzePlan({ ...scene, objects: layoutObjects(scene, training.positions) }, {
      stepMinutes, cellSize: fineCellSize, grid: false
    });
    validateAnalysis(singleAnalysis, scene, `${objective}/single/${fineCellSize}m`);
    validateAnalysis(trainingAnalysis, scene, `${objective}/phase-mean/${fineCellSize}m`);
    fineResults[fineCellSize] = {
      singlePhase: serializeAnalysis(singleAnalysis),
      phaseMean: serializeAnalysis(trainingAnalysis),
      totalPersonHoursChange: round(trainingAnalysis.totalPersonHours - singleAnalysis.totalPersonHours),
      singleFairFractions: fairMetrics(singleAnalysis, scene).fractions.map(round),
      phaseMeanFairFractions: fairMetrics(trainingAnalysis, scene).fractions.map(round)
    };
  }
  objectives[objective] = {
    candidateCount: candidates.length,
    productionEvaluations: production.evaluated,
    phaseMeanCandidateEvaluations: training.evaluated,
    productionPositions,
    phaseMeanPositions: training.positions,
    productionBaselineAt2m: serializeAnalysis(production.comparison.baseline),
    productionProposalAt2m: serializeAnalysis(production.comparison.proposal),
    trainingScoreAt16Phases: serializeAnalysis(training.result),
    mixedHoldout: {
      phaseCount: mixedPhases.length,
      singlePhase: serializeAnalysis(singleMixedMean),
      phaseMean: serializeAnalysis(trainingMixedMean),
      totalPersonHoursChange: round(trainingMixedMean.totalPersonHours - singleMixedMean.totalPersonHours),
      leximinComparison: Math.sign(compareFair(
        fairMetrics(trainingMixedMean, scene), fairMetrics(singleMixedMean, scene)
      )),
      phaseResults: {
        singlePhase: serializePhaseResults(singleMixedResults),
        phaseMean: serializePhaseResults(trainingMixedResults)
      }
    },
    finerFixedLayoutChecks: fineResults
  };
  validateAnalysis(production.comparison.proposal, scene, `${objective}/production 2m`);
  validateAnalysis(training.result, scene, `${objective}/phase-mean training`);
}

const sourceHashes = {};
for (const sourcePath of sourcePaths) {
  sourceHashes[sourcePath] = createHash('sha256')
    .update(await readFile(path.join(ROOT, sourcePath))).digest('hex');
}
const result = {
  study: 'Phase-mean scoring transfer to the default mixed-occluder courtyard',
  status: 'One fixed fictional courtyard; exploratory transfer check, not field or population validation.',
  inputPath: 'public/presets.mjs#sampleScene',
  sceneId: scene.id,
  sceneComposition: {
    buildings: scene.objects.filter(object => object.kind === 'building').length,
    trees: scene.objects.filter(object => object.kind === 'tree').length,
    zones: scene.zones.map(({ id, people, start, end }) => ({ id, people, start, end }))
  },
  methods: {
    production: 'Current deterministic 2 m zone-relative midpoint scoring for two opaque 6×6 m sails.',
    phaseMean: 'Same finite candidates and greedy stopping rule, averaging per-zone metrics across 16 offsets {0, 0.5, 1, 1.5} m on each axis.',
    mixedHoldout: '32 fixed layouts evaluated at the cross-axis combinations of training and holdout offsets; neither axis pair repeats a training pair.',
    finerChecks: 'Same layout and 30-minute time midpoint with 0.5 m and 0.25 m spatial midpoint cells; these are numerical sensitivity checks, not truth bounds.'
  },
  preflight: {
    sceneValid: true,
    productSinglePhaseLayoutsMatch: true,
    uniqueZoneIds: new Set(scene.zones.map(zone => zone.id)).size === scene.zones.length,
    candidates: candidates.length,
    allMetricsFinite: finite(objectives)
  },
  sourceHashes,
  objectives
};
if (!result.preflight.allMetricsFinite || !result.preflight.uniqueZoneIds) {
  throw new Error('Mixed-occluder result preflight failed.');
}
if (verifyMode) {
  assert.deepEqual(storedResult, result, 'Stored mixed-occluder result differs from recomputed output.');
} else if (!preflightMode) {
  await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
}
console.log(JSON.stringify({
  ...(verifyMode ? { verified: outputPath } : preflightMode ? { preflight: 'passed', readOnly: true, outputPath }
    : { output: outputPath }),
  inputPath: result.inputPath,
  sceneId: result.sceneId,
  preflight: result.preflight,
  objectives: Object.fromEntries(Object.entries(objectives).map(([objective, data]) => [objective, {
    productionPositions: data.productionPositions,
    phaseMeanPositions: data.phaseMeanPositions,
    mixedHoldoutPersonHoursChange: data.mixedHoldout.totalPersonHoursChange,
    mixedHoldoutFairLeximinComparison: data.mixedHoldout.leximinComparison,
    fineGridPersonHoursChanges: Object.fromEntries(Object.entries(data.finerFixedLayoutChecks)
      .map(([resolution, values]) => [resolution, values.totalPersonHoursChange]))
  }]))
}, null, 2));
