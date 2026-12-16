// Deterministic spatial-grid phase check for the narrow-zone floor example.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePlan } from '../../public/engine/analysis.mjs';
import { optimizeWithShadeFloor } from '../../public/engine/floor.mjs';
import { transmissionAt } from '../../public/engine/geometry.mjs';
import { sunPosition } from '../../public/engine/solar.mjs';
import { cloneScene } from '../../public/presets.mjs';
import { validateProject } from '../../public/project.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const root = resolve(directory, '../..');
const parameters = {
  scenario: 'default fictional courtyard; all zone widths/depths multiplied by 0.75',
  floor: 0.05,
  facilityLimit: 2,
  kind: 'sail',
  stepMinutes: 30,
  cellSizesMetres: [2, 1, 0.5, 0.25, 0.125, 0.0625],
  phaseFractions: [0, 0.25, 0.5, 0.75],
  phasesPerResolution: 16,
  geometry: 'Zone-clipped midpoint cells are shifted on a periodic lattice by independent x/z fractions of the cell width; clipped edge cells retain their true area.',
  selection: 'Post-hoc mechanism study for the narrower-zone result; one fixed layout; no re-optimization by phase.'
};
const sourcePaths = [
  'public/presets.mjs', 'public/project.mjs', 'public/engine/analysis.mjs',
  'public/engine/floor.mjs', 'public/engine/geometry.mjs', 'public/engine/solar.mjs',
  'research/floors/phase-sensitivity.mjs'
];
const epsilon = 1e-10;

function sourceRecords() {
  return sourcePaths.map(path => {
    const bytes = readFileSync(resolve(root, path));
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), utf8: bytes.toString('utf8') };
  });
}

function validateScene(scene) {
  const issues = validateProject(scene);
  if (issues.length) {
    const first = issues[0];
    throw new Error(`${resolve(root, 'public/presets.mjs')} field=${first.path} raw=${first.raw}: ${first.message}`);
  }
}

function makeScene() {
  const scene = cloneScene();
  assert.deepEqual(scene.zones.map(zone => zone.id), ['older-rest', 'child-play', 'bus-queue']);
  scene.zones.forEach(zone => { zone.width *= 0.75; zone.depth *= 0.75; });
  scene.id = 'floor-phase-narrow-zones';
  scene.title += ' / narrower zones';
  validateScene(scene);
  return scene;
}

function axisCells(start, end, cellSize, phaseFraction) {
  const phase = cellSize * phaseFraction;
  const cells = [];
  let cursor = start;
  if (phase > epsilon) {
    const boundary = Math.min(end, start + phase);
    cells.push({ center: (start + boundary) / 2, width: boundary - start });
    cursor = boundary;
  }
  while (cursor < end - epsilon) {
    const boundary = Math.min(end, cursor + cellSize);
    cells.push({ center: (cursor + boundary) / 2, width: boundary - cursor });
    cursor = boundary;
  }
  return cells;
}

function zoneCells(zone, cellSize, phaseX, phaseZ) {
  const left = zone.x - zone.width / 2;
  const right = zone.x + zone.width / 2;
  const top = zone.z - zone.depth / 2;
  const bottom = zone.z + zone.depth / 2;
  const xs = axisCells(left, right, cellSize, phaseX);
  const zs = axisCells(top, bottom, cellSize, phaseZ);
  return zs.flatMap(z => xs.map(x => ({
    x: x.center, z: z.center, area: x.width * z.width
  })));
}

function intervals(zone) {
  const start = Math.max(6, zone.start);
  const end = Math.min(20, zone.end);
  const result = [];
  for (let hour = start; hour < end - epsilon; hour += 0.5) {
    result.push({ midpoint: hour + 0.25, duration: Math.min(0.5, end - hour) });
  }
  return result;
}

function analyzePhase(scene, objects, cellSize, phaseX, phaseZ) {
  const zoneResults = scene.zones.map(zone => {
    const cells = zoneCells(zone, cellSize, phaseX, phaseZ);
    const area = cells.reduce((sum, cell) => sum + cell.area, 0);
    let exposureHours = 0;
    let scheduledHours = 0;
    for (const interval of intervals(zone)) {
      const sun = sunPosition(scene.site, interval.midpoint);
      if (sun.up <= 0 || sun.altitude <= 0) continue;
      scheduledHours += interval.duration;
      let areaTransmission = 0;
      for (const cell of cells) {
        areaTransmission += transmissionAt(cell.x, cell.z, objects, sun) * cell.area;
      }
      exposureHours += areaTransmission / area * interval.duration;
    }
    exposureHours = Math.max(0, Math.min(scheduledHours, exposureHours));
    const shadeFraction = scheduledHours > 0
      ? Math.max(0, Math.min(1, 1 - exposureHours / scheduledHours)) : 0;
    return {
      id: zone.id, people: zone.people, exposureHours, shadeFraction,
      personHours: exposureHours * zone.people, scheduledHours
    };
  });
  return {
    zones: zoneResults,
    totalPersonHours: zoneResults.reduce((sum, zone) => sum + zone.personHours, 0)
  };
}

function compareMetrics(actual, expected, context) {
  assert.equal(actual.zones.length, expected.zones.length, `${context}: zone count`);
  for (let index = 0; index < actual.zones.length; index += 1) {
    for (const field of ['exposureHours', 'shadeFraction', 'personHours', 'scheduledHours']) {
      assert.ok(Math.abs(actual.zones[index][field] - expected.zones[index][field]) <= 1e-9,
        `${context}: ${actual.zones[index].id}.${field} differs`);
    }
  }
  assert.ok(Math.abs(actual.totalPersonHours - expected.totalPersonHours) <= 1e-9,
    `${context}: total person-hours differ`);
}

function summarizePhase(entry, threshold) {
  const active = entry.proposal.zones.filter(zone => zone.people > 0 && zone.scheduledHours > 0);
  return {
    index: entry.index,
    cellSize: entry.cellSize,
    phaseXFraction: entry.phaseXFraction,
    phaseZFraction: entry.phaseZFraction,
    phaseXMetres: entry.phaseXMetres,
    phaseZMetres: entry.phaseZMetres,
    baselineTotalPersonHours: entry.baseline.totalPersonHours,
    proposalTotalPersonHours: entry.proposal.totalPersonHours,
    avoidedPersonHours: Math.max(0, entry.baseline.totalPersonHours - entry.proposal.totalPersonHours),
    minimumShadeFraction: active.length ? Math.min(...active.map(zone => zone.shadeFraction)) : null,
    meetsFloor: active.length > 0 && active.every(zone => zone.shadeFraction >= threshold),
    zones: entry.proposal.zones.map(zone => ({
      ...zone,
      marginPercentagePoints: zone.people > 0 && zone.scheduledHours > 0
        ? (zone.shadeFraction - threshold) * 100 : null,
      meetsFloor: zone.people > 0 && zone.scheduledHours > 0
        ? zone.shadeFraction >= threshold : null
    }))
  };
}

function calculate(scene) {
  const floor = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: parameters.floor,
    count: parameters.facilityLimit,
    kind: parameters.kind
  });
  assert.equal(floor.status, 'feasible');
  const proposalScene = { ...scene, objects: floor.objects };
  validateScene(proposalScene);
  const fixedObjects = scene.objects.filter(object => !object.added);
  const baselineScene = { ...scene, objects: fixedObjects };
  const entries = [];

  for (const cellSize of parameters.cellSizesMetres) {
    let phaseIndex = 0;
    for (const phaseXFraction of parameters.phaseFractions) {
      for (const phaseZFraction of parameters.phaseFractions) {
        const entry = {
          index: phaseIndex++,
          cellSize,
          phaseXFraction,
          phaseZFraction,
          phaseXMetres: cellSize * phaseXFraction,
          phaseZMetres: cellSize * phaseZFraction,
          baseline: analyzePhase(scene, fixedObjects, cellSize, phaseXFraction, phaseZFraction),
          proposal: analyzePhase(scene, floor.objects, cellSize, phaseXFraction, phaseZFraction)
        };
        if (phaseXFraction === 0 && phaseZFraction === 0) {
          compareMetrics(entry.baseline, analyzePlan(baselineScene, {
            stepMinutes: parameters.stepMinutes, cellSize, grid: false
          }), `${cellSize}m baseline phase zero`);
          compareMetrics(entry.proposal, analyzePlan(proposalScene, {
            stepMinutes: parameters.stepMinutes, cellSize, grid: false
          }), `${cellSize}m proposal phase zero`);
        }
        entries.push(summarizePhase(entry, parameters.floor));
      }
    }
  }
  return {
    input: scene,
    appliedLayout: floor.objects,
    coarseFloorSearch: {
      status: floor.status,
      evaluated: floor.evaluated,
      minimumShadeFraction: floor.minimumShadeFraction,
      avoidedPersonHoursAt2m: floor.comparison.avoidedPersonHours,
      explanation: floor.explanation
    },
    entries,
    summaries: parameters.cellSizesMetres.map(cellSize => {
      const phases = entries.filter(entry => entry.cellSize === cellSize);
      const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
      const totals = phases.map(phase => phase.proposalTotalPersonHours);
      const minimums = phases.map(phase => phase.minimumShadeFraction);
      const failCount = phases.filter(phase => !phase.meetsFloor).length;
      return {
        cellSize,
        phases: phases.length,
        phaseZeroMinimumShadeFraction: phases.find(phase => phase.phaseXFraction === 0 && phase.phaseZFraction === 0).minimumShadeFraction,
        phasesMeetingFloor: phases.length - failCount,
        phasesBelowFloor: failCount,
        meanWorstGroupShadeFraction: mean(minimums),
        minimumWorstGroupShadeFraction: Math.min(...minimums),
        maximumWorstGroupShadeFraction: Math.max(...minimums),
        meanProposalPersonHours: mean(totals),
        minimumProposalPersonHours: Math.min(...totals),
        maximumProposalPersonHours: Math.max(...totals)
      };
    })
  };
}

function verifyOutput(path) {
  const stored = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(stored.parameters, parameters);
  assert.deepEqual(stored.sources, sourceRecords());
  assert.deepEqual(stored.result, calculate(makeScene()));
  console.log(`VERIFIED ${stored.result.entries.length} fixed-layout grid phases; zero-phase parity and source hashes match.`);
}

function outputPath(name) {
  const path = resolve(root, name);
  const within = relative(directory, path);
  assert.ok(within && !within.startsWith(`..${sep}`) && !isAbsolute(within));
  assert.equal(dirname(path), directory);
  assert.ok(path.endsWith('.json'));
  return path;
}

function markdown(result, outputBasename) {
  const rows = result.summaries.map(summary => {
    const worstAt = summary.minimumWorstGroupShadeFraction;
    const bestAt = summary.maximumWorstGroupShadeFraction;
    return `| ${summary.cellSize} m | ${summary.phasesMeetingFloor}/${summary.phases} | ${(100 * summary.phaseZeroMinimumShadeFraction).toFixed(3)}% | ${(100 * worstAt).toFixed(3)}% to ${(100 * bestAt).toFixed(3)}% | ${summary.minimumProposalPersonHours.toFixed(3)} to ${summary.maximumProposalPersonHours.toFixed(3)} |`;
  }).join('\n');
  return `# Spatial grid-phase sensitivity for a shade floor\n\n` +
    `Post-hoc mechanism study for the fixed 2m-optimized layout in the narrower-zone case. It enumerates 16 deterministic within-cell x/z phase pairs at each resolution; phase counts are a designed quadrature set, not probabilities or independent samples. All phases preserve each zone's area by clipping edge cells. Time sampling stays at 30 minutes.\n\n` +
    `The zero-offset custom integrator matched the production analysis at every resolution before other phases were accepted. The optimizer remains fixed; no layout is selected or re-optimized per phase.\n\n` +
    `| Cell size | Phases meeting the 5% floor | Zero-offset minimum group | Worst-group shade range across phases | Proposal person-hour range |\n|---:|---:|---:|---:|---:|\n${rows}\n\n` +
    `The spread shows sensitivity to sample alignment in this one selected synthetic scene. It does not estimate site-wide error or truth, and the phase distribution has no probability interpretation. Direct-sun-equivalent shade is not temperature, UV, comfort, health or engineering suitability.\n\n` +
    `Reproduce with a new output path:\n\n\`\`\`sh\nnode research/floors/phase-sensitivity.mjs --preflight\nnode research/floors/phase-sensitivity.mjs --out research/floors/phase-sensitivity-reproduction.json\nnode research/floors/phase-sensitivity.mjs --verify research/floors/${outputBasename}\n\`\`\`\n`;
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--verify' && args.length === 2) {
    verifyOutput(outputPath(args[1]));
    return;
  }
  const preflightOnly = args.length === 1 && args[0] === '--preflight';
  assert.ok(preflightOnly || (args.length === 2 && args[0] === '--out'),
    'Usage: node research/floors/phase-sensitivity.mjs --preflight | --out research/floors/NEW.json | --verify research/floors/EXISTING.json');
  const path = preflightOnly ? null : outputPath(args[1]);
  const mdPath = path?.replace(/\.json$/, '.md');
  for (const target of [path, mdPath].filter(Boolean)) assert.ok(!existsSync(target), `Refusing to overwrite ${target}`);
  const sources = sourceRecords();
  const scene = makeScene();
  console.log(JSON.stringify({
    preflight: 'passed',
    inputs: [resolve(root, 'public/presets.mjs'), resolve(root, 'public/engine/analysis.mjs')],
    outputs: [path, mdPath].filter(Boolean),
    plannedPhases: parameters.cellSizesMetres.length * parameters.phasesPerResolution,
    parameters
  }, null, 2));
  if (preflightOnly) return;
  const started = Date.now();
  const result = calculate(scene);
  assert.deepEqual(sourceRecords(), sources, 'source changed during calculation; no output written');
  const output = {
    experiment: 'shade-floor-spatial-phase-sensitivity-v1',
    createdAt: new Date().toISOString(),
    nodeVersion: process.version,
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    parameters,
    sources,
    durationMilliseconds: Date.now() - started,
    result
  };
  writeFileSync(path, `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(mdPath, markdown(result, relative(directory, path)), { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ outputs: [path, mdPath], summaries: result.summaries }, null, 2));
}

main();
