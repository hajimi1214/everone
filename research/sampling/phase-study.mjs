import { writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { analyzePlan } from '../../public/engine/analysis.mjs';
import { transmissionAt } from '../../public/engine/geometry.mjs';
import { sunPosition } from '../../public/engine/solar.mjs';
import { validateProject } from '../../public/project.mjs';
import { analyzeRectangles } from './rectangle-reference.mjs';

// Synthetic, fully local experiment. No input files, field observations, or network.
const SCENARIOS = 60;
const seedArgument = process.argv[2] ?? '0x5a17c0de';
const SEED = Number(seedArgument);
if (!Number.isInteger(SEED) || SEED < 0 || SEED > 0xffff_ffff) {
  throw new RangeError(`seed must be an unsigned 32-bit integer; received ${JSON.stringify(seedArgument)}`);
}
const outputArgument = process.argv[3]
  ?? `research/sampling/phase-study-seed-${SEED.toString(16).padStart(8, '0')}.json`;
const OUTPUT = path.resolve(outputArgument);
if (existsSync(OUTPUT)) throw new Error(`Output exists; refusing to overwrite: ${OUTPUT}`);
const PHASES = [0, 0.5, 1, 1.5].flatMap((offsetX) =>
  [0, 0.5, 1, 1.5].map((offsetZ) => [offsetX, offsetZ]));
const SITE = { latitude: 31.23, longitude: 121.47, utcOffset: 8, date: '2026-06-21' };
const BOUNDS = { width: 48, depth: 34 };
const FACILITY = { width: 6, depth: 6, height: 3.5, transmission: 0, added: true };
const OBJECTIVES = ['total', 'fair'];
let randomState = SEED;

function random() {
  randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
  return randomState / 0x1_0000_0000;
}

function round(value) {
  return Number(value.toPrecision(12));
}

function makeScene(index) {
  const count = 2 + Math.floor(random() * 3);
  const anchors = [[12, 9], [36, 9], [12, 25], [36, 25]];
  const zones = Array.from({ length: count }, (_, i) => {
    const [ax, az] = anchors[i];
    const width = 6 + Math.floor(random() * 7);
    const depth = 4 + Math.floor(random() * 5);
    const x = Math.min(48 - width / 2, Math.max(width / 2, ax + (random() - 0.5) * 5));
    const z = Math.min(34 - depth / 2, Math.max(depth / 2, az + (random() - 0.5) * 5));
    const start = 9 + Math.floor(random() * 5);
    const end = Math.min(18, start + 2 + Math.floor(random() * 4));
    return {
      id: `zone-${i + 1}`, label: `Activity ${i + 1}`, color: ['#d5815a', '#d5ae67', '#819d9c', '#789775'][i],
      x: round(x), z: round(z), width, depth, people: 3 + Math.floor(random() * 28), start, end
    };
  });
  return { schemaVersion: 1, id: `synthetic-${String(index + 1).padStart(3, '0')}`,
    title: `Synthetic scenario ${index + 1}`, site: SITE, bounds: BOUNDS, objects: [], zones };
}

function candidatePositions(scene) {
  const spacing = Math.max(2, Math.min(BOUNDS.width, BOUNDS.depth) / 8);
  function axis(extent, footprint, centers) {
    const min = footprint / 2;
    const max = extent - footprint / 2;
    const values = new Set([min, max]);
    for (let value = min; value < max - 1e-10; value += spacing) values.add(value);
    for (const center of centers) values.add(Math.max(min, Math.min(max, center)));
    return [...values].sort((a, b) => a - b);
  }
  const xs = axis(BOUNDS.width, FACILITY.width, scene.zones.map((zone) => zone.x));
  const zs = axis(BOUNDS.depth, FACILITY.depth, scene.zones.map((zone) => zone.z));
  return zs.flatMap((z) => xs.map((x) => ({ x: round(x), z: round(z) })));
}

function evaluate(scene, position, method) {
  const candidate = {
    ...scene,
    objects: [{ id: 'test-sail', kind: 'sail', ...position, ...FACILITY }]
  };
  return method === 'grid'
    ? analyzePlan(candidate, { stepMinutes: 30, cellSize: 2, grid: false })
    : analyzeRectangles(candidate, { stepMinutes: 30 });
}

function phaseCells(minimum, maximum, cellSize, offset) {
  const boundaries = [minimum, maximum];
  const phase = ((offset % cellSize) + cellSize) % cellSize;
  let boundary = minimum + (phase === 0 ? cellSize : phase);
  while (boundary < maximum - 1e-10) {
    boundaries.push(boundary);
    boundary += cellSize;
  }
  return boundaries.sort((a, b) => a - b).slice(1).map((end, index, ends) => {
    const start = index === 0 ? minimum : ends[index - 1];
    return { start, end, midpoint: (start + end) / 2 };
  });
}

// Independently vary the 2 m midpoint partition origin while keeping the
// scene, candidates, solar positions, and temporal bins fixed.
function evaluateGridPhase(scene, position, offsetX, offsetZ) {
  const sail = { id: 'test-sail', kind: 'sail', ...position, ...FACILITY };
  const zones = scene.zones.map((zone) => {
    const start = Math.max(6, zone.start);
    const end = Math.min(20, zone.end);
    const xCells = phaseCells(zone.x - zone.width / 2, zone.x + zone.width / 2, 2, offsetX);
    const zCells = phaseCells(zone.z - zone.depth / 2, zone.z + zone.depth / 2, 2, offsetZ);
    let exposureHours = 0;
    let scheduledHours = 0;
    for (let bin = Math.floor((start - 6) / 0.5); 6 + bin * 0.5 < end; bin += 1) {
      const from = Math.max(start, 6 + bin * 0.5);
      const to = Math.min(end, 6 + (bin + 1) * 0.5);
      const midpoint = (from + to) / 2;
      const sun = sunPosition(scene.site, midpoint);
      if (sun.up <= 0 || sun.altitude <= 0 || to <= from) continue;
      let areaTransmission = 0;
      for (const x of xCells) for (const z of zCells) {
        areaTransmission += transmissionAt(x.midpoint, z.midpoint, [sail], sun)
          * (x.end - x.start) * (z.end - z.start);
      }
      const duration = to - from;
      const area = zone.width * zone.depth;
      scheduledHours += duration;
      exposureHours += areaTransmission / area * duration;
    }
    return {
      id: zone.id, exposureHours, scheduledHours,
      shadeFraction: scheduledHours > 0 ? 1 - exposureHours / scheduledHours : 0,
      personHours: exposureHours * zone.people
    };
  });
  const totalPersonHours = zones.reduce((sum, zone) => sum + zone.personHours, 0);
  const totalOccupiedPersonHours = zones.reduce((sum, zone) => sum + zone.scheduledHours
    * scene.zones.find((input) => input.id === zone.id).people, 0);
  return { zones, totalPersonHours, totalOccupiedPersonHours };
}

function fairMetrics(result) {
  return {
    fractions: result.zones.filter((zone) => zone.scheduledHours > 0)
      .map((zone) => zone.shadeFraction).sort((a, b) => a - b),
    shadedPersonHours: result.totalOccupiedPersonHours - result.totalPersonHours
  };
}

function compareFair(a, b) {
  for (let i = 0; i < a.fractions.length; i += 1) {
    if (Math.abs(a.fractions[i] - b.fractions[i]) > 1e-10) return a.fractions[i] - b.fractions[i];
  }
  return a.shadedPersonHours - b.shadedPersonHours;
}

function averagePhaseScores(scores) {
  const count = scores.length;
  const zones = scores[0].zones.map((zone, index) => ({
    id: zone.id,
    exposureHours: scores.reduce((sum, result) => sum + result.zones[index].exposureHours, 0) / count,
    scheduledHours: scores.reduce((sum, result) => sum + result.zones[index].scheduledHours, 0) / count,
    shadeFraction: scores.reduce((sum, result) => sum + result.zones[index].shadeFraction, 0) / count,
    personHours: scores.reduce((sum, result) => sum + result.zones[index].personHours, 0) / count
  }));
  return {
    zones,
    totalPersonHours: scores.reduce((sum, result) => sum + result.totalPersonHours, 0) / count,
    totalOccupiedPersonHours: scores.reduce((sum, result) => sum + result.totalOccupiedPersonHours, 0) / count
  };
}

function fairDecisionLoss(selected, best) {
  const selectedMetrics = fairMetrics(selected);
  const bestMetrics = fairMetrics(best);
  for (let i = 0; i < bestMetrics.fractions.length; i += 1) {
    const delta = bestMetrics.fractions[i] - selectedMetrics.fractions[i];
    if (Math.abs(delta) > 1e-10) {
      return {
        firstDifferenceLevel: i + 1,
        selectedIsWorse: delta > 0,
        leximinFractionLoss: round(Math.max(0, delta)),
        shadedPersonHoursTieBreakLoss: null
      };
    }
  }
  const tieBreakLoss = bestMetrics.shadedPersonHours - selectedMetrics.shadedPersonHours;
  return {
    firstDifferenceLevel: null,
    selectedIsWorse: tieBreakLoss > 1e-10,
    leximinFractionLoss: 0,
    shadedPersonHoursTieBreakLoss: round(Math.max(0, tieBreakLoss))
  };
}

function better(objective, result, best) {
  if (!best) return true;
  return objective === 'total'
    ? result.totalPersonHours < best.result.totalPersonHours - 1e-10
    : compareFair(fairMetrics(result), fairMetrics(best.result)) > 1e-10;
}

function tauDistance(records, objective) {
  let comparable = 0;
  let inversions = 0;
  for (let i = 0; i < records.length; i += 1) {
    for (let j = i + 1; j < records.length; j += 1) {
      const a = records[i];
      const b = records[j];
      const gridOrder = objective === 'total'
        ? a.grid.totalPersonHours - b.grid.totalPersonHours
        : compareFair(fairMetrics(a.grid), fairMetrics(b.grid));
      const exactOrder = objective === 'total'
        ? a.exact.totalPersonHours - b.exact.totalPersonHours
        : compareFair(fairMetrics(a.exact), fairMetrics(b.exact));
      if (Math.abs(gridOrder) <= 1e-10 || Math.abs(exactOrder) <= 1e-10) continue;
      comparable += 1;
      if (Math.sign(gridOrder) !== Math.sign(exactOrder)) inversions += 1;
    }
  }
  return { comparablePairs: comparable, reversedPairs: inversions,
    reversedPairFraction: comparable ? inversions / comparable : 0 };
}

const rows = [];
const scenarioInputs = [];
for (let scenarioIndex = 0; scenarioIndex < SCENARIOS; scenarioIndex += 1) {
  const scene = makeScene(scenarioIndex);
  const issues = validateProject(scene);
  if (issues.length) throw new Error(`Preflight ${scene.id}: ${issues.map((item) => item.message).join('; ')}`);
  scenarioInputs.push(scene);
  const positions = candidatePositions(scene);
  const scored = positions.map((position) => ({
    position,
    grid: evaluate(scene, position, 'grid'),
    exact: evaluate(scene, position, 'exact'),
    phaseScores: PHASES.map(([x, z]) => evaluateGridPhase(scene, position, x, z))
  }));
  scored.forEach((result) => { result.phaseAverage = averagePhaseScores(result.phaseScores); });
  const noFacility = { ...scene, objects: [] };
  const gridBaseline = analyzePlan(noFacility, { stepMinutes: 30, cellSize: 2, grid: false });
  const exactBaseline = analyzeRectangles(noFacility, { stepMinutes: 30 });
  if (Math.abs(gridBaseline.totalPersonHours - exactBaseline.totalPersonHours) > 1e-10) {
    throw new Error(`No-facility parity failed in ${scene.id}: grid=${gridBaseline.totalPersonHours}, exact=${exactBaseline.totalPersonHours}`);
  }
  for (const objective of OBJECTIVES) {
    let gridBest;
    let exactBest;
    let phaseAverageBest;
    scored.forEach((result, candidateIndex) => {
      if (better(objective, result.grid, gridBest)) gridBest = { candidateIndex, result: result.grid };
      if (better(objective, result.exact, exactBest)) exactBest = { candidateIndex, result: result.exact };
      if (better(objective, result.phaseAverage, phaseAverageBest)) {
        phaseAverageBest = { candidateIndex, result: result.phaseAverage };
      }
    });
    const selected = scored[gridBest.candidateIndex];
    const phaseAverageSelectedExact = scored[phaseAverageBest.candidateIndex].exact;
    const exactRegret = objective === 'total'
      ? selected.exact.totalPersonHours - exactBest.result.totalPersonHours : null;
    const fairLoss = objective === 'fair' ? fairDecisionLoss(selected.exact, exactBest.result) : null;
    const phaseAverageFairLoss = objective === 'fair'
      ? fairDecisionLoss(phaseAverageSelectedExact, exactBest.result) : null;
    const selectedFair = fairMetrics(selected.exact);
    const bestFair = fairMetrics(exactBest.result);
    const phaseAverageSelectedFair = fairMetrics(phaseAverageSelectedExact);
    const firstFairDifference = objective === 'fair'
      ? selectedFair.fractions.findIndex((fraction, i) => Math.abs(fraction - bestFair.fractions[i]) > 1e-10)
      : -1;
    const weakestShadeGap = objective === 'fair'
      ? exactBest.result.zones.reduce((minimum, zone) => zone.scheduledHours > 0
        ? Math.min(minimum, zone.shadeFraction) : minimum, 1)
        - selected.exact.zones.reduce((minimum, zone) => zone.scheduledHours > 0
          ? Math.min(minimum, zone.shadeFraction) : minimum, 1)
      : null;
    const phaseWinners = PHASES.map(([offsetX, offsetZ], phaseIndex) => {
      let best = null;
      scored.forEach((candidate, candidateIndex) => {
        const result = candidate.phaseScores[phaseIndex];
        if (better(objective, result, best)) best = { candidateIndex, result };
      });
      const winnerExact = scored[best.candidateIndex].exact;
      return {
        offsetX, offsetZ, winnerIndex: best.candidateIndex,
        winnerPosition: positions[best.candidateIndex],
        sampledExposurePersonHours: round(best.result.totalPersonHours),
        exactExposurePersonHours: round(winnerExact.totalPersonHours),
        exactRegretPersonHours: objective === 'total'
          ? round(Math.max(0, winnerExact.totalPersonHours - exactBest.result.totalPersonHours)) : null,
        fairDecisionRegret: objective === 'fair' ? fairDecisionLoss(winnerExact, exactBest.result) : null,
        exactFairFractions: fairMetrics(winnerExact).fractions.map(round)
      };
    });
    rows.push({
      scenarioId: scene.id, objective, zoneCount: scene.zones.length,
      candidateCount: positions.length, selectedGridIndex: gridBest.candidateIndex,
      selectedExactIndex: exactBest.candidateIndex,
      selectedPhaseAverageIndex: phaseAverageBest.candidateIndex,
      selectedGridPosition: positions[gridBest.candidateIndex],
      selectedExactPosition: positions[exactBest.candidateIndex],
      selectedPhaseAveragePosition: positions[phaseAverageBest.candidateIndex],
      predictedGridExposurePersonHours: round(gridBest.result.totalPersonHours),
      actualExactExposurePersonHours: round(selected.exact.totalPersonHours),
      exactBestExposurePersonHours: round(exactBest.result.totalPersonHours),
      exactRegretPersonHours: exactRegret === null ? null : round(Math.max(0, exactRegret)),
      phaseAverageSelectedExactPersonHours: round(phaseAverageSelectedExact.totalPersonHours),
      phaseAverageExactTotalRegretPersonHours: objective === 'total'
        ? round(Math.max(0, phaseAverageSelectedExact.totalPersonHours - exactBest.result.totalPersonHours)) : null,
      phaseAverageFairDecisionRegret: phaseAverageFairLoss,
      regretRelativeToExactBaseline: objective === 'total'
        ? exactBaseline.totalPersonHours > 0
          ? round(Math.max(0, exactRegret) / exactBaseline.totalPersonHours) : 0
        : null,
      gridBaselinePersonHours: round(gridBaseline.totalPersonHours),
      exactBaselinePersonHours: round(exactBaseline.totalPersonHours),
      predictedGridAvoidedPersonHours: round(gridBaseline.totalPersonHours - gridBest.result.totalPersonHours),
      realisedExactAvoidedPersonHours: round(exactBaseline.totalPersonHours - selected.exact.totalPersonHours),
      weakestZoneShadeGap: weakestShadeGap === null ? null : round(weakestShadeGap),
      selectedExactFairFractions: objective === 'fair' ? selectedFair.fractions.map(round) : null,
      exactBestFairFractions: objective === 'fair' ? bestFair.fractions.map(round) : null,
      selectedPhaseAverageExactFairFractions: objective === 'fair' ? phaseAverageSelectedFair.fractions.map(round) : null,
      fairLeximinFirstDifferenceLevel: firstFairDifference >= 0 ? firstFairDifference + 1 : null,
      fairDecisionRegret: fairLoss,
      phaseWinners,
      ranking: tauDistance(scored, objective)
    });
  }
}

// Full write preflight: expected row count, unique compound IDs, finite metrics,
// valid candidate references, scene references, and explicit assumptions.
const expectedRows = SCENARIOS * OBJECTIVES.length;
if (rows.length !== expectedRows) throw new Error(`Expected ${expectedRows} records; got ${rows.length}`);
const seen = new Set();
for (const row of rows) {
  const key = `${row.scenarioId}\0${row.objective}`;
  if (seen.has(key)) throw new Error(`Duplicate record ${JSON.stringify(key)}`);
  seen.add(key);
  if (!['total', 'fair'].includes(row.objective) || !Number.isInteger(row.zoneCount)
    || row.zoneCount < 2 || row.zoneCount > 4 || !Number.isInteger(row.candidateCount)
    || row.candidateCount < 1 || row.selectedGridIndex < 0 || row.selectedGridIndex >= row.candidateCount
    || row.selectedExactIndex < 0 || row.selectedExactIndex >= row.candidateCount) {
    throw new Error(`Invalid record ${key}: ${JSON.stringify(row)}`);
  }
  for (const field of ['predictedGridExposurePersonHours', 'actualExactExposurePersonHours',
    'exactBestExposurePersonHours', 'gridBaselinePersonHours',
    'exactBaselinePersonHours', 'predictedGridAvoidedPersonHours', 'realisedExactAvoidedPersonHours']) {
    if (!Number.isFinite(row[field])) throw new Error(`Invalid ${field} in ${key}: ${JSON.stringify(row[field])}`);
  }
  if (row.objective === 'total') {
    if (!Number.isFinite(row.exactRegretPersonHours) || row.exactRegretPersonHours < 0
      || row.fairDecisionRegret !== null || !Number.isFinite(row.phaseAverageExactTotalRegretPersonHours)
      || row.phaseAverageFairDecisionRegret !== null) throw new Error(`Invalid total-objective regret in ${key}`);
  } else if (row.exactRegretPersonHours !== null || !row.fairDecisionRegret
    || !row.phaseAverageFairDecisionRegret
    || row.regretRelativeToExactBaseline !== null
    || !Number.isFinite(row.phaseAverageFairDecisionRegret.leximinFractionLoss)
    || typeof row.fairDecisionRegret.selectedIsWorse !== 'boolean'
    || row.fairDecisionRegret.leximinFractionLoss < 0 || !Number.isFinite(row.fairDecisionRegret.leximinFractionLoss)
    || (row.fairDecisionRegret.shadedPersonHoursTieBreakLoss !== null
      && (!Number.isFinite(row.fairDecisionRegret.shadedPersonHoursTieBreakLoss)
        || row.fairDecisionRegret.shadedPersonHoursTieBreakLoss < 0))) {
    throw new Error(`Invalid fair-objective regret in ${key}: ${JSON.stringify(row.fairDecisionRegret)}`);
  }
  if (!Array.isArray(row.phaseWinners) || row.phaseWinners.length !== PHASES.length) {
    throw new Error(`Invalid phase winner count in ${key}: ${JSON.stringify(row.phaseWinners)}`);
  }
  if (!Number.isInteger(row.selectedPhaseAverageIndex) || row.selectedPhaseAverageIndex < 0
    || row.selectedPhaseAverageIndex >= row.candidateCount) {
    throw new Error(`Invalid phase-average selected candidate in ${key}`);
  }
  row.phaseWinners.forEach((phase, index) => {
    if (phase.offsetX !== PHASES[index][0] || phase.offsetZ !== PHASES[index][1]
      || !Number.isInteger(phase.winnerIndex) || phase.winnerIndex < 0 || phase.winnerIndex >= row.candidateCount
      || !Number.isFinite(phase.sampledExposurePersonHours) || !Number.isFinite(phase.exactExposurePersonHours)
      || (row.objective === 'total' && !Number.isFinite(phase.exactRegretPersonHours))
      || (row.objective === 'fair' && (!phase.fairDecisionRegret
        || typeof phase.fairDecisionRegret.selectedIsWorse !== 'boolean'
        || !Number.isFinite(phase.fairDecisionRegret.leximinFractionLoss)))
      || !Array.isArray(phase.exactFairFractions) || phase.exactFairFractions.length !== row.zoneCount
      || phase.exactFairFractions.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
      throw new Error(`Invalid phase record ${key}[${index}]: ${JSON.stringify(phase)}`);
    }
  });
  const zeroPhase = row.phaseWinners[0];
  if (zeroPhase.winnerIndex !== row.selectedGridIndex
    || Math.abs(zeroPhase.sampledExposurePersonHours - row.predictedGridExposurePersonHours) > 1e-8
    || (row.objective === 'total'
      && Math.abs(zeroPhase.exactRegretPersonHours - row.exactRegretPersonHours) > 1e-8)
    || (row.objective === 'fair'
      && JSON.stringify(zeroPhase.fairDecisionRegret) !== JSON.stringify(row.fairDecisionRegret))) {
    throw new Error(`Zero-phase parity failed in ${key}: ${JSON.stringify(zeroPhase)}`);
  }
}
if (scenarioInputs.length !== SCENARIOS
  || new Set(scenarioInputs.map((scene) => scene.id)).size !== SCENARIOS
  || scenarioInputs.some((scene, index) => scene.id !== `synthetic-${String(index + 1).padStart(3, '0')}`
    || validateProject(scene).length > 0)) {
  throw new Error(`Scenario inputs failed complete-record preflight: ${JSON.stringify(scenarioInputs.map((scene) => scene.id))}`);
}
const sourceIds = new Set(scenarioInputs.map((scene) => scene.id));
if (rows.some((row) => !sourceIds.has(row.scenarioId))) {
  throw new Error(`Result references a missing source scenario: ${JSON.stringify(rows.map((row) => row.scenarioId).filter((id) => !sourceIds.has(id)))}`);
}

const payload = {
  study: 'Spatial quadrature selection regret for synthetic single-sail scenarios',
  seed: `0x${SEED.toString(16)}`, scenarios: SCENARIOS, records: rows.length,
  methods: {
    grid: 'existing 2 m zone-anchored midpoint spatial sampling; 30 minute temporal midpoint integration',
    reference: 'exact rectangular horizontal-sail area partition integration; same 30 minute temporal midpoints',
    candidates: 'existing deterministic candidate-grid construction; each candidate evaluated by both methods',
    phaseSweep: '2 m midpoint grid offsets from each activity-zone lower x/z boundary, using the full Cartesian product {0, 0.5, 1, 1.5} x {0, 0.5, 1, 1.5} m; phase 0 exactly reproduces production zone-anchored cells; same fixed candidates and temporal midpoint bins; each phase-selected winner rescored using exact spatial reference',
    phaseAverage: 'per candidate, average zone exposure and shaded-person-hour metrics across the same 16 grid phases; optimize that fixed phase-average score, then rescore the selected candidate using the exact spatial reference',
    objectives: 'minimum total person-hours; sorted occupied-zone shade-fraction leximin with shaded person-hours tie-break'
  },
  status: 'Exploratory after initial-seed inspection; no confirmatory or preregistered claim.',
  scope: 'Synthetic valid scenes; no buildings/trees/weather/field occupants; one opaque 6 m horizontal sail; Shanghai coordinates and summer date; fixed candidate set. Spatial reference is exact only for these rectangular projections; temporal midpoint sampling is shared and approximate.',
  outputPreflight: { expectedScenarios: SCENARIOS, validatedScenarios: scenarioInputs.length,
    expectedRecords: expectedRows, validatedRecords: rows.length, compoundIdsUnique: seen.size === rows.length,
    sourceScenarioReferencesValid: rows.every((row) => sourceIds.has(row.scenarioId)),
    zeroPhaseMatchesExistingGrid: rows.every((row) => row.phaseWinners[0].winnerIndex === row.selectedGridIndex),
    fairTotalRegretIsNotApplicable: rows.filter((row) => row.objective === 'fair')
      .every((row) => row.exactRegretPersonHours === null && row.regretRelativeToExactBaseline === null) },
  scenarios: scenarioInputs,
  rows
};
await writeFile(OUTPUT, `${JSON.stringify(payload, null, 2)}\n`, { flag: 'wx' });
const fairTieBreakLosses = rows.filter((r) => r.objective === 'fair')
  .flatMap((r) => r.phaseWinners.map((p) => p.fairDecisionRegret.shadedPersonHoursTieBreakLoss))
  .filter(Number.isFinite);
console.log(JSON.stringify({ output: path.resolve(OUTPUT), records: rows.length,
  totalObjectives: rows.filter((r) => r.objective === 'total').length,
  fairObjectives: rows.filter((r) => r.objective === 'fair').length,
  totalRegretCases: rows.filter((r) => r.objective === 'total' && r.exactRegretPersonHours > 1e-8).length,
  totalWinnerMismatches: rows.filter((r) => r.objective === 'total' && r.selectedGridIndex !== r.selectedExactIndex).length,
  totalPhaseAverageRegretCases: rows.filter((r) => r.objective === 'total' && r.phaseAverageExactTotalRegretPersonHours > 1e-8).length,
  totalPhaseAverageWinnerMismatches: rows.filter((r) => r.objective === 'total' && r.selectedPhaseAverageIndex !== r.selectedExactIndex).length,
  fairDecisionLossCases: rows.filter((r) => r.objective === 'fair' && r.fairDecisionRegret.selectedIsWorse).length,
  fairWinnerMismatches: rows.filter((r) => r.objective === 'fair' && r.selectedGridIndex !== r.selectedExactIndex).length,
  fairPhaseAverageDecisionLossCases: rows.filter((r) => r.objective === 'fair' && r.phaseAverageFairDecisionRegret.selectedIsWorse).length,
  fairPhaseAverageWinnerMismatches: rows.filter((r) => r.objective === 'fair' && r.selectedPhaseAverageIndex !== r.selectedExactIndex).length,
  fairPhaseAverageWeakestZoneLossCases: rows.filter((r) => r.objective === 'fair'
    && r.selectedPhaseAverageExactFairFractions[0] < r.exactBestFairFractions[0] - 1e-8).length,
  fairWeakestZoneLossCases: rows.filter((r) => r.objective === 'fair' && r.weakestZoneShadeGap > 1e-8).length,
  phaseWinnerDistinctCases: rows.filter((r) => new Set(r.phaseWinners.map((p) => p.winnerIndex)).size > 1).length,
  phaseObjectiveLossCases: rows.filter((r) => r.phaseWinners.some((p) => r.objective === 'total'
    ? p.exactRegretPersonHours > 1e-8 : p.fairDecisionRegret.selectedIsWorse)).length,
  maxPhaseTotalPersonHourRegret: Math.max(...rows.filter((r) => r.objective === 'total')
    .flatMap((r) => r.phaseWinners.map((p) => p.exactRegretPersonHours))),
  maxPhaseFairLeximinLoss: Math.max(...rows.filter((r) => r.objective === 'fair')
    .flatMap((r) => r.phaseWinners.map((p) => p.fairDecisionRegret.leximinFractionLoss))),
  maxPhaseFairTieBreakLoss: fairTieBreakLosses.length ? Math.max(...fairTieBreakLosses) : 0,
  meanTotalRegret: round(rows.filter((r) => r.objective === 'total').reduce((s, r) => s + r.exactRegretPersonHours, 0) / SCENARIOS),
  meanTotalPhaseAverageRegret: round(rows.filter((r) => r.objective === 'total')
    .reduce((s, r) => s + r.phaseAverageExactTotalRegretPersonHours, 0) / SCENARIOS),
  maxTotalRegret: Math.max(...rows.filter((r) => r.objective === 'total').map((r) => r.exactRegretPersonHours)),
  meanFairLeximinLoss: round(rows.filter((r) => r.objective === 'fair')
    .reduce((s, r) => s + r.fairDecisionRegret.leximinFractionLoss, 0) / SCENARIOS),
  meanFairPhaseAverageLeximinLoss: round(rows.filter((r) => r.objective === 'fair')
    .reduce((s, r) => s + r.phaseAverageFairDecisionRegret.leximinFractionLoss, 0) / SCENARIOS),
  meanTotalRankingReversal: round(rows.filter((r) => r.objective === 'total').reduce((s, r) => s + r.ranking.reversedPairFraction, 0) / SCENARIOS),
  meanFairRankingReversal: round(rows.filter((r) => r.objective === 'fair').reduce((s, r) => s + r.ranking.reversedPairFraction, 0) / SCENARIOS)
}, null, 2));
