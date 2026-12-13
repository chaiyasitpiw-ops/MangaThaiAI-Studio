// Hanru — Offline-First Service Worker v8.0.0
const CACHE_NAME = 'hanru-v8.0.0';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/app.css',
  './js/db.js',
  './js/books.js',
  './js/chapter-queue.js',
  './js/library-tools.js',
  './js/reader-tools.js',
  './js/ocr-dispatch.js',
  './js/ocr-worker.js',
  './vendor/fflate.js',
  './vendor/pdf.js',
  './vendor/pdf.worker.js',
  './vendor/pdf-lib.js',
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

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && /^(hanru|mangathai-x)-v/.test(k))
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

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
        }).catch(() => cached);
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
        .catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
    );
  }
});
