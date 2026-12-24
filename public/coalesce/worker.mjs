import { analyzeAutomaton } from './engine.mjs';

self.addEventListener('message', ({ data }) => {
  try { self.postMessage({ id: data.id, result: analyzeAutomaton(data.model) }); }
  catch (error) { self.postMessage({ id: data.id, error: error.message }); }
});
