import { createSolver, validateProject } from './engine.mjs';

self.addEventListener('message', event => {
  const { id } = event.data;
  try {
    const project = validateProject(event.data.project);
    const solver = createSolver(project);
    while (true) {
      solver.advance(Math.min(10, project.iterations));
      const state = solver.snapshot();
      const complete = state.iteration >= project.iterations;
      self.postMessage({ id, type: complete ? 'complete' : 'progress', ...state });
      if (complete) break;
    }
  } catch (error) {
    self.postMessage({ id, type: 'error', error: error.message });
  }
});
