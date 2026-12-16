// Deterministic prospective follow-up: vary occupied-zone geometry only.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePlan, candidatePositions } from '../../public/engine/analysis.mjs';
import { optimizeWithShadeFloor } from '../../public/engine/floor.mjs';
import { transmissionAt } from '../../public/engine/geometry.mjs';
import { sunPosition } from '../../public/engine/solar.mjs';
import { cloneScene } from '../../public/presets.mjs';
import { validateProject } from '../../public/project.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const root = resolve(directory, '../..');
const seeds = [
  0x4e12a001, 0x4e12a002, 0x4e12a003, 0x4e12a004,
  0x4e12a005, 0x4e12a006, 0x4e12a007, 0x4e12a008,
  0x4e12a009, 0x4e12a00a, 0x4e12a00b, 0x4e12a00c
];
const parameters = {
  seedHex: seeds.map(seed => `0x${seed.toString(16)}`),
  sceneCount: seeds.length,
  generation: 'For each scene, keep site/date, buildings, trees, people and schedules fixed; sequentially sample three non-overlapping activity rectangles on a 0.5m center lattice. Widths are integer metres in [7,11], depths integer metres in [4,7]. Reject building overlap and validate the full project before any calculation.',
  threshold: 0.05,
  facilityKind: 'sail',
  facilityLimit: 2,
  searchCellSizeMetres: 2,
  phaseCellSizeMetres: 1,
  timeStepsMinutes: [30, 15],
  phaseFractions: [0, 0.25, 0.5, 0.75],
  phases: 16,
  candidateLimit: 200,
  maximumLayoutsPerScene: 30000,
  purpose: 'Post-hoc prospective-seed follow-up after geometry sensitivity findings; seeds and generation rules fixed before computation. Related fictional scenes are not real-site validation.'
};
const sourcePaths = [
  'public/presets.mjs', 'public/project.mjs', 'public/engine/analysis.mjs',
  'public/engine/floor.mjs', 'public/engine/geometry.mjs', 'public/engine/solar.mjs',
  'research/floors/prospective-zone-geometry.mjs'
];
const epsilon = 1e-10;

function sourceRecords() {
  return sourcePaths.map(path => {
    const bytes = readFileSync(resolve(root, path));
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), utf8: bytes.toString('utf8') };
  });
}

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function overlaps(first, second) {
  return Math.abs(first.x - second.x) < (first.width + second.width) / 2 - epsilon
    && Math.abs(first.z - second.z) < (first.depth + second.depth) / 2 - epsilon;
}

function legalCenters(scene, width, depth, zones) {
  const centers = [];
  for (let z = depth / 2; z <= scene.bounds.depth - depth / 2 + epsilon; z += 0.5) {
    for (let x = width / 2; x <= scene.bounds.width - width / 2 + epsilon; x += 0.5) {
      const candidate = { x, z, width, depth };
      const buildingConflict = scene.objects.some(object => !object.added
        && object.kind === 'building' && overlaps(candidate, object));
      const zoneConflict = zones.some(zone => overlaps(candidate, zone));
      if (!buildingConflict && !zoneConflict) centers.push(candidate);
    }
  }
  return centers;
}

function generateScene(seed, index) {
  const rng = random(seed);
  const scene = cloneScene();
  const sourceZones = scene.zones.map(zone => structuredClone(zone));
  const sampled = [];
  const generation = [];
  for (const source of sourceZones) {
    const width = 7 + Math.floor(rng() * 5);
    const depth = 4 + Math.floor(rng() * 4);
    const centers = legalCenters(scene, width, depth, sampled);
    assert.ok(centers.length > 0, `seed 0x${seed.toString(16)} cannot place ${source.id}`);
    const selectedIndex = Math.floor(rng() * centers.length);
    const selected = centers[selectedIndex];
    const zone = { ...source, x: selected.x, z: selected.z, width, depth };
    sampled.push(zone);
    generation.push({ id: zone.id, candidateCount: centers.length, selectedIndex, x: zone.x, z: zone.z, width, depth });
  }
  scene.zones = sampled;
  scene.id = `prospective-zone-${index + 1}-${seed.toString(16)}`;
  scene.title += ` / geometry ${index + 1}`;
  const issues = validateProject(scene);
  if (issues.length) {
    const first = issues[0];
    throw new Error(`${resolve(root, 'public/presets.mjs')} seed=0x${seed.toString(16)} field=${first.path} raw=${first.raw}: ${first.message}`);
  }
  return { id: scene.id, seed: `0x${seed.toString(16)}`, generation, scene };
}

function preflight() {
  assert.equal(seeds.length, parameters.sceneCount);
  assert.equal(new Set(seeds).size, seeds.length);
  const scenarios = seeds.map(generateScene);
  assert.equal(new Set(scenarios.map(item => JSON.stringify(item.scene))).size, scenarios.length);
  const records = scenarios.map(({ id, seed, generation, scene }) => {
    const issues = validateProject(scene);
    assert.deepEqual(issues, []);
    assert.equal(scene.zones.length, 3);
    assert.equal(new Set(scene.zones.map(zone => zone.id)).size, 3);
    const centers = candidatePositions(scene, 6, 6, Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8));
    const buildings = scene.objects.filter(object => !object.added && object.kind === 'building');
    const legal = centers.filter(center => !buildings.some(building => overlaps({ ...center, width: 6, depth: 6 }, building)));
    assert.ok(legal.length <= parameters.candidateLimit, `${id} candidates ${legal.length}`);
    const layouts = 1 + legal.length + legal.length * (legal.length + 1) / 2;
    assert.ok(layouts <= parameters.maximumLayoutsPerScene);
    return { id, seed, generation, scene, candidateCenters: legal.length, expectedLayouts: layouts };
  });
  return records;
}

function axisCells(start, end, size, fraction) {
  let cursor = start;
  const cells = [];
  const edge0 = Math.min(end, start + size * fraction);
  if (edge0 - cursor > epsilon) {
    cells.push({ center: (cursor + edge0) / 2, length: edge0 - cursor });
    cursor = edge0;
  }
  while (cursor < end - epsilon) {
    const edge = Math.min(end, cursor + size);
    cells.push({ center: (cursor + edge) / 2, length: edge - cursor });
    cursor = edge;
  }
  return cells;
}

function analyzePhase(scene, objects, phaseXFraction, phaseZFraction, stepMinutes) {
  const timeStep = stepMinutes / 60;
  const zones = scene.zones.map(zone => {
    const xs = axisCells(zone.x - zone.width / 2, zone.x + zone.width / 2, 1, phaseXFraction);
    const zs = axisCells(zone.z - zone.depth / 2, zone.z + zone.depth / 2, 1, phaseZFraction);
    const cells = zs.flatMap(z => xs.map(x => ({ x: x.center, z: z.center, area: x.length * z.length })));
    const area = cells.reduce((sum, cell) => sum + cell.area, 0);
    let exposureHours = 0;
    let scheduledHours = 0;
    const start = Math.max(6, zone.start);
    const end = Math.min(20, zone.end);
    let binStart = 6 + Math.floor((start - 6) / timeStep) * timeStep;
    while (binStart < end - epsilon) {
      const from = Math.max(start, binStart);
      const to = Math.min(end, binStart + timeStep);
      if (to - from > epsilon) {
        const duration = to - from;
        const sun = sunPosition(scene.site, (from + to) / 2);
        if (sun.up > 0 && sun.altitude > 0) {
          scheduledHours += duration;
          let weightedTransmission = 0;
          for (const cell of cells) weightedTransmission += transmissionAt(cell.x, cell.z, objects, sun) * cell.area;
          exposureHours += weightedTransmission / area * duration;
        }
      }
      binStart += timeStep;
    }
    exposureHours = Math.max(0, Math.min(scheduledHours, exposureHours));
    return {
      id: zone.id, label: zone.label, people: zone.people, scheduledHours, exposureHours,
      shadeFraction: scheduledHours > 0 ? Math.max(0, Math.min(1, 1 - exposureHours / scheduledHours)) : 0
    };
  });
  const active = zones.filter(zone => zone.people > 0 && zone.scheduledHours > 0);
  return {
    totalPersonHours: zones.reduce((sum, zone) => sum + zone.people * zone.exposureHours, 0),
    minimumShadeFraction: active.length ? Math.min(...active.map(zone => zone.shadeFraction)) : null,
    meetsFloor: active.length > 0 && active.every(zone => zone.shadeFraction >= parameters.threshold),
    failedZoneIds: active.filter(zone => zone.shadeFraction < parameters.threshold).map(zone => zone.id),
    zones: zones.map(zone => ({ ...zone,
      marginPercentagePoints: zone.people > 0 && zone.scheduledHours > 0
        ? (zone.shadeFraction - parameters.threshold) * 100 : null,
      meetsFloor: zone.people > 0 && zone.scheduledHours > 0
        ? zone.shadeFraction >= parameters.threshold : null
    }))
  };
}

function analyzePhaseSet(scene, objects, stepMinutes, detailed = false) {
  const phases = [];
  for (const phaseXFraction of parameters.phaseFractions) {
    for (const phaseZFraction of parameters.phaseFractions) {
      const result = analyzePhase(scene, objects, phaseXFraction, phaseZFraction, stepMinutes);
      phases.push(detailed
        ? { phaseXFraction, phaseZFraction, ...result }
        : {
          phaseXFraction,
          phaseZFraction,
          totalPersonHours: result.totalPersonHours,
          minimumShadeFraction: result.minimumShadeFraction,
          meetsFloor: result.meetsFloor,
          failedZoneIds: result.failedZoneIds
        });
    }
  }
  return {
    phasesMeetingFloor: phases.filter(phase => phase.meetsFloor).length,
    robustAtEveryPhase: phases.every(phase => phase.meetsFloor),
    minimumAcrossPhases: Math.min(...phases.map(phase => phase.minimumShadeFraction)),
    maximumAcrossPhases: Math.max(...phases.map(phase => phase.minimumShadeFraction)),
    phases
  };
}

function runScenario(scenario) {
  const { scene } = scenario;
  const fixed = scene.objects.filter(object => !object.added);
  const centers = candidatePositions(scene, 6, 6, Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8))
    .filter(center => !scene.objects.some(object => !object.added && object.kind === 'building'
      && Math.abs(center.x - object.x) < (6 + object.width) / 2 - epsilon
      && Math.abs(center.z - object.z) < (6 + object.depth) / 2 - epsilon));
  const searchOptions = { stepMinutes: 30, cellSize: 2, grid: false };
  const baselineObjects = fixed;
  for (const stepMinutes of parameters.timeStepsMinutes) {
    const phaseZero = analyzePhase(scene, baselineObjects, 0, 0, stepMinutes);
    const reference = analyzePlan({ ...scene, objects: baselineObjects }, {
      stepMinutes, cellSize: parameters.phaseCellSizeMetres, grid: false
    });
    for (let index = 0; index < scene.zones.length; index += 1) {
      for (const field of ['exposureHours', 'shadeFraction', 'scheduledHours']) {
        assert.ok(Math.abs(phaseZero.zones[index][field] - reference.zones[index][field]) <= 1e-9,
          `${scenario.id}: phase-zero parity ${stepMinutes}min ${scene.zones[index].id}.${field}`);
      }
    }
  }
  const coarseLayouts = [];
  let evaluated = 0;
  function consider(indices) {
    const facilities = indices.map((candidateIndex, index) => ({
      id: `factorial-sail-${index + 1}`, kind: 'sail', x: centers[candidateIndex].x, z: centers[candidateIndex].z,
      width: 6, depth: 6, height: 3.5, transmission: 0, added: true
    }));
    const objects = [...fixed, ...facilities];
    const coarse = analyzePlan({ ...scene, objects }, searchOptions);
    evaluated += 1;
    const active = coarse.zones.map((zone, index) => ({ ...zone, people: scene.zones[index].people }))
      .filter(zone => zone.people > 0 && zone.scheduledHours > 0);
    if (!active.length || !active.every(zone => zone.shadeFraction >= parameters.threshold)) return;
    const phase30 = analyzePhaseSet(scene, objects, 30);
    const phase15 = analyzePhaseSet(scene, objects, 15);
    coarseLayouts.push({
      candidateIndices: indices,
      facilities,
      totalPersonHoursAt2m: coarse.totalPersonHours,
      minimumShadeFractionAt2m: Math.min(...active.map(zone => zone.shadeFraction)),
      phase30,
      phase15
    });
  }

  consider([]);
  for (let first = 0; first < centers.length; first += 1) consider([first]);
  for (let first = 0; first < centers.length; first += 1) {
    for (let second = first; second < centers.length; second += 1) consider([first, second]);
  }
  assert.equal(evaluated, scenario.expectedLayouts);
  const production = optimizeWithShadeFloor(scene, { minimumShadeFraction: parameters.threshold, count: 2, kind: 'sail' });
  assert.equal(production.status, coarseLayouts.length ? 'feasible' : 'infeasible');
  const productionIndices = production.status === 'feasible'
    ? production.objects.filter(object => object.added).map(object => centers.findIndex(center => center.x === object.x && center.z === object.z)).sort((a, b) => a - b)
    : null;
  if (productionIndices) assert.ok(coarseLayouts.some(layout => JSON.stringify(layout.candidateIndices) === JSON.stringify(productionIndices)));
  const productionLayout = productionIndices
    ? coarseLayouts.find(layout => JSON.stringify(layout.candidateIndices) === JSON.stringify(productionIndices)) : null;
  if (productionLayout) {
    const objects = [...fixed, ...productionLayout.facilities];
    productionLayout.phase30Detailed = analyzePhaseSet(scene, objects, 30, true);
    productionLayout.phase15Detailed = analyzePhaseSet(scene, objects, 15, true);
  }
  return {
    ...scenario,
    candidateCenters: centers.length,
    totalLayoutsEvaluated: evaluated,
    coarseFeasibleLayouts: coarseLayouts.length,
    robustLayoutsAt30mTime: coarseLayouts.filter(layout => layout.phase30.robustAtEveryPhase).length,
    robustLayoutsAt15mTime: coarseLayouts.filter(layout => layout.phase15.robustAtEveryPhase).length,
    layoutCountsByPhasePass30m: Array.from({ length: parameters.phases + 1 }, (_, count) => ({
      phasesMeetingFloor: count,
      layouts: coarseLayouts.filter(layout => layout.phase30.phasesMeetingFloor === count).length
    })).filter(row => row.layouts > 0),
    productionLayoutIndices: productionIndices,
    productionLayout,
    layouts: coarseLayouts
  };
}

function calculate(scenarios) {
  return { scenarios: scenarios.map(runScenario) };
}

function verify(path) {
  const stored = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(stored.parameters, parameters);
  assert.deepEqual(stored.sources, sourceRecords());
  assert.deepEqual(stored.result, calculate(preflight()));
  console.log(`VERIFIED ${stored.result.scenarios.length} geometries; every feasible layout, phase and time-step comparison matches.`);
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
  const rows = result.scenarios.map(scenario => {
    const layout = scenario.productionLayout;
    const geometries = scenario.generation.map(zone => (
      `${zone.id} ${zone.width}×${zone.depth}m @ (${zone.x},${zone.z})m`
    )).join('; ');
    return `| ${scenario.id} (seed ${scenario.seed}) | ${geometries} | ${scenario.coarseFeasibleLayouts} | ${scenario.robustLayoutsAt30mTime}/${scenario.coarseFeasibleLayouts} | ${scenario.robustLayoutsAt15mTime}/${scenario.coarseFeasibleLayouts} | ${layout ? `${layout.phase30.phasesMeetingFloor}/16 → ${layout.phase15.phasesMeetingFloor}/16; 30m worst ${ (100 * layout.phase30.minimumAcrossPhases).toFixed(3)}–${(100 * layout.phase30.maximumAcrossPhases).toFixed(3)}%` : '—'} |`;
  }).join('\n');
  return `# Prospective zone-geometry phase and time-step study\n\n` +
    `Twelve fixed PRNG seeds generate valid, non-overlapping activity-zone geometries. Site, date, buildings, tree crowns, assumed people and schedules stay fixed. Each scenario receives an exhaustive 2m/30min two-sail floor search; every coarse-feasible layout is held fixed across sixteen 1m phases at both 30min and 15min temporal steps. These related fictional scenes are not field samples.\n\n` +
    `| Scenario (seed) | Generated zone footprints and centers | 2m feasible layouts | 1m phase-robust at 30min | 1m phase-robust at 15min | Production layout: phase pass 30m → 15m; 30m worst shade range |\n|---|---|---:|---:|---:|---|\n${rows}\n\n` +
    `Reproduce with a new output path:\n\n\`\`\`sh\nnode research/floors/prospective-zone-geometry.mjs --preflight\nnode research/floors/prospective-zone-geometry.mjs --out research/floors/prospective-zone-geometry-reproduction.json\nnode research/floors/prospective-zone-geometry.mjs --verify research/floors/${outputBasename}\n\`\`\`\n`;
    `The seed generator and every preflighted scene are retained, along with every feasible layout's phase-level pass/fail summary and detailed per-group metrics for the production-selected layout at both temporal steps. The PRNG seeds are a reproducible design, not a random population or probability sample. Spatial phases have no probability interpretation. Results remain conditional on the fictional base courtyard, 6m sails, zone generator, solar model and occupancy inputs; they do not imply temperature, UV, health, comfort, or engineering suitability.\n\n` +
    `Reproduce with a new output path:\n\n\`\`\`sh\nnode research/floors/prospective-zone-geometry.mjs --preflight\nnode research/floors/prospective-zone-geometry.mjs --out research/floors/prospective-zone-geometry-reproduction.json\nnode research/floors/prospective-zone-geometry.mjs --verify research/floors/${outputBasename}\n\`\`\`\n`;
    `Reproduce with a new output path:\n\n\`\`\`sh\nnode research/floors/prospective-zone-geometry.mjs --preflight\nnode research/floors/prospective-zone-geometry.mjs --out research/floors/prospective-zone-geometry-reproduction.json\nnode research/floors/prospective-zone-geometry.mjs --verify research/floors/${outputBasename}\n\`\`\`\n`;
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--verify' && args.length === 2) { verify(outputPath(args[1])); return; }
  const preflightOnly = args.length === 1 && args[0] === '--preflight';
  assert.ok(preflightOnly || (args.length === 2 && args[0] === '--out'),
    'Usage: node research/floors/prospective-zone-geometry.mjs --preflight | --out research/floors/NEW.json | --verify research/floors/EXISTING.json');
  const path = preflightOnly ? null : outputPath(args[1]);
  const mdPath = path?.replace(/\.json$/, '.md');
  for (const target of [path, mdPath].filter(Boolean)) assert.ok(!existsSync(target), `Refusing to overwrite ${target}`);
  const sources = sourceRecords();
  const scenarios = preflight();
  const phaseRuns = scenarios.reduce((sum, scenario) => sum + scenario.expectedLayouts, 0);
  console.log(JSON.stringify({ preflight: 'passed', scenarios: scenarios.map(s => ({ id: s.id,
    zones: s.scene.zones.map(zone => ({ id: zone.id, x: zone.x, z: zone.z, width: zone.width, depth: zone.depth })),
    candidateCenters: s.candidateCenters, expectedLayouts: s.expectedLayouts })),
    phaseTestsAtMost: phaseRuns * parameters.phases * parameters.timeStepsMinutes.length,
    outputPaths: [path, mdPath].filter(Boolean), parameters }, null, 2));
  if (preflightOnly) return;
  const started = Date.now();
  const result = calculate(scenarios);
  assert.deepEqual(sourceRecords(), sources, 'source changed during run; no output written');
  const output = {
    experiment: 'prospective-zone-geometry-phase-time-v1',
    createdAt: new Date().toISOString(),
    nodeVersion: process.version,
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    parameters, sources, durationMilliseconds: Date.now() - started, result
  };
  writeFileSync(path, `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(mdPath, markdown(result, relative(directory, path)), { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ outputs: [path, mdPath], summaries: result.scenarios.map(s => ({
    id: s.id, coarseFeasibleLayouts: s.coarseFeasibleLayouts,
    robustLayoutsAt30mTime: s.robustLayoutsAt30mTime, robustLayoutsAt15mTime: s.robustLayoutsAt15mTime,
    productionPhasePass30m: s.productionLayout?.phase30.phasesMeetingFloor ?? null,
    productionPhasePass15m: s.productionLayout?.phase15.phasesMeetingFloor ?? null,
    minProductionShade30m: s.productionLayout?.phase30.minimumAcrossPhases ?? null,
    maxProductionShade30m: s.productionLayout?.phase30.maximumAcrossPhases ?? null
  })) }, null, 2));
}

main();
