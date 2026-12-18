import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePlan, candidatePositions, optimizePlan } from '../../public/engine/analysis.mjs';
import { cloneScene, sampleScene } from '../../public/presets.mjs';
import { validateProject } from '../../public/project.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUTPUT = path.join(ROOT, 'research/temporal/optimizer-step-transfer-v1.json');
const STEP_MINUTES = [30, 15, 10, 5, 1];
const OBJECTIVES = ['total', 'fair'];
const MAXIMUM_CANDIDATES = 200;
const FACILITY = { width: 6, depth: 6, height: 3.5, transmission: 0 };
const SCENARIO_DEFINITIONS = [
  { id: 'spring', date: '2026-03-21', offsetMinutes: 0, variant: 'base' },
  { id: 'summer', date: '2026-06-21', offsetMinutes: 0, variant: 'base' },
  { id: 'autumn', date: '2026-09-21', offsetMinutes: 0, variant: 'base' },
  { id: 'winter', date: '2026-12-21', offsetMinutes: 0, variant: 'base' },
  { id: 'summer-plus-7_5m', date: '2026-06-21', offsetMinutes: 7.5, variant: 'base' },
  { id: 'summer-plus-15m', date: '2026-06-21', offsetMinutes: 15, variant: 'base' },
  { id: 'summer-plus-22_5m', date: '2026-06-21', offsetMinutes: 22.5, variant: 'base' },
  { id: 'summer-latitude-45', date: '2026-06-21', offsetMinutes: 0, variant: 'latitude-45' },
  { id: 'summer-utc-plus-9', date: '2026-06-21', offsetMinutes: 0, variant: 'utc-plus-9' },
  { id: 'summer-child-count-9', date: '2026-06-21', offsetMinutes: 0, variant: 'child-count-9' },
  { id: 'summer-child-shifted', date: '2026-06-21', offsetMinutes: 0, variant: 'child-shifted' },
  { id: 'summer-child-shifted-count-9', date: '2026-06-21', offsetMinutes: 0, variant: 'child-shifted-count-9' }
];
const SOURCE_PATHS = [
  'public/engine/analysis.mjs',
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'public/presets.mjs',
  'public/project.mjs',
  'research/temporal/optimizer-step-transfer-study.mjs',
  'research/temporal/optimizer-step-sensitivity-study.mjs'
];

const round = value => Number(value.toPrecision(12));
const finite = value => Array.isArray(value) ? value.every(finite)
  : value && typeof value === 'object'
    ? Object.values(value).every(finite)
    : typeof value !== 'number' || Number.isFinite(value);

function makeScenario(source, definition) {
  const scene = cloneScene(source);
  scene.site.date = definition.date;
  const offsetHours = definition.offsetMinutes / 60;
  scene.zones = scene.zones.map(zone => ({
    ...zone,
    start: zone.start + offsetHours,
    end: zone.end + offsetHours
  }));
  const changes = [`date=${definition.date}`, `sharedScheduleOffsetMinutes=${definition.offsetMinutes}`];

  if (definition.variant === 'latitude-45') {
    scene.site.latitude = 45;
    changes.push('site.latitude=45');
  } else if (definition.variant === 'utc-plus-9') {
    scene.site.utcOffset = 9;
    changes.push('site.utcOffset=9');
  } else if (definition.variant === 'child-count-9'
    || definition.variant === 'child-shifted-count-9') {
    const children = scene.zones.find(zone => zone.id === 'child-play');
    children.people = 9;
    changes.push('child-play.people=9');
    if (definition.variant === 'child-shifted-count-9') {
      children.x = 27;
      children.z = 26;
      changes.push('child-play.center=(27m,26m)');
    }
  } else if (definition.variant === 'child-shifted') {
    const children = scene.zones.find(zone => zone.id === 'child-play');
    children.x = 27;
    children.z = 26;
    changes.push('child-play.center=(27m,26m)');
  }

  const issues = validateProject(scene);
  if (issues.length) {
    const first = issues[0];
    throw new Error(`${definition.id}: ${first.path}: ${first.message}`);
  }
  return { ...definition, changes, scene };
}

function buildScenarios(source) {
  return SCENARIO_DEFINITIONS.map(definition => {
    const scenario = makeScenario(source, definition);
    return { ...scenario, zoneIds: scenario.scene.zones.map(zone => zone.id) };
  });
}

function makeContext(scene) {
  const fixedObjects = scene.objects.filter(object => !object.added);
  const buildings = fixedObjects.filter(object => object.kind === 'building');
  const spacing = Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8);
  const rawCandidates = candidatePositions(scene, FACILITY.width, FACILITY.depth, spacing);
  const candidates = rawCandidates.filter(candidate => !buildings.some(building => (
    Math.abs(candidate.x - building.x) < (FACILITY.width + building.width) / 2 - 1e-10
      && Math.abs(candidate.z - building.z) < (FACILITY.depth + building.depth) / 2 - 1e-10
  )));
  if (!candidates.length || candidates.length > MAXIMUM_CANDIDATES) {
    throw new Error(`Expected 1–${MAXIMUM_CANDIDATES} legal centers; received ${candidates.length}.`);
  }
  return { fixedObjects, candidates, spacing };
}

function fairMetrics(analysis, scene) {
  const activeIds = new Set(scene.zones.filter(zone => zone.people > 0).map(zone => zone.id));
  const zones = analysis.zones.filter(zone => activeIds.has(zone.id) && zone.scheduledHours > 0);
  const rankedShadeFractions = zones.map(zone => ({ id: zone.id, fraction: zone.shadeFraction }))
    .sort((left, right) => left.fraction - right.fraction || left.id.localeCompare(right.id));
  const shadeFractions = rankedShadeFractions.map(item => item.fraction);
  const weakest = shadeFractions[0] ?? null;
  return {
    shadeFractions,
    rankedShadeFractions,
    weakestShadeFraction: weakest,
    weakestZoneIds: weakest === null ? [] : zones
      .filter(zone => Math.abs(zone.shadeFraction - weakest) <= 1e-10)
      .map(zone => zone.id).sort(),
    shadedPersonHours: Math.max(0, analysis.totalOccupiedPersonHours - analysis.totalPersonHours)
  };
}

function compareFair(left, right) {
  for (let index = 0; index < left.shadeFractions.length; index += 1) {
    const difference = left.shadeFractions[index] - right.shadeFractions[index];
    if (Math.abs(difference) > 1e-10) return difference;
  }
  return left.shadedPersonHours - right.shadedPersonHours;
}

function fairDifference(left, right) {
  for (let index = 0; index < left.shadeFractions.length; index += 1) {
    const difference = left.shadeFractions[index] - right.shadeFractions[index];
    if (Math.abs(difference) > 1e-10) {
      return { rank: index + 1, shortfallPercentagePoints: Math.max(0, -difference * 100) };
    }
  }
  return { rank: null, shortfallPercentagePoints: 0 };
}

function analyzePlacement(scene, context, placement, stepMinutes) {
  const facility = {
    id: 'commonshade-sail-1',
    kind: 'sail',
    ...FACILITY,
    x: placement.x,
    z: placement.z,
    added: true
  };
  const analysis = analyzePlan({ ...scene, objects: context.fixedObjects.concat(facility) }, {
    stepMinutes,
    cellSize: 2,
    grid: false
  });
  return { analysis, fair: fairMetrics(analysis, scene) };
}

function selectPlacement(scene, context, stepMinutes, objective) {
  const options = { stepMinutes, cellSize: 2, grid: false };
  const baseline = analyzePlan({ ...scene, objects: context.fixedObjects }, options);
  const baselineFair = objective === 'fair' ? fairMetrics(baseline, scene) : null;
  let best = null;

  for (const center of context.candidates) {
    const evaluated = analyzePlacement(scene, context, center, stepMinutes);
    const benefit = baseline.totalPersonHours - evaluated.analysis.totalPersonHours;
    if (objective === 'total' ? benefit <= 1e-10 : compareFair(evaluated.fair, baselineFair) <= 1e-10) continue;
    if (!best || (objective === 'total'
      ? benefit > best.benefit + 1e-10
      : compareFair(evaluated.fair, best.evaluated.fair) > 1e-10)) {
      best = { center, evaluated, benefit };
    }
  }

  if (!best) return null;
  return {
    x: best.center.x,
    z: best.center.z,
    avoidedPersonHours: round(best.benefit),
    proposalPersonHours: round(best.evaluated.analysis.totalPersonHours),
    shadeFractions: best.evaluated.fair.shadeFractions.map(round),
    weakestShadeFraction: best.evaluated.fair.weakestShadeFraction === null
      ? null : round(best.evaluated.fair.weakestShadeFraction),
    weakestZoneIds: best.evaluated.fair.weakestZoneIds
  };
}

function selectionSummaries(definitions, records, crossEvaluations) {
  return definitions.map(scenario => {
    const scenarioRecords = records.filter(record => record.scenarioId === scenario.id);
    const changes = { total: 0, fair: 0, alternatives: 4 };
    for (const objective of OBJECTIVES) {
      const baseline = scenarioRecords.find(record => record.objective === objective && record.stepMinutes === 30)?.placement;
      for (const record of scenarioRecords) {
        if (record.objective !== objective || record.stepMinutes === 30) continue;
        if (record.placement?.x !== baseline?.x || record.placement?.z !== baseline?.z) changes[objective] += 1;
      }
    }

    const scenarioCross = crossEvaluations.filter(row => row.scenarioId === scenario.id);
    const stepPlacements = STEP_MINUTES.map(stepMinutes => ({
      stepMinutes,
      total: scenarioRecords.find(record => record.objective === 'total'
        && record.stepMinutes === stepMinutes)?.placement ?? null,
      fair: scenarioRecords.find(record => record.objective === 'fair'
        && record.stepMinutes === stepMinutes)?.placement ?? null
    }));
    const totalRegrets = scenarioCross.filter(row => row.objective === 'total'
      && row.designStepMinutes !== row.evaluationStepMinutes)
      .map(row => row.regretPersonHours).filter(value => value !== null);
    const fairWorseCount = scenarioCross.filter(row => row.objective === 'fair'
      && row.leximinRelationToStepWinner === 'worse').length;
    const fairRows = scenarioCross.filter(row => row.objective === 'fair'
      && row.designStepMinutes !== row.evaluationStepMinutes);
    const divergenceCounts = Object.fromEntries([1, 2, 3].map(rank => [rank,
      fairRows.filter(row => row.leximinRelationToStepWinner === 'worse'
        && row.leximinFirstDifferingShadeRank === rank).length
    ]));
    return {
      scenarioId: scenario.id,
      stepPlacements,
      totalPlacementChangesAgainstSameScenarioThirtyMinuteChoice: changes.total,
      fairPlacementChangesAgainstSameScenarioThirtyMinuteChoice: changes.fair,
      alternativeStepsPerObjective: changes.alternatives,
      maxCrossStepTotalObjectiveRegretPersonHours: totalRegrets.length ? round(Math.max(...totalRegrets)) : null,
      meanCrossStepTotalObjectiveRegretPersonHours: totalRegrets.length
        ? round(totalRegrets.reduce((sum, value) => sum + value, 0) / totalRegrets.length) : null,
      fairCrossStepChoicesLeximinWorseThanEvaluationStepWinner: fairWorseCount,
      fairCrossStepComparisonCount: scenarioCross.filter(row => row.objective === 'fair'
        && row.designStepMinutes !== row.evaluationStepMinutes).length,
      fairWorseByFirstDifferingRank: divergenceCounts,
      maximumFairFirstDifferingShortfallPercentagePoints: fairRows.length
        ? round(Math.max(...fairRows.filter(row => row.leximinRelationToStepWinner === 'worse')
          .map(row => row.leximinShortfallPercentagePoints), 0)) : null
    };
  });
}

function validateStudy(study, scenarios, contexts) {
  const expectedRecordCount = scenarios.length * STEP_MINUTES.length * OBJECTIVES.length;
  const expectedCrossCount = scenarios.length * STEP_MINUTES.length * STEP_MINUTES.length * OBJECTIVES.length;
  if (!finite(study) || study.records?.length !== expectedRecordCount
    || study.crossEvaluations?.length !== expectedCrossCount
    || study.recordCount !== expectedRecordCount
    || study.crossEvaluationCount !== expectedCrossCount
    || study.scenarios?.length !== SCENARIO_DEFINITIONS.length
    || new Set(study.scenarios.map(scenario => scenario.id)).size !== SCENARIO_DEFINITIONS.length) {
    throw new Error(`Study preflight failed: expected ${expectedRecordCount} selections and ${expectedCrossCount} cross-scores.`);
  }

  const selectionKeys = new Set(study.records.map(record => `${record.scenarioId}:${record.stepMinutes}:${record.objective}`));
  if (selectionKeys.size !== expectedRecordCount) throw new Error('Study preflight failed: duplicate or missing selection keys.');
  const crossKeys = new Set(study.crossEvaluations.map(row => (
    `${row.scenarioId}:${row.objective}:${row.designStepMinutes}:${row.evaluationStepMinutes}`
  )));
  if (crossKeys.size !== expectedCrossCount) throw new Error('Study preflight failed: duplicate or missing cross-score keys.');

  for (const scenario of scenarios) {
    const context = contexts.get(scenario.id);
    const scene = scenario.scene;
    const rows = study.records.filter(record => record.scenarioId === scenario.id);
    if (rows.length !== STEP_MINUTES.length * OBJECTIVES.length
      || rows.some(row => row.candidateCount !== context.candidates.length)) {
      throw new Error(`Study preflight failed: incomplete selection rows for ${scenario.id}.`);
    }
    for (const objective of OBJECTIVES) {
      const production = optimizePlan(scene, { count: 1, kind: 'sail', objective });
      const recorded = rows.find(row => row.objective === objective && row.stepMinutes === 30)?.placement;
      const actual = production.objects.find(object => object.added);
      if (!recorded || !actual || recorded.x !== actual.x || recorded.z !== actual.z) {
        throw new Error(`Study parity preflight failed for ${scenario.id}, 30-minute ${objective}.`);
      }
    }
    for (const row of rows) {
      if (!row.placement) continue;
      const placement = row.placement;
      if (![placement.x, placement.z, placement.proposalPersonHours, placement.avoidedPersonHours]
        .every(Number.isFinite)
        || !context.candidates.some(candidate => candidate.x === placement.x && candidate.z === placement.z)
        || placement.weakestZoneIds.some(id => !scene.zones.some(zone => zone.id === id))) {
        throw new Error(`Study preflight failed: illegal or incomplete chosen center in ${row.scenarioId}:${row.stepMinutes}:${row.objective}.`);
      }
    }
    const scenarioCross = study.crossEvaluations.filter(row => row.scenarioId === scenario.id);
    if (scenarioCross.length !== STEP_MINUTES.length * STEP_MINUTES.length * OBJECTIVES.length) {
      throw new Error(`Study preflight failed: incomplete cross-score rows for ${scenario.id}.`);
    }
  }

  for (const row of study.crossEvaluations) {
    const sourceScene = scenarios.find(scenario => scenario.id === row.scenarioId)?.scene;
    const knownIds = new Set(sourceScene?.zones.map(zone => zone.id) ?? []);
    if (!sourceScene || !Number.isFinite(row.baselinePersonHours)
      || !Number.isFinite(row.proposalPersonHours) || !Number.isFinite(row.avoidedPersonHours)
      || Math.abs(row.baselinePersonHours - row.proposalPersonHours - row.avoidedPersonHours) > 1e-8
      || row.shadeFractions.some(item => !knownIds.has(item.id)
        || !Number.isFinite(item.fraction) || item.fraction < 0 || item.fraction > 1)
      || !['total', 'fair'].includes(row.objective)
      || !STEP_MINUTES.includes(row.designStepMinutes)
      || !STEP_MINUTES.includes(row.evaluationStepMinutes)) {
      throw new Error(`Study preflight failed: invalid cross-score row ${row.scenarioId}:${row.objective}:${row.designStepMinutes}:${row.evaluationStepMinutes}.`);
    }
    if (row.objective === 'fair') {
      const winner = study.crossEvaluations.find(candidate => candidate.scenarioId === row.scenarioId
        && candidate.objective === 'fair'
        && candidate.designStepMinutes === candidate.evaluationStepMinutes
        && candidate.evaluationStepMinutes === row.evaluationStepMinutes);
      if (!winner) throw new Error(`Study preflight failed: missing fair winner ${row.scenarioId}:${row.evaluationStepMinutes}.`);
      const relation = compareFair(
        { shadeFractions: row.shadeFractions.map(item => item.fraction), shadedPersonHours: row.shadedPersonHours },
        { shadeFractions: winner.shadeFractions.map(item => item.fraction), shadedPersonHours: winner.shadedPersonHours }
      );
      const detail = fairDifference(
        { shadeFractions: row.shadeFractions.map(item => item.fraction) },
        { shadeFractions: winner.shadeFractions.map(item => item.fraction) }
      );
      const expectedRelation = relation > 1e-10 ? 'better' : relation < -1e-10 ? 'worse' : 'tie';
      if (row.leximinRelationToStepWinner !== expectedRelation
        || row.leximinFirstDifferingShadeRank !== detail.rank
        || Math.abs(row.leximinShortfallPercentagePoints - detail.shortfallPercentagePoints) > 1e-8) {
        throw new Error(`Study preflight failed: fair rank comparison does not reconcile for ${row.scenarioId}:${row.designStepMinutes}:${row.evaluationStepMinutes}.`);
      }
    }
    const selected = study.records.find(record => record.scenarioId === row.scenarioId
      && record.objective === row.objective && record.stepMinutes === row.designStepMinutes)?.placement;
    if (!selected || selected.x !== row.x || selected.z !== row.z) {
      throw new Error(`Study preflight failed: cross-score placement does not match selection ${row.scenarioId}:${row.objective}:${row.designStepMinutes}.`);
    }
    if (row.objective === 'total') {
      const winner = study.crossEvaluations.find(candidate => candidate.scenarioId === row.scenarioId
        && candidate.objective === 'total'
        && candidate.designStepMinutes === candidate.evaluationStepMinutes
        && candidate.evaluationStepMinutes === row.evaluationStepMinutes);
      if (!winner || Math.abs(row.regretPersonHours
        - round(Math.max(0, row.proposalPersonHours - winner.proposalPersonHours))) > 1e-8) {
        throw new Error(`Study preflight failed: total objective regret does not reconcile for ${row.scenarioId}:${row.designStepMinutes}:${row.evaluationStepMinutes}.`);
      }
    }
  }

  const summaries = selectionSummaries(study.scenarios, study.records, study.crossEvaluations);
  if (JSON.stringify(summaries) !== JSON.stringify(study.summaries)) {
    throw new Error('Study preflight failed: summaries do not reconcile to the complete record arrays.');
  }
}

async function buildStudy() {
  const source = cloneScene(sampleScene);
  const sourceIssues = validateProject(source);
  if (sourceIssues.length) throw new Error(`${sourceIssues[0].path}: ${sourceIssues[0].message}`);
  const scenarios = buildScenarios(source);
  const contexts = new Map(scenarios.map(scenario => [scenario.id, makeContext(scenario.scene)]));
  const records = [];
  const winners = new Map();

  for (const scenario of scenarios) {
    const context = contexts.get(scenario.id);
    for (const stepMinutes of STEP_MINUTES) {
      for (const objective of OBJECTIVES) {
        const placement = selectPlacement(scenario.scene, context, stepMinutes, objective);
        const record = {
          scenarioId: scenario.id,
          stepMinutes,
          objective,
          candidateCount: context.candidates.length,
          placement
        };
        records.push(record);
        winners.set(`${scenario.id}:${objective}:${stepMinutes}`, placement);
      }
    }
  }

  const crossEvaluations = [];
  for (const scenario of scenarios) {
    const context = contexts.get(scenario.id);
    for (const objective of OBJECTIVES) {
      for (const evaluationStepMinutes of STEP_MINUTES) {
        const winnerKey = `${scenario.id}:${objective}:${evaluationStepMinutes}`;
        const stepWinner = winners.get(winnerKey);
        if (!stepWinner) continue;
        const stepWinnerScore = analyzePlacement(scenario.scene, context, stepWinner, evaluationStepMinutes);
        const baseline = analyzePlan({ ...scenario.scene, objects: context.fixedObjects }, {
          stepMinutes: evaluationStepMinutes,
          cellSize: 2,
          grid: false
        });
        for (const designStepMinutes of STEP_MINUTES) {
          const designChoice = winners.get(`${scenario.id}:${objective}:${designStepMinutes}`);
          if (!designChoice) continue;
          const score = designStepMinutes === evaluationStepMinutes
            ? stepWinnerScore
            : analyzePlacement(scenario.scene, context, designChoice, evaluationStepMinutes);
          const fairness = score.fair;
          const fairnessDifference = fairDifference(fairness, stepWinnerScore.fair);
          const relation = compareFair(fairness, stepWinnerScore.fair);
          crossEvaluations.push({
            scenarioId: scenario.id,
            objective,
            designStepMinutes,
            evaluationStepMinutes,
            x: designChoice.x,
            z: designChoice.z,
            proposalPersonHours: round(score.analysis.totalPersonHours),
            baselinePersonHours: round(baseline.totalPersonHours),
            avoidedPersonHours: round(baseline.totalPersonHours - score.analysis.totalPersonHours),
            shadedPersonHours: round(fairness.shadedPersonHours),
            shadeFractions: fairness.rankedShadeFractions.map(item => ({
              id: item.id,
              fraction: round(item.fraction)
            })),
            weakestZoneIds: fairness.weakestZoneIds,
            leximinRelationToStepWinner: relation > 1e-10
              ? 'better'
              : relation < -1e-10 ? 'worse' : 'tie',
            leximinFirstDifferingShadeRank: fairnessDifference.rank,
            leximinShortfallPercentagePoints: fairnessDifference.shortfallPercentagePoints,
            regretPersonHours: objective === 'total'
              ? round(Math.max(0, score.analysis.totalPersonHours - stepWinnerScore.analysis.totalPersonHours))
              : null
          });
        }
      }
    }
  }

  const scenarioSummaries = selectionSummaries(scenarios, records, crossEvaluations);
  const sourceHashes = {};
  for (const relativePath of SOURCE_PATHS) {
    sourceHashes[relativePath] = createHash('sha256')
      .update(await readFile(path.join(ROOT, relativePath))).digest('hex');
  }

  const publicScenarios = scenarios.map(({ scene, ...scenario }) => ({
    ...scenario,
    candidateCount: contexts.get(scenario.id).candidates.length,
    scene: {
      date: scene.site.date,
      latitude: scene.site.latitude,
      longitude: scene.site.longitude,
      utcOffset: scene.site.utcOffset,
      bounds: scene.bounds,
      zones: scene.zones.map(({ id, x, z, width, depth, people, start, end }) => ({
        id, x, z, width, depth, people, start, end
      })),
      fixedObjects: scene.objects.filter(object => !object.added).map(object => ({ ...object }))
    }
  }));
  const study = {
    title: 'Cross-scenario temporal-step optimizer transfer sensitivity',
    inputPaths: ['public/presets.mjs'],
    outputPath: path.relative(ROOT, OUTPUT).replaceAll(path.sep, '/'),
    sourceHashes,
    method: {
      scenarios: publicScenarios.map(scenario => ({ id: scenario.id, date: scenario.date,
        offsetMinutes: scenario.offsetMinutes, variant: scenario.variant, changes: scenario.changes,
        latitude: scenario.scene.latitude, longitude: scenario.scene.longitude,
        utcOffset: scenario.scene.utcOffset })),
      stepsMinutes: STEP_MINUTES,
      facility: 'One opaque 6-by-6-metre sail at height 3.5 m; each row reselects only the first greedy placement.',
      candidates: 'Existing candidate generator and building-overlap exclusion; every recorded 30-minute placement is parity-checked against production optimizePlan.',
      spatialCellSizeMetres: 2,
      objectives: 'Total minimizes direct-sun person-hours; fair uses leximin active-zone shade fractions then shaded person-hours.',
      transferCheck: 'Each placement selected at each design step is re-evaluated at every scoring step; total-objective regret is versus that scoring step’s full-candidate total winner. Fair comparison is lexicographic, not reduced to one invented scalar.',
      interpretation: 'All outcomes are samples of this model and candidate lattice; no step is a truth reference. The selected dates and interventions are exploratory, not random or representative.',
      limits: 'Twelve fictional scenes, one base site plus isolated latitude and UTC-offset perturbations, selected seasonal dates and time phases, one facility and a 2-metre spatial lattice; no observations or engineering suitability. The latitude/UTC perturbations are not asserted to be actual locations or civil zones.'
    },
    recordCount: records.length,
    crossEvaluationCount: crossEvaluations.length,
    scenarios: publicScenarios,
    records,
    crossEvaluations,
    summaries: scenarioSummaries
  };
  validateStudy(study, scenarios, contexts);
  return study;
}

async function main(args) {
  const mode = args[0] ?? 'write';
  if (!['write', '--preflight', '--verify'].includes(mode) || args.length > 1) {
    throw new Error('Usage: node optimizer-step-transfer-study.mjs [--preflight | --verify]');
  }
  if (mode === 'write' && existsSync(OUTPUT)) throw new Error(`Output exists; refusing overwrite: ${OUTPUT}`);
  if (mode === '--verify' && !existsSync(OUTPUT)) throw new Error(`Verification output does not exist: ${OUTPUT}`);

  const study = await buildStudy();
  if (mode === '--preflight') {
    process.stdout.write(JSON.stringify({ inputPaths: study.inputPaths, outputPath: study.outputPath,
      scenarioCount: study.scenarios.length, recordCount: study.recordCount,
      crossEvaluationCount: study.crossEvaluationCount,
      summaries: study.summaries.map(({ stepPlacements, ...summary }) => summary)
    }, null, 2) + '\n');
    return;
  }
  if (mode === '--verify') {
    const archived = JSON.parse(await readFile(OUTPUT, 'utf8'));
    assert.deepEqual(archived, study, 'Archived cross-scenario study differs from the verified computation.');
    process.stdout.write(`Verified ${study.scenarios.length} scenarios, ${study.recordCount} selections and ${study.crossEvaluationCount} cross-scores.\n`);
    return;
  }

  await writeFile(OUTPUT, `${JSON.stringify(study, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(`Wrote ${study.scenarios.length} scenarios, ${study.recordCount} selections and ${study.crossEvaluationCount} cross-scores to ${study.outputPath}.\n`);
}

main(process.argv.slice(2)).catch(error => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
