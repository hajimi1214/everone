import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isolateIdealModelUpStationaryPoints } from './fixed-interval-isolation.mjs';
import { boundModelSunUpTaylor } from './fixed-interval-trig.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUTPUT = path.join(ROOT, 'research/temporal/fixed-interval-polar-transition-study-v3.json');
const MINIMUM_MAGNITUDE = 60;
const MAXIMUM_MAGNITUDE = 80;
const TOLERANCE_SECONDS = 0.000001;
const CONFIGURATIONS = [
  { label: 'northern-summer-minimum-utc0', date: '2026-06-21', hemisphere: 1, curvatureSign: 1, longitude: 0, utcOffset: 0 },
  { label: 'southern-winter-maximum-utc0', date: '2026-06-21', hemisphere: -1, curvatureSign: -1, longitude: 0, utcOffset: 0 },
  { label: 'southern-summer-minimum-utc0', date: '2026-12-21', hemisphere: -1, curvatureSign: 1, longitude: 0, utcOffset: 0 },
  { label: 'northern-winter-maximum-utc0', date: '2026-12-21', hemisphere: 1, curvatureSign: -1, longitude: 0, utcOffset: 0 },
  { label: 'northern-summer-minimum-utc12', date: '2026-06-21', hemisphere: 1, curvatureSign: 1, longitude: -1, utcOffset: 12 },
  { label: 'southern-winter-maximum-utc12', date: '2026-06-21', hemisphere: -1, curvatureSign: -1, longitude: -1, utcOffset: 12 },
  { label: 'southern-summer-minimum-utc12', date: '2026-12-21', hemisphere: -1, curvatureSign: 1, longitude: -1, utcOffset: 12 },
  { label: 'northern-winter-maximum-utc12', date: '2026-12-21', hemisphere: 1, curvatureSign: -1, longitude: -1, utcOffset: 12 }
];
const SOURCE_PATHS = [
  'research/temporal/fixed-interval-isolation.mjs',
  'research/temporal/fixed-interval-trig.mjs',
  'research/temporal/fixed-interval-polar-transition-study.mjs'
];

function bitsOf(value) {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setFloat64(0, value, false);
  return view.getBigUint64(0, false);
}

function valueOf(bits) {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setBigUint64(0, bits, false);
  return view.getFloat64(0, false);
}

function classify(configuration, magnitude) {
  const site = {
    latitude: configuration.hemisphere * magnitude,
    longitude: configuration.longitude,
    utcOffset: configuration.utcOffset,
    date: configuration.date
  };
  const isolated = isolateIdealModelUpStationaryPoints(site, { toleranceSeconds: TOLERANCE_SECONDS });
  if (isolated.status !== 'isolated' || isolated.complete !== true) {
    throw new Error(`Stationary isolation unresolved at ${JSON.stringify(site)}: ${isolated.status}`);
  }
  const root = isolated.roots.find(candidate => candidate.curvatureSign === configuration.curvatureSign);
  if (!root) throw new Error(`Target extremum missing at ${JSON.stringify(site)}.`);
  const height = boundModelSunUpTaylor(site, root.lower, root.upper);
  if (height.sign === 'contains-zero') {
    throw new Error(`Extremum height remains unresolved at ${JSON.stringify(site)}: ${JSON.stringify(root)}`);
  }
  return {
    magnitude,
    latitude: site.latitude,
    sign: height.sign === 'positive' ? 1 : -1,
    root: {
      lower: root.lower,
      upper: root.upper,
      hour: root.hour,
      lowerDerivativeSign: root.lowerSign,
      upperDerivativeSign: root.upperSign,
      curvatureSign: root.curvatureSign,
      taylorBoundsFixed: height.boundsFixed
    },
    diagnostics: isolated.diagnostics
  };
}

function findTransition(configuration) {
  let lowerMagnitudeBits = bitsOf(MINIMUM_MAGNITUDE);
  let upperMagnitudeBits = bitsOf(MAXIMUM_MAGNITUDE);
  let lower = classify(configuration, valueOf(lowerMagnitudeBits));
  let upper = classify(configuration, valueOf(upperMagnitudeBits));
  if (lower.sign === upper.sign) {
    throw new Error(`No strict endpoint sign change for ${configuration.label}: ${lower.sign}`);
  }
  while (upperMagnitudeBits - lowerMagnitudeBits > 1n) {
    const midpointBits = (lowerMagnitudeBits + upperMagnitudeBits) / 2n;
    const midpoint = classify(configuration, valueOf(midpointBits));
    if (midpoint.sign === lower.sign) {
      lowerMagnitudeBits = midpointBits;
      lower = midpoint;
    } else {
      upperMagnitudeBits = midpointBits;
      upper = midpoint;
    }
  }
  assert.equal(upperMagnitudeBits - lowerMagnitudeBits, 1n);
  assert.notEqual(lower.sign, upper.sign);
  return {
    ...configuration,
    searchMagnitude: [MINIMUM_MAGNITUDE, MAXIMUM_MAGNITUDE],
    binary64MagnitudeBitDistance: (upperMagnitudeBits - lowerMagnitudeBits).toString(),
    lower,
    upper
  };
}

async function buildStudy() {
  const transitions = CONFIGURATIONS.map(findTransition);
  const sourceHashes = {};
  for (const relativePath of SOURCE_PATHS) {
    sourceHashes[relativePath] = createHash('sha256')
      .update(await readFile(path.join(ROOT, relativePath))).digest('hex');
  }
  const study = {
    title: 'Adjacent binary64 latitude transitions at ideal-model polar extrema',
    outputPath: path.relative(ROOT, OUTPUT).replaceAll(path.sep, '/'),
    sourceHashes,
    method: {
      reference: 'Ideal real-valued solar-up equation with exact binary64 site inputs, not the IEEE-754 product execution or observed sunlight.',
      search: 'Binary search over positive binary64 latitude-magnitude bit patterns from 60 to 80 degrees; every sampled candidate must isolate the selected daily stationary point and classify its height with the outward-rounded Taylor enclosure.',
      transitionCriterion: 'The archived endpoint magnitudes are adjacent representable binary64 values and their target-extremum Taylor intervals have strict opposite signs.',
      rootToleranceSeconds: TOLERANCE_SECONDS,
      configurations: CONFIGURATIONS,
      limits: 'Four solstice/hemisphere extrema classes, each checked at longitude/UTC-offset pairs (0,0) and (-1,12). No global monotonicity or uniqueness over the full search domain is claimed; each result is an adjacent, strict-opposite-sign boundary witness from this binary search. A one-ULP bracket is a numerical input threshold for this reference model, not a geodetic accuracy claim or a physical polar-circle boundary.'
    },
    transitionCount: transitions.length,
    transitions
  };
  validateStudy(study);
  return study;
}

function validateStudy(study) {
  if (study.transitionCount !== CONFIGURATIONS.length || study.transitions?.length !== CONFIGURATIONS.length) {
    throw new Error(`Expected ${CONFIGURATIONS.length} transition records.`);
  }
  const labels = new Set();
  for (const transition of study.transitions) {
    if (labels.has(transition.label) || !CONFIGURATIONS.some(config => config.label === transition.label)) {
      throw new Error(`Unexpected or duplicate transition label: ${transition.label}`);
    }
    labels.add(transition.label);
    const lowerBits = bitsOf(transition.lower.magnitude);
    const upperBits = bitsOf(transition.upper.magnitude);
    if (upperBits - lowerBits !== 1n || transition.binary64MagnitudeBitDistance !== '1'
      || transition.lower.sign === transition.upper.sign
      || ![-1, 1].includes(transition.lower.sign) || ![-1, 1].includes(transition.upper.sign)) {
      throw new Error(`Transition endpoints are not adjacent strict-opposite-sign magnitudes: ${transition.label}`);
    }
    for (const endpoint of [transition.lower, transition.upper]) {
      const root = endpoint.root;
      if (root.lower > root.hour || root.hour > root.upper
        || (root.upper - root.lower) * 3600 > TOLERANCE_SECONDS + 1e-9
        || root.lowerDerivativeSign === 0 || root.upperDerivativeSign === 0
        || root.lowerDerivativeSign === root.upperDerivativeSign
        || root.curvatureSign !== transition.curvatureSign
        || BigInt(endpoint.root.taylorBoundsFixed.lower) >= BigInt(endpoint.root.taylorBoundsFixed.upper)) {
        throw new Error(`Invalid target-root or Taylor-height bracket: ${transition.label}`);
      }
    }
  }
}

async function main(args) {
  const mode = args[0] ?? 'write';
  if (!['write', '--preflight', '--verify'].includes(mode) || args.length > (mode === '--verify' ? 2 : 1)) {
    throw new Error('Usage: node fixed-interval-polar-transition-study.mjs [--preflight | --verify <output.json>]');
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
      transitionCount: study.transitionCount,
      transitions: study.transitions.map(transition => ({
        label: transition.label,
        lower: transition.lower.magnitude,
        lowerSign: transition.lower.sign,
        upper: transition.upper.magnitude,
        upperSign: transition.upper.sign
      })),
      sourceHashes: study.sourceHashes,
      preflight: 'passed; no files written'
    }, null, 2) + '\n');
    return;
  }
  if (mode === '--verify') {
    const saved = JSON.parse(await readFile(OUTPUT, 'utf8'));
    assert.deepEqual(saved, study);
    process.stdout.write(`Verified ${study.transitionCount} adjacent-binary64 transitions against current sources.\n`);
    return;
  }
  await writeFile(OUTPUT, JSON.stringify(study, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(`Wrote ${study.transitionCount} preflighted polar-transition records to ${OUTPUT}.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
