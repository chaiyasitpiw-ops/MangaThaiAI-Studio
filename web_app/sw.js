// Hanru — Offline-First Service Worker v7.6.1
const CACHE_NAME = 'hanru-v7.6.1';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/app.css',
  './js/db.js',
  './js/slang.js',
  './js/canvas-renderer.js',
  './js/translator-gemini.js',
  './js/cloud-actions.js',
  './js/translation-reliability.js',
  './js/ocr-paddle.js',
  './js/translator-offline.js',
  './js/url-fetcher.js',
  './js/browser-tabs.js',
  './js/reader-editor.js',
  './js/app.js',
  './assets/hanru-192.png',
  './assets/hanru-512.png',
  './assets/hanru-apple-touch.png',
  './assets/demo_page_1.jpg'
];

const assetUrls = CORE_ASSETS.map(asset => new URL(asset, self.registration.scope).href);
const shellUrl = new URL('index.html', self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    for (const url of assetUrls) {
      const response = await fetch(url, { cache: 'reload' });
      if (!response.ok) throw new Error('Missing app asset: ' + url);
      await cache.put(url, response);
    }
    if (!(await cache.match(shellUrl))) throw new Error('Offline shell missing at ' + shellUrl + '; cached: ' + (await cache.keys()).map(r => r.url).join(', '));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE_NAME && /^(hanru|mangathai-x)-v/.test(k)).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Serve the shell and modules from the same installed release, even on cold offline launches.
  const isShell = req.mode === 'navigate' &&
    (url.pathname === new URL(self.registration.scope).pathname || url.pathname === new URL(shellUrl).pathname);
  if (isShell || assetUrls.includes(url.href)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const key = isShell ? shellUrl : url.href;
      const stored = await cache.match(key);
      if (stored) return stored;
      const response = await fetch(req);
      if (response.ok) await cache.put(key, response.clone());
      return response;
    })());
    return;
  }

  const isApi =
    url.hostname.includes('generativelanguage.googleapis.com') ||
    url.hostname.includes('translate.googleapis.com') ||
    url.hostname.includes('api.mymemory.translated.net') ||
    url.hostname.includes('api.mangadex.org') ||
    url.hostname.includes('mangadex.network') ||
    url.hostname.includes('huggingface.co') ||
    url.hostname.includes('cdn.hf.co') ||
    url.hostname.includes('r.jina.ai') ||
    url.hostname.includes('wsrv.nl') ||
    url.hostname.includes('weserv.nl') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/image') ||
    url.pathname.startsWith('/extract');

  if (isApi) return;

  const isCdn =
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com') ||
    url.hostname.includes('cdn.jsdelivr.net');

  if (isCdn) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        }).catch(() => cached || Response.error());
      })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(async () => (await caches.match(req)) || Response.error())
    );
  }
});
