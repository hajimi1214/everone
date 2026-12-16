// Post-hoc 2x2 factor separation: activity-zone footprint scale × translation.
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
const parameters = {
  factorial: {
    footprintScale: [1, 0.75],
    centerTranslationMetres: [[0, 0], [0.75, 0.5]],
    scenarioIds: ['full-centered', 'full-shifted', 'narrow-centered', 'narrow-shifted']
  },
  threshold: 0.05,
  kind: 'sail',
  facilityLimit: 2,
  candidateFacilitySizeMetres: [6, 6],
  searchCellSizeMetres: 2,
  phaseCellSizeMetres: 1,
  stepMinutes: 30,
  phaseFractions: [0, 0.25, 0.5, 0.75],
  phases: 16,
  candidateLimit: 200,
  layoutEvaluationsPerScenario: 8001,
  selection: 'Four-cell post-hoc factorial formed from transformations used in earlier exploratory cases; scenarios are related and not independent validation.',
  feasibility: 'Every active group must meet the 5% floor at aligned 2m, then the same fixed layout must meet it in all sixteen 1m phase pairs.'
};
const sourcePaths = [
  'public/presets.mjs', 'public/project.mjs', 'public/engine/analysis.mjs',
  'public/engine/floor.mjs', 'public/engine/geometry.mjs', 'public/engine/solar.mjs',
  'research/floors/phase-robust-factorial.mjs'
];
const epsilon = 1e-10;

function sourceRecords() {
  return sourcePaths.map(path => {
    const bytes = readFileSync(resolve(root, path));
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), utf8: bytes.toString('utf8') };
  });
}

function makeScenarios() {
  const definitions = [
    ['full-centered', 1, 0, 0],
    ['full-shifted', 1, 0.75, 0.5],
    ['narrow-centered', 0.75, 0, 0],
    ['narrow-shifted', 0.75, 0.75, 0.5]
  ];
  const scenarios = definitions.map(([id, scale, shiftX, shiftZ]) => {
    const scene = cloneScene();
    assert.deepEqual(scene.zones.map(zone => zone.id), ['older-rest', 'child-play', 'bus-queue']);
    scene.zones.forEach(zone => {
      zone.width *= scale;
      zone.depth *= scale;
      zone.x += shiftX;
      zone.z += shiftZ;
    });
    scene.id = `phase-factorial-${id}`;
    scene.title += ` / ${id}`;
    const issues = validateProject(scene);
    if (issues.length) {
      const issue = issues[0];
      throw new Error(`${resolve(root, 'public/presets.mjs')} scenario=${id} field=${issue.path} raw=${issue.raw}: ${issue.message}`);
    }
    return { id, scale, shiftX, shiftZ, scene };
  });
  assert.equal(scenarios.length, 4);
  assert.equal(new Set(scenarios.map(scenario => JSON.stringify(scenario.scene))).size, 4);
  return scenarios;
}

function axisCells(start, end, size, fraction) {
  let cursor = start;
  const cells = [];
  const firstEdge = Math.min(end, start + size * fraction);
  if (firstEdge - cursor > epsilon) {
    cells.push({ center: (cursor + firstEdge) / 2, length: firstEdge - cursor });
    cursor = firstEdge;
  }
  while (cursor < end - epsilon) {
    const edge = Math.min(end, cursor + size);
    cells.push({ center: (cursor + edge) / 2, length: edge - cursor });
    cursor = edge;
  }
  return cells;
}

function analyzePhase(scene, objects, phaseXFraction, phaseZFraction) {
  const zones = scene.zones.map(zone => {
    const xs = axisCells(zone.x - zone.width / 2, zone.x + zone.width / 2, 1, phaseXFraction);
    const zs = axisCells(zone.z - zone.depth / 2, zone.z + zone.depth / 2, 1, phaseZFraction);
    const cells = zs.flatMap(z => xs.map(x => ({ x: x.center, z: z.center, area: x.length * z.length })));
    const area = cells.reduce((sum, cell) => sum + cell.area, 0);
    let exposureHours = 0;
    let scheduledHours = 0;
    for (let from = Math.max(6, zone.start); from < Math.min(20, zone.end) - epsilon; from += 0.5) {
      const to = Math.min(Math.min(20, zone.end), from + 0.5);
      const duration = to - from;
      const sun = sunPosition(scene.site, (from + to) / 2);
      if (sun.up <= 0 || sun.altitude <= 0) continue;
      scheduledHours += duration;
      let weightedTransmission = 0;
      for (const cell of cells) weightedTransmission += transmissionAt(cell.x, cell.z, objects, sun) * cell.area;
      exposureHours += weightedTransmission / area * duration;
    }
    exposureHours = Math.max(0, Math.min(scheduledHours, exposureHours));
    return {
      id: zone.id,
      label: zone.label,
      people: zone.people,
      scheduledHours,
      exposureHours,
      shadeFraction: scheduledHours > 0 ? Math.max(0, Math.min(1, 1 - exposureHours / scheduledHours)) : 0
    };
  });
  const active = zones.filter(zone => zone.people > 0 && zone.scheduledHours > 0);
  return {
    totalPersonHours: zones.reduce((sum, zone) => sum + zone.people * zone.exposureHours, 0),
    minimumShadeFraction: active.length ? Math.min(...active.map(zone => zone.shadeFraction)) : null,
    meetsFloor: active.length > 0 && active.every(zone => zone.shadeFraction >= parameters.threshold),
    failedZoneIds: active.filter(zone => zone.shadeFraction < parameters.threshold).map(zone => zone.id),
    zones: zones.map(zone => ({
      ...zone,
      marginPercentagePoints: zone.people > 0 && zone.scheduledHours > 0
        ? (zone.shadeFraction - parameters.threshold) * 100 : null,
      meetsFloor: zone.people > 0 && zone.scheduledHours > 0
        ? zone.shadeFraction >= parameters.threshold : null
    }))
  };
}

function candidateCenters(scene) {
  const centers = candidatePositions(scene, 6, 6, Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8));
  const buildings = scene.objects.filter(object => !object.added && object.kind === 'building');
  const legal = centers.filter(center => !buildings.some(building => (
    Math.abs(center.x - building.x) < (6 + building.width) / 2 - epsilon
    && Math.abs(center.z - building.z) < (6 + building.depth) / 2 - epsilon
  )));
  assert.ok(legal.length <= parameters.candidateLimit);
  return legal;
}

function makeFacility(scene, center, sequence) {
  const used = new Set([...scene.objects, ...scene.zones].map(record => record.id));
  let id = `commonshade-sail-${sequence}`;
  while (used.has(id)) id = `commonshade-sail-${sequence}-${used.size}`;
  return { id, kind: 'sail', x: center.x, z: center.z,
    width: 6, depth: 6, height: 3.5, transmission: 0, added: true };
}

function summarizeLayout(scene, indices, facilities, coarse) {
  const fixed = scene.objects.filter(object => !object.added);
  const objects = [...fixed, ...facilities];
  const phases = [];
  for (const phaseXFraction of parameters.phaseFractions) {
    for (const phaseZFraction of parameters.phaseFractions) {
      phases.push({
        phaseXFraction, phaseZFraction,
        ...analyzePhase(scene, objects, phaseXFraction, phaseZFraction)
      });
    }
  }
  return {
    candidateIndices: indices,
    facilities,
    totalPersonHoursAt2m: coarse.totalPersonHours,
    minimumShadeFractionAt2m: Math.min(...coarse.zones.flatMap((zone, index) => (
      scene.zones[index].people > 0 && zone.scheduledHours > 0 ? [zone.shadeFraction] : []
    ))),
    phasesMeetingFloor: phases.filter(phase => phase.meetsFloor).length,
    robustAtEveryPhase: phases.every(phase => phase.meetsFloor),
    minimumAcrossPhases: Math.min(...phases.map(phase => phase.minimumShadeFraction)),
    maximumAcrossPhases: Math.max(...phases.map(phase => phase.minimumShadeFraction)),
    phases
  };
}

function calculateScenario(scenario) {
  const { scene } = scenario;
  const centers = candidateCenters(scene);
  const fixed = scene.objects.filter(object => !object.added);
  const options = { stepMinutes: 30, cellSize: 2, grid: false };
  const layouts = [];
  let evaluated = 0;
  function consider(indices) {
    const facilities = indices.map((candidateIndex, index) => makeFacility(scene, centers[candidateIndex], index + 1));
    const coarse = analyzePlan({ ...scene, objects: [...fixed, ...facilities] }, options);
    evaluated += 1;
    const active = coarse.zones.map((zone, index) => ({ ...zone, people: scene.zones[index].people }))
      .filter(zone => zone.people > 0 && zone.scheduledHours > 0);
    if (active.length && active.every(zone => zone.shadeFraction >= parameters.threshold)) {
      layouts.push(summarizeLayout(scene, indices, facilities, coarse));
    }
  }
  consider([]);
  for (let first = 0; first < centers.length; first += 1) consider([first]);
  for (let first = 0; first < centers.length; first += 1) {
    for (let second = first; second < centers.length; second += 1) consider([first, second]);
  }
  assert.equal(evaluated, parameters.layoutEvaluationsPerScenario);
  const production = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: parameters.threshold, count: 2, kind: 'sail'
  });
  assert.equal(production.status, layouts.length ? 'feasible' : 'infeasible');
  const productionIndices = production.status === 'feasible'
    ? production.objects.filter(object => object.added).map(object => centers.findIndex(center => center.x === object.x && center.z === object.z)).sort((a, b) => a - b)
    : null;
  if (productionIndices) assert.ok(layouts.some(layout => JSON.stringify(layout.candidateIndices) === JSON.stringify(productionIndices)));
  const robust = layouts.filter(layout => layout.robustAtEveryPhase);
  const histogram = Array.from({ length: parameters.phases + 1 }, (_, count) => ({
    phasesMeetingFloor: count,
    layouts: layouts.filter(layout => layout.phasesMeetingFloor === count).length
  })).filter(row => row.layouts > 0);
  return {
    id: scenario.id,
    footprintScale: scenario.scale,
    centerTranslationMetres: [scenario.shiftX, scenario.shiftZ],
    candidateCenters: centers.length,
    layoutsEvaluated: evaluated,
    coarseFeasibleLayouts: layouts.length,
    robustLayoutsAtAll1mPhases: robust.length,
    layoutCountsByPassingPhases: histogram,
    productionLayoutIndices: productionIndices,
    productionLayout: productionIndices
      ? layouts.find(layout => JSON.stringify(layout.candidateIndices) === JSON.stringify(productionIndices)) : null,
    bestWorstPhaseLayout: layouts.length ? layouts.reduce((best, layout) => (
      layout.minimumAcrossPhases > best.minimumAcrossPhases + 1e-12
        || (Math.abs(layout.minimumAcrossPhases - best.minimumAcrossPhases) <= 1e-12
          && layout.totalPersonHoursAt2m < best.totalPersonHoursAt2m) ? layout : best
    ), layouts[0]) : null,
    layouts
  };
}

function calculate(scenarios) {
  return { scenarios: scenarios.map(calculateScenario) };
}

function verify(path) {
  const stored = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(stored.parameters, parameters);
  assert.deepEqual(stored.sources, sourceRecords());
  assert.deepEqual(stored.result, calculate(makeScenarios()));
  console.log(`VERIFIED ${stored.result.scenarios.length} factorial cells; every coarse-feasible layout and 1m phase outcome match.`);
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
    const production = scenario.productionLayout;
    return `| ${scenario.id} | ${scenario.footprintScale} | ${scenario.centerTranslationMetres.join(', ')} | ${scenario.coarseFeasibleLayouts} | ${scenario.robustLayoutsAtAll1mPhases} | ${production ? `${production.phasesMeetingFloor}/16; ${(100 * production.minimumAcrossPhases).toFixed(3)}–${(100 * production.maximumAcrossPhases).toFixed(3)}%` : 'no coarse-feasible layout'} |`;
  }).join('\n');
  return `# Footprint × translation phase-sensitivity factorial\n\n` +
    `Four related synthetic geometries cross two footprint scales (1.0, 0.75) with two center translations ((0,0), (+0.75m,+0.5m)). Each receives an exhaustive 2m/30min search over 8,001 layouts; every coarse-feasible layout is evaluated unchanged at sixteen 1m within-cell phase pairs. The transformations were selected from earlier post-hoc exploration, so this is a mechanism decomposition, not independent validation.\n\n` +
    `| Cell | Footprint scale | Center translation x,z (m) | 2m-feasible layouts | 1m phase-robust layouts | Production layout: phases passing; worst shade range |\n|---|---:|---:|---:|---:|---|\n${rows}\n\n` +
    `The sixteen phases are designed perturbations without probability interpretation. The comparison isolates these two input transformations only within this fictional courtyard, current 6m sail, 2m candidate centers, 5% floor and 30-minute time integration. It does not justify a population rate, universal margin, field truth or claims about temperature, UV, health, comfort or engineering suitability.\n\n` +
    `Reproduce with a new output file:\n\n\`\`\`sh\nnode research/floors/phase-robust-factorial.mjs --preflight\nnode research/floors/phase-robust-factorial.mjs --out research/floors/phase-robust-factorial-reproduction.json\nnode research/floors/phase-robust-factorial.mjs --verify research/floors/${outputBasename}\n\`\`\`\n`;
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--verify' && args.length === 2) { verify(outputPath(args[1])); return; }
  const preflightOnly = args.length === 1 && args[0] === '--preflight';
  assert.ok(preflightOnly || (args.length === 2 && args[0] === '--out'),
    'Usage: node research/floors/phase-robust-factorial.mjs --preflight | --out research/floors/NEW.json | --verify research/floors/EXISTING.json');
  const path = preflightOnly ? null : outputPath(args[1]);
  const mdPath = path?.replace(/\.json$/, '.md');
  for (const target of [path, mdPath].filter(Boolean)) assert.ok(!existsSync(target), `Refusing to overwrite ${target}`);
  const sources = sourceRecords();
  const scenarios = makeScenarios();
  const plannedLayouts = scenarios.length * parameters.layoutEvaluationsPerScenario;
  console.log(JSON.stringify({ preflight: 'passed', scenarios: scenarios.map(s => ({
    id: s.id, footprintScale: s.scale, centerTranslationMetres: [s.shiftX, s.shiftZ], issueCount: validateProject(s.scene).length
  })), plannedLayouts, phasesPerFeasibleLayout: parameters.phases,
  maximumPhaseEvaluations: scenarios.length * 272 * parameters.phases,
  outputPaths: [path, mdPath].filter(Boolean), parameters }, null, 2));
  if (preflightOnly) return;
  const started = Date.now();
  const result = calculate(scenarios);
  assert.deepEqual(sourceRecords(), sources, 'source changed during run; output withheld');
  const output = {
    experiment: 'footprint-translation-factorial-phase-sensitivity-v1',
    createdAt: new Date().toISOString(),
    nodeVersion: process.version,
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    parameters, sources, durationMilliseconds: Date.now() - started, result
  };
  writeFileSync(path, `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(mdPath, markdown(result, relative(directory, path)), { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ outputs: [path, mdPath], summaries: result.scenarios.map(s => ({
    id: s.id,
    coarseFeasibleLayouts: s.coarseFeasibleLayouts,
    robustLayoutsAtAll1mPhases: s.robustLayoutsAtAll1mPhases,
    productionPhasePassCount: s.productionLayout?.phasesMeetingFloor ?? null,
    productionWorstShade: s.productionLayout?.minimumAcrossPhases ?? null
  })) }, null, 2));
}

main();
