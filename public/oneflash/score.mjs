import { DAYS_PER_JULIAN_YEAR } from './engine.mjs';

const NOTE_SECONDS = 0.16;
const FADE_SECONDS = 0.01;
const PEAK_BOUND = 0.12;
const MIN_SAMPLES = 1024;
const MAX_SAMPLES = 262144;

export function createEchoScore(simulation, { selectedIndices, secondsPerYear = 4, sampleRate = 48000 } = {}) {
  if (!Array.isArray(simulation?.points)) {
    throw new TypeError('请提供包含环上点数组的模拟结果。');
  }
  if (!Number.isFinite(secondsPerYear) || secondsPerYear <= 0) {
    throw new RangeError('每年对应的秒数必须是大于零的有限数值。');
  }
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) {
    throw new RangeError('采样率必须是 8000 到 96000 的整数。');
  }

  const arrivalDelays = [];
  for (const [index, point] of simulation.points.entries()) {
    const arrivalDelayDays = point?.arrivalDelayDays;
    if (!Number.isFinite(arrivalDelayDays) || arrivalDelayDays < 0) {
      throw new RangeError(`环上点 points[${index}] 的到达延迟必须是非负有限天数。`);
    }
    arrivalDelays.push(arrivalDelayDays);
  }
  const indices = selectedIndices === undefined
    ? Array.from({ length: arrivalDelays.length }, (_unused, index) => index) : selectedIndices;
  if (!Array.isArray(indices) || indices.length > arrivalDelays.length) {
    throw new RangeError('所选点必须是数组，且数量不得超过模拟点数。');
  }

  const events = [];
  const startSamples = [];
  const seenIndices = new Set();
  const noteSamples = Math.ceil(NOTE_SECONDS * sampleRate);
  let sampleCount = MIN_SAMPLES;
  for (const index of indices) {
    if (!Number.isInteger(index) || index < 0 || index >= arrivalDelays.length || seenIndices.has(index)) {
      throw new RangeError('所选点索引必须是互不重复、位于模拟点范围内的整数。');
    }
    seenIndices.add(index);
    const arrivalDelayDays = arrivalDelays[index];
    const onsetSeconds = arrivalDelayDays / DAYS_PER_JULIAN_YEAR * secondsPerYear;
    const startSample = Math.ceil(onsetSeconds * sampleRate);
    const endSample = startSample + noteSamples;
    if (!Number.isFinite(onsetSeconds) || !Number.isSafeInteger(endSample) || endSample > MAX_SAMPLES) {
      throw new RangeError('声音过长：固定缩时后的样本数不得超过 262144。');
    }
    sampleCount = Math.max(sampleCount, endSample);
    startSamples.push(startSample);
    events.push({ index, arrivalDelayDays, onsetSeconds, frequencyHz: 220 * 2 ** ((index % 24) / 24) });
  }

  const mixed = new Float64Array(sampleCount);
  const amplitude = PEAK_BOUND / Math.max(1, events.length);
  const fadeSamples = Math.max(1, Math.round(FADE_SECONDS * sampleRate));
  for (const [eventIndex, event] of events.entries()) {
    const phaseStep = 2 * Math.PI * event.frequencyHz / sampleRate;
    const startSample = startSamples[eventIndex];
    for (let noteIndex = 0; noteIndex < noteSamples; noteIndex += 1) {
      const envelope = Math.min(1, noteIndex / fadeSamples, (noteSamples - 1 - noteIndex) / fadeSamples);
      mixed[startSample + noteIndex] += amplitude * envelope * Math.sin(phaseStep * noteIndex);
    }
  }

  return { samples: Float32Array.from(mixed), sampleRate, events,
    durationSeconds: sampleCount / sampleRate, secondsPerYear, peakBound: PEAK_BOUND };
}
