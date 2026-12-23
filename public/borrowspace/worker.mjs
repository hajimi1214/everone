import { analyzeSpace } from './engine.mjs';
import { rearrangeSpace } from './rearrange.mjs';
import { analyzeEdgeUncertainty } from './robustness.mjs';

self.onmessage = ({ data }) => {
  const { generation, scene, diameter, operation, analysis, edgeTolerance } = data ?? {};
  if (!Number.isSafeInteger(generation)) return;
  try {
    const result = operation === 'robustness'
      ? analyzeEdgeUncertainty(scene, { diameter, cellSize: 0.1, edgeTolerance, analysis })
      : operation === 'rearrange'
        ? rearrangeSpace(scene, { diameter, cellSize: 0.1, analysis })
        : analyzeSpace(scene, { diameter, cellSize: 0.1 });
    self.postMessage({ generation, operation: operation ?? 'analyze', ok: true, result });
  } catch (error) {
    self.postMessage({ generation, operation: operation ?? 'analyze', ok: false, error: {
      code: error.code ?? 'ANALYSIS_ERROR', message: error.message, issues: error.issues ?? []
    } });
  }
};
