import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { comparePlans, optimizePlan } from '../../public/engine/analysis.mjs';
import { validateProject } from '../../public/project.mjs';
import { cloneScene, sampleScene } from '../../public/presets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUTPUT = path.join(ROOT, 'research/temporal/offgrid-window-sensitivity-v1.json');
const OFFSETS_MINUTES = Array.from({ length: 12 }, (_, index) => index * 2.5);
const STEP_MINUTES = [30, 15, 5, 1, 0.25];
const REFERENCE_STEP_MINUTES = 0.25;
const CELL_SIZE_METRES = 2;
const SOURCE_PATHS = [
  'public/presets.mjs',
  'public/project.mjs',
  'public/engine/analysis.mjs',
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'research/temporal/offgrid-window-sensitivity.mjs'
];

const finite = value => Array.isArray(value) ? value.every(finite)
  : value && typeof value === 'object'
    ? Object.values(value).every(finite)
    : typeof value !== 'number' || Number.isFinite(value);
const round = value => Number(value.toPrecision(12));

function prepareCases() {
  const source = cloneScene(sampleScene);
  const issues = validateProject(source);
  if (issues.length) throw new Error(`Sample scene failed validation: ${issues[0].message}`);

  const optimized = optimizePlan(source, { count: 1, kind: 'sail', objective: 'fair' });
  if (!optimized.objects || optimized.objects.filter(object => object.added).length !== 1) {
    throw new Error('Fixture preflight expected exactly one optimized added facility.');
  }
  const fixture = { ...source, objects: optimized.objects.map(object => ({ ...object })) };
  const sourceDurations = new Map(source.zones.map(zone => [zone.id, zone.end - zone.start]));
  const cases = OFFSETS_MINUTES.map(offsetMinutes => {
    const offsetHours = offsetMinutes / 60;
    const scene = {
      ...fixture,
      zones: fixture.zones.map(zone => ({
        ...zone,
        start: zone.start + offsetHours,
        end: zone.end + offsetHours
      }))
    };
    const sceneIssues = validateProject(scene);
    if (sceneIssues.length) {
      throw new Error(`Shifted case ${offsetMinutes} minutes failed validation: ${sceneIssues[0].message}`);
    }
    if (scene.zones.length !== source.zones.length
      || scene.zones.some(zone => Math.abs((zone.end - zone.start) - sourceDurations.get(zone.id)) > 1e-10)) {
      throw new Error(`Shifted case ${offsetMinutes} minutes changed zone count or duration.`);
    }
    return { offsetMinutes, scene };
  });
  if (cases.length !== 12 || new Set(cases.map(item => item.offsetMinutes)).size !== 12) {
    throw new Error('Case preflight expected 12 unique time offsets.');
  }
  return { source, optimized, fixture, cases };
}

function extractMetrics(comparison) {
  const baselineById = new Map(comparison.baseline.zones.map(zone => [zone.id, zone]));
  const proposalById = new Map(comparison.proposal.zones.map(zone => [zone.id, zone]));
  const zones = [...baselineById.keys()].map(id => {
    const baseline = baselineById.get(id);
    const proposal = proposalById.get(id);
    if (!proposal) throw new Error(`Proposal result is missing zone ${id}.`);
    return {
      id,
      baselinePersonHours: round(baseline.personHours),
      proposalPersonHours: round(proposal.personHours),
      avoidedPersonHours: round(baseline.personHours - proposal.personHours),
      baselineExposureHours: round(baseline.exposureHours),
      proposalExposureHours: round(proposal.exposureHours),
      scheduledHours: round(proposal.scheduledHours)
    };
  });
  return {
    baselinePersonHours: round(comparison.baseline.totalPersonHours),
    proposalPersonHours: round(comparison.proposal.totalPersonHours),
    avoidedPersonHours: round(comparison.baseline.totalPersonHours - comparison.proposal.totalPersonHours),
    zones
  };
}

function topGroups(zones) {
  const maximum = Math.max(...zones.map(zone => zone.avoidedPersonHours));
  return zones.filter(zone => Math.abs(zone.avoidedPersonHours - maximum) <= 1e-10)
    .map(zone => zone.id).sort();
}

function attachReferenceDeltas(rows) {
  const referenceByOffset = new Map(rows
    .filter(row => row.stepMinutes === REFERENCE_STEP_MINUTES)
    .map(row => [row.offsetMinutes, row]));
  if (referenceByOffset.size !== OFFSETS_MINUTES.length) throw new Error('Reference rows are incomplete.');
  return rows.map(row => {
    const reference = referenceByOffset.get(row.offsetMinutes);
    const deltas = {
      baselinePersonHours: round(row.metrics.baselinePersonHours - reference.metrics.baselinePersonHours),
      proposalPersonHours: round(row.metrics.proposalPersonHours - reference.metrics.proposalPersonHours),
      avoidedPersonHours: round(row.metrics.avoidedPersonHours - reference.metrics.avoidedPersonHours),
      zones: row.metrics.zones.map(zone => {
        const referenceZone = reference.metrics.zones.find(item => item.id === zone.id);
        if (!referenceZone) throw new Error(`Reference row is missing zone ${zone.id}.`);
        return { id: zone.id, avoidedPersonHours: round(zone.avoidedPersonHours - referenceZone.avoidedPersonHours) };
      })
    };
    return {
      ...row,
      topBenefitGroups: topGroups(row.metrics.zones),
      deltaFromQuarterMinuteReference: deltas
    };
  });
}

function summarize(rows) {
  return STEP_MINUTES.map(stepMinutes => {
    const records = rows.filter(row => row.stepMinutes === stepMinutes);
    const absolute = (selector) => records.map(row => Math.abs(selector(row)));
    const mean = values => round(values.reduce((sum, value) => sum + value, 0) / values.length);
    const topGroupMismatchCount = records.filter(row =>
      JSON.stringify(row.topBenefitGroups) !== JSON.stringify(
        rows.find(candidate => candidate.offsetMinutes === row.offsetMinutes
          && candidate.stepMinutes === REFERENCE_STEP_MINUTES).topBenefitGroups
      )).length;
    const zoneErrors = records.flatMap(row => row.deltaFromQuarterMinuteReference.zones
      .map(zone => Math.abs(zone.avoidedPersonHours)));
    return {
      stepMinutes,
      recordCount: records.length,
      meanAbsoluteBaselinePersonHourDifference: mean(absolute(row => row.deltaFromQuarterMinuteReference.baselinePersonHours)),
      maximumAbsoluteBaselinePersonHourDifference: round(Math.max(...absolute(row => row.deltaFromQuarterMinuteReference.baselinePersonHours))),
      meanAbsoluteProposalPersonHourDifference: mean(absolute(row => row.deltaFromQuarterMinuteReference.proposalPersonHours)),
      maximumAbsoluteProposalPersonHourDifference: round(Math.max(...absolute(row => row.deltaFromQuarterMinuteReference.proposalPersonHours))),
      meanAbsoluteAvoidedPersonHourDifference: mean(absolute(row => row.deltaFromQuarterMinuteReference.avoidedPersonHours)),
      maximumAbsoluteAvoidedPersonHourDifference: round(Math.max(...absolute(row => row.deltaFromQuarterMinuteReference.avoidedPersonHours))),
      maximumAbsoluteZoneAvoidedPersonHourDifference: round(Math.max(...zoneErrors)),
      topBenefitGroupMismatchCount: topGroupMismatchCount
    };
  });
}

function validateStudy(study) {
  if (study.recordCount !== OFFSETS_MINUTES.length * STEP_MINUTES.length
    || study.phaseCount !== OFFSETS_MINUTES.length
    || study.records?.length !== study.recordCount
    || study.summaries?.length !== STEP_MINUTES.length
    || !finite(study)) {
    throw new Error('Study preflight failed: record counts or finite values are invalid.');
  }
  const keys = new Set();
  for (const row of study.records) {
    const key = `${row.offsetMinutes}:${row.stepMinutes}`;
    if (!OFFSETS_MINUTES.includes(row.offsetMinutes) || !STEP_MINUTES.includes(row.stepMinutes) || keys.has(key)) {
      throw new Error(`Study preflight failed: invalid or duplicate record ${key}.`);
    }
    keys.add(key);
    if (row.metrics.zones.length !== study.fixture.zones.length
      || row.deltaFromQuarterMinuteReference.zones.length !== study.fixture.zones.length
      || row.metrics.zones.some((zone, index) => zone.id !== study.fixture.zones[index].id
        || row.deltaFromQuarterMinuteReference.zones[index].id !== zone.id)) {
      throw new Error(`Study preflight failed: zone identity mismatch in ${key}.`);
    }
    if (row.stepMinutes === REFERENCE_STEP_MINUTES
      && (row.deltaFromQuarterMinuteReference.baselinePersonHours !== 0
        || row.deltaFromQuarterMinuteReference.proposalPersonHours !== 0
        || row.deltaFromQuarterMinuteReference.avoidedPersonHours !== 0
        || row.deltaFromQuarterMinuteReference.zones.some(zone => zone.avoidedPersonHours !== 0))) {
      throw new Error(`Reference record ${key} must have zero self-difference.`);
    }
  }
  if (keys.size !== study.recordCount || study.records.some(row =>
    !study.records.some(candidate => candidate.offsetMinutes === row.offsetMinutes
      && candidate.stepMinutes === REFERENCE_STEP_MINUTES))) {
    throw new Error('Study preflight failed: missing phase/step pair or reference.');
  }
}

export async function buildStudy() {
  const { source, optimized, fixture, cases } = prepareCases();
  const records = [];
  for (const { offsetMinutes, scene } of cases) {
    for (const stepMinutes of STEP_MINUTES) {
      const comparison = comparePlans(scene, { stepMinutes, cellSize: CELL_SIZE_METRES, grid: false });
      records.push({
        offsetMinutes,
        stepMinutes,
        schedules: scene.zones.map(zone => ({ id: zone.id, start: round(zone.start), end: round(zone.end) })),
        metrics: extractMetrics(comparison)
      });
    }
  }
  const completedRecords = attachReferenceDeltas(records);
  const sourceHashes = {};
  for (const relativePath of SOURCE_PATHS) {
    sourceHashes[relativePath] = createHash('sha256')
      .update(await readFile(path.join(ROOT, relativePath))).digest('hex');
  }
  const study = {
    title: 'Non-aligned activity-window temporal sampling sensitivity',
    inputPaths: ['public/presets.mjs'],
    outputPath: path.relative(ROOT, OUTPUT).replaceAll(path.sep, '/'),
    sourceHashes,
    method: {
      scene: 'Fictional default Commonshade courtyard, 2026-06-21, fixed UTC+08:00.',
      fixedLayout: 'One fair-objective sail placement produced once by the existing 30-minute / 2-metre optimizer, then held fixed for every record.',
      scheduleOffsetsMinutes: OFFSETS_MINUTES,
      scheduleShift: 'All zone starts and ends shift together; participant assumptions and durations stay unchanged.',
      stepMinutes: STEP_MINUTES,
      temporalIntegration: 'Production midpoint integration on the civil-day 06:00-anchored lattice; schedule boundaries clip partial bins.',
      reference: 'The 0.25-minute run is a finer numerical comparison point only, not truth, certification, or a time-error bound.',
      spatialIntegration: `${CELL_SIZE_METRES}-metre area-weighted zone samples are held fixed; spatial error is not measured here.`,
      metrics: 'Modeled direct-sun person-hours; avoided values are baseline minus proposal and may be signed.',
      scopeLimit: 'One synthetic site, date, fixed layout, and twelve shared schedule offsets; no field observations or claims about annual use, comfort, health, or general accuracy.'
    },
    fixture: {
      sourceSceneId: source.id,
      date: source.site.date,
      utcOffset: source.site.utcOffset,
      zoneIds: source.zones.map(zone => zone.id),
      zones: source.zones.map(zone => ({
        id: zone.id,
        people: zone.people,
        start: zone.start,
        end: zone.end,
        durationHours: round(zone.end - zone.start)
      })),
      addedFacilities: optimized.objects.filter(object => object.added).map(object => ({ ...object })),
      optimizerObjective: 'fair'
    },
    phaseCount: OFFSETS_MINUTES.length,
    recordCount: completedRecords.length,
    records: completedRecords,
    summaries: summarize(completedRecords)
  };
  validateStudy(study);
  return study;
}

async function main(args) {
  const mode = args[0] ?? 'write';
  if (!['write', '--preflight', '--verify'].includes(mode) || args.length > (mode === '--verify' ? 2 : 1)) {
    throw new Error('Usage: node offgrid-window-sensitivity.mjs [--preflight | --verify <output.json>]');
  }
  if (mode === '--verify' && path.resolve(ROOT, args[1] ?? '') !== OUTPUT) {
    throw new Error(`Verification requires the recorded output: ${OUTPUT}`);
  }
  if (mode === 'write' && existsSync(OUTPUT)) throw new Error(`Output exists; refusing overwrite: ${OUTPUT}`);
  if (mode === '--verify' && !existsSync(OUTPUT)) throw new Error(`Verification output does not exist: ${OUTPUT}`);

  const study = await buildStudy();
  if (mode === '--preflight') {
    process.stdout.write(JSON.stringify({
      inputPaths: study.inputPaths,
      outputPath: study.outputPath,
      phaseCount: study.phaseCount,
      recordCount: study.recordCount,
      sourceHashes: study.sourceHashes,
      preflight: 'passed; no files written'
    }, null, 2) + '\n');
    return;
  }
  if (mode === '--verify') {
    const recorded = JSON.parse(await readFile(OUTPUT, 'utf8'));
    assert.deepEqual(recorded, study);
    process.stdout.write(`Verified ${study.recordCount} records against current inputs and engine sources.\n`);
    return;
  }

  const serialized = JSON.stringify(study, null, 2) + '\n';
  await writeFile(OUTPUT, serialized, { flag: 'wx' });
  process.stdout.write(`Wrote ${study.recordCount} preflighted records to ${OUTPUT}.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
