import { solvePairing } from './engine.mjs';

self.addEventListener('message', ({ data }) => {
  try { self.postMessage({ id: data.id, result: solvePairing(data.model) }); }
  catch (error) { self.postMessage({ id: data.id, error: error.message }); }
});
