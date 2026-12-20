import { transmissionAt } from './geometry.mjs';
import { sunPosition } from './solar.mjs';

const dayStart = 6;
const dayEnd = 20;
const epsilon = 1e-10;
const maximumSamples = 250_000;
const maximumWork = 5_000_000;

function throwWorkLimit(path, estimate, maximum, unit) {
  const error = new RangeError(`${path} estimates ${Number.isFinite(estimate) ? estimate : 'Infinity'} ${unit}, exceeding the limit of ${maximum}.`);
  error.code = 'WORK_BUDGET_EXCEEDED';
  error.estimate = estimate;
  error.maximum = maximum;
  throw error;
}

function estimateSamples(width, depth, cellSize) {
  return Math.ceil(width / cellSize) * Math.ceil(depth / cellSize);
}

function estimateIntervals(hours, stepMinutes) {
  return hours > 0 ? Math.ceil(hours * 60 / stepMinutes) + 1 : 0;
}

function validateSamplingBudget(scene, { stepMinutes, cellSize, includeAdded, grid }) {
  const objects = includeAdded ? scene.objects : scene.objects.filter((object) => !object.added);
  const objectChecks = Math.max(1, objects.length);
  let samples = 0;
  let work = estimateIntervals(dayEnd - dayStart, stepMinutes);

  if (grid) {
    const gridSamples = estimateSamples(scene.bounds.width, scene.bounds.depth, cellSize);
    const gridIntervals = estimateIntervals(dayEnd - dayStart, stepMinutes);
    samples += gridSamples;
    work += gridSamples * gridIntervals * objectChecks;
  }

  for (const zone of scene.zones) {
    const zoneSamples = estimateSamples(zone.width, zone.depth, cellSize);
    const occupiedHours = Math.max(0, Math.min(dayEnd, zone.end) - Math.max(dayStart, zone.start));
    samples += zoneSamples;
    work += zoneSamples * estimateIntervals(occupiedHours, stepMinutes) * objectChecks;
  }

  if (!Number.isSafeInteger(samples) || samples > maximumSamples) {
    throwWorkLimit('analysis samples', samples, maximumSamples, 'spatial samples');
  }
  if (!Number.isSafeInteger(work) || work > maximumWork) {
    throwWorkLimit('analysis work', work, maximumWork, 'sample-object evaluations');
  }
}

function validateScene(scene) {
  if (!scene || !scene.site || !scene.bounds || !Array.isArray(scene.objects) || !Array.isArray(scene.zones)) {
    throw new TypeError('scene must contain site, bounds, objects, and zones');
  }
  for (const key of ['width', 'depth']) {
    if (!Number.isFinite(scene.bounds[key]) || scene.bounds[key] <= 0) {
      throw new RangeError(`bounds.${key} must be positive and finite`);
    }
  }
  sunPosition(scene.site, 12);

  for (const zone of scene.zones) {
    for (const key of ['x', 'z', 'width', 'depth', 'people', 'start', 'end']) {
      if (!Number.isFinite(zone?.[key])) throw new TypeError(`zone.${key} must be finite`);
    }
    if (zone.width <= 0 || zone.depth <= 0 || zone.people < 0
      || zone.start < 0 || zone.end > 24 || zone.end < zone.start) {
      throw new RangeError('zone dimensions, people, or schedule are outside supported bounds');
    }
  }
}

function validateOptions(options) {
  const stepMinutes = options.stepMinutes ?? 30;
  const cellSize = options.cellSize ?? 2;
  if (!Number.isFinite(stepMinutes) || stepMinutes <= 0) {
    throw new RangeError('stepMinutes must be positive and finite');
  }
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new RangeError('cellSize must be positive and finite');
  }
  if (options.includeAdded !== undefined && typeof options.includeAdded !== 'boolean') {
    throw new TypeError('includeAdded must be a boolean');
  }
  if (options.grid !== undefined && typeof options.grid !== 'boolean') {
    throw new TypeError('grid must be a boolean');
  }
  return { stepMinutes, cellSize, includeAdded: options.includeAdded ?? true, grid: options.grid ?? true };
}

function validateZoneDetailId(scene, zoneDetailId) {
  if (zoneDetailId === undefined) return;
  if (typeof zoneDetailId !== 'string'
    || zoneDetailId.replace(/[\p{White_Space}\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, '').length === 0) {
    const error = new TypeError('options.zoneDetailId must be a nonempty zone ID string');
    error.code = 'INVALID_ARGUMENT';
    throw error;
  }
  if (!scene.zones.some((zone) => zone.id === zoneDetailId)) {
    const error = new RangeError('options.zoneDetailId must identify a zone in the scene');
    error.code = 'ZONE_NOT_FOUND';
    throw error;
  }
}

function timeIntervals(start, end, stepHours) {
  const intervals = [];
  let index = Math.floor((start - dayStart) / stepHours);
  while (true) {
    const binStart = dayStart + index * stepHours;
    const from = Math.max(start, binStart);
    const to = Math.min(end, binStart + stepHours);
    if (to - from > epsilon) intervals.push({ midpoint: (from + to) / 2, duration: to - from });
    if (binStart + stepHours >= end - epsilon) break;
    index += 1;
  }
  return intervals;
}

function spatialSamples(zone, cellSize) {
  const samples = [];
  const left = zone.x - zone.width / 2;
  const top = zone.z - zone.depth / 2;
  const right = left + zone.width;
  const bottom = top + zone.depth;

  for (let z = top; z < bottom - epsilon;) {
    const nextZ = Math.min(bottom, z + cellSize);
    if (nextZ <= z) throwWorkLimit('zone z sampling', Infinity, maximumSamples, 'spatial samples');
    for (let x = left; x < right - epsilon;) {
      const nextX = Math.min(right, x + cellSize);
      if (nextX <= x) throwWorkLimit('zone x sampling', Infinity, maximumSamples, 'spatial samples');
      samples.push({
        x: (x + nextX) / 2,
        z: (z + nextZ) / 2,
        area: (nextX - x) * (nextZ - z)
      });
      x = nextX;
    }
    z = nextZ;
  }
  return samples;
}

function spatialDetailSamples(zone, cellSize) {
  const samples = [];
  const left = zone.x - zone.width / 2;
  const top = zone.z - zone.depth / 2;
  const right = left + zone.width;
  const bottom = top + zone.depth;

  for (let z = top; z < bottom - epsilon;) {
    const nextZ = Math.min(bottom, z + cellSize);
    if (nextZ <= z) throwWorkLimit('zone z sampling', Infinity, maximumSamples, 'spatial samples');
    for (let x = left; x < right - epsilon;) {
      const nextX = Math.min(right, x + cellSize);
      if (nextX <= x) throwWorkLimit('zone x sampling', Infinity, maximumSamples, 'spatial samples');
      samples.push({
        x: (x + nextX) / 2,
        z: (z + nextZ) / 2,
        width: nextX - x,
        depth: nextZ - z,
        area: (nextX - x) * (nextZ - z),
        exposureHours: 0
      });
      x = nextX;
    }
    z = nextZ;
  }
  return samples;
}

function gridSamples(bounds, cellSize) {
  const cols = Math.ceil(bounds.width / cellSize);
  const rows = Math.ceil(bounds.depth / cellSize);
  const samples = [];
  for (let row = 0; row < rows; row += 1) {
    const z0 = row * cellSize;
    const z1 = Math.min(bounds.depth, z0 + cellSize);
    for (let col = 0; col < cols; col += 1) {
      const x0 = col * cellSize;
      const x1 = Math.min(bounds.width, x0 + cellSize);
      samples.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2 });
    }
  }
  return { cols, rows, samples };
}

function normalizedExposure(exposureHours, scheduledHours) {
  return scheduledHours > 0 ? Math.max(0, Math.min(1, 1 - exposureHours / scheduledHours)) : 0;
}

export function analyzePlan(scene, options = {}) {
  validateScene(scene);
  const { stepMinutes, cellSize, includeAdded, grid } = validateOptions(options);
  const zoneDetailId = options.zoneDetailId;
  validateZoneDetailId(scene, zoneDetailId);
  if (stepMinutes / 60 === 0) {
    throwWorkLimit('stepMinutes', Infinity, maximumWork, 'sample-object evaluations');
  }
  validateSamplingBudget(scene, { stepMinutes, cellSize, includeAdded, grid });
  let zoneSpatial;
  const objects = includeAdded ? scene.objects : scene.objects.filter((object) => !object.added);
  const zoneWork = scene.zones.map((zone) => {
    const detailed = zoneDetailId !== undefined && zone.id === zoneDetailId;
    const samples = detailed ? spatialDetailSamples(zone, cellSize) : spatialSamples(zone, cellSize);
    if (detailed) zoneSpatial = { zoneId: zoneDetailId, cells: samples };
    const area = samples.reduce((sum, sample) => sum + sample.area, 0);
    return {
      zone,
      samples,
      area,
      intervals: timeIntervals(Math.max(dayStart, zone.start), Math.min(dayEnd, zone.end), stepMinutes / 60),
      exposureHours: 0,
      scheduledHours: 0
    };
  });
  const dayIntervals = timeIntervals(dayStart, dayEnd, stepMinutes / 60);
  const gridInfo = grid ? gridSamples(scene.bounds, cellSize) : null;
  const gridValues = gridInfo ? Array(gridInfo.samples.length).fill(0) : null;
  const sunCache = new Map();

  function sunAt(hour) {
    const key = hour.toPrecision(15);
    if (!sunCache.has(key)) sunCache.set(key, sunPosition(scene.site, hour));
    return sunCache.get(key);
  }

  let daylightHours = 0;
  for (const interval of dayIntervals) {
    const sun = sunAt(interval.midpoint);
    if (sun.up <= 0 || sun.altitude <= 0) continue;
    daylightHours += interval.duration;
    if (gridInfo) {
      for (let index = 0; index < gridInfo.samples.length; index += 1) {
        const sample = gridInfo.samples[index];
        gridValues[index] += transmissionAt(sample.x, sample.z, objects, sun) * interval.duration;
      }
    }
  }

  for (const work of zoneWork) {
    if (work.area <= 0) continue;
    if (zoneSpatial && work.samples === zoneSpatial.cells) {
      for (const interval of work.intervals) {
        const sun = sunAt(interval.midpoint);
        if (sun.up <= 0 || sun.altitude <= 0) continue;
        work.scheduledHours += interval.duration;
        let areaTransmission = 0;
        for (const sample of work.samples) {
          const transmission = transmissionAt(sample.x, sample.z, objects, sun);
          areaTransmission += transmission * sample.area;
          sample.exposureHours += transmission * interval.duration;
        }
        work.exposureHours += areaTransmission / work.area * interval.duration;
      }
      continue;
    }
    for (const interval of work.intervals) {
      const sun = sunAt(interval.midpoint);
      if (sun.up <= 0 || sun.altitude <= 0) continue;
      work.scheduledHours += interval.duration;
      let areaTransmission = 0;
      for (const sample of work.samples) {
        areaTransmission += transmissionAt(sample.x, sample.z, objects, sun) * sample.area;
      }
      work.exposureHours += areaTransmission / work.area * interval.duration;
    }
  }

  let totalPersonHours = 0;
  let totalOccupiedPersonHours = 0;
  const zones = zoneWork.map((work) => {
    const exposureHours = Math.max(0, Math.min(work.scheduledHours, work.exposureHours));
    const shadeHours = Math.max(0, work.scheduledHours - exposureHours);
    const personHours = exposureHours * work.zone.people;
    totalPersonHours += personHours;
    totalOccupiedPersonHours += work.scheduledHours * work.zone.people;
    return {
      id: work.zone.id,
      exposureHours,
      shadeHours,
      shadeFraction: normalizedExposure(exposureHours, work.scheduledHours),
      personHours,
      scheduledHours: work.scheduledHours
    };
  });

  const result = {
    grid: gridInfo ? {
      cols: gridInfo.cols,
      rows: gridInfo.rows,
      cellSize,
      values: gridValues
    } : null,
    zones,
    totalPersonHours,
    totalOccupiedPersonHours,
    protection: totalOccupiedPersonHours > 0
      ? Math.max(0, Math.min(1, 1 - totalPersonHours / totalOccupiedPersonHours))
      : 0,
    daylightHours,
    stepMinutes,
    cellSize
  };
  if (zoneSpatial) result.zoneSpatial = zoneSpatial;
  return result;
}

export function comparePlans(scene, options = {}) {
  validateScene(scene);
  const analysisOptions = { ...options, includeAdded: true };
  const baselineScene = {
    ...scene,
    objects: scene.objects.filter((object) => !object.added)
  };
  const baseline = analyzePlan(baselineScene, analysisOptions);
  const proposal = analyzePlan(scene, analysisOptions);
  const avoidedPersonHours = Math.max(0, baseline.totalPersonHours - proposal.totalPersonHours);
  const improvementPercent = baseline.totalPersonHours > 0
    ? Math.max(0, Math.min(100, avoidedPersonHours / baseline.totalPersonHours * 100))
    : 0;

  return { baseline, proposal, avoidedPersonHours, improvementPercent };
}

export function candidatePositions(scene, width, depth, spacing) {
  const { bounds, zones } = scene;

  function axisPositions(extent, footprint, zoneCenters) {
    const minimum = footprint / 2;
    const maximum = extent - footprint / 2;
    const positions = new Set([minimum, maximum]);
    for (let value = minimum; value < maximum - epsilon; value += spacing) positions.add(value);
    for (const center of zoneCenters) positions.add(Math.max(minimum, Math.min(maximum, center)));
    return [...positions].sort((left, right) => left - right);
  }

  const xs = axisPositions(bounds.width, width, zones.map((zone) => zone.x));
  const zs = axisPositions(bounds.depth, depth, zones.map((zone) => zone.z));
  const candidates = [];
  for (const z of zs) {
    for (const x of xs) {
      candidates.push({ x, z });
    }
  }
  return candidates;
}

function overlapsBuilding(candidate, width, depth, building) {
  return Math.abs(candidate.x - building.x) < (width + building.width) / 2 - epsilon
    && Math.abs(candidate.z - building.z) < (depth + building.depth) / 2 - epsilon;
}

function fairMetrics(analysis, scene) {
  const activeZoneIds = new Set(scene.zones.filter((zone) => zone.people > 0).map((zone) => zone.id));
  const occupiedZones = analysis.zones.filter((zone) => activeZoneIds.has(zone.id) && zone.scheduledHours > 0);
  return {
    shadeFractions: occupiedZones.map((zone) => zone.shadeFraction).sort((left, right) => left - right),
    shadedPersonHours: Math.max(0, analysis.totalOccupiedPersonHours - analysis.totalPersonHours)
  };
}

function compareFairMetrics(left, right) {
  for (let index = 0; index < left.shadeFractions.length; index += 1) {
    const difference = left.shadeFractions[index] - right.shadeFractions[index];
    if (Math.abs(difference) > epsilon) return difference;
  }
  return left.shadedPersonHours - right.shadedPersonHours;
}

function proposalId(kind, usedIds, sequence) {
  let id = `commonshade-${kind}-${sequence}`;
  while (usedIds.has(id)) id = `commonshade-${kind}-${++sequence}`;
  return id;
}

function optimizePlanWithSampling(scene, options, analysisResolution) {
  validateScene(scene);
  const count = options.count ?? 2;
  const kind = options.kind ?? 'sail';
  const objective = options.objective ?? 'total';
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    throw new RangeError('count must be an integer from 1 to 4');
  }
  if (!['tree', 'sail'].includes(kind)) throw new TypeError('kind must be tree or sail');
  if (!['total', 'fair'].includes(objective)) throw new TypeError('objective must be total or fair');

  const fixedObjects = scene.objects.filter((object) => !object.added);
  const buildings = fixedObjects.filter((object) => object.kind === 'building');
  const usedIds = new Set([
    ...scene.objects.map((object) => object.id),
    ...scene.zones.map((zone) => zone.id)
  ]);
  const bounds = scene.bounds;
  const width = Math.min(6, bounds.width);
  const depth = Math.min(6, bounds.depth);
  const height = kind === 'tree' ? 5 : 3.5;
  const transmission = kind === 'tree' ? 0.15 : 0;
  const spacing = Math.max(2, Math.min(bounds.width, bounds.depth) / 8);
  const candidates = candidatePositions(scene, width, depth, spacing)
    .filter((candidate) => !buildings.some((building) => overlapsBuilding(candidate, width, depth, building)));
  const candidateOptions = { ...analysisResolution, grid: false, includeAdded: true };
  const chosen = [];
  let evaluated = 0;
  let currentObjects = [...fixedObjects];
  let currentScene = { ...scene, objects: currentObjects };
  let currentAnalysis = analyzePlan(currentScene, candidateOptions);
  let currentFairMetrics = objective === 'fair' ? fairMetrics(currentAnalysis, scene) : null;

  for (let placement = 1; placement <= count; placement += 1) {
    let best = null;
    const id = proposalId(kind, usedIds, placement);
    for (const candidate of candidates) {
      const facility = {
        id,
        kind,
        x: candidate.x,
        z: candidate.z,
        width,
        depth,
        height,
        transmission,
        added: true
      };
      const candidateObjects = currentObjects.concat(facility);
      const candidateAnalysis = analyzePlan({ ...scene, objects: candidateObjects }, candidateOptions);
      evaluated += 1;
      const marginalBenefit = currentAnalysis.totalPersonHours - candidateAnalysis.totalPersonHours;
      const candidateFairMetrics = objective === 'fair' ? fairMetrics(candidateAnalysis, scene) : null;
      if (objective === 'total' ? marginalBenefit <= epsilon
        : compareFairMetrics(candidateFairMetrics, currentFairMetrics) <= epsilon) continue;

      if (!best
        || (objective === 'total' && marginalBenefit > best.marginalBenefit + epsilon)
        || (objective === 'fair' && compareFairMetrics(candidateFairMetrics, best.fairMetrics) > epsilon)) {
        best = {
          facility,
          analysis: candidateAnalysis,
          marginalBenefit,
          fairMetrics: candidateFairMetrics
        };
      }
    }

    if (!best) break;
    chosen.push(best.facility);
    usedIds.add(best.facility.id);
    currentObjects = currentObjects.concat(best.facility);
    currentScene = { ...scene, objects: currentObjects };
    currentAnalysis = best.analysis;
    currentFairMetrics = best.fairMetrics;
  }

  const objects = fixedObjects.concat(chosen);
  const comparison = comparePlans({ ...scene, objects }, analysisResolution);
  const objectiveText = objective === 'total'
    ? '优先减少全体占用者的直射日照人时'
    : '按各占用区从低到高依次改善遮阴比例，并以遮荫人时打破并列';
  const explanation = `确定性贪心启发式：${objectiveText}。候选中心按约 ${spacing.toFixed(1)} 米粗网格及占用区中心搜索，每轮最多评估 ${candidates.length} 个位置；候选分析与最终比较统一采用 ${analysisResolution.stepMinutes} 分钟时间步长和 ${analysisResolution.cellSize} 米区域采样。网格、采样与固定设施尺寸会限制结果精度；未评估成本或工程适用性。`;

  return { objects, comparison, objective, explanation, evaluated };
}

export function optimizePlan(scene, options = {}) {
  return optimizePlanWithSampling(scene, options, { stepMinutes: 30, cellSize: 2 });
}

export function optimizePlanAtSampling(scene, options = {}) {
  const stepMinutes = options.stepMinutes;
  const cellSize = options.cellSize ?? 2;
  if (!Number.isFinite(stepMinutes) || ![5, 30].includes(stepMinutes)) {
    throw new RangeError('stepMinutes must be either 5 or 30 for an optimizer sampling comparison');
  }
  if (!Number.isFinite(cellSize) || cellSize !== 2) {
    throw new RangeError('cellSize must be 2 metres for an optimizer sampling comparison');
  }
  return optimizePlanWithSampling(scene, options, { stepMinutes, cellSize });
}
