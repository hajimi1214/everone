import assert from 'node:assert/strict';
import test from 'node:test';
import { errors, initialPhase, starterProject } from '../public/palimlight/engine.mjs';
import { createGradientSolver, evaluatePhaseObjective } from '../public/palimlight/gradient.mjs';

function loss(phase, size, targets, distances) {
  return errors(phase, size, targets, distances).reduce((total, value) => total + value, 0);
}

function norm(values) {
  return Math.sqrt(values.reduce((total, value) => total + value * value, 0));
}

test('the exact sum-of-residuals gradient matches a central directional difference on an 8×8 grid', () => {
  const size = 8;
  const phase = initialPhase(size, 137);
  const targets = [
    Array.from({ length: size * size }, (_, index) => 0.5 + 0.5 * Math.sin(index * 0.73)),
    Array.from({ length: size * size }, (_, index) => 0.5 + 0.5 * Math.cos(index * 0.41))
  ];
  const distances = [45, 125];
  const evaluated = evaluatePhaseObjective(phase, size, targets, distances);
  const direction = Float64Array.from(phase, (_, index) => Math.sin(index * 1.71 + 0.29));
  const length = norm(direction);
  for (let index = 0; index < direction.length; index += 1) direction[index] /= length;
  const analytic = evaluated.gradient.reduce((total, value, index) => total + value * direction[index], 0);
  const stepSize = 1e-5;
  const positive = Float64Array.from(phase, (value, index) => value + stepSize * direction[index]);
  const negative = Float64Array.from(phase, (value, index) => value - stepSize * direction[index]);
  const finiteDifference = (loss(positive, size, targets, distances) - loss(negative, size, targets, distances)) / (2 * stepSize);
  assert.deepEqual(evaluated.errors, errors(phase, size, targets, distances));
  assert.ok(Math.abs(analytic - finiteDifference) < 1e-9, `${analytic} != ${finiteDifference}`);
  assert.ok(Math.abs(evaluated.gradient.reduce((total, value) => total + value, 0)) < 1e-12);
});

test('the fixed 64×64 example descends from its seeded phase and retains the best state', () => {
  const project = starterProject();
  const solver = createGradientSolver(project);
  const initial = solver.snapshot();
  assert.deepEqual(initial.errors, initialErrorsFromOracle(initial.phase, project));
  assert.equal(initial.bestIteration, 0);
  solver.advance(20);
  const result = solver.snapshot();
  assert.equal(result.iteration, 20);
  assert.ok(result.bestIteration > 0);
  assert.ok(result.errors[0] + result.errors[1] < initial.errors[0] + initial.errors[1] - 1e-3);
  assert.ok(result.errors[0] + result.errors[1] <= initial.errors[0] + initial.errors[1]);
  assert.deepEqual(result.errors, errors(result.phase, project.size, project.targets, project.distances));
  solver.advance(500);
  assert.equal(solver.snapshot().iteration, project.iterations);
});

test('advance budgets, best-loss monotonicity and snapshots match the existing worker API', () => {
  const project = starterProject();
  project.iterations = 10;
  const solver = createGradientSolver(project);
  const losses = [solver.snapshot().errors.reduce((total, value) => total + value, 0)];
  solver.advance(3);
  losses.push(solver.snapshot().errors.reduce((total, value) => total + value, 0));
  solver.advance();
  losses.push(solver.snapshot().errors.reduce((total, value) => total + value, 0));
  solver.advance(500);
  losses.push(solver.snapshot().errors.reduce((total, value) => total + value, 0));
  assert.deepEqual(solver.snapshot().errors, errors(solver.snapshot().phase, project.size, project.targets, project.distances));
  assert.equal(solver.snapshot().iteration, 10);
  assert.ok(solver.snapshot().bestIteration <= solver.snapshot().iteration);
  for (let index = 1; index < losses.length; index += 1) assert.ok(losses[index] <= losses[index - 1]);
  assert.throws(() => solver.advance(0));
  assert.throws(() => solver.advance(501));
  const before = solver.snapshot();
  before.phase.fill(0);
  before.errors[0] = -1;
  assert.notDeepEqual(solver.snapshot().phase, before.phase);
  assert.ok(solver.snapshot().errors[0] >= 0);
});

test('the project is validated and detached before optimization starts', () => {
  const project = starterProject();
  const expected = initialErrorsFromOracle(initialPhase(project.size, project.seed), project);
  const solver = createGradientSolver(project);
  project.targets[0].fill(0.4);
  project.targets[1].fill(0.1);
  project.phase = Array(project.size * project.size).fill(0);
  assert.deepEqual(solver.snapshot().initialErrors, expected);
  solver.advance(2);
  assert.deepEqual(solver.snapshot().errors, errors(solver.snapshot().phase, project.size,
    starterProject().targets, starterProject().distances));
});

function initialErrorsFromOracle(phase, project) {
  return errors(phase, project.size, project.targets, project.distances);
}
