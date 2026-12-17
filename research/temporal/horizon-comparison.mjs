import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { comparePlans } from '../../public/engine/analysis.mjs';
import { cloneScene, sampleScene } from '../../public/presets.mjs';
import { buildStudy as buildSeasonalPhaseStudy } from './seasonal-offgrid-sensitivity.mjs';
import { compareHorizonClipped } from './horizon-analysis.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUTPUT = path.join(ROOT, 'research/temporal/horizon-clipping-comparison-v1.json');
const REFERENCE_STEP_MINUTES = 0.25;
const PRODUCTION_STEP_MINUTES = 30;
const CELL_SIZE_METRES = 2;
const SOURCE_PATHS = [
  'public/presets.mjs',
  'public/project.mjs',
  'public/engine/analysis.mjs',
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'research/temporal/daylight-intervals.mjs',
  'research/temporal/horizon-analysis.mjs',
  'research/temporal/seasonal-offgrid-sensitivity.mjs',
  'research/temporal/horizon-comparison.mjs'
];

const finite = value => Array.isArray(value) ? value.every(finite)
  : value && typeof value === 'object'
    ? Object.values(value).every(finite)
    : typeof value !== 'number' || Number.isFinite(value);
const round = value => Number(value.toPrecision(12));

function metrics(result, kind) {
  const zones = kind === 'production' ? result.proposal.zones : result.zones;
  return {
    baselinePersonHours: round(kind === 'production' ? result.baseline.totalPersonHours : result.baselinePersonHours),
    proposalPersonHours: round(kind === 'production' ? result.proposal.totalPersonHours : result.proposalPersonHours),
    avoidedPersonHours: round(kind === 'production' ? result.avoidedPersonHours : result.avoidedPersonHours),
    scheduledDaylightHours: round(zones.reduce((sum, zone) => sum
      + (kind === 'production' ? zone.scheduledHours : zone.scheduledDaylightHours), 0)),
    zones: zones.map(zone => ({
      id: zone.id,
      scheduledDaylightHours: round(kind === 'production' ? zone.scheduledHours : zone.scheduledDaylightHours),
      baselinePersonHours: round(kind === 'production'
        ? result.baseline.zones.find(item => item.id === zone.id).personHours
        : zone.baselinePersonHours),
      proposalPersonHours: round(zone.personHours ?? zone.proposalPersonHours),
      avoidedPersonHours: round(kind === 'production'
        ? result.baseline.zones.find(item => item.id === zone.id).personHours - zone.personHours
        : zone.avoidedPersonHours)
    }))
  };
}

function delta(actual, reference) {
  const refById = new Map(reference.zones.map(zone => [zone.id, zone]));
  return {
    baselinePersonHours: round(actual.baselinePersonHours - reference.baselinePersonHours),
    proposalPersonHours: round(actual.proposalPersonHours - reference.proposalPersonHours),
    avoidedPersonHours: round(actual.avoidedPersonHours - reference.avoidedPersonHours),
    scheduledDaylightHours: round(actual.scheduledDaylightHours - reference.scheduledDaylightHours),
    zones: actual.zones.map(zone => {
      const ref = refById.get(zone.id);
      if (!ref) throw new Error(`Reference row is missing zone ${zone.id}.`);
      return {
        id: zone.id,
        scheduledDaylightHours: round(zone.scheduledDaylightHours - ref.scheduledDaylightHours),
        baselinePersonHours: round(zone.baselinePersonHours - ref.baselinePersonHours),
        proposalPersonHours: round(zone.proposalPersonHours - ref.proposalPersonHours),
        avoidedPersonHours: round(zone.avoidedPersonHours - ref.avoidedPersonHours)
      };
    })
  };
}

function summarize(records, dates) {
  const meanAbs = values => round(values.reduce((sum, value) => sum + Math.abs(value), 0) / values.length);
  const maxAbs = values => round(Math.max(...values.map(Math.abs)));
  return dates.map(date => {
    const cases = records.filter(record => record.date === date);
    const productionExposureErrors = cases.map(record => record.productionDelta.proposalPersonHours);
    const clippedExposureErrors = cases.map(record => record.clippedDelta.proposalPersonHours);
    const productionDaylightErrors = cases.map(record => record.productionDelta.scheduledDaylightHours);
    const clippedDaylightErrors = cases.map(record => record.clippedDelta.scheduledDaylightHours);
    return {
      date,
      recordCount: cases.length,
      productionMeanAbsoluteProposalPersonHourDifference: meanAbs(productionExposureErrors),
      clippedMeanAbsoluteProposalPersonHourDifference: meanAbs(clippedExposureErrors),
      productionMaximumAbsoluteProposalPersonHourDifference: maxAbs(productionExposureErrors),
      clippedMaximumAbsoluteProposalPersonHourDifference: maxAbs(clippedExposureErrors),
      productionMeanAbsoluteDaylightHourDifference: meanAbs(productionDaylightErrors),
      clippedMeanAbsoluteDaylightHourDifference: meanAbs(clippedDaylightErrors),
      productionMaximumAbsoluteDaylightHourDifference: maxAbs(productionDaylightErrors),
      clippedMaximumAbsoluteDaylightHourDifference: maxAbs(clippedDaylightErrors),
      maximumAbsoluteZoneDaylightHourDifference: round(Math.max(...cases.flatMap(record =>
        record.productionDelta.zones.map(zone => Math.abs(zone.scheduledDaylightHours)))))
    };
  });
}

export async function buildStudy() {
  const phaseStudy = await buildSeasonalPhaseStudy();
  const baseScene = cloneScene(sampleScene);
  const records = [];
  for (const phase of phaseStudy.records) {
    const schedules = new Map(phase.schedules.map(zone => [zone.id, zone]));
    const scene = {
      ...baseScene,
      site: { ...baseScene.site, date: phase.date },
      objects: [...baseScene.objects, ...phaseStudy.fixture.addedFacilities.map(object => ({ ...object }))],
      zones: baseScene.zones.map(zone => {
        const schedule = schedules.get(zone.id);
        if (!schedule) throw new Error(`Phase input is missing zone ${zone.id}.`);
        return { ...zone, start: schedule.start, end: schedule.end };
      })
    };
    const production = metrics(comparePlans(scene, {
      stepMinutes: PRODUCTION_STEP_MINUTES,
      cellSize: CELL_SIZE_METRES,
      grid: false
    }), 'production');
    const clipped = metrics(compareHorizonClipped(scene, {
      stepMinutes: PRODUCTION_STEP_MINUTES,
      cellSize: CELL_SIZE_METRES
    }), 'clipped');
    const reference = metrics(compareHorizonClipped(scene, {
      stepMinutes: REFERENCE_STEP_MINUTES,
      cellSize: CELL_SIZE_METRES
    }), 'clipped');
    records.push({
      date: phase.date,
      phaseIndex: phase.phaseIndex,
      schedules: phase.schedules,
      production,
      horizonClipped: clipped,
      reference,
      productionDelta: delta(production, reference),
      clippedDelta: delta(clipped, reference)
    });
  }
  if (records.length !== phaseStudy.recordCount || !finite(records)) {
    throw new Error('Comparison preflight failed: phase count or finite metrics are invalid.');
  }
  const sourceHashes = {};
  for (const relativePath of SOURCE_PATHS) {
    sourceHashes[relativePath] = createHash('sha256')
      .update(await readFile(path.join(ROOT, relativePath))).digest('hex');
  }
  const study = {
    title: 'Model-horizon clipping versus production daylight bin classification',
    inputPaths: ['public/presets.mjs', 'research/temporal/seasonal-offgrid-sensitivity.mjs'],
    outputPath: path.relative(ROOT, OUTPUT).replaceAll(path.sep, '/'),
    sourceHashes,
    method: {
      production: 'Existing comparePlans 30-minute midpoint sampling; each zone interval is sunlit only when its midpoint has sunPosition.up > 0.',
      alternative: 'Research-only model-horizon intervals from daylightIntervals; intersect those with the same 30-minute bins before sampling shade geometry.',
      reference: 'Horizon-clipped 0.25-minute midpoint integration, a numerical comparison point rather than truth.',
      heldFixed: 'One fair-sail layout optimized once for June, the three activity assumptions, 2-metre spatial lattice, and tree transmission values.',
      daylightEvents: 'A 1-minute sign-change scan and bisection bracket no wider than 0.01 seconds, within |latitude| <= 60. It is not measured sunrise/sunset or a universal no-missed-event guarantee.',
      scopeLimit: 'Forty-eight balanced designed phase/date cases on one fictional Shanghai courtyard. No claim about real-world exposure accuracy, annual use, comfort, health, or engineering.'
    },
    recordCount: records.length,
    records,
    summaries: summarize(records, phaseStudy.summaries.map(summary => summary.date))
  };
  const keys = new Set(records.map(record => `${record.date}:${record.phaseIndex}`));
  if (keys.size !== phaseStudy.recordCount || study.summaries.some(summary => summary.recordCount !== 12)) {
    throw new Error('Comparison preflight failed: duplicate or incomplete date/phase records.');
  }
  return study;
}

async function main(args) {
  const mode = args[0] ?? 'write';
  if (!['write', '--preflight', '--verify'].includes(mode) || args.length > (mode === '--verify' ? 2 : 1)) {
    throw new Error('Usage: node horizon-comparison.mjs [--preflight | --verify <output.json>]');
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
      recordCount: study.recordCount,
      summaries: study.summaries,
      preflight: 'passed; no files written'
    }, null, 2) + '\n');
    return;
  }
  if (mode === '--verify') {
    const saved = JSON.parse(await readFile(OUTPUT, 'utf8'));
    assert.deepEqual(saved, study);
    process.stdout.write(`Verified ${study.recordCount} horizon-clipping cases against current inputs and sources.\n`);
    return;
  }
  await writeFile(OUTPUT, JSON.stringify(study, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(`Wrote ${study.recordCount} preflighted records to ${OUTPUT}.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
