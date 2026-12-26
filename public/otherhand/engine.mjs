const SAMPLE_RATE = 44100;
const MAX_WAV_BYTES = 16 * 1024 * 1024;
const TRACKED_START = 1 / 9;
const TRACKED_END = 7 / 9;
const SINC_RADIUS = 32;
const ANTI_ALIAS_GUARD = 0.9;
const TAPER_FRAMES = SAMPLE_RATE * 0.005;
const MAX_PCM16_VALUE = 32767 / 32768;

function readFourCc(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset), view.getUint8(offset + 1),
    view.getUint8(offset + 2), view.getUint8(offset + 3)
  );
}

function validateSampleRate(sampleRate) {
  if (!Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate > 0x7fffffff) {
    throw new RangeError('采样率必须是 1 到 2147483647 之间的整数。');
  }
}

function validateSampleArray(samples) {
  if (!Array.isArray(samples) && !(samples instanceof Float32Array) && !(samples instanceof Float64Array)) {
    throw new TypeError('样本必须是数组、Float32Array 或 Float64Array。');
  }
}

export function parsePcmWav(input) {
  if (!(input instanceof ArrayBuffer) && !(input instanceof Uint8Array)) {
    throw new TypeError('WAVE 输入必须是 ArrayBuffer 或 Uint8Array。');
  }
  if (input.byteLength > MAX_WAV_BYTES) {
    throw new RangeError('WAVE 文件不能超过 16 MiB。');
  }
  if (input.byteLength < 12) throw new RangeError('WAVE RIFF 头不完整。');
  const view = input instanceof Uint8Array
    ? new DataView(input.buffer, input.byteOffset, input.byteLength) : new DataView(input);
  if (readFourCc(view, 0) !== 'RIFF' || readFourCc(view, 8) !== 'WAVE') {
    throw new RangeError('输入必须是 little-endian RIFF/WAVE。');
  }
  const riffEnd = view.getUint32(4, true) + 8;
  if (riffEnd !== view.byteLength) throw new RangeError('WAVE RIFF 长度与输入长度不符。');

  let sampleRate = null;
  let dataOffset = -1;
  let dataSize = 0;
  let chunkOffset = 12;
  while (chunkOffset < riffEnd) {
    if (riffEnd - chunkOffset < 8) throw new RangeError('WAVE 块头不完整。');
    const chunkId = readFourCc(view, chunkOffset);
    const chunkSize = view.getUint32(chunkOffset + 4, true);
    const payloadOffset = chunkOffset + 8;
    const paddedEnd = payloadOffset + chunkSize + (chunkSize & 1);
    if (paddedEnd > riffEnd) throw new RangeError(`WAVE ${chunkId} 块或对齐字节越过 RIFF 边界。`);

    if (chunkId === 'fmt ') {
      if (sampleRate !== null) throw new RangeError('WAVE 只能包含一个 fmt 块。');
      if (chunkSize !== 16 && !(chunkSize === 18 && view.getUint16(payloadOffset + 16, true) === 0)) {
        throw new RangeError('PCM16 fmt 块必须是 16 字节或带空扩展的 18 字节。');
      }
      if (view.getUint16(payloadOffset, true) !== 1
          || view.getUint16(payloadOffset + 2, true) !== 1
          || view.getUint16(payloadOffset + 14, true) !== 16) {
        throw new RangeError('WAVE 仅支持单声道 PCM16。');
      }
      sampleRate = view.getUint32(payloadOffset + 4, true);
      validateSampleRate(sampleRate);
      if (view.getUint16(payloadOffset + 12, true) !== 2
          || view.getUint32(payloadOffset + 8, true) !== sampleRate * 2) {
        throw new RangeError('WAVE 块对齐或字节率无效。');
      }
    } else if (chunkId === 'data') {
      if (dataOffset !== -1) throw new RangeError('WAVE 只能包含一个 data 块。');
      if (sampleRate === null) throw new RangeError('WAVE fmt 块必须位于 data 块之前。');
      if (chunkSize === 0 || chunkSize % 2 !== 0) {
        throw new RangeError('WAVE data 必须包含完整的 PCM16 样本。');
      }
      dataOffset = payloadOffset;
      dataSize = chunkSize;
    }
    chunkOffset = paddedEnd;
  }
  if (sampleRate === null || dataOffset === -1) throw new RangeError('WAVE 必须包含 fmt 和 data 块。');

  const samples = new Float64Array(dataSize / 2);
  for (let sampleIndex = 0; sampleIndex < samples.length; sampleIndex += 1) {
    samples[sampleIndex] = view.getInt16(dataOffset + sampleIndex * 2, true) / 32768;
  }
  return { sampleRate, samples };
}

export function validateScore(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('进度谱必须是对象。');
  }
  if (input.schemaVersion !== 1) throw new RangeError('进度谱 schemaVersion 必须是 1。');
  if (![1, 2, 3].includes(input.duration)) throw new RangeError('进度谱时长必须是 1、2 或 3 秒。');
  if (!Array.isArray(input.knots) || input.knots.length < 2 || input.knots.length > 128) {
    throw new RangeError('进度谱必须包含 2 到 128 个节点。');
  }
  const knots = [];
  for (let knotIndex = 0; knotIndex < input.knots.length; knotIndex += 1) {
    const knot = input.knots[knotIndex];
    if (knot === null || typeof knot !== 'object' || Array.isArray(knot)
        || !Number.isFinite(knot.time) || !Number.isFinite(knot.position)
        || knot.time < 0 || knot.time > input.duration
        || knot.position < 0 || knot.position > 1
        || (knotIndex > 0 && knot.time <= knots[knotIndex - 1].time)) {
      throw new RangeError(`进度谱 knots[${knotIndex}] 需要严格递增的有限时间和 [0,1] 内的有限进度。`);
    }
    knots.push({ time: knot.time, position: knot.position });
  }
  if (knots[0].time !== 0 || knots.at(-1).time !== input.duration) {
    throw new RangeError('进度谱必须从 0 秒开始，在指定时长结束。');
  }
  return { schemaVersion: 1, duration: input.duration, knots };
}

export function straightScore(duration = 1) {
  return validateScore({
    schemaVersion: 1, duration, knots: [{ time: 0, position: 0 }, { time: duration, position: 1 }]
  });
}

function validatePositionMap(source, input, label) {
  if (source === null || typeof source !== 'object' || source.sampleRate !== SAMPLE_RATE) {
    throw new RangeError(`${label}录音必须是 44100 Hz 解码结果；不会自动重采样。`);
  }
  validateSampleArray(source.samples);
  if (source.samples.length < 2 || source.samples.length > (MAX_WAV_BYTES - 44) / 2) {
    throw new RangeError(`${label}录音必须包含至少 2 帧，且不能超过 16 MiB PCM16 WAVE 的样本上限。`);
  }
  for (let sampleIndex = 0; sampleIndex < source.samples.length; sampleIndex += 1) {
    if (!Number.isFinite(source.samples[sampleIndex])) {
      throw new RangeError(`${label}录音 samples[${sampleIndex}] 必须是有限数值。`);
    }
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)
      || !Array.isArray(input.timeSeconds) || !Array.isArray(input.position)
      || input.timeSeconds.length < 2 || input.timeSeconds.length !== input.position.length
      || input.timeSeconds.length > 1_000_000) {
    throw new RangeError(`${label} positionMap 必须含有 2 到 1000000 对等长的时间和位置数组。`);
  }
  const timeSeconds = input.timeSeconds;
  const position = input.position;
  if (timeSeconds[0] < 0 || timeSeconds[0] > 0.01 || position[0] !== 0) {
    throw new RangeError(`${label} positionMap 必须从 WAV 起点附近开始，并以位置 0 起步。`);
  }
  for (let mapIndex = 0; mapIndex < timeSeconds.length; mapIndex += 1) {
    if (!Number.isFinite(timeSeconds[mapIndex]) || !Number.isFinite(position[mapIndex])
        || timeSeconds[mapIndex] < 0 || position[mapIndex] < 0 || position[mapIndex] > 1
        || (mapIndex > 0 && timeSeconds[mapIndex] <= timeSeconds[mapIndex - 1])
        || (mapIndex > 0 && position[mapIndex] < position[mapIndex - 1])) {
      throw new RangeError(`${label} positionMap[${mapIndex}] 必须是有限、时间严格递增且位置单调不减的数值。`);
    }
  }
  const sourceDuration = source.samples.length / SAMPLE_RATE;
  const mapDuration = timeSeconds.at(-1) - timeSeconds[0];
  if (position.at(-1) < TRACKED_END || Math.abs(mapDuration - sourceDuration) > 0.02
      || Math.abs(timeSeconds.at(-1) - sourceDuration) > 0.01) {
    throw new RangeError(label + ' positionMap 未覆盖位置 7/9，或 WAV 与位置总时长相差过大。');
  }
  return { timeSeconds, position };
}

function inversePositionMap(map, progress) {
  let firstAtOrAfter = 0;
  let afterLast = map.position.length;
  while (firstAtOrAfter < afterLast) {
    const middle = Math.floor((firstAtOrAfter + afterLast) / 2);
    if (map.position[middle] < progress) firstAtOrAfter = middle + 1;
    else afterLast = middle;
  }
  if (firstAtOrAfter >= map.position.length) throw new RangeError('进度超出位置映射范围。');

  const upper = firstAtOrAfter;
  if (map.position[upper] === progress) {
    let plateauStart = upper + 1;
    let plateauEnd = map.position.length;
    while (plateauStart < plateauEnd) {
      const middle = Math.floor((plateauStart + plateauEnd) / 2);
      if (map.position[middle] <= progress) plateauStart = middle + 1;
      else plateauEnd = middle;
    }
    const endOfPlateau = plateauStart - 1;
    let sourceSamplesPerProgress = 0;
    if (upper > 0 && map.position[upper] > map.position[upper - 1]) {
      sourceSamplesPerProgress = (map.timeSeconds[upper] - map.timeSeconds[upper - 1])
        * SAMPLE_RATE / (map.position[upper] - map.position[upper - 1]);
    }
    if (endOfPlateau + 1 < map.position.length
        && map.position[endOfPlateau + 1] > map.position[endOfPlateau]) {
      sourceSamplesPerProgress = Math.max(sourceSamplesPerProgress,
        (map.timeSeconds[endOfPlateau + 1] - map.timeSeconds[endOfPlateau])
        * SAMPLE_RATE / (map.position[endOfPlateau + 1] - map.position[endOfPlateau]));
    }
    return {
      sourceSample: (map.timeSeconds[upper] + map.timeSeconds[endOfPlateau]) * SAMPLE_RATE / 2,
      sourceSamplesPerProgress
    };
  }

  const lower = upper - 1;
  const span = map.position[upper] - map.position[lower];
  const fraction = (progress - map.position[lower]) / span;
  return {
    sourceSample: (map.timeSeconds[lower] + fraction * (map.timeSeconds[upper] - map.timeSeconds[lower])) * SAMPLE_RATE,
    sourceSamplesPerProgress: (map.timeSeconds[upper] - map.timeSeconds[lower]) * SAMPLE_RATE / span
  };
}

function cropFor(map) {
  const startSeconds = inversePositionMap(map, TRACKED_START).sourceSample / SAMPLE_RATE;
  const endSeconds = inversePositionMap(map, TRACKED_END).sourceSample / SAMPLE_RATE;
  return {
    sourceStartSample: startSeconds * SAMPLE_RATE,
    sourceEndSample: endSeconds * SAMPLE_RATE,
    sourceStartSeconds: startSeconds,
    sourceEndSeconds: endSeconds
  };
}

function interpolate(samples, position, cutoff) {
  if (cutoff === 1 && Number.isInteger(position)) return samples[position];
  const firstSample = Math.max(0, Math.ceil(position - SINC_RADIUS));
  const lastSample = Math.min(samples.length - 1, Math.floor(position + SINC_RADIUS));
  let weightedSum = 0;
  let weightSum = 0;
  for (let sampleIndex = firstSample; sampleIndex <= lastSample; sampleIndex += 1) {
    const distance = position - sampleIndex;
    const argument = Math.PI * cutoff * distance;
    const sinc = argument === 0 ? 1 : Math.sin(argument) / argument;
    const window = 0.5 + 0.5 * Math.cos(Math.PI * distance / SINC_RADIUS);
    const weight = sinc * window;
    weightedSum += samples[sampleIndex] * weight;
    weightSum += weight;
  }
  return weightedSum / weightSum;
}

export function renderComparison(slow, fast, inputScore, { gain = 1, slowProgress, fastProgress } = {}) {
  const score = validateScore(inputScore);
  if (!Number.isFinite(gain) || gain <= 0 || gain > 128) {
    throw new RangeError('共同增益必须是 (0,128] 内的有限数值。');
  }
  const maps = {
    slow: validatePositionMap(slow, slowProgress, '慢速'),
    fast: validatePositionMap(fast, fastProgress, '快速')
  };
  const crops = { slow: cropFor(maps.slow), fast: cropFor(maps.fast) };
  const sampleCount = SAMPLE_RATE;
  const processed = new Float64Array(sampleCount);
  const measured = new Float64Array(sampleCount);
  let segmentIndex = -1;
  let first;
  let last;
  const peaks = { processed: 0, measured: 0 };
  for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
    const scoreTime = sampleIndex / SAMPLE_RATE * score.duration;
    if (segmentIndex === -1 || (scoreTime >= last.time && segmentIndex < score.knots.length - 2)) {
      do { segmentIndex += 1; }
      while (segmentIndex < score.knots.length - 2 && scoreTime >= score.knots[segmentIndex + 1].time);
      first = score.knots[segmentIndex];
      last = score.knots[segmentIndex + 1];
    }
    const fraction = (scoreTime - first.time) / (last.time - first.time);
    const scorePosition = Math.max(0, Math.min(1, first.position + (last.position - first.position) * fraction));
    const position = TRACKED_START + (TRACKED_END - TRACKED_START) * scorePosition;
    const scorePositionsPerSecond = Math.abs(last.position - first.position) / (last.time - first.time) * score.duration;
    const slowSample = inversePositionMap(maps.slow, position);
    const fastSample = inversePositionMap(maps.fast, position);
    const slowSourceStepsPerOutputSample = slowSample.sourceSamplesPerProgress * 0.75
      * scorePositionsPerSecond / SAMPLE_RATE;
    const fastSourceStepsPerOutputSample = fastSample.sourceSamplesPerProgress * 0.75
      * scorePositionsPerSecond / SAMPLE_RATE;
    const slowCutoff = slowSourceStepsPerOutputSample > 1
      ? ANTI_ALIAS_GUARD / slowSourceStepsPerOutputSample : 1;
    const fastCutoff = fastSourceStepsPerOutputSample > 1
      ? ANTI_ALIAS_GUARD / fastSourceStepsPerOutputSample : 1;
    const taperProgress = Math.min(1, sampleIndex / TAPER_FRAMES, (sampleCount - 1 - sampleIndex) / TAPER_FRAMES);
    const envelope = (0.5 - 0.5 * Math.cos(Math.PI * taperProgress)) * gain;
    processed[sampleIndex] = interpolate(slow.samples, slowSample.sourceSample, slowCutoff) * envelope;
    measured[sampleIndex] = interpolate(fast.samples, fastSample.sourceSample, fastCutoff) * envelope;
    peaks.processed = Math.max(peaks.processed, Math.abs(processed[sampleIndex]));
    peaks.measured = Math.max(peaks.measured, Math.abs(measured[sampleIndex]));
  }
  return { sampleRate: SAMPLE_RATE, processed, measured, crops, peaks };
}

export function summarizeSignal(samples) {
  validateSampleArray(samples);
  let peak = 0;
  for (let sampleIndex = 0; sampleIndex < samples.length; sampleIndex += 1) {
    if (!Number.isFinite(samples[sampleIndex])) {
      throw new RangeError(`样本 samples[${sampleIndex}] 必须是有限数值。`);
    }
    peak = Math.max(peak, Math.abs(samples[sampleIndex]));
  }
  if (peak === 0) return { rms: 0, peak: 0 };
  let scaledSquares = 0;
  for (const sample of samples) scaledSquares += (sample / peak) ** 2;
  return { rms: peak * Math.sqrt(scaledSquares / samples.length), peak };
}

export function encodePcm16Wav(samples, sampleRate = SAMPLE_RATE) {
  validateSampleArray(samples);
  validateSampleRate(sampleRate);
  if (samples.length < 1 || samples.length > (MAX_WAV_BYTES - 44) / 2) {
    throw new RangeError('PCM16 WAVE 需要至少一个样本，且文件不能超过 16 MiB。');
  }
  for (let sampleIndex = 0; sampleIndex < samples.length; sampleIndex += 1) {
    const sample = samples[sampleIndex];
    if (!Number.isFinite(sample) || sample < -1 || sample > MAX_PCM16_VALUE) {
      throw new RangeError(`样本 samples[${sampleIndex}] 必须在 PCM16 的 [-1,32767/32768] 有限范围内；不会削波。`);
    }
  }
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  bytes.set([82, 73, 70, 70], 0);
  view.setUint32(4, bytes.length - 8, true);
  bytes.set([87, 65, 86, 69, 102, 109, 116, 32], 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set([100, 97, 116, 97], 36);
  view.setUint32(40, samples.length * 2, true);
  for (let sampleIndex = 0; sampleIndex < samples.length; sampleIndex += 1) {
    view.setInt16(44 + sampleIndex * 2, Math.round(samples[sampleIndex] * 32768), true);
  }
  return bytes;
}
