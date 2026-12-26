import assert from 'node:assert/strict';
import test from 'node:test';
import { errors, starterProject } from '../public/palimlight/engine.mjs';
import { createGradientSolver } from '../public/palimlight/gradient.mjs';
import { createQuantizedSolver } from '../public/palimlight/quantized-solver.mjs';

function loss(values) {
  return values[0] + values[1];
}

test('bounded codebook descent improves a post-quantized 8-bit phase while preserving every allowed level', () => {
  const project = starterProject();
  const continuous = createGradientSolver(project);
  continuous.advance(100);
  const gradientState = continuous.snapshot();
  const solver = createQuantizedSolver({ ...project, phase: Array.from(gradientState.phase) }, 8);
  const initial = solver.snapshot();
  assert.deepEqual(initial.errors, errors(initial.phase, project.size, project.targets, project.distances));
  solver.advance(100);
  const result = solver.snapshot();
  assert.ok(loss(result.errors) < loss(initial.errors) - 0.005);
  assert.deepEqual(result.errors, errors(result.phase, project.size, project.targets, project.distances));
  const levelCount = 2 ** 8;
  for (const value of result.phase) {
    const wrappedIndex = Math.round((value + Math.PI) * levelCount / (2 * Math.PI));
    assert.ok(Math.abs(value - (-Math.PI + wrappedIndex * 2 * Math.PI / levelCount)) < 1e-12);
  }
});

test('coarse codebook search escapes a projected-gradient stall with exact neighbor improvements', () => {
  const project = starterProject();
  const continuous = createGradientSolver(project);
  continuous.advance(100);
  const solver = createQuantizedSolver({ ...project, phase: Array.from(continuous.snapshot().phase) }, 4);
  const initial = solver.snapshot();
  solver.advance(100);
  const result = solver.snapshot();
  assert.ok(loss(initial.errors) - loss(result.errors) > 0.002);
  assert.deepEqual(result.errors, errors(result.phase, project.size, project.targets, project.distances));
  for (const value of result.phase) {
    const wrappedIndex = Math.round((value + Math.PI) * 16 / (2 * Math.PI)) % 16;
    assert.ok(Math.abs(value - (-Math.PI + wrappedIndex * 2 * Math.PI / 16)) < 1e-12);
  }
});

test('finite-level best loss is monotonic, resumable and independent from the source project', () => {
  const project = starterProject();
  project.iterations = 20;
  const targets = project.targets.map(target => [...target]);
  const distances = [...project.distances];
  const solver = createQuantizedSolver(project, 4);
  const initial = solver.snapshot();
  const firstInitialErrors = [...initial.errors];
  project.targets[0].fill(0);
  project.phase = Array(project.size * project.size).fill(0);
  let previousLoss = loss(initial.errors);
  for (let step = 0; step < project.iterations; step += 1) {
    solver.advance();
    const partial = solver.snapshot();
    assert.ok(loss(partial.errors) <= previousLoss);
    previousLoss = loss(partial.errors);
  }
  const result = solver.snapshot();
  assert.equal(result.iteration, project.iterations);
  assert.deepEqual(result.initialErrors, firstInitialErrors);
  assert.deepEqual(result.errors, errors(result.phase, project.size, targets, distances));
  assert.throws(() => solver.advance(0));
  initial.phase.fill(0);
  initial.errors[0] = -1;
  assert.notDeepEqual(solver.snapshot().phase, initial.phase);
  assert.ok(solver.snapshot().errors[0] >= 0);
});

test('unsupported finite-level budgets reject without mutating source input', () => {
  const project = starterProject();
  const targets = project.targets.map(target => [...target]);
  for (const bits of [0, 9, 1.5, NaN]) assert.throws(() => createQuantizedSolver(project, bits));
  assert.deepEqual(project.targets, targets);
});
