import { comparePlans, optimizePlanAtSampling } from './analysis.mjs';
import { validateProject } from '../project.mjs';

const stepMinutesValues = [30, 5];
const objectives = ['fair', 'total'];
const cellSize = 2;
const maximumCandidates = 200;
const maximumWork = 12_500_000;
const epsilon = 1e-10;

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function throwIssues(issues) {
  const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
  error.issues = issues;
  throw error;
}

function prepare(scene, options) {
  const issues = validateProject(scene);
  if (issues.length) throwIssues(issues);
  if (!isPlainRecord(options)) throw new TypeError('options must be a plain object');
  const allowed = new Set(['count', 'kind']);
  const unknown = Object.keys(options).filter(key => !allowed.has(key));
  if (unknown.length) throw new TypeError(`unsupported option: ${unknown[0]}`);
  const count = options.count ?? 2;
  const kind = options.kind ?? 'sail';
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    throw new RangeError('count must be an integer from 1 to 4');
  }
  if (!['tree', 'sail'].includes(kind)) throw new TypeError('kind must be tree or sail');

  const fixedObjects = scene.objects.filter(object => !object.added);
  const width = Math.min(6, scene.bounds.width);
  const depth = Math.min(6, scene.bounds.depth);
  const spacing = Math.max(2, Math.min(scene.bounds.width, scene.bounds.depth) / 8);
  const buildings = fixedObjects.filter(object => object.kind === 'building');
  const candidates = boundedCandidates(scene, width, depth, spacing, buildings);
  return { count, kind, fixedObjects, candidates, width, depth };
}

function boundedCandidates(scene, width, depth, spacing, buildings) {
  function axisPositions(extent, footprint, zoneCenters) {
    const minimum = footprint / 2;
    const maximum = extent - footprint / 2;
    const positions = new Set([minimum, maximum]);
    const addPosition = (value) => {
      positions.add(value);
      if (positions.size > maximumCandidates) {
        throw new RangeError(`candidate axis exceeds the supported search limit of ${maximumCandidates}`);
      }
    };
    for (let value = minimum; value < maximum - epsilon; value += spacing) addPosition(value);
    for (const center of zoneCenters) {
      addPosition(Math.max(minimum, Math.min(maximum, center)));
    }
    return [...positions].sort((left, right) => left - right);
  }

  const xs = axisPositions(scene.bounds.width, width, scene.zones.map(zone => zone.x));
  const zs = axisPositions(scene.bounds.depth, depth, scene.zones.map(zone => zone.z));
  const candidates = [];
  for (const z of zs) {
    for (const x of xs) {
      if (buildings.some(building => Math.abs(x - building.x)
        < (width + building.width) / 2 - epsilon
        && Math.abs(z - building.z) < (depth + building.depth) / 2 - epsilon)) continue;
      candidates.push({ x, z });
      if (candidates.length > maximumCandidates) {
        throw new RangeError(`candidate count exceeds the supported range 1–${maximumCandidates}`);
      }
    }
  }
  if (!candidates.length) throw new RangeError('candidate count is 0; no legal placement is available');
  return candidates;
}

function zoneSampleTimeUnits(scene, stepMinutes) {
  let units = 0;
  for (const zone of scene.zones) {
    const start = Math.max(6, zone.start);
    const end = Math.min(20, zone.end);
    const areaCells = Math.ceil(zone.width / cellSize) * Math.ceil(zone.depth / cellSize);
    const timeSamples = Math.ceil(Math.max(0, end - start) * 60 / stepMinutes) + 1;
    units += areaCells * timeSamples;
    if (!Number.isFinite(units)) return Infinity;
  }
  return units;
}

function estimateWork(scene, prepared) {
  const fixedCount = prepared.fixedObjects.length;
  const candidateCount = prepared.candidates.length;
  const searchAnalyses = 3 * fixedCount + prepared.count
    + candidateCount * (prepared.count * fixedCount + prepared.count * (prepared.count + 1) / 2);
  const crossAnalyses = 2 * (2 * fixedCount + prepared.count);
  let work = 0;
  for (const stepMinutes of stepMinutesValues) {
    work += zoneSampleTimeUnits(scene, stepMinutes) * (searchAnalyses + crossAnalyses);
    const gridCells = Math.ceil(scene.bounds.width / cellSize) * Math.ceil(scene.bounds.depth / cellSize);
    const daySamples = Math.ceil(14 * 60 / stepMinutes);
    work += gridCells * daySamples * Math.max(1, 2 * fixedCount + prepared.count);
    if (!Number.isFinite(work)) return Infinity;
  }
  return work * objectives.length;
}

function placement(result) {
  return result.objects.filter(object => object.added).map(object => ({
    id: object.id,
    kind: object.kind,
    x: object.x,
    z: object.z,
    width: object.width,
    depth: object.depth,
    height: object.height,
    transmission: object.transmission
  }));
}

function samePlacement(left, right) {
  return left.length === right.length && left.every((object, index) => {
    const candidate = right[index];
    return candidate && object.kind === candidate.kind && object.x === candidate.x
      && object.z === candidate.z && object.width === candidate.width
      && object.depth === candidate.depth && object.height === candidate.height
      && object.transmission === candidate.transmission;
  });
}

function fairMetrics(analysis, scene) {
  return analysis.zones.filter(metric => metric.scheduledHours > 0
    && scene.zones.some(zone => zone.id === metric.id && zone.people > 0))
    .map(metric => ({ id: metric.id, fraction: metric.shadeFraction }))
    .sort((left, right) => left.fraction - right.fraction || left.id.localeCompare(right.id));
}

function compareFair(left, right) {
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const difference = left[index].fraction - right[index].fraction;
    if (Math.abs(difference) > epsilon) return difference;
  }
  return left.length - right.length;
}

function validateComparison(scene, comparison, stepMinutes) {
  if (!comparison || typeof comparison !== 'object'
    || ![comparison.baseline, comparison.proposal].every(result => result?.stepMinutes === stepMinutes
      && result.cellSize === cellSize && Array.isArray(result.zones))) {
    throw new TypeError(`optimizer returned a malformed ${stepMinutes}-minute comparison`);
  }
  for (const layout of ['baseline', 'proposal']) {
    const zones = comparison[layout].zones;
    if (zones.length !== scene.zones.length || zones.some((metric, index) => metric.id !== scene.zones[index].id)) {
      throw new TypeError(`optimizer ${layout} metrics do not match scene zone order`);
    }
  }
}

function throwWorkLimit(estimatedWork) {
  const error = new RangeError(`推荐摆位稳定性核对估算工作量 ${Number.isFinite(estimatedWork)
    ? estimatedWork.toLocaleString('en-US') : 'Infinity'} 超过上限 ${maximumWork.toLocaleString('en-US')} 个采样-物件步骤。`);
  error.estimatedWork = estimatedWork;
  error.maximumWork = maximumWork;
  throw error;
}

export function compareOptimizerSensitivity(scene, options = {}) {
  const prepared = prepare(scene, options);
  const estimatedWork = estimateWork(scene, prepared);
  if (!Number.isFinite(estimatedWork) || estimatedWork > maximumWork) throwWorkLimit(estimatedWork);

  const entries = stepMinutesValues.map(stepMinutes => {
    const results = Object.create(null);
    for (const objective of objectives) {
      const optimized = optimizePlanAtSampling(scene, {
        count: prepared.count,
        kind: prepared.kind,
        objective,
        stepMinutes,
        cellSize
      });
      validateComparison(scene, optimized.comparison, stepMinutes);
      results[objective] = {
        objects: placement(optimized),
        comparison: optimized.comparison,
        evaluated: optimized.evaluated,
        explanation: optimized.explanation
      };
    }
    return { stepMinutes, objectives: results };
  });

  const crossEvaluations = [];
  for (const objective of objectives) {
    for (const design of entries) {
      for (const evaluation of entries) {
        const designResult = design.objectives[objective];
        const comparison = design.stepMinutes === evaluation.stepMinutes
          ? designResult.comparison
          : comparePlans({ ...scene, objects: scene.objects.filter(object => !object.added)
            .concat(designResult.objects.map(object => ({ ...object, added: true }))) }, {
            stepMinutes: evaluation.stepMinutes,
            cellSize,
            grid: false
          });
        validateComparison(scene, comparison, evaluation.stepMinutes);
        const selectedMetrics = comparison.proposal;
        const reference = evaluation.objectives[objective].comparison.proposal;
        const selectedFair = fairMetrics(selectedMetrics, scene);
        const referenceFair = fairMetrics(reference, scene);
        const leximinDifference = compareFair(selectedFair, referenceFair);
        const weakest = selectedFair[0]?.fraction ?? null;
        crossEvaluations.push({
          objective,
          designStepMinutes: design.stepMinutes,
          evaluationStepMinutes: evaluation.stepMinutes,
          objects: structuredClone(designResult.objects),
          comparison: structuredClone(comparison),
          leximinRelationToEvaluationStepChoice: leximinDifference > epsilon
            ? 'better' : leximinDifference < -epsilon ? 'worse' : 'tie',
          totalRegretPersonHours: objective === 'total'
            ? Math.max(0, selectedMetrics.totalPersonHours - reference.totalPersonHours)
            : null,
          weakestShadeShortfallPercentagePoints: objective === 'fair' && weakest !== null
            ? Math.max(0, ((referenceFair[0]?.fraction ?? 0) - weakest) * 100)
            : null
        });
      }
    }
  }

  const placementsChanged = Object.fromEntries(objectives.map(objective => [objective,
    !samePlacement(entries[0].objectives[objective].objects, entries[1].objectives[objective].objects)
  ]));
  return {
    status: 'ready',
    stepMinutes: [...stepMinutesValues],
    cellSize,
    count: prepared.count,
    kind: prepared.kind,
    estimatedWork,
    candidateCount: prepared.candidates.length,
    placementsChanged,
    entries,
    crossEvaluations,
    note: '各步长独立运行同一有限候选贪心优化器；跨步长回评只比较这些布局。5 分钟不是更真实的参考，也不构成误差界或全局最优证明。主优化仍采用 30 分钟、2 米采样；本核对只读，不应用或保存布局。'
  };
}
