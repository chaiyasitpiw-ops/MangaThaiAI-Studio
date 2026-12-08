// Hanru — Offline-First Service Worker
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

// Some WebKit builds accept CacheStorage writes but return no entries on read-back.
// The fallback stores only versioned public app files, never the reader's library,
// translation data, configuration, or network responses from third-party sites.
const SHELL_DB = 'hanru-public-app-shell';
const SHELL_STORE = 'versions';
const appFile = file => new URL(file, self.registration.scope).href;

function openShellDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(SHELL_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(SHELL_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function shellTransaction(mode, operation) {
  const db = await openShellDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SHELL_STORE, mode);
      const request = operation(tx.objectStore(SHELL_STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function installShell() {
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(CORE_ASSETS);
    const results = await Promise.all(CORE_ASSETS.map(file => cache.match(appFile(file))));
    if (results.every(Boolean)) return;
  } catch {
    // Try the independent storage backend before allowing activation.
  }
  const files = await Promise.all(CORE_ASSETS.map(async file => {
    const url = appFile(file);
    const response = await fetch(url, { cache: 'reload', mode: 'same-origin' });
    if (response.status !== 200) throw new Error('Could not cache Hanru asset: ' + file);
    const headers = new Headers(response.headers);
    // Fetch returns decoded bytes, so skip the original transport headers.
    for (const name of ['content-encoding', 'content-length', 'transfer-encoding']) headers.delete(name);
    return [url, { headers: [...headers], bytes: await response.arrayBuffer() }];
  }));
  await shellTransaction('readwrite', store => store.put(files, CACHE_NAME));
}

let fallbackShell;
async function cachedAppFile(url) {
  try {
    const cached = await caches.match(url, {cacheName:CACHE_NAME});
    if (cached) return cached;
  } catch { /* CacheStorage can also throw during offline use. */ }
  fallbackShell ||= shellTransaction('readonly', store => store.get(CACHE_NAME))
    .then(rows => new Map(rows || [])).catch(() => { fallbackShell = null; return new Map(); });
  const saved = (await fallbackShell).get(url);
  return saved ? new Response(saved.bytes, {headers:saved.headers}) : null;
}

async function deleteOldShellRecords() {
  const db = await openShellDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SHELL_STORE, 'readwrite');
      const cursor = tx.objectStore(SHELL_STORE).openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        if (row.key !== CACHE_NAME) row.delete();
        row.continue();
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

self.addEventListener('install', event => {
  event.waitUntil(installShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  const clearCaches = caches.keys().then(keys => Promise.all(keys
    .filter(k => k !== CACHE_NAME && /^(hanru|mangathai-x)-v/.test(k))
    .map(k => caches.delete(k))));
  event.waitUntil(Promise.allSettled([clearCaches, deleteOldShellRecords()])
    .then(() => self.clients.claim()));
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
        .catch(async () => {
          const exact = await cachedAppFile(req.url);
          if (exact) return exact;
          if (req.mode === 'navigate') {
            const entry = await cachedAppFile(appFile('./index.html'));
            if (entry) return entry;
          }
          return Response.error();
        })
    );
  }
});
