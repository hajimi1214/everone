const initialVolumeLitres = 6;
const tankAreaSquareMetres = 0.06;
const minimumPrecision = 1e-6;
const seriesIntervals = 60;

export const hypotheses = Object.freeze([
  Object.freeze({ id: 'still', label: '没有流入流出', flow: 0 }),
  Object.freeze({ id: 'slow', label: '缓慢漏出、等量补回', flow: 0.02 }),
  Object.freeze({ id: 'balanced', label: '漏出、等量补回', flow: 0.08 }),
  Object.freeze({ id: 'fast', label: '较快漏出、等量补回', flow: 0.16 })
]);

export const experimentTypes = Object.freeze([
  Object.freeze({ id: 'watch', label: '继续量水位', unit: 'cm', precision: 0.1 }),
  Object.freeze({ id: 'fine-watch', label: '高精度重复测水位', unit: 'cm', precision: 0.01 }),
  Object.freeze({ id: 'isolate', label: '停止补水，再量水位', unit: 'cm', precision: 0.1 }),
  Object.freeze({ id: 'tracer', label: '添加示踪颜色', unit: '%', precision: 1 }),
  Object.freeze({ id: 'meter', label: '读补水支路水表', unit: 'L', precision: 0.1 })
]);

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label}必须是对象。`);
  }
}

function requireHypothesis(id) {
  const hypothesis = hypotheses.find((candidate) => candidate.id === id);
  if (!hypothesis) throw new RangeError('未知的假设 ID。');
  return hypothesis;
}

function requireExperiment(id) {
  const experiment = experimentTypes.find((candidate) => candidate.id === id);
  if (!experiment) throw new RangeError('未知的实验 ID。');
  return experiment;
}

function requireMinutes(minutes) {
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 30) {
    throw new RangeError('实验时长必须是 1 到 30 分钟之间的有限数值。');
  }
  return minutes;
}

function requirePrecision(precision) {
  if (!Number.isFinite(precision) || precision < minimumPrecision) {
    throw new RangeError('读数精度必须是至少 0.000001 的有限正数。');
  }
  return precision;
}

function requireObservationMinutes(minutes) {
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 30) {
    throw new RangeError('观测时刻必须是 0 到 30 分钟之间的有限数值。');
  }
  return minutes;
}

function experimentOptions(experiment, options) {
  requireRecord(options, '实验选项');
  return {
    minutes: requireMinutes(options.minutes === undefined ? 10 : options.minutes),
    precision: requirePrecision(options.precision === undefined ? experiment.precision : options.precision)
  };
}

function candidateHypotheses(candidateIds) {
  if (!Array.isArray(candidateIds)) throw new TypeError('候选假设必须是 ID 数组。');
  const seen = new Set();
  return candidateIds.map((id) => {
    const hypothesis = requireHypothesis(id);
    if (seen.has(id)) throw new RangeError('候选假设 ID 不能重复。');
    seen.add(id);
    return hypothesis;
  });
}

function analyticObservation(hypothesis, experiment, minutes, precision) {
  const potentialOutflowLitres = hypothesis.flow * minutes;
  const isolated = experiment.id === 'isolate';
  const throughputLitres = isolated
    ? Math.min(initialVolumeLitres, potentialOutflowLitres) : potentialOutflowLitres;
  const retainedLitres = isolated ? initialVolumeLitres - throughputLitres : initialVolumeLitres;
  let rawValue;
  if (experiment.id === 'tracer') {
    rawValue = Math.max(0, Math.min(100, -100 * Math.expm1(-throughputLitres / initialVolumeLitres)));
  } else if (experiment.id === 'meter') {
    rawValue = potentialOutflowLitres;
  } else {
    rawValue = retainedLitres / (tankAreaSquareMetres * 10);
  }
  const value = Math.round(rawValue / precision) * precision;
  return {
    experimentId: experiment.id,
    minutes,
    unit: experiment.unit,
    value,
    rawValue,
    precision,
    interval: { min: Math.max(0, value - precision / 2), max: value + precision / 2 },
    retainedLitres,
    throughputLitres
  };
}

function ledgerObservation(observation) {
  requireRecord(observation, '观测');
  const experiment = requireExperiment(observation.experimentId);
  const minutes = requireObservationMinutes(observation.minutes);
  const precision = requirePrecision(observation.precision);
  if (observation.unit !== undefined && observation.unit !== experiment.unit) {
    throw new RangeError('观测单位与实验不符。');
  }
  if (!Number.isFinite(observation.value) || observation.value < 0) {
    throw new RangeError('观测读数必须是非负有限数值。');
  }
  const bin = Math.round(observation.value / precision);
  const roundedValue = bin * precision;
  const tolerance = Number.EPSILON * Math.max(1, observation.value, roundedValue) * 8;
  if (!Number.isFinite(roundedValue) || Math.abs(roundedValue - observation.value) > tolerance) {
    throw new RangeError('观测读数必须与记录的精度一致。');
  }
  return { experiment, minutes, precision, bin };
}

export function simulateObservation(hypothesisId, experimentId, options = {}) {
  const hypothesis = requireHypothesis(hypothesisId);
  const experiment = requireExperiment(experimentId);
  const { minutes, precision } = experimentOptions(experiment, options);
  return analyticObservation(hypothesis, experiment, minutes, precision);
}

export function predictExperiment(candidateIds, experimentId, options = {}) {
  const candidates = candidateHypotheses(candidateIds);
  const experiment = requireExperiment(experimentId);
  const { minutes, precision } = experimentOptions(experiment, options);
  const groups = new Map();
  for (const hypothesis of candidates) {
    const { value } = analyticObservation(hypothesis, experiment, minutes, precision);
    if (!groups.has(value)) {
      groups.set(value, { value, unit: experiment.unit, precision, hypothesisIds: [] });
    }
    groups.get(value).hypothesisIds.push(hypothesis.id);
  }
  return [...groups.values()];
}

export function compatibleHypotheses(observations, candidateIds = hypotheses.map(({ id }) => id)) {
  if (!Array.isArray(observations)) throw new TypeError('观测记录必须是数组。');
  const candidates = candidateHypotheses(candidateIds);
  const ledger = observations.map(ledgerObservation);
  return candidates.filter((hypothesis) => ledger.every(({ experiment, minutes, precision, bin }) => {
    const prediction = analyticObservation(hypothesis, experiment, minutes, precision);
    return Math.round(prediction.rawValue / precision) === bin;
  })).map(({ id }) => id);
}

export function sampleSeries(hypothesisId, experimentId, options = {}) {
  const hypothesis = requireHypothesis(hypothesisId);
  const experiment = requireExperiment(experimentId);
  const { minutes, precision } = experimentOptions(experiment, options);
  return Array.from({ length: seriesIntervals + 1 }, (_unused, index) =>
    analyticObservation(hypothesis, experiment, minutes * (index / seriesIntervals), precision));
}
