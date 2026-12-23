import { analyzeCase, findLockWitness } from './engine.mjs';

self.addEventListener('message', (event) => {
  try {
    const analysis = analyzeCase(event.data);
    const witness = analysis.unique ? findLockWitness(event.data) : null;
    self.postMessage({ ok: true, analysis, witness });
  } catch (error) {
    self.postMessage({ ok: false, error: error.message });
  }
});
