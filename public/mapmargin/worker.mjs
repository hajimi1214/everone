import { extractSource, analyzeEdit } from './engine.mjs';

let source = null;
self.onmessage = event => {
  const message = event.data;
  try {
    if (message.type === 'load') { source = extractSource(message.annotation); self.postMessage({ type: 'loaded', source }); return; }
    if (message.type === 'analyze') self.postMessage({ type: 'result', requestId: message.requestId, result: analyzeEdit(source, message.options) });
  } catch (error) { self.postMessage({ type: 'error', requestId: message.requestId, message: error instanceof Error ? error.message : String(error) }); }
};
