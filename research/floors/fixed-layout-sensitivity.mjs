// Bounded experiment; production modules are imported without modification.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { candidatePositions } from '../../public/engine/analysis.mjs';
import { optimizeWithShadeFloor } from '../../public/engine/floor.mjs';
import { compareResolutions } from '../../public/engine/resolution.mjs';
import { cloneScene } from '../../public/presets.mjs';
import { validateProject } from '../../public/project.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const root = resolve(directory, '../..');
const parameters = {
  minimumShadeFractions: [0.05, 0.07], maximumFacilities: 2,
  searchCellSizeMetres: 2, evaluationCellSizesMetres: [2, 1, 0.5], stepMinutes: 30,
  expectedScenarios: 8, expectedSearches: 20, expectedGroupsPerScenario: 3,
  candidateLimit: 200, maximumTotalLayoutEvaluations: 300000,
  feasibilityRule: 'Every group with people > 0 and scheduledHours > 0 has shadeFraction >= threshold; no rounding or tolerance.',
  treeScenarioIds: ['default', 'wider-fractional'],
  selection: 'All cases and both thresholds fixed before search; sail in all eight cases, tree additionally in two specified cases. No outcome-based exclusions.'
};
const sourcePaths = [
  'public/presets.mjs', 'public/project.mjs', 'public/engine/analysis.mjs',
  'public/engine/floor.mjs', 'public/engine/resolution.mjs',
  'public/engine/geometry.mjs', 'public/engine/solar.mjs',
  'research/floors/fixed-layout-sensitivity.mjs'
];

function raw(value) {
  return JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu,
    character => [...character].map(c => `\\u{${c.codePointAt(0).toString(16)}}`).join(''));
}

function check(condition, record, field, value, message) {
  if (!condition) throw new Error(`${resolve(root, record)} field=${field} raw=${raw(value)}: ${message}`);
}

function validateScene(scene, record) {
  const issues = validateProject(scene);
  for (const issue of issues) {
    throw new Error(`${resolve(root, record)} scene=${raw(scene.id)} field=${issue.path} raw=${issue.raw}: ${issue.message}`);
  }
  assert.equal(issues.length, 0);
}

function sources() {
  return sourcePaths.map(path => {
    const bytes = readFileSync(resolve(root, path));
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), utf8: bytes.toString('utf8') };
  });
}

function makeScenarios() {
  const definitions = [
    ['default', 'Unchanged fictional courtyard.', () => {}],
    ['spring-date', 'Only date changed to 2026-03-21; fixed UTC+8.', s => { s.site.date = '2026-03-21'; }],
    ['winter-date', 'Only date changed to 2026-12-21; fixed UTC+8.', s => { s.site.date = '2026-12-21'; }],
    ['shifted-zones', 'All activity centers shifted +0.75m east, +0.5m south.', s => {
      for (const z of s.zones) { z.x += 0.75; z.z += 0.5; }
    }],
    ['narrower-zones', 'All activity widths/depths multiplied by 0.75; people and centers unchanged.', s => {
      for (const z of s.zones) { z.width *= 0.75; z.depth *= 0.75; }
    }],
    ['wider-fractional', 'All activity widths +1.25m and depths +0.5m; people and centers unchanged.', s => {
      for (const z of s.zones) { z.width += 1.25; z.depth += 0.5; }
    }],
    ['morning-windows', 'Only schedules changed: rest 08-11, play 09-12, queue 08-12 local.', s => {
      for (const z of s.zones) Object.assign(z, {
        'older-rest': { start: 8, end: 11 }, 'child-play': { start: 9, end: 12 },
        'bus-queue': { start: 8, end: 12 }
      }[z.id]);
    }],
    ['late-windows', 'Only schedules changed: all groups 15-18 local.', s => {
      for (const z of s.zones) { z.start = 15; z.end = 18; }
    }]
  ];
  return definitions.map(([id, description, change]) => {
    const scene = cloneScene();
    // Validate canonical IDs before applying schedule lookups or other variants.
    assert.deepEqual(scene.zones.map(z => z.id), ['older-rest', 'child-play', 'bus-queue']);
    change(scene);
    if (id !== 'default') { scene.id = `floor-study-${id}`; scene.title += ` / ${id}`; }
    return { id, description, scene };
  });
}

function candidateCount(scene) {
  const width = Math.min(6, scene.bounds.width);
  const depth = Math.min(6, scene.bounds.depth);
  const spacing = Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8);
  const buildings = scene.objects.filter(o => !o.added && o.kind === 'building');
  return candidatePositions(scene, width, depth, spacing).filter(c => !buildings.some(b => (
    Math.abs(c.x - b.x) < (width + b.width) / 2 - 1e-10
    && Math.abs(c.z - b.z) < (depth + b.depth) / 2 - 1e-10
  ))).length;
}

function preflight(scenarios) {
  assert.equal(scenarios.length, parameters.expectedScenarios);
  assert.equal(new Set(scenarios.map(s => s.id)).size, scenarios.length);
  assert.equal(new Set(scenarios.map(s => s.scene.id)).size, scenarios.length);
  assert.equal(new Set(scenarios.map(s => JSON.stringify(s.scene))).size, scenarios.length);
  for (const id of parameters.treeScenarioIds) assert.ok(scenarios.some(s => s.id === id));
  const plan = [];
  for (const scenario of scenarios) {
    validateScene(scenario.scene, `public/presets.mjs#variant=${scenario.id}`);
    assert.equal(scenario.scene.zones.length, parameters.expectedGroupsPerScenario);
    const candidates = candidateCount(scenario.scene);
    check(candidates <= parameters.candidateLimit, 'public/engine/floor.mjs', `${scenario.id}.candidates`, candidates, 'exceeds bounded search cap');
    const kinds = parameters.treeScenarioIds.includes(scenario.id) ? ['sail', 'tree'] : ['sail'];
    for (const kind of kinds) for (const minimumShadeFraction of parameters.minimumShadeFractions) {
      plan.push({ scenarioId: scenario.id, kind, minimumShadeFraction, count: parameters.maximumFacilities,
        candidates, expectedEvaluated: 1 + candidates + candidates * (candidates + 1) / 2 });
    }
  }
  assert.equal(plan.length, parameters.expectedSearches);
  assert.equal(new Set(plan.map(p => `${p.scenarioId}/${p.kind}/${p.minimumShadeFraction}`)).size, plan.length);
  const layoutEvaluations = plan.reduce((sum, p) => sum + p.expectedEvaluated, 0);
  assert.ok(layoutEvaluations <= parameters.maximumTotalLayoutEvaluations);
  return { plan, layoutEvaluations };
}

function assess(scene, comparison, threshold) {
  for (const analysis of [comparison.baseline, comparison.proposal]) {
    assert.deepEqual(analysis.zones.map(z => z.id), scene.zones.map(z => z.id));
    assert.equal(analysis.stepMinutes, parameters.stepMinutes);
    assert.equal(analysis.grid, null);
  }
  const zones = comparison.proposal.zones.map((zone, i) => {
    const input = scene.zones[i];
    for (const field of ['shadeFraction', 'scheduledHours', 'exposureHours', 'shadeHours', 'personHours']) {
      check(Number.isFinite(zone[field]), 'public/engine/resolution.mjs', `${input.id}.${field}`, zone[field], 'expected finite metric');
    }
    const active = input.people > 0 && zone.scheduledHours > 0;
    return { ...zone, label: input.label, people: input.people, active,
      marginPercentagePoints: active ? 100 * (zone.shadeFraction - threshold) : null,
      meetsFloor: active ? zone.shadeFraction >= threshold : null };
  });
  const active = zones.filter(z => z.active);
  assert.ok(active.length > 0);
  return { meetsFloor: active.every(z => z.meetsFloor),
    minimumShadeFraction: Math.min(...active.map(z => z.shadeFraction)),
    failedZoneIds: active.filter(z => !z.meetsFloor).map(z => z.id), zones };
}

function summarize(runs) {
  const feasible = runs.filter(r => r.search.status === 'feasible');
  const failed = (r, cellSize) => !r.resolutions.find(e => e.cellSize === cellSize).assessment.meetsFloor;
  const count = subset => ({ feasibleSearches: subset.length,
    failedAt1m: subset.filter(r => failed(r, 1)).length,
    failedAtHalfMetre: subset.filter(r => failed(r, 0.5)).length,
    failedAtEitherFineResolution: subset.filter(r => failed(r, 1) || failed(r, 0.5)).length });
  let worstShortfall = null;
  let largestCoarseToFineDecrease = null;
  for (const run of feasible) {
    const coarse = run.resolutions[0].assessment;
    for (const entry of run.resolutions.slice(1)) for (const zone of entry.assessment.zones.filter(z => z.active)) {
      const shadeAt2m = coarse.zones.find(z => z.id === zone.id).shadeFraction;
      const witness = { scenarioId: run.scenarioId, kind: run.kind,
        threshold: run.minimumShadeFraction, cellSize: entry.cellSize, zoneId: zone.id,
        shadeFractionAt2m: shadeAt2m, shadeFractionAtFineResolution: zone.shadeFraction,
        shortfallPercentagePoints: Math.max(0, -zone.marginPercentagePoints),
        decreaseFrom2mPercentagePoints: 100 * (shadeAt2m - zone.shadeFraction) };
      if (!worstShortfall || witness.shortfallPercentagePoints > worstShortfall.shortfallPercentagePoints) worstShortfall = witness;
      if (!largestCoarseToFineDecrease || witness.decreaseFrom2mPercentagePoints > largestCoarseToFineDecrease.decreaseFrom2mPercentagePoints) largestCoarseToFineDecrease = witness;
    }
  }
  const byKindAndThreshold = [];
  for (const kind of ['sail', 'tree']) for (const threshold of parameters.minimumShadeFractions) {
    const all = runs.filter(r => r.kind === kind && r.minimumShadeFraction === threshold);
    byKindAndThreshold.push({ kind, threshold, searches: all.length,
      ...count(all.filter(r => r.search.status === 'feasible')) });
  }
  return {
    searches: runs.length,
    statusCounts: Object.fromEntries(['feasible', 'infeasible', 'candidate-limit', 'no-active-zones']
      .map(status => [status, runs.filter(r => r.search.status === status).length])),
    ...count(feasible), byKindAndThreshold,
    uniqueScenariosWithCoarseFeasibleLayout: new Set(feasible.map(r => r.scenarioId)).size,
    uniqueScenariosWithAnyFineFailure: new Set(feasible.filter(r => failed(r, 1) || failed(r, 0.5)).map(r => r.scenarioId)).size,
    worstShortfall, largestCoarseToFineDecrease,
    denominator: 'Failure counts use coarse-feasible scenario × kind × threshold searches. Searches and fine resolutions are paired, not independent samples; scenario counts are descriptive only.'
  };
}

function markdown(output) {
  const s = output.summary;
  const ratio = n => `${n}/${s.feasibleSearches} (${(100 * n / s.feasibleSearches).toFixed(1)}%)`;
  const fmt = n => (n * 100).toFixed(3);
  const rows = output.runs.map(r => {
    const values = r.resolutions.map(e => `${fmt(e.assessment.minimumShadeFraction)}${e.assessment.meetsFloor ? '' : ' FAIL'}`);
    return `| ${r.scenarioId} | ${r.kind} | ${fmt(r.minimumShadeFraction)} | ${r.search.status} | ${values[0] ?? '—'} | ${values[1] ?? '—'} | ${values[2] ?? '—'} |`;
  });
  const w = s.worstShortfall;
  const d = s.largestCoarseToFineDecrease;
  return `# Fixed-layout shade-floor sampling experiment\n\n` +
    `Eight deliberately selected fictional courtyard scenarios; 5% and 7% are exploratory inputs, not recommended standards. All 20 searches are retained. Up to two 6m × 6m facilities; trees additionally searched in default and wider-fractional only. Existing buildings and trees are retained.\n\n` +
    `Search uses the current optimizeWithShadeFloor at 2m/30min. Only its feasible returned layouts are evaluated, unchanged, through compareResolutions at 2m/1m/0.5m and 30min. Entire input and returned scenes pass validateProject. Strict unrounded >= threshold is used at every resolution. No fine-resolution reoptimization.\n\n` +
    `Search statuses: ${JSON.stringify(s.statusCounts)}. Of ${s.feasibleSearches} coarse-feasible searches, failures are ${ratio(s.failedAt1m)} at 1m, ${ratio(s.failedAtHalfMetre)} at 0.5m, and ${ratio(s.failedAtEitherFineResolution)} at either resolution. ${s.uniqueScenariosWithAnyFineFailure}/${s.uniqueScenariosWithCoarseFeasibleLayout} scenarios with coarse-feasible results have at least one fine-resolution failure. These overlapping counts must not be added.\n\n` +
    `Largest floor shortfall: ${w.shortfallPercentagePoints.toFixed(6)} percentage points in ${w.scenarioId}/${w.kind}, target ${fmt(w.threshold)}%, ${w.cellSize}m, ${w.zoneId}: ${fmt(w.shadeFractionAt2m)}% at 2m -> ${fmt(w.shadeFractionAtFineResolution)}%. Largest per-group 2m-to-fine decrease: ${d.decreaseFrom2mPercentagePoints.toFixed(6)} percentage points in ${d.scenarioId}/${d.kind}, target ${fmt(d.threshold)}%, ${d.cellSize}m, ${d.zoneId}.\n\n` +
    `| Scenario | Kind | Floor % | Search | Minimum at 2m % | Minimum at 1m % | Minimum at 0.5m % |\n|---|---|---:|---|---:|---:|---:|\n${rows.join('\n')}\n\n` +
    `Limitations: eight related, hand-selected scenarios are not a population sample; thresholds and tree choices are exploratory. Candidate centers are finite and may change with zone geometry. Both fine evaluations remain spatial approximations; neither is ground truth or an error bound. Temporal sampling stays 30min, including partial occupancy bins. Results concern modeled area-average direct-sun-equivalent shade, not individual exposure, temperature, UV, health, or engineering suitability. Same-layout results across thresholds remain separate search records, not independent evidence.\n\n` +
    `Product implication: label feasibility with its 2m/30min method, then offer a fixed-layout finer-resolution check before treating a floor as stable. Show the failing groups and signed margins. Do not silently add a universal safety margin or change a layout on the basis of these eight cases. A useful next experiment independently refines time sampling and grid phase on prospectively fixed new cases.\n\n` +
    `The JSON contains complete input scenes, returned search objects/comparisons, per-group baseline/proposal metrics at every evaluated resolution, parameters, source snapshots/SHA-256 and runtimes. Nonfeasible searches have no applicable layout and no fine evaluation. No case is omitted.\n\n` +
    `Reproduce from repository root with a NEW output name:\n\n\`\`\`powershell\nnode research/floors/fixed-layout-sensitivity.mjs --preflight\nnode research/floors/fixed-layout-sensitivity.mjs --out research/floors/fixed-layout-results-reproduction.json\nnode research/floors/fixed-layout-sensitivity.mjs --verify research/floors/${output.outputBasename}\n\`\`\`\n\n` +
    `JSON and companion Markdown are created exclusively (wx); existing paths are rejected before numerical work. Verification checks source hashes, every stored search/resolution assessment and recomputes feasible fixed-layout comparisons; it does not rerun searches.\n`;
}

function outputPath(name) {
  const path = resolve(root, name);
  const within = relative(directory, path);
  assert.ok(within && !within.startsWith(`..${sep}`) && !isAbsolute(within));
  assert.equal(dirname(path), directory, 'outputs must be directly in research/floors');
  assert.ok(path.endsWith('.json'), 'output must end in .json');
  return path;
}

function verify(path) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(data.parameters, parameters);
  assert.deepEqual(data.sources, sources(), 'working sources changed; archived utf8 snapshots preserve the run');
  const { plan } = preflight(data.scenarios);
  assert.equal(data.runs.length, plan.length);
  for (const [i, run] of data.runs.entries()) {
    for (const field of ['scenarioId', 'kind', 'minimumShadeFraction', 'count']) assert.equal(run[field], plan[i][field]);
    assert.equal(run.search.evaluated, plan[i].expectedEvaluated);
    const input = data.scenarios.find(s => s.id === run.scenarioId).scene;
    if (run.search.status !== 'feasible') {
      assert.equal(run.search.objects, null);
      assert.deepEqual(run.resolutions, []);
      continue;
    }
    const fixed = { ...input, objects: run.search.objects };
    validateScene(fixed, relative(root, path));
    const recomputed = compareResolutions(fixed);
    assert.equal(run.search.feasible, true);
    assert.deepEqual(run.search.comparison, recomputed.entries[0].comparison);
    assert.deepEqual(run.resolutions, recomputed.entries.map(e => ({ ...e,
      assessment: assess(fixed, e.comparison, run.minimumShadeFraction) })));
    assert.equal(run.resolutions[0].assessment.meetsFloor, true);
  }
  assert.deepEqual(data.summary, summarize(data.runs));
  console.log(`VERIFIED ${data.runs.length} searches; all stored feasible fixed layouts recomputed at 2/1/0.5m; source snapshots match.`);
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--verify' && args.length === 2) { verify(outputPath(args[1])); return; }
  const onlyPreflight = args.length === 1 && args[0] === '--preflight';
  assert.ok(onlyPreflight || (args.length === 2 && args[0] === '--out'),
    'Usage: node research/floors/fixed-layout-sensitivity.mjs --preflight | --out research/floors/NEW.json | --verify research/floors/EXISTING.json');
  const path = onlyPreflight ? null : outputPath(args[1]);
  const mdPath = path?.replace(/\.json$/, '.md');
  for (const p of [path, mdPath].filter(Boolean)) assert.ok(!existsSync(p), `Refusing to overwrite ${p}`);
  const initialSources = sources();
  const scenarios = makeScenarios();
  const preflightResult = preflight(scenarios);
  console.log(JSON.stringify({ preflight: 'passed', inputPaths: sourcePaths.map(p => resolve(root, p)),
    outputPaths: [path, mdPath].filter(Boolean), parameters, ...preflightResult }, null, 2));
  if (onlyPreflight) return;
  const started = Date.now();
  const runs = [];
  for (const [index, task] of preflightResult.plan.entries()) {
    const scene = scenarios.find(s => s.id === task.scenarioId).scene;
    const before = JSON.stringify(scene);
    const start = Date.now();
    const search = optimizeWithShadeFloor(scene, {
      minimumShadeFraction: task.minimumShadeFraction, count: task.count, kind: task.kind
    });
    assert.equal(search.evaluated, task.expectedEvaluated);
    assert.equal(JSON.stringify(scene), before, 'optimizer changed input');
    const resolutions = [];
    if (search.status === 'feasible') {
      const fixed = { ...scene, objects: search.objects };
      validateScene(fixed, `public/engine/floor.mjs#returned=${task.scenarioId}/${task.kind}/${task.minimumShadeFraction}`);
      const snapshot = JSON.stringify(fixed);
      const evaluation = compareResolutions(fixed);
      assert.deepEqual(evaluation.entries.map(e => e.cellSize), parameters.evaluationCellSizesMetres);
      assert.deepEqual(evaluation.entries[0].comparison, search.comparison);
      assert.equal(JSON.stringify(fixed), snapshot, 'resolution evaluation changed layout');
      resolutions.push(...evaluation.entries.map(e => ({ ...e,
        assessment: assess(fixed, e.comparison, task.minimumShadeFraction) })));
      assert.equal(resolutions[0].assessment.meetsFloor, true);
    } else assert.equal(search.objects, null);
    const run = { ...task, search, resolutions, durationMilliseconds: Date.now() - start };
    runs.push(run);
    console.log(`[${index + 1}/${preflightResult.plan.length}] ${task.scenarioId} ${task.kind} ${task.minimumShadeFraction * 100}%: ${search.status}; ` +
      resolutions.map(e => `${e.cellSize}m=${(100 * e.assessment.minimumShadeFraction).toFixed(4)}% ${e.assessment.meetsFloor ? 'PASS' : 'FAIL'}`).join(', ') +
      `; ${run.durationMilliseconds}ms`);
  }
  assert.deepEqual(sources(), initialSources, 'sources changed during run; no outputs written');
  assert.equal(runs.length, parameters.expectedSearches);
  const output = { experiment: 'fixed-layout-shade-floor-spatial-sensitivity-v1',
    outputBasename: relative(directory, path), createdAt: new Date().toISOString(),
    nodeVersion: process.version, gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    gitStatusAtCompletion: execFileSync('git', ['status', '--short'], { cwd: root, encoding: 'utf8' }),
    parameters, sources: initialSources, scenarios, preflight: preflightResult,
    durationMilliseconds: Date.now() - started, runs, summary: summarize(runs) };
  // Validate every scenario and all summary references before any output write.
  for (const s of scenarios) validateScene(s.scene, relative(root, path));
  assert.equal(JSON.parse(JSON.stringify(output)).runs.length, parameters.expectedSearches);
  const text = `${JSON.stringify(output, null, 2)}\n`;
  const report = markdown(output);
  writeFileSync(path, text, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(mdPath, report, { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ outputPaths: [path, mdPath], summary: output.summary }, null, 2));
}

main();
