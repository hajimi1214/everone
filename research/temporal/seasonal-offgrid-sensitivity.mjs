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
const OUTPUT = path.join(ROOT, 'research/temporal/seasonal-offgrid-sensitivity-v1.json');
const DATES = ['2026-03-21', '2026-06-21', '2026-09-21', '2026-12-21'];
const PHASE_COUNT = 12;
const OFFSET_MINUTES = Array.from({ length: PHASE_COUNT }, (_, index) => index * 2.5);
const PHASE_STEPS = [30, 0.25];
const CELL_SIZE_METRES = 2;
const SOURCE_PATHS = [
  'public/presets.mjs',
  'public/project.mjs',
  'public/engine/analysis.mjs',
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'research/temporal/seasonal-offgrid-sensitivity.mjs'
];

const finite = value => Array.isArray(value) ? value.every(finite)
  : value && typeof value === 'object'
    ? Object.values(value).every(finite)
    : typeof value !== 'number' || Number.isFinite(value);
const round = value => Number(value.toPrecision(12));
const phaseSlot = (phaseIndex, zoneIndex) => [
  phaseIndex,
  (phaseIndex * 5 + 1) % PHASE_COUNT,
  (phaseIndex * 7 + 3) % PHASE_COUNT
][zoneIndex];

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
      scheduledDaylightHours: round(proposal.scheduledHours)
    };
  });
  return {
    baselinePersonHours: round(comparison.baseline.totalPersonHours),
    proposalPersonHours: round(comparison.proposal.totalPersonHours),
    avoidedPersonHours: round(comparison.baseline.totalPersonHours - comparison.proposal.totalPersonHours),
    zones
  };
}

function topGroups(metrics) {
  const maximum = Math.max(...metrics.zones.map(zone => zone.avoidedPersonHours));
  return metrics.zones.filter(zone => Math.abs(zone.avoidedPersonHours - maximum) <= 1e-10)
    .map(zone => zone.id).sort();
}

function difference(coarse, reference) {
  const referenceById = new Map(reference.zones.map(zone => [zone.id, zone]));
  return {
    baselinePersonHours: round(coarse.baselinePersonHours - reference.baselinePersonHours),
    proposalPersonHours: round(coarse.proposalPersonHours - reference.proposalPersonHours),
    avoidedPersonHours: round(coarse.avoidedPersonHours - reference.avoidedPersonHours),
    zones: coarse.zones.map(zone => {
      const fine = referenceById.get(zone.id);
      if (!fine) throw new Error(`Reference result is missing zone ${zone.id}.`);
      return {
        id: zone.id,
        baselinePersonHours: round(zone.baselinePersonHours - fine.baselinePersonHours),
        proposalPersonHours: round(zone.proposalPersonHours - fine.proposalPersonHours),
        avoidedPersonHours: round(zone.avoidedPersonHours - fine.avoidedPersonHours),
        scheduledDaylightHours: round(zone.scheduledDaylightHours - fine.scheduledDaylightHours)
      };
    })
  };
}

function summarize(records, dates) {
  const meanAbs = values => round(values.reduce((sum, value) => sum + Math.abs(value), 0) / values.length);
  return dates.map(date => {
    const cases = records.filter(record => record.date === date);
    const proposalErrors = cases.map(record => record.difference.proposalPersonHours);
    const avoidedErrors = cases.map(record => record.difference.avoidedPersonHours);
    const zoneProposalErrors = cases.flatMap(record => record.difference.zones.map(zone => zone.proposalPersonHours));
    const daylightHours = cases.map(record => record.reference.zones.reduce((sum, zone) => sum + zone.scheduledDaylightHours, 0));
    const daylightDifferences = cases.flatMap(record => record.difference.zones.map(zone => zone.scheduledDaylightHours));
    return {
      date,
      recordCount: cases.length,
      meanAbsoluteProposalPersonHourDifference: meanAbs(proposalErrors),
      maximumAbsoluteProposalPersonHourDifference: round(Math.max(...proposalErrors.map(Math.abs))),
      signedProposalPersonHourDifferenceRange: [round(Math.min(...proposalErrors)), round(Math.max(...proposalErrors))],
      meanAbsoluteAvoidedPersonHourDifference: meanAbs(avoidedErrors),
      maximumAbsoluteAvoidedPersonHourDifference: round(Math.max(...avoidedErrors.map(Math.abs))),
      maximumAbsoluteZoneProposalPersonHourDifference: round(Math.max(...zoneProposalErrors.map(Math.abs))),
      modeledOccupiedDaylightHoursRange: [round(Math.min(...daylightHours)), round(Math.max(...daylightHours))],
      maximumAbsoluteZoneDaylightHourDifference: round(Math.max(...daylightDifferences.map(Math.abs))),
      topBenefitGroupMismatchCount: cases.filter(record =>
        JSON.stringify(topGroups(record.coarse)) !== JSON.stringify(topGroups(record.reference))).length
    };
  });
}

function validateRecords(records, fixture) {
  if (records.length !== DATES.length * PHASE_COUNT || !finite(records)) {
    throw new Error('Record preflight failed: expected 48 finite records.');
  }
  const keys = new Set();
  for (const record of records) {
    const key = `${record.date}:${record.phaseIndex}`;
    if (!DATES.includes(record.date) || !Number.isInteger(record.phaseIndex)
      || record.phaseIndex < 0 || record.phaseIndex >= PHASE_COUNT || keys.has(key)
      || record.coarse.zones.length !== fixture.zones.length
      || record.reference.zones.length !== fixture.zones.length
      || record.difference.zones.length !== fixture.zones.length) {
      throw new Error(`Record preflight failed for ${key}.`);
    }
    keys.add(key);
    const zoneOffsets = record.scheduleOffsetsMinutes;
    if (zoneOffsets.length !== fixture.zones.length
      || zoneOffsets.some((offset, zoneIndex) => offset.id !== fixture.zones[zoneIndex].id
        || offset.offsetMinutes !== OFFSET_MINUTES[phaseSlot(record.phaseIndex, zoneIndex)])) {
      throw new Error(`Balanced phase assignment failed for ${key}.`);
    }
    for (const zone of fixture.zones) {
      const coarse = record.coarse.zones.find(item => item.id === zone.id);
      const reference = record.reference.zones.find(item => item.id === zone.id);
      const delta = record.difference.zones.find(item => item.id === zone.id);
      if (!coarse || !reference || !delta
        || Math.abs(delta.scheduledDaylightHours - (coarse.scheduledDaylightHours - reference.scheduledDaylightHours)) > 1e-9
        || Math.abs(delta.proposalPersonHours - (coarse.proposalPersonHours - reference.proposalPersonHours)) > 1e-9) {
        throw new Error(`Zone metric preflight failed for ${key}:${zone.id}.`);
      }
    }
    if (Math.abs(record.difference.proposalPersonHours
      - (record.coarse.proposalPersonHours - record.reference.proposalPersonHours)) > 1e-9
      || Math.abs(record.difference.avoidedPersonHours
        - (record.coarse.avoidedPersonHours - record.reference.avoidedPersonHours)) > 1e-9) {
      throw new Error(`Aggregate metric preflight failed for ${key}.`);
    }
  }
  if (keys.size !== DATES.length * PHASE_COUNT) throw new Error('Date/phase pairs are incomplete.');
  for (const date of DATES) {
    const dateRecords = records.filter(record => record.date === date);
    for (let zoneIndex = 0; zoneIndex < fixture.zones.length; zoneIndex += 1) {
      const offsets = dateRecords.map(record => record.scheduleOffsetsMinutes[zoneIndex].offsetMinutes);
      if (new Set(offsets).size !== OFFSET_MINUTES.length || OFFSET_MINUTES.some(offset => !offsets.includes(offset))) {
        throw new Error(`Zone offsets are not balanced for ${date}:${fixture.zones[zoneIndex].id}.`);
      }
    }
  }
}

export async function buildStudy() {
  const source = cloneScene(sampleScene);
  const sourceIssues = validateProject(source);
  if (sourceIssues.length) throw new Error(`Sample scene failed validation: ${sourceIssues[0].message}`);
  const optimized = optimizePlan(source, { count: 1, kind: 'sail', objective: 'fair' });
  if (!optimized.objects || optimized.objects.filter(object => object.added).length !== 1) {
    throw new Error('Fixture preflight expected exactly one fair-objective sail.');
  }
  const fixture = { ...source, objects: optimized.objects.map(object => ({ ...object })) };
  const durations = new Map(source.zones.map(zone => [zone.id, zone.end - zone.start]));
  const cases = [];
  for (const date of DATES) {
    for (let phaseIndex = 0; phaseIndex < PHASE_COUNT; phaseIndex += 1) {
      const scene = {
        ...fixture,
        site: { ...fixture.site, date },
        zones: fixture.zones.map((zone, zoneIndex) => {
          const offsetMinutes = OFFSET_MINUTES[phaseSlot(phaseIndex, zoneIndex)];
          const offsetHours = offsetMinutes / 60;
          return { ...zone, start: zone.start + offsetHours, end: zone.end + offsetHours };
        })
      };
      const issues = validateProject(scene);
      if (issues.length) throw new Error(`Scene preflight failed for ${date} phase ${phaseIndex}: ${issues[0].message}`);
      if (scene.zones.some(zone => Math.abs((zone.end - zone.start) - durations.get(zone.id)) > 1e-10)) {
        throw new Error(`Schedule duration changed for ${date} phase ${phaseIndex}.`);
      }
      cases.push({ date, phaseIndex, scene });
    }
  }
  if (cases.length !== DATES.length * PHASE_COUNT) throw new Error('Expected 48 validated date/phase cases.');

  const records = [];
  for (const { date, phaseIndex, scene } of cases) {
    const coarse = extractMetrics(comparePlans(scene, { stepMinutes: PHASE_STEPS[0], cellSize: CELL_SIZE_METRES, grid: false }));
    const reference = extractMetrics(comparePlans(scene, { stepMinutes: PHASE_STEPS[1], cellSize: CELL_SIZE_METRES, grid: false }));
    records.push({
      date,
      phaseIndex,
      scheduleOffsetsMinutes: scene.zones.map((zone, zoneIndex) => ({ id: zone.id, offsetMinutes: OFFSET_MINUTES[phaseSlot(phaseIndex, zoneIndex)] })),
      schedules: scene.zones.map(zone => ({ id: zone.id, start: round(zone.start), end: round(zone.end) })),
      coarse,
      reference,
      difference: difference(coarse, reference)
    });
  }
  const sourceHashes = {};
  for (const relativePath of SOURCE_PATHS) {
    sourceHashes[relativePath] = createHash('sha256')
      .update(await readFile(path.join(ROOT, relativePath))).digest('hex');
  }
  const study = {
    title: 'Seasonal geometry and staggered activity-window phase sensitivity',
    inputPaths: ['public/presets.mjs'],
    outputPath: path.relative(ROOT, OUTPUT).replaceAll(path.sep, '/'),
    sourceHashes,
    method: {
      dates: DATES,
      fixedLayout: 'One fair-objective sail layout optimized once on the June default scene, then held fixed on all dates.',
      phaseDesign: 'Twelve deterministic staggered patterns. Each zone receives every 2.5-minute offset from 0 to 27.5 once per date; multipliers 1, 5 and 7 permute the phase slots. This is balanced and designed, not random or a full factorial.',
      temporalStepsMinutes: PHASE_STEPS,
      reference: 'The 0.25-minute midpoint run is a finer numerical comparison point only, not truth or a time-error bound.',
      daylightDuration: 'Midpoint daylight classification can change occupied-daylight duration near sunrise or sunset. These differences are retained and reported, not rejected as inequivalent windows.',
      spatialBasis: `${CELL_SIZE_METRES}-metre area-weighted zone samples are fixed across runs; spatial error is not measured.`,
      treeState: 'The sample scene transmission values are held constant; no seasonal foliage model is applied.',
      scopeLimit: 'Four dates and 48 staggered schedules on one fictional Shanghai courtyard with fixed geometry and assumed counts. No measured use, independent random sample, annual performance, comfort, health, or engineering inference.'
    },
    fixture: {
      sceneId: source.id,
      latitude: source.site.latitude,
      longitude: source.site.longitude,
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
    phaseCount: PHASE_COUNT,
    recordCount: records.length,
    records,
    summaries: summarize(records, DATES)
  };
  validateRecords(records, study.fixture);
  if (study.summaries.some(summary => summary.recordCount !== PHASE_COUNT) || !finite(study)) {
    throw new Error('Study summary preflight failed.');
  }
  return study;
}

async function main(args) {
  const mode = args[0] ?? 'write';
  if (!['write', '--preflight', '--verify'].includes(mode) || args.length > (mode === '--verify' ? 2 : 1)) {
    throw new Error('Usage: node seasonal-offgrid-sensitivity.mjs [--preflight | --verify <output.json>]');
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
      summaries: study.summaries,
      preflight: 'passed; no files written'
    }, null, 2) + '\n');
    return;
  }
  if (mode === '--verify') {
    const recorded = JSON.parse(await readFile(OUTPUT, 'utf8'));
    assert.deepEqual(recorded, study);
    process.stdout.write(`Verified ${study.recordCount} seasonal phase records against current sources.\n`);
    return;
  }
  await writeFile(OUTPUT, JSON.stringify(study, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(`Wrote ${study.recordCount} preflighted records to ${OUTPUT}.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
