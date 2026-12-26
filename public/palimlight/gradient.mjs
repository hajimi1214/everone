import { errors, initialPhase, phaseField, propagate, targetAmplitude, validateProject } from './engine.mjs';

const armijoConstant = 1e-4;
const maximumBacktracks = 24;
const minimumGradientSquared = 1e-30;

function validateEvaluationInput(phase, size, targets, distances) {
  if (!Number.isInteger(size) || size < 4 || size > 128 || (size & (size - 1)) !== 0) {
    throw new RangeError('Grid size must be a power of two between 4 and 128.');
  }
  const count = size * size;
  if (!phase || phase.length !== count) throw new RangeError('Phase dimensions do not match the grid.');
  if (!Array.isArray(targets) || targets.length !== 2 || !Array.isArray(distances) || distances.length !== 2) {
    throw new TypeError('Two target arrays and two propagation distances are required.');
  }
  const amplitudes = targets.map((target, index) => {
    if (!target || target.length !== count) throw new RangeError(`Target ${index} dimensions do not match the grid.`);
    const distance = distances[index];
    if (typeof distance !== 'number' || !Number.isFinite(distance) || distance < 8 || distance > 200) {
      throw new RangeError(`Propagation distance ${index} must be between 8 and 200.`);
    }
    return targetAmplitude(target);
  });
  return amplitudes;
}

export function evaluatePhaseObjective(phase, size, targets, distances) {
  const amplitudes = validateEvaluationInput(phase, size, targets, distances);
  const input = phaseField(phase);
  const errorsByPlane = [];
  const adjointReal = new Float64Array(phase.length);
  const adjointImaginary = new Float64Array(phase.length);
  for (let plane = 0; plane < 2; plane += 1) {
    const field = propagate(input, size, distances[plane]);
    const residualReal = new Float64Array(phase.length);
    const residualImaginary = new Float64Array(phase.length);
    let planeError = 0;
    for (let index = 0; index < phase.length; index += 1) {
      const magnitude = Math.hypot(field.real[index], field.imaginary[index]);
      if (magnitude === 0) throw new RangeError('The amplitude objective has no exact phase gradient at a zero output pixel.');
      const difference = magnitude - amplitudes[plane][index];
      const radialResidual = difference / magnitude;
      residualReal[index] = radialResidual * field.real[index];
      residualImaginary[index] = radialResidual * field.imaginary[index];
      planeError += difference * difference;
    }
    errorsByPlane.push(planeError / phase.length);
    const returned = propagate({ real: residualReal, imaginary: residualImaginary }, size, -distances[plane]);
    for (let index = 0; index < phase.length; index += 1) {
      adjointReal[index] += returned.real[index];
      adjointImaginary[index] += returned.imaginary[index];
    }
  }
  const gradient = Float64Array.from(phase, (angle, index) => 2 / phase.length
    * (input.real[index] * adjointImaginary[index] - input.imaginary[index] * adjointReal[index]));
  return { errors: errorsByPlane, gradient };
}

function loss(errorsByPlane) {
  return errorsByPlane[0] + errorsByPlane[1];
}

function wrapPhase(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function createGradientSolver(input) {
  const project = validateProject(input);
  let phase = project.phase === null ? initialPhase(project.size, project.seed) : Float64Array.from(project.phase);
  let evaluation = evaluatePhaseObjective(phase, project.size, project.targets, project.distances);
  const initialErrors = [...evaluation.errors];
  let bestErrors = [...evaluation.errors];
  let bestPhase = Float64Array.from(phase);
  let iteration = 0;
  let bestIteration = 0;
  let lineSearchHint = project.size * project.size;
  let converged = false;

  return {
    advance(count = 1) {
      if (!Number.isInteger(count) || count < 1 || count > 500) throw new RangeError('Iteration count must be between 1 and 500.');
      for (let step = 0; step < count && iteration < project.iterations; step += 1) {
        iteration += 1;
        if (converged) continue;
        let gradientSquared = 0;
        for (const value of evaluation.gradient) gradientSquared += value * value;
        if (gradientSquared <= minimumGradientSquared) {
          converged = true;
          continue;
        }
        const currentLoss = loss(evaluation.errors);
        let trialStep = lineSearchHint;
        let accepted = false;
        for (let backtrack = 0; backtrack < maximumBacktracks; backtrack += 1) {
          const candidate = Float64Array.from(phase, (angle, index) => wrapPhase(angle - trialStep * evaluation.gradient[index]));
          const candidateErrors = errors(candidate, project.size, project.targets, project.distances);
          const candidateLoss = loss(candidateErrors);
          if (candidateLoss <= currentLoss - armijoConstant * trialStep * gradientSquared) {
            phase = candidate;
            evaluation = { errors: candidateErrors,
              gradient: evaluatePhaseObjective(candidate, project.size, project.targets, project.distances).gradient };
            lineSearchHint = Math.min(project.size * project.size, trialStep * 2);
            accepted = true;
            if (candidateLoss < loss(bestErrors)) {
              bestPhase = Float64Array.from(candidate);
              bestErrors = [...candidateErrors];
              bestIteration = iteration;
            }
            break;
          }
          trialStep *= 0.5;
        }
        if (!accepted) converged = true;
      }
    },
    snapshot() {
      return { phase: Float64Array.from(bestPhase), iteration, bestIteration,
        errors: [...bestErrors], initialErrors: [...initialErrors] };
    }
  };
}
