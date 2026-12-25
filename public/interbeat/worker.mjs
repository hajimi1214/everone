import manifest from './data.json' with { type: 'json' };
import { analyzeRecord } from './engine.mjs';

async function readVerified(descriptor, baseUrl) {
  const response = await fetch(new URL(descriptor.file, baseUrl));
  if (!response.ok) throw new Error('Interbeat 档案读取失败：' + response.status);
  const bytes = await response.arrayBuffer();
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  if (bytes.byteLength !== descriptor.bytes || digest !== descriptor.sha256) throw new Error('Interbeat 档案长度或 SHA-256 不符；未显示分析结果。');
  return { bytes, sha256: digest };
}

self.addEventListener('message', async ({ data }) => {
  if (data?.type !== 'LOAD_INTERBEAT') return;
  try {
    const baseUrl = new URL('./', import.meta.url);
    const [header, signal, annotations] = await Promise.all([
      readVerified(manifest.files.header, baseUrl),
      readVerified(manifest.files.signal, baseUrl),
      readVerified(manifest.files.annotations, baseUrl)
    ]);
    const result = analyzeRecord(new TextDecoder('utf-8', { fatal: true }).decode(header.bytes), signal.bytes, annotations.bytes);
    const sourceCheck = {
      verified: true,
      dataset: manifest.dataset,
      version: manifest.version,
      recordId: manifest.recordId,
      sourcePage: manifest.sourcePage,
      sourceRoot: manifest.sourceRoot,
      files: {
        header: { ...manifest.files.header, sha256: header.sha256 },
        signal: { ...manifest.files.signal, sha256: signal.sha256 },
        annotations: { ...manifest.files.annotations, sha256: annotations.sha256 }
      },
      analysis: manifest.analysis,
      accessedAt: manifest.accessedAt,
      attribution: manifest.attribution,
      license: manifest.license,
      licenseUrl: manifest.licenseUrl,
      licenseTextUrl: manifest.licenseTextUrl,
      producedWorkNotice: manifest.producedWorkNotice,
      citations: manifest.citations,
      headerDerivation: manifest.headerDerivation,
      scope: manifest.scope
    };
    self.postMessage({ result, sourceCheck });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Interbeat 档案解析失败。' });
  }
});
