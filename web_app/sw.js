// Hanru — Offline-First Service Worker v11.1.0
const CACHE_NAME = 'hanru-v11.1.0';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/app.css',
  './css/reading-room.css',
  './css/comfort.css',
  './js/comfort.js',
  './css/universe.css',
  './js/universe.js',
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
  './js/home.js',
  './assets/open-book.svg',
  './js/db.js',
  './js/vault.js',
  './js/portable.js',
  './js/usage.js',
  './js/story.js',
  './js/library-care.js',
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
  './js/background-jobs.js',
  './js/library-backup.js',
  './js/glossary-match.js',
  './js/genre-guides.js',
  './js/source-languages.js',
  './js/slang.js',
  './js/translation-style.js',
  './js/scene-language.js',
  './js/language-review.js',
  './js/canvas-renderer.js',
  './js/cloud-actions.js',
  './js/translation-reliability.js',
  './js/ocr-paddle.js',
  './js/translator-offline.js',
  './js/url-fetcher.js',
  './js/browser-tabs.js',
  './js/chapter-picker.js',
  './js/reader-editor.js',
  './js/app.js',
  './assets/hanru-192.png',
  './assets/hanru-512.png',
  './assets/hanru-apple-touch.png',
  './assets/demo_page_1.jpg'
];

const assetUrls = CORE_ASSETS.map(asset => new URL(asset, self.registration.scope).href);
const shellUrl = new URL('index.html', self.registration.scope).href;

// Keep the small application bundle in a single committed IndexedDB record.
// An offline launch can then load every module from the same installed build.
let shellDatabase;
let installedAssets;
function openShellDatabase() {
  if (!shellDatabase) shellDatabase = new Promise((resolve, reject) => {
    const request = indexedDB.open('hanru-app-shell', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('releases');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return shellDatabase;
}

async function loadInstalledAssets() {
  if (!installedAssets) {
    const db = await openShellDatabase();
    installedAssets = await new Promise((resolve, reject) => {
      const request = db.transaction('releases').objectStore('releases').get(CACHE_NAME);
      request.onsuccess = () => resolve(request.result?.assets);
      request.onerror = () => reject(request.error);
    });
  }
  return installedAssets;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const assets = {};
    await Promise.all(assetUrls.map(async url => {
      const response = await fetch(url, { cache: 'reload' });
      if (!response.ok) throw new Error('Missing app asset: ' + url);
      const headers = new Headers(response.headers);
      headers.delete('content-encoding');
      headers.delete('content-length');
      assets[url] = { headers: [...headers], body: await response.arrayBuffer() };
    }));
    const db = await openShellDatabase();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('releases', 'readwrite');
      tx.objectStore('releases').put({ assets, installedAt: Date.now() }, CACHE_NAME);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    await self.skipWaiting();
  })());
});

async function pruneOlderShells() {
  const db = await openShellDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('releases', 'readwrite');
    const store = tx.objectStore('releases');
    const current = store.get(CACHE_NAME);
    current.onsuccess = () => {
      if (!current.result) return;
      const records = store.openCursor();
      records.onsuccess = () => {
        const cursor = records.result;
        if (!cursor) return;
        if (cursor.value.installedAt < current.result.installedAt) cursor.delete();
        cursor.continue();
      };
    };
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE_NAME && /^(hanru|mangathai-x)-v/.test(k)).map(k => caches.delete(k)));
    await pruneOlderShells();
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
      const key = isShell ? shellUrl : url.href;
      const assets = await loadInstalledAssets();
      const asset = assets?.[key];
      if (!asset) return fetch(req);
      return new Response(asset.body, { headers: asset.headers });
    })());
    return;
  }

  const isApi =
    url.hostname === 'api.github.com' ||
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

self.addEventListener('push', event => {
  let d = {};
  try { d = event.data.json(); } catch {}
  const done = Number(d.done) || 0, total = Number(d.total) || 0;
  const complete = total > 0 && done === total;
  event.waitUntil(self.registration.showNotification(complete ? 'Hanru แปลเสร็จแล้ว' : done ? 'Hanru แปลได้บางหน้า' : 'Hanru ยังแปลไม่สำเร็จ', {
    body: (d.chapters ? `รวม ${Number(d.chapters)} ตอน · ` : '') + `แปลได้ ${done}/${total} หน้า · แตะเพื่อเปิดตอน`, icon: './assets/hanru-192.png',
    tag: 'hanru-'+d.job, data: {chapter: String(d.chapter || '')}
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const chapter = event.notification.data?.chapter || '';
  const url = new URL('./', self.registration.scope);
  if (chapter) url.searchParams.set('hanruChapter',chapter);
  else url.searchParams.set('hanruLibrary','1');
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({type:'window'});
    const win = wins.find(w => w.url.startsWith(self.registration.scope));
    if (win) { await win.focus(); win.postMessage({type:chapter?'hanru-open':'hanru-library',chapter}); }
    else await self.clients.openWindow(url.href);
  })());
});
