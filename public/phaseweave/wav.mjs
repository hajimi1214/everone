export function encodeWav(samples, sampleRate = 48000) {
  if (!Array.isArray(samples) && !(samples instanceof Float32Array) && !(samples instanceof Float64Array)) {
    throw new TypeError('样本必须是数组、Float32Array 或 Float64Array。');
  }
  const sampleCount = samples.length;
  if (!Number.isInteger(sampleCount) || sampleCount < 1 || sampleCount > 262144) {
    throw new RangeError('样本数量必须是 1 到 262144 的整数。');
  }
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) {
    throw new RangeError('采样率必须是 8000 到 96000 的整数。');
  }

  const dataSize = sampleCount * 4;
  const bytes = new Uint8Array(44 + dataSize);
  const view = new DataView(bytes.buffer);
  bytes.set([82, 73, 70, 70], 0);
  view.setUint32(4, bytes.length - 8, true);
  bytes.set([87, 65, 86, 69, 102, 109, 116, 32], 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 3, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 32, true);
  bytes.set([100, 97, 116, 97], 36);
  view.setUint32(40, dataSize, true);

  for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
    const sample = samples[sampleIndex];
    if (!Number.isFinite(sample) || Math.abs(sample) > 1) {
      throw new RangeError(`样本 samples[${sampleIndex}] 必须是 -1 到 1 之间的有限数值。`);
    }
    view.setFloat32(44 + sampleIndex * 4, sample, true);
  }
  return bytes;
}
