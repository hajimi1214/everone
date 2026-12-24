import { solveProbes } from './engine.mjs';

self.addEventListener('message', ({ data }) => {
  try { self.postMessage({ id: data.id, result: solveProbes(data.model) }); }
  catch (error) { self.postMessage({ id: data.id, error: error.message }); }
});
