// Compare zone-reset and common-site-origin spatial quadrature on fixed layouts.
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
  scenarios: ['full-centered', 'full-shifted', 'narrow-centered', 'narrow-shifted'],
  footprintScales: [1, 0.75],
  translationsMetres: [[0, 0], [0.75, 0.5]],
  threshold: 0.05,
  facilityKind: 'sail',
  facilityLimit: 2,
  cellSizeMetres: 1,
  stepMinutes: 30,
  phaseFractions: [0, 0.25, 0.5, 0.75],
  phaseCount: 16,
  localGridDefinition: 'Each zone starts its own clipped cell lattice at its west/north boundary.',
  globalGridDefinition: 'One lattice covers the site bounds from a common origin (0,0) shifted by phase fractions; each zone clips intersections with that lattice and preserves edge area.',
  selection: 'The production floor layout is fixed per scenario; no layout is selected or re-optimized under either quadrature.'
};
const sourcePaths = [
  'public/presets.mjs', 'public/project.mjs', 'public/engine/analysis.mjs',
  'public/engine/floor.mjs', 'public/engine/geometry.mjs', 'public/engine/solar.mjs',
  'research/floors/global-grid-phase.mjs'
];
const epsilon = 1e-10;

function sourceRecords() {
  return sourcePaths.map(path => {
    const bytes = readFileSync(resolve(root, path));
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), utf8: bytes.toString('utf8') };
  });
}

function makeScenarios() {
  return [
    ['full-centered', 1, 0, 0], ['full-shifted', 1, 0.75, 0.5],
    ['narrow-centered', 0.75, 0, 0], ['narrow-shifted', 0.75, 0.75, 0.5]
  ].map(([id, scale, shiftX, shiftZ]) => {
    const scene = cloneScene();
    scene.zones.forEach(zone => {
      zone.width *= scale;
      zone.depth *= scale;
      zone.x += shiftX;
      zone.z += shiftZ;
    });
    scene.id = `global-phase-${id}`;
    scene.title += ` / ${id}`;
    assert.deepEqual(validateProject(scene), []);
    return { id, scale, shiftX, shiftZ, scene };
  });
}

function clippedCells(start, end, size, phaseFraction, globalOrigin) {
  const origin = globalOrigin + phaseFraction * size;
  const first = Math.floor((start - origin) / size) - 1;
  const last = Math.ceil((end - origin) / size) + 1;
  const cells = [];
  for (let index = first; index <= last; index += 1) {
    const left = origin + index * size;
    const right = left + size;
    const from = Math.max(start, left);
    const to = Math.min(end, right);
    if (to - from > epsilon) cells.push({ center: (from + to) / 2, length: to - from });
  }
  return cells;
}

function phaseAnalysis(scene, objects, phaseX, phaseZ, mode) {
  const zones = scene.zones.map(zone => {
    const left = zone.x - zone.width / 2;
    const right = zone.x + zone.width / 2;
    const top = zone.z - zone.depth / 2;
    const bottom = zone.z + zone.depth / 2;
    const xs = mode === 'global'
      ? clippedCells(left, right, parameters.cellSizeMetres, phaseX, 0)
      : clippedCells(left, right, parameters.cellSizeMetres, phaseX, left);
    const zs = mode === 'global'
      ? clippedCells(top, bottom, parameters.cellSizeMetres, phaseZ, 0)
      : clippedCells(top, bottom, parameters.cellSizeMetres, phaseZ, top);
    const cells = zs.flatMap(z => xs.map(x => ({ x: x.center, z: z.center, area: x.length * z.length })));
    const area = cells.reduce((sum, cell) => sum + cell.area, 0);
    let exposureHours = 0;
    let scheduledHours = 0;
    const start = Math.max(6, zone.start);
    const end = Math.min(20, zone.end);
    for (let from = 6 + Math.floor((start - 6) / 0.5) * 0.5; from < end - epsilon; from += 0.5) {
      const clippedStart = Math.max(start, from);
      const clippedEnd = Math.min(end, from + 0.5);
      if (clippedEnd - clippedStart <= epsilon) continue;
      const sun = sunPosition(scene.site, (clippedStart + clippedEnd) / 2);
      if (sun.up <= 0 || sun.altitude <= 0) continue;
      const duration = clippedEnd - clippedStart;
      scheduledHours += duration;
      let weighted = 0;
      for (const cell of cells) weighted += transmissionAt(cell.x, cell.z, objects, sun) * cell.area;
      exposureHours += weighted / area * duration;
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
    zones: zones.map(zone => ({ ...zone,
      marginPercentagePoints: zone.people > 0 && zone.scheduledHours > 0
        ? (zone.shadeFraction - parameters.threshold) * 100 : null,
      meetsFloor: zone.people > 0 && zone.scheduledHours > 0
        ? zone.shadeFraction >= parameters.threshold : null
    }))
  };
}

function phaseSet(scene, objects, mode) {
  const phases = [];
  for (const phaseXFraction of parameters.phaseFractions) {
    for (const phaseZFraction of parameters.phaseFractions) {
      phases.push({ phaseXFraction, phaseZFraction,
        ...phaseAnalysis(scene, objects, phaseXFraction, phaseZFraction, mode) });
    }
  }
  return {
    phasesMeetingFloor: phases.filter(phase => phase.meetsFloor).length,
    robustAtEveryPhase: phases.every(phase => phase.meetsFloor),
    minimumAcrossPhases: Math.min(...phases.map(phase => phase.minimumShadeFraction)),
    maximumAcrossPhases: Math.max(...phases.map(phase => phase.minimumShadeFraction)),
    meanPersonHours: phases.reduce((sum, phase) => sum + phase.totalPersonHours, 0) / phases.length,
    phases
  };
}

function comparePhaseSets(local, global) {
  return {
    floorPassDifference: global.phasesMeetingFloor - local.phasesMeetingFloor,
    robustDifference: Number(global.robustAtEveryPhase) - Number(local.robustAtEveryPhase),
    minimumShadeDifferenceAtPhaseZero: global.phases[0].minimumShadeFraction - local.phases[0].minimumShadeFraction,
    maximumShadeDifferenceAcrossPhases: global.maximumAcrossPhases - local.maximumAcrossPhases,
    meanPersonHoursDifference: global.meanPersonHours - local.meanPersonHours
  };
}

function calculateScenario(scenario) {
  const { scene } = scenario;
  const floor = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: parameters.threshold, count: parameters.facilityLimit, kind: parameters.facilityKind
  });
  assert.equal(floor.status, 'feasible');
  const objects = floor.objects;
  const production = analyzePlan({ ...scene, objects }, { stepMinutes: 30, cellSize: 2, grid: false });
  const local = phaseSet(scene, objects, 'local');
  const global = phaseSet(scene, objects, 'global');
  const zeroGlobal = global.phases[0];
  const zeroLocal = local.phases[0];
  return {
    id: scenario.id,
    scale: scenario.scale,
    translationMetres: [scenario.shiftX, scenario.shiftZ],
    facilityObjects: objects.filter(object => object.added),
    production2m: {
      totalPersonHours: production.totalPersonHours,
      avoidedPersonHours: floor.comparison.avoidedPersonHours,
      zones: production.zones
    },
    localZoneResetPhases: local,
    globalSiteOriginPhases: global,
    localVsGlobal: comparePhaseSets(local, global),
    zeroPhaseParity: {
      localMinimumShade: zeroLocal.minimumShadeFraction,
      globalMinimumShade: zeroGlobal.minimumShadeFraction,
      localPersonHours: zeroLocal.totalPersonHours,
      globalPersonHours: zeroGlobal.totalPersonHours
    }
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
  console.log(`VERIFIED ${stored.result.scenarios.length} fixed layouts × 2 quadrature conventions × 16 phases.`);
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
    const local = scenario.localZoneResetPhases;
    const global = scenario.globalSiteOriginPhases;
    const delta = scenario.localVsGlobal;
    return `| ${scenario.id} | ${local.phasesMeetingFloor}/16 | ${global.phasesMeetingFloor}/16 | ${delta.floorPassDifference >= 0 ? '+' : ''}${delta.floorPassDifference} | ${(100 * local.minimumAcrossPhases).toFixed(3)}–${(100 * local.maximumAcrossPhases).toFixed(3)}% | ${(100 * global.minimumAcrossPhases).toFixed(3)}–${(100 * global.maximumAcrossPhases).toFixed(3)}% | ${delta.meanPersonHoursDifference.toFixed(4)} |`;
  }).join('\n');
  return `# Zone-reset versus common-site-origin spatial quadrature\n\n` +
    `The same four fixed production floor layouts are evaluated with sixteen 1m phase pairs under two spatial integration conventions. Zone-reset phases start the lattice at each activity rectangle's own boundary. Common-site-origin phases use one lattice origin at the scene's (0,0), then clip cells to each zone. Both preserve zone area and use the same 30-minute solar/time samples.\n\n` +
    `| Scenario | Zone-reset floor phases | Common-origin floor phases | Pass-count difference | Zone-reset worst-group range | Common-origin worst-group range | Mean person-hour difference (global−local) |\n|---|---:|---:|---:|---:|---:|---:|\n${rows}\n\n` +
    `The result separates boundary convention from a single per-zone phase interpretation. It remains a numerical quadrature comparison for four related fictional layouts, not an error bound, probability, truth estimate or field validation. Neither convention models temperature, UV, comfort, health or engineering suitability.\n\n` +
    `Reproduce with a new output file:\n\n\`\`\`sh\nnode research/floors/global-grid-phase.mjs --preflight\nnode research/floors/global-grid-phase.mjs --out research/floors/global-grid-phase-reproduction.json\nnode research/floors/global-grid-phase.mjs --verify research/floors/${outputBasename}\n\`\`\`\n`;
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--verify' && args.length === 2) { verify(outputPath(args[1])); return; }
  const preflightOnly = args.length === 1 && args[0] === '--preflight';
  assert.ok(preflightOnly || (args.length === 2 && args[0] === '--out'),
    'Usage: node research/floors/global-grid-phase.mjs --preflight | --out research/floors/NEW.json | --verify research/floors/EXISTING.json');
  const path = preflightOnly ? null : outputPath(args[1]);
  const mdPath = path?.replace(/\.json$/, '.md');
  for (const target of [path, mdPath].filter(Boolean)) assert.ok(!existsSync(target), `Refusing to overwrite ${target}`);
  const sources = sourceRecords();
  const scenarios = makeScenarios();
  console.log(JSON.stringify({ preflight: 'passed', scenarioIds: scenarios.map(s => s.id), outputPaths: [path, mdPath].filter(Boolean), parameters }, null, 2));
  if (preflightOnly) return;
  const started = Date.now();
  const result = calculate(scenarios);
  assert.deepEqual(sourceRecords(), sources, 'source changed during run; no output written');
  const output = {
    experiment: 'global-site-origin-vs-zone-reset-phase-v1',
    createdAt: new Date().toISOString(),
    nodeVersion: process.version,
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    parameters, sources, durationMilliseconds: Date.now() - started, result
  };
  writeFileSync(path, `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(mdPath, markdown(result, relative(directory, path)), { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ outputs: [path, mdPath], summaries: result.scenarios.map(s => ({
    id: s.id,
    localPasses: s.localZoneResetPhases.phasesMeetingFloor,
    globalPasses: s.globalSiteOriginPhases.phasesMeetingFloor,
    localWorst: s.localZoneResetPhases.minimumAcrossPhases,
    globalWorst: s.globalSiteOriginPhases.minimumAcrossPhases,
    meanPersonHourDifference: s.localVsGlobal.meanPersonHoursDifference
  })) }, null, 2));
}

main();
