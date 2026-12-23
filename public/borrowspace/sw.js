const cachePrefix = 'everone-borrowspace:' + self.registration.scope + ':';
const cacheName = cachePrefix + 'v2';
const programPaths = ['./index.html', './styles.css', './app.mjs', './engine.mjs', './rearrange.mjs', './robustness.mjs', './worker.mjs'];
const programUrls = new Set(programPaths.map(path => new URL(path, self.location.href).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll([...programUrls])));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(cachePrefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const entryUrl = new URL('./index.html', self.location.href).href;
  const directoryUrl = new URL('./', self.location.href).href;
  const isEntry = event.request.mode === 'navigate'
    && (url.href.split('?')[0] === entryUrl || url.href.split('?')[0] === directoryUrl);
  const cacheKey = isEntry ? entryUrl : url.href;
  if (!programUrls.has(cacheKey)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const response = await fetch(event.request);
      if (response.ok) await cache.put(cacheKey, response.clone());
      return response;
    } catch {
      return (await cache.match(cacheKey)) ?? Response.error();
    }
  })());
});
