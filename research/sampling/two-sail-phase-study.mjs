import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { analyzePlan, candidatePositions } from '../../public/engine/analysis.mjs';
import { transmissionAt } from '../../public/engine/geometry.mjs';
import { sunPosition } from '../../public/engine/solar.mjs';
import { validateProject } from '../../public/project.mjs';
import { analyzeRectangles } from './rectangle-reference.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCENARIOS = 32;
const CELL_SIZE = 2;
const STEP_MINUTES = 30;
const MAX_FACILITIES = 2;
const TRAIN_AXIS = [0, 0.5, 1, 1.5];
const HOLDOUT_AXIS = [0.25, 0.75, 1.25, 1.75];
const TRAIN_PHASES = TRAIN_AXIS.flatMap(x => TRAIN_AXIS.map(z => ({ x, z })));
const HOLDOUT_PHASES = HOLDOUT_AXIS.flatMap(x => HOLDOUT_AXIS.map(z => ({ x, z })));
const OBJECTIVES = ['total', 'fair'];
const EPSILON = 1e-10;
const started = performance.now();
const COLORS = ['#d5815a', '#d5ae67', '#819d9c', '#789775'];
const SITE = { latitude: 31.23, longitude: 121.47, utcOffset: 8, date: '2026-06-21' };
const BOUNDS = { width: 48, depth: 34 };
const SAIL = { kind: 'sail', width: 6, depth: 6, height: 3.5, transmission: 0, added: true };
const SOURCE_PATHS = [
  'public/engine/analysis.mjs',
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'public/project.mjs',
  'research/sampling/rectangle-reference.mjs'
];

const verifyMode = process.argv[2] === '--verify';
const verificationPathInput = verifyMode ? process.argv[3] : null;
if (verifyMode && !verificationPathInput) throw new Error('Usage: node two-sail-phase-study.mjs --verify <results.json>');
const storedDocument = verifyMode
  ? JSON.parse(await readFile(path.resolve(ROOT, verificationPathInput), 'utf8'))
  : null;
const seedInput = verifyMode ? storedDocument.seed : process.argv[2] ?? '0xdecafbad';
const SEED = Number(seedInput);
if (!Number.isInteger(SEED) || SEED < 0 || SEED > 0xffff_ffff) {
  throw new RangeError(`seed must be an unsigned 32-bit integer; received ${JSON.stringify(seedInput)}`);
}
const outputInput = verifyMode
  ? verificationPathInput
  : process.argv[3] ?? `research/sampling/two-sail-phase-${SEED.toString(16).padStart(8, '0')}.json`;
const OUTPUT = path.resolve(ROOT, outputInput);
if (OUTPUT !== path.join(ROOT, path.relative(ROOT, OUTPUT)) || !OUTPUT.startsWith(`${ROOT}${path.sep}`)) {
  throw new RangeError(`output must be within the repository: ${OUTPUT}`);
}
if (verifyMode ? !existsSync(OUTPUT) : existsSync(OUTPUT)) {
  throw new Error(verifyMode ? `Verification input does not exist: ${OUTPUT}` : `Output exists; refusing overwrite: ${OUTPUT}`);
}

let randomState = SEED >>> 0;
function random() {
  randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
  return randomState / 0x1_0000_0000;
}

function round(value) {
  return Number(value.toPrecision(12));
}

function makeScene(index) {
  const zoneCount = 2 + Math.floor(random() * 3);
  const zones = [];
  for (let zoneIndex = 0; zoneIndex < zoneCount; zoneIndex += 1) {
    let placed = null;
    for (let attempt = 0; attempt < 500; attempt += 1) {
      const width = 6 + Math.floor(random() * 7);
      const depth = 4 + Math.floor(random() * 5);
      const candidate = {
        id: `zone-${zoneIndex + 1}`,
        label: `Activity ${zoneIndex + 1}`,
        color: COLORS[zoneIndex % COLORS.length],
        x: round(width / 2 + random() * (BOUNDS.width - width)),
        z: round(depth / 2 + random() * (BOUNDS.depth - depth)),
        width,
        depth,
        people: 3 + Math.floor(random() * 28),
        start: 9 + Math.floor(random() * 5),
        end: 0
      };
      candidate.end = Math.min(18, candidate.start + 2 + Math.floor(random() * 4));
      const separated = zones.every(zone => (
        Math.abs(candidate.x - zone.x) >= (candidate.width + zone.width) / 2
        || Math.abs(candidate.z - zone.z) >= (candidate.depth + zone.depth) / 2
      ));
      if (separated) {
        placed = candidate;
        break;
      }
    }
    if (!placed) throw new Error(`Unable to place non-overlapping zone ${zoneIndex + 1} in scene ${index + 1}`);
    zones.push(placed);
  }
  return {
    schemaVersion: 1,
    id: `two-sail-${SEED.toString(16).padStart(8, '0')}-${String(index + 1).padStart(3, '0')}`,
    title: `Two-sail synthetic scene ${index + 1}`,
    site: { ...SITE },
    bounds: { ...BOUNDS },
    objects: [],
    zones
  };
}

function phaseCells(minimum, maximum, offset) {
  const boundaries = [minimum, maximum];
  let boundary = minimum + (offset === 0 ? CELL_SIZE : offset);
  while (boundary < maximum - EPSILON) {
    boundaries.push(boundary);
    boundary += CELL_SIZE;
  }
  const sorted = [...new Set(boundaries)].sort((left, right) => left - right);
  return sorted.slice(1).map((end, index) => ({
    start: sorted[index],
    end,
    midpoint: (sorted[index] + end) / 2
  }));
}

function timeIntervals(zone) {
  const start = Math.max(6, zone.start);
  const end = Math.min(20, zone.end);
  const intervals = [];
  for (let bin = Math.floor((start - 6) * 60 / STEP_MINUTES);
    6 + bin * STEP_MINUTES / 60 < end; bin += 1) {
    const from = Math.max(start, 6 + bin * STEP_MINUTES / 60);
    const to = Math.min(end, 6 + (bin + 1) * STEP_MINUTES / 60);
    if (to > from + EPSILON) intervals.push({ midpoint: (from + to) / 2, duration: to - from });
  }
  return intervals;
}

const intervalCache = new WeakMap();
function intervalsFor(scene) {
  if (!intervalCache.has(scene)) {
    intervalCache.set(scene, scene.zones.map(zone => timeIntervals(zone)));
  }
  return intervalCache.get(scene);
}

function evaluatePhase(scene, facilities, phase) {
  let totalPersonHours = 0;
  let totalOccupiedPersonHours = 0;
  const objects = facilities;
  const intervalsByZone = intervalsFor(scene);
  const zones = scene.zones.map((zone, zoneIndex) => {
    const west = zone.x - zone.width / 2;
    const east = zone.x + zone.width / 2;
    const north = zone.z - zone.depth / 2;
    const south = zone.z + zone.depth / 2;
    const xs = phaseCells(west, east, phase.x);
    const zs = phaseCells(north, south, phase.z);
    const scheduledIntervals = intervalsByZone[zoneIndex];
    let exposureHours = 0;
    let scheduledHours = 0;
    for (const interval of scheduledIntervals) {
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

function evaluateExact(scene, facilities) {
  return analyzeRectangles({ ...scene, objects: facilities }, { stepMinutes: STEP_MINUTES });
}

function averageResults(results) {
  const count = results.length;
  return {
    zones: results[0].zones.map((zone, index) => ({
      id: zone.id,
      exposureHours: results.reduce((sum, result) => sum + result.zones[index].exposureHours, 0) / count,
      scheduledHours: results.reduce((sum, result) => sum + result.zones[index].scheduledHours, 0) / count,
      shadeFraction: results.reduce((sum, result) => sum + result.zones[index].shadeFraction, 0) / count,
      personHours: results.reduce((sum, result) => sum + result.zones[index].personHours, 0) / count
    })),
    totalPersonHours: results.reduce((sum, result) => sum + result.totalPersonHours, 0) / count,
    totalOccupiedPersonHours: results.reduce((sum, result) => sum + result.totalOccupiedPersonHours, 0) / count
  };
}

function fairMetrics(result, scene) {
  return {
    fractions: result.zones
      .filter(zone => zone.scheduledHours > 0 && scene.zones.find(source => source.id === zone.id).people > 0)
      .map(zone => zone.shadeFraction)
      .sort((left, right) => left - right),
    shadedPersonHours: Math.max(0, result.totalOccupiedPersonHours - result.totalPersonHours)
  };
}

function compareFair(left, right) {
  for (let index = 0; index < left.fractions.length; index += 1) {
    const difference = left.fractions[index] - right.fractions[index];
    if (Math.abs(difference) > EPSILON) return difference;
  }
  return left.shadedPersonHours - right.shadedPersonHours;
}

function better(objective, result, best, scene) {
  if (!best) return true;
  return objective === 'total'
    ? result.totalPersonHours < best.result.totalPersonHours - EPSILON
    : compareFair(fairMetrics(result, scene), fairMetrics(best.result, scene)) > EPSILON;
}

function scoreFacilities(scene, facilities, phases) {
  return averageResults(phases.map(phase => evaluatePhase(scene, facilities, phase)));
}

function buildFacility(position, sequence) {
  return { id: `study-sail-${sequence}`, ...SAIL, x: position.x, z: position.z };
}

function greedyLayout(scene, candidates, objective, phases) {
  const selected = [];
  let current = scoreFacilities(scene, selected, phases);
  let evaluations = 0;
  for (let step = 0; step < MAX_FACILITIES; step += 1) {
    let best = null;
    candidates.forEach((position, candidateIndex) => {
      const candidateFacilities = selected.concat(buildFacility(position, step + 1));
      const result = scoreFacilities(scene, candidateFacilities, phases);
      evaluations += 1;
      if (better(objective, result, best, scene)) best = { candidateIndex, result, facilities: candidateFacilities };
    });
    if (!best) break;
    const improves = objective === 'total'
      ? best.result.totalPersonHours < current.totalPersonHours - EPSILON
      : compareFair(fairMetrics(best.result, scene), fairMetrics(current, scene)) > EPSILON;
    if (!improves) break;
    selected.push(best.facilities.at(-1));
    current = best.result;
  }
  return {
    facilities: selected,
    candidateEvaluations: evaluations,
    phaseEvaluations: (evaluations + 1) * phases.length
  };
}

function exactPasses(scene, layout) {
  const result = evaluateExact(scene, layout.facilities);
  return {
    result,
    positions: layout.facilities.map(({ x, z }) => ({ x, z })),
    facilitiesPlaced: layout.facilities.length
  };
}

function exhaustiveOracle(scene, candidates) {
  const empty = [];
  const emptyResult = evaluateExact(scene, empty);
  const best = {
    total: { positions: [], result: emptyResult },
    fair: { positions: [], result: emptyResult }
  };
  let evaluations = 1;
  const consider = (positions) => {
    const facilities = positions.map((position, index) => buildFacility(position, index + 1));
    const result = evaluateExact(scene, facilities);
    evaluations += 1;
    for (const objective of OBJECTIVES) {
      if (better(objective, result, { result: best[objective].result }, scene)) {
        best[objective] = { positions, result };
      }
    }
  };
  for (let first = 0; first < candidates.length; first += 1) {
    consider([candidates[first]]);
    for (let second = first + 1; second < candidates.length; second += 1) {
      consider([candidates[first], candidates[second]]);
    }
  }
  return { best, evaluations };
}

function phasePasses(scene, layout, phases) {
  return phases.map(phase => ({ phase, result: evaluatePhase(scene, layout.facilities, phase) }));
}

function serializePhaseResults(results) {
  return results.map(({ phase, result }) => ({
    phase: { x: phase.x, z: phase.z },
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

function summarizeHoldout(results, scene) {
  const mean = averageResults(results.map(({ result }) => result));
  const ranked = fairMetrics(mean, scene).fractions;
  return {
    totalPersonHours: round(mean.totalPersonHours),
    zoneShadeFractionsById: mean.zones.map(zone => ({ id: zone.id, shadeFraction: round(zone.shadeFraction) })),
    leximinFractions: ranked.map(round)
  };
}

function fairLoss(selected, comparator, scene) {
  const selectedMetrics = fairMetrics(selected, scene);
  const comparatorMetrics = fairMetrics(comparator, scene);
  const comparison = compareFair(selectedMetrics, comparatorMetrics);
  let firstDifferenceLevel = null;
  for (let index = 0; index < comparatorMetrics.fractions.length; index += 1) {
    if (Math.abs(selectedMetrics.fractions[index] - comparatorMetrics.fractions[index]) > EPSILON) {
      firstDifferenceLevel = index + 1;
      break;
    }
  }
  return {
    selectedIsWorse: comparison < -EPSILON,
    firstDifferenceLevel,
    leximinFractionDifference: round(selectedMetrics.fractions[0] - comparatorMetrics.fractions[0]),
    shadedPersonHoursDifference: round(selectedMetrics.shadedPersonHours - comparatorMetrics.shadedPersonHours)
  };
}

function finiteTree(value) {
  if (Array.isArray(value)) return value.every(finiteTree);
  if (!value || typeof value !== 'object') return typeof value !== 'number' || Number.isFinite(value);
  return Object.values(value).every(finiteTree);
}

const phases = {
  train: TRAIN_PHASES,
  holdout: HOLDOUT_PHASES,
  production: [{ x: 0, z: 0 }]
};
const scenes = Array.from({ length: SCENARIOS }, (_, index) => makeScene(index));
for (const scene of scenes) {
  const issues = validateProject(scene);
  if (issues.length) throw new Error(`Scene preflight ${scene.id}: ${issues.map(issue => issue.message).join('; ')}`);
  const ids = [...scene.objects, ...scene.zones].map(item => item.id);
  if (new Set(ids).size !== ids.length) throw new Error(`Duplicate source IDs in ${scene.id}`);
}

const rows = [];
let zeroPhaseSelectedLayoutParityChecks = 0;
for (const scene of scenes) {
  const candidates = candidatePositions(scene, SAIL.width, SAIL.depth,
    Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8));
  if (!candidates.length) throw new Error(`No candidates in ${scene.id}`);
  const baselineGrid = evaluatePhase(scene, [], phases.production[0]);
  const baselineExact = evaluateExact(scene, []);
  const oracle = exhaustiveOracle(scene, candidates);
  const engineBaseline = analyzePlan(scene, { stepMinutes: STEP_MINUTES, cellSize: CELL_SIZE, grid: false });
  if (Math.abs(baselineGrid.totalPersonHours - engineBaseline.totalPersonHours) > 1e-9
    || Math.abs(baselineGrid.totalPersonHours - baselineExact.totalPersonHours) > 1e-9) {
    throw new Error(`Baseline parity failed in ${scene.id}: ${JSON.stringify({
      phaseZero: baselineGrid.totalPersonHours,
      engine: engineBaseline.totalPersonHours,
      exact: baselineExact.totalPersonHours
    })}`);
  }

  for (const objective of OBJECTIVES) {
    const singleLayout = greedyLayout(scene, candidates, objective, phases.production);
    const averagedLayout = greedyLayout(scene, candidates, objective, phases.train);
    const singleExact = exactPasses(scene, singleLayout);
    const averagedExact = exactPasses(scene, averagedLayout);
    const exactBest = oracle.best[objective];
    const singleProduction = analyzePlan({ ...scene, objects: singleLayout.facilities }, {
      stepMinutes: STEP_MINUTES, cellSize: CELL_SIZE, grid: false
    });
    const singlePhaseResult = evaluatePhase(scene, singleLayout.facilities, phases.production[0]);
    if (Math.abs(singleProduction.totalPersonHours - singlePhaseResult.totalPersonHours) > 1e-9
      || singleProduction.zones.some((zone, index) => (
        zone.id !== singlePhaseResult.zones[index].id
        || Math.abs(zone.exposureHours - singlePhaseResult.zones[index].exposureHours) > 1e-9
        || Math.abs(zone.shadeFraction - singlePhaseResult.zones[index].shadeFraction) > 1e-9
      ))) {
      throw new Error(`Single-phase selected layout does not match production analysis in ${scene.id}/${objective}`);
    }
    zeroPhaseSelectedLayoutParityChecks += 1;
    const singleHoldout = phasePasses(scene, singleLayout, phases.holdout);
    const averagedHoldout = phasePasses(scene, averagedLayout, phases.holdout);
    const singleHoldoutMean = summarizeHoldout(singleHoldout, scene);
    const averagedHoldoutMean = summarizeHoldout(averagedHoldout, scene);
    const paired = {
      totalPersonHours: round(averagedExact.result.totalPersonHours - singleExact.result.totalPersonHours),
      holdoutTotalPersonHours: round(averagedHoldoutMean.totalPersonHours - singleHoldoutMean.totalPersonHours)
    };
    if (objective === 'fair') {
      paired.exactFairDecision = fairLoss(averagedExact.result, singleExact.result, scene);
      paired.holdoutFairDecision = fairLoss(
        averageResults(averagedHoldout.map(item => item.result)),
        averageResults(singleHoldout.map(item => item.result)),
        scene
      );
    }
    rows.push({
      sceneId: scene.id,
      objective,
      zoneCount: scene.zones.length,
      candidateCount: candidates.length,
      singlePhase: {
        ...singleExact,
        candidateEvaluations: singleLayout.candidateEvaluations,
        phaseEvaluations: singleLayout.phaseEvaluations,
        holdout: singleHoldoutMean,
        holdoutPhaseResults: serializePhaseResults(singleHoldout)
      },
      trainingPhaseMean: {
        ...averagedExact,
        candidateEvaluations: averagedLayout.candidateEvaluations,
        phaseEvaluations: averagedLayout.phaseEvaluations,
        holdout: averagedHoldoutMean,
        holdoutPhaseResults: serializePhaseResults(averagedHoldout)
      },
      exhaustiveExactOracle: {
        positions: exactBest.positions,
        result: exactBest.result,
        exactEvaluations: oracle.evaluations,
        candidateLayoutCount: oracle.evaluations
      },
      pairedPhaseMeanMinusSingle: paired,
      exhaustiveOracleRegret: {
        singlePersonHours: round(Math.max(0, singleExact.result.totalPersonHours - exactBest.result.totalPersonHours)),
        phaseMeanPersonHours: round(Math.max(0, averagedExact.result.totalPersonHours - exactBest.result.totalPersonHours)),
        singleFairLoss: objective === 'fair' ? fairLoss(singleExact.result, exactBest.result, scene) : null,
        phaseMeanFairLoss: objective === 'fair' ? fairLoss(averagedExact.result, exactBest.result, scene) : null
      }
    });
  }
}

const expectedRows = SCENARIOS * OBJECTIVES.length;
if (rows.length !== expectedRows) throw new Error(`Expected ${expectedRows} rows; received ${rows.length}`);
const compoundIds = rows.map(row => `${row.sceneId}\0${row.objective}`);
if (new Set(compoundIds).size !== rows.length) throw new Error('Duplicate scene/objective rows detected.');
if (!finiteTree(rows)) throw new Error('Nonfinite experiment output detected.');
for (const row of rows) {
  if (!['total', 'fair'].includes(row.objective)
    || row.candidateCount < 1 || row.singlePhase.facilitiesPlaced > MAX_FACILITIES
    || row.trainingPhaseMean.facilitiesPlaced > MAX_FACILITIES
    || row.exhaustiveExactOracle.positions.length > MAX_FACILITIES
    || row.exhaustiveExactOracle.candidateLayoutCount
      !== 1 + row.candidateCount + row.candidateCount * (row.candidateCount - 1) / 2
    || row.exhaustiveOracleRegret.singlePersonHours < -EPSILON
    || row.exhaustiveOracleRegret.phaseMeanPersonHours < -EPSILON
    || !row.singlePhase.result.zones.every(zone => Number.isFinite(zone.shadeFraction)
      && zone.shadeFraction >= 0 && zone.shadeFraction <= 1)
    || !row.trainingPhaseMean.result.zones.every(zone => Number.isFinite(zone.shadeFraction)
      && zone.shadeFraction >= 0 && zone.shadeFraction <= 1)
    || row.singlePhase.holdoutPhaseResults.length !== HOLDOUT_PHASES.length
    || row.trainingPhaseMean.holdoutPhaseResults.length !== HOLDOUT_PHASES.length
    || [...row.singlePhase.holdoutPhaseResults, ...row.trainingPhaseMean.holdoutPhaseResults]
      .some((phaseResult, index) => {
        const expected = HOLDOUT_PHASES[index % HOLDOUT_PHASES.length];
        return phaseResult.phase.x !== expected.x || phaseResult.phase.z !== expected.z
          || phaseResult.zones.length !== row.zoneCount;
      })) {
    throw new Error(`Invalid result row ${row.sceneId}/${row.objective}`);
  }
}

const sourceHashes = {};
for (const relativePath of ['research/sampling/two-sail-phase-study.mjs', ...SOURCE_PATHS]) {
  const bytes = await readFile(path.join(ROOT, relativePath));
  sourceHashes[relativePath] = createHash('sha256').update(bytes).digest('hex');
}

function summarize(valueForRow, objective) {
  const values = rows.filter(row => row.objective === objective)
    .map(valueForRow);
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
  return {
    mean: round(values.reduce((sum, value) => sum + value, 0) / values.length),
    median: round(median),
    improvedCount: values.filter(value => value < -EPSILON).length,
    worsenedCount: values.filter(value => value > EPSILON).length,
    tiedCount: values.filter(value => Math.abs(value) <= EPSILON).length
  };
}

function summarizeRegret(method, objective) {
  const regrets = rows.filter(row => row.objective === objective)
    .map(row => row.exhaustiveOracleRegret[method]);
  const sorted = [...regrets].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
  return {
    meanPersonHours: round(regrets.reduce((sum, value) => sum + value, 0) / regrets.length),
    medianPersonHours: round(median),
    zeroRegretScenes: regrets.filter(value => value <= EPSILON).length,
    positiveRegretScenes: regrets.filter(value => value > EPSILON).length
  };
}

function summarizeFair(method) {
  const losses = rows.filter(row => row.objective === 'fair')
    .map(row => row.exhaustiveOracleRegret[method]);
  return {
    worseSceneCount: losses.filter(loss => loss.selectedIsWorse).length,
    meanWeakestZoneFractionGap: round(losses.reduce((sum, loss) => (
      sum + (loss.selectedIsWorse ? -loss.leximinFractionDifference : Math.max(0, -loss.leximinFractionDifference))
    ), 0) / losses.length)
  };
}

const payload = {
  study: 'Two-sail greedy layout sensitivity to spatial phase averaging',
  status: 'Exploratory deterministic synthetic experiment; no preregistered or real-site claim.',
  seed: `0x${SEED.toString(16).padStart(8, '0')}`,
  scenarioCount: SCENARIOS,
  recordCount: rows.length,
  sceneGenerator: 'Uniform seeded zone rectangles in a 48 by 34 m fictional site; 2–4 non-overlapping zones; 6–12 m widths, 4–8 m depths, 3–30 assumed people and 2–5 hour occupancy; Shanghai latitude/longitude, 2026-06-21, UTC+08.',
  methods: {
    production: 'Sequential greedy placement of up to two fixed 6 by 6 m opaque sails, scored with the production 2 m zone-relative midpoint lattice and 30-minute occupancy-clipped solar midpoints.',
    phaseMean: 'Same deterministic candidate centers and stopping rule; at each greedy step, average per-zone metrics over the 16 Cartesian training offsets {0, 0.5, 1, 1.5} m on both zone-relative axes.',
    holdout: 'Keep each completed layout fixed and evaluate it at 16 disjoint offsets {0.25, 0.75, 1.25, 1.75} m per zone-relative axis; summarize the mean across these designed points.',
    reference: 'Analytic rectangular-area partition integration for horizontal rectangular sail shadows, exact up to floating-point roundoff; identical 30-minute temporal midpoints. Overlapping sail transmissions multiply.',
    exhaustiveReference: 'Enumerate every empty, single-center and unordered pair of distinct candidate centers using exact rectangular-area scores. This is the best layout only within the fixed finite center set and two-sail budget.',
    objectives: 'Minimize total direct-sun person-hours, or lexicographically maximize sorted occupied-zone shade fractions with shaded person-hours as the tie-break.',
    primaryEstimands: 'Within each fixed synthetic scene, compare exact-reference final total person-hours for phase-mean greedy minus production single-phase greedy; for the fair objective also compare the exact-reference leximin decision. Separately report both greedy layouts’ regret against the exhaustively best layout in the same finite set. Scene-level pairs are summarized descriptively by mean, median and improved/worsened/tied counts.'
  },
  limits: 'No buildings, trees, weather, field measurements or human participants; the two tested greedy layouts are not exhaustive, while the reference oracle is exhaustive only over the fixed candidate centers and zero-to-two facility budget. Exactness is spatial and only for rectangular sails; solar time remains midpoint sampled. Selected phase offsets are not random draws or probabilities. Synthetic scenes are related by one fixed generator and do not estimate real-site performance.',
  sourceHashes,
  outputPreflight: {
    expectedScenes: SCENARIOS,
    validatedScenes: scenes.length,
    expectedRecords: expectedRows,
    validatedRecords: rows.length,
    uniqueSceneObjectiveKeys: new Set(compoundIds).size === rows.length,
    allSourceScenesValidate: scenes.every(scene => validateProject(scene).length === 0),
    zonesNonOverlapping: scenes.every(scene => scene.zones.every((zone, index) => scene.zones.slice(index + 1).every(other => (
      Math.abs(zone.x - other.x) >= (zone.width + other.width) / 2
      || Math.abs(zone.z - other.z) >= (zone.depth + other.depth) / 2
    )))),
    zeroPhaseMatchesProductionBaseline: scenes.every(scene => {
      const phaseZero = evaluatePhase(scene, [], phases.production[0]);
      const production = analyzePlan(scene, { stepMinutes: STEP_MINUTES, cellSize: CELL_SIZE, grid: false });
      return Math.abs(phaseZero.totalPersonHours - production.totalPersonHours) <= 1e-9;
    }),
    singlePhaseSelectedLayoutsMatchProduction: zeroPhaseSelectedLayoutParityChecks === SCENARIOS * OBJECTIVES.length,
    allMetricsFinite: finiteTree(rows)
  },
  summaries: {
    totalObjectiveExactPersonHours: summarize(row => row.pairedPhaseMeanMinusSingle.totalPersonHours, 'total'),
    totalObjectiveHoldoutPersonHours: summarize(row => row.pairedPhaseMeanMinusSingle.holdoutTotalPersonHours, 'total'),
    fairObjectiveExactPersonHours: summarize(row => row.pairedPhaseMeanMinusSingle.totalPersonHours, 'fair'),
    fairObjectiveHoldoutPersonHours: summarize(row => row.pairedPhaseMeanMinusSingle.holdoutTotalPersonHours, 'fair'),
    totalObjectiveRegretToExhaustiveCandidateOracle: {
      singlePhase: summarizeRegret('singlePersonHours', 'total'),
      phaseMean: summarizeRegret('phaseMeanPersonHours', 'total')
    },
    fairObjectiveRegretToExhaustiveCandidateOracle: {
      singlePhase: summarizeFair('singleFairLoss'),
      phaseMean: summarizeFair('phaseMeanFairLoss')
    }
  },
  sceneCountsByZoneCount: Object.fromEntries([2, 3, 4].map(zoneCount => [
    zoneCount,
    scenes.filter(scene => scene.zones.length === zoneCount).length
  ])),
  scenes,
  rows
};

if (!payload.outputPreflight.zeroPhaseMatchesProductionBaseline
  || !payload.outputPreflight.zonesNonOverlapping
  || !payload.outputPreflight.singlePhaseSelectedLayoutsMatchProduction) {
  throw new Error('Final scene or production-parity preflight failed.');
}
payload.elapsedSeconds = round((performance.now() - started) / 1000);
if (verifyMode) {
  assert.deepEqual(storedDocument.sourceHashes, payload.sourceHashes, 'Source hashes differ from recorded run.');
  assert.deepEqual(storedDocument.scenes, payload.scenes, 'Generated source scenes differ from recorded scenes.');
  assert.deepEqual(storedDocument.rows, payload.rows, 'Recomputed experimental rows differ from recorded data.');
  assert.deepEqual(storedDocument.outputPreflight, payload.outputPreflight, 'Preflight record differs.');
  assert.equal(storedDocument.recordCount, payload.recordCount, 'Record count differs.');
  assert.deepEqual(storedDocument.summaries, payload.summaries, 'Derived summary statistics differ.');
  assert.deepEqual(storedDocument.sceneCountsByZoneCount, payload.sceneCountsByZoneCount, 'Zone-count stratum counts differ.');
  console.log(JSON.stringify({
    verified: OUTPUT,
    seed: payload.seed,
    scenes: payload.scenarioCount,
    records: payload.recordCount,
    sourceHashesMatch: true,
    regeneratedSceneInputsMatch: true,
    independentlyRecomputedRowsMatch: true,
    elapsedSeconds: payload.elapsedSeconds
  }, null, 2));
} else {
  await writeFile(OUTPUT, `${JSON.stringify(payload, null, 2)}\n`, { flag: 'wx' });
}
console.log(JSON.stringify({
  output: OUTPUT,
  seed: payload.seed,
  records: rows.length,
  elapsedSeconds: payload.elapsedSeconds,
  summaries: payload.summaries,
  outputPreflight: payload.outputPreflight
}, null, 2));
