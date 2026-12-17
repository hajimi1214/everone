import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { analyzePlan } from '../../public/engine/analysis.mjs';
import { cloneScene, sampleScene } from '../../public/presets.mjs';
import { validateProject } from '../../public/project.mjs';
import { isolateIdealModelUpStationaryPoints } from './fixed-interval-isolation.mjs';
import { boundModelSunUp, boundModelSunUpTaylor } from './fixed-interval-trig.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUTPUT = path.join(ROOT, 'research/temporal/polar-midpoint-sampling-v1.json');
const SITE = { latitude: 66.503, longitude: 25.73, utcOffset: 2, date: '2026-12-21' };
const STEP_MINUTES = 30;
const CELL_SIZE_METRES = 2;
const EVENT_TOLERANCE_SECONDS = 0.01;
const SCHEDULES = [
  { start: 11, end: 14 },
  { start: 11.5, end: 12.5 },
  { start: 11.5, end: 13.5 },
  { start: 12, end: 13 },
  { start: 11.5, end: 12 }
];
const SOURCE_PATHS = [
  'public/presets.mjs',
  'public/project.mjs',
  'public/engine/analysis.mjs',
  'public/engine/solar.mjs',
  'research/temporal/fixed-interval-isolation.mjs',
  'research/temporal/fixed-interval-trig.mjs',
  'research/temporal/polar-midpoint-sampling-study.mjs'
];

function sceneForSchedule(schedule) {
  const scene = cloneScene(sampleScene);
  scene.site = { ...SITE };
  scene.objects = [];
  scene.zones = [{
    ...scene.zones[0],
    id: 'polar-activity',
    label: '试验活动区',
    x: 24,
    z: 17,
    width: 4,
    depth: 4,
    people: 20,
    ...schedule
  }];
  const issues = validateProject(scene);
  if (issues.length > 0) throw new Error(issues.map(issue => `${issue.path}: ${issue.message}`).join('\n'));
  return scene;
}

function sign(bound) {
  if (bound.sign === 'positive') return 1;
  if (bound.sign === 'negative') return -1;
  return 0;
}

function locateHorizonCrossing(site, lower, upper, lowerSign) {
  let low = lower;
  let high = upper;
  let lowValueSign = lowerSign;
  const initialUpperSign = sign(boundModelSunUp(site, high));
  if (lowValueSign === 0 || initialUpperSign === 0 || lowValueSign === initialUpperSign) {
    throw new Error(`Horizon crossing is not bracketed by strict signs: ${low}..${high}`);
  }
  let evaluations = 0;
  while ((high - low) * 3600 > EVENT_TOLERANCE_SECONDS && evaluations < 256) {
    const midpoint = low + (high - low) / 2;
    const midpointSign = sign(boundModelSunUp(site, midpoint));
    evaluations += 1;
    if (midpointSign === 0) {
      throw new Error(`Fixed-point horizon sign remained undecided before the bracket tolerance: ${low}..${high}`);
    }
    if (midpointSign === lowValueSign) {
      low = midpoint;
    } else {
      high = midpoint;
    }
  }
  if ((high - low) * 3600 > EVENT_TOLERANCE_SECONDS) {
    throw new Error(`Horizon root refinement exceeded its evaluation budget: ${low}..${high}`);
  }
  return {
    lower: low,
    upper: high,
    hour: low + (high - low) / 2,
    lowerSign: lowValueSign,
    upperSign: initialUpperSign,
    evaluations
  };
}

function modelDaylightIntervals(site) {
  const start = 6;
  const end = 20;
  const isolated = isolateIdealModelUpStationaryPoints(site, {
    start,
    end,
    toleranceSeconds: 0.0001
  });
  if (isolated.status !== 'isolated' || isolated.complete !== true || isolated.unresolvedWindows.length !== 0) {
    throw new Error(`Ideal-model stationary isolation did not close: ${isolated.status}`);
  }
  const extrema = isolated.roots.map(root => ({
    hour: root.hour,
    sign: sign(boundModelSunUpTaylor(site, root.lower, root.upper)),
    curvatureSign: root.curvatureSign,
    root
  }));
  if (extrema.some(extremum => extremum.sign === 0)) {
    throw new Error('An isolated solar-up extremum still has an undecided Taylor height.');
  }
  const cuts = [
    { hour: start, sign: sign(boundModelSunUp(site, start)), kind: 'window-start' },
    ...extrema.map(extremum => ({ ...extremum, kind: 'stationary-point' })),
    { hour: end, sign: sign(boundModelSunUp(site, end)), kind: 'window-end' }
  ].sort((left, right) => left.hour - right.hour);
  if (cuts.some(cut => cut.sign === 0)) throw new Error('A model-up cut point is undecided.');

  const events = [];
  for (let index = 1; index < cuts.length; index += 1) {
    const left = cuts[index - 1];
    const right = cuts[index];
    if (left.sign === right.sign) continue;
    const root = locateHorizonCrossing(site, left.hour, right.hour, left.sign);
    events.push({
      ...root,
      direction: left.sign < right.sign ? 'rise' : 'set'
    });
  }
  let daylightStart = cuts[0].sign > 0 ? start : null;
  const intervals = [];
  for (const event of events) {
    if (event.direction === 'rise') daylightStart = event.hour;
    else if (daylightStart !== null) {
      intervals.push({ start: daylightStart, end: event.hour });
      daylightStart = null;
    }
  }
  if (daylightStart !== null) intervals.push({ start: daylightStart, end });
  return {
    intervals,
    events,
    stationaryRoots: isolated.roots,
    diagnostics: isolated.diagnostics
  };
}

function productionIntervals(start, end) {
  const stepHours = STEP_MINUTES / 60;
  const intervals = [];
  let index = Math.floor((start - 6) / stepHours);
  while (true) {
    const binStart = 6 + index * stepHours;
    const from = Math.max(start, binStart);
    const to = Math.min(end, binStart + stepHours);
    if (to - from > 1e-10) intervals.push({ from, to, midpoint: (from + to) / 2 });
    if (binStart + stepHours >= end - 1e-10) break;
    index += 1;
  }
  return intervals;
}

function clippedOpenZoneHours(schedule, daylight) {
  let total = 0;
  const intervals = [];
  const stepHours = STEP_MINUTES / 60;
  const binCount = Math.ceil((20 - 6) / stepHours);
  for (const part of daylight.intervals) {
    for (let index = 0; index < binCount; index += 1) {
      const from = Math.max(6, schedule.start, part.start, 6 + index * stepHours);
      const to = Math.min(20, schedule.end, part.end, 6 + (index + 1) * stepHours);
      if (to - from <= 1e-10) continue;
      const midpoint = (from + to) / 2;
      if (sign(boundModelSunUp(SITE, midpoint)) !== 1) {
        throw new Error(`Horizon-clipped slot midpoint was not sunlit: ${midpoint}`);
      }
      intervals.push({ from, to, midpoint, duration: to - from });
      total += to - from;
    }
  }
  return { hours: total, intervals };
}

function round(value) {
  return Number(value.toPrecision(12));
}

export async function buildStudy() {
  const daylight = modelDaylightIntervals(SITE);
  const records = SCHEDULES.map(schedule => {
    const scene = sceneForSchedule(schedule);
    const production = analyzePlan(scene, {
      stepMinutes: STEP_MINUTES,
      cellSize: CELL_SIZE_METRES,
      grid: false
    }).zones[0];
    const reference = clippedOpenZoneHours(schedule, daylight);
    const productionSamples = productionIntervals(schedule.start, schedule.end).map(interval => ({
      midpoint: interval.midpoint,
      sunUp: boundModelSunUp(SITE, interval.midpoint).sign === 'positive'
    }));
    return {
      schedule,
      people: scene.zones[0].people,
      production: {
        scheduledHours: round(production.scheduledHours),
        exposureHours: round(production.exposureHours),
        personHours: round(production.personHours),
        shadeFraction: round(production.shadeFraction),
        sampleMidpoints: productionSamples
      },
      horizonClippedModel: {
        scheduledDaylightHours: round(reference.hours),
        exposureHours: round(reference.hours),
        personHours: round(reference.hours * scene.zones[0].people),
        slotIntervals: reference.intervals
      },
      delta: {
        scheduledDaylightHours: round(production.scheduledHours - reference.hours),
        exposureHours: round(production.exposureHours - reference.hours),
        personHours: round(production.personHours - reference.hours * scene.zones[0].people)
      }
    };
  });
  const sourceHashes = {};
  for (const relativePath of SOURCE_PATHS) {
    sourceHashes[relativePath] = createHash('sha256')
      .update(await readFile(path.join(ROOT, relativePath))).digest('hex');
  }
  const study = {
    title: 'Midpoint daylight classification near a polar winter solstice',
    inputPaths: ['public/presets.mjs', 'research/temporal/polar-midpoint-sampling-study.mjs'],
    outputPath: path.relative(ROOT, OUTPUT).replaceAll(path.sep, '/'),
    sourceHashes,
    method: {
      site: SITE,
      scheduleMatrix: SCHEDULES,
      populationAssumption: 20,
      production: 'public/engine/analysis.mjs with 30-minute midpoint bins and a 2-metre zone lattice.',
      reference: 'Fixed-point ideal-equation stationary-root isolation on local 06:00–20:00, followed by strict-sign horizon-root bisection to <=0.01 seconds. The same 30-minute bins are intersected with the daylight interval; in an empty zone, direct-sun exposure equals the clipped daylight duration.',
      exposureLimit: 'No facilities or individual paths. This isolates daylight time weighting only; it does not estimate measured sunrise, thermal comfort, UV, health or whether winter sun should be shaded.',
      scopeLimit: 'One representative high-latitude site/date and five editable occupancy windows. The interval method is a research reference for the ideal real equation, not product-engine execution or a universal event proof.'
    },
    daylight,
    recordCount: records.length,
    records
  };
  validateStudy(study);
  return study;
}

function validateStudy(study) {
  if (study.recordCount !== SCHEDULES.length || study.records?.length !== SCHEDULES.length
    || study.daylight.events.length !== 2 || study.daylight.intervals.length !== 1) {
    throw new Error(`Study preflight failed: expected ${SCHEDULES.length} schedules and one clipped daylight interval.`);
  }
  const keys = new Set();
  for (const record of study.records) {
    const key = `${record.schedule.start}|${record.schedule.end}`;
    if (keys.has(key) || !SCHEDULES.some(schedule => schedule.start === record.schedule.start
      && schedule.end === record.schedule.end)) {
      throw new Error(`Unexpected or duplicate schedule row: ${key}`);
    }
    keys.add(key);
    for (const values of [record.production, record.horizonClippedModel, record.delta]) {
      if (Object.values(values).some(value => typeof value === 'number' && !Number.isFinite(value))) {
        throw new Error(`Non-finite study value in schedule ${key}.`);
      }
    }
    if (record.production.personHours !== round(record.production.exposureHours * record.people)
      || record.horizonClippedModel.personHours !== round(record.horizonClippedModel.exposureHours * record.people)
      || record.production.exposureHours > record.production.scheduledHours + 1e-10) {
      throw new Error(`Person-hour reconciliation failed for schedule ${key}.`);
    }
  }
  if (keys.size !== SCHEDULES.length) throw new Error('Study matrix is incomplete.');
}

async function main(args) {
  const mode = args[0] ?? 'write';
  if (!['write', '--preflight', '--verify'].includes(mode) || args.length > (mode === '--verify' ? 2 : 1)) {
    throw new Error('Usage: node polar-midpoint-sampling-study.mjs [--preflight | --verify <output.json>]');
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
      daylight: study.daylight,
      records: study.records.map(record => ({
        schedule: record.schedule,
        productionPersonHours: record.production.personHours,
        referencePersonHours: record.horizonClippedModel.personHours,
        deltaPersonHours: record.delta.personHours
      })),
      sourceHashes: study.sourceHashes,
      preflight: 'passed; no files written'
    }, null, 2) + '\n');
    return;
  }
  if (mode === '--verify') {
    const saved = JSON.parse(await readFile(OUTPUT, 'utf8'));
    assert.deepEqual(saved, study);
    process.stdout.write(`Verified ${study.recordCount} polar daylight-window records against current sources.\n`);
    return;
  }
  await writeFile(OUTPUT, JSON.stringify(study, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(`Wrote ${study.recordCount} preflighted polar daylight-window records to ${OUTPUT}.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
