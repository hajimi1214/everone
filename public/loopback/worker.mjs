import manifest from './data.json' with { type: 'json' };
import { loadLoopbackArchives } from './engine.mjs';

self.addEventListener('message', async ({ data }) => {
  if (data?.type !== 'LOAD_LOOPBACK') return;
  try {
    const baseUrl = new URL('./', import.meta.url);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    let dischargeBytes;
    let heightBytes;
    try {
      const [discharge, height] = await Promise.all([fetch(new URL(manifest.discharge.sourceFile, baseUrl), { signal: controller.signal }), fetch(new URL(manifest.height.sourceFile, baseUrl), { signal: controller.signal })]);
      if (!discharge.ok || !height.ok) throw new Error('USGS 快照下载失败：' + discharge.status + ' / ' + height.status);
      [dischargeBytes, heightBytes] = await Promise.all([discharge.arrayBuffer(), height.arrayBuffer()]);
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error('USGS 快照读取超时；未显示任何分析结果。');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    const archive = await loadLoopbackArchives(dischargeBytes, heightBytes, manifest);
    self.postMessage({ archive, sourceCheck: { verified: true, discharge: { bytes: archive.discharge.bytes, sha256: archive.discharge.sha256 }, height: { bytes: archive.height.bytes, sha256: archive.height.sha256 } } });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'USGS 快照解析失败。' });
  }
});
