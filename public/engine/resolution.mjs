import { comparePlans } from './analysis.mjs';
import { validateProject } from '../project.mjs';

const cellSizes = [2, 1, 0.5];
const stepMinutes = 30;

export function compareResolutions(scene) {
  const issues = validateProject(scene);
  if (issues.length > 0) {
    const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
    error.issues = issues;
    throw error;
  }

  const entries = cellSizes.map((cellSize) => ({
    cellSize,
    comparison: comparePlans(scene, { stepMinutes, cellSize, grid: false })
  }));
  return { entries, stepMinutes };
}
