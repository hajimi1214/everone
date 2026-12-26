import { solveDraft } from './engine.mjs';

self.addEventListener('message', event => {
  try {
    const result = solveDraft(event.data.draft, { maxNodes: event.data.maxNodes,
      maxShafts: event.data.maxShafts, threading: event.data.threading ?? null,
      rowPatterns: event.data.rowPatterns ?? null, requireInterlaced: event.data.requireInterlaced ?? false });
    self.postMessage({ id: event.data.id, result });
  } catch (error) {
    self.postMessage({ id: event.data.id, error: error.message });
  }
});
