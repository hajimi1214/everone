import { experimentTypes } from './engine.mjs';
import { flowDomain, inferFlowRange, predictFlowExperiment } from './inference.mjs';

export const defaultInstruments = Object.freeze([
  Object.freeze({ experimentId: 'watch', precision: 0.1 }),
  Object.freeze({ experimentId: 'isolate', precision: 0.1 }),
  Object.freeze({ experimentId: 'tracer', precision: 1 }),
  Object.freeze({ experimentId: 'meter', precision: 0.1 })
]);

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label}必须是对象。`);
  }
}

function validateInstruments(source) {
  if (!Array.isArray(source)) throw new TypeError('仪器必须是数组。');
  if (source.length > experimentTypes.length) throw new RangeError('仪器最多为 5 种。');
  const seen = new Set();
  const instruments = [];
  for (const instrument of source) {
    requireRecord(instrument, '仪器');
    const { experimentId, precision } = instrument;
    const experiment = experimentTypes.find((candidate) => candidate.id === experimentId);
    if (!experiment) throw new RangeError('未知的实验 ID。');
    if (seen.has(experimentId)) throw new RangeError('仪器实验 ID 不能重复。');
    if (!Number.isFinite(precision) || precision < 1e-6) {
      throw new RangeError('读数精度必须是至少 0.000001 的有限正数。');
    }
    seen.add(experimentId);
    instruments.push({ experimentId, precision, unit: experiment.unit });
  }
  return instruments;
}

function compareWidths(firstWidth, secondWidth) {
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(firstWidth), Math.abs(secondWidth)) * 8;
  if (Math.abs(firstWidth - secondWidth) <= tolerance) return 0;
  return firstWidth < secondWidth ? -1 : 1;
}

export function designExperiments(observations, options = {}) {
  requireRecord(options, '实验设计选项');
  const targetWidth = options.targetWidth === undefined ? 0.005 : options.targetWidth;
  const maxMinutes = options.maxMinutes === undefined ? 30 : options.maxMinutes;
  if (!Number.isFinite(targetWidth) || targetWidth <= 0 || targetWidth > flowDomain.max - flowDomain.min) {
    throw new RangeError('目标区间宽度必须是大于 0 且不超过 0.16 的有限数值。');
  }
  if (!Number.isInteger(maxMinutes) || maxMinutes < 1 || maxMinutes > 30) {
    throw new RangeError('最长实验时长必须是 1 到 30 分钟之间的整数。');
  }
  const instruments = validateInstruments(
    options.instruments === undefined ? defaultInstruments : options.instruments
  );
  const inferred = inferFlowRange(observations);
  const range = inferred.range === null ? null : { ...inferred.range };
  const result = {
    status: inferred.status === 'compatible' ? 'ready' : 'incompatible',
    range,
    targetWidth,
    maxMinutes,
    alreadySatisfied: range !== null && compareWidths(range.max - range.min, targetWidth) <= 0,
    series: []
  };
  if (result.status === 'incompatible') return result;

  for (const { experimentId, precision, unit } of instruments) {
    const samples = [];
    let earliest = null;
    let best = null;
    for (let minutes = 1; minutes <= maxMinutes; minutes += 1) {
      const prediction = predictFlowExperiment(range, experimentId, { minutes, precision });
      const sample = {
        minutes,
        worstCaseWidth: prediction.worstCaseWidth,
        bestCaseWidth: prediction.bestCaseWidth,
        outcomeCount: prediction.outcomes.length
      };
      samples.push(sample);
      if (earliest === null && compareWidths(sample.worstCaseWidth, targetWidth) <= 0) {
        earliest = { ...sample };
      }
      if (best === null || sample.worstCaseWidth < best.worstCaseWidth) {
        best = { ...sample };
      }
    }
    result.series.push({ experimentId, precision, unit, samples, earliest, best });
  }
  return result;
}
