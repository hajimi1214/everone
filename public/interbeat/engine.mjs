export const BEAT_CODES = new Set([1, 5, 8]);
export const WFDB_SYMBOLS = Object.freeze({ 1: 'N', 5: 'V', 8: 'A', 28: '+' });
const NORMAL_CODE = 1;
const ANALYSIS_SECONDS = 300;

function bytesOf(value, label) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new TypeError(label + '必须是字节数组。');
}
function whole(value, label, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError(label + '必须是有效的非负整数。');
  return value;
}

export function parseHeader(source) {
  if (typeof source !== 'string') throw new TypeError('WFDB 头必须是文本。');
  const lines = source.split(/\r?\n/).filter(Boolean);
  if (lines.length !== 3) throw new TypeError('页面只接受已剔除患者评论字段的 100.hea 三行白名单头。');
  const main = lines[0].trim().split(/\s+/);
  if (main.length !== 4 || main[0] !== '100') throw new TypeError('记录头标识无效。');
  const channels = whole(Number(main[1]), '通道数', 1);
  const sampleRate = Number(main[2]);
  const frameCount = whole(Number(main[3]), '采样帧数', 1);
  if (channels !== 2 || sampleRate !== 360 || frameCount !== 650000) throw new RangeError('只支持已核验的 MIT-BIH record 100 全记录头。');
  const channelSpecs = lines.slice(1).map((line, index) => {
    const fields = line.trim().split(/\s+/);
    if (fields.length !== 9 || fields[0] !== '100.dat' || Number(fields[1]) !== 212 || !/^[-+]?\d+(?:\.\d+)?$/.test(fields[2]) || !/^[-+]?\d+(?:\.\d+)?$/.test(fields[4]) || !/^[-+]?\d+$/.test(fields[5]) || !/^(MLII|V5)$/.test(fields[8])) throw new TypeError('采样通道定义与格式不符。');
    return { index, format: 212, gain: Number(fields[2]), adcResolution: Number(fields[3]), units: 'mV', adcZero: Number(fields[4]), initial: Number(fields[5]), name: fields[8] };
  });
  if (new Set(channelSpecs.map(channel => channel.name)).size !== channels || channelSpecs.some(channel => channel.gain !== 200 || channel.adcResolution !== 11 || channel.adcZero !== 1024 || channel.initial < -2048 || channel.initial > 2047)) throw new RangeError('采样增益、零点、位数或通道不符合归档定义。');
  return { recordId: '100', channels, sampleRate, frameCount, format: 212, channelSpecs, analysisFrames: sampleRate * ANALYSIS_SECONDS, analysisSeconds: ANALYSIS_SECONDS };
}

export function decode212(source, sampleCount, channelCount = 2) {
  const bytes = bytesOf(source, '212 数据');
  whole(sampleCount, '解码帧数', 1);
  whole(channelCount, '解码通道数', 1);
  if (channelCount !== 2 || sampleCount * 3 > bytes.length) throw new RangeError('212 数据不足或通道结构无效。');
  const channels = Array.from({ length: channelCount }, () => new Int16Array(sampleCount));
  for (let frame = 0, offset = 0; frame < sampleCount; frame += 1, offset += 3) {
    const firstPair = bytes[offset] | bytes[offset + 1] << 8;
    let first = firstPair & 0xfff;
    let second = bytes[offset + 2] | (firstPair & 0xf000) >>> 4;
    if (first & 0x800) first -= 0x1000;
    if (second & 0x800) second -= 0x1000;
    if (first === -0x800 || second === -0x800) throw new RangeError('信号包含不能作为电压解读的 WFDB 无效样本。');
    channels[0][frame] = first;
    channels[1][frame] = second;
  }
  return channels;
}

function readPdp11Long(bytes, offset) {
  const unsigned = (bytes[offset] + bytes[offset + 1] * 0x100) * 0x10000 + bytes[offset + 2] + bytes[offset + 3] * 0x100;
  return unsigned >= 0x80000000 ? unsigned - 0x100000000 : unsigned;
}

function signedByte(value) {
  const byte = value & 0xff;
  return byte >= 0x80 ? byte - 0x100 : byte;
}

export function parseAnnotations(source) {
  const bytes = bytesOf(source, 'record 100 WFDB annotation');
  const events = [];
  let offset = 0;
  let sample = 0;
  let number = 0;
  let channel = 0;
  let ended = false;
  while (offset + 1 < bytes.length) {
    const first = bytes[offset++];
    const second = bytes[offset++];
    const type = second >>> 2;
    const interval = ((second & 0x03) << 8) | first;
    if (type === 0 && interval === 0) { ended = true; break; }
    if (type === 59) {
      if (interval !== 0 || offset + 4 > bytes.length) throw new RangeError('MIT annotation SKIP 记录不完整。');
      sample += readPdp11Long(bytes, offset);
      offset += 4;
      if (!Number.isSafeInteger(sample)) throw new RangeError('MIT annotation SKIP 超出安全时间范围。');
      continue;
    }
    if (type >= 60 && !events.length) throw new RangeError('WFDB annotation 附加字段没有前一条事件。');
    if (type === 60) { number = signedByte(interval); events.at(-1).number = number; continue; }
    if (type === 61) { events.at(-1).subtype = signedByte(interval); continue; }
    if (type === 62) { channel = interval & 0xff; events.at(-1).channel = channel; continue; }
    if (type === 63) {
      if (offset + interval + (interval % 2) > bytes.length) throw new RangeError('MIT annotation AUX 补齐字节不完整。');
      const auxiliary = String.fromCharCode(...bytes.subarray(offset, offset + interval));
      offset += interval + (interval % 2);
      events.at(-1).auxiliary += auxiliary;
      continue;
    }
    if (!Object.hasOwn(WFDB_SYMBOLS, type)) throw new RangeError('这里只解析 record 100 的 N/V/A/+ 标注，不支持通用 WFDB 自定义标注或其他记录。');
    sample += interval;
    if (!Number.isSafeInteger(sample)) throw new RangeError('MIT annotation 采样位置超出安全范围。');
    events.push({ sample, type, number, subtype: 0, channel, auxiliary: '' });
  }
  if (!ended) throw new RangeError('MIT annotation 缺少规范 EOF 终止标志。');
  if (bytes.subarray(offset).some(value => value !== 0)) throw new TypeError('MIT annotation EOF 后含非空数据。');
  return events;
}

function distribution(values) {
  if (!values.length) return { intervalCount: 0, meanRR: null, sdnn: null };
  const meanRR = values.reduce((sum, value) => sum + value, 0) / values.length;
  const sdnn = values.length > 1 ? Math.sqrt(values.reduce((sum, value) => sum + (value - meanRR) ** 2, 0) / (values.length - 1)) : null;
  return { intervalCount: values.length, meanRR, sdnn };
}

function successiveIntervalRmssd(intervals, normalOnly) {
  const squaredDifferences = [];
  for (let index = 1; index < intervals.length; index += 1) {
    const previous = intervals[index - 1];
    const current = intervals[index];
    if (normalOnly && (!previous.nn || !current.nn)) continue;
    squaredDifferences.push((current.milliseconds - previous.milliseconds) ** 2);
  }
  return { rmssd: squaredDifferences.length ? Math.sqrt(squaredDifferences.reduce((sum, value) => sum + value, 0) / squaredDifferences.length) : null, consecutiveDifferenceCount: squaredDifferences.length };
}

export function analyzeRecord(headerText, signalBytes, annotationBytes) {
  const header = parseHeader(headerText);
  const signal = bytesOf(signalBytes, 'WFDB signal');
  if (signal.byteLength !== header.frameCount * 3) throw new RangeError('WFDB signal 长度与 2-channel/format-212 头不符。');
  const annotationEvents = parseAnnotations(annotationBytes);
  const windowEvents = annotationEvents.filter(event => event.sample < header.analysisFrames);
  const beatEvents = windowEvents.filter(event => BEAT_CODES.has(event.type));
  if (beatEvents.some((event, index) => index > 0 && event.sample <= beatEvents[index - 1].sample)) throw new RangeError('beat annotations 的采样位置没有严格递增。');
  if (beatEvents.some(event => event.type !== NORMAL_CODE && event.type !== 8)) throw new RangeError('record 100 首五分钟超出 N/A 标注的已核验范围。');
  const decodedChannels = decode212(signal, header.analysisFrames, header.channels);
  if (decodedChannels.some((channel, index) => channel[0] !== header.channelSpecs[index].initial)) throw new RangeError('format-212 首帧与无患者评论头中的初始采样值不一致。');
  const intervals = beatEvents.slice(1).map((right, index) => {
    const left = beatEvents[index];
    return { index, leftEventIndex: index, rightEventIndex: index + 1, leftSample: left.sample, rightSample: right.sample, milliseconds: (right.sample - left.sample) * 1000 / header.sampleRate, nn: left.type === NORMAL_CODE && right.type === NORMAL_CODE, leftCode: left.type, rightCode: right.type };
  });
  const normalBeatEvents = beatEvents.filter(event => event.type === NORMAL_CODE);
  const strictNN = intervals.filter(interval => interval.nn);
  const strictNNStats = { ...distribution(strictNN.map(interval => interval.milliseconds)), ...successiveIntervalRmssd(intervals, true) };
  const bridge = normalBeatEvents.slice(1).map((right, index) => {
    const left = normalBeatEvents[index];
    const excluded = beatEvents.filter(event => event.sample > left.sample && event.sample < right.sample);
    return { index, leftSample: left.sample, rightSample: right.sample, milliseconds: (right.sample - left.sample) * 1000 / header.sampleRate, bridgedCodes: excluded.map(event => event.type) };
  });
  return { header, annotationCount: annotationEvents.length, annotations: windowEvents, beatEvents, intervals, bridge, channels: decodedChannels, summary: { beatEventCount: beatEvents.length, normalBeatCount: normalBeatEvents.length, atrialPrematureCount: beatEvents.filter(event => event.type === 8).length, nonBeatAnnotationCount: windowEvents.length - beatEvents.length, intervalCount: intervals.length, strictNNIntervalCount: strictNN.length, intervalsTouchingNonNormal: intervals.length - strictNN.length, bridgeIntervalCount: bridge.length - strictNN.length, allBeat: { ...distribution(intervals.map(interval => interval.milliseconds)), ...successiveIntervalRmssd(intervals, false) }, strictNN: strictNNStats, bridgeWarning: { ...distribution(bridge.map(interval => interval.milliseconds)), ...successiveIntervalRmssd(bridge, false) } } };
}

export function buildEventWitness(result, index) {
  if (!Array.isArray(result?.beatEvents) || !Array.isArray(result.intervals) || !Array.isArray(result.bridge)
    || !Number.isSafeInteger(index) || index < 0 || index >= result.beatEvents.length) {
    throw new RangeError('见证需要 analyzeRecord 的结果及其有效搏动事件索引。');
  }
  const event = result.beatEvents[index];
  if (event.type !== 8) throw new RangeError('事件见证只接受 record 100 的 A 标注。');
  const before = result.intervals[index - 1] ?? null;
  const after = result.intervals[index] ?? null;
  const bridge = result.bridge.find(interval => interval.leftSample < event.sample && interval.rightSample > event.sample) ?? null;
  const nnDifferencePairs = [];
  for (let currentIndex = Math.max(1, index - 2); currentIndex <= Math.min(result.intervals.length - 1, index + 2); currentIndex += 1) {
    const previous = result.intervals[currentIndex - 1];
    const current = result.intervals[currentIndex];
    const differenceMilliseconds = current.milliseconds - previous.milliseconds;
    nnDifferencePairs.push({
      previous, current, eligible: previous.nn && current.nn,
      differenceMilliseconds, squaredDifferenceMs2: differenceMilliseconds ** 2
    });
  }
  return { eventIndex: index, event, before, after, bridge, nnDifferencePairs };
}

export function summarizeMode(result, mode) {
  if (!result?.summary || !['all', 'strictNN', 'bridge'].includes(mode)) throw new RangeError('Unknown Interbeat statistic mode.');
  if (mode === 'all') return { mode, intervals: result.intervals, summary: result.summary.allBeat, label: '所有相邻标注搏动', explanation: '把 5 分钟窗口内的每个相邻搏动标注都连成 RR 间隔，包括接触 A 标注的间隔。' };
  if (mode === 'strictNN') {
    const intervals = result.intervals.filter(interval => interval.nn);
    return { mode, intervals, summary: result.summary.strictNN, label: '严格 N→N', explanation: '只保留两端都标为 N 的间隔；RMSSD 只比较原搏动序列中相邻且都为 N→N 的两个间隔，不跨越被排除的间隔。' };
  }
  return { mode, intervals: result.bridge, summary: result.summary.bridgeWarning, label: '删除 A 后桥接', explanation: '先删除 A 标注，再把相邻的 N 标注重新连接；其中 ' + result.summary.bridgeIntervalCount + ' 个间隔跨过了被删除的 A。这不是严格 N→N。' };
}
