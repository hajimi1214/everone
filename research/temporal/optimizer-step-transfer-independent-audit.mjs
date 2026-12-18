import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sunPosition } from '../../public/engine/solar.mjs';
import { transmissionAt } from '../../public/engine/geometry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const INPUT = path.join(ROOT, 'research/temporal/optimizer-step-transfer-v1.json');
const OUTPUT = path.join(ROOT, 'research/temporal/optimizer-step-transfer-independent-audit-v1.json');
const STEP_MINUTES = [30, 15, 10, 5, 1];
const REFERENCE_STEP_MINUTES = 0.25;
const OBJECTIVES = ['total', 'fair'];
const CELL_SIZE = 2;
const EPSILON = 1e-10;
const SOURCE_PATHS = [
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'research/temporal/optimizer-step-transfer-independent-audit.mjs'
];

const round = value => Number(value.toPrecision(12));
const finite = value => Array.isArray(value) ? value.every(finite)
  : value && typeof value === 'object'
    ? Object.values(value).every(finite)
    : typeof value !== 'number' || Number.isFinite(value);

function intervals(start, end, stepMinutes) {
  const stepHours = stepMinutes / 60;
  const result = [];
  let index = Math.floor((start - 6) / stepHours);
  while (true) {
    const binStart = 6 + index * stepHours;
    const from = Math.max(start, binStart);
    const to = Math.min(end, binStart + stepHours);
    if (to - from > EPSILON) result.push({ midpoint: (from + to) / 2, duration: to - from });
    if (binStart + stepHours >= end - EPSILON) break;
    index += 1;
  }
  return result;
}

function samples(zone) {
  const result = [];
  const left = zone.x - zone.width / 2;
  const top = zone.z - zone.depth / 2;
  const right = left + zone.width;
  const bottom = top + zone.depth;
  for (let z = top; z < bottom - EPSILON;) {
    const nextZ = Math.min(bottom, z + CELL_SIZE);
    for (let x = left; x < right - EPSILON;) {
      const nextX = Math.min(right, x + CELL_SIZE);
      result.push({ x: (x + nextX) / 2, z: (z + nextZ) / 2, area: (nextX - x) * (nextZ - z) });
      x = nextX;
    }
    z = nextZ;
  }
  return result;
}

function analyze(scene, objects, stepMinutes) {
  const sunCache = new Map();
  const sunAt = hour => {
    const key = hour.toPrecision(15);
    if (!sunCache.has(key)) sunCache.set(key, sunPosition(scene.site, hour));
    return sunCache.get(key);
  };
  const work = scene.zones.map(zone => {
    const zoneSamples = samples(zone);
    return {
      zone,
      zoneSamples,
      area: zoneSamples.reduce((sum, sample) => sum + sample.area, 0),
      intervals: intervals(Math.max(6, zone.start), Math.min(20, zone.end), stepMinutes),
      exposureHours: 0,
      scheduledHours: 0
    };
  });

  for (const item of work) {
    for (const interval of item.intervals) {
      const sun = sunAt(interval.midpoint);
      if (sun.up <= 0 || sun.altitude <= 0) continue;
      item.scheduledHours += interval.duration;
      const exposure = item.zoneSamples.reduce((sum, sample) => (
        sum + transmissionAt(sample.x, sample.z, objects, sun) * sample.area
      ), 0) / item.area;
      item.exposureHours += exposure * interval.duration;
    }
  }

  let totalPersonHours = 0;
  let totalOccupiedPersonHours = 0;
  const zones = work.map(item => {
    const exposureHours = Math.max(0, Math.min(item.scheduledHours, item.exposureHours));
    const shadeHours = Math.max(0, item.scheduledHours - exposureHours);
    const personHours = exposureHours * item.zone.people;
    totalPersonHours += personHours;
    totalOccupiedPersonHours += item.scheduledHours * item.zone.people;
    return {
      id: item.zone.id,
      exposureHours,
      shadeHours,
      shadeFraction: item.scheduledHours > 0 ? Math.max(0, Math.min(1, 1 - exposureHours / item.scheduledHours)) : 0,
      personHours,
      scheduledHours: item.scheduledHours
    };
  });
  return { zones, totalPersonHours, totalOccupiedPersonHours };
}

function sceneFromRecord(scenario) {
  return {
    schemaVersion: 1,
    id: scenario.id,
    title: scenario.id,
    site: {
      latitude: scenario.scene.latitude,
      longitude: scenario.scene.longitude,
      utcOffset: scenario.scene.utcOffset,
      date: scenario.scene.date
    },
    bounds: scenario.scene.bounds,
    objects: scenario.scene.fixedObjects,
    zones: scenario.scene.zones
  };
}

function metricSignature(analysis) {
  const ranked = analysis.zones
    .filter(zone => zone.scheduledHours > 0)
    .map(zone => ({ id: zone.id, fraction: zone.shadeFraction }))
    .sort((left, right) => left.fraction - right.fraction || left.id.localeCompare(right.id));
  const weakest = ranked.length ? ranked[0].fraction : null;
  return {
    totalPersonHours: round(analysis.totalPersonHours),
    totalOccupiedPersonHours: round(analysis.totalOccupiedPersonHours),
    shadedPersonHours: round(Math.max(0, analysis.totalOccupiedPersonHours - analysis.totalPersonHours)),
    zones: analysis.zones.map(zone => ({
      id: zone.id,
      personHours: round(zone.personHours),
      scheduledHours: round(zone.scheduledHours),
      shadeFraction: round(zone.shadeFraction)
    })),
    shadeFractions: ranked.map(item => ({ id: item.id, fraction: round(item.fraction) })),
    weakestZoneIds: weakest === null ? [] : ranked.filter(item => Math.abs(item.fraction - weakest) <= EPSILON).map(item => item.id)
  };
}

function compareMetric(actual, expected, label) {
  assert.equal(actual.totalPersonHours, expected.proposalPersonHours, `${label}: proposal total`);
  assert.deepEqual(actual.shadeFractions.map(zone => zone.id), expected.shadeFractions.map(zone => zone.id), `${label}: ranked zone IDs`);
  for (const expectedZone of expected.shadeFractions) {
    const actualZone = actual.shadeFractions.find(zone => zone.id === expectedZone.id);
    assert.ok(actualZone, `${label}: missing ranked zone ${expectedZone.id}`);
    assert.equal(actualZone.fraction, expectedZone.fraction, `${label}: shade fraction ${expectedZone.id}`);
  }
  assert.deepEqual(actual.weakestZoneIds, expected.weakestZoneIds, `${label}: weakest IDs`);
}

function preflightStudy(study) {
  if (!finite(study) || !Array.isArray(study.scenarios) || !Array.isArray(study.crossEvaluations)
    || study.crossEvaluations.length !== 600) {
    throw new Error('Input archive is incomplete or contains nonfinite values.');
  }
  const scenarios = new Map(study.scenarios.map(scenario => [scenario.id, sceneFromRecord(scenario)]));
  if (scenarios.size !== study.scenarios.length) throw new Error('Input archive has duplicate scenario IDs.');
  for (const row of study.crossEvaluations) {
    if (!scenarios.has(row.scenarioId) || !STEP_MINUTES.includes(row.evaluationStepMinutes)
      || !STEP_MINUTES.includes(row.designStepMinutes) || !['total', 'fair'].includes(row.objective)) {
      throw new Error(`Invalid cross-evaluation key ${row.scenarioId}:${row.designStepMinutes}:${row.evaluationStepMinutes}.`);
    }
  }
  return scenarios;
}

async function buildAudit() {
  const study = JSON.parse(await readFile(INPUT, 'utf8'));
  const scenarios = preflightStudy(study);
  const cache = new Map();
  const getProposal = (scenarioId, stepMinutes, x, z) => {
    const key = `${scenarioId}:${stepMinutes}:${x}:${z}`;
    if (!cache.has(key)) {
      const scene = scenarios.get(scenarioId);
      const facility = { id: 'commonshade-sail-1', kind: 'sail', x, z, width: 6, depth: 6, height: 3.5, transmission: 0, added: true };
      const analysis = analyze(scene, scene.objects.concat(facility), stepMinutes);
      cache.set(key, { analysis, signature: metricSignature(analysis) });
    }
    return cache.get(key);
  };
  const mismatches = [];
  for (const row of study.crossEvaluations) {
    const proposalResult = getProposal(row.scenarioId, row.evaluationStepMinutes, row.x, row.z);
    const proposal = proposalResult.signature;
    const scene = scenarios.get(row.scenarioId);
    const baselineAnalysis = analyze(scene, scene.objects, row.evaluationStepMinutes);
    const baseline = metricSignature(baselineAnalysis);
    try {
      compareMetric(proposal, row, `${row.scenarioId}:${row.objective}:${row.designStepMinutes}:${row.evaluationStepMinutes}`);
      assert.equal(row.baselinePersonHours, baseline.totalPersonHours, 'baseline total');
      assert.equal(row.avoidedPersonHours,
        round(baselineAnalysis.totalPersonHours - proposalResult.analysis.totalPersonHours), 'avoided total');
    } catch (error) {
      mismatches.push({ key: `${row.scenarioId}:${row.objective}:${row.designStepMinutes}:${row.evaluationStepMinutes}`, message: error.message });
    }
  }
  const referenceComparisons = study.records.map(row => {
    const proposal = getProposal(row.scenarioId, REFERENCE_STEP_MINUTES, row.placement.x, row.placement.z).signature;
    return {
      scenarioId: row.scenarioId,
      objective: row.objective,
      designStepMinutes: row.stepMinutes,
      x: row.placement.x,
      z: row.placement.z,
      proposalPersonHours: proposal.totalPersonHours,
      shadedPersonHours: proposal.shadedPersonHours,
      shadeFractions: proposal.shadeFractions,
      weakestZoneIds: proposal.weakestZoneIds
    };
  });
  const referenceSummary = study.scenarios.flatMap(scenario => OBJECTIVES.map(objective => {
    const rows = referenceComparisons.filter(row => row.scenarioId === scenario.id && row.objective === objective);
    const thirty = rows.find(row => row.designStepMinutes === 30);
    const one = rows.find(row => row.designStepMinutes === 1);
    const fairRelation = objective === 'fair'
      ? (() => {
        for (let index = 0; index < one.shadeFractions.length; index += 1) {
          const difference = one.shadeFractions[index].fraction - thirty.shadeFractions[index].fraction;
          if (Math.abs(difference) > EPSILON) return round(difference);
        }
        return 0;
      })()
      : null;
    return {
      scenarioId: scenario.id,
      objective,
      thirtyMinuteProposalPersonHours: thirty.proposalPersonHours,
      oneMinuteProposalPersonHours: one.proposalPersonHours,
      oneMinuteMinusThirtyMinutePersonHours: round(one.proposalPersonHours - thirty.proposalPersonHours),
      fairRelationOneMinuteMinusThirtyMinuteAtReference: fairRelation,
      thirtyMinuteShadeFractions: thirty.shadeFractions,
      oneMinuteShadeFractions: one.shadeFractions
    };
  }));
  const highSensitivity = study.crossEvaluations.filter(row => row.objective === 'fair'
    && row.leximinRelationToStepWinner === 'worse'
    && row.leximinShortfallPercentagePoints > 1);
  const sourceHashes = {};
  for (const relativePath of SOURCE_PATHS) {
    sourceHashes[relativePath] = createHash('sha256').update(await readFile(path.join(ROOT, relativePath))).digest('hex');
  }
  return {
    title: 'Independent primitive-level audit of optimizer temporal transfer study',
    inputPath: path.relative(ROOT, INPUT).replaceAll(path.sep, '/'),
    sourceHashes,
    method: 'Recomputes each archived cross-score with sunPosition and transmissionAt, using an independently written midpoint loop, 2 m area-weighted zone cells, and the archived fixed sail center. It does not call analyzePlan, comparePlans, or optimizePlan.',
    archiveCrossEvaluationCount: study.crossEvaluations.length,
    independentlyRecomputedCount: study.crossEvaluations.length,
    cacheEvaluationCount: cache.size,
    mismatchCount: mismatches.length,
    mismatches,
    highSensitivityFairCaseCount: highSensitivity.length,
    highSensitivityFairCases: highSensitivity.map(row => ({
      scenarioId: row.scenarioId,
      designStepMinutes: row.designStepMinutes,
      evaluationStepMinutes: row.evaluationStepMinutes,
      chosen: [row.x, row.z],
      firstDifferingRank: row.leximinFirstDifferingShadeRank,
      shortfallPercentagePoints: row.leximinShortfallPercentagePoints
    })),
    referenceStepMinutes: REFERENCE_STEP_MINUTES,
    referenceComparisonCount: referenceComparisons.length,
    referenceComparisons,
    referenceSummary
  };
}

async function main(args) {
  const mode = args[0] ?? 'write';
  if (!['write', '--preflight', '--verify'].includes(mode) || args.length > 1) {
    throw new Error('Usage: node optimizer-step-transfer-independent-audit.mjs [--preflight | --verify]');
  }
  if (mode === 'write' && existsSync(OUTPUT)) throw new Error(`Output exists; refusing overwrite: ${OUTPUT}`);
  if (mode === '--verify' && !existsSync(OUTPUT)) throw new Error(`Verification output does not exist: ${OUTPUT}`);
  const audit = await buildAudit();
  if (audit.mismatchCount !== 0) {
    throw new Error(`Independent audit found ${audit.mismatchCount} mismatches: ${audit.mismatches.slice(0, 5).map(item => `${item.key} ${item.message}`).join(' | ')}`);
  }
  if (mode === '--preflight') {
    process.stdout.write(JSON.stringify({
      inputPath: audit.inputPath,
      archiveCrossEvaluationCount: audit.archiveCrossEvaluationCount,
      independentlyRecomputedCount: audit.independentlyRecomputedCount,
      cacheEvaluationCount: audit.cacheEvaluationCount,
      mismatchCount: audit.mismatchCount,
      highSensitivityFairCaseCount: audit.highSensitivityFairCaseCount,
      referenceStepMinutes: audit.referenceStepMinutes,
      referenceComparisonCount: audit.referenceComparisonCount
    }, null, 2) + '\n');
    return;
  }
  if (mode === '--verify') {
    const archived = JSON.parse(await readFile(OUTPUT, 'utf8'));
    assert.deepEqual(archived, audit, 'Independent audit archive differs from verified recomputation.');
    process.stdout.write(`Verified independent audit of ${audit.independentlyRecomputedCount} cross-scores with zero mismatches.\n`);
    return;
  }
  await writeFile(OUTPUT, `${JSON.stringify(audit, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(`Wrote independent audit of ${audit.independentlyRecomputedCount} cross-scores.\n`);
}

main(process.argv.slice(2)).catch(error => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
