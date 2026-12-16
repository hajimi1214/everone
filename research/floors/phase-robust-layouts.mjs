// Exhaustive question: does any 2m-feasible narrow-zone layout pass a
// predeclared set of within-cell phases at 1m?
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePlan, candidatePositions } from '../../public/engine/analysis.mjs';
import { optimizeWithShadeFloor as optimizeFloor } from '../../public/engine/floor.mjs';
import { transmissionAt } from '../../public/engine/geometry.mjs';
import { sunPosition } from '../../public/engine/solar.mjs';
import { cloneScene } from '../../public/presets.mjs';
import { validateProject } from '../../public/project.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const root = resolve(directory, '../..');
const parameters = {
  scenario: 'default fictional courtyard; every zone width/depth multiplied by 0.75',
  threshold: 0.05,
  kind: 'sail',
  facilityLimit: 2,
  searchCellSizeMetres: 2,
  phaseCellSizeMetres: 1,
  phaseFractions: [0, 0.25, 0.5, 0.75],
  phases: 16,
  stepMinutes: 30,
  feasibility: 'All active groups shadeFraction >= 0.05 at the 2m aligned search, then independently at every 1m phase; no rounding or tolerance.',
  phaseGeometry: 'Same area-preserving zone-clipped midpoint lattice and phase convention as phase-sensitivity.mjs; fixed layout, not re-optimized per phase.',
  selection: 'All 0-, 1- and 2-facility combinations from production candidate centers; retain every 2m-feasible layout.'
};
const sourcePaths = [
  'public/presets.mjs', 'public/project.mjs', 'public/engine/analysis.mjs',
  'public/engine/floor.mjs', 'public/engine/geometry.mjs', 'public/engine/solar.mjs',
  'research/floors/phase-sensitivity.mjs', 'research/floors/phase-robust-layouts.mjs'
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
  scene.zones.forEach(zone => { zone.width *= 0.75; zone.depth *= 0.75; });
  scene.id = 'phase-robust-narrow-zones';
  scene.title += ' / narrower zones';
  const issues = validateProject(scene);
  assert.deepEqual(issues, [], JSON.stringify(issues));
  return scene;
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

function zoneCells(zone, size, xFraction, zFraction) {
  const xs = axisCells(zone.x - zone.width / 2, zone.x + zone.width / 2, size, xFraction);
  const zs = axisCells(zone.z - zone.depth / 2, zone.z + zone.depth / 2, size, zFraction);
  return zs.flatMap(z => xs.map(x => ({ x: x.center, z: z.center, area: x.length * z.length })));
}

function daylightIntervals(zone) {
  const start = Math.max(6, zone.start);
  const end = Math.min(20, zone.end);
  const result = [];
  for (let from = start; from < end - epsilon; from += 0.5) {
    const to = Math.min(end, from + 0.5);
    result.push({ midpoint: (from + to) / 2, duration: to - from });
  }
  return result;
}

function analyzeAtPhase(scene, objects, phaseX, phaseZ) {
  const zones = scene.zones.map(zone => {
    const cells = zoneCells(zone, parameters.phaseCellSizeMetres, phaseX, phaseZ);
    const area = cells.reduce((sum, cell) => sum + cell.area, 0);
    let exposureHours = 0;
    let scheduledHours = 0;
    for (const interval of daylightIntervals(zone)) {
      const sun = sunPosition(scene.site, interval.midpoint);
      if (sun.up <= 0 || sun.altitude <= 0) continue;
      scheduledHours += interval.duration;
      let weightedTransmission = 0;
      for (const cell of cells) {
        weightedTransmission += transmissionAt(cell.x, cell.z, objects, sun) * cell.area;
      }
      exposureHours += weightedTransmission / area * interval.duration;
    }
    exposureHours = Math.max(0, Math.min(scheduledHours, exposureHours));
    return {
      id: zone.id,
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
    zones
  };
}

function candidateCenters(scene) {
  const width = 6;
  const depth = 6;
  const spacing = Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8);
  return candidatePositions(scene, width, depth, spacing).filter(candidate => !scene.objects.some(object => (
    !object.added && object.kind === 'building'
    && Math.abs(candidate.x - object.x) < (width + object.width) / 2 - epsilon
    && Math.abs(candidate.z - object.z) < (depth + object.depth) / 2 - epsilon
  )));
}

function makeFacilities(scene, centers, indices, count = parameters.facilityLimit) {
  const used = new Set([...scene.objects, ...scene.zones].map(record => record.id));
  const facilityIds = [];
  for (let index = 0; index < count; index += 1) {
    let id = `commonshade-sail-${index + 1}`;
    while (used.has(id)) id = `commonshade-sail-${index + 1}-${used.size}`;
    used.add(id);
    facilityIds.push(id);
  }
  return indices.map((centerIndex, facilityIndex) => ({
    id: facilityIds[facilityIndex], kind: 'sail',
    x: centers[centerIndex].x, z: centers[centerIndex].z,
    width: 6, depth: 6, height: 3.5, transmission: 0, added: true
  }));
}

function summarizeLayout(scene, indices, facilities, coarse) {
  const fixed = scene.objects.filter(object => !object.added);
  const proposalScene = { ...scene, objects: [...fixed, ...facilities] };
  const phases = [];
  for (const phaseXFraction of parameters.phaseFractions) {
    for (const phaseZFraction of parameters.phaseFractions) {
      const assessment = analyzeAtPhase(scene, proposalScene.objects, phaseXFraction, phaseZFraction);
      phases.push({
        index: phases.length,
        phaseXFraction,
        phaseZFraction,
        phaseXMetres: phaseXFraction * parameters.phaseCellSizeMetres,
        phaseZMetres: phaseZFraction * parameters.phaseCellSizeMetres,
        ...assessment
      });
    }
  }
  const activeCoarseShades = scene.zones.flatMap((zone, index) => (
    zone.people > 0 && coarse.zones[index].scheduledHours > 0
      ? [coarse.zones[index].shadeFraction] : []
  ));
  assert.ok(activeCoarseShades.length > 0);
  return {
    candidateIndices: indices,
    facilities,
    totalPersonHoursAt2m: coarse.totalPersonHours,
    minimumShadeFractionAt2m: Math.min(...activeCoarseShades),
    phasesMeetingFloor: phases.filter(phase => phase.meetsFloor).length,
    phaseCount: phases.length,
    robustAtEveryPhase: phases.every(phase => phase.meetsFloor),
    minimumAcrossPhases: Math.min(...phases.map(phase => phase.minimumShadeFraction)),
    maximumAcrossPhases: Math.max(...phases.map(phase => phase.minimumShadeFraction)),
    phases
  };
}

function calculate(scene) {
  const centers = candidateCenters(scene);
  assert.equal(centers.length, 125);
  const fixed = scene.objects.filter(object => !object.added);
  const options = { stepMinutes: parameters.stepMinutes, cellSize: parameters.searchCellSizeMetres, grid: false };
  const baseline = analyzePlan({ ...scene, objects: fixed }, options);
  const coarseFeasibleLayouts = [];
  let evaluated = 0;

  function consider(indices) {
    const facilities = makeFacilities(scene, centers, indices);
    const proposal = analyzePlan({ ...scene, objects: [...fixed, ...facilities] }, options);
    evaluated += 1;
    const active = scene.zones.map((zone, index) => ({ ...proposal.zones[index], people: zone.people }))
      .filter(zone => zone.people > 0 && zone.scheduledHours > 0);
    if (active.length && active.every(zone => zone.shadeFraction >= parameters.threshold)) {
      coarseFeasibleLayouts.push(summarizeLayout(scene, indices, facilities, proposal));
    }
  }

  consider([]);
  for (let first = 0; first < centers.length; first += 1) consider([first]);
  for (let first = 0; first < centers.length; first += 1) {
    for (let second = first; second < centers.length; second += 1) consider([first, second]);
  }
  assert.equal(evaluated, 8001);

  const production = optimizeFloor(scene, {
    minimumShadeFraction: parameters.threshold,
    count: parameters.facilityLimit,
    kind: parameters.kind
  });
  assert.equal(production.status, 'feasible');
  const productionIndices = production.objects.filter(object => object.added).map(object => (
    centers.findIndex(center => center.x === object.x && center.z === object.z)
  )).sort((a, b) => a - b);
  assert.ok(coarseFeasibleLayouts.some(layout => JSON.stringify(layout.candidateIndices) === JSON.stringify(productionIndices)));
  const productionBase = production.objects.filter(object => object.added);
  const oneExtraFacilityLayouts = centers.map((center, centerIndex) => {
    const third = makeFacilities(scene, centers, [...productionIndices, centerIndex], parameters.facilityLimit + 1);
      const extra = third.at(-1);
      const objects = [...fixed, ...productionBase, extra];
      const proposal2m = analyzePlan({ ...scene, objects }, options);
      const phaseRecords = [];
      for (const phaseXFraction of parameters.phaseFractions) {
        for (const phaseZFraction of parameters.phaseFractions) {
          phaseRecords.push({
            phaseXFraction,
            phaseZFraction,
            ...analyzeAtPhase(scene, objects, phaseXFraction, phaseZFraction)
          });
        }
      }
      const marginValues = phaseRecords.flatMap(phase => phase.zones
        .filter(zone => zone.people > 0 && zone.scheduledHours > 0)
        .map(zone => zone.shadeFraction - parameters.threshold));
      return {
        candidateIndex: centerIndex,
        facility: extra,
        totalPersonHoursAt2m: proposal2m.totalPersonHours,
        phasesMeetingFloor: phaseRecords.filter(phase => phase.meetsFloor).length,
        robustAtEveryPhase: phaseRecords.every(phase => phase.meetsFloor),
        minimumGroupMarginAcrossPhases: Math.min(...marginValues),
        phaseRecords
      };
    });
    const robustThirdFacilityLayouts = oneExtraFacilityLayouts.filter(layout => layout.robustAtEveryPhase)
      .sort((a, b) => a.totalPersonHoursAt2m - b.totalPersonHoursAt2m
        || b.minimumGroupMarginAcrossPhases - a.minimumGroupMarginAcrossPhases);
  const robust = coarseFeasibleLayouts.filter(layout => layout.robustAtEveryPhase);
  const byPassCount = Array.from({ length: parameters.phases + 1 }, (_, index) => ({
    phasesMeetingFloor: index,
    layouts: coarseFeasibleLayouts.filter(layout => layout.phasesMeetingFloor === index).length
  })).filter(row => row.layouts > 0);
  const bestMinimum = coarseFeasibleLayouts.reduce((best, layout) => (
    layout.minimumAcrossPhases > best.minimumAcrossPhases + 1e-12
      || (Math.abs(layout.minimumAcrossPhases - best.minimumAcrossPhases) <= 1e-12
        && layout.totalPersonHoursAt2m < best.totalPersonHoursAt2m)
      ? layout : best
  ), coarseFeasibleLayouts[0]);
  const worst = coarseFeasibleLayouts.reduce((best, layout) => layout.minimumAcrossPhases < best.minimumAcrossPhases ? layout : best, coarseFeasibleLayouts[0]);
  const baselineAnalysis = analyzePlan({ ...scene, objects: fixed }, options);
  const bestRobustCandidate = robust.slice().sort((a, b) => a.totalPersonHoursAt2m - b.totalPersonHoursAt2m)[0] ?? null;
  return {
    input: scene,
    parameters,
    search: {
      candidateCenters: centers.length,
      totalLayoutsEvaluated: evaluated,
      coarseFeasibleLayouts: coarseFeasibleLayouts.length,
      robustLayoutsAtAll1mPhases: robust.length,
      layoutCountsByNumberOfPassingPhases: byPassCount,
      bestWorstPhaseMinimumShadeFraction: bestMinimum.minimumAcrossPhases,
      bestWorstPhaseCandidateIndices: bestMinimum.candidateIndices,
      worstLayoutMinimumShadeFractionAcrossPhases: worst.minimumAcrossPhases,
      worstLayoutCandidateIndices: worst.candidateIndices,
      productionLayoutCandidateIndices: productionIndices,
      baselinePersonHoursAt2m: baselineAnalysis.totalPersonHours,
      bestRobustLayout: bestRobustCandidate,
      testedOneExtraFacilityPositions: oneExtraFacilityLayouts.length,
      robustOneExtraFacilityPositions: robustThirdFacilityLayouts.length,
      bestOneExtraFacilityRobustPosition: robustThirdFacilityLayouts[0] ?? null
    },
    coarseFeasibleLayouts,
    oneExtraFacilityLayouts
  };
}

function verifyOutput(path) {
  const stored = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(stored.parameters, parameters);
  assert.deepEqual(stored.sources, sourceRecords());
  assert.deepEqual(stored.result, calculate(makeScene()));
  console.log(`VERIFIED ${stored.result.search.coarseFeasibleLayouts} layouts × 16 phases; source hashes and every phase outcome match.`);
}

function outputPath(name) {
  const path = resolve(root, name);
  const within = relative(directory, path);
  assert.ok(within && !within.startsWith(`..${sep}`) && !isAbsolute(within));
  assert.equal(dirname(path), directory);
  assert.ok(path.endsWith('.json'));
  return path;
}

function renderMarkdown(result, outputBasename) {
  const search = result.search;
  const histogram = search.layoutCountsByNumberOfPassingPhases
    .map(row => `| ${row.phasesMeetingFloor}/16 | ${row.layouts} |`).join('\n');
  const production = result.coarseFeasibleLayouts.find(layout => (
    JSON.stringify(layout.candidateIndices) === JSON.stringify(search.productionLayoutCandidateIndices)
  ));
  const passCounts = production.phases.map(phase => `${phase.phaseXFraction},${phase.phaseZFraction}:${phase.meetsFloor ? 'pass' : 'fail'}`).join('; ');
  return `# Phase-robust alternatives at one finer resolution\n\n` +
    `All ${search.coarseFeasibleLayouts} layouts that passed the aligned 2m 5% search in the narrower-zone scenario were checked at 1m across the same 16 predeclared phase pairs. The layout was fixed across phases; no phase-specific optimization was used.\n\n` +
    `Layouts passing all 16 1m phases: **${search.robustLayoutsAtAll1mPhases}**. Best worst-phase minimum shade among these layouts: ${(100 * search.bestWorstPhaseMinimumShadeFraction).toFixed(3)}%. The phase counts are a designed quadrature set, not probabilities.\n\n` +
    `| Number of 1m phases meeting the floor | Layouts |\n|---:|---:|\n${histogram}\n\n` +
    `The production-selected layout indices ${JSON.stringify(search.productionLayoutCandidateIndices)} passed ${production.phasesMeetingFloor}/16 phases; its worst-group shade ranged from ${(100 * production.minimumAcrossPhases).toFixed(3)}% to ${(100 * production.maximumAcrossPhases).toFixed(3)}%. Outcomes by phase pair: ${passCounts}.\n\n` +
    `Adding one third sail while retaining the production pair was screened at all ${search.testedOneExtraFacilityPositions} candidate centers. Positions meeting the 1m floor in every phase: **${search.robustOneExtraFacilityPositions}**${search.bestOneExtraFacilityRobustPosition ? `; the lowest 2m person-hour robust placement is at (${search.bestOneExtraFacilityRobustPosition.facility.x}, ${search.bestOneExtraFacilityRobustPosition.facility.z})` : ''}.\n\n` +
    `This result concerns one selected fictional geometry, a finite candidate set, one 5% threshold and 1m phase perturbations. It is not a site-wide failure rate, an error bound, or evidence that a phase passing estimate is physically true. Finer spatial quadrature does not validate solar geometry, the 30m time step, occupancy assumptions or site inputs.\n\n` +
    `Reproduce with a new output file and verify this archived result:\n\n\`\`\`sh\nnode research/floors/phase-robust-layouts.mjs --preflight\nnode research/floors/phase-robust-layouts.mjs --out research/floors/phase-robust-layouts-reproduction.json\nnode research/floors/phase-robust-layouts.mjs --verify research/floors/${outputBasename}\n\`\`\`\n`;
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--verify' && args.length === 2) {
    verifyOutput(outputPath(args[1]));
    return;
  }
  const preflightOnly = args.length === 1 && args[0] === '--preflight';
  assert.ok(preflightOnly || (args.length === 2 && args[0] === '--out'),
    'Usage: node research/floors/phase-robust-layouts.mjs --preflight | --out research/floors/NEW.json | --verify research/floors/EXISTING.json');
  const path = preflightOnly ? null : outputPath(args[1]);
  const mdPath = path?.replace(/\.json$/, '.md');
  for (const target of [path, mdPath].filter(Boolean)) assert.ok(!existsSync(target), `Refusing to overwrite ${target}`);
  const sources = sourceRecords();
  const scene = makeScene();
  console.log(JSON.stringify({
    preflight: 'passed',
    inputPath: resolve(root, 'public/presets.mjs#narrower-zones'),
    outputPaths: [path, mdPath].filter(Boolean),
    layoutsToScreen: 8001,
    maximumPhaseEvaluations: 272 * parameters.phases,
    parameters
  }, null, 2));
  if (preflightOnly) return;
  const started = Date.now();
  const result = calculate(scene);
  assert.deepEqual(sourceRecords(), sources, 'source changed during computation; no output written');
  const output = {
    experiment: 'phase-robust-shade-floor-layout-enumeration-v1',
    createdAt: new Date().toISOString(),
    nodeVersion: process.version,
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    parameters,
    sources,
    durationMilliseconds: Date.now() - started,
    result
  };
  writeFileSync(path, `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(mdPath, renderMarkdown(result, relative(directory, path)), { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({
    outputs: [path, mdPath],
    totalLayoutsEvaluated: result.search.totalLayoutsEvaluated,
    coarseFeasibleLayouts: result.search.coarseFeasibleLayouts,
    robustLayoutsAtAll1mPhases: result.search.robustLayoutsAtAll1mPhases,
    testedOneExtraFacilityPositions: result.search.testedOneExtraFacilityPositions,
    robustOneExtraFacilityPositions: result.search.robustOneExtraFacilityPositions,
    bestOneExtraFacilityRobustPosition: result.search.bestOneExtraFacilityRobustPosition
      ? { facility: result.search.bestOneExtraFacilityRobustPosition.facility,
          totalPersonHoursAt2m: result.search.bestOneExtraFacilityRobustPosition.totalPersonHoursAt2m,
          minimumGroupMarginAcrossPhases: result.search.bestOneExtraFacilityRobustPosition.minimumGroupMarginAcrossPhases }
      : null,
    layoutCountsByNumberOfPassingPhases: result.search.layoutCountsByNumberOfPassingPhases,
    bestWorstPhaseMinimumShadeFraction: result.search.bestWorstPhaseMinimumShadeFraction,
    bestWorstPhaseCandidateIndices: result.search.bestWorstPhaseCandidateIndices,
    productionLayoutCandidateIndices: result.search.productionLayoutCandidateIndices
  }, null, 2));
}

main();
