import assert from 'node:assert/strict';
import test from 'node:test';
import { sculpt } from '../public/phaseweave/engine.mjs';

const target = [0.03, 0.03, 0.03, 1, 0.03, 0.03, 0.03, 0.03, 0.03, 0.03, 0.03, 1, 0.03, 0.03, 0.03, 0.03];

function directBin(samples, frequency) {
  let real = 0; let imaginary = 0;
  for (const [index, value] of samples.entries()) {
    const angle = -2 * Math.PI * frequency * index / samples.length;
    real += value * Math.cos(angle); imaginary += value * Math.sin(angle);
  }
  return { real, magnitude: Math.hypot(real, imaginary) };
}

test('a custom waveform retains every original full-loop magnitude, including signed DC and Nyquist', () => {
  const samples = Float32Array.from({ length: 1024 }, (_unused, index) =>
    -0.17 + 0.09 * (-1) ** index + 0.2 * Math.sin(2 * Math.PI * 23 * index / 1024)
    + 0.04 * Math.sin(2 * Math.PI * 71 * index / 1024));
  const before = samples.slice();
  const result = sculpt({ material: 'custom', samples, sampleRate: 22050, target, iterations: 12 });
  assert.equal(result.size, samples.length);
  assert.equal(result.sampleRate, 22050);
  assert.equal(result.duration, samples.length / 22050);
  let difference = 0; let basis = 0;
  for (let frequency = 0; frequency <= samples.length / 2; frequency += 1) {
    const original = directBin(samples, frequency).magnitude * result.sharedGain;
    const actual = directBin(result.shaped, frequency).magnitude;
    difference += (actual - original) ** 2; basis += original ** 2;
  }
  assert.ok(Math.sqrt(difference / basis) < 1e-6);
  for (const frequency of [0, samples.length / 2]) {
    assert.ok(Math.abs(directBin(result.shaped, frequency).real
      - directBin(samples, frequency).real * result.sharedGain) < 1e-5);
  }
  assert.deepEqual(samples, before);
  assert.ok(Math.abs(result.referenceMetrics.rms - result.shapedMetrics.rms) < 1e-8);
  result.reference[0] = 0.99;
  assert.deepEqual(samples, before);
});

test('the original phase is a valid iteration-zero witness and uses one shared non-amplifying gain', () => {
  const samples = Float32Array.from({ length: 4096 }, (_unused, index) => 1.5 * Math.cos(index * 2 * Math.PI * 117 / 4096));
  const result = sculpt({ material: 'custom', samples, sampleRate: 44100, target, iterations: 0 });
  assert.deepEqual(result.reference, result.shaped);
  assert.deepEqual(result.reference, Float32Array.from(samples, (value) => value * result.sharedGain));
  assert.ok(result.sharedGain < 1);
  assert.ok(result.referenceMetrics.peak <= 0.800001);
  assert.equal(result.spectralError, 0);
});

test('constant input cannot acquire a pulse by discarding the DC component', () => {
  const samples = new Float32Array(1024).fill(-0.25);
  const result = sculpt({ material: 'custom', samples, target, iterations: 8 });
  assert.deepEqual(result.shaped, samples);
  assert.ok(result.envelopeError > 0.9);
  assert.equal(result.selectedIteration, 0);
  assert.equal(result.spectralError, 0);
});

test('zero-energy blocks receive a valid projection direction instead of trapping an achievable shifted impulse', () => {
  const samples = new Float32Array(1024); samples[0] = 0.5;
  const impulseTarget = Array(16).fill(0); impulseTarget[1] = 1;
  const result = sculpt({ material: 'custom', samples, target: impulseTarget, iterations: 4 });
  assert.ok(Math.abs(result.history[0] - Math.SQRT2) < 1e-12);
  assert.ok(result.envelopeError < 1e-12);
  assert.ok(result.spectralError < 1e-7);
  assert.ok(Math.abs(result.shaped[64] - 0.5) < 1e-7);
  assert.equal(result.selectedIteration, 1);
});

test('the longest supported loop and a low sample rate have finite outputs and a bounded spectrum overview', () => {
  const samples = new Float32Array(131072).fill(0.125);
  const result = sculpt({ material: 'custom', samples, sampleRate: 8000, target, iterations: 0 });
  assert.equal(result.duration, 16.384);
  assert.deepEqual(result.spectrumRange, [60, 4000]);
  assert.ok(result.spectrumBars.every((entry) => Number.isFinite(entry.reference) && Number.isFinite(entry.shaped)));
});

test('invalid or silent source samples cannot silently fall back to a generated material', () => {
  const samples = new Float32Array(1024).fill(0.1);
  for (const input of [{}, { samples: new Float32Array(1024) }, { samples: [NaN, ...samples.slice(1)] },
    { samples, size: 2048 }, { samples, sampleRate: 192000 }, { samples: new Float32Array(2000) }]) {
    assert.throws(() => sculpt({ material: 'custom', target, ...input }));
  }
});
