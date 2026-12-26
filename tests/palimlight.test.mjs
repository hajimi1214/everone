import assert from 'node:assert/strict';
import test from 'node:test';
import { BACKGROUND, createSolver, errors, fft2, initialPhase, phaseField, propagate, reconstruct,
  starterProject, targetAmplitude, validateProject } from '../public/palimlight/engine.mjs';

function close(actual, expected, tolerance = 2e-12) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
}

function directDft(field, size) {
  const real = new Float64Array(size * size);
  const imaginary = new Float64Array(size * size);
  for (let frequencyY = 0; frequencyY < size; frequencyY += 1) {
    for (let frequencyX = 0; frequencyX < size; frequencyX += 1) {
      const output = frequencyY * size + frequencyX;
      for (let row = 0; row < size; row += 1) for (let column = 0; column < size; column += 1) {
        const index = row * size + column;
        const angle = -2 * Math.PI * (frequencyX * column + frequencyY * row) / size;
        real[output] += field.real[index] * Math.cos(angle) - field.imaginary[index] * Math.sin(angle);
        imaginary[output] += field.real[index] * Math.sin(angle) + field.imaginary[index] * Math.cos(angle);
      }
    }
  }
  return { real, imaginary };
}

test('FFT agrees with an independent two-dimensional complex DFT and round-trips both components', () => {
  const size = 4;
  const input = { real: Float64Array.from({ length: 16 }, (_, index) => Math.sin(index * 0.7)),
    imaginary: Float64Array.from({ length: 16 }, (_, index) => Math.cos(index * 1.3)) };
  const independent = directDft(input, size);
  const result = fft2(input, size);
  const restored = fft2(result, size, true);
  for (const component of ['real', 'imaginary']) for (let index = 0; index < 16; index += 1) {
    close(result[component][index], independent[component][index]);
    close(restored[component][index], input[component][index]);
  }
});

test('sampled Fresnel propagation has the analytic plane-wave eigenvalue, inverse and group law', () => {
  const size = 8;
  const phase = Float64Array.from({ length: size * size }, (_, index) => {
    const column = index % size;
    const row = Math.floor(index / size);
    return 2 * Math.PI * (column - 2 * row) / size;
  });
  const input = phaseField(phase);
  const distance = 31.7;
  const output = propagate(input, size, distance);
  const turn = -Math.PI * distance * (1 + 4) / size ** 2;
  const inverse = propagate(output, size, -distance);
  const composed = propagate(output, size, 14);
  const direct = propagate(input, size, distance + 14);
  for (let index = 0; index < phase.length; index += 1) {
    close(output.real[index], Math.cos(phase[index] + turn));
    close(output.imaginary[index], Math.sin(phase[index] + turn));
    close(inverse.real[index], input.real[index]);
    close(inverse.imaginary[index], input.imaginary[index]);
    close(composed.real[index], direct.real[index]);
    close(composed.imaginary[index], direct.imaginary[index]);
  }
});

test('one phase-only screen preserves unit mean intensity at every tested distance, including zero', () => {
  const size = 64;
  const phase = initialPhase(size, 137);
  for (const distance of [0, 8, 45, 93.25, 125, 200]) {
    const intensity = reconstruct(phase, size, distance);
    const mean = intensity.reduce((sum, value) => sum + value, 0) / intensity.length;
    close(mean, 1, 5e-13);
    if (distance === 0) for (const value of intensity) close(value, 1);
  }
});

test('target amplitudes use the explicit background and fixed total energy, including an empty target', () => {
  const pixels = [0, 0.25, 0.5, 1];
  const amplitude = targetAmplitude(pixels);
  const total = 1.75 + 4 * BACKGROUND;
  amplitude.forEach((value, index) => close(value ** 2, (pixels[index] + BACKGROUND) * 4 / total));
  for (const value of targetAmplitude([0, 0, 0, 0])) close(value, 1);
  assert.throws(() => targetAmplitude([0, Number.NaN]));
  assert.throws(() => targetAmplitude([1.01, 0]));
});

test('the 100-step default reduces both residuals reproducibly and retains no claimed global optimum', () => {
  const project = starterProject();
  const first = createSolver(project);
  const second = createSolver(project);
  first.advance(100);
  second.advance(100);
  const result = first.snapshot();
  assert.equal(result.iteration, 100);
  assert.deepEqual(result, second.snapshot());
  assert.equal(Object.hasOwn(result, 'optimal'), false);
  result.errors.forEach((value, index) => assert.ok(value < result.initialErrors[index] * 0.2));
  assert.ok(result.bestIteration <= result.iteration);
  assert.ok(result.phase.every(value => Number.isFinite(value) && Math.abs(value) <= Math.PI));
  const independentErrors = errors(result.phase, project.size, project.targets, project.distances);
  result.errors.forEach((value, index) => close(value, independentErrors[index]));
  const originalPhase = result.phase[0];
  result.phase[0] += 1;
  close(first.snapshot().phase[0], originalPhase);
  first.advance(10);
  assert.equal(first.snapshot().iteration, 100);
});

test('same-distance targets share exactly one reconstruction and an exported phase resumes as a starting point', () => {
  const project = starterProject();
  project.distances = [45, 45];
  project.iterations = 20;
  const solver = createSolver(project);
  solver.advance(20);
  const result = solver.snapshot();
  const one = reconstruct(result.phase, project.size, project.distances[0]);
  const two = reconstruct(result.phase, project.size, project.distances[1]);
  assert.deepEqual(one, two);
  assert.ok(result.errors[0] + result.errors[1] > 0.01);
  project.phase = Array.from(result.phase);
  const resumed = createSolver(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(resumed.snapshot().initialErrors, result.errors);
  resumed.advance(20);
  const later = resumed.snapshot();
  assert.ok(later.errors[0] + later.errors[1] <= result.errors[0] + result.errors[1]);
});

test('whole-project validation is detached and rejects malformed late pixels, dimensions and phase values', () => {
  const project = starterProject();
  const clean = validateProject(project);
  clean.targets[0][0] = 0.4;
  clean.distances[0] = 77;
  assert.equal(project.targets[0][0], 0);
  assert.equal(project.distances[0], 45);
  const invalid = [];
  const late = structuredClone(project); late.targets[1][4095] = Infinity; invalid.push(late);
  const sparse = structuredClone(project); delete sparse.targets[1][4095]; invalid.push(sparse);
  const missingPlane = structuredClone(project); delete missingPlane.targets[1]; invalid.push(missingPlane);
  const badPhase = structuredClone(project); badPhase.phase = new Array(4096).fill(Math.PI + 0.01); invalid.push(badPhase);
  invalid.push({ ...project, size: 128 }, { ...project, seed: 0 }, { ...project, iterations: 501 },
    { ...project, distances: [45, 201] }, { ...project, phase: undefined });
  for (const input of invalid) assert.throws(() => validateProject(input));
  assert.throws(() => fft2({ real: [], imaginary: [] }, 3));
  assert.throws(() => reconstruct([0], 64, 45));
  assert.throws(() => propagate(phaseField(initialPhase(4)), 4, Infinity));
});
