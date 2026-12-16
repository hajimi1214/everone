// Post-hoc transfer check on the pre-existing shifted-zone synthetic variant.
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
  scenario: 'pre-existing shifted-zones variant: all three group centers +0.75m east and +0.5m south',
  threshold: 0.05,
  kind: 'sail',
  facilityLimit: 2,
  extraFacilities: 1,
  stepMinutes: 30,
  searchCellSizeMetres: 2,
  phaseCellSizeMetres: 1,
  phaseFractions: [0, 0.25, 0.5, 0.75],
  phases: 16,
  selection: 'Post-hoc transfer check after the narrower-zone result; one production-selected two-sail layout, then each third-sail candidate tested while retaining that pair.',
  phaseGeometry: 'Area-preserving zone-clipped midpoint cells shifted by independent x/z fractions of 1m; no per-phase re-optimization.'
};
const sourcePaths = [
  'public/presets.mjs', 'public/project.mjs', 'public/engine/analysis.mjs',
  'public/engine/floor.mjs', 'public/engine/geometry.mjs', 'public/engine/solar.mjs',
  'research/floors/phase-robust-layouts.mjs', 'research/floors/phase-robust-shifted.mjs'
];
const epsilon = 1e-10;

function sourceRecords() {
  return sourcePaths.map(path => {
    const bytes = readFileSync(resolve(root, path));
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), utf8: bytes.toString('utf8') };
  });
}

function makeScene() {
  const scene = cloneScene();
  assert.deepEqual(scene.zones.map(zone => zone.id), ['older-rest', 'child-play', 'bus-queue']);
  scene.zones.forEach(zone => { zone.x += 0.75; zone.z += 0.5; });
  scene.id = 'phase-robust-shifted-zones';
  scene.title += ' / shifted zones';
  const issues = validateProject(scene);
  assert.deepEqual(issues, [], JSON.stringify(issues));
  return scene;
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

function phaseAnalysis(scene, objects, phaseXFraction, phaseZFraction) {
  const zones = scene.zones.map(zone => {
    const xs = axisCells(zone.x - zone.width / 2, zone.x + zone.width / 2, 1, phaseXFraction);
    const zs = axisCells(zone.z - zone.depth / 2, zone.z + zone.depth / 2, 1, phaseZFraction);
    const cells = zs.flatMap(z => xs.map(x => ({ x: x.center, z: z.center, area: x.length * z.length })));
    const area = cells.reduce((sum, cell) => sum + cell.area, 0);
    const intervals = [];
    for (let from = Math.max(6, zone.start); from < Math.min(20, zone.end) - epsilon; from += 0.5) {
      const to = Math.min(Math.min(20, zone.end), from + 0.5);
      intervals.push({ midpoint: (from + to) / 2, duration: to - from });
    }
    let exposureHours = 0;
    let scheduledHours = 0;
    for (const interval of intervals) {
      const sun = sunPosition(scene.site, interval.midpoint);
      if (sun.up <= 0 || sun.altitude <= 0) continue;
      scheduledHours += interval.duration;
      let total = 0;
      for (const cell of cells) total += transmissionAt(cell.x, cell.z, objects, sun) * cell.area;
      exposureHours += total / area * interval.duration;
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
    minimumShadeFraction: Math.min(...active.map(zone => zone.shadeFraction)),
    meetsFloor: active.every(zone => zone.shadeFraction >= parameters.threshold),
    failedZoneIds: active.filter(zone => zone.shadeFraction < parameters.threshold).map(zone => zone.id),
    zones: zones.map(zone => ({ ...zone,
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
  return centers.filter(center => !buildings.some(building => (
    Math.abs(center.x - building.x) < (6 + building.width) / 2 - epsilon
    && Math.abs(center.z - building.z) < (6 + building.depth) / 2 - epsilon
  )));
}

function facilitiesFor(scene, positions, count) {
  const usedIds = new Set([...scene.objects, ...scene.zones].map(record => record.id));
  let firstId = 'commonshade-sail-1';
  while (usedIds.has(firstId)) firstId = `commonshade-${firstId}`;
  usedIds.add(firstId);
  let secondId = 'commonshade-sail-2';
  while (usedIds.has(secondId)) secondId = `commonshade-${secondId}`;
  usedIds.add(secondId);
  let thirdId = 'commonshade-sail-3';
  while (usedIds.has(thirdId)) thirdId = `commonshade-${thirdId}`;
  return positions.slice(0, count).map((position, index) => ({
    id: [firstId, secondId, thirdId][index], kind: 'sail', x: position.x, z: position.z,
    width: 6, depth: 6, height: 3.5, transmission: 0, added: true
  }));
}

function assessFixed(scene, objects) {
  const analyses = [];
  for (const x of parameters.phaseFractions) {
    for (const z of parameters.phaseFractions) analyses.push({
      phaseXFraction: x, phaseZFraction: z,
      ...phaseAnalysis(scene, objects, x, z)
    });
  }
  return {
    phasesMeetingFloor: analyses.filter(phase => phase.meetsFloor).length,
    robustAtEveryPhase: analyses.every(phase => phase.meetsFloor),
    minimumAcrossPhases: Math.min(...analyses.map(phase => phase.minimumShadeFraction)),
    maximumAcrossPhases: Math.max(...analyses.map(phase => phase.minimumShadeFraction)),
    phases: analyses
  };
}

function calculate(scene) {
  const floor = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: parameters.threshold, count: parameters.facilityLimit, kind: parameters.kind
  });
  assert.equal(floor.status, 'feasible');
  const floorObjects = floor.objects.filter(object => object.added);
  const baselineObjects = floor.objects.filter(object => !object.added);
  const zero = phaseAnalysis(scene, floor.objects, 0, 0);
  const standard = analyzePlan({ ...scene, objects: floor.objects }, {
    stepMinutes: 30, cellSize: 1, grid: false
  });
  for (let index = 0; index < scene.zones.length; index += 1) {
    assert.ok(Math.abs(zero.zones[index].shadeFraction - standard.zones[index].shadeFraction) <= 1e-9,
      `zero phase parity failed for ${scene.zones[index].id}`);
  }
  const chosenPair = assessFixed(scene, floor.objects);
  const centers = candidateCenters(scene);
  const thirdCandidates = centers.map((center, index) => {
    const third = facilitiesFor(scene, [...floorObjects, center], 3).at(-1);
    const objects = [...baselineObjects, ...floorObjects, third];
    const coarse = analyzePlan({ ...scene, objects }, {
      stepMinutes: 30, cellSize: parameters.searchCellSizeMetres, grid: false
    });
    const phases = assessFixed(scene, objects);
    return {
      candidateIndex: index,
      facility: third,
      totalPersonHoursAt2m: coarse.totalPersonHours,
      minimumShadeFractionAt2m: Math.min(...coarse.zones.flatMap((zone, zoneIndex) => (
        scene.zones[zoneIndex].people > 0 && zone.scheduledHours > 0 ? [zone.shadeFraction] : []
      ))),
      ...phases
    };
  });
  const robustThirdFacilities = thirdCandidates.filter(candidate => candidate.robustAtEveryPhase)
    .sort((a, b) => a.totalPersonHoursAt2m - b.totalPersonHoursAt2m
      || b.minimumAcrossPhases - a.minimumAcrossPhases);
  const baseline2m = analyzePlan({ ...scene, objects: baselineObjects }, {
    stepMinutes: 30, cellSize: parameters.searchCellSizeMetres, grid: false
  });
  return {
    input: scene,
    fixedTwoFacilityLayout: floorObjects,
    coarseFloorSearch: {
      status: floor.status,
      evaluated: floor.evaluated,
      minimumShadeFraction: floor.minimumShadeFraction,
      totalPersonHours: floor.comparison.proposal.totalPersonHours,
      avoidedPersonHours: floor.comparison.avoidedPersonHours,
      explanation: floor.explanation
    },
    twoFacilityPhaseAssessment: chosenPair,
    baselinePersonHoursAt2m: baseline2m.totalPersonHours,
    testedThirdCenters: centers.length,
    robustThirdCenters: robustThirdFacilities.length,
    bestRobustThirdFacility: robustThirdFacilities[0] ?? null,
    thirdCandidateSummaries: thirdCandidates.map(({ phases, ...summary }) => summary)
  };
}

function verify(path) {
  const stored = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(stored.parameters, parameters);
  assert.deepEqual(stored.sources, sourceRecords());
  assert.deepEqual(stored.result, calculate(makeScene()));
  console.log(`VERIFIED shifted-zone scenario: 16 fixed-pair phases and ${stored.result.testedThirdCenters} third-facility positions.`);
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
  const fixed = result.twoFacilityPhaseAssessment;
  const robust = result.bestRobustThirdFacility;
  const rows = fixed.phases.map(phase => `| ${phase.phaseXFraction}, ${phase.phaseZFraction} | ${phase.minimumShadeFraction.toFixed(6)} | ${phase.meetsFloor ? 'pass' : `fail: ${phase.failedZoneIds.join(', ')}`} |`).join('\n');
  return `# Shifted-zone phase-robust transfer check\n\n` +
    `This post-hoc transfer check shifts all activity centers +0.75m east and +0.5m south. The 2m/30min floor optimizer selects a fixed two-sail layout; that layout is assessed at sixteen predeclared 1m grid phases. The same pair is then held fixed while each of 125 candidate centers is tested for one additional sail. This is a second synthetic variant, not independent real-site validation.\n\n` +
    `The fixed two-sail proposal passes **${fixed.phasesMeetingFloor}/16** phases. At 2m it reduces total direct-sun exposure by ${result.coarseFloorSearch.avoidedPersonHours.toFixed(3)} person-hours. Adding a third sail yields ${result.robustThirdCenters} positions that pass all phases${robust ? `; the lowest 2m total-exposure robust placement is (${robust.facility.x}, ${robust.facility.z}), with ${robust.totalPersonHoursAt2m.toFixed(3)} person-hours` : ''}.\n\n` +
    `| 1m grid phase (x,z) in cell fractions | Worst-group shade | Result |\n|---|---:|---|\n${rows}\n\n` +
    `Phase samples are designed perturbations, not probabilities or confidence intervals. Fine spatial sampling does not validate solar geometry, 30m temporal quadrature, activity counts/schedules, field geometry, comfort or health. All conclusions remain conditional on this model and the explicitly selected candidate set.\n\n` +
    `Reproduce with a new output name:\n\n\`\`\`sh\nnode research/floors/phase-robust-shifted.mjs --preflight\nnode research/floors/phase-robust-shifted.mjs --out research/floors/phase-robust-shifted-reproduction.json\nnode research/floors/phase-robust-shifted.mjs --verify research/floors/${outputBasename}\n\`\`\`\n`;
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--verify' && args.length === 2) { verify(outputPath(args[1])); return; }
  const preflightOnly = args.length === 1 && args[0] === '--preflight';
  assert.ok(preflightOnly || (args.length === 2 && args[0] === '--out'),
    'Usage: node research/floors/phase-robust-shifted.mjs --preflight | --out research/floors/NEW.json | --verify research/floors/EXISTING.json');
  const path = preflightOnly ? null : outputPath(args[1]);
  const mdPath = path?.replace(/\.json$/, '.md');
  for (const target of [path, mdPath].filter(Boolean)) assert.ok(!existsSync(target), `Refusing to overwrite ${target}`);
  const sources = sourceRecords();
  const scene = makeScene();
  console.log(JSON.stringify({ preflight: 'passed', outputPaths: [path, mdPath].filter(Boolean),
    inputs: [resolve(root, 'public/presets.mjs'), resolve(root, 'public/engine/floor.mjs')], parameters }, null, 2));
  if (preflightOnly) return;
  const started = Date.now();
  const result = calculate(scene);
  assert.deepEqual(sourceRecords(), sources, 'source changed during run; outputs not written');
  const output = {
    experiment: 'shifted-zone-shade-floor-phase-robustness-v1',
    createdAt: new Date().toISOString(),
    nodeVersion: process.version,
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    parameters, sources, durationMilliseconds: Date.now() - started, result
  };
  writeFileSync(path, `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(mdPath, markdown(result, relative(directory, path)), { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ outputs: [path, mdPath], twoFacilityPhasesPassing: result.twoFacilityPhaseAssessment.phasesMeetingFloor,
    robustThirdCenters: result.robustThirdCenters, bestRobustThirdFacility: result.bestRobustThirdFacility?.facility }, null, 2));
}

main();
