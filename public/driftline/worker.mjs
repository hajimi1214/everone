import manifest from './data.json' with { type: 'json' };
import { analyzeProfile, compareProfileSummaries } from './engine.mjs';
import { parseNetCDF3 } from './netcdf3.mjs';

function hex(bytes) { return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join(''); }

self.addEventListener('message', async ({ data }) => {
  if (data?.type !== 'LOAD_PROFILES') return;
  try {
    const profiles = [];
    const sourceChecks = [];
    for (const descriptor of manifest.profiles) {
      const response = await fetch(new URL('./data/' + descriptor.file, import.meta.url));
      if (!response.ok) throw new Error('profile ' + descriptor.cycle + ' failed to load (HTTP ' + response.status + ').');
      const buffer = await response.arrayBuffer();
      const digest = hex(await crypto.subtle.digest('SHA-256', buffer));
      if (buffer.byteLength !== descriptor.bytes || digest !== descriptor.sha256) throw new Error('profile ' + descriptor.cycle + ' byte length or SHA-256 differs from its archive record.');
      const parsed = parseNetCDF3(buffer);
      const profile = analyzeProfile(parsed, descriptor.cycle);
      profiles.push(profile);
      sourceChecks.push({ cycle: descriptor.cycle, verified: true, bytes: buffer.byteLength, sha256: digest });
    }
    self.postMessage({ id: data.id, result: { profiles, summaries: compareProfileSummaries(profiles), sourceChecks, filter: manifest.profileRule } });
  } catch (error) {
    self.postMessage({ id: data.id, error: error instanceof Error ? error.message : 'Unable to verify and examine the archived Argo profiles.' });
  }
});
