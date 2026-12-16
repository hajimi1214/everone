import { analyzePlan, candidatePositions, comparePlans } from './analysis.mjs';
import { validateProject } from '../project.mjs';

const stepMinutes = 30;
const cellSize = 2;
const candidateLimit = 200;
const scoreTolerance = 1e-9;

function validateScene(scene) {
  const issues = validateProject(scene);
  if (issues.length > 0) {
    const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
    error.issues = issues;
    throw error;
  }
}

function validateOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }
  const minimumShadeFraction = options.minimumShadeFraction;
  if (typeof minimumShadeFraction !== 'number' || !Number.isFinite(minimumShadeFraction)
    || minimumShadeFraction < 0 || minimumShadeFraction > 1) {
    throw new RangeError('minimumShadeFraction must be finite and between 0 and 1');
  }
  const count = options.count ?? 2;
  if (!Number.isInteger(count) || count < 1 || count > 2) {
    throw new RangeError('count must be an integer from 1 to 2');
  }
  const kind = options.kind ?? 'sail';
  if (!['tree', 'sail'].includes(kind)) throw new TypeError('kind must be tree or sail');
  return { minimumShadeFraction, count, kind };
}

function proposalId(kind, usedIds, sequence) {
  let id = `commonshade-${kind}-${sequence}`;
  while (usedIds.has(id)) id = `commonshade-${kind}-${++sequence}`;
  return id;
}

function overlapsBuilding(candidate, width, depth, building) {
  return Math.abs(candidate.x - building.x) < (width + building.width) / 2 - 1e-10
    && Math.abs(candidate.z - building.z) < (depth + building.depth) / 2 - 1e-10;
}

function compareLeximin(left, right) {
  for (let index = 0; index < left.shades.length; index += 1) {
    const difference = left.shades[index] - right.shades[index];
    if (Math.abs(difference) > scoreTolerance) {
      return difference > 0 ? 1 : -1;
    }
  }
  return 0;
}

function betterTotal(left, right) {
  const personHourDifference = left.proposal.totalPersonHours - right.proposal.totalPersonHours;
  if (Math.abs(personHourDifference) > scoreTolerance) {
    return personHourDifference < 0;
  }
  if (left.facilities.length !== right.facilities.length) {
    return left.facilities.length < right.facilities.length;
  }
  return compareLeximin(left, right) > 0;
}

function resultComparison(scene, fixedObjects, facilities) {
  return comparePlans({ ...scene, objects: [...fixedObjects, ...facilities] }, {
    stepMinutes, cellSize, grid: false
  });
}

function explanationFor({ status, candidates, evaluated, target, maximum, count }) {
  if (status === 'candidate-limit') {
    return `可用候选中心有 ${candidates} 个，超过 ${candidateLimit} 个上限；二设施组合的枚举量按候选数平方增长。本次未进行布局搜索，也未生成可应用方案。`;
  }
  if (status === 'no-active-zones') {
    return '没有同时满足人数大于零和日间占用时长大于零的有效组；不进行布局搜索。';
  }
  if (status === 'infeasible') {
    return `在当前 ${candidates} 个离散候选中心、最多 ${count} 座设施的穷举中，最高可达最低组遮蔽比例为 ${(maximum * 100).toFixed(2)}%，低于目标 ${(target * 100).toFixed(2)}%；不输出近似布局供应用。共评估 ${evaluated} 个组合。`;
  }
  return `在当前 ${candidates} 个离散候选中心中穷举 0 至 ${count} 座设施组合，找到满足最低遮蔽目标的总直射人时最小布局。只将人数和日间占用均为正的有效组纳入目标；固定使用 30 分钟时间步长与 2 米空间采样，共评估 ${evaluated} 个组合。`;
}

function messageFor(status, target, maximum) {
  if (status === 'no-active-zones') return '当前没有人数和日间占用均为正的有效组，遮蔽目标不适用。';
  if (status === 'candidate-limit') return `候选中心超过 ${candidateLimit} 个上限；本次未搜索，也没有可应用布局。`;
  if (status === 'infeasible') {
    return `当前离散候选集最高可达 ${(maximum * 100).toFixed(2)}% 遮蔽，未达到 ${(target * 100).toFixed(2)}% 目标。`;
  }
  return `已找到满足 ${(target * 100).toFixed(2)}% 最低遮蔽目标的固定布局。`;
}

export function optimizeWithShadeFloor(scene, options = {}) {
  validateScene(scene);
  const { minimumShadeFraction, count, kind } = validateOptions(options);
  const fixedObjects = scene.objects.filter((object) => !object.added);
  const buildings = fixedObjects.filter((object) => object.kind === 'building');
  const width = Math.min(6, scene.bounds.width);
  const depth = Math.min(6, scene.bounds.depth);
  const height = kind === 'tree' ? 5 : 3.5;
  const transmission = kind === 'tree' ? 0.15 : 0;
  const spacing = Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8);
  const analysisOptions = { stepMinutes, cellSize, grid: false };
  const fixedScene = { ...scene, objects: fixedObjects };
  const baseline = analyzePlan(fixedScene, analysisOptions);
  const baselineById = new Map(baseline.zones.map((zone) => [zone.id, zone]));
  const activeZones = scene.zones.filter((zone) => (
    zone.people > 0 && baselineById.get(zone.id).scheduledHours > 0
  ));

  if (activeZones.length === 0) {
    return {
      status: 'no-active-zones',
      feasible: false,
      minimumShadeFraction,
      maximumAttainableShadeFraction: null,
      objects: null,
      comparison: null,
      count: 0,
      explanation: explanationFor({ status: 'no-active-zones' }),
      message: messageFor('no-active-zones'),
      evaluated: 0
    };
  }

  const candidates = candidatePositions(scene, width, depth, spacing)
    .filter((candidate) => !buildings.some((building) => overlapsBuilding(candidate, width, depth, building)));
  if (candidates.length > candidateLimit) {
    return {
      status: 'candidate-limit',
      feasible: false,
      minimumShadeFraction,
      maximumAttainableShadeFraction: null,
      objects: null,
      comparison: null,
      count: 0,
      explanation: explanationFor({ status: 'candidate-limit', candidates: candidates.length }),
      message: messageFor('candidate-limit'),
      evaluated: 0
    };
  }

  const usedIds = new Set([
    ...scene.objects.map((object) => object.id),
    ...scene.zones.map((zone) => zone.id)
  ]);
  const ids = [];
  for (let index = 0; index < count; index += 1) {
    const id = proposalId(kind, usedIds, index + 1);
    usedIds.add(id);
    ids.push(id);
  }
  const facilityAt = (position, index) => ({
    id: ids[index], kind, x: position.x, z: position.z,
    width, depth, height, transmission, added: true
  });
  let evaluated = 0;
  let bestFeasible = null;
  let bestAttainable = null;

  function evaluate(facilities) {
    const proposal = facilities.length === 0
      ? baseline
      : analyzePlan({ ...scene, objects: [...fixedObjects, ...facilities] }, analysisOptions);
    const byId = new Map(proposal.zones.map((zone) => [zone.id, zone]));
    const shades = activeZones.map((zone) => byId.get(zone.id).shadeFraction).sort((a, b) => a - b);
    const candidate = { facilities, proposal, shades, minimumShadeFraction: shades[0] };
    evaluated += 1;

    if (!bestAttainable
      || candidate.minimumShadeFraction > bestAttainable.minimumShadeFraction
      || (candidate.minimumShadeFraction === bestAttainable.minimumShadeFraction
        && betterTotal(candidate, bestAttainable))) {
      bestAttainable = candidate;
    }
    if (candidate.minimumShadeFraction >= minimumShadeFraction
      && (!bestFeasible || betterTotal(candidate, bestFeasible))) {
      bestFeasible = candidate;
    }
  }

  evaluate([]);
  for (let first = 0; first < candidates.length; first += 1) {
    evaluate([facilityAt(candidates[first], 0)]);
  }
  if (count === 2) {
    for (let first = 0; first < candidates.length; first += 1) {
      for (let second = first; second < candidates.length; second += 1) {
        evaluate([facilityAt(candidates[first], 0), facilityAt(candidates[second], 1)]);
      }
    }
  }

  if (!bestFeasible) {
    return {
      status: 'infeasible',
      feasible: false,
      minimumShadeFraction,
      maximumAttainableShadeFraction: bestAttainable.minimumShadeFraction,
      objects: null,
      comparison: resultComparison(scene, fixedObjects, bestAttainable.facilities),
      count: 0,
      explanation: explanationFor({
        status: 'infeasible', candidates: candidates.length, evaluated,
        target: minimumShadeFraction, maximum: bestAttainable.minimumShadeFraction, count
      }),
      message: messageFor('infeasible', minimumShadeFraction, bestAttainable.minimumShadeFraction),
      evaluated
    };
  }

  const objects = [...fixedObjects, ...bestFeasible.facilities];
  return {
    status: 'feasible',
    feasible: true,
    minimumShadeFraction,
    maximumAttainableShadeFraction: bestAttainable.minimumShadeFraction,
    objects,
    count: bestFeasible.facilities.length,
    comparison: comparePlans({ ...scene, objects }, { stepMinutes, cellSize, grid: false }),
    explanation: explanationFor({ status: 'feasible', candidates: candidates.length, evaluated, count }),
    message: messageFor('feasible', minimumShadeFraction),
    evaluated
  };
}
