export function fft(real, imaginary, inverse = false) {
  const size = real.length;
  if (size !== imaginary.length || size < 2 || (size & (size - 1)) !== 0) {
    throw new RangeError('FFT 长度必须相同且是大于一的二次幂。');
  }
  let reversed = 0;
  for (let index = 1; index < size; index += 1) {
    let bit = size >> 1;
    while (reversed & bit) { reversed ^= bit; bit >>= 1; }
    reversed ^= bit;
    if (index < reversed) {
      [real[index], real[reversed]] = [real[reversed], real[index]];
      [imaginary[index], imaginary[reversed]] = [imaginary[reversed], imaginary[index]];
    }
  }
  for (let width = 2; width <= size; width *= 2) {
    const angle = (inverse ? 2 : -2) * Math.PI / width;
    const stepReal = Math.cos(angle); const stepImaginary = Math.sin(angle);
    for (let start = 0; start < size; start += width) {
      let phaseReal = 1; let phaseImaginary = 0;
      for (let offset = 0; offset < width / 2; offset += 1) {
        const even = start + offset; const odd = even + width / 2;
        const oddReal = real[odd] * phaseReal - imaginary[odd] * phaseImaginary;
        const oddImaginary = real[odd] * phaseImaginary + imaginary[odd] * phaseReal;
        real[odd] = real[even] - oddReal; imaginary[odd] = imaginary[even] - oddImaginary;
        real[even] += oddReal; imaginary[even] += oddImaginary;
        const nextPhaseReal = phaseReal * stepReal - phaseImaginary * stepImaginary;
        phaseImaginary = phaseReal * stepImaginary + phaseImaginary * stepReal;
        phaseReal = nextPhaseReal;
      }
    }
  }
  if (inverse) {
    for (let index = 0; index < size; index += 1) { real[index] /= size; imaginary[index] /= size; }
  }
}

export function measure(samples, blocks = 16) {
  const envelope = Array(blocks).fill(0);
  let energy = 0; let peak = 0;
  for (const [index, sample] of samples.entries()) {
    energy += sample * sample; peak = Math.max(peak, Math.abs(sample));
    envelope[Math.min(blocks - 1, Math.floor(index * blocks / samples.length))] += sample * sample;
  }
  for (let index = 0; index < blocks; index += 1) envelope[index] = Math.sqrt(envelope[index] * blocks / samples.length);
  const rms = Math.sqrt(energy / samples.length);
  return { rms, peak, crest: rms ? peak / rms : 0, envelope };
}

function spectrum(samples) {
  const real = Float64Array.from(samples); const imaginary = new Float64Array(samples.length);
  fft(real, imaginary);
  return Float64Array.from({ length: samples.length / 2 + 1 }, (_unused, index) => Math.hypot(real[index], imaginary[index]));
}

function errorFor(actual, target) {
  let error = 0; let basis = 0;
  for (let index = 0; index < target.length; index += 1) {
    error += (actual[index] - target[index]) ** 2; basis += target[index] ** 2;
  }
  return Math.sqrt(error / basis);
}

export function sculpt({ material = 'sand', target, iterations = 48, size, samples, sampleRate = 48000 } = {}) {
  if (!['sand', 'reed', 'glass', 'custom'].includes(material)) throw new RangeError('未知声音材料。');
  size ??= material === 'custom' ? samples?.length : 65536;
  if (!Array.isArray(target) || target.length !== 16 || target.some((value) => !Number.isFinite(value) || value < 0 || value > 1)
    || !target.some((value) => value > 0)) throw new RangeError('请给出 16 个 0—1 的包络值，至少一个非零。');
  if (!Number.isInteger(iterations) || iterations < 0 || iterations > 96) throw new RangeError('迭代次数须为 0—96。');
  if (!Number.isInteger(size) || size < 1024 || size > 131072 || (size & (size - 1)) !== 0) throw new RangeError('声音长度须是 1024—131072 的二次幂。');
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) throw new RangeError('采样率须为 8000—96000 Hz。');
  if (material === 'custom' && (!(Array.isArray(samples) || samples instanceof Float32Array || samples instanceof Float64Array)
    || samples.length !== size || samples.some((value) => !Number.isFinite(value)))) throw new RangeError('请提供完整、有限的单声道样本。');
  const magnitude = new Float64Array(size / 2 + 1);
  const real = new Float64Array(size); const imaginary = new Float64Array(size);
  let fixedDc = 0; let fixedNyquist = 0;
  if (material === 'custom') {
    real.set(samples);
    if (measure(real).rms === 0) throw new RangeError('所选片段是全静音，没有可重织的能量；请选择其他片段。');
    fft(real, imaginary);
    for (let index = 0; index < magnitude.length; index += 1) magnitude[index] = Math.hypot(real[index], imaginary[index]);
    fixedDc = real[0]; fixedNyquist = real[size / 2];
    real.set(samples); imaginary.fill(0);
  } else {
  const fundamental = Math.max(1, Math.round(110 * size / sampleRate));
  if (material === 'sand') {
    for (let index = 1; index < size / 2; index += 1) {
      const frequency = index * sampleRate / size;
      if (frequency < 90 || frequency > 4200) continue;
      magnitude[index] = (frequency / 300) ** -0.35 * Math.min(1, (frequency - 90) / 100, (4200 - frequency) / 400);
    }
  } else if (material === 'reed') {
    for (let harmonic = 1; harmonic <= 32 && fundamental * harmonic < size / 2; harmonic += 1) {
      magnitude[fundamental * harmonic] = 1 / harmonic ** 0.7;
    }
  } else {
    for (const ratio of [1, 1.47, 2.13, 2.91, 4.07, 5.43, 7.11, 9.31]) {
      const index = Math.round(260 * ratio * size / sampleRate);
      if (index < size / 2) magnitude[index] = 1 / Math.sqrt(ratio);
    }
  }
  let magnitudeEnergy = 0;
  for (const value of magnitude) magnitudeEnergy += 2 * value * value;
  const normalization = 0.08 * size / Math.sqrt(magnitudeEnergy);
  let randomState = 987654321;
  for (let index = 1; index < size / 2; index += 1) {
    randomState = (Math.imul(1664525, randomState) + 1013904223) >>> 0;
    const angle = randomState / 4294967296 * 2 * Math.PI;
    magnitude[index] *= normalization;
    real[index] = magnitude[index] * Math.cos(angle);
    imaginary[index] = magnitude[index] * Math.sin(angle);
    real[size - index] = real[index]; imaginary[size - index] = -imaginary[index];
  }
  fft(real, imaginary, true);
  }
  const reference = Float64Array.from(real);
  const targetScale = measure(reference).rms / Math.sqrt(target.reduce((sum, value) => sum + value * value, 0) / 16);
  const targetEnvelope = target.map((value) => value * targetScale);
  let best = Float64Array.from(real);
  let bestError = errorFor(measure(real).envelope, targetEnvelope);
  const history = [bestError];
  let selectedIteration = 0;
  const blockSize = size / 16;
  for (let iteration = 1; iteration <= iterations; iteration += 1) {
    const actual = measure(real).envelope;
    for (let index = 0; index < size; index += 1) {
      const block = Math.floor(index * 16 / size);
      real[index] = actual[block] > 0 ? real[index] * targetEnvelope[block] / actual[block]
        : index % blockSize === 0 ? targetEnvelope[block] * Math.sqrt(blockSize) : 0;
      imaginary[index] = 0;
    }
    fft(real, imaginary);
    real[0] = fixedDc; imaginary[0] = 0; real[size / 2] = fixedNyquist; imaginary[size / 2] = 0;
    for (let index = 1; index < size / 2; index += 1) {
      const currentMagnitude = Math.hypot(real[index], imaginary[index]);
      const scale = currentMagnitude > 0 ? magnitude[index] / currentMagnitude : 0;
      if (currentMagnitude === 0) { real[index] = magnitude[index]; imaginary[index] = 0; }
      else { real[index] *= scale; imaginary[index] *= scale; }
      real[size - index] = real[index]; imaginary[size - index] = -imaginary[index];
    }
    fft(real, imaginary, true);
    const error = errorFor(measure(real).envelope, targetEnvelope);
    history.push(error);
    if (error < bestError) { bestError = error; best = Float64Array.from(real); selectedIteration = iteration; }
  }
  const sharedGain = Math.min(1, 0.8 / Math.max(measure(reference).peak, measure(best).peak));
  const referenceSamples = Float32Array.from(reference, (value) => value * sharedGain);
  const shapedSamples = Float32Array.from(best, (value) => value * sharedGain);
  const referenceMagnitude = spectrum(referenceSamples); const shapedMagnitude = spectrum(shapedSamples);
  let differenceEnergy = 0; let referenceEnergy = 0;
  for (let index = 0; index < referenceMagnitude.length; index += 1) {
    differenceEnergy += (referenceMagnitude[index] - shapedMagnitude[index]) ** 2;
    referenceEnergy += referenceMagnitude[index] ** 2;
  }
  const spectrumBars = [];
  let maxMagnitude = 0;
  for (const value of referenceMagnitude) maxMagnitude = Math.max(maxMagnitude, value);
  const spectrumRange = [60, Math.min(8000, sampleRate / 2)];
  for (let column = 0; column < 96; column += 1) {
    const start = Math.max(1, Math.floor(spectrumRange[0] * (spectrumRange[1] / spectrumRange[0]) ** (column / 96) * size / sampleRate));
    const end = Math.max(start + 1, Math.floor(spectrumRange[0] * (spectrumRange[1] / spectrumRange[0]) ** ((column + 1) / 96) * size / sampleRate));
    let referencePower = 0; let shapedPower = 0;
    for (let index = start; index < Math.min(end, referenceMagnitude.length); index += 1) {
      referencePower = Math.max(referencePower, referenceMagnitude[index]); shapedPower = Math.max(shapedPower, shapedMagnitude[index]);
    }
    spectrumBars.push({ frequency: start * sampleRate / size, reference: referencePower / maxMagnitude, shaped: shapedPower / maxMagnitude });
  }
  return { material, sampleRate, size, duration: size / sampleRate, iterations, selectedIteration,
    target: [...target], targetEnvelope: targetEnvelope.map((value) => value * sharedGain),
    reference: referenceSamples, shaped: shapedSamples,
    referenceMetrics: measure(referenceSamples), shapedMetrics: measure(shapedSamples),
    envelopeError: bestError, history, sharedGain, spectrumBars, spectrumRange,
    spectralError: Math.sqrt(differenceEnergy / referenceEnergy) };
}
