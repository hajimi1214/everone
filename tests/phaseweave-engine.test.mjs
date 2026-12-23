import assert from 'node:assert/strict';
import test from 'node:test';
import { fft, measure, sculpt } from '../public/phaseweave/engine.mjs';

const pulse = [0.03, 0.03, 0.03, 1, 0.03, 0.03, 0.03, 0.03, 0.03, 0.03, 0.03, 1, 0.03, 0.03, 0.03, 0.03];

function directSpectrum(samples) {
  return Array.from({ length: samples.length / 2 + 1 }, (_unused, frequency) => {
    let real = 0; let imaginary = 0;
    for (let index = 0; index < samples.length; index += 1) {
      const angle = -2 * Math.PI * frequency * index / samples.length;
      real += samples[index] * Math.cos(angle); imaginary += samples[index] * Math.sin(angle);
    }
    return Math.hypot(real, imaginary);
  });
}

test('complex radix-two FFT agrees with direct transform and inverse normalization', () => {
  const originalReal = [0.5, -0.4, 0.1, 0.2, 0.7, -0.1, -0.5, 0.8];
  const originalImaginary = [0.1, 0.3, 0, -0.2, 0.1, 0, 0.2, 0.1];
  const real = Float64Array.from(originalReal); const imaginary = Float64Array.from(originalImaginary);
  fft(real, imaginary);
  for (let frequency = 0; frequency < real.length; frequency += 1) {
    let expectedReal = 0; let expectedImaginary = 0;
    for (let index = 0; index < real.length; index += 1) {
      const angle = -2 * Math.PI * frequency * index / real.length;
      expectedReal += originalReal[index] * Math.cos(angle) - originalImaginary[index] * Math.sin(angle);
      expectedImaginary += originalReal[index] * Math.sin(angle) + originalImaginary[index] * Math.cos(angle);
    }
    assert.ok(Math.abs(real[frequency] - expectedReal) < 1e-12);
    assert.ok(Math.abs(imaginary[frequency] - expectedImaginary) < 1e-12);
  }
  fft(real, imaginary, true);
  for (let index = 0; index < real.length; index += 1) {
    assert.ok(Math.abs(real[index] - originalReal[index]) < 1e-12);
    assert.ok(Math.abs(imaginary[index] - originalImaginary[index]) < 1e-12);
  }
});

test('exportable samples preserve every full-loop amplitude bin against an independent DFT', () => {
  const result = sculpt({ target: pulse, size: 1024, iterations: 20 });
  const original = directSpectrum(result.reference); const shaped = directSpectrum(result.shaped);
  const error = Math.sqrt(shaped.reduce((sum, value, index) => sum + (value - original[index]) ** 2, 0)
    / original.reduce((sum, value) => sum + value * value, 0));
  assert.ok(error < 1e-6);
  assert.ok(Math.abs(result.spectralError - error) < 1e-10);
  assert.ok(Math.abs(result.referenceMetrics.rms - result.shapedMetrics.rms) < 1e-8);
  assert.ok([...result.reference, ...result.shaped].every((value) => Number.isFinite(value) && Math.abs(value) <= 0.800001));
  assert.equal(result.reference.length, 1024);
  assert.equal(result.sampleRate, 48000);
});

test('broadband material can concentrate energy while sparse harmonic material retains a large residual', () => {
  const broad = sculpt({ material: 'sand', target: pulse, size: 8192, iterations: 24 });
  const sparse = sculpt({ material: 'reed', target: pulse, size: 8192, iterations: 24 });
  assert.ok(broad.envelopeError < 0.07);
  assert.ok(broad.envelopeError < broad.history[0] / 10);
  assert.ok(sparse.envelopeError > 0.9);
  assert.ok(sparse.spectralError < 1e-6);
  assert.ok(broad.shapedMetrics.envelope[3] > broad.shapedMetrics.envelope[0] * 10);
  assert.ok(broad.shapedMetrics.crest > broad.referenceMetrics.crest);
  for (const result of [broad, sparse]) {
    assert.equal(result.history.length, 25);
    assert.equal(result.history[result.selectedIteration], Math.min(...result.history));
    assert.equal(result.envelopeError, Math.min(...result.history));
  }
});

test('zero iterations preserve the original and target energy scaling does not silently change it', () => {
  const result = sculpt({ material: 'glass', target: Array(16).fill(1), iterations: 0, size: 2048 });
  assert.deepEqual(result.reference, result.shaped);
  assert.equal(result.selectedIteration, 0);
  assert.equal(result.spectralError, 0);
  const targetEnergy = result.targetEnvelope.reduce((sum, value) => sum + value * value, 0) / 16;
  assert.ok(Math.abs(targetEnergy - result.referenceMetrics.rms ** 2) < 1e-9);
  const actual = measure(result.shaped);
  assert.deepEqual(actual, result.shapedMetrics);
});

test('targets and output buffers are detached, deterministic and validated before synthesis', () => {
  const target = Object.freeze([...pulse]);
  const result = sculpt({ target, size: 1024, iterations: 2 });
  const again = sculpt({ target, size: 1024, iterations: 2 });
  assert.deepEqual(again, result);
  result.shaped[0] = 0.99; result.target[0] = 1; result.targetEnvelope[0] = 9;
  assert.notEqual(result.reference[0], 0.99);
  assert.equal(target[0], 0.03);
  assert.deepEqual(sculpt({ target, size: 1024, iterations: 2 }), again);
  for (const input of [{}, { target: Array(16).fill(0) }, { target: [1] }, { target: [...pulse.slice(1), NaN] },
    { target, material: 'unknown' }, { target, iterations: 1000 }, { target, size: 1500 }]) {
    assert.throws(() => sculpt(input));
  }
});
