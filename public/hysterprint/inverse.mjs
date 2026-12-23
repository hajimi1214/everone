import { replayImprint } from './engine.mjs';

function validateTarget(options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('目标印面选项必须是对象。');
  }
  const { resolution = 32, target } = options;
  if (!Number.isInteger(resolution) || resolution < 4 || resolution > 64) {
    throw new RangeError('印面分辨率必须是 4 到 64 的整数。');
  }
  if (!Array.isArray(target) || target.length !== resolution * resolution) {
    throw new RangeError('目标必须是完整覆盖分辨率平方个格子的数组。');
  }
  const copy = [];
  for (let index = 0; index < target.length; index += 1) {
    const column = index % resolution;
    const row = Math.floor(index / resolution);
    const value = target[index];
    if (row > column ? value !== null : value !== 0 && value !== 1) {
      throw new RangeError('目标有效格只能是 0 或 1，三角区域外必须为 null。');
    }
    copy.push(value);
  }
  return { resolution, target: copy };
}

function solveCutoffs(target, resolution) {
  const choices = Array.from({ length: resolution }, () => new Array(resolution + 1).fill(-1));
  let suffixCosts = new Array(resolution + 1).fill(0);
  for (let row = resolution - 1; row >= 0; row -= 1) {
    let rowOnes = 0;
    for (let column = row; column < resolution; column += 1) rowOnes += target[row * resolution + column];
    let prefixOnes = 0;
    let bestCost = rowOnes + suffixCosts[0];
    let bestCutoff = -1;
    const currentCosts = new Array(resolution + 1);
    for (let previous = -1; previous < resolution; previous += 1) {
      if (previous >= row) {
        prefixOnes += target[row * resolution + previous];
        const cost = rowOnes + previous - row + 1 - 2 * prefixOnes + suffixCosts[previous + 1];
        if (cost < bestCost) {
          bestCost = cost;
          bestCutoff = previous;
        }
      }
      currentCosts[previous + 1] = bestCost;
      choices[row][previous + 1] = bestCutoff;
    }
    suffixCosts = currentCosts;
  }
  const cutoffs = [];
  let previous = resolution - 1;
  for (let row = 0; row < resolution; row += 1) {
    previous = choices[row][previous + 1];
    cutoffs.push(previous);
  }
  return { cutoffs, minimum: suffixCosts[resolution] };
}

function synthesizeDrives(cutoffs, resolution) {
  const drives = [];
  let lastOnRow = -1;
  for (let row = 0; row < resolution && cutoffs[row] !== -1; row += 1) {
    if (row === 0 || cutoffs[row] !== cutoffs[row - 1]) {
      if (row > 0) drives.push(-1 + 2 * row / resolution);
      drives.push(-1 + 2 * (cutoffs[row] + 1) / resolution);
    }
    lastOnRow = row;
  }
  if (lastOnRow >= 0 && lastOnRow < cutoffs[lastOnRow]) {
    drives.push(-1 + 2 * (lastOnRow + 1) / resolution);
  }
  return drives;
}

export function fitTarget(options = {}) {
  const { resolution, target } = validateTarget(options);
  const { cutoffs, minimum } = solveCutoffs(target, resolution);
  const drives = synthesizeDrives(cutoffs, resolution);
  const imprint = replayImprint(drives, { resolution });
  const mismatchIndices = [];
  for (let index = 0; index < target.length; index += 1) {
    const cell = imprint.cells[index];
    if (cell !== null && cell.state !== target[index]) mismatchIndices.push(index);
  }
  if (mismatchIndices.length !== minimum) throw new Error('驱动重放未实现有限继电器网格的最优拟合。');
  return { imprint, drives, mismatches: minimum, mismatchIndices, target, cutoffs };
}
