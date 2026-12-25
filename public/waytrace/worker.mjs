import manifest from './data.json' with { type: 'json' };
import { parseWaytrace } from './pbf.mjs';

self.addEventListener('message', async ({ data }) => {
  if (data?.type !== 'LOAD_WAY') return;
  try {
    self.postMessage({ stage: '读取归档的 Bremen PBF；不请求地图瓦片。' });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    let bytes;
    try {
      const response = await fetch(new URL(manifest.sourceFile, import.meta.url), { signal: controller.signal });
      if (!response.ok) throw new Error('PBF 读取失败：HTTP ' + response.status);
      bytes = await response.arrayBuffer();
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error('PBF 读取超时；未显示任何解码结果。请检查浏览器是否拦截了大文件。');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
      .map(value => value.toString(16).padStart(2, '0')).join('');
    if (bytes.byteLength !== manifest.bytes || digest !== manifest.sha256) throw new Error('PBF 长度或 SHA-256 不符，未显示任何解码结果。');
    self.postMessage({ stage: '原始字节已核验；正在解压 Blob 并累加节点和引用。' });
    const result = await parseWaytrace(bytes, BigInt(manifest.wayId));
    self.postMessage({ result, sourceCheck: { ...manifest, verified: true, bytes: bytes.byteLength, sha256: digest } });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'PBF 解码失败。' });
  }
});
