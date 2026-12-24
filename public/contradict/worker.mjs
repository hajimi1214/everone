import { solveConstraints } from './engine.mjs';

self.addEventListener('message', ({ data }) => {
  try { self.postMessage({ id: data.id, result: solveConstraints(data.model) }); }
  catch (error) { self.postMessage({ id: data.id, error: error.message }); }
});
