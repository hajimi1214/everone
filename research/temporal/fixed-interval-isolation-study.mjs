import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isolateIdealModelUpStationaryPoints } from './fixed-interval-isolation.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUTPUT = path.join(ROOT, 'research/temporal/fixed-interval-isolation-study-v1.json');
const LATITUDES = [-90, -89.999, -66.55, -60, -31.23, 0, 31.23, 60, 66.547928, 66.5479281745937, 89.999, 90];
const DATES = ['2026-03-20', '2026-06-21', '2026-09-22', '2026-12-21'];
const SITE_CLOCKS = [
  { longitude: 0, utcOffset: 0 },
  { longitude: -1, utcOffset: 12 },
  { longitude: 180, utcOffset: -14 },
  { longitude: 121.47, utcOffset: 8 }
];
const TOLERANCE_SECONDS = 0.01;
const MAX_INTERVAL_NODES = 100_000;
const MAX_ROOT_EVALUATIONS = 10_000;
const SOURCE_PATHS = [
  'public/engine/solar.mjs',
  'research/temporal/fixed-interval-trig.mjs',
  'research/temporal/fixed-interval-isolation.mjs',
  'research/temporal/fixed-interval-isolation-study.mjs'
];

const finite = value => Array.isArray(value) ? value.every(finite)
  : value && typeof value === 'object'
    ? Object.values(value).every(finite)
    : typeof value !== 'number' || Number.isFinite(value);
const round = value => Number(value.toPrecision(12));

function summarize(records) {
  const nodes = records.map(record => record.diagnostics.intervalNodesVisited);
  const rootEvaluations = records.map(record => record.diagnostics.rootEvaluations);
  return {
    scenarioCount: records.length,
    statusCounts: Object.fromEntries([...new Set(records.map(record => record.status))]
      .map(status => [status, records.filter(record => record.status === status).length])),
    totalStationaryRoots: records.reduce((sum, record) => sum + record.roots.length, 0),
    unresolvedWindowCount: records.reduce((sum, record) => sum + record.unresolvedWindows.length, 0),
    maximumIntervalNodes: Math.max(...nodes),
    meanIntervalNodes: round(nodes.reduce((sum, value) => sum + value, 0) / nodes.length),
    maximumRootEvaluations: Math.max(...rootEvaluations),
    meanRootEvaluations: round(rootEvaluations.reduce((sum, value) => sum + value, 0) / rootEvaluations.length)
  };
}

function validateStudy(study) {
  const expectedCount = LATITUDES.length * DATES.length * SITE_CLOCKS.length;
  if (study.recordCount !== expectedCount || study.records?.length !== expectedCount || !finite(study)) {
    throw new Error(`Matrix preflight failed: expected ${expectedCount} finite records.`);
  }
  const keys = new Set();
  for (const [index, record] of study.records.entries()) {
    const key = `${record.date}|${record.latitude}|${record.longitude}|${record.utcOffset}`;
    if (keys.has(key) || !DATES.includes(record.date) || !LATITUDES.includes(record.latitude)
      || !SITE_CLOCKS.some(clock => clock.longitude === record.longitude && clock.utcOffset === record.utcOffset)) {
      throw new Error(`Invalid or duplicate matrix row ${index}: ${key}`);
    }
    keys.add(key);
    if (record.status !== 'isolated' || record.complete !== true || record.unresolvedWindows.length !== 0) {
      throw new Error(`Stationary isolation did not close for ${key}: ${record.status}`);
    }
    if (record.roots.some(root => !Number.isFinite(root.hour) || root.lower > root.hour || root.hour > root.upper
      || (root.upper - root.lower) * 3600 > study.method.toleranceSeconds + 1e-9
      || root.lowerSign === 0 || root.upperSign === 0 || root.lowerSign === root.upperSign
      || ![-1, 1].includes(root.curvatureSign))) {
      throw new Error(`Invalid certified ideal-model root bracket for ${key}`);
    }
  }
  if (keys.size !== expectedCount) throw new Error('Matrix preflight found missing date/latitude/clock combinations.');
  const summary = summarize(study.records);
  assert.deepEqual(study.summary, summary, 'Stored summary does not match the complete record matrix.');
}

export async function buildStudy() {
  const records = [];
  for (const latitude of LATITUDES) {
    for (const date of DATES) {
      for (const { longitude, utcOffset } of SITE_CLOCKS) {
        const site = { latitude, date, longitude, utcOffset };
        const result = isolateIdealModelUpStationaryPoints(site, {
          toleranceSeconds: TOLERANCE_SECONDS,
          maxNodes: MAX_INTERVAL_NODES,
          maxRootEvaluations: MAX_ROOT_EVALUATIONS
        });
        records.push({
          latitude,
          date,
          longitude,
          utcOffset,
          status: result.status,
          complete: result.complete,
          roots: result.roots,
          unresolvedWindows: result.unresolvedWindows,
          diagnostics: result.diagnostics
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
    title: 'Outward-rounded stationary-root isolation for the ideal real solar-up equation',
    outputPath: path.relative(ROOT, OUTPUT).replaceAll(path.sep, '/'),
    sourceHashes,
    method: {
      reference: 'The exact real-valued equation using the repository formula, exact decimal coefficients, true pi enclosure, and exact binary-rational site inputs. It is not the IEEE-754 Math.sin/cos implementation in solar.mjs.',
      matrix: {
        latitudes: LATITUDES,
        dates: DATES,
        longitudeUtcOffsetPairs: SITE_CLOCKS
      },
      intervalArithmetic: '192-bit fixed-point BigInt intervals with directed floor/ceil; Machin arctangent pi enclosure; range-aware sine/cosine extrema and Taylor remainder bounds.',
      rootCriterion: 'An interval F-prime sign excluding zero has no stationary root. An interval F-double-prime sign excluding zero proves monotonicity; strict opposite derivative signs are bisected into a unique root bracket. Grazing or budget-limited intervals remain unresolved.',
      toleranceSeconds: TOLERANCE_SECONDS,
      maxIntervalNodes: MAX_INTERVAL_NODES,
      maxRootEvaluations: MAX_ROOT_EVALUATIONS,
      assuranceLimit: 'This certifies only the specified ideal real reference under the interval implementation assumptions. It does not certify solar.mjs floating execution, product exposure metrics, measured sunrise/sunset, or physical accuracy.'
    },
    recordCount: records.length,
    summary: summarize(records),
    records
  };
  validateStudy(study);
  return study;
}

async function main(args) {
  const mode = args[0] ?? 'write';
  if (!['write', '--preflight', '--verify'].includes(mode) || args.length > (mode === '--verify' ? 2 : 1)) {
    throw new Error('Usage: node fixed-interval-isolation-study.mjs [--preflight | --verify <output.json>]');
  }
  if (mode === '--verify' && path.resolve(ROOT, args[1] ?? '') !== OUTPUT) {
    throw new Error(`Verification requires the recorded output: ${OUTPUT}`);
  }
  if (mode === 'write' && existsSync(OUTPUT)) throw new Error(`Output exists; refusing overwrite: ${OUTPUT}`);
  if (mode === '--verify' && !existsSync(OUTPUT)) throw new Error(`Verification output does not exist: ${OUTPUT}`);

  const study = await buildStudy();
  if (mode === '--preflight') {
    process.stdout.write(JSON.stringify({
      inputPaths: SOURCE_PATHS,
      outputPath: study.outputPath,
      recordCount: study.recordCount,
      summary: study.summary,
      sourceHashes: study.sourceHashes,
      preflight: 'passed; no files written'
    }, null, 2) + '\n');
    return;
  }
  if (mode === '--verify') {
    const saved = JSON.parse(await readFile(OUTPUT, 'utf8'));
    assert.deepEqual(saved, study);
    process.stdout.write(`Verified ${study.recordCount} interval-isolation records against current sources.\n`);
    return;
  }
  await writeFile(OUTPUT, JSON.stringify(study, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(`Wrote ${study.recordCount} preflighted records to ${OUTPUT}.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
