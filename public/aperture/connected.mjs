import { analyzeAperture } from './photometry.mjs';

const maximumPixels = 1024;
const maximumEligiblePixels = 24;
const progressInterval = 262_144;
const machineEpsilon = Number.EPSILON;

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label}必须是对象。`);
  }
}

function validateDimensions(width, height) {
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1
    || width * height > maximumPixels) {
    throw new RangeError(`宽高必须为正整数，像素总数不得超过 ${maximumPixels}。`);
  }
  return width * height;
}

function compensatedTotal(items, valueAt, scale = 1) {
  let total = 0;
  let correction = 0;
  for (const item of items) {
    const value = valueAt(item) / scale;
    const next = total + value;
    correction += Math.abs(total) >= Math.abs(value) ? (total - next) + value : (value - next) + total;
    total = next;
  }
  return total + correction;
}

function totalOf(items, valueAt) {
  const total = compensatedTotal(items, valueAt);
  if (Number.isFinite(total)) return total;
  let scale = 0;
  for (const item of items) scale = Math.max(scale, Math.abs(valueAt(item)));
  const scaledTotal = compensatedTotal(items, valueAt, scale) * scale;
  if (!Number.isFinite(scaledTotal)) throw new RangeError('计算超出有限浮点数范围。');
  return scaledTotal;
}

function apertureTotals(indices, pixels) {
  const selected = indices.map((index) => pixels[index]);
  const baseline = totalOf(selected, (pixel) => pixel.baseline);
  const event = totalOf(selected, (pixel) => pixel.event);
  const loss = totalOf(selected, (pixel) => pixel.loss);
  const depth = baseline > 0 ? loss / baseline : null;
  if (![baseline, event, loss].every(Number.isFinite) || (depth !== null && !Number.isFinite(depth))) {
    throw new RangeError('计算超出有限浮点数范围。');
  }
  return { baseline, event, loss, depth };
}

function ratioTolerance(baseline, loss, absoluteLoss, depth, count, compensated = false) {
  const gamma = (count * machineEpsilon) / (1 - count * machineEpsilon);
  const baselineError = gamma * baseline;
  const denominator = baseline - baselineError;
  const sumError = compensated ? 64 * machineEpsilon : gamma;
  const tolerance = (sumError * absoluteLoss + Math.abs(depth) * baselineError) / denominator
    + 8 * machineEpsilon * Math.abs(depth);
  return Number.isFinite(tolerance) ? Math.max(Number.MIN_VALUE, tolerance) : Infinity;
}

function couldImprove(depth, incumbent, direction, tolerance) {
  if (incumbent === null) return true;
  if (depth === incumbent.approximateDepth && depth === incumbent.depth) return false;
  const difference = depth - incumbent.depth;
  return direction < 0 ? difference <= tolerance : difference >= -tolerance;
}

function validateIndices(width, height, indices) {
  const pixelCount = validateDimensions(width, height);
  if (!Array.isArray(indices)) throw new TypeError('像素索引必须是数组。');
  const sorted = [...new Set(indices)];
  for (const index of sorted) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= pixelCount) {
      throw new RangeError('像素索引超出探测器范围。');
    }
  }
  return sorted.sort((first, second) => first - second);
}

export function connectedComponents(width, height, indices) {
  const sorted = validateIndices(width, height, indices);
  const pixelCount = width * height;
  const active = new Uint8Array(pixelCount);
  const visited = new Uint8Array(pixelCount);
  for (const index of sorted) active[index] = 1;
  const components = [];
  for (const start of sorted) {
    if (visited[start]) continue;
    const component = [];
    const queue = [start];
    visited[start] = 1;
    for (let head = 0; head < queue.length; head += 1) {
      const index = queue[head];
      component.push(index);
      const col = index % width;
      const neighbors = [];
      if (col > 0) neighbors.push(index - 1);
      if (col + 1 < width) neighbors.push(index + 1);
      if (index >= width) neighbors.push(index - width);
      if (index + width < pixelCount) neighbors.push(index + width);
      for (const neighbor of neighbors) {
        if (active[neighbor] && !visited[neighbor]) {
          visited[neighbor] = 1;
          queue.push(neighbor);
        }
      }
    }
    component.sort((first, second) => first - second);
    components.push(component);
  }
  return components;
}

export function connectedFrontier(summary, options = {}) {
  requireRecord(summary, '时间窗摘要');
  requireRecord(options, '连通极值选项');
  const { onProgress } = options;
  if (onProgress !== undefined && typeof onProgress !== 'function') {
    throw new TypeError('进度回调必须是函数。');
  }
  analyzeAperture(summary, []);
  const eligibleIndices = [];
  const excludedIndices = [];
  for (const pixel of summary.pixels) {
    if (summary.status === 'ready' && pixel.collected && pixel.baseline > 0) eligibleIndices.push(pixel.index);
    else excludedIndices.push(pixel.index);
  }
  const eligibleCount = eligibleIndices.length;
  if (eligibleCount > maximumEligiblePixels) {
    throw new RangeError(`连通极值最多支持 ${maximumEligiblePixels} 个合格像素。`);
  }
  const totalSubsets = 2 ** eligibleCount - 1;
  const feasibleCounts = Array(eligibleCount + 1).fill(0);
  const extrema = Array.from({ length: eligibleCount + 1 }, () => ({ minimum: null, maximum: null }));
  if (eligibleCount === 0) {
    if (onProgress) onProgress({ evaluatedSubsets: 0, totalSubsets });
    return {
      status: summary.status, eligibleIndices, excludedIndices, entries: [],
      connectedSubsetCount: 0, evaluatedSubsets: 0
    };
  }

  const width = summary.width;
  const height = summary.height;
  const pixels = summary.pixels;
  const localIndex = new Int8Array(pixels.length);
  localIndex.fill(-1);
  eligibleIndices.forEach((index, position) => { localIndex[index] = position; });
  const neighbors = eligibleIndices.map((index) => {
    const col = index % width;
    const result = [];
    if (col > 0 && localIndex[index - 1] >= 0) result.push(localIndex[index - 1]);
    if (col + 1 < width && localIndex[index + 1] >= 0) result.push(localIndex[index + 1]);
    if (index >= width && localIndex[index - width] >= 0) result.push(localIndex[index - width]);
    if (index + width < width * height && localIndex[index + width] >= 0) result.push(localIndex[index + width]);
    return result;
  });
  const parents = new Int8Array(eligibleCount);
  parents.fill(-1);
  const sizes = new Uint8Array(eligibleCount);
  const undo = new Uint8Array(maximumEligiblePixels * 4 * 3);
  let undoLength = 0;
  const selected = [];
  let componentCount = 0;
  let connectedSubsetCount = 0;
  let evaluatedSubsets = 0;
  let nextProgress = progressInterval;
  let lastProgress = -1;

  function rootOf(index) {
    let root = index;
    while (parents[root] !== root) root = parents[root];
    return root;
  }

  function include(position) {
    const checkpoint = undoLength;
    parents[position] = position;
    sizes[position] = 1;
    componentCount += 1;
    for (const neighbor of neighbors[position]) {
      if (parents[neighbor] < 0) continue;
      let firstRoot = rootOf(position);
      let secondRoot = rootOf(neighbor);
      if (firstRoot === secondRoot) continue;
      if (sizes[firstRoot] < sizes[secondRoot]) [firstRoot, secondRoot] = [secondRoot, firstRoot];
      undo[undoLength++] = secondRoot;
      undo[undoLength++] = firstRoot;
      undo[undoLength++] = sizes[firstRoot];
      parents[secondRoot] = firstRoot;
      sizes[firstRoot] += sizes[secondRoot];
      componentCount -= 1;
    }
    return checkpoint;
  }

  function exclude(position, checkpoint) {
    while (undoLength > checkpoint) {
      const previousSize = undo[--undoLength];
      const root = undo[--undoLength];
      const child = undo[--undoLength];
      parents[child] = child;
      sizes[root] = previousSize;
      componentCount += 1;
    }
    parents[position] = -1;
    sizes[position] = 0;
    componentCount -= 1;
  }

  function consider(count, baselineSum, lossSum, absoluteLossSum) {
    if (!Number.isFinite(baselineSum) || !Number.isFinite(lossSum) || !Number.isFinite(absoluteLossSum)) {
      const indices = selected.map((position) => eligibleIndices[position]);
      const totals = apertureTotals(indices, pixels);
      const current = extrema[count];
      const witness = { ...totals, indices, approximateDepth: totals.depth, tolerance: Infinity };
      if (current.minimum === null || totals.depth < current.minimum.depth) current.minimum = witness;
      if (current.maximum === null || totals.depth > current.maximum.depth) current.maximum = witness;
      return;
    }
    const approximateDepth = lossSum / baselineSum;
    const candidateTolerance = ratioTolerance(baselineSum, lossSum, absoluteLossSum, approximateDepth, count);
    const current = extrema[count];
    const mightImproveMinimum = couldImprove(approximateDepth, current.minimum, -1,
      candidateTolerance + (current.minimum?.tolerance ?? 0));
    const mightImproveMaximum = couldImprove(approximateDepth, current.maximum, 1,
      candidateTolerance + (current.maximum?.tolerance ?? 0));
    if (!mightImproveMinimum && !mightImproveMaximum) return;
    const indices = selected.map((position) => eligibleIndices[position]);
    const totals = apertureTotals(indices, pixels);
    const tolerance = ratioTolerance(totals.baseline, totals.loss, absoluteLossSum, totals.depth, count, true);
    const witness = { ...totals, indices, approximateDepth, tolerance };
    if (mightImproveMinimum && (current.minimum === null || totals.depth < current.minimum.depth)) {
      current.minimum = witness;
    }
    if (mightImproveMaximum && (current.maximum === null || totals.depth > current.maximum.depth)) {
      current.maximum = witness;
    }
  }

  function visit(position, count, baselineSum, lossSum, absoluteLossSum) {
    if (position === eligibleCount) {
      if (count === 0) return;
      evaluatedSubsets += 1;
      if (componentCount === 1) {
        connectedSubsetCount += 1;
        feasibleCounts[count] += 1;
        consider(count, baselineSum, lossSum, absoluteLossSum);
      }
      if (onProgress && evaluatedSubsets >= nextProgress) {
        onProgress({ evaluatedSubsets, totalSubsets });
        lastProgress = evaluatedSubsets;
        nextProgress = evaluatedSubsets + progressInterval;
      }
      return;
    }
    const pixel = pixels[eligibleIndices[position]];
    const checkpoint = include(position);
    selected.push(position);
    visit(position + 1, count + 1, baselineSum + pixel.baseline, lossSum + pixel.loss,
      absoluteLossSum + Math.abs(pixel.loss));
    selected.pop();
    exclude(position, checkpoint);
    visit(position + 1, count, baselineSum, lossSum, absoluteLossSum);
  }

  visit(0, 0, 0, 0, 0);
  if (onProgress && lastProgress !== evaluatedSubsets) onProgress({ evaluatedSubsets, totalSubsets });
  const entries = [];
  for (let count = 1; count <= eligibleCount; count += 1) {
    const { minimum, maximum } = extrema[count];
    entries.push({
      count,
      minimum: minimum && stripSearchFields(minimum),
      maximum: maximum && stripSearchFields(maximum),
      feasibleCount: feasibleCounts[count]
    });
  }
  return { status: summary.status, eligibleIndices, excludedIndices, entries, connectedSubsetCount, evaluatedSubsets };
}

function stripSearchFields({ approximateDepth: _approximateDepth, tolerance: _tolerance, ...witness }) {
  return witness;
}
