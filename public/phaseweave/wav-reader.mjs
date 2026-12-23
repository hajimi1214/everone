const maximumInputBytes = 32 * 1024 * 1024;
const minimumFrames = 1024;
const maximumLoopSize = 131072;

function readFourCc(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function parseFormat(view, chunkOffset, chunkSize) {
  if (chunkSize < 16 || chunkSize === 17) {
    throw new RangeError('WAVE fmt 块长度无效。');
  }

  const formatTag = view.getUint16(chunkOffset, true);
  const channels = view.getUint16(chunkOffset + 2, true);
  const sampleRate = view.getUint32(chunkOffset + 4, true);
  const byteRate = view.getUint32(chunkOffset + 8, true);
  const blockAlign = view.getUint16(chunkOffset + 12, true);
  const bitsPerSample = view.getUint16(chunkOffset + 14, true);

  if (formatTag !== 1 && formatTag !== 3) {
    throw new RangeError('WAVE 编码仅支持 PCM 整数和 IEEE float。');
  }
  if (channels < 1 || channels > 8) {
    throw new RangeError('WAVE 声道数必须是 1 到 8。');
  }
  if (sampleRate < 8000 || sampleRate > 96000) {
    throw new RangeError('WAVE 采样率必须是 8000 到 96000。');
  }
  if (formatTag === 1 && ![16, 24, 32].includes(bitsPerSample)) {
    throw new RangeError('PCM 位深仅支持 16、24 或 32 位。');
  }
  if (formatTag === 3 && bitsPerSample !== 32) {
    throw new RangeError('IEEE float 仅支持 32 位。');
  }
  if (chunkSize > 16) {
    if (chunkSize < 18 || view.getUint16(chunkOffset + 16, true) !== chunkSize - 18) {
      throw new RangeError('WAVE fmt 扩展长度无效。');
    }
  }

  const bytesPerSample = bitsPerSample / 8;
  const expectedBlockAlign = channels * bytesPerSample;
  if (blockAlign !== expectedBlockAlign || byteRate !== sampleRate * expectedBlockAlign) {
    throw new RangeError('WAVE fmt 块的块对齐或字节率无效。');
  }

  return {
    formatTag,
    channels,
    sampleRate,
    blockAlign,
    bitsPerSample,
    bytesPerSample,
    format: formatTag === 1 ? `pcm${bitsPerSample}` : 'float32'
  };
}

function decodeSample(view, offset, format) {
  if (format.formatTag === 3) return view.getFloat32(offset, true);
  if (format.bitsPerSample === 16) return view.getInt16(offset, true) / 32768;
  if (format.bitsPerSample === 32) return view.getInt32(offset, true) / 2147483648;

  const encodedValue = view.getUint8(offset)
    | (view.getUint8(offset + 1) << 8)
    | (view.getUint8(offset + 2) << 16);
  const signedValue = encodedValue & 0x800000 ? encodedValue - 0x1000000 : encodedValue;
  return signedValue / 8388608;
}

export function decodeWav(buffer) {
  if (!(buffer instanceof ArrayBuffer)) {
    throw new TypeError('WAVE 输入必须是 ArrayBuffer。');
  }
  if (buffer.byteLength > maximumInputBytes) {
    throw new RangeError('WAVE 文件不能超过 32 MiB。');
  }
  if (buffer.byteLength < 12) {
    throw new RangeError('WAVE RIFF 头不完整。');
  }

  const view = new DataView(buffer);
  if (readFourCc(view, 0) !== 'RIFF' || readFourCc(view, 8) !== 'WAVE') {
    throw new RangeError('输入必须是 little-endian RIFF/WAVE。');
  }
  const riffEnd = view.getUint32(4, true) + 8;
  if (riffEnd !== buffer.byteLength) {
    throw new RangeError('WAVE RIFF 长度与输入长度不符。');
  }

  let format = null;
  let dataOffset = -1;
  let dataSize = -1;
  let chunkOffset = 12;
  while (chunkOffset < riffEnd) {
    if (riffEnd - chunkOffset < 8) {
      throw new RangeError('WAVE 块头不完整。');
    }
    const chunkId = readFourCc(view, chunkOffset);
    const chunkSize = view.getUint32(chunkOffset + 4, true);
    const payloadOffset = chunkOffset + 8;
    const payloadEnd = payloadOffset + chunkSize;
    const paddedEnd = payloadEnd + (chunkSize & 1);
    if (payloadEnd > riffEnd || paddedEnd > riffEnd) {
      throw new RangeError(`WAVE ${chunkId} 块越过 RIFF 边界。`);
    }

    if (chunkId === 'fmt ') {
      if (format !== null) throw new RangeError('WAVE 只能包含一个 fmt 块。');
      format = parseFormat(view, payloadOffset, chunkSize);
    } else if (chunkId === 'data') {
      if (dataOffset !== -1) throw new RangeError('WAVE 只能包含一个 data 块。');
      if (format === null) throw new RangeError('WAVE fmt 块必须位于 data 块之前。');
      dataOffset = payloadOffset;
      dataSize = chunkSize;
    }
    chunkOffset = paddedEnd;
  }

  if (format === null || dataOffset === -1) {
    throw new RangeError('WAVE 必须包含 fmt 和 data 块。');
  }
  if (dataSize % format.blockAlign !== 0) {
    throw new RangeError('WAVE data 长度未按完整声道帧对齐。');
  }
  const frames = dataSize / format.blockAlign;
  if (frames < minimumFrames) {
    throw new RangeError('WAVE 至少需要 1024 帧。');
  }

  const samples = new Float32Array(frames);
  for (let frameIndex = 0; frameIndex < frames; frameIndex += 1) {
    let channelSum = 0;
    const frameOffset = dataOffset + frameIndex * format.blockAlign;
    for (let channelIndex = 0; channelIndex < format.channels; channelIndex += 1) {
      channelSum += decodeSample(view, frameOffset + channelIndex * format.bytesPerSample, format);
    }
    const monoSample = channelSum / format.channels;
    if (!Number.isFinite(monoSample)) {
      throw new RangeError(`WAVE 第 ${frameIndex} 帧含非有限样本。`);
    }
    samples[frameIndex] = monoSample;
  }

  return {
    samples,
    sampleRate: format.sampleRate,
    channels: format.channels,
    frames,
    format: format.format
  };
}

export function extractLoop(decoded, { startFrame = 0, size = 65536 } = {}) {
  if (decoded === null || typeof decoded !== 'object' || !(decoded.samples instanceof Float32Array)) {
    throw new TypeError('循环片段需要有效的 WAVE 解码结果。');
  }
  if (!Number.isInteger(startFrame) || startFrame < 0) {
    throw new RangeError('循环起始帧必须是非负整数。');
  }
  if (!Number.isInteger(size) || size < 1024 || size > maximumLoopSize || (size & (size - 1)) !== 0) {
    throw new RangeError('循环长度必须是 1024 到 131072 之间的二次幂。');
  }
  if (decoded.frames !== decoded.samples.length || startFrame > decoded.samples.length - size) {
    throw new RangeError('循环片段超出解码样本范围。');
  }
  return decoded.samples.slice(startFrame, startFrame + size);
}
