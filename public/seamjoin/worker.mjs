import { analyzeJoin, findRefinements } from './engine.mjs';

self.addEventListener('message', ({ data }) => {
  const { id, left, right, settings, candidates } = data;
  try {
    const analysis = analyzeJoin(left, right, settings);
    const refinements = findRefinements(left, right, settings, candidates);
    self.postMessage({ id, result: { analysis, refinements } });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
});
