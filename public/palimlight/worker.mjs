import { createSolver, validateProject } from './engine.mjs';
import { createGradientSolver } from './gradient.mjs';
import { createQuantizedSolver } from './quantized-solver.mjs';

self.addEventListener('message', event => {
  const { id } = event.data;
  try {
    const project = validateProject(event.data.project);
    const method = event.data.method ?? 'projection';
    if (!['projection', 'gradient', 'quantized'].includes(method)) throw new Error('未知的相位搜索方式。');
    const solver = method === 'gradient' ? createGradientSolver(project)
      : method === 'quantized' ? createQuantizedSolver(project, event.data.bits) : createSolver(project);
    while (true) {
      solver.advance(Math.min(10, project.iterations));
      const state = solver.snapshot();
      const complete = state.iteration >= project.iterations;
      self.postMessage({ id, method, type: complete ? 'complete' : 'progress', ...state });
      if (complete) break;
    }
  } catch (error) {
    self.postMessage({ id, type: 'error', error: error.message });
  }
});
