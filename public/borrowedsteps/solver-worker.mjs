import { LEVELS } from './levels.mjs';
import { solve } from './engine.mjs';

self.onmessage = ({ data }) => {
  try {
    const level = LEVELS.find((candidate) => candidate.id === data.levelId);
    if (!level) throw new Error('关卡不存在。');
    self.postMessage({ revision: data.revision, ...solve(level, data.state) });
  } catch {
    self.postMessage({ revision: data?.revision, status: 'budget', moves: [], visited: 0 });
  }
};
