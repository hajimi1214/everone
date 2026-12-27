import { analyzeRows, parseCsv } from './engine.mjs';
import { analyzeRadiusStability } from './stability.mjs';
import { analyzeMembershipRegion } from './region.mjs';

let loadedRows = null;

self.onmessage = event => {
  try {
    if (event.data.type === 'load') {
      const rows = parseCsv(event.data.text, event.data.manifest);
      loadedRows = rows;
      self.postMessage({ type: 'loaded', rowCount: rows.length, rows });
      return;
    }
    if (event.data.type === 'analyze') self.postMessage({ type: 'result', result: analyzeRows(loadedRows, event.data.options) });
    if (event.data.type === 'stability') self.postMessage({ type: 'stability-result', result: analyzeRadiusStability(loadedRows, event.data.sourceRowId, event.data.options) });
    if (event.data.type === 'region') self.postMessage({ type: 'region-result', result: analyzeMembershipRegion(loadedRows, event.data.sourceRowId, event.data.options) });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
