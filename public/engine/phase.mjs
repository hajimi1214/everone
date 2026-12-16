import { transmissionAt } from './geometry.mjs';
import { sunPosition } from './solar.mjs';
import { validateProject } from '../project.mjs';

const dayStart = 6;
const dayEnd = 20;
const maximumPhaseAxisValues = 16;
const maximumIntegrationWork = 5_000_000;

function visibleRaw(value) {
  let serialized;
  try {
    serialized = JSON.stringify(value, (_key, item) => (
      typeof item === 'number' && !Number.isFinite(item) ? String(item) : item
    ));
  } catch {
    serialized = JSON.stringify('<unserializable>');
  }
  if (serialized === undefined) serialized = JSON.stringify(String(value));

  return serialized.replace(/[\p{Cc}\p{Cf}\p{Zs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, (character) => {
    if (character === ' ') return character;
    return character.split('').map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
  });
}

function optionIssue(path, message, value) {
  const raw = visibleRaw(value);
  return { path, message: `${message} 原值 ${raw}`, raw };
}

function throwIssues(issues) {
  const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
  error.issues = issues;
  throw error;
}

function validateOptions(options) {
  const issues = [];
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return {
      issues: [optionIssue('options', '采样选项必须是对象。', options)],
      cellSize: 1,
      stepMinutes: 30,
      phases: [],
      minimumShadeFraction: null
    };
  }

  for (const key of Object.keys(options)) {
    if (!['cellSize', 'stepMinutes', 'phases', 'minimumShadeFraction'].includes(key)) {
      issues.push(optionIssue(`options.${key}`, '不支持此采样选项。', options[key]));
    }
  }

  const cellSize = options.cellSize === undefined ? 1 : options.cellSize;
  const stepMinutes = options.stepMinutes === undefined ? 30 : options.stepMinutes;
  const phases = options.phases === undefined ? [0, 0.25, 0.5, 0.75] : options.phases;
  const minimumShadeFraction = options.minimumShadeFraction == null
    ? null : options.minimumShadeFraction;

  if (typeof cellSize !== 'number' || !Number.isFinite(cellSize) || cellSize <= 0) {
    issues.push(optionIssue('options.cellSize', '空间采样尺寸必须是有限正数。', cellSize));
  }
  if (typeof stepMinutes !== 'number' || !Number.isFinite(stepMinutes) || stepMinutes <= 0) {
    issues.push(optionIssue('options.stepMinutes', '时间步长必须是有限正数。', stepMinutes));
  } else if (stepMinutes / 60 === 0) {
    issues.push(optionIssue('options.stepMinutes', '时间步长换算为小时后必须仍大于零。', stepMinutes));
  }

  if (!Array.isArray(phases) || phases.length === 0) {
    issues.push(optionIssue('options.phases', 'phase 清单必须是非空数组。', phases));
  } else if (phases.length > maximumPhaseAxisValues) {
    issues.push(optionIssue(`options.phases.length`, `每个空间轴最多允许 ${maximumPhaseAxisValues} 个 phase 值。`, phases.length));
  } else {
    const seen = new Set();
    for (const [index, phase] of phases.entries()) {
      const path = `options.phases[${index}]`;
      if (typeof phase !== 'number' || !Number.isFinite(phase) || phase < 0 || phase >= 1) {
        issues.push(optionIssue(path, 'phase 必须是 [0, 1) 内的有限数值。', phase));
      }
      if (seen.has(phase)) {
        issues.push(optionIssue(path, 'phase 值不能重复。', phase));
      }
      seen.add(phase);
    }
  }

  if (minimumShadeFraction !== null
    && (typeof minimumShadeFraction !== 'number' || !Number.isFinite(minimumShadeFraction)
      || minimumShadeFraction < 0 || minimumShadeFraction > 1)) {
    issues.push(optionIssue('options.minimumShadeFraction', '遮荫下限必须是 0 到 1 之间的有限数值。', minimumShadeFraction));
  }

  return { issues, cellSize, stepMinutes, phases, minimumShadeFraction };
}

function timeIntervals(start, end, stepHours) {
  const intervals = [];
  let index = Math.floor((start - dayStart) / stepHours);
  while (true) {
    const binStart = dayStart + index * stepHours;
    const from = Math.max(start, binStart);
    const to = Math.min(end, binStart + stepHours);
    if (to > from) intervals.push({ midpoint: (from + to) / 2, duration: to - from });
    if (binStart + stepHours >= end) break;
    index += 1;
  }
  return intervals;
}

function axisSlices(start, length, cellSize, phaseFraction) {
  const end = start + length;
  const slices = [];
  const firstLength = phaseFraction * cellSize;
  let cursor = start;

  if (firstLength > 0) {
    const next = Math.min(end, cursor + firstLength);
    slices.push({ start: cursor, end: next });
    cursor = next;
  }

  while (cursor < end) {
    const next = Math.min(end, cursor + cellSize);
    if (next <= cursor) {
      throw new RangeError('cellSize is too small to advance the zone lattice at this coordinate');
    }
    slices.push({ start: cursor, end: next });
    cursor = next;
  }
  return slices;
}

function zoneSamples(zone, cellSize, phaseXFraction, phaseZFraction) {
  const west = zone.x - zone.width / 2;
  const north = zone.z - zone.depth / 2;
  const xs = axisSlices(west, zone.width, cellSize, phaseXFraction);
  const zs = axisSlices(north, zone.depth, cellSize, phaseZFraction);
  const samples = [];

  // Iterate north-to-south then west-to-east, matching analyzePlan's summation order at phase zero.
  for (const zSlice of zs) {
    for (const xSlice of xs) {
      samples.push({
        x: (xSlice.start + xSlice.end) / 2,
        z: (zSlice.start + zSlice.end) / 2,
        area: (xSlice.end - xSlice.start) * (zSlice.end - zSlice.start)
      });
    }
  }
  return samples;
}

function estimatedIntegrationWork(zones, cellSize, stepMinutes, phaseValueCount) {
  const timeSlices = Math.ceil((dayEnd - dayStart) * 60 / stepMinutes);
  let spatialSamples = 0;
  for (const zone of zones) {
    const xCount = Math.ceil(zone.width / cellSize) + 1;
    const zCount = Math.ceil(zone.depth / cellSize) + 1;
    spatialSamples += xCount * zCount;
  }
  return phaseValueCount ** 2 * timeSlices * spatialSamples;
}

function normalizedShade(exposureHours, scheduledHours) {
  return scheduledHours > 0 ? Math.max(0, Math.min(1, 1 - exposureHours / scheduledHours)) : 0;
}

function analyzePhase(scene, objects, zones, cellSize, stepMinutes, phaseXFraction, phaseZFraction, minimumShadeFloor, sunCache) {
  let totalPersonHours = 0;
  const resultZones = zones.map((zone) => {
    const samples = zoneSamples(zone, cellSize, phaseXFraction, phaseZFraction);
    const area = samples.reduce((sum, sample) => sum + sample.area, 0);
    const intervals = timeIntervals(Math.max(dayStart, zone.start), Math.min(dayEnd, zone.end), stepMinutes / 60);
    let exposureHours = 0;
    let scheduledHours = 0;

    for (const interval of intervals) {
      const key = interval.midpoint.toPrecision(15);
      if (!sunCache.has(key)) sunCache.set(key, sunPosition(scene.site, interval.midpoint));
      const sun = sunCache.get(key);
      if (sun.up <= 0 || sun.altitude <= 0) continue;

      scheduledHours += interval.duration;
      let areaTransmission = 0;
      for (const sample of samples) {
        areaTransmission += transmissionAt(sample.x, sample.z, objects, sun) * sample.area;
      }
      exposureHours += areaTransmission / area * interval.duration;
    }

    exposureHours = Math.max(0, Math.min(scheduledHours, exposureHours));
    const shadeHours = Math.max(0, scheduledHours - exposureHours);
    const personHours = exposureHours * zone.people;
    totalPersonHours += personHours;
    return {
      id: zone.id,
      exposureHours,
      shadeHours,
      shadeFraction: normalizedShade(exposureHours, scheduledHours),
      personHours,
      scheduledHours
    };
  });

  const activeZones = resultZones.filter((result, index) => (
    zones[index].people > 0 && result.scheduledHours > 0
  ));
  const minimumShadeFraction = activeZones.length > 0
    ? Math.min(...activeZones.map((zone) => zone.shadeFraction))
    : null;
  const meetsFloor = minimumShadeFloor === null || activeZones.length === 0
    ? null
    : activeZones.every((zone) => zone.shadeFraction >= minimumShadeFloor);
  const failedZoneIds = minimumShadeFloor === null
    ? []
    : activeZones.filter((zone) => zone.shadeFraction < minimumShadeFloor).map((zone) => zone.id);

  return {
    phaseXFraction,
    phaseZFraction,
    proposal: { zones: resultZones, totalPersonHours },
    minimumShadeFraction,
    meetsFloor,
    failedZoneIds
  };
}

export function compareSpatialPhases(scene, options = {}) {
  const sceneIssues = validateProject(scene);
  const { issues: optionIssues, cellSize, stepMinutes, phases, minimumShadeFraction } = validateOptions(options);
  const issues = [...sceneIssues, ...optionIssues];
  if (issues.length === 0) {
    const estimatedWork = estimatedIntegrationWork(scene.zones, cellSize, stepMinutes, phases.length);
    if (!Number.isFinite(estimatedWork) || estimatedWork > maximumIntegrationWork) {
      issues.push(optionIssue(
        'options',
        `相位核对估算工作量超过上限 ${maximumIntegrationWork.toLocaleString('en-US')} 个空间-时间样本。`,
        { cellSize, stepMinutes, phaseValues: phases.length, estimatedWork }
      ));
    }
  }
  if (issues.length > 0) throwIssues(issues);

  const zoneRanges = new Map(scene.zones.map((zone) => [zone.id, {
    id: zone.id,
    minShadeFraction: null,
    maxShadeFraction: null,
    shadeFractionSum: 0,
    phasesMeetingFloor: minimumShadeFraction === null ? null : 0,
    phaseCount: 0,
    evaluatedPhaseCount: 0
  }]));
  const phaseResults = [];
  const sunCache = new Map();
  const objects = scene.objects;

  for (const phaseXFraction of phases) {
    for (const phaseZFraction of phases) {
      const phase = analyzePhase(
        scene, objects, scene.zones, cellSize, stepMinutes,
        phaseXFraction, phaseZFraction, minimumShadeFraction, sunCache
      );
      phaseResults.push(phase);

      for (const zoneResult of phase.proposal.zones) {
        const range = zoneRanges.get(zoneResult.id);
        range.phaseCount += 1;
        const zone = scene.zones.find(({ id }) => id === zoneResult.id);
        if (zoneResult.scheduledHours > 0) {
          range.minShadeFraction = range.minShadeFraction === null
            ? zoneResult.shadeFraction
            : Math.min(range.minShadeFraction, zoneResult.shadeFraction);
          range.maxShadeFraction = range.maxShadeFraction === null
            ? zoneResult.shadeFraction
            : Math.max(range.maxShadeFraction, zoneResult.shadeFraction);
          range.shadeFractionSum += zoneResult.shadeFraction;
          range.evaluatedPhaseCount += 1;
          if (minimumShadeFraction !== null && zone.people > 0
            && zoneResult.shadeFraction >= minimumShadeFraction) {
            range.phasesMeetingFloor += 1;
          }
        }
      }
    }
  }

  const ranges = [...zoneRanges.values()].map((range) => ({
    id: range.id,
    minShadeFraction: range.minShadeFraction,
    maxShadeFraction: range.maxShadeFraction,
    meanShadeFraction: range.evaluatedPhaseCount > 0
      ? range.shadeFractionSum / range.evaluatedPhaseCount
      : null,
    phasesMeetingFloor: range.phasesMeetingFloor,
    phaseCount: range.phaseCount,
    evaluatedPhaseCount: range.evaluatedPhaseCount
  }));

  return {
    cellSize,
    stepMinutes,
    phaseValues: phases,
    minimumShadeFraction,
    phases: phaseResults,
    zoneRanges: ranges,
    phaseCount: phaseResults.length
  };
}
