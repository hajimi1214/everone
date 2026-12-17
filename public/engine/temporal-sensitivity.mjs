import { comparePlans } from './analysis.mjs';
import { validateProject } from '../project.mjs';

const stepMinutesValues = [30, 15, 10, 5, 1];
const cellSize = 2;
const maximumWork = 5_000_000;

function estimateWork(scene) {
  const objectEvaluations = Math.max(1, scene.objects.length
    + scene.objects.filter(object => !object.added).length);
  let estimatedWork = 0;

  for (const zone of scene.zones) {
    const start = Math.max(6, zone.start);
    const end = Math.min(20, zone.end);
    if (end <= start) continue;

    const spatialSamples = Math.ceil(zone.width / cellSize) * Math.ceil(zone.depth / cellSize);
    for (const stepMinutes of stepMinutesValues) {
      const timeSamples = Math.ceil((end - start) * 60 / stepMinutes) + 1;
      estimatedWork += spatialSamples * timeSamples * objectEvaluations;
      if (!Number.isFinite(estimatedWork)) return Infinity;
    }
  }

  return estimatedWork;
}

function throwIssues(issues) {
  const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
  error.issues = issues;
  throw error;
}

function throwWorkLimit(estimatedWork) {
  const format = value => Number.isFinite(value) ? value.toLocaleString('en-US') : String(value);
  const error = new RangeError(
    `时间敏感性核对估算工作量 ${format(estimatedWork)} 次采样-物件评估，超过上限 ${format(maximumWork)}。`
  );
  error.estimatedWork = estimatedWork;
  error.maximumWork = maximumWork;
  throw error;
}

export function compareTemporalSensitivity(scene) {
  const issues = validateProject(scene);
  if (issues.length > 0) throwIssues(issues);

  const estimatedWork = estimateWork(scene);
  if (!Number.isFinite(estimatedWork) || estimatedWork > maximumWork) {
    throwWorkLimit(estimatedWork);
  }

  const baselineSampling = { stepMinutes: stepMinutesValues[0], cellSize, grid: false };
  const baselineComparison = comparePlans(scene, baselineSampling);
  const entries = [{ stepMinutes: stepMinutesValues[0], comparison: baselineComparison }];

  for (const stepMinutes of stepMinutesValues.slice(1)) {
    entries.push({
      stepMinutes,
      comparison: comparePlans(scene, { stepMinutes, cellSize, grid: false })
    });
  }

  return { cellSize, entries };
}
