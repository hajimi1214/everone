const VERSION = '52f339178b94';
const SCOPE = new URL(self.registration.scope);
const CACHE_PREFIX = `commonshade-offline:${SCOPE.href}:`;
const CACHE_NAME = `${CACHE_PREFIX}${VERSION}`;
const ASSETS = [
  './',
  './favicon.svg',
  './app.mjs',
  './calendar-view.mjs',
  './distribution.mjs',
  './engine/analysis.mjs',
  './engine/availability-windows.mjs',
  './engine/calendar.mjs',
  './engine/floor.mjs',
  './engine/geometry.mjs',
  './engine/marginal.mjs',
  './engine/optimizer-sensitivity.mjs',
  './engine/phase.mjs',
  './engine/resolution.mjs',
  './engine/route.mjs',
  './engine/sensitivity.mjs',
  './engine/solar.mjs',
  './engine/temporal-sensitivity.mjs',
  './engine/timeline.mjs',
  './engine/windows.mjs',
  './engine/zone-pattern.mjs',
  './engine/zone-continuity.mjs',
  './floatkeeper/app.mjs',
  './floatkeeper/engine.mjs',
  './floatkeeper/export.mjs',
  './floatkeeper/index.html',
  './floatkeeper/loom.mjs',
  './floatkeeper/project.mjs',
  './floatkeeper/styles.css',
  './floatkeeper/worker.mjs',
  './floatkeeper/wif.mjs',
  './floatkeeper/full.html',
  './floatkeeper/motif-matches.mjs',
  './floatkeeper/sequence-repair.mjs',
  './floatkeeper/liftplan-sequence.mjs',
  './floatkeeper/iterative-repair.mjs',
  './floatkeeper/protected-regions.mjs',
  './floatkeeper/full-ui.css',
  './floatkeeper/full-ui.mjs',
  './floatkeeper/workspace.mjs',
  './floatkeeper/update-notice.mjs',
  './floatkeeper/full-worker.mjs',
  './floatkeeper/full-review.mjs',
  './floatkeeper/target-repair.mjs',
  './floatkeeper/target-trace.mjs',
  './floatkeeper/float-changes.mjs',
  './floatkeeper/adacad-preflight.mjs',
  './floatkeeper/handoff-review.mjs',
  './floatkeeper/handoff-record.mjs',
  './floatkeeper/handoff-package.mjs',
  './floatkeeper/full-package.mjs',
  './floatkeeper/candidate-package.mjs',
  './floatkeeper/candidate-review.mjs',
  './floatkeeper/liftplan-export.mjs',
  './floatkeeper/shaft-reduction.mjs',
  './floatkeeper/shaft-reduction-export.mjs',
  './floatkeeper/shaft-reduction-float.mjs',
  './floatkeeper/pick-sheet.mjs',
  './floatkeeper/sample-attribution.mjs',
  './floatkeeper/samples/pankratz-herringbone.wif',
  './floatkeeper/pick-reader.mjs',
  './floatkeeper/reading-bookmark.mjs',
  './floatkeeper/full-project.mjs',
  './floatkeeper/whole-liftplan-repair.mjs',
  './floatkeeper/source-colors.mjs',
  './floatkeeper/whole-analysis.mjs',
  './floatkeeper/whole-repair.mjs',
  './floatkeeper/whole-wif.mjs',
  './hysterprint/app.mjs',
  './hysterprint/engine.mjs',
  './hysterprint/index.html',
  './hysterprint/inverse.mjs',
  './hysterprint/session.mjs',
  './hysterprint/styles.css',
  './inkback/app.mjs',
  './inkback/engine.mjs',
  './inkback/index.html',
  './inkback/styles.css',
  './keytravel/app.mjs',
  './keytravel/data.json',
  './keytravel/engine.mjs',
  './keytravel/index.html',
  './keytravel/styles.css',
  './passwise/app.mjs',
  './passwise/arrangement.mjs',
  './passwise/engine.mjs',
  './passwise/index.html',
  './passwise/styles.css',
  './passwise/svg-import.mjs',
  './passwise/visible.mjs',
  './palimlight/app.mjs',
  './palimlight/engine.mjs',
  './palimlight/gradient.mjs',
  './palimlight/phasequant.mjs',
  './palimlight/quantized-solver.mjs',
  './palimlight/index.html',
  './palimlight/styles.css',
  './palimlight/worker.mjs',
  './otherhand/app.mjs',
  './otherhand/data.json',
  './otherhand/engine.mjs',
  './otherhand/index.html',
  './otherhand/styles.css',
  './otherhand/LICENSE-2.0.txt',
  './nextedition/app.mjs',
  './nextedition/index.html',
  './nextedition/story.mjs',
  './nextedition/styles.css',
  './fourdays/app.mjs',
  './fourdays/index.html',
  './fourdays/records.mjs',
  './fourdays/styles.css',
  './hotspotledger/app.mjs',
  './hotspotledger/data.csv',
  './hotspotledger/data.json',
  './hotspotledger/engine.mjs',
  './hotspotledger/index.html',
  './hotspotledger/region.mjs',
  './hotspotledger/stability.mjs',
  './hotspotledger/styles.css',
  './hotspotledger/worker.mjs',
  './mapmargin/app.mjs',
  './mapmargin/data.json',
  './mapmargin/engine.mjs',
  './mapmargin/index.html',
  './mapmargin/source.json',
  './mapmargin/styles.css',
  './mapmargin/worker.mjs',
  './unbound/app.mjs',
  './unbound/data.json',
  './unbound/engine.mjs',
  './unbound/index.html',
  './unbound/source.xml',
  './unbound/styles.css',
  './twolights/app.mjs',
  './twolights/data.json',
  './twolights/data/CIE_std_illum_A_1nm.csv',
  './twolights/data/CIE_std_illum_A_1nm.csv_metadata_v2.json',
  './twolights/data/CIE_std_illum_D65.csv',
  './twolights/data/CIE_std_illum_D65.csv_metadata_v2.json',
  './twolights/data/CIE_xyz_1931_2deg.csv',
  './twolights/data/CIE_xyz_1931_2deg.csv_metadata.json',
  './twolights/index.html',
  './twolights/optimizer.mjs',
  './twolights/passport.mjs',
  './twolights/spectra.mjs',
  './twolights/styles.css',
  './twolights/worker.mjs',
  './betweenages/app.mjs',
  './betweenages/data.json',
  './betweenages/data/ages.tsv',
  './betweenages/data/events.tsv',
  './betweenages/engine.mjs',
  './betweenages/index.html',
  './betweenages/linear.mjs',
  './betweenages/order.mjs',
  './betweenages/rational.mjs',
  './betweenages/source.mjs',
  './betweenages/styles.css',
  './survivaltime/app.mjs',
  './survivaltime/data.json',
  './survivaltime/data/levels.json',
  './survivaltime/engine.mjs',
  './survivaltime/index.html',
  './survivaltime/source.mjs',
  './survivaltime/styles.css',
  './jumpweave/app.mjs',
  './jumpweave/index.html',
  './jumpweave/path.mjs',
  './jumpweave/route.mjs',
  './jumpweave/styles.css',
  './jumpweave/svg.mjs',
  './borrowedsteps/app.mjs',
  './borrowedsteps/engine.mjs',
  './borrowedsteps/index.html',
  './borrowedsteps/levels.mjs',
  './borrowedsteps/solver-worker.mjs',
  './borrowedsteps/styles.css',
  './recast/app.mjs',
  './recast/engine.mjs',
  './recast/handoff.mjs',
  './recast/index.html',
  './matchseam/app.mjs',
  './matchseam/continuous.mjs',
  './matchseam/engine.mjs',
  './matchseam/index.html',
  './matchseam/sheet.mjs',
  './matchseam/styles.css',
  './matchseam/svg-import.mjs',
  './matchseam/two-pieces.svg',
  './recast/score.mjs',
  './recast/styles.css',
  './otherhand/audio/0_0_20_500_0.wav',
  './otherhand/audio/0_0_20_500_1.wav',
  './otherhand/audio/0_0_60_500_0.wav',
  './otherhand/audio/0_0_60_500_1.wav',
  './otherhand/audio/0_90_20_500_0.wav',
  './otherhand/audio/0_90_20_500_1.wav',
  './otherhand/audio/0_90_60_500_0.wav',
  './otherhand/audio/0_90_60_500_1.wav',
  './otherhand/audio/103_0_20_500_0.wav',
  './otherhand/audio/103_0_20_500_1.wav',
  './otherhand/audio/103_0_60_500_0.wav',
  './otherhand/audio/103_0_60_500_1.wav',
  './otherhand/audio/103_90_20_500_0.wav',
  './otherhand/audio/103_90_20_500_1.wav',
  './otherhand/audio/103_90_60_500_0.wav',
  './otherhand/audio/103_90_60_500_1.wav',
  './notefork/adapter.mjs',
  './notefork/app.mjs',
  './notefork/index.html',
  './notefork/merge.mjs',
  './notefork/styles.css',
  './oneflash/app.mjs',
  './oneflash/engine.mjs',
  './oneflash/index.html',
  './oneflash/score.mjs',
  './oneflash/styles.css',
  './aperture/app.mjs',
  './aperture/connected-worker.mjs',
  './aperture/connected.mjs',
  './aperture/index.html',
  './aperture/kepler8-excerpt.json',
  './aperture/photometry.mjs',
  './aperture/styles.css',
  './cotide/app.mjs',
  './cotide/data.json',
  './cotide/extrema.mjs',
  './cotide/index.html',
  './cotide/styles.css',
  './cutoff/app.mjs',
  './cutoff/data.mjs',
  './cutoff/engine.mjs',
  './cutoff/index.html',
  './cutoff/measurement.tsv',
  './cutoff/styles.css',
  './namepassage/app.mjs',
  './namepassage/engine.mjs',
  './namepassage/index.html',
  './namepassage/receiver.css',
  './namepassage/receiver.html',
  './namepassage/receiver.mjs',
  './namepassage/stages.css',
  './namepassage/styles.css',
  './namepassage/transport.mjs',
  './seamjoin/app.mjs',
  './seamjoin/csv.mjs',
  './seamjoin/engine.mjs',
  './seamjoin/index.html',
  './seamjoin/styles.css',
  './seamjoin/worker.mjs',
  './mixshift/app.mjs',
  './mixshift/engine.mjs',
  './mixshift/index.html',
  './mixshift/styles.css',
  './mixshift/worker.mjs',
  './coalesce/app.mjs',
  './coalesce/engine.mjs',
  './coalesce/index.html',
  './coalesce/styles.css',
  './coalesce/worker.mjs',
  './rateflip/app.mjs',
  './rateflip/engine.mjs',
  './rateflip/index.html',
  './rateflip/styles.css',
  './rateflip/worker.mjs',
  './orbit/app.mjs',
  './orbit/engine.mjs',
  './orbit/index.html',
  './orbit/session.mjs',
  './orbit/styles.css',
  './orbit/worker.mjs',
  './pairing/app.mjs',
  './pairing/engine.mjs',
  './pairing/index.html',
  './pairing/styles.css',
  './pairing/worker.mjs',
  './probe/app.mjs',
  './probe/engine.mjs',
  './probe/index.html',
  './probe/styles.css',
  './probe/worker.mjs',
  './probe/witness.css',
  './contradict/app.mjs',
  './contradict/engine.mjs',
  './contradict/index.html',
  './contradict/styles.css',
  './contradict/worker.mjs',
  './range/app.mjs',
  './range/data.json',
  './range/engine.mjs',
  './range/index.html',
  './range/pbdb-response.json',
  './range/pbdb-strat-response.json',
  './range/records.json',
  './range/stratigraphy.json',
  './range/styles.css',
  './range/worker.mjs',
  './samebottle/app.mjs',
  './samebottle/data.json',
  './samebottle/engine.mjs',
  './samebottle/index.html',
  './samebottle/styles.css',
  './sameorder/app.mjs',
  './sameorder/engine.mjs',
  './sameorder/index.html',
  './sameorder/styles.css',
  './borrowedcause/app.mjs',
  './borrowedcause/engine.mjs',
  './borrowedcause/index.html',
  './borrowedcause/styles.css',
  './oneseat/app.mjs',
  './oneseat/engine.mjs',
  './oneseat/index.html',
  './oneseat/styles.css',
  './phaseknots/app.mjs',
  './phaseknots/engine.mjs',
  './phaseknots/index.html',
  './phaseknots/styles.css',
  './sameview/app.mjs',
  './sameview/engine.mjs',
  './sameview/obj.mjs',
  './sameview/stereo.mjs',
  './sameview/studio.mjs',
  './sameview/index.html',
  './sameview/styles.css',
  './driftline/app.mjs',
  './driftline/data.json',
  './driftline/engine.mjs',
  './driftline/index.html',
  './driftline/netcdf3.mjs',
  './driftline/styles.css',
  './driftline/worker.mjs',
  './driftline/data/D3901907_010.nc',
  './driftline/data/D3901907_050.nc',
  './driftline/data/D3901907_120.nc',
  './magnitude/app.mjs',
  './magnitude/data.json',
  './magnitude/engine.mjs',
  './magnitude/index.html',
  './magnitude/styles.css',
  './magnitude/catalog.geojson',
  './timeseam/app.mjs',
  './timeseam/data.json',
  './timeseam/engine.mjs',
  './timeseam/index.html',
  './timeseam/styles.css',
  './timeseam/leap-seconds.list',
  './waytrace/app.mjs',
  './waytrace/worker.mjs',
  './waytrace/pbf.mjs',
  './waytrace/data.json',
  './waytrace/index.html',
  './waytrace/styles.css',
  './waytrace/data/bremen-latest.osm.pbf',
  './reref/app.mjs',
  './reref/analysis.mjs',
  './reref/edf.mjs',
  './reref/worker.mjs',
  './reref/data.json',
  './reref/index.html',
  './reref/styles.css',
  './reref/data/S001R04.edf',
  './loopback/app.mjs',
  './loopback/engine.mjs',
  './loopback/worker.mjs',
  './loopback/data.json',
  './loopback/index.html',
  './loopback/styles.css',
  './loopback/data/discharge.csv',
  './loopback/data/gage-height.csv',
  './interbeat/app.mjs',
  './interbeat/engine.mjs',
  './interbeat/worker.mjs',
  './interbeat/data.json',
  './interbeat/index.html',
  './interbeat/styles.css',
  './interbeat/data/100.hea',
  './interbeat/data/100.dat',
  './interbeat/data/100.atr',
  './interleave/app.mjs',
  './interleave/engine.mjs',
  './interleave/index.html',
  './interleave/styles.css',
  './boundaryledger/app.mjs',
  './boundaryledger/engine.mjs',
  './boundaryledger/index.html',
  './boundaryledger/styles.css',
  './factorledger/app.mjs',
  './factorledger/engine.mjs',
  './factorledger/region-view.mjs',
  './factorledger/index.html',
  './factorledger/styles.css',
  './probeledger/app.mjs',
  './probeledger/engine.mjs',
  './probeledger/exposure-view.mjs',
  './probeledger/noise-view.mjs',
  './probeledger/reading-view.mjs',
  './probeledger/index.html',
  './probeledger/styles.css',
  './coshare/app.mjs',
  './coshare/engine.mjs',
  './coshare/favicon.svg',
  './coshare/index.html',
  './coshare/presets.mjs',
  './coshare/styles.css',
  './coshare/visuals.css',
  './manyrings/app.mjs',
  './manyrings/data.mjs',
  './manyrings/engine.mjs',
  './manyrings/index.html',
  './manyrings/styles.css',
  './readscope/app.mjs',
  './readscope/data.mjs',
  './readscope/engine.mjs',
  './readscope/index.html',
  './readscope/styles.css',
  './skyturn/app.mjs',
  './skyturn/circular.mjs',
  './skyturn/evidence.mjs',
  './skyturn/index.html',
  './skyturn/styles.css',
  './downstream/app.mjs',
  './downstream/index.html',
  './downstream/river.mjs',
  './downstream/styles.css',
  './phaseweave/app.mjs',
  './phaseweave/engine.mjs',
  './phaseweave/index.html',
  './phaseweave/styles.css',
  './phaseweave/wav-reader.mjs',
  './phaseweave/wav.mjs',
  './phaseweave/worker.mjs',
  './zone-continuity-view.mjs',
  './experience-view.mjs',
  './experience.mjs',
  './field-observation-view.mjs',
  './index.html',
  './commonshade.html',
  './lab/catalog.mjs',
  './lab/lab-mark.svg',
  './lab/portal.css',
  './lab/portal.mjs',
  './lab/weave-scene.mjs',
  './layout-study-view.mjs',
  './layouts.mjs',
  './marginal-view.mjs',
  './offline.mjs',
  './operational-context-view.mjs',
  './place-presets.mjs',
  './presets.mjs',
  './project.mjs',
  './report.mjs',
  './route-view.mjs',
  './styles.css',
  './timeline-view.mjs',
  './try.html',
  './try-session.mjs',
  './worker.mjs',
  './world.mjs',
  './zone-pattern-view.mjs',
  './zone-point-picker.mjs'
];
const ASSET_URLS = ASSETS.map((asset) => new URL(asset, SCOPE).href);
const VERSIONED_ASSET_URLS = new Map([
  ['./hotspotledger/app.mjs?v=6f18998', './hotspotledger/app.mjs'],
  ['./hotspotledger/worker.mjs?v=6f18998', './hotspotledger/worker.mjs'],
  ['./mapmargin/app.mjs?v=abf2bfd', './mapmargin/app.mjs'],
  ['./mapmargin/worker.mjs?v=abf2bfd', './mapmargin/worker.mjs'],
  ['./twolights/app.mjs?v=passport2', './twolights/app.mjs']
].map(([versioned, canonical]) => [new URL(versioned, SCOPE).href, new URL(canonical, SCOPE).href]));
const INDEX_URL = new URL('./index.html', SCOPE);
const COMMONSHADE_URL = new URL('./commonshade.html', SCOPE);
const FILES = ASSETS.filter((asset) => asset !== './').map((asset) => asset.slice(2)).sort();
let repairTask = null;

function canonicalShellBytes(bytes) {
  const normalized = new Uint8Array(bytes.length);
  let length = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] === 13 && bytes[index + 1] === 10) continue;
    normalized[length] = bytes[index];
    length += 1;
  }
  return normalized.subarray(0, length);
}

async function cacheVerifiedShell() {
  let resources;
  try {
    resources = await Promise.all(FILES.map(async (file) => {
      const response = await fetch(new Request(new URL(file, SCOPE), { cache: 'reload' }));
      if (!response.ok) throw new Error(`Shell request failed: ${file}`);
      return { file, response, bytes: new Uint8Array(await response.clone().arrayBuffer()) };
    }));
    const encoder = new TextEncoder();
    const parts = resources.flatMap(({ file, bytes }) => [
      encoder.encode(`${file}\0`), canonicalShellBytes(bytes), new Uint8Array(1)
    ]);
    const input = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      input.set(part, offset);
      offset += part.length;
    }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
    const version = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 12);
    if (version !== VERSION) return 'VERSION_UNAVAILABLE';
  } catch {
    return 'NETWORK_ERROR';
  }

  try {
    const cache = await caches.open(CACHE_NAME);
    for (const { file, response } of resources) {
      await cache.put(new URL(file, SCOPE).href, response.clone());
    }
    await cache.put(SCOPE.href, resources.find(({ file }) => file === 'index.html').response.clone());
    return 'ready';
  } catch {
    return 'STORAGE_ERROR';
  }
}

function repairShell() {
  if (!repairTask) repairTask = cacheVerifiedShell().finally(() => { repairTask = null; });
  return repairTask;
}

self.addEventListener('install', (event) => {
  event.waitUntil(repairShell().then((status) => {
    if (status !== 'ready') throw new Error(`Commonshade shell install failed: ${status}`);
  }));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(
    names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name))
  )));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  let cacheUrl = url.href;
  if (request.mode === 'navigate' && url.origin === SCOPE.origin) {
    if (url.pathname === SCOPE.pathname) cacheUrl = SCOPE.href;
    else if (url.pathname === INDEX_URL.pathname) cacheUrl = INDEX_URL.href;
    else if (url.pathname === COMMONSHADE_URL.pathname) cacheUrl = COMMONSHADE_URL.href;
  }
  cacheUrl = VERSIONED_ASSET_URLS.get(cacheUrl) ?? cacheUrl;
  if (!ASSET_URLS.includes(cacheUrl)) return;

  event.respondWith(caches.match(cacheUrl, { cacheName: CACHE_NAME }).then((cached) => (
    cached ?? fetch(request)
  )));
});

self.addEventListener('message', (event) => {
  const type = event.data?.type;
  if (!['COMMONSHADE_OFFLINE_STATUS', 'COMMONSHADE_OFFLINE_REPAIR'].includes(type) || !event.ports?.[0]) return;

  const result = type === 'COMMONSHADE_OFFLINE_REPAIR'
    ? repairShell().then((status) => ({ status }))
    : Promise.all(
    ASSET_URLS.map((url) => caches.match(url, { cacheName: CACHE_NAME }))
    ).then((responses) => ({ ready: responses.every(Boolean) }), () => ({ ready: false }));
  event.waitUntil(result.then((details) => {
    event.ports[0].postMessage({
      type,
      ...details,
      version: VERSION,
      assetCount: ASSETS.length
    });
  }));
});
