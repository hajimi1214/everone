export const REREF_SOURCE = Object.freeze({
  byteLength: 2596896,
  sha256: '3d161f88e1c00632585287d2ce584c2bc0f08862438eb255ea8723e00fac693d'
});

const eegLabels = [
  'FC5', 'FC3', 'FC1', 'FCZ', 'FC2', 'FC4', 'FC6', 'C5', 'C3', 'C1', 'CZ', 'C2', 'C4', 'C6',
  'CP5', 'CP3', 'CP1', 'CPZ', 'CP2', 'CP4', 'CP6', 'FP1', 'FPZ', 'FP2', 'AF7', 'AF3', 'AFZ', 'AF4',
  'AF8', 'F7', 'F5', 'F3', 'F1', 'FZ', 'F2', 'F4', 'F6', 'F8', 'FT7', 'FT8', 'T7', 'T8',
  'T9', 'T10', 'TP7', 'TP8', 'P7', 'P5', 'P3', 'P1', 'PZ', 'P2', 'P4', 'P6', 'P8', 'PO7',
  'PO3', 'POZ', 'PO4', 'PO8', 'O1', 'OZ', 'O2', 'IZ'
];
const signalNames = ['c3', 'c4', 'mean64', 'rerefC3', 'rerefC4', 'bipolarOriginal', 'bipolarReref'];
const sampleRate = 160;
const recordCount = 125;
const channelCount = 65;
const headerBytes = 16896;
const recordBytes = 20640;
const annotationBytes = 160;
const separator = String.fromCharCode(20);
const durationSeparator = String.fromCharCode(21);
const terminator = String.fromCharCode(0);
const talOnset = /^[+-][0-9]+(?:\.[0-9]+)?$/;
const talDuration = /^[0-9]+(?:\.[0-9]+)?$/;
const hashConstants = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function sha256(bytes) {
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const bitLength = bytes.length * 8;
  const paddingView = new DataView(padded.buffer);
  paddingView.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  paddingView.setUint32(paddedLength - 4, bitLength >>> 0, false);
  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  const words = new Uint32Array(64);
  const rotate = (value, shift) => (value >>> shift) | (value << (32 - shift));
  for (let blockOffset = 0; blockOffset < paddedLength; blockOffset += 64) {
    for (let wordIndex = 0; wordIndex < 16; wordIndex += 1) {
      words[wordIndex] = paddingView.getUint32(blockOffset + wordIndex * 4, false);
    }
    for (let wordIndex = 16; wordIndex < 64; wordIndex += 1) {
      const previous15 = words[wordIndex - 15];
      const previous2 = words[wordIndex - 2];
      const small0 = rotate(previous15, 7) ^ rotate(previous15, 18) ^ (previous15 >>> 3);
      const small1 = rotate(previous2, 17) ^ rotate(previous2, 19) ^ (previous2 >>> 10);
      words[wordIndex] = (words[wordIndex - 16] + small0 + words[wordIndex - 7] + small1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let wordIndex = 0; wordIndex < 64; wordIndex += 1) {
      const large1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
      const choice = (e & f) ^ (~e & g);
      const temporary1 = (h + large1 + choice + hashConstants[wordIndex] + words[wordIndex]) >>> 0;
      const large0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temporary2 = (large0 + majority) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temporary1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temporary1 + temporary2) >>> 0;
    }
    state[0] = (state[0] + a) >>> 0;
    state[1] = (state[1] + b) >>> 0;
    state[2] = (state[2] + c) >>> 0;
    state[3] = (state[3] + d) >>> 0;
    state[4] = (state[4] + e) >>> 0;
    state[5] = (state[5] + f) >>> 0;
    state[6] = (state[6] + g) >>> 0;
    state[7] = (state[7] + h) >>> 0;
  }
  return Array.from(state, word => word.toString(16).padStart(8, '0')).join('');
}

function fail(code, message) {
  const error = new RangeError(message);
  error.code = code;
  throw error;
}

function getBytes(input) {
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (input instanceof Uint8Array) return input;
  throw new TypeError('EDF 输入必须是 ArrayBuffer 或 Uint8Array。');
}

function readText(bytes, offset, length) {
  let text = '';
  for (let byteIndex = offset; byteIndex < offset + length; byteIndex += 1) {
    const value = bytes[byteIndex];
    if (value < 32 || value > 126) fail('UNSUPPORTED_EDF', 'EDF 文件头必须使用可打印 ASCII 字符。');
    text += String.fromCharCode(value);
  }
  return text.trim();
}

function readNumber(bytes, offset, length, integer = false) {
  const text = readText(bytes, offset, length);
  const pattern = integer ? /^[+-]?[0-9]+$/ : /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
  const value = Number(text);
  if (!pattern.test(text) || !Number.isFinite(value) || (integer && !Number.isSafeInteger(value))) {
    fail('UNSUPPORTED_EDF', 'EDF 文件头包含无效数值。');
  }
  return value;
}

function readHeader(bytes) {
  if (bytes.byteLength < 256) fail('TRUNCATED_EDF', 'EDF 固定文件头被截断。');
  if (readText(bytes, 0, 8) !== '0' || readText(bytes, 192, 44) !== 'EDF+C') {
    fail('UNSUPPORTED_EDF', '仅支持版本 0 的连续 EDF+C 档案。');
  }
  const metadata = {
    headerBytes: readNumber(bytes, 184, 8, true),
    recordCount: readNumber(bytes, 236, 8, true),
    recordDuration: readNumber(bytes, 244, 8),
    channelCount: readNumber(bytes, 252, 4, true),
    patient: readText(bytes, 8, 80),
    recording: readText(bytes, 88, 80),
    startDate: readText(bytes, 168, 8),
    startTime: readText(bytes, 176, 8)
  };
  if (metadata.headerBytes !== headerBytes || metadata.recordCount !== recordCount
    || metadata.recordDuration !== 1 || metadata.channelCount !== channelCount) {
    fail('SOURCE_MISMATCH', '档案结构不匹配：需要 64 路 EEG、1 路标记及 125 个一秒记录。');
  }
  if (bytes.byteLength < headerBytes) fail('TRUNCATED_EDF', 'EDF 通道文件头被截断。');
  const channels = Array.from({ length: channelCount }, () => ({}));
  const fields = [
    ['rawLabel', 16, 'text'], ['transducer', 80, 'text'], ['unit', 8, 'text'],
    ['physicalMin', 8, 'number'], ['physicalMax', 8, 'number'],
    ['digitalMin', 8, 'integer'], ['digitalMax', 8, 'integer'],
    ['prefilter', 80, 'text'], ['samplesPerRecord', 8, 'integer'], ['reserved', 32, 'text']
  ];
  let offset = 256;
  for (const [name, length, type] of fields) {
    for (const channel of channels) {
      channel[name] = type === 'text' ? readText(bytes, offset, length) : readNumber(bytes, offset, length, type === 'integer');
      offset += length;
    }
  }
  for (const [channelIndex, channel] of channels.entries()) {
    const annotation = channelIndex === 64;
    channel.label = annotation ? channel.rawLabel : channel.rawLabel.replace(/\.+$/, '').toUpperCase();
    if (channel.label !== (annotation ? 'EDF Annotations' : eegLabels[channelIndex])
      || channel.samplesPerRecord !== (annotation ? 80 : sampleRate)
      || (!annotation && channel.unit !== 'uV')) {
      fail('SOURCE_MISMATCH', '档案通道名称、顺序、单位或采样率与 S001R04 不匹配。');
    }
    if (channel.digitalMin < -32768 || channel.digitalMax > 32767 || channel.digitalMin >= channel.digitalMax
      || channel.physicalMin >= channel.physicalMax) {
      fail('UNSUPPORTED_EDF', 'EDF 通道物理或数字校准范围无效。');
    }
    channel.scale = (channel.physicalMax - channel.physicalMin) / (channel.digitalMax - channel.digitalMin);
    channel.offset = channel.physicalMin - channel.digitalMin * channel.scale;
    if (!Number.isFinite(channel.scale) || !Number.isFinite(channel.offset)) {
      fail('UNSUPPORTED_EDF', 'EDF 通道校准超出有限数值范围。');
    }
  }
  const declaredRecordBytes = channels.reduce((total, channel) => total + channel.samplesPerRecord * 2, 0);
  if (declaredRecordBytes !== recordBytes) fail('SOURCE_MISMATCH', 'EDF 每记录字节数不匹配。');
  if (bytes.byteLength < headerBytes + metadata.recordCount * declaredRecordBytes) {
    fail('TRUNCATED_EDF', 'EDF 记录数据被截断。');
  }
  if (bytes.byteLength !== REREF_SOURCE.byteLength) fail('SOURCE_MISMATCH', 'EDF 档案长度不匹配或含有额外数据。');
  return {
    ...metadata,
    recordBytes: declaredRecordBytes,
    channels,
    c3Index: channels.findIndex(({ label }) => label === 'C3'),
    c4Index: channels.findIndex(({ label }) => label === 'C4'),
    source: { verified: false, expectedSha256: REREF_SOURCE.sha256, byteLength: bytes.byteLength }
  };
}

function readEvents(bytes) {
  const events = [];
  for (let recordIndex = 0; recordIndex < recordCount; recordIndex += 1) {
    const offset = headerBytes + recordIndex * recordBytes + 64 * sampleRate * 2;
    let text = '';
    for (let byteIndex = 0; byteIndex < annotationBytes; byteIndex += 1) {
      text += String.fromCharCode(bytes[offset + byteIndex]);
    }
    const segments = text.split(terminator).filter((segment) => segment.length > 0);
    if (!text.endsWith(terminator) || segments.length === 0) {
      fail('INVALID_ANNOTATION', 'EDF+ 标记缺少终止符或记录时钟。');
    }
    for (const [segmentIndex, segment] of segments.entries()) {
      const parts = segment.split(separator);
      const timing = parts[0].split(durationSeparator);
      const onset = Number(timing[0]);
      if (parts.length < 3 || parts.at(-1) !== '' || !talOnset.test(timing[0])
        || !Number.isFinite(onset) || timing.length > 2) {
        fail('INVALID_ANNOTATION', 'EDF+ TAL 时间或分隔符无效。');
      }
      if (segmentIndex === 0) {
        if (timing.length !== 1 || onset !== recordIndex || parts.length !== 3 || parts[1] !== '') {
          fail('INVALID_ANNOTATION', 'EDF+C 记录时钟必须连续且与记录索引一致。');
        }
        continue;
      }
      const duration = Number(timing[1]);
      if (timing.length !== 2 || !talDuration.test(timing[1]) || !Number.isFinite(duration)
        || duration <= 0 || onset < recordIndex || onset >= recordIndex + 1 || onset + duration > recordCount) {
        fail('INVALID_ANNOTATION', 'T0/T1/T2 必须有有效的全局起点及正持续时间，且不得越过档案边界。');
      }
      for (const label of parts.slice(1, -1)) {
        if (!['T0', 'T1', 'T2'].includes(label)) fail('INVALID_ANNOTATION', '本档案仅支持 T0/T1/T2 事件标记。');
        events.push({ onset, duration, label });
      }
    }
  }
  return events;
}

function maximumBipolarDifference(signals, ranges) {
  let maximum = 0;
  for (const [start, end] of ranges) {
    for (let sampleIndex = start; sampleIndex < end; sampleIndex += 1) {
      maximum = Math.max(maximum, Math.abs(signals.bipolarOriginal[sampleIndex] - signals.bipolarReref[sampleIndex]));
    }
  }
  return maximum;
}

export function parseReref(input, options = {}) {
  const bytes = getBytes(input);
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('EDF 解析选项必须为对象。');
  }
  const expectedSource = options.expectedSource ?? REREF_SOURCE;
  if (!expectedSource || !Number.isSafeInteger(expectedSource.byteLength) || expectedSource.byteLength < 1
    || typeof expectedSource.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(expectedSource.sha256)) {
    throw new TypeError('EDF expectedSource 必须包含有效字节数与小写 SHA-256。');
  }
  if (bytes.byteLength !== expectedSource.byteLength) fail('SOURCE_MISMATCH', 'EDF source length mismatch.');
  const sourceSha256 = sha256(bytes);
  if (sourceSha256 !== expectedSource.sha256) fail('SOURCE_MISMATCH', 'EDF source SHA-256 mismatch.');
  const metadata = readHeader(bytes);
  const events = readEvents(bytes);
  const sampleCount = recordCount * sampleRate;
  const signals = Object.fromEntries(signalNames.map((name) => [name, new Float64Array(sampleCount)]));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let recordIndex = 0; recordIndex < recordCount; recordIndex += 1) {
    const recordOffset = headerBytes + recordIndex * metadata.recordBytes;
    for (let frameIndex = 0; frameIndex < sampleRate; frameIndex += 1) {
      const sampleIndex = recordIndex * sampleRate + frameIndex;
      let sum = 0;
      for (let channelIndex = 0; channelIndex < 64; channelIndex += 1) {
        const channel = metadata.channels[channelIndex];
        const digital = view.getInt16(recordOffset + (channelIndex * sampleRate + frameIndex) * 2, true);
        if (digital < channel.digitalMin || digital > channel.digitalMax) {
          fail('INVALID_EDF_SAMPLE', 'EDF 数字样本超出通道声明的校准范围。');
        }
        const value = digital * channel.scale + channel.offset;
        if (!Number.isFinite(value)) fail('INVALID_EDF_SAMPLE', 'EDF 物理样本不是有限数值。');
        sum += value;
        if (channelIndex === metadata.c3Index) signals.c3[sampleIndex] = value;
        if (channelIndex === metadata.c4Index) signals.c4[sampleIndex] = value;
      }
      const mean = sum / 64;
      if (!Number.isFinite(mean)) fail('INVALID_EDF_SAMPLE', 'EDF 64 通道均值超出有限数值范围。');
      signals.mean64[sampleIndex] = mean;
      signals.rerefC3[sampleIndex] = signals.c3[sampleIndex] - mean;
      signals.rerefC4[sampleIndex] = signals.c4[sampleIndex] - mean;
      signals.bipolarOriginal[sampleIndex] = signals.c3[sampleIndex] - signals.c4[sampleIndex];
      signals.bipolarReref[sampleIndex] = signals.rerefC3[sampleIndex] - signals.rerefC4[sampleIndex];
      if (signalNames.some((name) => !Number.isFinite(signals[name][sampleIndex]))) {
        fail('INVALID_EDF_SAMPLE', 'EDF 重参考结果超出有限数值范围。');
      }
    }
  }
  const annotations = events.map(({ onset, duration, label }) => ({
    type: label,
    onsetSeconds: onset,
    durationSeconds: duration,
    endSeconds: onset + duration,
    startSample: Math.round(onset * sampleRate),
    endSample: Math.round((onset + duration) * sampleRate)
  }));
  const windows = annotations.map((annotation) => {
    const expectedStart = annotation.onsetSeconds * sampleRate;
    const expectedEnd = annotation.endSeconds * sampleRate;
    if (Math.abs(expectedStart - annotation.startSample) > 1e-8 || Math.abs(expectedEnd - annotation.endSample) > 1e-8) {
      fail('INVALID_ANNOTATION', 'T0/T1/T2 窗口边界必须落在采样网格上。');
    }
    const ranges = [[annotation.startSample, annotation.endSample]];
    const rawStatistics = summarizeSignals(signals, ranges);
    return {
      ...annotation,
      sampleCount: annotation.endSample - annotation.startSample,
      statistics: {
        C3: rawStatistics.c3,
        C4: rawStatistics.c4,
        mean64: rawStatistics.mean64,
        rerefC3: rawStatistics.rerefC3,
        rerefC4: rawStatistics.rerefC4,
        bipolarOriginal: rawStatistics.bipolarOriginal,
        bipolarReref: rawStatistics.bipolarReref
      },
      invariant: {
        sampleCount: annotation.endSample - annotation.startSample,
        maximumAbsoluteDifference: maximumBipolarDifference(signals, ranges)
      }
    };
  });
  const maximumAbsoluteDifference = maximumBipolarDifference(signals, [[0, sampleCount]]);
  return {
    sampleRate,
    duration: recordCount,
    sampling: { rateHz: sampleRate, durationSeconds: recordCount, sampleCount, unit: 'uV' },
    metadata: {
      ...metadata,
      source: {
        byteLength: bytes.byteLength,
        expectedSha256: expectedSource.sha256,
        sha256: sourceSha256,
        verified: expectedSource === REREF_SOURCE
      }
    },
    header: metadata,
    signals: metadata.channels.slice(0, 64).map(({ label, transducer, unit, physicalMin, physicalMax, digitalMin, digitalMax, samplesPerRecord, prefilter }) => ({
      label, transducer, unit, physicalMin, physicalMax, digitalMin, digitalMax, samplesPerRecord, prefilter
    })),
    series: signals,
    channels: {
      C3: { label: 'C3', samples: signals.c3, rereferenced: signals.rerefC3 },
      C4: { label: 'C4', samples: signals.c4, rereferenced: signals.rerefC4 }
    },
    referenceMean: signals.mean64,
    bipolar: { label: 'C3-C4', samples: signals.bipolarOriginal },
    events,
    annotations,
    windows,
    bipolarInvariant: {
      sampleCount,
      maximumAbsoluteDifference,
      maxAbsDifference: maximumAbsoluteDifference
    }
  };
}

export async function parseRerefVerified(input) {
  return parseReref(getBytes(input).slice());
}

function validateRecording(recording) {
  const series = recording?.series ?? recording?.signals;
  if (!recording || typeof recording !== 'object' || !series
    || !Number.isSafeInteger(recording.sampleRate) || recording.sampleRate <= 0
    || !Number.isFinite(recording.duration) || recording.duration <= 0) {
    fail('INVALID_INPUT', '统计需要有效的信号、采样率与持续时间。');
  }
  const sampleCount = series.c3?.length;
  if (!Number.isSafeInteger(sampleCount) || sampleCount < 1
    || Math.abs(sampleCount - recording.sampleRate * recording.duration) > 1e-8) {
    fail('INVALID_INPUT', '信号长度与持续时间不一致。');
  }
  for (const name of signalNames) {
    const samples = series[name];
    if (!(samples instanceof Float64Array) || samples.length !== sampleCount || samples.some((value) => !Number.isFinite(value))) {
      fail('INVALID_INPUT', '各信号必须是长度一致、数值有限的 Float64Array。');
    }
  }
  return { sampleCount, series };
}

function boundarySample(seconds, rate) {
  const scaled = seconds * rate;
  const nearest = Math.round(scaled);
  return Math.abs(scaled - nearest) <= Number.EPSILON * Math.abs(scaled) * 8 ? nearest : Math.ceil(scaled);
}

function summarizeSignals(signals, ranges) {
  return Object.fromEntries(signalNames.map((name) => {
    let count = 0;
    let mean = 0;
    let squaredDeviation = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const [start, end] of ranges) {
      for (let sampleIndex = start; sampleIndex < end; sampleIndex += 1) {
        const value = signals[name][sampleIndex];
        count += 1;
        const delta = value - mean;
        mean += delta / count;
        squaredDeviation += delta * (value - mean);
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
    const sd = Math.sqrt(Math.max(0, squaredDeviation / count));
    if (!Number.isFinite(mean) || !Number.isFinite(sd)) fail('INVALID_INPUT', '窗口统计超出有限数值范围。');
    return [name, { mean, sd, min, max }];
  }));
}

export function summarizeReref(recording, windows = recording?.events, options = {}) {
  const { sampleCount, series } = validateRecording(recording);
  if (!Array.isArray(windows) || windows.length === 0 || options === null || typeof options !== 'object' || Array.isArray(options)) {
    fail('INVALID_INPUT', '统计需要非空窗口列表和有效选项。');
  }
  const { trimSeconds = 0.5 } = options;
  if (!Number.isFinite(trimSeconds) || trimSeconds < 0) fail('INVALID_WINDOW', '窗口两端裁剪秒数必须有限且非负。');
  const summarizedWindows = Array.from(windows, (window) => {
    if (!window || typeof window !== 'object' || typeof window.label !== 'string' || window.label.length === 0
      || !Number.isFinite(window.onset) || !Number.isFinite(window.duration) || window.onset < 0
      || window.duration <= 0 || window.onset + window.duration > recording.duration) {
      fail('INVALID_WINDOW', '窗口必须有名称、非负起点及有效持续时间，且完整位于档案内。');
    }
    const start = window.onset + trimSeconds;
    const end = window.onset + window.duration - trimSeconds;
    const startSample = boundarySample(start, recording.sampleRate);
    const endSample = boundarySample(end, recording.sampleRate);
    if (end <= start || endSample <= startSample || startSample < 0 || endSample > sampleCount) {
      fail('INVALID_WINDOW', '裁剪后的半开窗口必须至少包含一个样本。');
    }
    const ranges = [[startSample, endSample]];
    return {
      label: window.label,
      onset: window.onset,
      duration: window.duration,
      start,
      end,
      startSample,
      endSample,
      sampleCount: endSample - startSample,
      stats: summarizeSignals(series, ranges),
      maxAbsBipolarDifference: maximumBipolarDifference(series, ranges)
    };
  });
  const ranges = summarizedWindows.map(({ startSample, endSample }) => [startSample, endSample])
    .sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  const merged = [];
  for (const [start, end] of ranges) {
    const previous = merged.at(-1);
    if (previous && start <= previous[1]) previous[1] = Math.max(previous[1], end);
    else merged.push([start, end]);
  }
  return {
    sampleCount,
    maxAbsBipolarDifference: maximumBipolarDifference(series, [[0, sampleCount]]),
    windows: summarizedWindows,
    aggregate: {
      sampleCount: merged.reduce((total, [start, end]) => total + end - start, 0),
      stats: summarizeSignals(series, merged),
      maxAbsBipolarDifference: maximumBipolarDifference(series, merged)
    }
  };
}
