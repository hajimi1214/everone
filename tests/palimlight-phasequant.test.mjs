import assert from 'node:assert/strict';
import test from 'node:test';
import { errors, initialPhase, starterProject } from '../public/palimlight/engine.mjs';
import { phaseQuantizationCurve, quantizePhase } from '../public/palimlight/phasequant.mjs';

function wrappedDistance(first, second) {
  return Math.abs(Math.atan2(Math.sin(first - second), Math.cos(first - second)));
}

function randomizedPhases() {
  let state = 0x71c3a5d9;
  return Array.from({ length: 512 }, () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 0x100000000 * 80 - 40) * Math.PI;
  });
}

test('circular nearest levels canonicalize ±π and stay within half a step for randomized phases', () => {
  const phases = [-Math.PI, Math.PI, 3 * Math.PI, -5 * Math.PI, ...randomizedPhases()];
  const original = [...phases];
  for (const bits of [1, 2, 3, 6, 12]) {
    const interval = 2 * Math.PI / (2 ** bits);
    const quantized = quantizePhase(phases, bits);
    assert.equal(quantized[0], -Math.PI);
    assert.equal(quantized[1], -Math.PI);
    assert.equal(quantized[2], -Math.PI);
    assert.equal(quantized[3], -Math.PI);
    for (let index = 0; index < quantized.length; index += 1) {
      assert.ok(quantized[index] >= -Math.PI && quantized[index] < Math.PI);
      assert.ok(wrappedDistance(phases[index], quantized[index]) <= interval / 2 + 1e-12);
      const level = (quantized[index] + Math.PI) / interval;
      assert.ok(Math.abs(level - Math.round(level)) <= 1e-12);
    }
  }
  assert.deepEqual(phases, original);
});

test('phase codebooks nest on even finer indices and finer rounding never increases error', () => {
  const randomized = [...randomizedPhases(), -Math.PI, Math.PI];
  for (let bits = 1; bits < 12; bits += 1) {
    const count = 2 ** bits;
    const interval = 2 * Math.PI / count;
    const finerInterval = interval / 2;
    const finerCount = count * 2;
    const halfStep = -Math.PI + interval / 2;
    const phases = [...randomized, halfStep];
    const coarser = quantizePhase(phases, bits);
    const finer = quantizePhase(phases, bits + 1);
    for (let index = 0; index < phases.length; index += 1) {
      const coarseError = wrappedDistance(phases[index], coarser[index]);
      const finerError = wrappedDistance(phases[index], finer[index]);
      assert.ok(finerError <= coarseError + 1e-12);
    }
    const halfStepIndex = phases.length - 1;
    assert.ok(wrappedDistance(finer[halfStepIndex], halfStep) <= 1e-12);
    assert.ok(Math.abs(wrappedDistance(halfStep, coarser[halfStepIndex]) - interval / 2) <= 1e-12);

    for (let coarseIndex = 0; coarseIndex < count; coarseIndex += 1) {
      const coarseLevel = -Math.PI + coarseIndex * interval;
      const finerLevel = quantizePhase([coarseLevel], bits + 1)[0];
      const finerIndex = Math.round((finerLevel + Math.PI) / finerInterval) % finerCount;
      assert.equal(finerIndex % 2, 0);
      assert.ok(wrappedDistance(coarseLevel, finerLevel) <= 1e-12);
    }
  }
});

test('invalid values and sparse arrays throw without changing the complete caller input', () => {
  const invalid = Object.freeze([0.2, -0.7, NaN, 1.4]);
  const invalidBefore = invalid.slice();
  assert.throws(() => quantizePhase(invalid, 4), TypeError);
  assert.deepEqual(invalid, invalidBefore);

  const sparse = [0.2, , -0.7];
  Object.freeze(sparse);
  const sparseKeys = Object.keys(sparse);
  assert.throws(() => quantizePhase(sparse, 4), TypeError);
  assert.deepEqual(Object.keys(sparse), sparseKeys);
  assert.equal(1 in sparse, false);

  const valid = Object.freeze([0.2, -0.7, 1.4]);
  const validBefore = valid.slice();
  assert.throws(() => quantizePhase(valid, 13), RangeError);
  assert.deepEqual(valid, validBefore);
});

test('every table entry equals a fresh two-plane rerender of its quantized phase', () => {
  const project = starterProject();
  const phase = initialPhase(project.size, project.seed);
  const continuous = errors(phase, project.size, project.targets, project.distances);
  const report = phaseQuantizationCurve(phase, project.size, project.targets, project.distances);
  assert.equal(continuous.length, 2);
  assert.deepEqual(report.continuous, continuous);
  assert.equal(report.levels.length, 8);
  for (const entry of report.levels) {
    assert.equal(entry.levels, 2 ** entry.bits);
    assert.equal(entry.errors.length, 2);
    const freshErrors = errors(quantizePhase(phase, entry.bits), project.size, project.targets, project.distances);
    assert.deepEqual(entry.errors, freshErrors);
  }
  report.levels[0].errors[0] = -1;
  assert.ok(phaseQuantizationCurve(phase, project.size, project.targets, project.distances).levels[0].errors[0] >= 0);
});
