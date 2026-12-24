const maximumPixels = 1024;
const maximumFluxValues = 5_000_000;
const maximumIterations = 128;
const maximumScoreEvaluations = 5_000_000;
const roundingFactor = 64 * Number.EPSILON;

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label}必须是对象。`);
  }
}

function requireFinite(value) {
  if (!Number.isFinite(value)) throw new RangeError('计算超出有限浮点数范围。');
  return value;
}

function validateDimensions({ width, height }) {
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

function totalOf(items, valueAt, divisor = 1) {
  const total = compensatedTotal(items, valueAt);
  if (Number.isFinite(total)) return requireFinite(total / divisor);
  let scale = 0;
  for (const item of items) scale = Math.max(scale, Math.abs(valueAt(item)));
  return requireFinite((compensatedTotal(items, valueAt, scale) / divisor) * scale);
}

function validateWindows(options) {
  requireRecord(options, '时间窗选项');
  const { event, reference, qualityZeroOnly = true } = options;
  if (!Array.isArray(reference) || reference.length !== 2) {
    throw new TypeError('必须指定两个参考时间窗。');
  }
  const gates = [event, ...reference].map((gate) => {
    if (!Array.isArray(gate) || gate.length !== 2 || !gate.every(Number.isFinite) || gate[0] >= gate[1]) {
      throw new RangeError('每个时间窗必须有两个有限且严格递增的端点。');
    }
    return gate.slice();
  });
  const chronological = gates.slice().sort((first, second) => first[0] - second[0]);
  for (let index = 1; index < chronological.length; index += 1) {
    if (chronological[index][0] <= chronological[index - 1][1]) {
      throw new RangeError('闭区间时间窗不能重叠或接触。');
    }
  }
  if (typeof qualityZeroOnly !== 'boolean') throw new TypeError('质量筛选选项必须为布尔值。');
  return { windows: { event: gates[0], reference: gates.slice(1) }, qualityZeroOnly };
}

function validateDataset(dataset) {
  requireRecord(dataset, '数据集');
  const pixelCount = validateDimensions(dataset);
  const { apertureBits, rows } = dataset;
  if (!Array.isArray(apertureBits) || apertureBits.length !== pixelCount) {
    throw new RangeError('孔径位数组必须完整覆盖所有像素。');
  }
  const collectedIndices = [];
  const pipelineIndices = [];
  for (let index = 0; index < pixelCount; index += 1) {
    const bits = apertureBits[index];
    if (!Number.isSafeInteger(bits) || bits < 0) throw new TypeError('孔径位必须为非负安全整数。');
    if (bits & 1) collectedIndices.push(index);
    if (bits & 2) pipelineIndices.push(index);
  }
  if (!Array.isArray(rows) || rows.length * pixelCount > maximumFluxValues) {
    throw new RangeError(`数据行必须为数组，通量项总数不得超过 ${maximumFluxValues}。`);
  }
  for (let index = 0; index < rows.length; index += 1) {
    const sample = rows[index];
    requireRecord(sample, `第 ${index} 行`);
    if (sample.time !== null && typeof sample.time !== 'number') {
      throw new TypeError(`第 ${index} 行时间必须为数字或 null。`);
    }
    if (!Number.isSafeInteger(sample.quality) || !Number.isSafeInteger(sample.cadence)) {
      throw new TypeError(`第 ${index} 行质量位和序号必须为安全整数。`);
    }
    if (!Array.isArray(sample.flux) || sample.flux.length !== pixelCount) {
      throw new RangeError(`第 ${index} 行通量必须完整覆盖所有像素。`);
    }
    for (const flux of sample.flux) {
      if (flux !== null && typeof flux !== 'number') {
        throw new TypeError(`第 ${index} 行通量必须为数字或 null。`);
      }
    }
  }
  return { collectedIndices, pipelineIndices };
}

function inGate(time, gate) {
  return time >= gate[0] && time <= gate[1];
}

export function summarizeWindows(dataset, options) {
  const { windows, qualityZeroOnly } = validateWindows(options);
  const { collectedIndices, pipelineIndices } = validateDataset(dataset);
  const acceptedRows = [];
  const eventIndices = [];
  const referenceIndices = [];
  for (let index = 0; index < dataset.rows.length; index += 1) {
    const sample = dataset.rows[index];
    if (!Number.isFinite(sample.time) || (qualityZeroOnly && sample.quality !== 0)
      || !collectedIndices.every((pixelIndex) => Number.isFinite(sample.flux[pixelIndex]))) continue;
    acceptedRows.push(index);
    if (inGate(sample.time, windows.event)) eventIndices.push(index);
    if (windows.reference.some((gate) => inGate(sample.time, gate))) referenceIndices.push(index);
  }
  const status = eventIndices.length > 0 && referenceIndices.length > 0 ? 'ready' : 'insufficient';
  const pixels = dataset.apertureBits.map((bits, index) => {
    const collected = Boolean(bits & 1);
    let baseline = null;
    let event = null;
    let loss = null;
    if (collected && status === 'ready') {
      baseline = totalOf(referenceIndices, (rowIndex) => dataset.rows[rowIndex].flux[index], referenceIndices.length);
      event = totalOf(eventIndices, (rowIndex) => dataset.rows[rowIndex].flux[index], eventIndices.length);
      loss = requireFinite(baseline - event);
    }
    return { index, col: index % dataset.width, row: Math.floor(index / dataset.width), collected, baseline, event, loss };
  });
  return {
    status, width: dataset.width, height: dataset.height, pixels,
    eventCount: eventIndices.length, referenceCount: referenceIndices.length,
    acceptedRows, eventIndices, referenceIndices, collectedIndices, pipelineIndices, windows, qualityZeroOnly
  };
}

function validateSummary(summary) {
  requireRecord(summary, '时间窗摘要');
  const pixelCount = validateDimensions(summary);
  if ((summary.status !== 'ready' && summary.status !== 'insufficient')
    || !Array.isArray(summary.pixels) || summary.pixels.length !== pixelCount) {
    throw new TypeError('时间窗摘要状态或像素数组无效。');
  }
  for (let index = 0; index < pixelCount; index += 1) {
    const pixel = summary.pixels[index];
    requireRecord(pixel, '摘要像素');
    if (pixel.index !== index || pixel.col !== index % summary.width || pixel.row !== Math.floor(index / summary.width)
      || typeof pixel.collected !== 'boolean') throw new TypeError('摘要像素索引或坐标无效。');
    const values = [pixel.baseline, pixel.event, pixel.loss];
    if (summary.status === 'ready' && pixel.collected ? !values.every(Number.isFinite) : !values.every((value) => value === null)) {
      throw new TypeError('摘要的已采集像素必须有完整有限值；未采集或样本不足时必须为 null。');
    }
  }
}

function apertureTotals(pixels) {
  const baseline = totalOf(pixels, (pixel) => pixel.baseline);
  const event = totalOf(pixels, (pixel) => pixel.event);
  const loss = totalOf(pixels, (pixel) => pixel.loss);
  const depth = baseline > 0 ? requireFinite(loss / baseline) : null;
  return { baseline, event, loss, depth };
}

export function analyzeAperture(summary, mask) {
  validateSummary(summary);
  if (!Array.isArray(mask)) throw new TypeError('孔径必须是像素索引数组。');
  for (const index of mask) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= summary.pixels.length) {
      throw new RangeError('孔径包含无效像素索引。');
    }
  }
  const uniqueIndices = [...new Set(mask)].sort((first, second) => first - second);
  const indices = uniqueIndices.filter((index) => summary.pixels[index].collected);
  const ignoredIndices = uniqueIndices.filter((index) => !summary.pixels[index].collected);
  const totals = summary.status === 'ready' ? apertureTotals(indices.map((index) => summary.pixels[index]))
    : { baseline: null, event: null, loss: null, depth: null };
  return { status: summary.status, pixelCount: indices.length, indices, ignoredIndices, ...totals };
}

function chooseSubset(pixels, count, ratio, direction, budget) {
  budget.evaluations += pixels.length;
  if (budget.evaluations > maximumScoreEvaluations) {
    throw new RangeError(`极值搜索超过 ${maximumScoreEvaluations} 次评分预算。`);
  }
  const ranked = pixels.map((pixel) => ({ pixel, score: requireFinite(pixel.loss - ratio * pixel.baseline) }));
  ranked.sort((first, second) => {
    if (first.score === second.score) return first.pixel.index - second.pixel.index;
    return (first.score < second.score ? -1 : 1) * direction;
  });
  return ranked.slice(0, count).sort((first, second) => first.pixel.index - second.pixel.index);
}

function optimizeFraction(pixels, count, direction, budget) {
  let ratio = 0;
  let previousIndices = [];
  for (let iterations = 1; iterations <= maximumIterations; iterations += 1) {
    const selected = chooseSubset(pixels, count, ratio, direction, budget);
    const indices = selected.map(({ pixel }) => pixel.index);
    const totals = apertureTotals(selected.map(({ pixel }) => pixel));
    if (indices.length === previousIndices.length && indices.every((index, position) => index === previousIndices[position])) {
      const residual = totalOf(selected, ({ score }) => score);
      const residualTolerance = Math.max(Number.MIN_VALUE, totalOf(selected, ({ pixel }) =>
        Math.abs(pixel.loss) * roundingFactor + Math.abs(ratio * pixel.baseline) * roundingFactor));
      if (Math.abs(residual) > residualTolerance) throw new RangeError('稳定子集未通过浮点残差核对。');
      return { ...totals, indices, iterations, residual, residualTolerance, replayIndices: previousIndices.slice() };
    }
    previousIndices = indices;
    ratio = totals.depth;
  }
  throw new RangeError(`极值搜索在 ${maximumIterations} 次迭代内未得到稳定子集。`);
}

export function frontier(summary) {
  validateSummary(summary);
  const eligibleIndices = [];
  const excludedIndices = [];
  for (const pixel of summary.pixels) {
    if (summary.status === 'ready' && pixel.collected && pixel.baseline > 0) eligibleIndices.push(pixel.index);
    else excludedIndices.push(pixel.index);
  }
  const pixels = eligibleIndices.map((index) => summary.pixels[index]);
  const budget = { evaluations: 0 };
  const entries = [];
  for (let count = 1; count <= pixels.length; count += 1) {
    entries.push({
      count,
      minimum: optimizeFraction(pixels, count, 1, budget),
      maximum: optimizeFraction(pixels, count, -1, budget)
    });
  }
  return { status: summary.status, eligibleIndices, excludedIndices, entries, scoreEvaluations: budget.evaluations };
}
