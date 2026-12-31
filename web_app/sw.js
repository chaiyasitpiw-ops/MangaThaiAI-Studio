// Hanru — Offline-First Service Worker v12.5.12
const CACHE_NAME = 'hanru-v12.5.12';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/app.css',
  './css/reading-room.css',
  './css/comfort.css',
  './js/chronology.js',
  './js/panels.js',
  './js/reader-extras.js',
  './js/comfort.js',
  './css/universe.css',
  './js/universe.js',
  './js/dom-utils.js',
  './js/modal-a11y.js',
  './js/scene-effects.js',
  './js/story-journal.js',
  './js/reading-fun.js',
  './js/reading-library.js',
  './js/reading-flow.js',
  './js/reading-study.js',
  './js/reading-art.js',
  './js/private-space.js',
  './assets/moonlight.webp',
  './assets/sunset.webp',
  './assets/shelf-cat.webp',
  './assets/comic-cover.webp',
  './assets/Kanit-Bold.woff',
  './assets/Mali-Bold.ttf',
  './js/home.js',
  './assets/open-book.svg',
  './js/db.js',
  './js/vault.js',
  './js/portable.js',
  './js/usage.js',
  './js/daily-usage.js',
  './js/story.js',
  './js/library-care.js',
  './js/books.js',
  './js/chapter-download.js',
  './js/dialogue-review.js',
  './js/chapter-queue.js',
  './js/library-tools.js',
  './js/reader-tools.js',
  './js/ocr-dispatch.js',
  './js/ocr-worker.js',
  './js/background-jobs.js',
  './js/library-backup.js',
  './js/glossary-match.js',
  './js/genre-guides.js',
  './js/source-languages.js',
  './js/slang.js',
  './js/translation-style.js',
  './js/scene-language.js',
  './js/thai-dialogue.js',
  './js/spanish-dialogue.js',
  './js/conversation.js',
  './js/language-review.js',
  './js/local-review.js',
  './js/canvas-renderer.js',
  './js/cloud-actions.js',
  './js/translation-reliability.js',
  './js/ocr-paddle.js',
  './js/translator-offline.js',
  './js/url-fetcher.js',
  './js/browser-tabs.js',
  './js/browser-recovery.js',
  './js/chapter-picker.js',
  './js/page-picker.js',
  './js/reader-editor.js',
  './js/app.js',
  './assets/hanru-192.png',
  './assets/hanru-512.png',
  './assets/hanru-apple-touch.png',
  './assets/demo_page_1.jpg'
];

// Heavy import/export vendor bundles are cached on first use instead of blocking install.
const LAZY_VENDOR_ASSETS = [
  './vendor/fflate.js',
  './vendor/pdf.js',
  './vendor/pdf.worker.js',
  './vendor/pdf-lib.js'
];

const normalizeAssetUrl = (u) => {
  const parsed = new URL(u, self.registration.scope);
  return parsed.origin + parsed.pathname;
};

const coreAssetSet = new Set(CORE_ASSETS.map(normalizeAssetUrl));
const lazyVendorSet = new Set(LAZY_VENDOR_ASSETS.map(normalizeAssetUrl));
const scopePath = new URL(self.registration.scope).pathname;
const shellUrl = normalizeAssetUrl('index.html');

// WebKit can lose CacheStorage entries between service-worker sessions. Keep
// a versioned, per-file copy of just the app shell, independent of reader data.
const webkitStorage = /AppleWebKit/i.test(self.navigator.userAgent) &&
  !/(?:Chrome|Chromium|Edg)\//i.test(self.navigator.userAgent);
let offlineFiles;
function openOfflineFiles() {
  if (!offlineFiles) offlineFiles = new Promise((resolve,reject) => {
    const request = indexedDB.open('hanru-offline-files',1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(err => { offlineFiles = null; throw err; });
  return offlineFiles;
}

async function saveOfflineFiles(entries) {
  const db = await openOfflineFiles();
  await new Promise((resolve,reject) => {
    const tx = db.transaction('files','readwrite');
    const files = tx.objectStore('files');
    for (const [url,entry] of entries) files.put(entry,[CACHE_NAME,url]);
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}

async function readOfflineFile(key) {
  const db = await openOfflineFiles();
  const entry = await new Promise((resolve,reject) => {
    const req = db.transaction('files').objectStore('files').get([CACHE_NAME,key]);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  if (entry) return new Response(entry.body,{headers:entry.headers});
}

async function pruneOfflineFiles() {
  const db = await openOfflineFiles();
  await new Promise((resolve,reject) => {
    const tx = db.transaction('files','readwrite');
    const cursor = tx.objectStore('files').openKeyCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      if (row.key[0]!==CACHE_NAME) tx.objectStore('files').delete(row.key);
      row.continue();
    };
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}

self.addEventListener('message', event => {
  const port=event.ports?.[0];
  if (event.data!=='check-core' || !port) return;
  event.waitUntil((async()=>{
    try {
      const cache=webkitStorage ? null : await caches.open(CACHE_NAME);
      let ready=0;
      for (const key of coreAssetSet) {
        const response=webkitStorage ? await readOfflineFile(key) : await cache.match(key);
        if (response?.ok) ready++;
      }
      port.postMessage({ready,total:coreAssetSet.size,version:CACHE_NAME});
    } catch { port.postMessage(null); }
  })());
});

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = webkitStorage ? null : await caches.open(CACHE_NAME);
    const offline = [];
    const urls = [...coreAssetSet];
    const BATCH_SIZE = 6;
    for (let i = 0; i < urls.length; i += BATCH_SIZE) {
      const batch = urls.slice(i, i + BATCH_SIZE);
      await Promise.all(batch.map(async (assetUrl) => {
        const response = await fetch(assetUrl, { cache: 'reload' });
        if (!response.ok) throw new Error('Missing app asset: ' + assetUrl);
        if (webkitStorage) {
          const headers = new Headers(response.headers);
          headers.delete('content-encoding');
          headers.delete('content-length');
          offline.push([assetUrl,{headers:[...headers],body:await response.arrayBuffer()}]);
        } else {
          await cache.put(assetUrl,response);
        }
      }));
    }
    if (webkitStorage) await saveOfflineFiles(offline);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k !== CACHE_NAME && /^(hanru|mangathai-x)-v/.test(k))
        .map((k) => caches.delete(k))
    );
    try {
      indexedDB.deleteDatabase('hanru-app-shell');
    } catch {}
    if (webkitStorage) await pruneOfflineFiles().catch(()=>{});
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const normalized = url.origin + url.pathname;

  // Serve the shell and core modules from CacheStorage by normalized pathname.
  const isShell = req.mode === 'navigate' && (url.pathname === scopePath || normalized === shellUrl);
  if (isShell || coreAssetSet.has(normalized)) {
    event.respondWith((async () => {
      const key = isShell ? shellUrl : normalized;
      try {
        const cached = webkitStorage ? await readOfflineFile(key) :
          await (await caches.open(CACHE_NAME)).match(key);
        if (cached) return cached;
      } catch {}
      return fetch(req);
    })());
    return;
  }

  if (lazyVendorSet.has(normalized)) {
    event.respondWith((async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(normalized);
        if (cached) return cached;
        const res = await fetch(req);
        if (res && res.ok) {
          cache.put(normalized, res.clone()).catch(() => {});
        }
        return res;
      } catch {
        return fetch(req);
      }
    })());
    return;
  }

  const isApi =
    url.hostname === 'api.github.com' ||
    url.hostname.includes('translate.googleapis.com') ||
    url.hostname.includes('clients5.google.com') ||
    url.hostname.includes('api.mymemory.translated.net') ||
    url.hostname.includes('api.mangadex.org') ||
    url.hostname.includes('mangadex.network') ||
    url.hostname.includes('huggingface.co') ||
    url.hostname.includes('cdn.hf.co') ||
    url.hostname.includes('r.jina.ai') ||
    url.hostname.includes('wsrv.nl') ||
    url.hostname.includes('weserv.nl') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.endsWith('/quota') ||
    url.pathname.startsWith('/image') ||
    url.pathname.startsWith('/extract');

  if (isApi) return;

  const isCdn =
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com') ||
    url.hostname.includes('cdn.jsdelivr.net');

  if (isCdn) {
    event.respondWith((async () => {
      let cached;
      try {
        cached = await caches.match(req);
      } catch {}
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      } catch {
        return cached || Response.error();
      }
    })());
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          try {
            return (await caches.match(req)) || Response.error();
          } catch {
            return Response.error();
          }
        })
    );
  }
});

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data.json(); } catch {}
  const done = Number(d.done) || 0, total = Number(d.total) || 0;
  const complete = total > 0 && done === total;
  event.waitUntil(self.registration.showNotification(complete ? 'Hanru แปลเสร็จแล้ว' : done ? 'Hanru แปลได้บางหน้า' : 'Hanru ยังแปลไม่สำเร็จ', {
    body: (d.chapters ? `รวม ${Number(d.chapters)} ตอน · ` : '') + `แปลได้ ${done}/${total} หน้า · แตะเพื่อเปิดตอน`,
    icon: './assets/hanru-192.png',
    tag: 'hanru-' + (d.job || 'done'),
    data: { chapter: String(d.chapter || '') }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const chapter = event.notification.data?.chapter || '';
  const url = new URL('./', self.registration.scope);
  if (chapter) url.searchParams.set('hanruChapter', chapter);
  else url.searchParams.set('hanruLibrary', '1');
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window' });
    const win = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (win) {
      await win.focus();
      win.postMessage({ type: chapter ? 'hanru-open' : 'hanru-library', chapter });
    } else {
      await self.clients.openWindow(url.href);
    }
  })());
});
