import { comparePlans } from './analysis.mjs';
import { compareSpatialPhases } from './phase.mjs';
import { validateProject } from '../project.mjs';

const cellSizes = [2, 1, 0.5];
const phaseValues = [0, 0.25, 0.5, 0.75];
const stepMinutes = 30;

export function compareResolutions(scene, options = {}) {
  const issues = validateProject(scene);
  if (issues.length > 0) {
    const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
    error.issues = issues;
    throw error;
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('采样核对选项必须是对象。');
  }
  for (const key of Object.keys(options)) {
    if (key !== 'minimumShadeFraction') throw new TypeError(`不支持采样核对选项：${key}`);
  }
  const minimumShadeFraction = options.minimumShadeFraction ?? null;
  if (minimumShadeFraction !== null
    && (typeof minimumShadeFraction !== 'number' || !Number.isFinite(minimumShadeFraction)
      || minimumShadeFraction < 0 || minimumShadeFraction > 1)) {
    throw new RangeError('minimumShadeFraction 必须是 0 到 1 之间的有限数值。');
  }

  const entries = cellSizes.map((cellSize) => ({
    cellSize,
    comparison: comparePlans(scene, { stepMinutes, cellSize, grid: false })
  }));
  const phaseCheck = compareSpatialPhases(scene, {
    cellSize: 1,
    stepMinutes,
    phases: phaseValues,
    minimumShadeFraction
  });
  return { entries, stepMinutes, phaseCheck };
}
