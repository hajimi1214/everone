import { transmissionAt } from './geometry.mjs';
import { sunPosition } from './solar.mjs';
import { validateProject } from '../project.mjs';

const dayStart = 6;
const dayEnd = 20;
const epsilon = 1e-10;
const maximumCells = 4_096;
const maximumWork = 5_000_000;

function issue(path, message, value) {
  const raw = JSON.stringify(value) ?? String(value);
  return { path, message: `${message} 原值 ${raw}`, raw };
}

function throwIssues(code, issues) {
  const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
  error.code = code;
  error.issues = issues;
  throw error;
}

function validateOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throwIssues('INVALID_ARGUMENT', [issue('options', '选项必须是对象。', options)]);
  }
  const stepMinutes = options.stepMinutes ?? 30;
  const cellSize = options.cellSize ?? 2;
  const unsupported = Object.keys(options).filter((key) => !['stepMinutes', 'cellSize'].includes(key));
  const issues = [];
  if (unsupported.length) issues.push(issue(`options.${unsupported[0]}`, '不支持此选项。', options[unsupported[0]]));
  if (!Number.isInteger(stepMinutes) || stepMinutes < 1 || stepMinutes > 30) {
    issues.push(issue('options.stepMinutes', '必须是 1–30 的整数。', stepMinutes));
  }
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    issues.push(issue('options.cellSize', '必须是正数。', cellSize));
  }
  if (issues.length) throwIssues('INVALID_ARGUMENT', issues);
  return { stepMinutes, cellSize };
}

function timeIntervals(start, end, stepHours) {
  const intervals = [];
  let index = Math.floor((start - dayStart) / stepHours);
  while (true) {
    const binStart = dayStart + index * stepHours;
    const from = Math.max(start, binStart);
    const to = Math.min(end, binStart + stepHours);
    if (to - from > epsilon) intervals.push({ start: from, end: to, midpoint: (from + to) / 2, duration: to - from });
    if (binStart + stepHours >= end - epsilon) break;
    index += 1;
  }
  return intervals;
}

function spatialSamples(zone, cellSize) {
  const samples = [];
  const left = zone.x - zone.width / 2;
  const top = zone.z - zone.depth / 2;
  const columns = Math.ceil(zone.width / cellSize);
  const rows = Math.ceil(zone.depth / cellSize);
  for (let row = 0; row < rows; row += 1) {
    const zOffset = row * cellSize;
    const depth = Math.min(cellSize, zone.depth - zOffset);
    for (let column = 0; column < columns; column += 1) {
      const xOffset = column * cellSize;
      const width = Math.min(cellSize, zone.width - xOffset);
      samples.push({
        x: left + xOffset + width / 2, z: top + zOffset + depth / 2,
        width, depth, area: width * depth
      });
    }
  }
  return samples;
}

function validateSpatialBudget(scene, zone, zoneIndex, cellSize, timeSamples) {
  const columns = Math.ceil(zone.width / cellSize);
  const rows = Math.ceil(zone.depth / cellSize);
  const cells = columns * rows;
  const path = `scene.zones[${zoneIndex}]`;
  if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || !Number.isSafeInteger(cells) || cells > maximumCells) {
    throwIssues('WORK_BUDGET_EXCEEDED', [issue(path,
      `固定位置连续性核对需要 ${cells} 个空间单元，超过 ${maximumCells} 个预算；不会自动降低分辨率。`, zone)]);
  }
  const work = cells * timeSamples * Math.max(1, scene.objects.length * 2);
  if (!Number.isSafeInteger(work) || work > maximumWork) {
    throwIssues('WORK_BUDGET_EXCEEDED', [issue(path,
      `固定位置连续性核对需要 ${work} 次采样-物件步骤，超过 ${maximumWork} 次预算；不会自动降低分辨率。`, zone)]);
  }
  return { columns, rows, cells };
}

function createMetric() {
  return { exposureHours: 0, longestReducedDirectRunHours: 0, longestUnblockedDirectRunHours: 0, reducedRun: 0, unblockedRun: 0 };
}

function updateMetric(metric, transmission, duration) {
  metric.exposureHours += transmission * duration;
  if (transmission < 1 - epsilon) {
    metric.reducedRun += duration;
    metric.unblockedRun = 0;
  } else {
    metric.unblockedRun += duration;
    metric.reducedRun = 0;
  }
  metric.longestReducedDirectRunHours = Math.max(metric.longestReducedDirectRunHours, metric.reducedRun);
  metric.longestUnblockedDirectRunHours = Math.max(metric.longestUnblockedDirectRunHours, metric.unblockedRun);
}

function finishMetric(metric) {
  return {
    exposureHours: metric.exposureHours,
    longestReducedDirectRunHours: metric.longestReducedDirectRunHours,
    longestUnblockedDirectRunHours: metric.longestUnblockedDirectRunHours
  };
}

export function summarizeContinuity(timeline, transmissionKey = 'transmission') {
  const metric = createMetric();
  for (const slot of timeline) {
    if (!slot.daylight) {
      metric.reducedRun = 0;
      metric.unblockedRun = 0;
      continue;
    }
    updateMetric(metric, slot[transmissionKey], slot.duration);
  }
  return finishMetric(metric);
}

export function compareZoneContinuity(scene, zoneId, options = {}) {
  const sceneIssues = validateProject(scene);
  if (sceneIssues.length) throwIssues('INVALID_SCENE', sceneIssues);
  if (typeof zoneId !== 'string' || zoneId.replace(/[\p{White_Space}\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, '').length === 0) {
    throwIssues('INVALID_ARGUMENT', [issue('zoneId', '区域 ID 必须是非空字符串。', zoneId)]);
  }
  const { stepMinutes, cellSize } = validateOptions(options);
  const zone = scene.zones.find((candidate) => candidate.id === zoneId);
  if (!zone) throwIssues('ZONE_NOT_FOUND', [issue('zoneId', '场景中找不到此使用区域。', zoneId)]);

  const occupiedHours = Math.max(0, Math.min(dayEnd, zone.end) - Math.max(dayStart, zone.start));
  const timeSamples = occupiedHours > 0 ? Math.ceil(occupiedHours * 60 / stepMinutes) + 1 : 0;
  validateSpatialBudget(scene, zone, scene.zones.indexOf(zone), cellSize, timeSamples);
  const intervals = timeIntervals(Math.max(dayStart, zone.start), Math.min(dayEnd, zone.end), stepMinutes / 60);
  if (intervals.length === 0) return { status: 'no-daylight', zoneId, sampling: { stepMinutes, cellSize }, scheduledHours: 0, slots: [], cells: [] };
  const solarSamples = intervals.map((interval) => {
    const sun = sunPosition(scene.site, interval.midpoint);
    return { interval, sun, daylight: sun.up > 0 && sun.altitude > 0 };
  });
  if (!solarSamples.some((sample) => sample.daylight)) {
    return { status: 'no-daylight', zoneId, sampling: { stepMinutes, cellSize }, scheduledHours: 0, slots: [], cells: [] };
  }
  const cells = spatialSamples(zone, cellSize);
  const baselineObjects = scene.objects.filter((object) => !object.added);
  const proposalObjects = scene.objects;
  const cellTimelines = cells.map(() => []);
  const slots = [];
  let scheduledHours = 0;
  for (const { interval, sun, daylight } of solarSamples) {
    slots.push({ start: interval.start, end: interval.end, daylight });
    if (!daylight) {
      cells.forEach((_cell, index) => {
        cellTimelines[index].push({ start: interval.start, end: interval.end, duration: interval.duration, daylight: false, baselineTransmission: null, proposalTransmission: null });
      });
      continue;
    }
    scheduledHours += interval.duration;
    cells.forEach((cell, index) => {
      cellTimelines[index].push({
        start: interval.start, end: interval.end, duration: interval.duration, daylight: true,
        baselineTransmission: transmissionAt(cell.x, cell.z, baselineObjects, sun),
        proposalTransmission: transmissionAt(cell.x, cell.z, proposalObjects, sun)
      });
    });
  }

  if (scheduledHours <= 0) {
    return { status: 'no-daylight', zoneId, sampling: { stepMinutes, cellSize }, scheduledHours: 0, slots: [], cells: [] };
  }
  return {
    status: 'ready', zoneId, sampling: { stepMinutes, cellSize }, scheduledHours,
    slots,
    cells: cells.map((cell, index) => ({
      x: cell.x, z: cell.z, width: cell.width, depth: cell.depth, area: cell.area,
      baseline: summarizeContinuity(cellTimelines[index], 'baselineTransmission'),
      proposal: summarizeContinuity(cellTimelines[index], 'proposalTransmission'),
      timeline: cellTimelines[index].map(({ start, end, daylight, baselineTransmission, proposalTransmission }) => ({
        start, end, daylight, baselineTransmission, proposalTransmission
      }))
    }))
  };
}
