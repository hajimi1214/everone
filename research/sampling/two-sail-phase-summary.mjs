import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidatePositions } from '../../public/engine/analysis.mjs';
import { validateProject } from '../../public/project.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const defaultInputs = [
  'research/sampling/two-sail-phase-0xdecafbad-final.json',
  'research/sampling/two-sail-phase-0x6c8e9cf5-final.json'
];
const outputJson = path.join(ROOT, 'research/sampling/two-sail-phase-summary-v3.json');
const outputSvg = path.join(ROOT, 'research/sampling/two-sail-phase-pooled-v3.svg');
const preflightMode = process.argv[2] === '--preflight';
const verifyMode = process.argv[2] === '--verify';
const verificationPathInput = verifyMode ? process.argv[3] : null;
if (verifyMode ? process.argv.length !== 4
  : preflightMode ? ![3, 5].includes(process.argv.length) : process.argv.length > 4) {
  throw new Error('Usage: node two-sail-phase-summary.mjs [first.json second.json] | --preflight [first.json second.json] | --verify <summary-v2.json>');
}
const verificationPath = verifyMode ? path.resolve(ROOT, verificationPathInput) : null;
if (verifyMode && verificationPath !== outputJson) {
  throw new Error(`Verification requires the recorded summary: ${outputJson}`);
}
const storedSummary = verifyMode ? JSON.parse(await readFile(verificationPath, 'utf8')) : null;
const suppliedInputs = verifyMode ? [] : process.argv.slice(preflightMode ? 3 : 2);
if (!verifyMode && suppliedInputs.length !== 0 && suppliedInputs.length !== 2) {
  throw new Error('Usage: node two-sail-phase-summary.mjs [first.json second.json] | --preflight [first.json second.json] | --verify <summary-v2.json>');
}
const inputs = verifyMode ? storedSummary.inputPaths : suppliedInputs.length === 2 ? suppliedInputs : defaultInputs;
if (!Array.isArray(inputs) || inputs.length !== 2 || inputs.some(input => typeof input !== 'string')) {
  throw new Error('Summary must reference exactly two input JSON paths.');
}
for (const output of [outputJson, outputSvg]) {
  if (verifyMode ? !existsSync(output) : !preflightMode && existsSync(output)) {
    throw new Error(verifyMode ? `Verification output does not exist: ${output}` : `Output exists; refusing overwrite: ${output}`);
  }
}

const REQUIRED_HASH_PATHS = [
  'research/sampling/two-sail-phase-study.mjs',
  'public/engine/analysis.mjs',
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'public/project.mjs',
  'research/sampling/rectangle-reference.mjs'
];
const sourceVersionCache = new Map();
async function verifySourceHash(relativePath, expectedHash) {
  if (typeof expectedHash !== 'string' || !/^[a-f\d]{64}$/i.test(expectedHash)) return null;
  const cacheKey = `${relativePath}\0${expectedHash}`;
  if (sourceVersionCache.has(cacheKey)) return sourceVersionCache.get(cacheKey);
  const absolutePath = path.join(ROOT, relativePath);
  const currentHash = createHash('sha256').update(await readFile(absolutePath)).digest('hex');
  if (currentHash === expectedHash) {
    const result = { status: 'current' };
    sourceVersionCache.set(cacheKey, result);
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
      const historicalHash = createHash('sha256').update(historicalBytes).digest('hex');
      if (historicalHash === expectedHash) {
        const result = { status: 'historical', commit };
        sourceVersionCache.set(cacheKey, result);
        return result;
      }
    } catch {
      continue;
    }
  }
  sourceVersionCache.set(cacheKey, null);
  return null;
}
const finite = value => Array.isArray(value) ? value.every(finite)
  : value && typeof value === 'object'
    ? Object.values(value).every(finite)
    : typeof value !== 'number' || Number.isFinite(value);
const sameNumber = (left, right, tolerance = 1e-8) => Math.abs(left - right) <= tolerance;
function validateZoneMetrics(records, scene, context, totalPersonHours, totalOccupiedPersonHours = null) {
  const expectedIds = scene.zones.map(zone => zone.id);
  if (!Array.isArray(records) || records.length !== expectedIds.length
    || records.some((record, index) => record?.id !== expectedIds[index])
    || new Set(records.map(record => record?.id)).size !== expectedIds.length) {
    throw new Error(`Zone ID/order mismatch in ${context}`);
  }
  let summedPersonHours = 0;
  let summedOccupiedPersonHours = 0;
  for (const [index, record] of records.entries()) {
    const zone = scene.zones[index];
    const expectedShadeFraction = record.scheduledHours > 0
      ? Math.max(0, Math.min(1, 1 - record.exposureHours / record.scheduledHours)) : 0;
    if (![record.exposureHours, record.scheduledHours, record.shadeFraction, record.personHours]
      .every(Number.isFinite)
      || record.exposureHours < -1e-8 || record.scheduledHours < -1e-8
      || record.exposureHours > record.scheduledHours + 1e-8
      || record.shadeFraction < -1e-8 || record.shadeFraction > 1 + 1e-8
      || !sameNumber(record.shadeFraction, expectedShadeFraction)
      || !sameNumber(record.personHours, record.exposureHours * zone.people)) {
      throw new Error(`Invalid zone metrics in ${context}: ${record.id}`);
    }
    summedPersonHours += record.personHours;
    summedOccupiedPersonHours += record.scheduledHours * zone.people;
  }
  if (!Number.isFinite(totalPersonHours) || !sameNumber(totalPersonHours, summedPersonHours)
    || (totalOccupiedPersonHours !== null
      && (!Number.isFinite(totalOccupiedPersonHours)
        || !sameNumber(totalOccupiedPersonHours, summedOccupiedPersonHours)))) {
    throw new Error(`Zone totals do not match in ${context}`);
  }
}
const documents = [];
for (const input of inputs) {
  const absolute = path.resolve(ROOT, input);
  if (!absolute.startsWith(`${ROOT}${path.sep}`)) throw new Error(`Input outside repository: ${absolute}`);
  const inputBytes = await readFile(absolute);
  const document = JSON.parse(inputBytes.toString('utf8'));
  if (document.scenarioCount !== 32 || document.recordCount !== 64
    || document.rows?.length !== 64 || document.scenes?.length !== 32
    || !finite(document.rows)
    || !document.outputPreflight?.uniqueSceneObjectiveKeys
    || !document.outputPreflight?.allSourceScenesValidate
    || !document.outputPreflight?.zonesNonOverlapping
    || !document.outputPreflight?.zeroPhaseMatchesProductionBaseline
    || !document.outputPreflight?.singlePhaseSelectedLayoutsMatchProduction
    || !document.outputPreflight?.allMetricsFinite) {
    throw new Error(`Input preflight failed: ${absolute}`);
  }
  const sourceValidation = {};
  for (const relativePath of REQUIRED_HASH_PATHS) {
    const verified = await verifySourceHash(relativePath, document.sourceHashes?.[relativePath]);
    if (!verified) throw new Error(`Source hash not found in the current tree or Git history in ${absolute}: ${relativePath}`);
    sourceValidation[relativePath] = verified;
  }
  const scenesById = new Map();
  const candidatesById = new Map();
  for (const [index, scene] of document.scenes.entries()) {
    const issues = validateProject(scene);
    if (issues.length) throw new Error(`Invalid scene ${index} in ${absolute}: ${issues[0].message}`);
    if (scenesById.has(scene.id)) throw new Error(`Duplicate scene ID ${JSON.stringify(scene.id)} in ${absolute}`);
    scenesById.set(scene.id, scene);
    candidatesById.set(scene.id, candidatePositions(scene, 6, 6, Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8)));
  }
  const rowKeys = new Set();
  const holdoutAxis = [0.25, 0.75, 1.25, 1.75];
  const expectedHoldoutPhases = holdoutAxis.flatMap(x => holdoutAxis.map(z => ({ x, z })));
  for (const [index, row] of document.rows.entries()) {
    const key = `${row.sceneId}\0${row.objective}`;
    if (rowKeys.has(key)) throw new Error(`Duplicate row ${JSON.stringify(key)} in ${absolute}`);
    rowKeys.add(key);
    const scene = scenesById.get(row.sceneId);
    if (!scene || !['total', 'fair'].includes(row.objective)
      || scene.zones.length !== row.zoneCount
      || candidatesById.get(row.sceneId).length !== row.candidateCount
      || row.candidateCount < 1
      || row.singlePhase?.result?.zones?.length !== row.zoneCount
      || row.trainingPhaseMean?.result?.zones?.length !== row.zoneCount
      || row.exhaustiveExactOracle?.result?.zones?.length !== row.zoneCount
      || row.singlePhase?.holdoutPhaseResults?.length !== expectedHoldoutPhases.length
      || row.trainingPhaseMean?.holdoutPhaseResults?.length !== expectedHoldoutPhases.length) {
      throw new Error(`Invalid row ${index} in ${absolute}: ${key}`);
    }
    for (const [label, result] of [
      ['single', row.singlePhase.result],
      ['phase-mean', row.trainingPhaseMean.result],
      ['oracle', row.exhaustiveExactOracle.result]
    ]) {
      validateZoneMetrics(result.zones, scene, `${key}/${label}`, result.totalPersonHours, result.totalOccupiedPersonHours);
    }
    for (const method of ['singlePhase', 'trainingPhaseMean']) {
      for (const [phaseIndex, phaseResult] of row[method].holdoutPhaseResults.entries()) {
        const expectedPhase = expectedHoldoutPhases[phaseIndex];
        if (phaseResult.phase?.x !== expectedPhase.x || phaseResult.phase?.z !== expectedPhase.z) {
          throw new Error(`Holdout phase mismatch in ${key}/${method}/${phaseIndex}`);
        }
        validateZoneMetrics(phaseResult.zones, scene, `${key}/${method}/holdout-${phaseIndex}`, phaseResult.totalPersonHours);
      }
    }
    const allowedCenters = new Set(candidatesById.get(row.sceneId).map(position => `${position.x},${position.z}`));
    for (const result of [row.singlePhase, row.trainingPhaseMean]) {
      if (result.positions.length !== result.facilitiesPlaced
        || result.positions.some(position => !allowedCenters.has(`${position.x},${position.z}`))
        || new Set(result.positions.map(position => `${position.x},${position.z}`)).size !== result.positions.length) {
        throw new Error(`Candidate-position reference failed for ${key} in ${absolute}`);
      }
    }
    const expectedLayoutCount = 1 + row.candidateCount + row.candidateCount * (row.candidateCount - 1) / 2;
    if (row.exhaustiveExactOracle.candidateLayoutCount !== expectedLayoutCount
      || row.exhaustiveExactOracle.exactEvaluations !== expectedLayoutCount
      || row.exhaustiveExactOracle.positions.some(position => !allowedCenters.has(`${position.x},${position.z}`))
      || new Set(row.exhaustiveExactOracle.positions.map(position => `${position.x},${position.z}`)).size
        !== row.exhaustiveExactOracle.positions.length
      || !sameNumber(row.pairedPhaseMeanMinusSingle?.totalPersonHours,
        row.trainingPhaseMean.result.totalPersonHours - row.singlePhase.result.totalPersonHours)
      || !sameNumber(row.pairedPhaseMeanMinusSingle?.holdoutTotalPersonHours,
        row.trainingPhaseMean.holdout?.totalPersonHours - row.singlePhase.holdout?.totalPersonHours)
      || !sameNumber(row.exhaustiveOracleRegret?.singlePersonHours,
        Math.max(0, row.singlePhase.result.totalPersonHours - row.exhaustiveExactOracle.result.totalPersonHours))
      || !sameNumber(row.exhaustiveOracleRegret?.phaseMeanPersonHours,
        Math.max(0, row.trainingPhaseMean.result.totalPersonHours - row.exhaustiveExactOracle.result.totalPersonHours))) {
      throw new Error(`Exhaustive oracle layout count failed for ${key} in ${absolute}`);
    }
    assert.equal(rowKeys.size, index + 1);
  }
  if (rowKeys.size !== 64) throw new Error(`Expected 64 unique scene/objective rows in ${absolute}`);
  documents.push({
    path: input,
    inputSha256: createHash('sha256').update(inputBytes).digest('hex'),
    document,
    scenesById,
    sourceValidation
  });
}

if (documents[0].document.seed === documents[1].document.seed) throw new Error('The two input seeds must differ.');
for (const relativePath of REQUIRED_HASH_PATHS) {
  assert.equal(documents[0].document.sourceHashes[relativePath], documents[1].document.sourceHashes[relativePath],
    `Inputs were produced from different sources: ${relativePath}`);
}

const round = value => Number(value.toPrecision(12));
function describe(values) {
  const ordered = [...values].sort((left, right) => left - right);
  return {
    n: values.length,
    mean: round(values.reduce((sum, value) => sum + value, 0) / values.length),
    median: round((ordered[Math.floor((ordered.length - 1) / 2)] + ordered[Math.ceil((ordered.length - 1) / 2)]) / 2),
    minimum: round(ordered[0]),
    maximum: round(ordered.at(-1)),
    improvedCount: values.filter(value => value < -1e-10).length,
    worsenedCount: values.filter(value => value > 1e-10).length,
    tiedCount: values.filter(value => Math.abs(value) <= 1e-10).length
  };
}

function fairMetrics(result, scene) {
  const sourceById = new Map(scene.zones.map(zone => [zone.id, zone]));
  const zones = result.zones.filter(zone => zone.scheduledHours > 0 && sourceById.get(zone.id)?.people > 0);
  return {
    fractions: zones.map(zone => zone.shadeFraction).sort((left, right) => left - right),
    shadedPersonHours: result.totalOccupiedPersonHours - result.totalPersonHours
  };
}

function compareLeximin(left, right) {
  const first = left.fractions[0] - right.fractions[0];
  for (let index = 0; index < left.fractions.length; index += 1) {
    const difference = left.fractions[index] - right.fractions[index];
    if (Math.abs(difference) > 1e-10) {
      return {
        comparison: Math.sign(difference),
        firstDifferenceLevel: index + 1,
        firstDifference: difference,
        weakestDifference: first
      };
    }
  }
  const tieDifference = left.shadedPersonHours - right.shadedPersonHours;
  return {
    comparison: Math.abs(tieDifference) <= 1e-10 ? 0 : Math.sign(tieDifference),
    firstDifferenceLevel: null,
    firstDifference: tieDifference,
    weakestDifference: first
  };
}

const normalizedRows = documents.flatMap(({ path: sourcePath, document, scenesById }) => document.rows.map(row => {
  const scene = scenesById.get(row.sceneId);
  const single = row.singlePhase.result;
  const phaseMean = row.trainingPhaseMean.result;
  const exact = row.exhaustiveExactOracle.result;
  const item = {
    seed: document.seed,
    sourcePath,
    sceneId: row.sceneId,
    zoneCount: row.zoneCount,
    objective: row.objective,
    candidateCount: row.candidateCount,
    pairedExactPersonHours: round(phaseMean.totalPersonHours - single.totalPersonHours),
    pairedHoldoutPersonHours: round(row.pairedPhaseMeanMinusSingle.holdoutTotalPersonHours),
    singleOracleTotalRegret: row.exhaustiveOracleRegret.singlePersonHours,
    phaseMeanOracleTotalRegret: row.exhaustiveOracleRegret.phaseMeanPersonHours,
    singlePlaced: row.singlePhase.facilitiesPlaced,
    phaseMeanPlaced: row.trainingPhaseMean.facilitiesPlaced,
    oraclePlaced: row.exhaustiveExactOracle.positions.length,
    trainingEvaluations: row.trainingPhaseMean.phaseEvaluations,
    productionEvaluations: row.singlePhase.phaseEvaluations
  };
  if (row.objective === 'fair') {
    const oracleMetrics = fairMetrics(exact, scene);
    const singleMetrics = fairMetrics(single, scene);
    const phaseMeanMetrics = fairMetrics(phaseMean, scene);
    const singleComparison = compareLeximin(singleMetrics, oracleMetrics);
    const phaseMeanComparison = compareLeximin(phaseMeanMetrics, oracleMetrics);
    const pairedComparison = compareLeximin(phaseMeanMetrics, singleMetrics);
    item.singleLeximinComparison = singleComparison;
    item.phaseMeanLeximinComparison = phaseMeanComparison;
    item.pairedLeximinComparison = pairedComparison;
    item.singleWeakestDeficit = round(Math.max(0, -singleComparison.weakestDifference));
    item.phaseMeanWeakestDeficit = round(Math.max(0, -phaseMeanComparison.weakestDifference));
  }
  return item;
}));
const pooledSceneIds = new Set(normalizedRows.map(row => row.sceneId));
if (normalizedRows.length !== 128 || pooledSceneIds.size !== 64 || !finite(normalizedRows)) {
  throw new Error('Pooled row or cross-seed scene-ID preflight failed.');
}

const objectives = {};
for (const objective of ['total', 'fair']) {
  const rows = normalizedRows.filter(row => row.objective === objective);
  objectives[objective] = {};
  for (const seed of [...new Set(rows.map(row => row.seed))]) {
    const seedRows = rows.filter(row => row.seed === seed);
    objectives[objective][seed] = { sceneCount: seedRows.length };
    if (objective === 'total') {
      objectives[objective][seed].exactRegretSingle = describe(seedRows.map(row => row.singleOracleTotalRegret));
      objectives[objective][seed].exactRegretPhaseMean = describe(seedRows.map(row => row.phaseMeanOracleTotalRegret));
      objectives[objective][seed].pairedExactPersonHours = describe(seedRows.map(row => (
        row.phaseMeanOracleTotalRegret - row.singleOracleTotalRegret
      )));
      objectives[objective][seed].pairedHoldoutPersonHours = describe(seedRows.map(row => row.pairedHoldoutPersonHours));
    } else {
      objectives[objective][seed].singleLeximinLosses = seedRows.filter(row => row.singleLeximinComparison.comparison < 0).length;
      objectives[objective][seed].phaseMeanLeximinLosses = seedRows.filter(row => row.phaseMeanLeximinComparison.comparison < 0).length;
      objectives[objective][seed].singleWeakestDeficit = describe(seedRows.map(row => row.singleWeakestDeficit));
      objectives[objective][seed].phaseMeanWeakestDeficit = describe(seedRows.map(row => row.phaseMeanWeakestDeficit));
      objectives[objective][seed].pairedWeakestShadeChange = describe(seedRows.map(row => (
        row.pairedLeximinComparison.weakestDifference
      )));
      objectives[objective][seed].phaseMeanExactPersonHoursMinusSingle = describe(seedRows.map(row => row.pairedExactPersonHours));
    }
  }
  objectives[objective].pooled = { sceneCount: rows.length };
  if (objective === 'total') {
    objectives[objective].pooled.exactRegretSingle = describe(rows.map(row => row.singleOracleTotalRegret));
    objectives[objective].pooled.exactRegretPhaseMean = describe(rows.map(row => row.phaseMeanOracleTotalRegret));
    objectives[objective].pooled.pairedExactPersonHours = describe(rows.map(row => (
      row.phaseMeanOracleTotalRegret - row.singleOracleTotalRegret
    )));
    objectives[objective].pooled.pairedHoldoutPersonHours = describe(rows.map(row => row.pairedHoldoutPersonHours));
    objectives[objective].pooled.exactRegretImprovedScenes = rows.filter(row => (
      row.phaseMeanOracleTotalRegret < row.singleOracleTotalRegret - 1e-10
    )).length;
  } else {
    objectives[objective].pooled.singleLeximinLosses = rows.filter(row => row.singleLeximinComparison.comparison < 0).length;
    objectives[objective].pooled.phaseMeanLeximinLosses = rows.filter(row => row.phaseMeanLeximinComparison.comparison < 0).length;
    objectives[objective].pooled.singleWeakestDeficit = describe(rows.map(row => row.singleWeakestDeficit));
    objectives[objective].pooled.phaseMeanWeakestDeficit = describe(rows.map(row => row.phaseMeanWeakestDeficit));
    objectives[objective].pooled.pairedWeakestShadeChange = describe(rows.map(row => (
      row.pairedLeximinComparison.weakestDifference
    )));
    objectives[objective].pooled.phaseMeanExactPersonHoursMinusSingle = describe(rows.map(row => row.pairedExactPersonHours));
  }
}

const strata = {};
for (const zoneCount of [2, 3, 4]) {
  strata[zoneCount] = {};
  for (const objective of ['total', 'fair']) {
    const rows = normalizedRows.filter(row => row.zoneCount === zoneCount && row.objective === objective);
    if (objective === 'total') {
      strata[zoneCount][objective] = {
        sceneCount: rows.length,
        singleOracleRegret: describe(rows.map(row => row.singleOracleTotalRegret)),
        phaseMeanOracleRegret: describe(rows.map(row => row.phaseMeanOracleTotalRegret)),
        pairedOracleRegret: describe(rows.map(row => row.phaseMeanOracleTotalRegret - row.singleOracleTotalRegret))
      };
    } else {
      strata[zoneCount][objective] = {
        sceneCount: rows.length,
        singleLeximinLosses: rows.filter(row => row.singleLeximinComparison.comparison < 0).length,
        phaseMeanLeximinLosses: rows.filter(row => row.phaseMeanLeximinComparison.comparison < 0).length,
        singleWeakestDeficit: describe(rows.map(row => row.singleWeakestDeficit)),
        phaseMeanWeakestDeficit: describe(rows.map(row => row.phaseMeanWeakestDeficit)),
        pairedWeakestShadeChange: describe(rows.map(row => row.pairedLeximinComparison.weakestDifference))
      };
    }
  }
}

function barPanel({ x, width, title, subtitle, values, maximum, formatter }) {
  const top = 116;
  const bottom = 428;
  const chartHeight = bottom - top;
  const left = x + 60;
  const right = x + width - 22;
  const barWidth = 46;
  const groupCenters = [left + 82, left + 198];
  const colors = ['#697b61', '#d27b45'];
  let output = `<g><text x="${x + 20}" y="42" class="panel-title">${title}</text><text x="${x + 20}" y="66" class="panel-subtitle">${subtitle}</text>`;
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = maximum * tick / 4;
    const y = bottom - chartHeight * tick / 4;
    output += `<line x1="${left}" x2="${right}" y1="${y}" y2="${y}" class="grid"/><text x="${left - 9}" y="${y + 4}" text-anchor="end" class="tick">${formatter(value)}</text>`;
  }
  const seeds = Object.keys(values);
  seeds.forEach((seed, groupIndex) => {
    const center = groupCenters[groupIndex];
    const methods = [values[seed].single, values[seed].phaseMean];
    methods.forEach((value, methodIndex) => {
      const h = Math.max(0, Math.min(chartHeight, value / maximum * chartHeight));
      const bx = center + (methodIndex === 0 ? -barWidth - 4 : 4);
      output += `<rect x="${bx}" y="${bottom - h}" width="${barWidth}" height="${h}" rx="4" fill="${colors[methodIndex]}"/><text x="${bx + barWidth / 2}" y="${bottom - h - 8}" text-anchor="middle" class="value">${formatter(value)}</text>`;
    });
    output += `<text x="${center}" y="455" text-anchor="middle" class="seed-label">${seed}</text>`;
  });
  output += `<rect x="${left + 16}" y="478" width="14" height="14" rx="3" fill="${colors[0]}"/><text x="${left + 37}" y="490" class="legend">single phase</text><rect x="${left + 150}" y="478" width="14" height="14" rx="3" fill="${colors[1]}"/><text x="${left + 171}" y="490" class="legend">16 phase mean</text></g>`;
  return output;
}

const totalValues = Object.fromEntries(Object.entries(objectives.total).filter(([key]) => key !== 'pooled')
  .map(([seed, summary]) => [seed, {
    single: summary.exactRegretSingle.mean,
    phaseMean: summary.exactRegretPhaseMean.mean
  }]));
const fairLossValues = Object.fromEntries(Object.entries(objectives.fair).filter(([key]) => key !== 'pooled')
  .map(([seed, summary]) => [seed, {
    single: summary.singleLeximinLosses / summary.sceneCount * 100,
    phaseMean: summary.phaseMeanLeximinLosses / summary.sceneCount * 100
  }]));
const weakestGapValues = Object.fromEntries(Object.entries(objectives.fair).filter(([key]) => key !== 'pooled')
  .map(([seed, summary]) => [seed, {
    single: summary.singleWeakestDeficit.mean * 100,
    phaseMean: summary.phaseMeanWeakestDeficit.mean * 100
  }]));
const chart = `<svg xmlns="http://www.w3.org/2000/svg" width="1320" height="540" viewBox="0 0 1320 540" role="img" aria-labelledby="title desc">
<title id="title">Two-sail spatial phase scoring experiment</title>
<desc id="desc">Results shown separately for two distinct fixed-seed synthetic scene sets. Phase-mean scoring reduced total-objective regret in both sets. For fairness it reduced exact leximin losses in both sets, while average weakest-zone deficit changed in opposite directions.</desc>
<style>text{font-family:Arial,sans-serif;fill:#24352e}.panel-title{font-size:18px;font-weight:700}.panel-subtitle{font-size:12px;fill:#65766d}.grid{stroke:#e2e8e2;stroke-width:1}.tick{font-size:11px;fill:#77847c}.value{font-size:11px;font-weight:700}.seed-label{font-size:10px;fill:#59695f}.legend{font-size:11px;fill:#58685f}.note{font-size:12px;fill:#58685f}</style>
<rect width="1320" height="540" fill="#fbfcfa"/>
<text x="26" y="28" font-size="13" font-weight="700" fill="#75856d">COMMONSHADE · FINITE CANDIDATE EXPERIMENT</text>
${barPanel({ x: 8, width: 430, title: 'A · Total exposure objective', subtitle: 'Mean regret vs exhaustive 0–2 sail oracle · person-hours', values: totalValues, maximum: 2.8, formatter: value => value.toFixed(1) })}
${barPanel({ x: 444, width: 430, title: 'B · Fair objective', subtitle: 'Scenes worse than exact leximin oracle · %', values: fairLossValues, maximum: 100, formatter: value => `${Math.round(value)}%` })}
${barPanel({ x: 880, width: 430, title: 'C · Weakest-zone deficit', subtitle: 'Mean positive deficit vs oracle · percentage points', values: weakestGapValues, maximum: 5, formatter: value => `${value.toFixed(1)}` })}
<text x="26" y="522" class="note">32 scenes per seed; paired outputs use fixed 30-minute solar midpoints. Phase points are designed sensitivity offsets, not random samples.</text>
</svg>`;

const summaryBuilderPath = 'research/sampling/two-sail-phase-summary.mjs';
const summaryBuilderSha256 = createHash('sha256')
  .update(await readFile(path.join(ROOT, summaryBuilderPath)))
  .digest('hex');
const figureSha256 = createHash('sha256').update(chart).digest('hex');

const summary = {
  study: 'Two-sail spatial phase scoring: pooled descriptive summaries',
  status: 'Exploratory; two distinct fixed-seed synthetic scene sets, no field inference.',
  inputPaths: inputs,
  inputSeeds: documents.map(({ document }) => document.seed),
  provenance: {
    summaryBuilderPath,
    summaryBuilderSha256,
    figurePath: path.relative(ROOT, outputSvg).replaceAll('\\', '/'),
    figureSha256,
    inputs: documents.map(({ path: sourcePath, document, inputSha256 }) => ({
      path: sourcePath,
      seed: document.seed,
      sha256: inputSha256
    }))
  },
  totalScenes: pooledSceneIds.size,
  recordCount: normalizedRows.length,
  sceneCountByZoneCount: Object.fromEntries([2, 3, 4].map(zoneCount => [zoneCount,
    new Set(normalizedRows.filter(row => row.zoneCount === zoneCount).map(row => row.sceneId)).size
  ])),
  estimands: {
    totalOracleRegret: 'Exact rectangular-area final-layout total person-hours minus the lowest exact score among all zero-, one- and two-center layouts in the finite candidate set; paired difference is phase-mean minus single-phase regret.',
    fairLeximinLoss: 'A strategy loses if its exact sorted active-zone shade-fraction vector, compared lexicographically with the exact finite-candidate oracle, is lower at the first differing level; exact shaded person-hours break full-vector ties.',
    weakestZoneDeficit: 'Mean positive difference oracle weakest-zone shade fraction minus selected weakest-zone shade fraction; zero when the selected layout ties or exceeds the oracle at the weakest component. This does not summarize later leximin levels.'
  },
  methods: {
    singlePhase: 'Production zone-relative 2 m spatial midpoint grid.',
    phaseMean: 'Sequential greedy layout scoring from per-zone arithmetic mean over 16 preselected training offsets; each zone vector is averaged first, then sorted for leximin.',
    exactReference: 'Analytic spatial area partition for projected opaque rectangular sails, with the same 30-minute temporal midpoints.',
    oracle: 'Exhaustive 0, 1 and unordered 2 distinct centers in the shared deterministic finite candidate set; not a continuous-space optimum.',
    holdout: '16 preselected offsets disjoint from training; within-scene sensitivity diagnostics, not independent observations.'
  },
  byObjective: objectives,
  byZoneCount: strata,
  rows: normalizedRows,
  sources: documents.map(({ path: sourcePath, document, inputSha256, sourceValidation }) => ({
    path: sourcePath,
    seed: document.seed,
    inputSha256,
    sourceHashes: document.sourceHashes,
    sourceValidation
  }))
};
if (!finite(summary) || summary.rows.length !== 128) throw new Error('Summary output failed complete finite-value preflight.');
if (verifyMode) {
  assert.deepEqual(storedSummary, summary, 'Stored summary differs from the recomputed result.');
  assert.equal(await readFile(outputSvg, 'utf8'), chart, 'Stored figure differs from the recomputed result.');
} else if (!preflightMode) {
  await writeFile(outputJson, `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx' });
  await writeFile(outputSvg, chart, { flag: 'wx' });
}
console.log(JSON.stringify({
  ...(verifyMode ? { verifiedSummary: outputJson, verifiedFigure: outputSvg }
    : preflightMode ? { preflight: 'passed', readOnly: true, inputs, outputJson, outputSvg }
      : { summary: outputJson, figure: outputSvg }),
  sceneCount: summary.totalScenes,
  records: summary.recordCount,
  totalObjective: objectives.total.pooled,
  fairObjective: objectives.fair.pooled,
  bySeed: { total: totalValues, fairLeximinLosses: fairLossValues, fairWeakestZoneDeficitPoints: weakestGapValues }
}, null, 2));
