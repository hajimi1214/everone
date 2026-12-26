import { errors, initialPhase, validateProject } from './engine.mjs';
import { evaluatePhaseObjective } from './gradient.mjs';
import { quantizePhase } from './phasequant.mjs';

const maximumBacktracks = 28;

function loss(values) {
  return values[0] + values[1];
}

export function createQuantizedSolver(input, bits) {
  const project = validateProject(input);
  if (!Number.isInteger(bits) || bits < 1 || bits > 8) throw new RangeError('有限相位搜索须为 1–8 bit。');
  let phase = quantizePhase(project.phase ?? initialPhase(project.size, project.seed), bits);
  let evaluation = evaluatePhaseObjective(phase, project.size, project.targets, project.distances);
  const initialErrors = [...evaluation.errors];
  let bestPhase = Float64Array.from(phase);
  let bestErrors = [...evaluation.errors];
  let iteration = 0;
  let bestIteration = 0;
  let lineSearchHint = project.size * project.size;
  let converged = false;

  return {
    advance(count = 1) {
      if (!Number.isInteger(count) || count < 1 || count > 500) throw new RangeError('迭代次数须为 1–500 的整数。');
      for (let step = 0; step < count && iteration < project.iterations; step += 1) {
        iteration += 1;
        if (converged) continue;
        let trialStep = lineSearchHint;
        let accepted = false;
        const currentLoss = loss(evaluation.errors);
        for (let attempt = 0; attempt < maximumBacktracks; attempt += 1) {
          const candidate = quantizePhase(Float64Array.from(phase, (angle, index) =>
            angle - trialStep * evaluation.gradient[index]), bits);
          let changed = false;
          for (let index = 0; index < phase.length; index += 1) {
            if (candidate[index] !== phase[index]) { changed = true; break; }
          }
          if (!changed) {
            trialStep *= 2;
            continue;
          }
          const nextErrors = errors(candidate, project.size, project.targets, project.distances);
          if (loss(nextErrors) < currentLoss - 1e-14) {
            phase = candidate;
            evaluation = { errors: nextErrors, gradient: evaluatePhaseObjective(phase,
              project.size, project.targets, project.distances).gradient };
            lineSearchHint = Math.min(project.size * project.size, trialStep * 1.5);
            accepted = true;
            if (loss(nextErrors) < loss(bestErrors)) {
              bestPhase = Float64Array.from(phase);
              bestErrors = [...nextErrors];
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
