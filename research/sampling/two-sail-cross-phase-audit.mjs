import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidatePositions } from '../../public/engine/analysis.mjs';
import { transmissionAt } from '../../public/engine/geometry.mjs';
import { sunPosition } from '../../public/engine/solar.mjs';
import { validateProject } from '../../public/project.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const defaultInputs = [
  'research/sampling/two-sail-phase-0xdecafbad-final.json',
  'research/sampling/two-sail-phase-0x6c8e9cf5-final.json'
];
const outputPath = path.join(ROOT, 'research/sampling/two-sail-cross-phase-audit-v3.json');
const sourcePaths = [
  'research/sampling/two-sail-cross-phase-audit.mjs',
  'research/sampling/two-sail-phase-study.mjs',
  'public/engine/analysis.mjs',
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'public/project.mjs',
  'research/sampling/rectangle-reference.mjs'
];
const trainAxis = [0, 0.5, 1, 1.5];
const holdoutAxis = [0.25, 0.75, 1.25, 1.75];
const trainPhases = trainAxis.flatMap(x => holdoutAxis.map(z => ({ x, z, group: 'train-x/holdout-z' })));
const reversePhases = holdoutAxis.flatMap(x => trainAxis.map(z => ({ x, z, group: 'holdout-x/train-z' })));
const phases = [...trainPhases, ...reversePhases];
const trainingPhaseKeys = new Set(trainAxis.flatMap(x => trainAxis.map(z => `${x},${z}`)));
const holdoutPhaseKeys = new Set(holdoutAxis.flatMap(x => holdoutAxis.map(z => `${x},${z}`)));
const mixedPhaseKeys = new Set(phases.map(phase => `${phase.x},${phase.z}`));
if (mixedPhaseKeys.size !== 32 || [...mixedPhaseKeys].some(key => (
  trainingPhaseKeys.has(key) || holdoutPhaseKeys.has(key)
))) {
  throw new Error('The 32 mixed phases must be unique and disjoint from training and previous holdout pairs.');
}
const cellSize = 2;
const stepMinutes = 30;
const sail = { kind: 'sail', width: 6, depth: 6, height: 3.5, transmission: 0, added: true };
const epsilon = 1e-10;
const preflightMode = process.argv[2] === '--preflight';
const verifyMode = process.argv[2] === '--verify';
const verificationPath = verifyMode ? path.resolve(ROOT, process.argv[3] ?? '') : null;
if (verifyMode ? process.argv.length !== 4
  : preflightMode ? ![3, 5].includes(process.argv.length) : process.argv.length > 4) {
  throw new Error('Usage: node two-sail-cross-phase-audit.mjs [first.json second.json] | --preflight [first.json second.json] | --verify <audit.json>');
}
if (verifyMode && verificationPath !== outputPath) {
  throw new Error(`Verification requires the recorded audit: ${outputPath}`);
}
const storedAudit = verifyMode ? JSON.parse(await readFile(verificationPath, 'utf8')) : null;
const suppliedInputs = verifyMode ? [] : process.argv.slice(preflightMode ? 3 : 2);
if (!verifyMode && suppliedInputs.length !== 0 && suppliedInputs.length !== 2) {
  throw new Error('Provide either zero or two input paths.');
}
const inputs = verifyMode ? storedAudit.inputPaths
  : suppliedInputs.length === 2 ? suppliedInputs : defaultInputs;
if (!Array.isArray(inputs) || inputs.length !== 2 || inputs.some(input => typeof input !== 'string')) {
  throw new Error('Audit must reference exactly two input JSON paths.');
}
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

function sameNumber(left, right, tolerance = 1e-8) {
  return Math.abs(left - right) <= tolerance;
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
    start: sorted[index],
    end,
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

function evaluatePhase(scene, facilities, phase) {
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
        areaTransmission += transmissionAt(x.midpoint, z.midpoint, facilities, sun)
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

function fairMetrics(result, scene) {
  const activeIds = new Set(scene.zones.filter(zone => zone.people > 0).map(zone => zone.id));
  return result.zones.filter(zone => activeIds.has(zone.id) && zone.scheduledHours > 0)
    .map(zone => zone.shadeFraction).sort((left, right) => left - right);
}

function compareLeximin(left, right, leftShadedPersonHours, rightShadedPersonHours) {
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const difference = left[index] - right[index];
    if (Math.abs(difference) > epsilon) return Math.sign(difference);
  }
  if (left.length !== right.length) return Math.sign(left.length - right.length);
  const difference = leftShadedPersonHours - rightShadedPersonHours;
  return Math.abs(difference) <= epsilon ? 0 : Math.sign(difference);
}

function describe(values) {
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor((ordered.length - 1) / 2);
  return {
    n: values.length,
    mean: round(values.reduce((sum, value) => sum + value, 0) / values.length),
    median: round((ordered[middle] + ordered[Math.ceil((ordered.length - 1) / 2)]) / 2),
    minimum: round(ordered[0]),
    maximum: round(ordered.at(-1)),
    improvedCount: values.filter(value => value < -epsilon).length,
    worsenedCount: values.filter(value => value > epsilon).length,
    tiedCount: values.filter(value => Math.abs(value) <= epsilon).length
  };
}

const sourceHashes = {};
for (const sourcePath of sourcePaths) {
  sourceHashes[sourcePath] = createHash('sha256')
    .update(await readFile(path.join(ROOT, sourcePath))).digest('hex');
}
const requiredRunSourcePaths = [
  'research/sampling/two-sail-phase-study.mjs',
  'public/engine/analysis.mjs',
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'public/project.mjs',
  'research/sampling/rectangle-reference.mjs'
].sort();
const verifiedSourceCache = new Map();
async function verifyRecordedSource(relativePath, recordedHash) {
  if (typeof recordedHash !== 'string' || !/^[a-f\d]{64}$/i.test(recordedHash)) return null;
  const cacheKey = `${relativePath}\0${recordedHash}`;
  if (verifiedSourceCache.has(cacheKey)) return verifiedSourceCache.get(cacheKey);
  const currentHash = createHash('sha256')
    .update(await readFile(path.join(ROOT, relativePath)))
    .digest('hex');
  if (currentHash === recordedHash) {
    const result = { status: 'current' };
    verifiedSourceCache.set(cacheKey, result);
    return result;
  }
  let commits;
  try {
    commits = execFileSync('git', ['log', '--all', '--format=%H', '--', relativePath], {
      cwd: ROOT,
      encoding: 'utf8'
    }).trim().split(/\r?\n/).filter(Boolean);
  } catch {
    return null;
  }
  for (const commit of commits) {
    try {
      const historicalBytes = execFileSync('git', ['show', `${commit}:${relativePath}`], {
        cwd: ROOT,
        maxBuffer: 16 * 1024 * 1024
      });
      if (createHash('sha256').update(historicalBytes).digest('hex') === recordedHash) {
        const result = { status: 'historical', commit };
        verifiedSourceCache.set(cacheKey, result);
        return result;
      }
    } catch {
      continue;
    }
  }
  verifiedSourceCache.set(cacheKey, null);
  return null;
}
const documents = [];
for (const input of inputs) {
  const absolute = path.resolve(ROOT, input);
  if (!absolute.startsWith(`${ROOT}${path.sep}`)) throw new Error(`Input outside repository: ${absolute}`);
  const inputBytes = await readFile(absolute);
  const document = JSON.parse(inputBytes.toString('utf8'));
  if (document.scenarioCount !== 32 || document.recordCount !== 64
    || document.scenes?.length !== 32 || document.rows?.length !== 64
    || !document.sourceHashes || typeof document.sourceHashes !== 'object'
    || Array.isArray(document.sourceHashes)
    || JSON.stringify(Object.keys(document.sourceHashes).sort()) !== JSON.stringify(requiredRunSourcePaths)
    || !document.outputPreflight?.allSourceScenesValidate
    || !document.outputPreflight?.allMetricsFinite) {
    throw new Error(`Run-file preflight failed: ${absolute}`);
  }
  const sourceValidation = {};
  for (const [sourcePath, recordedHash] of Object.entries(document.sourceHashes ?? {})) {
    const verified = await verifyRecordedSource(sourcePath, recordedHash);
    if (!verified) throw new Error(`Recorded source hash not found in current tree or Git history: ${absolute} :: ${sourcePath}`);
    sourceValidation[sourcePath] = verified;
  }
  const scenesById = new Map();
  for (const [index, scene] of document.scenes.entries()) {
    const issues = validateProject(scene);
    if (issues.length || scene.objects.length !== 0 || scenesById.has(scene.id)) {
      throw new Error(`Invalid or duplicate source scene ${index} in ${absolute}: ${issues[0]?.message ?? scene.id}`);
    }
    scenesById.set(scene.id, scene);
  }
  const rowsByKey = new Map();
  for (const [index, row] of document.rows.entries()) {
    const key = `${row.sceneId}\0${row.objective}`;
    const scene = scenesById.get(row.sceneId);
    const expectedIds = scene?.zones.map(zone => zone.id);
    if (!scene || !['total', 'fair'].includes(row.objective) || rowsByKey.has(key)
      || row.zoneCount !== scene.zones.length || row.singlePhase?.positions?.length !== row.singlePhase?.facilitiesPlaced
      || row.trainingPhaseMean?.positions?.length !== row.trainingPhaseMean?.facilitiesPlaced
      || !['singlePhase', 'trainingPhaseMean'].every(method => (
        row[method].result.zones.length === expectedIds.length
        && row[method].result.zones.every((zone, zoneIndex) => zone.id === expectedIds[zoneIndex])
      ))) {
      throw new Error(`Invalid row ${index} in ${absolute}: ${key}`);
    }
    const candidates = candidatePositions(scene, 6, 6, Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8));
    const allowedCenters = new Set(candidates.map(position => `${position.x},${position.z}`));
    for (const method of ['singlePhase', 'trainingPhaseMean']) {
      const positions = row[method].positions;
      if (positions.some(position => !allowedCenters.has(`${position.x},${position.z}`))
        || new Set(positions.map(position => `${position.x},${position.z}`)).size !== positions.length) {
        throw new Error(`Invalid layout center in ${absolute}: ${key}/${method}`);
      }
    }
    rowsByKey.set(key, row);
  }
  if (rowsByKey.size !== 64 || [...scenesById.keys()].some(sceneId => (
    !rowsByKey.has(`${sceneId}\0total`) || !rowsByKey.has(`${sceneId}\0fair`)
  ))) {
    throw new Error(`Expected 32 scenes and two unique objective rows per scene in ${absolute}`);
  }
  documents.push({
    path: input,
    seed: document.seed,
    inputSha256: createHash('sha256').update(inputBytes).digest('hex'),
    scenesById,
    rowsByKey,
    sourceValidation
  });
}
if (documents[0].seed === documents[1].seed) throw new Error('Input seeds must differ.');

const rows = [];
for (const document of documents) {
  for (const [sceneId, scene] of document.scenesById) {
    for (const objective of ['total', 'fair']) {
      const sourceRow = document.rowsByKey.get(`${sceneId}\0${objective}`);
      const outputRow = {
        seed: document.seed,
        sceneId,
        objective,
        zoneCount: scene.zones.length,
        mixedPhaseCount: phases.length
      };
      for (const [method, sourceKey] of [['singlePhase', 'singlePhase'], ['phaseMean', 'trainingPhaseMean']]) {
        const facilities = sourceRow[sourceKey].positions.map((position, index) => ({
          id: `cross-phase-${index + 1}`,
          ...sail,
          ...position
        }));
        const phaseResults = phases.map(phase => ({
          phase,
          result: evaluatePhase(scene, facilities, phase)
        }));
        const mean = averageResults(phaseResults.map(item => item.result));
        outputRow[method] = {
          positions: sourceRow[sourceKey].positions,
          mean: {
            totalPersonHours: round(mean.totalPersonHours),
            totalOccupiedPersonHours: round(mean.totalOccupiedPersonHours),
            zones: mean.zones.map(zone => ({
              id: zone.id,
              exposureHours: round(zone.exposureHours),
              scheduledHours: round(zone.scheduledHours),
              shadeFraction: round(zone.shadeFraction),
              personHours: round(zone.personHours)
            })),
            leximinFractions: fairMetrics(mean, scene).map(round)
          },
          phaseResults: phaseResults.map(({ phase, result }) => ({
            phase: { x: phase.x, z: phase.z, group: phase.group },
            totalPersonHours: round(result.totalPersonHours),
            zones: result.zones.map(zone => ({
              id: zone.id,
              exposureHours: round(zone.exposureHours),
              scheduledHours: round(zone.scheduledHours),
              shadeFraction: round(zone.shadeFraction),
              personHours: round(zone.personHours)
            }))
          }))
        };
      }
      const single = outputRow.singlePhase.mean;
      const phaseMean = outputRow.phaseMean.mean;
      const fairComparison = compareLeximin(
        phaseMean.leximinFractions,
        single.leximinFractions,
        phaseMean.totalOccupiedPersonHours - phaseMean.totalPersonHours,
        single.totalOccupiedPersonHours - single.totalPersonHours
      );
      outputRow.phaseMeanMinusSingle = {
        totalPersonHours: round(phaseMean.totalPersonHours - single.totalPersonHours),
        fairLeximinComparison: fairComparison,
        weakestShadeFractionChange: round(
          (phaseMean.leximinFractions[0] ?? 0) - (single.leximinFractions[0] ?? 0)
        )
      };
      rows.push(outputRow);
    }
  }
}

function summarize(subset) {
  const totalRows = subset.filter(row => row.objective === 'total');
  const fairRows = subset.filter(row => row.objective === 'fair');
  const weakestChanges = fairRows.map(row => row.phaseMeanMinusSingle.weakestShadeFractionChange);
  return {
    sceneCount: new Set(subset.map(row => row.sceneId)).size,
    objectivePersonHoursChange: {
      total: describe(totalRows.map(row => row.phaseMeanMinusSingle.totalPersonHours)),
      fair: describe(fairRows.map(row => row.phaseMeanMinusSingle.totalPersonHours))
    },
    fairLeximin: {
      phaseMeanBetter: fairRows.filter(row => row.phaseMeanMinusSingle.fairLeximinComparison > 0).length,
      phaseMeanWorse: fairRows.filter(row => row.phaseMeanMinusSingle.fairLeximinComparison < 0).length,
      tied: fairRows.filter(row => row.phaseMeanMinusSingle.fairLeximinComparison === 0).length,
      weakestShadeFractionChange: {
        mean: round(weakestChanges.reduce((sum, value) => sum + value, 0) / weakestChanges.length),
        minimum: round(Math.min(...weakestChanges)),
        maximum: round(Math.max(...weakestChanges)),
        higherShadeCount: weakestChanges.filter(value => value > epsilon).length,
        lowerShadeCount: weakestChanges.filter(value => value < -epsilon).length,
        tiedCount: weakestChanges.filter(value => Math.abs(value) <= epsilon).length
      }
    }
  };
}

const summaries = {};
for (const seed of documents.map(document => document.seed)) {
  summaries[seed] = summarize(rows.filter(row => row.seed === seed));
}
summaries.pooled = summarize(rows);
const uniqueSceneIds = new Set(rows.map(row => row.sceneId));
const builderHash = createHash('sha256')
  .update(await readFile(path.join(ROOT, 'research/sampling/two-sail-cross-phase-audit.mjs')))
  .digest('hex');
const audit = {
  study: 'Cross-axis holdout phases for two-sail layout scoring',
  status: 'Exploratory deterministic sensitivity analysis; phase points are not independent observations or probabilities.',
  inputPaths: inputs,
  inputSeeds: documents.map(document => document.seed),
  outputPreflight: {
    expectedScenes: 64,
    validatedScenes: uniqueSceneIds.size,
    expectedRows: 128,
    validatedRows: rows.length,
    phasesPerLayout: phases.length,
    mixedPhasesUniqueAndDisjoint: mixedPhaseKeys.size === 32 && [...mixedPhaseKeys].every(key => (
      !trainingPhaseKeys.has(key) && !holdoutPhaseKeys.has(key)
    )),
    allSceneObjectiveKeysUnique: rows.length === 128
      && new Set(rows.map(row => `${row.sceneId}\0${row.objective}`)).size === 128,
    allMetricsFinite: finite(rows)
  },
  methods: {
    mixedPhases: '32 preselected phases: training x offsets {0, 0.5, 1, 1.5} crossed with holdout z offsets {0.25, 0.75, 1.25, 1.75}, and holdout x crossed with training z.',
    estimand: 'For each fixed layout, report the arithmetic mean across the 32 mixed phases; compare phase-mean-scored layout minus single-phase-scored layout within the same scene.',
    temporalAndSpatialBasis: 'Zone-relative 2 m midpoint cells, area-weighted clipped edge cells, 30-minute occupancy-clipped solar midpoints.',
    scope: 'Synthetic scenes have no buildings or trees; candidate sails are fixed while only grid phase changes. The audit adds the mixed-axis points missing from the prior 16-phase diagonal blocks.'
  },
  builder: {
    path: 'research/sampling/two-sail-cross-phase-audit.mjs',
    sha256: builderHash
  },
inputHashes: documents.map(({ path: inputPath, seed, inputSha256, sourceValidation }) => ({
  path: inputPath,
  seed,
  sha256: inputSha256,
  sourceValidation
})),
  sourceHashes,
  summaries,
  rows
};
if (rows.length !== 128 || uniqueSceneIds.size !== 64 || !finite(audit)) {
  throw new Error('Final cross-phase audit preflight failed.');
}
if (verifyMode) {
  assert.deepEqual(storedAudit, audit, 'Stored cross-phase audit differs from recomputed results.');
} else if (!preflightMode) {
  await writeFile(outputPath, `${JSON.stringify(audit, null, 2)}\n`, { flag: 'wx' });
}
console.log(JSON.stringify({
  ...(verifyMode ? { verified: outputPath } : preflightMode ? { preflight: 'passed', readOnly: true, inputs, outputPath }
    : { output: outputPath }),
  outputPreflight: audit.outputPreflight,
  summaries
}, null, 2));
