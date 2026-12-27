import manifest from './data.json' with { type: 'json' };
import { parseSpectralSources, solveSpectra } from './spectra.mjs';

let model = null;

async function verifiedText(file, bytes, expectedHash) {
  const response = await fetch('./' + file);
  if (!response.ok) throw new Error('无法读取本地 CIE 数据：' + file);
  const buffer = await response.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  if (buffer.byteLength !== bytes || hash !== expectedHash) throw new Error('CIE 档案字节不匹配：' + file);
  return new TextDecoder().decode(buffer);
}

self.addEventListener('message', async event => {
  const { type, requestId, options } = event.data;
  try {
    if (type === 'init') {
      const entries = await Promise.all(manifest.sources.map(async source => {
        const [text, metadata] = await Promise.all([verifiedText(source.file, source.bytes, source.sha256), verifiedText(source.metadataFile, source.metadataBytes, source.metadataSha256)]);
        const rights = JSON.parse(metadata).rightsList;
        if (!Array.isArray(rights) || !rights.some(right => right.rightsIdentifier === 'CC BY-SA 4.0')) throw new Error('未读到逐项 CC BY-SA 4.0 权利声明。');
        return [source.id, text];
      }));
      model = parseSpectralSources(Object.fromEntries(entries));
      self.postMessage({ type: 'ready', requestId, model });
    } else if (type === 'solve') {
      if (!model) throw new Error('档案尚未核对。');
      const solution = solveSpectra(model, options);
      self.postMessage({ type: 'result', requestId, solution });
    }
  } catch (error) {
    self.postMessage({ type: 'error', requestId, message: error.message });
  }
});
