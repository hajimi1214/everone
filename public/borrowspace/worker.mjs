import { analyzeSpace } from './engine.mjs';

self.onmessage = ({ data }) => {
  const { generation, scene, diameter } = data ?? {};
  if (!Number.isSafeInteger(generation)) return;
  try {
    const result = analyzeSpace(scene, { diameter, cellSize: 0.1 });
    self.postMessage({ generation, ok: true, result });
  } catch (error) {
    self.postMessage({ generation, ok: false, error: {
      code: error.code ?? 'ANALYSIS_ERROR', message: error.message, issues: error.issues ?? []
    } });
  }
};
