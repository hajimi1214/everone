import { experimentTypes } from './engine.mjs';

const initialVolumeLitres = 6;
const initialHeightCentimetres = 10;
const tankAreaLitresPerCentimetre = 0.6;
const minimumPrecision = 1e-6;
const maximumPossibleBins = 4096;
const flowDomain = Object.freeze({
  min: 0,
  max: 0.16,
  minInclusive: true,
  maxInclusive: true
});

const experimentById = new Map(experimentTypes.map((experiment) => [experiment.id, experiment]));

export { flowDomain };

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label}必须是对象。`);
  }
}

function requireExperiment(experimentId) {
  const experiment = experimentById.get(experimentId);
  if (!experiment) throw new RangeError('未知的实验 ID。');
  return experiment;
}

function requireMinutes(minutes, allowZero) {
  const minimumMinutes = allowZero ? 0 : 1;
  if (!Number.isFinite(minutes) || minutes < minimumMinutes || minutes > 30) {
    throw new RangeError(`实验时长必须是 ${minimumMinutes} 到 30 分钟之间的有限数值。`);
  }
  return minutes;
}

function requirePrecision(precision) {
  if (!Number.isFinite(precision) || precision < minimumPrecision) {
    throw new RangeError('读数精度必须是至少 0.000001 的有限正数。');
  }
  return precision;
}

function roundedValue(rawValue, precision) {
  return Math.round(rawValue / precision) * precision;
}

function cleanNumericBoundary(value) {
  return Number(value.toPrecision(14));
}

function interval(min, max, minInclusive, maxInclusive) {
  return { min, max, minInclusive, maxInclusive };
}

function cloneInterval(source) {
  return interval(source.min, source.max, source.minInclusive, source.maxInclusive);
}

function compareBounds(first, second) {
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(first), Math.abs(second)) * 128;
  if (Math.abs(first - second) <= tolerance) return 0;
  return first < second ? -1 : 1;
}

function intersectIntervals(first, second) {
  const lowerComparison = compareBounds(first.min, second.min);
  const upperComparison = compareBounds(first.max, second.max);
  let minimum;
  let minimumInclusive;
  let maximum;
  let maximumInclusive;

  if (lowerComparison > 0) {
    minimum = first.min;
    minimumInclusive = first.minInclusive;
  } else if (lowerComparison < 0) {
    minimum = second.min;
    minimumInclusive = second.minInclusive;
  } else {
    minimum = Math.min(first.min, second.min);
    minimumInclusive = first.minInclusive && second.minInclusive;
  }

  if (upperComparison < 0) {
    maximum = first.max;
    maximumInclusive = first.maxInclusive;
  } else if (upperComparison > 0) {
    maximum = second.max;
    maximumInclusive = second.maxInclusive;
  } else {
    maximum = Math.max(first.max, second.max);
    maximumInclusive = first.maxInclusive && second.maxInclusive;
  }

  const boundaryComparison = compareBounds(minimum, maximum);
  if (boundaryComparison > 0) return null;
  if (boundaryComparison === 0) {
    const boundary = Math.min(minimum, maximum);
    if (!(minimumInclusive && maximumInclusive)) return null;
    return interval(boundary, boundary, true, true);
  }
  return interval(minimum, maximum, minimumInclusive, maximumInclusive);
}

function validateFlowRange(source) {
  requireRecord(source, '流量区间');
  if (!Number.isFinite(source.min) || !Number.isFinite(source.max)) {
    throw new RangeError('流量区间端点必须是有限数值。');
  }
  if (typeof source.minInclusive !== 'boolean' || typeof source.maxInclusive !== 'boolean') {
    throw new TypeError('流量区间端点开闭性必须是布尔值。');
  }
  if (source.min < flowDomain.min || source.max > flowDomain.max || source.min > source.max) {
    throw new RangeError('流量区间必须位于固定流量域内。');
  }
  if (source.min === source.max && !(source.minInclusive && source.maxInclusive)) {
    throw new RangeError('流量区间不能为空。');
  }
  return cloneInterval(source);
}

function measurementInterval(value, precision) {
  return interval(
    Math.max(0, value - precision / 2),
    value + precision / 2,
    true,
    false
  );
}

function isConstantExperiment(experimentId, minutes) {
  return minutes === 0 || experimentId === 'watch' || experimentId === 'fine-watch';
}

function rawObservation(experimentId, flow, minutes) {
  if (experimentId === 'watch' || experimentId === 'fine-watch') return initialHeightCentimetres;
  if (experimentId === 'isolate') {
    return initialHeightCentimetres - flow * minutes / tankAreaLitresPerCentimetre;
  }
  if (experimentId === 'meter') return flow * minutes;
  if (experimentId === 'tracer') {
    return -100 * Math.expm1(-flow * minutes / initialVolumeLitres);
  }
  throw new RangeError('未知的实验 ID。');
}

function responseInterval(experimentId, minutes, sourceRange) {
  const firstRaw = rawObservation(experimentId, sourceRange.min, minutes);
  const lastRaw = rawObservation(experimentId, sourceRange.max, minutes);
  if (firstRaw < lastRaw) {
    return interval(firstRaw, lastRaw, sourceRange.minInclusive, sourceRange.maxInclusive);
  }
  if (firstRaw > lastRaw) {
    return interval(lastRaw, firstRaw, sourceRange.maxInclusive, sourceRange.minInclusive);
  }
  return interval(firstRaw, firstRaw, true, true);
}

function inverseFlow(experimentId, rawValue, minutes) {
  if (experimentId === 'isolate') {
    return (initialHeightCentimetres - rawValue) * tankAreaLitresPerCentimetre / minutes;
  }
  if (experimentId === 'meter') return rawValue / minutes;
  if (experimentId === 'tracer') {
    return -initialVolumeLitres * Math.log1p(-rawValue / 100) / minutes;
  }
  throw new RangeError('常量实验不需要反解流量。');
}

function flowIntervalFromRaw(experimentId, minutes, rawRange) {
  if (isConstantExperiment(experimentId, minutes)) {
    return cloneInterval(flowDomain);
  }
  const firstRawFlow = cleanNumericBoundary(inverseFlow(experimentId, rawRange.min, minutes));
  const lastRawFlow = cleanNumericBoundary(inverseFlow(experimentId, rawRange.max, minutes));
  if (firstRawFlow < lastRawFlow) {
    return interval(firstRawFlow, lastRawFlow, rawRange.minInclusive, rawRange.maxInclusive);
  }
  return interval(lastRawFlow, firstRawFlow, rawRange.maxInclusive, rawRange.minInclusive);
}

function validateObservation(source) {
  requireRecord(source, '观测');
  const experiment = requireExperiment(source.experimentId);
  const minutes = requireMinutes(source.minutes, true);
  const precision = requirePrecision(source.precision);
  if (source.unit !== undefined && source.unit !== experiment.unit) {
    throw new RangeError('观测单位与实验不符。');
  }
  if (!Number.isFinite(source.value) || source.value < 0) {
    throw new RangeError('观测读数必须是非负有限数值。');
  }
  const displayValue = roundedValue(source.value, precision);
  const tolerance = Number.EPSILON * Math.max(1, source.value, displayValue) * 8;
  if (!Number.isFinite(displayValue) || Math.abs(displayValue - source.value) > tolerance) {
    throw new RangeError('观测读数必须与记录的精度一致。');
  }
  return { experiment, minutes, precision, displayValue };
}

function constraintForObservation(observation) {
  const rawDomain = responseInterval(observation.experiment.id, observation.minutes, flowDomain);
  const readingRange = measurementInterval(observation.displayValue, observation.precision);
  const rawConstraint = intersectIntervals(rawDomain, readingRange);
  if (!rawConstraint) return null;
  const flowConstraint = flowIntervalFromRaw(
    observation.experiment.id,
    observation.minutes,
    rawConstraint
  );
  return intersectIntervals(flowDomain, flowConstraint);
}

function candidateBinIndices(rawRange, precision) {
  const firstIndex = Math.max(0, Math.floor(rawRange.min / precision - 0.5) - 1);
  const lastIndex = Math.floor(rawRange.max / precision + 0.5) + 1;
  const count = lastIndex - firstIndex + 1;
  if (count > maximumPossibleBins) {
    throw new RangeError('可能读数超过 4096 个，无法预测。');
  }
  return { firstIndex, lastIndex };
}

function displayedBin(index, precision) {
  const value = index * precision;
  return measurementInterval(value, precision);
}

function rangeWidth(source) {
  return source.max - source.min;
}

export function inferFlowRange(observations) {
  if (!Array.isArray(observations)) throw new TypeError('观测记录必须是数组。');
  const ledger = observations.map(validateObservation);
  let currentRange = cloneInterval(flowDomain);
  for (const observation of ledger) {
    const constraint = constraintForObservation(observation);
    if (!constraint) return { status: 'incompatible', range: null };
    currentRange = intersectIntervals(currentRange, constraint);
    if (!currentRange) return { status: 'incompatible', range: null };
  }
  return { status: 'compatible', range: cloneInterval(currentRange) };
}

export function predictFlowExperiment(sourceRange, experimentId, options = {}) {
  const validatedRange = validateFlowRange(sourceRange);
  const experiment = requireExperiment(experimentId);
  requireRecord(options, '实验选项');
  const minutes = requireMinutes(
    options.minutes === undefined ? 10 : options.minutes,
    false
  );
  const precision = requirePrecision(
    options.precision === undefined ? experiment.precision : options.precision
  );

  if (isConstantExperiment(experiment.id, minutes)) {
    const value = roundedValue(rawObservation(experiment.id, validatedRange.min, minutes), precision);
    const outcomes = [{ value, unit: experiment.unit, range: cloneInterval(validatedRange) }];
    return { outcomes, worstCaseWidth: rangeWidth(validatedRange), bestCaseWidth: rangeWidth(validatedRange) };
  }

  const rawRange = responseInterval(experiment.id, minutes, validatedRange);
  const { firstIndex, lastIndex } = candidateBinIndices(rawRange, precision);
  const outcomes = [];
  for (let index = firstIndex; index <= lastIndex; index += 1) {
    const rawConstraint = intersectIntervals(rawRange, displayedBin(index, precision));
    if (!rawConstraint) continue;
    const flowConstraint = flowIntervalFromRaw(experiment.id, minutes, rawConstraint);
    const outcomeRange = intersectIntervals(validatedRange, flowConstraint);
    if (!outcomeRange) continue;
    outcomes.push({
      value: index * precision,
      unit: experiment.unit,
      range: cloneInterval(outcomeRange)
    });
    if (outcomes.length > maximumPossibleBins) {
      throw new RangeError('可能读数超过 4096 个，无法预测。');
    }
  }

  outcomes.sort((first, second) => first.value - second.value);
  const widths = outcomes.map(({ range }) => rangeWidth(range));
  return {
    outcomes,
    worstCaseWidth: Math.max(...widths),
    bestCaseWidth: Math.min(...widths)
  };
}
