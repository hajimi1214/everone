import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePlan, candidatePositions, optimizePlan } from '../../public/engine/analysis.mjs';
import { cloneScene, sampleScene } from '../../public/presets.mjs';
import { validateProject } from '../../public/project.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUTPUT = path.join(ROOT, 'research/temporal/optimizer-step-sensitivity-v1.json');
const STEP_MINUTES = [30, 15, 10, 5, 1];
const OFFSETS_MINUTES = [0, 7.5, 15, 22.5];
const MAXIMUM_CANDIDATES = 200;
const SOURCE_PATHS = [
  'public/engine/analysis.mjs',
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'public/presets.mjs',
  'public/project.mjs',
  'research/temporal/optimizer-step-sensitivity-study.mjs'
];

const round = value => Number(value.toPrecision(12));
const finite = value => Array.isArray(value) ? value.every(finite)
  : value && typeof value === 'object'
    ? Object.values(value).every(finite)
    : typeof value !== 'number' || Number.isFinite(value);

function preflightInputs() {
  const scene = cloneScene(sampleScene);
  const issues = validateProject(scene);
  if (issues.length) throw new Error(`${issues[0].path}: ${issues[0].message}`);

  const fixedObjects = scene.objects.filter(object => !object.added);
  const width = Math.min(6, scene.bounds.width);
  const depth = Math.min(6, scene.bounds.depth);
  const spacing = Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8);
  const rawCandidates = candidatePositions(scene, width, depth, spacing);
  const buildings = fixedObjects.filter(object => object.kind === 'building');
  const candidates = rawCandidates.filter(candidate => !buildings.some(building => (
    Math.abs(candidate.x - building.x) < (width + building.width) / 2 - 1e-10
      && Math.abs(candidate.z - building.z) < (depth + building.depth) / 2 - 1e-10
  )));
  if (!candidates.length || candidates.length > MAXIMUM_CANDIDATES) {
    throw new Error(`Expected 1–${MAXIMUM_CANDIDATES} legal candidate centers; received ${candidates.length}.`);
  }

  const cases = OFFSETS_MINUTES.map(offsetMinutes => {
    const offsetHours = offsetMinutes / 60;
    const shifted = {
      ...scene,
      zones: scene.zones.map(zone => ({
        ...zone,
        start: zone.start + offsetHours,
        end: zone.end + offsetHours
      }))
    };
    const caseIssues = validateProject(shifted);
    if (caseIssues.length) throw new Error(`offset ${offsetMinutes}: ${caseIssues[0].path}: ${caseIssues[0].message}`);
    if (shifted.zones.some((zone, index) => Math.abs(
      (zone.end - zone.start) - (scene.zones[index].end - scene.zones[index].start)
    ) > 1e-10)) {
      throw new Error(`offset ${offsetMinutes} changed an activity duration.`);
    }
    return { offsetMinutes, scene: shifted };
  });

  return { scene, fixedObjects, candidates, cases, width, depth };
}

function fairMetrics(analysis, scene) {
  const activeIds = new Set(scene.zones.filter(zone => zone.people > 0).map(zone => zone.id));
  const active = analysis.zones.filter(zone => activeIds.has(zone.id) && zone.scheduledHours > 0);
  return {
    shadeFractions: active.map(zone => zone.shadeFraction).sort((left, right) => left - right),
    shadedPersonHours: Math.max(0, analysis.totalOccupiedPersonHours - analysis.totalPersonHours)
  };
}

function compareFair(left, right) {
  for (let index = 0; index < left.shadeFractions.length; index += 1) {
    const difference = left.shadeFractions[index] - right.shadeFractions[index];
    if (Math.abs(difference) > 1e-10) return difference;
  }
  return left.shadedPersonHours - right.shadedPersonHours;
}

function choosePlacement(scene, context, stepMinutes, objective) {
  const options = { stepMinutes, cellSize: 2, grid: false };
  const baseline = analyzePlan({ ...scene, objects: context.fixedObjects }, options);
  const baselineFair = objective === 'fair' ? fairMetrics(baseline, scene) : null;
  let best = null;

  for (const center of context.candidates) {
    const facility = {
      id: 'commonshade-sail-1',
      kind: 'sail',
      x: center.x,
      z: center.z,
      width: context.width,
      depth: context.depth,
      height: 3.5,
      transmission: 0,
      added: true
    };
    const analysis = analyzePlan({ ...scene, objects: context.fixedObjects.concat(facility) }, options);
    const fair = objective === 'fair' ? fairMetrics(analysis, scene) : null;
    const benefit = baseline.totalPersonHours - analysis.totalPersonHours;
    if (objective === 'total' ? benefit <= 1e-10 : compareFair(fair, baselineFair) <= 1e-10) continue;
    if (!best || (objective === 'total'
      ? benefit > best.benefit + 1e-10
      : compareFair(fair, best.fair) > 1e-10)) {
      best = { facility, analysis, fair, benefit };
    }
  }

  if (!best) return null;
  const weakest = best.fair?.shadeFractions[0] ?? null;
  const weakestZoneIds = weakest === null ? [] : best.analysis.zones
    .filter(zone => scene.zones.some(source => source.id === zone.id && source.people > 0)
      && zone.scheduledHours > 0 && Math.abs(zone.shadeFraction - weakest) <= 1e-10)
    .map(zone => zone.id).sort();
  return {
    x: best.facility.x,
    z: best.facility.z,
    avoidedPersonHours: round(best.benefit),
    proposalPersonHours: round(best.analysis.totalPersonHours),
    weakestShadeFraction: weakest === null ? null : round(weakest),
    weakestZoneIds
  };
}

function summarize(records) {
  const changes = { total: 0, fair: 0, alternatives: 16 };
  for (const offsetMinutes of OFFSETS_MINUTES) {
    const baseline = Object.fromEntries(['total', 'fair'].map(objective => {
      const record = records.find(item => item.offsetMinutes === offsetMinutes
        && item.stepMinutes === 30 && item.objective === objective);
      return [objective, record.placement];
    }));
    for (const record of records) {
      if (record.offsetMinutes !== offsetMinutes || record.stepMinutes === 30) continue;
      if (record.objective === 'total' && (record.placement?.x !== baseline.total?.x
        || record.placement?.z !== baseline.total?.z)) changes.total += 1;
      if (record.objective === 'fair' && (record.placement?.x !== baseline.fair?.x
        || record.placement?.z !== baseline.fair?.z)) changes.fair += 1;
    }
  }
  return {
    totalPlacementChangesAgainstSameOffsetThirtyMinuteSearch: changes.total,
    fairPlacementChangesAgainstSameOffsetThirtyMinuteSearch: changes.fair,
    nonThirtyMinuteStepOffsetCombinations: changes.alternatives,
    sampledComparisonsOnly: true
  };
}

function validateStudy(study, context) {
  if (!finite(study) || study.recordCount !== 40 || study.records?.length !== 40
    || study.candidateCount !== context.candidates.length
    || study.records.some(record => !STEP_MINUTES.includes(record.stepMinutes)
      || !OFFSETS_MINUTES.includes(record.offsetMinutes)
      || !['total', 'fair'].includes(record.objective))) {
    throw new Error('Study preflight failed: expected 40 complete finite records on declared candidate, step and offset sets.');
  }
  const keys = new Set(study.records.map(record => `${record.offsetMinutes}:${record.stepMinutes}:${record.objective}`));
  if (keys.size !== study.recordCount) throw new Error('Study preflight failed: duplicate or missing experiment record.');

  for (const record of study.records) {
    const pathLabel = `offset ${record.offsetMinutes}, ${record.stepMinutes} minutes, ${record.objective}`;
    const placement = record.placement;
    if (placement !== null) {
      if (![placement.x, placement.z, placement.avoidedPersonHours, placement.proposalPersonHours]
        .every(Number.isFinite)
        || placement.x < study.facility.width / 2
        || placement.x > study.scene.bounds.width - study.facility.width / 2
        || placement.z < study.facility.depth / 2
        || placement.z > study.scene.bounds.depth - study.facility.depth / 2
        || !Array.isArray(placement.weakestZoneIds)
        || placement.weakestZoneIds.some(id => !study.scene.zones.some(zone => zone.id === id))) {
        throw new Error(`Study preflight failed: invalid placement record (${pathLabel}).`);
      }
      if (placement.weakestShadeFraction !== null
        && (!Number.isFinite(placement.weakestShadeFraction)
          || placement.weakestShadeFraction < 0 || placement.weakestShadeFraction > 1)) {
        throw new Error(`Study preflight failed: invalid shade fraction (${pathLabel}).`);
      }
    }
  }

  for (const objective of ['total', 'fair']) {
    const production = optimizePlan(context.scene, { count: 1, kind: 'sail', objective });
    const direct = study.records.find(record => record.offsetMinutes === 0
      && record.stepMinutes === 30 && record.objective === objective)?.placement;
    const selected = production.objects.find(object => object.added);
    if (!direct || !selected || direct.x !== selected.x || direct.z !== selected.z) {
      throw new Error(`Study parity preflight failed: 30-minute ${objective} placement differs from production optimizer.`);
    }
  }

  const expected = summarize(study.records);
  if (JSON.stringify(study.summary) !== JSON.stringify(expected)) {
    throw new Error('Study preflight failed: reported placement-change counts do not match all records.');
  }
}

async function buildStudy() {
  const context = preflightInputs();
  const records = [];
  for (const { offsetMinutes, scene } of context.cases) {
    for (const stepMinutes of STEP_MINUTES) {
      for (const objective of ['total', 'fair']) {
        records.push({
          offsetMinutes,
          stepMinutes,
          objective,
          placement: choosePlacement(scene, context, stepMinutes, objective)
        });
      }
    }
  }
  const sourceHashes = {};
  for (const relativePath of SOURCE_PATHS) {
    sourceHashes[relativePath] = createHash('sha256')
      .update(await readFile(path.join(ROOT, relativePath))).digest('hex');
  }
  const study = {
    title: 'First-sail optimizer sensitivity to midpoint time step',
    inputPaths: ['public/presets.mjs'],
    outputPath: path.relative(ROOT, OUTPUT).replaceAll(path.sep, '/'),
    sourceHashes,
    method: {
      site: 'Fictional default courtyard on 2026-06-21 at its fixed UTC+08:00 offset.',
      schedulePhasesMinutes: OFFSETS_MINUTES,
      scheduleShift: 'All three activity schedules shift by the same offset; each duration, headcount, geometry, and facility assumption stays fixed.',
      stepMinutes: STEP_MINUTES,
      spatialCellSizeMetres: 2,
      facility: 'One 6 by 6 metre opaque 3.5 metre-high sail; only the first greedy placement is selected.',
      candidateSearch: 'The existing optimizer candidate centers and building-overlap rule; each of 125 legal centers is rescored independently at each phase and step.',
      objectives: 'Total minimizes direct-sun person-hours; fair lexicographically improves sorted active-zone shade fractions, then shaded person-hours.',
      interpretation: 'Each result is a fresh optimization at that selected midpoint step; candidate changes are sensitivity findings, not evidence that finer steps are truer.',
      scopeLimit: 'One fictional site/date, four selected shared schedule offsets, one-sail first step, and 2-metre spatial samples; no held-out physical reference or field validation.'
    },
    scene: {
      id: context.scene.id,
      date: context.scene.site.date,
      utcOffset: context.scene.site.utcOffset,
      bounds: context.scene.bounds,
      zones: context.scene.zones.map(({ id, people, start, end }) => ({ id, people, start, end })),
      fixedObjects: context.fixedObjects.map(object => ({ ...object }))
    },
    facility: { width: context.width, depth: context.depth, height: 3.5, transmission: 0 },
    candidateCount: context.candidates.length,
    recordCount: records.length,
    records,
    summary: summarize(records)
  };
  validateStudy(study, context);
  return study;
}

async function main(args) {
  const mode = args[0] ?? 'write';
  if (!['write', '--preflight', '--verify'].includes(mode) || args.length > 1) {
    throw new Error('Usage: node optimizer-step-sensitivity-study.mjs [--preflight | --verify]');
  }
  if (mode === 'write' && existsSync(OUTPUT)) throw new Error(`Output exists; refusing overwrite: ${OUTPUT}`);
  if (mode === '--verify' && !existsSync(OUTPUT)) throw new Error(`Verification output does not exist: ${OUTPUT}`);

  const study = await buildStudy();
  if (mode === '--preflight') {
    process.stdout.write(JSON.stringify({
      inputPaths: study.inputPaths,
      outputPath: study.outputPath,
      candidateCount: study.candidateCount,
      recordCount: study.recordCount,
      summary: study.summary
    }, null, 2) + '\n');
    return;
  }
  if (mode === '--verify') {
    const archived = JSON.parse(await readFile(OUTPUT, 'utf8'));
    assert.deepEqual(archived, study, 'Archived optimizer-step study differs from the verified computation.');
    process.stdout.write(`Verified ${study.recordCount} records; ${study.candidateCount} legal candidates; source hashes match.\n`);
    return;
  }

  await writeFile(OUTPUT, `${JSON.stringify(study, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(`Wrote ${study.recordCount} records to ${study.outputPath}; ${study.candidateCount} legal candidates.\n`);
}

main(process.argv.slice(2)).catch(error => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
