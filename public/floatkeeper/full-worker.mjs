import {parseWholeWif, replaceTreadling} from './whole-wif.mjs';
import {scanWholeDraft, compareWholeDraft} from './whole-analysis.mjs';
import {suggestTreadlingRepair} from './whole-repair.mjs';

const drawdown = ({columns, rows, cells}) => ({columns, rows, cells});

self.addEventListener('message', ({data}) => {
  try {
    if (!['load', 'analyze', 'repair'].includes(data.type)) throw new RangeError('未知的全稿操作。');
    const model = parseWholeWif(data.source);
    const limit = data.limit ?? 3;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) throw new RangeError('浮长须为 1–64 格。');
    const analysis = scanWholeDraft(drawdown(model), limit);
    if (data.type !== 'repair') {
      self.postMessage({id: data.id, model, analysis});
      return;
    }
    const result = suggestTreadlingRepair(model, limit, {startPick: data.startPick,
      endPick: data.endPick, maxChanges: data.maxChanges ?? 8});
    if (result.status === 'liftplan-only') {
      self.postMessage({id: data.id, model, analysis, candidate: result});
      return;
    }
    const source = result.changes.length ? replaceTreadling(data.source, result.treadling) : data.source;
    const candidateModel = parseWholeWif(source);
    if (candidateModel.columns !== model.columns || candidateModel.rows !== model.rows
      || candidateModel.cells.some((value, index) => value !== result.cells[index])) {
      throw new Error('候选 WIF 重放与计算结果不一致，保留原稿。');
    }
    const comparison = compareWholeDraft(drawdown(model), drawdown(candidateModel), limit, {includeChangedRows: true});
    self.postMessage({id: data.id, model, analysis, candidate: {model: candidateModel,
      analysis: comparison.after, comparison, source, changes: result.changes,
      beforePenalty: result.beforePenalty, afterPenalty: result.afterPenalty, status: result.status}});
  } catch (error) {
    self.postMessage({id: data.id, error: error.message});
  }
});
