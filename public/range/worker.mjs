import { compareRanges } from './engine.mjs';

self.addEventListener('message', ({ data }) => {
  try {
    self.postMessage({ id: data.id, result: compareRanges(data.snapshot, data.records) });
  } catch (error) {
    self.postMessage({ id: data.id, error: error instanceof Error ? error.message : '无法完成区间分析。' });
  }
});
