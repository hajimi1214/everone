// Follow-up enumeration: can another layout satisfy the same floor at all
// three spatial resolutions without changing the candidate centers?
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePlan, candidatePositions } from '../../public/engine/analysis.mjs';
import { optimizeWithShadeFloor } from '../../public/engine/floor.mjs';
import { cloneScene } from '../../public/presets.mjs';
import { validateProject } from '../../public/project.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const root = resolve(directory, '../..');
const parameters = {
  scenario: 'default fictional courtyard; every zone footprint scaled to 75%, centers/counts/schedules unchanged',
  threshold: 0.05,
  kind: 'sail',
  facilityLimit: 2,
  facilityFootprintMetres: [6, 6],
  timeStepMinutes: 30,
  cellSizesMetres: [2, 1, 0.5],
  candidateLimit: 200,
  feasibility: 'Each active group must meet the threshold independently at every listed cell size; no rounding or tolerance.',
  ranking: 'Among robust-feasible layouts, minimize 2m total direct-sun person-hours; tie-break fewer facilities, then leximin shade fractions.',
  followUpSelection: 'Post-hoc diagnostic prompted by the narrower-zones 5% case; not independent validation.'
};
const sourcePaths = [
  'public/presets.mjs', 'public/project.mjs', 'public/engine/analysis.mjs',
  'public/engine/floor.mjs', 'public/engine/geometry.mjs', 'public/engine/solar.mjs',
  'research/floors/robust-alternatives.mjs'
];

function sourceRecords() {
  return sourcePaths.map(path => {
    const bytes = readFileSync(resolve(root, path));
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), utf8: bytes.toString('utf8') };
  });
}

function validateScene(scene, context) {
  const issues = validateProject(scene);
  for (const issue of issues) {
    throw new Error(`${context}: ${issue.path}, raw=${issue.raw}: ${issue.message}`);
  }
  assert.equal(issues.length, 0);
}

function inputScene() {
  const scene = cloneScene();
  assert.deepEqual(scene.zones.map(zone => zone.id), ['older-rest', 'child-play', 'bus-queue']);
  for (const zone of scene.zones) {
    zone.width *= 0.75;
    zone.depth *= 0.75;
  }
  scene.id = 'robust-floor-narrow-zones';
  scene.title += ' / narrower zones';
  validateScene(scene, 'public/presets.mjs#narrower-zones');
  return scene;
}

function overlapsBuilding(candidate, building) {
  return Math.abs(candidate.x - building.x) < (6 + building.width) / 2 - 1e-10
    && Math.abs(candidate.z - building.z) < (6 + building.depth) / 2 - 1e-10;
}

function makeSearchPlan(scene) {
  const spacing = Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8);
  const candidates = candidatePositions(scene, 6, 6, spacing)
    .filter(candidate => !scene.objects.some(object => !object.added
      && object.kind === 'building' && overlapsBuilding(candidate, object)));
  const evaluations = 1 + candidates.length + candidates.length * (candidates.length + 1) / 2;
  assert.ok(candidates.length <= parameters.candidateLimit);
  assert.equal(evaluations, 8001);
  return { spacing, candidates, evaluations };
}

function makeIds(scene) {
  const usedIds = new Set([...scene.objects, ...scene.zones].map(record => record.id));
  const next = sequence => {
    let id = `commonshade-sail-${sequence}`;
    while (usedIds.has(id)) id = `commonshade-sail-${++sequence}`;
    return id;
  };
  const ids = [];
  for (let sequence = 1; sequence <= 2; sequence += 1) {
    const id = next(sequence);
    usedIds.add(id);
    ids.push(id);
  }
  return ids;
}

function compareLeximin(left, right) {
  for (let index = 0; index < left.length; index += 1) {
    const difference = left[index] - right[index];
    if (Math.abs(difference) > 1e-9) return difference > 0 ? 1 : -1;
  }
  return 0;
}

function better(left, right) {
  if (!right) return true;
  const difference = left.totalPersonHoursAt2m - right.totalPersonHoursAt2m;
  if (Math.abs(difference) > 1e-9) return difference < 0;
  if (left.totalFacilities !== right.totalFacilities) return left.totalFacilities < right.totalFacilities;
  return compareLeximin(left.shadesAt2m, right.shadesAt2m) > 0;
}

function assess(scene, analysis, baseline, threshold) {
  const zones = analysis.zones.map((metric, index) => {
    const input = scene.zones[index];
    const active = input.people > 0 && metric.scheduledHours > 0;
    const margin = active ? metric.shadeFraction - threshold : null;
    return {
      id: metric.id,
      label: input.label,
      people: input.people,
      scheduledHours: metric.scheduledHours,
      shadeFraction: metric.shadeFraction,
      marginPercentagePoints: margin === null ? null : margin * 100,
      meetsFloor: margin === null ? null : margin >= 0
    };
  });
  return {
    cellSize: analysis.cellSize,
    totalPersonHours: analysis.totalPersonHours,
    avoidedPersonHours: Math.max(0, baseline.totalPersonHours - analysis.totalPersonHours),
    meetsFloor: zones.filter(zone => zone.meetsFloor !== null).every(zone => zone.meetsFloor),
    zones
  };
}

function recordLayout(scene, facilities, analyses, baselines, threshold) {
  const resolutions = parameters.cellSizesMetres.map((cellSize, index) => ({
    cellSize,
    ...assess(scene, analyses[index], baselines[index], threshold)
  }));
  return {
    facilities,
    totalFacilities: facilities.length,
    totalPersonHoursAt2m: resolutions[0].totalPersonHours,
    shadesAt2m: resolutions[0].zones.filter(zone => zone.meetsFloor !== null)
      .map(zone => zone.shadeFraction).sort((left, right) => left - right),
    meetsAt2m: resolutions[0].meetsFloor,
    meetsAllResolutions: resolutions.every(entry => entry.meetsFloor),
    resolutions
  };
}

function calculate(scene) {
  const plan = makeSearchPlan(scene);
  const fixedObjects = scene.objects.filter(object => !object.added);
  const fixedScene = { ...scene, objects: fixedObjects };
  const baselines = parameters.cellSizesMetres.map(cellSize => analyzePlan(fixedScene, {
    stepMinutes: parameters.timeStepMinutes, cellSize, grid: false
  }));
  const active = scene.zones.filter((zone, index) => zone.people > 0 && baselines[0].zones[index].scheduledHours > 0);
  assert.ok(active.length > 0);
  const ids = makeIds(scene);
  let evaluated = 0;
  let coarseFeasible = 0;
  let robustFeasible = 0;
  let failsAt1m = 0;
  let failsAtHalfMetre = 0;
  let failsAtEitherFineSize = 0;
  let bestCoarse = null;
  let bestRobust = null;
  let lowestFineMinimum = null;

  function evaluate(facilities) {
    const proposalScene = { ...scene, objects: [...fixedObjects, ...facilities] };
    const analyses = facilities.length === 0 ? baselines : parameters.cellSizesMetres.map(cellSize => (
      analyzePlan(proposalScene, { stepMinutes: parameters.timeStepMinutes, cellSize, grid: false })
    ));
    const candidate = recordLayout(scene, facilities, analyses, baselines, parameters.threshold);
    evaluated += 1;
    if (!candidate.meetsAt2m) return;
    coarseFeasible += 1;
    if (!candidate.resolutions[1].meetsFloor) failsAt1m += 1;
    if (!candidate.resolutions[2].meetsFloor) failsAtHalfMetre += 1;
    if (!candidate.meetsAllResolutions) failsAtEitherFineSize += 1;
    const minimumFine = Math.min(...candidate.resolutions.slice(1)
      .flatMap(entry => entry.zones.filter(zone => zone.meetsFloor !== null).map(zone => zone.shadeFraction)));
    if (lowestFineMinimum === null || minimumFine < lowestFineMinimum) lowestFineMinimum = minimumFine;
    if (better(candidate, bestCoarse)) bestCoarse = candidate;
    if (candidate.meetsAllResolutions) {
      robustFeasible += 1;
      if (better(candidate, bestRobust)) bestRobust = candidate;
    }
  }

  evaluate([]);
  for (const candidate of plan.candidates) {
    evaluate([{
      id: ids[0], kind: 'sail', x: candidate.x, z: candidate.z,
      width: 6, depth: 6, height: 3.5, transmission: 0, added: true
    }]);
  }
  for (let first = 0; first < plan.candidates.length; first += 1) {
    for (let second = first; second < plan.candidates.length; second += 1) {
      const facilities = [first, second].map((candidateIndex, facilityIndex) => ({
        id: ids[facilityIndex], kind: 'sail',
        x: plan.candidates[candidateIndex].x, z: plan.candidates[candidateIndex].z,
        width: 6, depth: 6, height: 3.5, transmission: 0, added: true
      }));
      evaluate(facilities);
    }
  }

  assert.equal(evaluated, plan.evaluations);
  assert.ok(bestCoarse);
  const production = optimizeWithShadeFloor(scene, {
    minimumShadeFraction: parameters.threshold, count: parameters.facilityLimit, kind: parameters.kind
  });
  assert.equal(production.status, 'feasible');
  assert.deepEqual(bestCoarse.facilities, production.objects.filter(object => object.added));

  const stableCost = bestRobust === null ? null : {
    personHoursAt2m: bestRobust.totalPersonHoursAt2m - bestCoarse.totalPersonHoursAt2m,
    percentageOfCoarseTotal: bestCoarse.totalPersonHoursAt2m > 0
      ? (bestRobust.totalPersonHoursAt2m - bestCoarse.totalPersonHoursAt2m) / bestCoarse.totalPersonHoursAt2m * 100
      : null
  };
  return {
    input: scene,
    search: {
      candidateCenters: plan.candidates.length,
      evaluated,
      productionOptimizer: production,
      coarseFeasibleLayouts: coarseFeasible,
      fineFailsAt1m: failsAt1m,
      fineFailsAt0_5m: failsAtHalfMetre,
      fineFailsAtEither: failsAtEitherFineSize,
      robustFeasibleLayouts: robustFeasible,
      lowestFineMinimumAmongCoarseFeasible: lowestFineMinimum
    },
    bestCoarseFeasible: bestCoarse,
    bestAllResolutionFeasible: bestRobust,
    costOfAllResolutionFeasibility: stableCost
  };
}

function verifyOutput(path) {
  const stored = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(stored.parameters, parameters);
  assert.deepEqual(stored.sources, sourceRecords());
  assert.deepEqual(stored.result, calculate(inputScene()));
  console.log(`VERIFIED ${stored.result.search.evaluated} layouts; 2m/1m/0.5m exhaustive result and source hashes match.`);
}

function outputPath(name) {
  const path = resolve(root, name);
  const within = relative(directory, path);
  assert.ok(within && !within.startsWith(`..${sep}`) && !isAbsolute(within));
  assert.equal(dirname(path), directory, 'outputs must be directly in research/floors');
  assert.ok(path.endsWith('.json'));
  return path;
}

function renderMarkdown(result, outputBasename) {
  const search = result.search;
  const robust = result.bestAllResolutionFeasible;
  const coarse = result.bestCoarseFeasible;
  const cost = result.costOfAllResolutionFeasibility;
  const displayed = robust ?? coarse;
  const rows = displayed.resolutions.map(entry => {
    const zones = entry.zones.map(zone => `${zone.label} ${(zone.shadeFraction * 100).toFixed(3)}% (${zone.marginPercentagePoints >= 0 ? '+' : ''}${zone.marginPercentagePoints.toFixed(3)} pp)`).join('; ');
    return `| ${entry.cellSize} m | ${entry.totalPersonHours.toFixed(4)} | ${zones} |`;
  }).join('\n');
  const costText = robust
    ? `The best all-resolution layout uses ${robust.totalFacilities} facilities and yields ${robust.totalPersonHoursAt2m.toFixed(4)} at 2m (increment +${cost.personHoursAt2m.toFixed(4)} person-hours, ${(cost.percentageOfCoarseTotal ?? 0).toFixed(2)}%).`
    : 'No layout in this finite candidate set met the floor at every resolution.';
  return `# Robust alternatives to a coarse-feasible shade floor\n\n` +
    `Post-hoc follow-up for the preselected narrower-zone variant: ${search.evaluated} same-center-set layouts were exhaustively checked against a 5% threshold at 2m, 1m and 0.5m spatial sampling (30-minute time step). This is a diagnostic of one selected case, not independent validation.\n\n` +
    `At 2m, ${search.coarseFeasibleLayouts} layouts were feasible. Of these, ${search.fineFailsAt1m} missed at 1m and ${search.fineFailsAt0_5m} missed at 0.5m; ${search.fineFailsAtEither} missed at at least one fine size. Layouts meeting all three resolutions: **${search.robustFeasibleLayouts}**.\n\n` +
    `The 2m-only optimum uses ${coarse.totalFacilities} facilities and yields ${coarse.totalPersonHoursAt2m.toFixed(4)} direct-sun person-hours. ${costText}\n\n` +
    `${robust ? 'The table shows the best all-resolution feasible layout.' : 'No robust alternative exists in this finite candidate set; the table shows the 2m-only optimizer result for diagnosis.'}\n\n` +
    `| Resolution | Total direct-sun person-hours | Per-group shade and margin to target |\n|---|---:|---|\n${rows}\n\n` +
    `The table reports modeled area-average direct-sun-equivalent shade. It does not represent ground truth, individual trajectories, temperature, UV dose, health, comfort or engineering suitability. Candidate positions, time sampling and scenario were held to the production method; no finer-resolution re-optimization or layout extension was attempted.\n\n` +
    `Reproduce from the repository root (choose a new output name):\n\n\`\`\`sh\nnode research/floors/robust-alternatives.mjs --preflight\nnode research/floors/robust-alternatives.mjs --out research/floors/robust-alternatives-reproduction.json\nnode research/floors/robust-alternatives.mjs --verify research/floors/${outputBasename}\n\`\`\`\n`;
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--verify' && args.length === 2) {
    verifyOutput(outputPath(args[1]));
    return;
  }
  const preflightOnly = args.length === 1 && args[0] === '--preflight';
  assert.ok(preflightOnly || (args.length === 2 && args[0] === '--out'),
    'Usage: node research/floors/robust-alternatives.mjs --preflight | --out research/floors/NEW.json | --verify research/floors/EXISTING.json');
  const path = preflightOnly ? null : outputPath(args[1]);
  const mdPath = path?.replace(/\.json$/, '.md');
  for (const target of [path, mdPath].filter(Boolean)) assert.ok(!existsSync(target), `Refusing to overwrite ${target}`);
  const sources = sourceRecords();
  const scene = inputScene();
  const plan = makeSearchPlan(scene);
  console.log(JSON.stringify({
    preflight: 'passed',
    inputs: [resolve(root, 'public/presets.mjs'), resolve(root, 'research/floors/robust-alternatives.mjs')],
    outputs: [path, mdPath].filter(Boolean),
    candidates: plan.candidates.length,
    layoutEvaluations: plan.evaluations,
    parameters
  }, null, 2));
  if (preflightOnly) return;
  const startedAt = Date.now();
  const result = calculate(scene);
  assert.deepEqual(sourceRecords(), sources, 'source changed during computation; refusing to write result');
  const output = {
    experiment: 'robust-shade-floor-alternative-enumeration-v1',
    createdAt: new Date().toISOString(),
    nodeVersion: process.version,
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    parameters,
    sources,
    durationMilliseconds: Date.now() - startedAt,
    result
  };
  writeFileSync(path, `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(mdPath, renderMarkdown(result, relative(directory, path)), { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ outputs: [path, mdPath], summary: result.search,
    robustFeasibleFacilities: result.bestAllResolutionFeasible?.facilities }, null, 2));
}

main();
