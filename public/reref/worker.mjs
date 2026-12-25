import manifest from './data.json' with { type: 'json' };
import { parseReref } from './edf.mjs';

self.addEventListener('message', async ({ data }) => {
  if (data?.type !== 'LOAD_EEG') return;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);
    let bytes;
    try {
      const response = await fetch(new URL(manifest.sourceFile, import.meta.url), { signal: controller.signal });
      if (!response.ok) throw new Error('EDF 读取失败：HTTP ' + response.status);
      bytes = await response.arrayBuffer();
    } finally {
      clearTimeout(timeout);
    }
    const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
    if (bytes.byteLength !== manifest.bytes || digest !== manifest.sha256) throw new Error('EDF 原始字节与档案长度或 SHA-256 不符。');
    self.postMessage({ stage: '原始字节已核验；正在读取 EDF+ 通道与事件。' });
    const result = await parseReref(bytes);
    self.postMessage({ result, sourceCheck: { ...manifest, verified: true, sha256: digest } });
  } catch (error) {
    self.postMessage({ error: error?.name === 'AbortError' ? 'EDF 读取超过 60 秒，尚未显示结果。' : error instanceof Error ? error.message : '无法解码这份固定 EDF 档案。' });
  }
});
