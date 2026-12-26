import { errors, initialPhase, phaseField, propagate, targetAmplitude, validateProject } from './engine.mjs';
import { evaluatePhaseObjective } from './gradient.mjs';
import { quantizePhase } from './phasequant.mjs';

const maximumBacktracks = 28;
const maximumNeighborPlaneSamples = 67_108_864;

function loss(values) {
  return values[0] + values[1];
}

function refineAdjacentLevels(phase, currentEvaluation, project, bits) {
  const count = phase.length;
  const proposalCount = Math.min(count, Math.floor(maximumNeighborPlaneSamples / (4 * count)));
  const levelCount = 2 ** bits;
  const phaseStep = 2 * Math.PI / levelCount;
  const candidatePhase = Float64Array.from(phase);
  const input = phaseField(candidatePhase);
  const planes = project.distances.map((distance, index) => ({
    field: propagate(input, project.size, distance),
    kernel: null,
    amplitude: targetAmplitude(project.targets[index])
  }));
  const impulse = { real: new Float64Array(count), imaginary: new Float64Array(count) };
  impulse.real[0] = 1;
  for (let index = 0; index < planes.length; index += 1) {
    planes[index].kernel = propagate(impulse, project.size, project.distances[index]);
  }
  const planeErrors = planes.map(({ field, amplitude }) => {
    let total = 0;
    for (let index = 0; index < count; index += 1) {
      total += (Math.hypot(field.real[index], field.imaginary[index]) - amplitude[index]) ** 2;
    }
    return total / count;
  });
  const startingLoss = loss(currentEvaluation.errors);
  const proposalRows = Math.floor(Math.sqrt(proposalCount));
  const proposalColumns = Math.ceil(proposalCount / proposalRows);

  for (let proposal = 0; proposal < proposalCount; proposal += 1) {
    const proposalY = Math.floor(proposal / proposalColumns);
    const proposalX = proposal % proposalColumns;
    const sourceY = Math.floor(proposalY * project.size / proposalRows);
    const sourceX = Math.floor(proposalX * project.size / proposalColumns);
    const sourceIndex = sourceY * project.size + sourceX;
    const currentLevel = Math.round((candidatePhase[sourceIndex] + Math.PI) / phaseStep) % levelCount;
    let best = null;
    for (const direction of [-1, 1]) {
      const nextLevel = (currentLevel + direction + levelCount) % levelCount;
      const nextAngle = -Math.PI + nextLevel * phaseStep;
      const deltaReal = Math.cos(nextAngle) - Math.cos(candidatePhase[sourceIndex]);
      const deltaImaginary = Math.sin(nextAngle) - Math.sin(candidatePhase[sourceIndex]);
      const deltas = [];
      for (const { field, kernel, amplitude } of planes) {
        let total = 0;
        for (let outputY = 0; outputY < project.size; outputY += 1) {
          const kernelY = (outputY - sourceY + project.size) % project.size;
          for (let outputX = 0; outputX < project.size; outputX += 1) {
            const outputIndex = outputY * project.size + outputX;
            const kernelIndex = kernelY * project.size + (outputX - sourceX + project.size) % project.size;
            const real = field.real[outputIndex];
            const imaginary = field.imaginary[outputIndex];
            const nextReal = real + deltaReal * kernel.real[kernelIndex] - deltaImaginary * kernel.imaginary[kernelIndex];
            const nextImaginary = imaginary + deltaReal * kernel.imaginary[kernelIndex] + deltaImaginary * kernel.real[kernelIndex];
            const before = Math.hypot(real, imaginary) - amplitude[outputIndex];
            const after = Math.hypot(nextReal, nextImaginary) - amplitude[outputIndex];
            total += after * after - before * before;
          }
        }
        deltas.push(total / count);
      }
      const candidateLoss = loss(deltas);
      if (candidateLoss < -1e-14 && (!best || candidateLoss < best.loss)) {
        best = { nextAngle, deltaReal, deltaImaginary, deltas, loss: candidateLoss };
      }
    }
    if (!best) continue;
    for (let planeIndex = 0; planeIndex < planes.length; planeIndex += 1) {
      const { field, kernel } = planes[planeIndex];
      for (let outputY = 0; outputY < project.size; outputY += 1) {
        const kernelY = (outputY - sourceY + project.size) % project.size;
        for (let outputX = 0; outputX < project.size; outputX += 1) {
          const outputIndex = outputY * project.size + outputX;
          const kernelIndex = kernelY * project.size + (outputX - sourceX + project.size) % project.size;
          field.real[outputIndex] += best.deltaReal * kernel.real[kernelIndex] - best.deltaImaginary * kernel.imaginary[kernelIndex];
          field.imaginary[outputIndex] += best.deltaReal * kernel.imaginary[kernelIndex] + best.deltaImaginary * kernel.real[kernelIndex];
        }
      }
      planeErrors[planeIndex] += best.deltas[planeIndex];
    }
    candidatePhase[sourceIndex] = best.nextAngle;
  }

  const evaluation = evaluatePhaseObjective(candidatePhase, project.size, project.targets, project.distances);
  if (loss(evaluation.errors) >= startingLoss - 1e-14) {
    return { phase: Float64Array.from(phase), evaluation: currentEvaluation };
  }
  return { phase: candidatePhase, evaluation };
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
  let neighborPassUsed = false;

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
        if (!accepted && !neighborPassUsed) {
          neighborPassUsed = true;
          const refined = refineAdjacentLevels(phase, evaluation, project, bits);
          if (loss(refined.evaluation.errors) < currentLoss - 1e-14) {
            phase = refined.phase;
            evaluation = refined.evaluation;
            accepted = true;
            if (loss(evaluation.errors) < loss(bestErrors)) {
              bestPhase = Float64Array.from(phase);
              bestErrors = [...evaluation.errors];
              bestIteration = iteration;
            }
          }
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
