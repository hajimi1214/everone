import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(projectRoot, 'public');
const workerSource = await readFile(path.join(publicRoot, 'sw.js'), 'utf8');
const offlineUiSource = await readFile(path.join(publicRoot, 'offline.mjs'), 'utf8');
const scopeUrl = 'https://example.test/commonshade/demo/';

function createHarness({ scope = scopeUrl, installedAssets, version, cacheStores = new Map(),
  httpCache = new Map() } = {}) {
  const listeners = new Map();
  const stores = cacheStores;
  const networkCalls = [];
  const installRequests = [];
  const cacheOpens = [];
  const deletions = [];
  const lifecycleCalls = [];
  const cacheReads = [];
  const network = {online: true, edition: 'network', gate: null, modifiedFiles: new Map(),
    staleRevalidatedFiles: new Set(), httpCache, transferredFiles: []};
  const assetResponses = installedAssets ?? new Set();

  async function fetchResource(request) {
    networkCalls.push(request);
    if (request.cache === 'reload' || request.cache === 'no-cache') installRequests.push(request);
    if (!network.online) throw new TypeError('offline');
    if (network.gate) await network.gate;
    if (typeof network.fetchOverride === 'function') return network.fetchOverride(request);
    if (!assetResponses.has(request.url)) throw new Error(`missing shell asset: ${request.url}`);
    const scopePath = new URL(scope).pathname;
    const relativePath = decodeURIComponent(new URL(request.url).pathname.slice(scopePath.length));
    const priorBytes = network.httpCache.get(relativePath);
    const usePriorBytes = request.cache === 'no-cache' && priorBytes !== undefined
      && (!network.modifiedFiles.has(relativePath) || network.staleRevalidatedFiles.has(relativePath));
    const bytes = usePriorBytes ? priorBytes : network.modifiedFiles.get(relativePath)
      ?? await readFile(path.join(publicRoot, relativePath));
    if (!usePriorBytes) {
      network.httpCache.set(relativePath, bytes);
      network.transferredFiles.push(relativePath);
    }
    const response = {
      url: request.url,
      source: 'network',
      edition: network.edition,
      ok: true,
      async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
      clone() { return response; }
    };
    return response;
  }

  function cacheFor(name) {
    if (!stores.has(name)) {
      const entries = new Map();
      stores.set(name, {
        entries,
        async match(request) {
          return entries.get(typeof request === 'string' ? request : request.url);
        },
        async put(url, response) {
          entries.set(typeof url === 'string' ? url : url.url, response);
        }
      });
    }
    return stores.get(name);
  }

  const caches = {
    async open(name) {
      cacheOpens.push(name);
      if (network.failStorage) throw new Error('simulated cache storage failure');
      return cacheFor(name);
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) {
      deletions.push(name);
      return stores.delete(name);
    },
    async match(request, options = {}) {
      cacheReads.push({ request, options });
      const key = typeof request === 'string' ? request : request.url;
      if (options.cacheName) return stores.get(options.cacheName)?.entries.get(key);
      for (const store of stores.values()) {
        const response = store.entries.get(key);
        if (response) return response;
      }
      return undefined;
    }
  };
  const self = {
    registration: { scope },
    skipWaiting() { lifecycleCalls.push('skipWaiting'); },
    clients: { claim() { lifecycleCalls.push('claim'); } },
    addEventListener(type, listener) {
      const group = listeners.get(type) ?? [];
      group.push(listener);
      listeners.set(type, group);
    }
  };
  const context = vm.createContext({
    self,
    caches,
    URL,
    Request,
    Response,
    TextEncoder,
    Uint8Array,
    crypto: webcrypto,
    Promise,
    clients: self.clients,
    skipWaiting: self.skipWaiting,
    fetch: fetchResource
  });
  const source = version
    ? workerSource.replace(/const VERSION = '[a-f0-9]+';/, `const VERSION = '${version}';`)
    : workerSource;
  new vm.Script(source, { filename: 'public/sw.js' }).runInContext(context);
  const worker = structuredClone(vm.runInContext('({ VERSION, CACHE_NAME, CACHE_PREFIX, ASSETS, ASSET_URLS })', context));

  async function dispatch(type, properties = {}) {
    const pending = [];
    const event = {
      ...properties,
      waitUntil(promise) { pending.push(Promise.resolve(promise)); },
      respondWith(promise) { this.response = Promise.resolve(promise); }
    };
    for (const listener of listeners.get(type) ?? []) listener(event);
    await Promise.all(pending);
    if (event.response) event.resolvedResponse = await event.response;
    return event;
  }

  return {
    worker, stores, caches, network, networkCalls, installRequests, cacheOpens,
    deletions, lifecycleCalls, cacheReads, dispatch
  };
}

function shellUrls(worker, scope = scopeUrl) {
  return worker.ASSETS.map((asset) => new URL(asset, scope).href);
}

async function shellDigest(worker, overrides = new Map()) {
  const files = [...new Set(worker.ASSETS.map((asset) => (
    asset === './' ? 'index.html' : asset.slice(2)
  )))].filter((relativePath) => relativePath !== 'sw.js').sort();
  const digest = createHash('sha256');
  for (const relativePath of files) {
    digest.update(relativePath);
    digest.update('\0');
    const bytes = overrides.get(relativePath) ?? await readFile(path.join(publicRoot, relativePath));
    const canonical = [];
    for (let index = 0; index < bytes.length; index += 1) {
      if (bytes[index] === 13 && bytes[index + 1] === 10) continue;
      canonical.push(bytes[index]);
    }
    digest.update(Buffer.from(canonical));
    digest.update('\0');
  }
  return digest.digest('hex').slice(0, 12);
}

function request(url, { method = 'GET', mode = 'cors' } = {}) {
  return { url, method, mode };
}

test('shell manifest covers all production modules, imports, worker, HTML and CSS', async () => {
  const { worker } = createHarness();
  const manifestFiles = worker.ASSETS
    .filter((asset) => asset !== './')
    .map((asset) => asset.slice(2));
  const publicFiles = (await readdir(publicRoot, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
    .map((entry) => entry.name);
  const engineFiles = (await readdir(path.join(publicRoot, 'engine'), { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
    .map((entry) => `engine/${entry.name}`);
  const phaseweaveFiles = (await readdir(path.join(publicRoot, 'phaseweave'), { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
    .map((entry) => `phaseweave/${entry.name}`);
  const downstreamFiles = (await readdir(path.join(publicRoot, 'downstream'), { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
    .map((entry) => `downstream/${entry.name}`);
  const hysterprintFiles = (await readdir(path.join(publicRoot, 'hysterprint'), { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
    .map((entry) => `hysterprint/${entry.name}`);
  const oneflashFiles = (await readdir(path.join(publicRoot, 'oneflash'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'oneflash/' + entry.name);
  const skyturnFiles = (await readdir(path.join(publicRoot, 'skyturn'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'skyturn/' + entry.name);
  const apertureFiles = (await readdir(path.join(publicRoot, 'aperture'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'aperture/' + entry.name);
  const cotideFiles = (await readdir(path.join(publicRoot, 'cotide'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'cotide/' + entry.name);
  const manyringsFiles = (await readdir(path.join(publicRoot, 'manyrings'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'manyrings/' + entry.name);
  const readscopeFiles = (await readdir(path.join(publicRoot, 'readscope'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'readscope/' + entry.name);
  const coshareFiles = (await readdir(path.join(publicRoot, 'coshare'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'coshare/' + entry.name);
  const cutoffFiles = (await readdir(path.join(publicRoot, 'cutoff'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'cutoff/' + entry.name);
  const namepassageFiles = (await readdir(path.join(publicRoot, 'namepassage'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'namepassage/' + entry.name);
  const seamjoinFiles = (await readdir(path.join(publicRoot, 'seamjoin'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'seamjoin/' + entry.name);
  const mixshiftFiles = (await readdir(path.join(publicRoot, 'mixshift'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'mixshift/' + entry.name);
  const coalesceFiles = (await readdir(path.join(publicRoot, 'coalesce'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'coalesce/' + entry.name);
  const rateflipFiles = (await readdir(path.join(publicRoot, 'rateflip'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'rateflip/' + entry.name);
  const orbitFiles = (await readdir(path.join(publicRoot, 'orbit'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'orbit/' + entry.name);
  const pairingFiles = (await readdir(path.join(publicRoot, 'pairing'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'pairing/' + entry.name);
  const probeFiles = (await readdir(path.join(publicRoot, 'probe'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'probe/' + entry.name);
  const contradictFiles = (await readdir(path.join(publicRoot, 'contradict'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'contradict/' + entry.name);
  const rangeFiles = (await readdir(path.join(publicRoot, 'range'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'range/' + entry.name);
  const driftlineFiles = (await readdir(path.join(publicRoot, 'driftline'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'driftline/' + entry.name);
  const magnitudeFiles = (await readdir(path.join(publicRoot, 'magnitude'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'magnitude/' + entry.name);
  const timeseamFiles = (await readdir(path.join(publicRoot, 'timeseam'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'timeseam/' + entry.name);
  const waytraceFiles = (await readdir(path.join(publicRoot, 'waytrace'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'waytrace/' + entry.name);
  const rerefFiles = (await readdir(path.join(publicRoot, 'reref'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'reref/' + entry.name);
  const loopbackFiles = (await readdir(path.join(publicRoot, 'loopback'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'loopback/' + entry.name);
  const interbeatFiles = (await readdir(path.join(publicRoot, 'interbeat'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'interbeat/' + entry.name);
  const interleaveFiles = (await readdir(path.join(publicRoot, 'interleave'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'interleave/' + entry.name);
  const boundaryledgerFiles = (await readdir(path.join(publicRoot, 'boundaryledger'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'boundaryledger/' + entry.name);
  const factorledgerFiles = (await readdir(path.join(publicRoot, 'factorledger'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'factorledger/' + entry.name);
  const probeledgerFiles = (await readdir(path.join(publicRoot, 'probeledger'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'probeledger/' + entry.name);
  const samebottleFiles = (await readdir(path.join(publicRoot, 'samebottle'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'samebottle/' + entry.name);
  const sameorderFiles = (await readdir(path.join(publicRoot, 'sameorder'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'sameorder/' + entry.name);
  const borrowedcauseFiles = (await readdir(path.join(publicRoot, 'borrowedcause'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'borrowedcause/' + entry.name);
  const oneseatFiles = (await readdir(path.join(publicRoot, 'oneseat'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'oneseat/' + entry.name);
  const phaseknotsFiles = (await readdir(path.join(publicRoot, 'phaseknots'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'phaseknots/' + entry.name);
  const sameviewFiles = (await readdir(path.join(publicRoot, 'sameview'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'sameview/' + entry.name);
  const floatkeeperFiles = (await readdir(path.join(publicRoot, 'floatkeeper'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'floatkeeper/' + entry.name);
  const inkbackFiles = (await readdir(path.join(publicRoot, 'inkback'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'inkback/' + entry.name);
  const keytravelFiles = (await readdir(path.join(publicRoot, 'keytravel'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'keytravel/' + entry.name);
  const passwiseFiles = (await readdir(path.join(publicRoot, 'passwise'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'passwise/' + entry.name);
  const palimlightFiles = (await readdir(path.join(publicRoot, 'palimlight'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'palimlight/' + entry.name);
  const otherhandFiles = (await readdir(path.join(publicRoot, 'otherhand'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'otherhand/' + entry.name);
  const nexteditionFiles = (await readdir(path.join(publicRoot, 'nextedition'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'nextedition/' + entry.name);
  const fourdaysFiles = (await readdir(path.join(publicRoot, 'fourdays'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'fourdays/' + entry.name);
  const hotspotledgerFiles = (await readdir(path.join(publicRoot, 'hotspotledger'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'hotspotledger/' + entry.name);
  const productionModules = [...new Set([...publicFiles, ...engineFiles, ...phaseweaveFiles, ...downstreamFiles, ...hysterprintFiles, ...oneflashFiles, ...skyturnFiles, ...apertureFiles, ...cotideFiles, ...manyringsFiles, ...readscopeFiles, ...coshareFiles, ...cutoffFiles, ...namepassageFiles, ...seamjoinFiles, ...mixshiftFiles, ...coalesceFiles, ...rateflipFiles, ...orbitFiles, ...pairingFiles, ...probeFiles, ...contradictFiles, ...rangeFiles, ...driftlineFiles, ...magnitudeFiles, ...timeseamFiles, ...waytraceFiles, ...rerefFiles, ...loopbackFiles, ...interbeatFiles, ...interleaveFiles, ...boundaryledgerFiles, ...factorledgerFiles, ...probeledgerFiles, ...samebottleFiles, ...sameorderFiles, ...borrowedcauseFiles, ...oneseatFiles, ...phaseknotsFiles, ...sameviewFiles, ...floatkeeperFiles, ...inkbackFiles, ...keytravelFiles, ...passwiseFiles, ...palimlightFiles, ...otherhandFiles, ...nexteditionFiles, ...fourdaysFiles, ...hotspotledgerFiles])].sort();
  const noteforkFiles = (await readdir(path.join(publicRoot, 'notefork'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'notefork/' + entry.name);
  productionModules.push(...noteforkFiles);
  const mapmarginFiles = (await readdir(path.join(publicRoot, 'mapmargin'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'mapmargin/' + entry.name);
  productionModules.push(...mapmarginFiles);
  const unboundFiles = (await readdir(path.join(publicRoot, 'unbound'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'unbound/' + entry.name);
  productionModules.push(...unboundFiles);
  const twolightsFiles = (await readdir(path.join(publicRoot, 'twolights'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'twolights/' + entry.name);
  productionModules.push(...twolightsFiles);
  const betweenagesFiles = (await readdir(path.join(publicRoot, 'betweenages'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'betweenages/' + entry.name);
  productionModules.push(...betweenagesFiles);
  const survivaltimeFiles = (await readdir(path.join(publicRoot, 'survivaltime'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'survivaltime/' + entry.name);
  productionModules.push(...survivaltimeFiles);
  const jumpweaveFiles = (await readdir(path.join(publicRoot, 'jumpweave'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'jumpweave/' + entry.name);
  productionModules.push(...jumpweaveFiles);
  const borrowedstepsFiles = (await readdir(path.join(publicRoot, 'borrowedsteps'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'borrowedsteps/' + entry.name);
  productionModules.push(...borrowedstepsFiles);
  const recastFiles = (await readdir(path.join(publicRoot, 'recast'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'recast/' + entry.name);
  productionModules.push(...recastFiles);
  const matchseamFiles = (await readdir(path.join(publicRoot, 'matchseam'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'matchseam/' + entry.name);
  productionModules.push(...matchseamFiles);
  const labFiles = (await readdir(path.join(publicRoot, 'lab'), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => 'lab/' + entry.name);
  productionModules.push(...labFiles);
  productionModules.sort();
  const manifestedModules = manifestFiles.filter((asset) => asset.endsWith('.mjs')).sort();

  assert.deepEqual(manifestedModules, productionModules, 'manifest must cover every production module, including offline.mjs');
  productionModules.push('floatkeeper/samples/atwater-turkey-foot.wif', 'floatkeeper/samples/pankratz-herringbone.wif', 'floatkeeper/samples/weavedraft-diamond-liftplan.wif');
  const palimlightAssets = ['palimlight/app.mjs', 'palimlight/engine.mjs', 'palimlight/gradient.mjs', 'palimlight/index.html',
    'palimlight/phasequant.mjs',
    'palimlight/quantized-solver.mjs',
    'palimlight/styles.css', 'palimlight/worker.mjs'];
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('palimlight/')).sort(), palimlightAssets);
  const otherhandAssets = [
    'otherhand/app.mjs', 'otherhand/data.json', 'otherhand/engine.mjs', 'otherhand/index.html',
    'otherhand/styles.css', 'otherhand/LICENSE-2.0.txt',
    ...['0', '103'].flatMap(material => [0, 90].flatMap(direction => [20, 60].flatMap(speed => [0, 1]
      .map(repeat => 'otherhand/audio/' + material + '_' + direction + '_' + speed + '_500_' + repeat + '.wav'))))
  ].sort();
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('otherhand/')).sort(), otherhandAssets);
  for (const asset of otherhandAssets.filter(asset => !asset.endsWith('.mjs'))) {
    manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  }
  const noteforkAssets = ['notefork/adapter.mjs', 'notefork/app.mjs', 'notefork/index.html',
    'notefork/merge.mjs', 'notefork/styles.css'];
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('notefork/')).sort(), noteforkAssets);
  for (const asset of ['palimlight/index.html', 'palimlight/styles.css', 'notefork/index.html', 'notefork/styles.css']) {
    manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  }
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('nextedition/')).sort(), ['nextedition/app.mjs', 'nextedition/index.html', 'nextedition/story.mjs', 'nextedition/styles.css']);
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('fourdays/')).sort(), ['fourdays/app.mjs', 'fourdays/index.html', 'fourdays/records.mjs', 'fourdays/styles.css']);
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('hotspotledger/')).sort(), ['hotspotledger/app.mjs', 'hotspotledger/data.csv', 'hotspotledger/data.json', 'hotspotledger/engine.mjs', 'hotspotledger/index.html', 'hotspotledger/region.mjs', 'hotspotledger/stability.mjs', 'hotspotledger/styles.css', 'hotspotledger/worker.mjs']);
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('mapmargin/')).sort(), ['mapmargin/app.mjs', 'mapmargin/data.json', 'mapmargin/engine.mjs', 'mapmargin/index.html', 'mapmargin/source.json', 'mapmargin/styles.css', 'mapmargin/worker.mjs']);
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('unbound/')).sort(), ['unbound/app.mjs', 'unbound/data.json', 'unbound/engine.mjs', 'unbound/index.html', 'unbound/source.xml', 'unbound/styles.css']);
  for (const asset of ['unbound/data.json', 'unbound/index.html', 'unbound/source.xml', 'unbound/styles.css']) {
    manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  }
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('twolights/')).sort(), [
    'twolights/app.mjs', 'twolights/data.json',
    'twolights/data/CIE_std_illum_A_1nm.csv', 'twolights/data/CIE_std_illum_A_1nm.csv_metadata_v2.json',
    'twolights/data/CIE_std_illum_D65.csv', 'twolights/data/CIE_std_illum_D65.csv_metadata_v2.json',
    'twolights/data/CIE_xyz_1931_2deg.csv', 'twolights/data/CIE_xyz_1931_2deg.csv_metadata.json',
    'twolights/index.html', 'twolights/optimizer.mjs', 'twolights/passport.mjs', 'twolights/spectra.mjs', 'twolights/styles.css', 'twolights/worker.mjs'
  ]);
  for (const asset of ['twolights/data.json', 'twolights/index.html', 'twolights/styles.css',
    'twolights/data/CIE_std_illum_A_1nm.csv', 'twolights/data/CIE_std_illum_A_1nm.csv_metadata_v2.json',
    'twolights/data/CIE_std_illum_D65.csv', 'twolights/data/CIE_std_illum_D65.csv_metadata_v2.json',
    'twolights/data/CIE_xyz_1931_2deg.csv', 'twolights/data/CIE_xyz_1931_2deg.csv_metadata.json']) {
    manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  }
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('betweenages/')).sort(), [
    'betweenages/app.mjs', 'betweenages/data.json', 'betweenages/data/ages.tsv', 'betweenages/data/events.tsv',
    'betweenages/engine.mjs', 'betweenages/index.html', 'betweenages/linear.mjs', 'betweenages/order.mjs', 'betweenages/rational.mjs',
    'betweenages/source.mjs', 'betweenages/styles.css'
  ]);
  for (const asset of ['betweenages/data.json', 'betweenages/data/ages.tsv', 'betweenages/data/events.tsv',
    'betweenages/index.html', 'betweenages/styles.css']) {
    manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  }
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('survivaltime/')).sort(), [
    'survivaltime/app.mjs', 'survivaltime/data.json', 'survivaltime/data/levels.json', 'survivaltime/engine.mjs',
    'survivaltime/index.html', 'survivaltime/source.mjs', 'survivaltime/styles.css'
  ]);
  for (const asset of ['survivaltime/data.json', 'survivaltime/data/levels.json', 'survivaltime/index.html', 'survivaltime/styles.css']) {
    manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  }
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('jumpweave/')).sort(), [
    'jumpweave/app.mjs', 'jumpweave/index.html', 'jumpweave/path.mjs', 'jumpweave/route.mjs', 'jumpweave/styles.css', 'jumpweave/svg.mjs'
  ]);
  for (const asset of ['jumpweave/index.html', 'jumpweave/styles.css']) manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('borrowedsteps/')).sort(), [
    'borrowedsteps/app.mjs', 'borrowedsteps/engine.mjs', 'borrowedsteps/index.html',
    'borrowedsteps/levels.mjs', 'borrowedsteps/solver-worker.mjs', 'borrowedsteps/styles.css'
  ]);
  for (const asset of ['borrowedsteps/index.html', 'borrowedsteps/styles.css']) manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('recast/')).sort(), [
    'recast/app.mjs', 'recast/engine.mjs', 'recast/handoff.mjs', 'recast/index.html', 'recast/score.mjs', 'recast/styles.css'
  ]);
  for (const asset of ['recast/index.html', 'recast/styles.css']) manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  assert.deepEqual(manifestFiles.filter(asset => asset.startsWith('matchseam/')).sort(), [
    'matchseam/app.mjs', 'matchseam/continuous.mjs', 'matchseam/engine.mjs', 'matchseam/index.html',
    'matchseam/sheet.mjs', 'matchseam/styles.css', 'matchseam/svg-import.mjs', 'matchseam/two-pieces.svg'
  ]);
  for (const asset of ['matchseam/index.html', 'matchseam/styles.css', 'matchseam/two-pieces.svg']) manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  for (const asset of ['commonshade.html', 'lab/portal.css', 'lab/lab-mark.svg', 'floatkeeper/full.html', 'floatkeeper/full-ui.css']) {
    assert.ok(manifestFiles.includes(asset));
    manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  }
  for (const asset of ['mapmargin/data.json', 'mapmargin/index.html', 'mapmargin/source.json', 'mapmargin/styles.css']) {
    manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  }
  for (const asset of ['nextedition/index.html', 'nextedition/styles.css']) {
    manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  }
  for (const asset of ['fourdays/index.html', 'fourdays/styles.css']) {
    manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  }
  for (const asset of ['hotspotledger/index.html', 'hotspotledger/styles.css', 'hotspotledger/data.csv', 'hotspotledger/data.json']) {
    manifestFiles.splice(manifestFiles.indexOf(asset), 1);
  }
  assert.deepEqual([...manifestFiles].sort(), [...productionModules, 'index.html', 'styles.css', 'try.html', 'favicon.svg', 'phaseweave/index.html', 'phaseweave/styles.css', 'downstream/index.html', 'downstream/styles.css', 'hysterprint/index.html', 'hysterprint/styles.css', 'oneflash/index.html', 'oneflash/styles.css', 'skyturn/index.html', 'skyturn/styles.css', 'aperture/index.html', 'aperture/kepler8-excerpt.json', 'aperture/styles.css', 'cotide/data.json', 'cotide/index.html', 'cotide/styles.css', 'manyrings/index.html', 'manyrings/styles.css', 'readscope/index.html', 'readscope/styles.css', 'coshare/index.html', 'coshare/styles.css', 'coshare/visuals.css', 'coshare/favicon.svg', 'cutoff/index.html', 'cutoff/styles.css', 'cutoff/measurement.tsv', 'namepassage/index.html', 'namepassage/styles.css', 'namepassage/stages.css', 'namepassage/receiver.html', 'namepassage/receiver.css', 'seamjoin/index.html', 'seamjoin/styles.css', 'mixshift/index.html', 'mixshift/styles.css', 'coalesce/index.html', 'coalesce/styles.css', 'rateflip/index.html', 'rateflip/styles.css', 'orbit/index.html', 'orbit/styles.css', 'pairing/index.html', 'pairing/styles.css', 'probe/index.html', 'probe/styles.css', 'probe/witness.css', 'contradict/index.html', 'contradict/styles.css', 'range/index.html', 'range/styles.css', 'range/data.json', 'range/records.json', 'range/pbdb-response.json', 'range/pbdb-strat-response.json', 'range/stratigraphy.json', 'samebottle/data.json', 'samebottle/index.html', 'samebottle/styles.css', 'sameorder/index.html', 'sameorder/styles.css', 'borrowedcause/index.html', 'borrowedcause/styles.css', 'oneseat/index.html', 'oneseat/styles.css', 'phaseknots/index.html', 'phaseknots/styles.css', 'sameview/index.html', 'sameview/styles.css', 'floatkeeper/index.html', 'floatkeeper/styles.css', 'inkback/index.html', 'inkback/styles.css', 'keytravel/index.html', 'keytravel/styles.css', 'keytravel/data.json', 'passwise/index.html', 'passwise/styles.css', 'driftline/index.html', 'driftline/styles.css', 'driftline/data.json', 'driftline/data/D3901907_010.nc', 'driftline/data/D3901907_050.nc', 'driftline/data/D3901907_120.nc', 'magnitude/index.html', 'magnitude/styles.css', 'magnitude/data.json', 'magnitude/catalog.geojson', 'timeseam/index.html', 'timeseam/styles.css', 'timeseam/data.json', 'timeseam/leap-seconds.list', 'waytrace/index.html', 'waytrace/styles.css', 'waytrace/data.json', 'waytrace/data/bremen-latest.osm.pbf', 'reref/index.html', 'reref/styles.css', 'reref/data.json', 'reref/data/S001R04.edf', 'loopback/index.html', 'loopback/styles.css', 'loopback/data.json', 'loopback/data/discharge.csv', 'loopback/data/gage-height.csv', 'interbeat/index.html', 'interbeat/styles.css', 'interbeat/data.json', 'interbeat/data/100.hea', 'interbeat/data/100.dat', 'interbeat/data/100.atr', 'interleave/index.html', 'interleave/styles.css', 'probeledger/index.html', 'probeledger/styles.css', 'factorledger/index.html', 'factorledger/styles.css', 'boundaryledger/index.html', 'boundaryledger/styles.css'].sort());
  assert.ok(!manifestFiles.includes('sw.js'), 'the worker must not hash or cache itself');
  assert.ok(worker.ASSETS.includes('./'), 'root alias must remain available for offline navigation');
  assert.ok(manifestFiles.includes('offline.mjs'));
  assert.ok(manifestFiles.includes('worker.mjs'));
  assert.equal(new Set(worker.ASSET_URLS).size, worker.ASSETS.length, 'manifest entries must be unique');

  for (const relativePath of productionModules) {
    const source = await readFile(path.join(publicRoot, relativePath), 'utf8');
    const references = [
      ...source.matchAll(/(?<!['"])\b(?:from\s*|import\s*(?:\(\s*)?)['"]([^'"]+)['"]/g),
      ...source.matchAll(/new\s+URL\(\s*['"]([^'"]+\.mjs)['"]/g)
    ];
    for (const match of references) {
      const dependency = new URL(match[1], new URL(relativePath, scopeUrl)).href;
      assert.ok(worker.ASSET_URLS.includes(dependency), `${relativePath} imports uncached resource ${match[1]}`);
    }
  }
  const html = await readFile(path.join(publicRoot, 'commonshade.html'), 'utf8');
  assert.equal((html.match(/id="offline-panel"/g) ?? []).length, 1, 'offline preparation must have one discoverable control');
  assert.ok(html.indexOf('id="offline-panel"') < html.indexOf('class="model-strip"'), 'offline preparation must appear before the model canvas on first visit');
  for (const page of ['index.html', 'try.html', 'phaseweave/index.html', 'downstream/index.html', 'hysterprint/index.html', 'oneflash/index.html', 'loopback/index.html', 'interbeat/index.html', 'interleave/index.html', 'probeledger/index.html', 'factorledger/index.html', 'boundaryledger/index.html', 'samebottle/index.html', 'sameorder/index.html', 'borrowedcause/index.html', 'oneseat/index.html', 'phaseknots/index.html', 'sameview/index.html', 'floatkeeper/index.html', 'inkback/index.html', 'keytravel/index.html', 'passwise/index.html', 'palimlight/index.html', 'notefork/index.html']) {
    const source = await readFile(path.join(publicRoot, page), 'utf8');
    const pageUrl = new URL(page, scopeUrl);
    for (const match of source.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["']/g)) {
      if (match[1].startsWith('data:')) continue;
      assert.ok(worker.ASSET_URLS.includes(new URL(match[1], pageUrl).href), `${page} references uncached resource ${match[1]}`);
    }
  }
});

test('offline UI probes updates and explains a waiting edition without taking control', () => {
  assert.match(offlineUiSource, /registration\.update\(\)/, 'existing registrations must check for a newer worker');
  assert.match(offlineUiSource, /registration\.waiting/, 'the UI must distinguish a prepared waiting edition');
  assert.match(offlineUiSource, /addEventListener\('updatefound'/, 'installation progress must be observable');
  assert.match(offlineUiSource, /visibilitychange/, 'returning to a tab must refresh waiting status');
  assert.doesNotMatch(workerSource, /skipWaiting\s*\(|clients\.claim\s*\(/, 'an update must not take over an active editing session');
});

function mountOfflineUi({ active, waiting = null, installing = null } = {}) {
  const elements = new Map(['#offline-prepare', '#offline-status', '#offline-panel'].map((selector) => [selector, {
    disabled: false,
    dataset: {},
    textContent: '',
    listeners: new Map(),
    addEventListener(type, listener) {
      const group = this.listeners.get(type) ?? [];
      group.push(listener);
      this.listeners.set(type, group);
    },
    async emit(type, event = {}) {
      return Promise.all((this.listeners.get(type) ?? []).map((listener) => listener(event)));
    }
  }]));
  const document = {
    visibilityState: 'visible',
    querySelector(selector) { return elements.get(selector); },
    listeners: new Map(),
    addEventListener(type, listener) { this.listeners.set(type, listener); }
  };
  const registration = {
    scope: scopeUrl,
    active,
    waiting,
    installing,
    updateCalls: 0,
    listeners: new Map(),
    addEventListener(type, listener) { this.listeners.set(type, listener); },
    async update() { this.updateCalls += 1; }
  };
  let registerCalls = 0;
  let activeStatusRequests = 0;
  let waitingStatusRequests = 0;
  let repairRequests = 0;
  const makeWorker = (version, state) => ({
    state,
    postMessage(message, ports) {
      if (message.type === 'COMMONSHADE_OFFLINE_REPAIR') repairRequests += 1;
      if (message.type === 'COMMONSHADE_OFFLINE_STATUS') {
        if (state === 'active') activeStatusRequests += 1;
        if (state === 'waiting') waitingStatusRequests += 1;
        ports[0].peer.onmessage({ data: {
          type: message.type,
          ready: true,
          version,
          assetCount: 35
        } });
      }
    }
  });
  const channel = class MessageChannel {
    constructor() {
      this.port1 = { close() {} };
      this.port2 = { peer: this.port1 };
    }
  };
  const navigator = {
    onLine: true,
    serviceWorker: {
      async getRegistration() { return registration; },
      async register() { registerCalls += 1; return registration; },
      ready: Promise.resolve(registration),
      addEventListener() {}
    }
  };
  const window = {
    isSecureContext: true,
    caches: {},
    setTimeout(callback) { return setTimeout(callback, 1000); },
    clearTimeout,
    addEventListener() {}
  };
  const source = offlineUiSource.replaceAll('import.meta.url', "'https://example.test/commonshade/demo/offline.mjs'");
  vm.runInNewContext(source, {
    document,
    navigator,
    window,
    caches: {},
    MessageChannel: channel,
    URL,
    Promise
  });
  return {
    document,
    elements,
    registration,
    counters: () => ({ registerCalls, activeStatusRequests, waitingStatusRequests, repairRequests })
  };
}

test('offline UI distinguishes a complete waiting edition from the active cached edition', async () => {
  const view = mountOfflineUi({
    active: { postMessage: () => assert.fail('waiting edition status must not claim the active cache') },
    waiting: {
      postMessage(message, ports) {
        ports[0].peer.onmessage({ data: {
          type: message.type, ready: true, version: 'newer-version', assetCount: 35
        } });
      }
    }
  });

  await new Promise((resolve) => setImmediate(resolve));

  assert.match(view.elements.get('#offline-status').textContent, /新版离线文件已准备.*newer-version.*本页撤销和 A\/B.*导出 JSON.*关闭旧标签重开/);
  assert.equal(view.elements.get('#offline-panel').dataset.ready, 'waiting');
  assert.equal(view.elements.get('#offline-prepare').disabled, false);
  assert.equal(view.counters().registerCalls, 0, 'checking a visit must not opt in by registering');
});

test('offline UI does not report the active version as incompatible while an update is installing', async () => {
  const active = { postMessage() { assert.fail('active worker must not be repaired during new edition install'); } };
  const view = mountOfflineUi({ active, installing: { state: 'installing' } });

  await new Promise((resolve) => setImmediate(resolve));
  assert.match(view.elements.get('#offline-status').textContent, /新版正在下载/);

  await view.elements.get('#offline-prepare').emit('click');

  assert.match(view.elements.get('#offline-status').textContent, /新版正在下载并核对完整程序文件/);
  assert.equal(view.counters().repairRequests, 0);
});

test('shell version equals the first 12 hex characters of its content digest', async () => {
  const { worker } = createHarness();
  const expectedVersion = await shellDigest(worker);
  assert.match(worker.VERSION, /^[a-f0-9]{12}$/, 'set VERSION to the first 12 hex characters of the shell digest');
  assert.equal(worker.VERSION, expectedVersion, `shell changed; update public/sw.js VERSION to ${expectedVersion}`);
});

test('shell verification accepts Windows CRLF copies of text assets', async () => {
  const base = createHarness();
  const setup = createHarness({ installedAssets: new Set(shellUrls(base.worker)), version: base.worker.VERSION });
  const excerpt = await readFile(path.join(publicRoot, 'aperture', 'kepler8-excerpt.json'), 'utf8');
  const windowsExcerpt = excerpt.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n');
  setup.network.modifiedFiles.set('aperture/kepler8-excerpt.json', Buffer.from(windowsExcerpt));

  await assert.doesNotReject(setup.dispatch('install'));
  assert.equal(setup.stores.get(setup.worker.CACHE_NAME).entries.size, setup.worker.ASSETS.length);
});

test('install revalidates the complete shell before writing the offline cache', async () => {
  const base = createHarness();
  const setup = createHarness({
    installedAssets: new Set(shellUrls(base.worker)),
    version: await shellDigest(base.worker)
  });

  await setup.dispatch('install');

  const cache = setup.stores.get(setup.worker.CACHE_NAME);
  assert.ok(cache);
  assert.equal(cache.entries.size, setup.worker.ASSETS.length);
  assert.equal(setup.installRequests.length, setup.worker.ASSETS.length - 1);
  assert.deepEqual(
    setup.installRequests.map((item) => item.url).sort(),
    setup.worker.ASSET_URLS.filter((url) => url !== new URL('./', scopeUrl).href).sort()
  );
  assert.equal(setup.networkCalls.length, setup.worker.ASSETS.length - 1, 'the root alias reuses index.html bytes');
  assert.ok(setup.installRequests.every((item) => item.cache === 'no-cache'));
  assert.equal(setup.cacheOpens.length, 1, 'verified bytes are written only after the shell digest matches');
  assert.deepEqual(setup.lifecycleCalls, []);
});

test('a normal update transfers only changed assets when the HTTP cache revalidates unchanged files', async () => {
  const previous = createHarness({installedAssets: new Set(shellUrls(createHarness().worker))});
  await previous.dispatch('install');
  const changedFiles = new Map([['styles.css', Buffer.from('updated stylesheet')]]);
  const version = await shellDigest(previous.worker, changedFiles);
  const update = createHarness({installedAssets: new Set(shellUrls(previous.worker)),
    version, cacheStores: previous.stores, httpCache: previous.network.httpCache});
  update.network.modifiedFiles = changedFiles;

  await update.dispatch('install');

  assert.equal(update.installRequests.length, update.worker.ASSETS.length - 1);
  assert.ok(update.installRequests.every(request => request.cache === 'no-cache'));
  assert.deepEqual(update.network.transferredFiles, ['styles.css']);
  assert.equal(update.stores.get(update.worker.CACHE_NAME).entries.size, update.worker.ASSETS.length);
});

test('a weak revalidation mismatch retries the complete shell with reload before accepting it', async () => {
  const previous = createHarness({installedAssets: new Set(shellUrls(createHarness().worker))});
  await previous.dispatch('install');
  const changedFiles = new Map([['styles.css', Buffer.from('same-time replacement bytes')]]);
  const version = await shellDigest(previous.worker, changedFiles);
  const update = createHarness({installedAssets: new Set(shellUrls(previous.worker)),
    version, cacheStores: previous.stores, httpCache: previous.network.httpCache});
  update.network.modifiedFiles = changedFiles;
  update.network.staleRevalidatedFiles.add('styles.css');

  await update.dispatch('install');

  const assetCount = update.worker.ASSETS.length - 1;
  assert.equal(update.installRequests.length, 2 * assetCount);
  assert.ok(update.installRequests.slice(0, assetCount).every(request => request.cache === 'no-cache'));
  assert.ok(update.installRequests.slice(assetCount).every(request => request.cache === 'reload'));
  assert.equal(update.network.transferredFiles.length, assetCount);
  assert.equal(update.stores.get(update.worker.CACHE_NAME).entries.size, update.worker.ASSETS.length);
});

test('failed shell install rejects without removing the last good edition', async () => {
  const assets = shellUrls(createHarness().worker);
  const old = createHarness({ version: '111111111111' });
  old.stores.set(old.worker.CACHE_NAME, { entries: new Map([['sentinel', { url: 'sentinel' }]]) });
  const oldEntries = [...old.stores.get(old.worker.CACHE_NAME).entries];
  const setup = createHarness({
    installedAssets: new Set(assets.slice(0, -1)),
    version: '222222222222',
    cacheStores: old.stores
  });

  await assert.rejects(setup.dispatch('install'), /NETWORK_ERROR/);
  assert.equal(setup.installRequests.length, assets.length - 1, 'repair fetches the complete canonical file list');
  assert.equal(setup.networkCalls.length, assets.length - 1);
  assert.ok(!setup.stores.has(setup.worker.CACHE_NAME), 'failed verification opens no cache and writes nothing');
  assert.deepEqual([...old.stores.get(old.worker.CACHE_NAME).entries], oldEntries);
  assert.deepEqual(setup.deletions, []);
  assert.deepEqual(setup.lifecycleCalls, []);
});

test('activation removes only older caches for this exact scope', async () => {
  const setup = createHarness();
  const current = setup.worker.CACHE_NAME;
  const olderSameScope = `${setup.worker.CACHE_PREFIX}111111111111`;
  const retained = [
    current,
    'commonshade-offline:https://example.test/:111111111111',
    'commonshade-offline:https://example.test/commonshade/:111111111111',
    'commonshade-offline:https://example.test/commonshade/demo/child/:111111111111',
    'commonshade-offline:https://example.test/commonshade/demo-other/:111111111111',
    'commonshade-offline:https://elsewhere.test/commonshade/demo/:111111111111',
    'another-app-cache'
  ];
  setup.stores.set(olderSameScope, { entries: new Map() });
  retained.forEach((name) => setup.stores.set(name, { entries: new Map() }));

  await setup.dispatch('activate');

  assert.deepEqual(setup.deletions, [olderSameScope]);
  assert.deepEqual(new Set(setup.stores.keys()), new Set(retained));
  assert.deepEqual(setup.lifecycleCalls, []);
});

test('new editions read only their own cache and never claim active clients', async () => {
  const completeWorker = createHarness().worker;
  const completeAssets = new Set(shellUrls(completeWorker));
  const first = createHarness({ version: '111111111111' });
  const oldName = first.worker.CACHE_NAME;
  const indexUrl = new URL('./index.html', scopeUrl).href;
  first.stores.set(oldName, { entries: new Map([[indexUrl, { edition: 'old' }]]) });
  const second = createHarness({
    installedAssets: completeAssets,
    version: await shellDigest(completeWorker),
    cacheStores: first.stores
  });
  const beforeInstall = await second.dispatch('fetch', { request: request(indexUrl) });
  assert.equal(beforeInstall.resolvedResponse.edition, 'network', 'must not fall back to an older shell');
  assert.equal(second.stores.size, 1, 'a cache miss must not create another edition cache');

  second.network.edition = 'new';
  await second.dispatch('install');
  second.network.online = false;
  second.network.online = false;
  const oldResponse = await first.dispatch('fetch', { request: request(indexUrl) });
  const newResponse = await second.dispatch('fetch', { request: request(indexUrl) });
  assert.equal(oldResponse.resolvedResponse.edition, 'old');
  assert.equal(newResponse.resolvedResponse.edition, 'new');
  assert.notEqual(second.worker.CACHE_NAME, oldName);
  assert.deepEqual(first.lifecycleCalls, []);
  assert.deepEqual(second.lifecycleCalls, []);
});

test('scope-relative shell URLs work at the origin root and GitHub Pages subdirectories', async () => {
  const scopes = ['https://example.test/', scopeUrl, 'https://example.test/a%20b/commonshade/'];
  const names = new Set();
  for (const scope of scopes) {
    const base = createHarness({ scope });
    const setup = createHarness({
      scope,
      installedAssets: new Set(shellUrls(base.worker, scope)),
      version: await shellDigest(base.worker)
    });
    names.add(setup.worker.CACHE_NAME);
    await setup.dispatch('install');
    setup.network.online = false;
    const callsBefore = setup.networkCalls.length;
    for (const url of setup.worker.ASSET_URLS) {
      assert.ok(url.startsWith(scope), `asset escaped its scope: ${url}`);
      const event = await setup.dispatch('fetch', { request: request(url) });
      assert.ok(event.response, `shell resource was not intercepted: ${url}`);
      assert.equal(event.resolvedResponse.url, url === new URL('./', scope).href
        ? new URL('./index.html', scope).href
        : url);
    }
    assert.equal(setup.networkCalls.length, callsBefore, 'cached shell must reopen without a network request');
  }
  assert.equal(names.size, scopes.length, 'same version must have a unique cache for each scope');
});

test('navigation aliases use the shell while unrelated requests pass through', async () => {
  const base = createHarness();
  const setup = createHarness({
    installedAssets: new Set(shellUrls(base.worker)),
    version: await shellDigest(base.worker)
  });
  await setup.dispatch('install');
  const cache = setup.stores.get(setup.worker.CACHE_NAME);
  setup.networkCalls.length = 0;
  setup.network.online = false;
  const root = new URL('./', scopeUrl).href;
  const index = new URL('./index.html', scopeUrl).href;
  cache.entries.set(root, { source: 'root-shell' });
  cache.entries.set(index, { source: 'index-shell' });

  for (const suffix of ['', '?from=bookmark&scene=private']) {
    const rootNavigation = await setup.dispatch('fetch', { request: request(`${root}${suffix}`, { mode: 'navigate' }) });
    const indexNavigation = await setup.dispatch('fetch', { request: request(`${index}${suffix}`, { mode: 'navigate' }) });
    assert.equal(rootNavigation.resolvedResponse.source, 'root-shell');
    assert.equal(indexNavigation.resolvedResponse.source, 'index-shell');
  }

  const moduleUrl = new URL('./app.mjs', scopeUrl).href;
  cache.entries.set(moduleUrl, { source: 'app-shell' });
  const moduleRequest = await setup.dispatch('fetch', { request: request(moduleUrl) });
  assert.equal(moduleRequest.resolvedResponse.source, 'app-shell');

  const passthrough = [
    request(new URL('./examples/courtyard-report.html', scopeUrl).href, { mode: 'navigate' }),
    request(new URL('./examples/courtyard-resilience.json', scopeUrl).href),
    request(new URL('./__two-sail-phase-preview.svg', scopeUrl).href),
    request(new URL('./some-page.html', scopeUrl).href, { mode: 'navigate' }),
    request(new URL('./download.html', scopeUrl).href),
    request(`${root}?scene=private`),
    request(`${moduleUrl}?cache-bust=1`),
    request(`${index}?cache-bust=1`),
    request(new URL('./user-project.json', scopeUrl).href),
    request(new URL('./sw.js', scopeUrl).href),
    request(new URL('./app.mjs', 'https://example.test/elsewhere/').href, { mode: 'navigate' }),
    request('https://elsewhere.test/commonshade/demo/', { mode: 'navigate' }),
    request('https://example.test/commonshade/demo-other/', { mode: 'navigate' }),
    request('https://example.test/commonshade/demo', { mode: 'navigate' }),
    request('https://example.test/', { mode: 'navigate' }),
    request(moduleUrl, { method: 'POST' }),
    request(moduleUrl, { method: 'HEAD' })
  ];
  for (const item of passthrough) {
    const event = await setup.dispatch('fetch', { request: item });
    assert.equal(event.response, undefined);
  }
  assert.deepEqual(setup.networkCalls, []);
});

test('the released Hotspot module editions reuse only their verified canonical offline bytes', async () => {
  const setup = createHarness();
  const html = await readFile(path.join(publicRoot, 'hotspotledger/index.html'), 'utf8');
  const app = await readFile(path.join(publicRoot, 'hotspotledger/app.mjs'), 'utf8');
  const modulePath = 'hotspotledger/' + html.match(/src="\.\/(app\.mjs\?v=[^"]+)"/)[1];
  const workerPath = 'hotspotledger/' + app.match(/new Worker\('\.\/(worker\.mjs\?v=[^']+)'/)[1];
  const cache = await setup.caches.open(setup.worker.CACHE_NAME);
  for (const relative of [modulePath, workerPath]) {
    const canonical = new URL(relative.split('?')[0], scopeUrl).href;
    cache.entries.set(canonical, { source: relative });
    setup.network.online = false;
    const event = await setup.dispatch('fetch', { request: request(new URL(relative, scopeUrl).href) });
    assert.equal(event.resolvedResponse.source, relative);
    for (const suffix of ['?v=unknown', '?v=6f18998&other=1']) {
      const unknown = await setup.dispatch('fetch', { request: request(canonical + suffix) });
      assert.equal(unknown.response, undefined);
    }
  }
  assert.deepEqual(setup.networkCalls, []);
});

test('cached asset misses fetch without opportunistic writes', async () => {
  const setup = createHarness();
  const target = new URL('./app.mjs', scopeUrl).href;
  const original = request(target);
  setup.network.fetchOverride = async (item) => ({ url: item.url, source: 'network' });

  const event = await setup.dispatch('fetch', { request: original });

  assert.equal(event.resolvedResponse.source, 'network');
  assert.deepEqual(setup.networkCalls, [original]);
  assert.equal(setup.stores.size, 0);

  setup.stores.set(setup.worker.CACHE_NAME, { entries: new Map() });
  const query = request(`${scopeUrl}?from=bookmark`, { mode: 'navigate' });
  await setup.dispatch('fetch', { request: query });
  assert.equal(setup.networkCalls.at(-1), query, 'network fallback must retain the original navigation');
  assert.equal(setup.stores.get(setup.worker.CACHE_NAME).entries.size, 0);

  setup.network.online = false;
  await assert.rejects(setup.dispatch('fetch', { request: original }), /offline/);
  assert.equal(setup.stores.get(setup.worker.CACHE_NAME).entries.size, 0);
});

test('status message reports full-shell completeness and metadata only', async () => {
  const base = createHarness();
  const urls = shellUrls(base.worker);
  const version = await shellDigest(base.worker);
  const complete = createHarness({ installedAssets: new Set(urls), version });
  await complete.dispatch('install');
  const response = { value: null, postMessage(value) { this.value = structuredClone(value); } };
  await complete.dispatch('message', {
    data: {
      type: 'COMMONSHADE_OFFLINE_STATUS',
      get scene() { throw new Error('status must not access scene data'); }
    },
    source: { postMessage() { throw new Error('reply must use the supplied MessagePort'); } },
    ports: [response]
  });
  assert.deepEqual(response.value, {
    type: 'COMMONSHADE_OFFLINE_STATUS',
    ready: true,
    version: complete.worker.VERSION,
    assetCount: complete.worker.ASSETS.length
  });

  const partial = createHarness({ installedAssets: new Set(urls), version });
  await partial.dispatch('install');
  const partialCache = partial.stores.get(partial.worker.CACHE_NAME);
  partial.networkCalls.length = 0;
  partial.network.online = false;
  for (const url of urls) {
    const cached = partialCache.entries.get(url);
    partialCache.entries.delete(url);
    const partialResponse = { value: null, postMessage(value) { this.value = structuredClone(value); } };
    await partial.dispatch('message', {
      data: { type: 'COMMONSHADE_OFFLINE_STATUS' },
      ports: [partialResponse]
    });
    assert.equal(partialResponse.value.ready, false, `status ignored missing shell resource: ${url}`);
    assert.equal(partialResponse.value.assetCount, partial.worker.ASSETS.length);
    assert.equal(partialCache.entries.size, urls.length - 1, 'status must not repopulate a partial cache');
    partialCache.entries.set(url, cached);
  }
  assert.deepEqual(partial.networkCalls, []);
});

test('status does not mistake an older cache for the current edition or create an empty cache', async () => {
  const older = createHarness({ version: '111111111111' });
  older.stores.set(older.worker.CACHE_NAME, { entries: new Map([[new URL('./index.html', scopeUrl).href, {}]]) });
  const setup = createHarness({ version: '222222222222', cacheStores: older.stores });
  const response = { value: null, postMessage(value) { this.value = structuredClone(value); } };
  await setup.dispatch('message', {
    data: { type: 'COMMONSHADE_OFFLINE_STATUS' },
    ports: [response]
  });
  assert.equal(response.value.ready, false);
  assert.equal(response.value.version, '222222222222');
  assert.equal(setup.stores.size, 1);
  assert.deepEqual(setup.networkCalls, []);
});

test('repair verifies all bytes before writes and can retry the same version', async () => {
  const base = createHarness();
  const urls = shellUrls(base.worker);
  const setup = createHarness({
    installedAssets: new Set(urls),
    version: await shellDigest(base.worker)
  });
  setup.network.modifiedFiles.set('styles.css', Buffer.from('changed deployment bytes'));
  const mismatch = { value: null, postMessage(value) { this.value = structuredClone(value); } };

  await setup.dispatch('message', {
    data: { type: 'COMMONSHADE_OFFLINE_REPAIR' },
    ports: [mismatch]
  });

  assert.deepEqual(mismatch.value, {
    type: 'COMMONSHADE_OFFLINE_REPAIR',
    status: 'VERSION_UNAVAILABLE',
    version: setup.worker.VERSION,
    assetCount: setup.worker.ASSETS.length
  });
  assert.equal(setup.cacheOpens.length, 0, 'a digest mismatch must not open or write a cache');
  assert.equal(setup.stores.size, 0);
  assert.equal(setup.networkCalls.length, 2 * (setup.worker.ASSETS.length - 1));
  assert.ok(setup.networkCalls.slice(0, setup.worker.ASSETS.length - 1).every(item => item.cache === 'no-cache'));
  assert.ok(setup.networkCalls.slice(setup.worker.ASSETS.length - 1).every(item => item.cache === 'reload'));

  setup.network.modifiedFiles.clear();
  setup.network.httpCache.delete('styles.css');
  const retry = { value: null, postMessage(value) { this.value = structuredClone(value); } };
  await setup.dispatch('message', {
    data: { type: 'COMMONSHADE_OFFLINE_REPAIR' },
    ports: [retry]
  });
  assert.equal(retry.value.status, 'ready');
  assert.equal(retry.value.version, setup.worker.VERSION);
  assert.equal(setup.stores.get(setup.worker.CACHE_NAME).entries.size, setup.worker.ASSETS.length);
  assert.equal(setup.cacheOpens.length, 1);
  assert.equal(setup.networkCalls.length, 3 * (setup.worker.ASSETS.length - 1));

  const cache = setup.stores.get(setup.worker.CACHE_NAME);
  const root = cache.entries.get(new URL('./', scopeUrl).href);
  const index = cache.entries.get(new URL('./index.html', scopeUrl).href);
  assert.deepEqual(new Uint8Array(await root.arrayBuffer()), new Uint8Array(await index.arrayBuffer()));
});

test('concurrent repairs share one verified fetch and never report ready early', async () => {
  const base = createHarness();
  const setup = createHarness({
    installedAssets: new Set(shellUrls(base.worker)),
    version: await shellDigest(base.worker)
  });
  let releaseNetwork;
  setup.network.gate = new Promise((resolve) => { releaseNetwork = resolve; });
  const first = { value: null, postMessage(value) { this.value = structuredClone(value); } };
  const second = { value: null, postMessage(value) { this.value = structuredClone(value); } };
  const firstRepair = setup.dispatch('message', {
    data: { type: 'COMMONSHADE_OFFLINE_REPAIR' },
    ports: [first]
  });
  const secondRepair = setup.dispatch('message', {
    data: { type: 'COMMONSHADE_OFFLINE_REPAIR' },
    ports: [second]
  });
  assert.equal(setup.networkCalls.length, setup.worker.ASSETS.length - 1);

  const earlyStatus = { value: null, postMessage(value) { this.value = structuredClone(value); } };
  await setup.dispatch('message', {
    data: { type: 'COMMONSHADE_OFFLINE_STATUS' },
    ports: [earlyStatus]
  });
  assert.equal(earlyStatus.value.ready, false);
  assert.equal(setup.cacheOpens.length, 0);
  assert.equal(setup.stores.size, 0);

  releaseNetwork();
  await Promise.all([firstRepair, secondRepair]);
  assert.equal(first.value.status, 'ready');
  assert.equal(second.value.status, 'ready');
  assert.equal(setup.networkCalls.length, setup.worker.ASSETS.length - 1);
  assert.equal(setup.cacheOpens.length, 1);
  assert.equal(setup.stores.get(setup.worker.CACHE_NAME).entries.size, setup.worker.ASSETS.length);
});

test('repair maps network and cache failures to their message status codes', async () => {
  const base = createHarness();
  const options = {
    installedAssets: new Set(shellUrls(base.worker)),
    version: await shellDigest(base.worker)
  };
  const offline = createHarness(options);
  offline.network.online = false;
  const networkReply = { value: null, postMessage(value) { this.value = structuredClone(value); } };
  await offline.dispatch('message', {
    data: { type: 'COMMONSHADE_OFFLINE_REPAIR' },
    ports: [networkReply]
  });
  assert.equal(networkReply.value.status, 'NETWORK_ERROR');
  assert.equal(offline.cacheOpens.length, 0);
  assert.equal(offline.stores.size, 0);

  const storage = createHarness(options);
  storage.network.failStorage = true;
  const storageReply = { value: null, postMessage(value) { this.value = structuredClone(value); } };
  await storage.dispatch('message', {
    data: { type: 'COMMONSHADE_OFFLINE_REPAIR' },
    ports: [storageReply]
  });
  assert.equal(storageReply.value.status, 'STORAGE_ERROR');
  assert.equal(storage.cacheOpens.length, 1);
  assert.equal(storage.stores.size, 0);
});

test('unrecognized messages and status requests without a MessagePort are ignored', async () => {
  const setup = createHarness();
  const port = { postMessage() { assert.fail('unexpected message response'); } };
  for (const properties of [
    { data: { type: 'SOMETHING_ELSE' }, ports: [port] },
    { data: null, ports: [port] },
    { data: { type: 'COMMONSHADE_OFFLINE_STATUS' }, ports: [] },
    { data: { type: 'COMMONSHADE_OFFLINE_STATUS' } }
  ]) {
    await setup.dispatch('message', properties);
  }
  assert.equal(setup.stores.size, 0);
  assert.deepEqual(setup.cacheReads, []);
  assert.deepEqual(setup.networkCalls, []);
});

test('status reports not ready when cache reads fail', async () => {
  const setup = createHarness();
  setup.caches.match = async () => { throw new Error('cache storage unavailable'); };
  const response = { value: null, postMessage(value) { this.value = structuredClone(value); } };
  await setup.dispatch('message', {
    data: { type: 'COMMONSHADE_OFFLINE_STATUS' },
    ports: [response]
  });
  assert.equal(response.value.ready, false);
  assert.deepEqual(setup.networkCalls, []);
});
