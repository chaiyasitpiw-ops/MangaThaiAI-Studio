/**
 * MangaThai X — Offline IndexedDB Storage Engine
 * Stores series, chapters, page blobs, editable bubbles, reading history, and glossaries
 * 100% locally on the user's phone / browser (zero backend server required).
 */

const DB_NAME = 'MangaThaiX_DB';
const DB_VERSION = 2;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('series')) {
        const s = db.createObjectStore('series', { keyPath: 'id' });
        s.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('chapters')) {
        const c = db.createObjectStore('chapters', { keyPath: 'id' });
        c.createIndex('seriesId', 'seriesId', { unique: false });
        c.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('pages')) {
        const p = db.createObjectStore('pages', { keyPath: 'id' });
        p.createIndex('chapterId', 'chapterId', { unique: false });
      }
      if (!db.objectStoreNames.contains('glossary')) {
        const g = db.createObjectStore('glossary', { keyPath: 'id' });
        g.createIndex('seriesId', 'seriesId', { unique: false });
      }
      if (!db.objectStoreNames.contains('ocrCache')) {
        const o = db.createObjectStore('ocrCache', { keyPath: 'key' });
        o.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('txCache')) {
        const t = db.createObjectStore('txCache', { keyPath: 'key' });
        t.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function tx(storeName, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    transaction.onabort = () => reject(transaction.error || new Error('บันทึกข้อมูลไม่สำเร็จ'));
    const store = transaction.objectStore(storeName);
    const req = fn(store);
    if (req && typeof req === 'object' && 'onsuccess' in req) {
      if (mode === 'readwrite') transaction.oncomplete = () => resolve(req.result);
      else req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } else {
      transaction.oncomplete = () => resolve(req);
      transaction.onerror = () => reject(transaction.error);
    }
  });
}

// ─── SERIES ──────────────────────────────────────────────────────────────────

export async function getAllSeries() {
  const list = await tx('series', 'readonly', (s) => s.getAll());
  return (list || []).sort((a, b) => (b.lastReadAt || b.updatedAt || 0) - (a.lastReadAt || a.updatedAt || 0));
}

export async function getSeries(id) {
  return tx('series', 'readonly', (s) => s.get(id));
}

export async function saveSeries(series) {
  const now = Date.now();
  const record = {
    id: series.id || uid('ser'),
    title: series.title || 'มังงะไม่มีชื่อ',
    coverDataUrl: series.coverDataUrl || '',
    sourceLang: series.sourceLang || 'auto',
    tone: series.tone || 'shonen',
    speakerGender: series.speakerGender || 'auto',
    createdAt: series.createdAt || now,
    updatedAt: now,
    lastReadAt: series.lastReadAt || 0,
    lastChapterId: series.lastChapterId || null,
    category: series.category || '',
    favorite: Boolean(series.favorite),
    memory: series.memory || '',
    corrections: series.corrections || [],
    isDemo: Boolean(series.isDemo)
  };
  await tx('series', 'readwrite', (s) => s.put(record));
  return record;
}

export async function deleteSeries(seriesId) {
  if (!seriesId || seriesId === '__global__') throw Error('รหัสเรื่องไม่ถูกต้อง');
  const db = await openDB();
  const removed = [];
  await new Promise((resolve,reject) => {
    const tr = db.transaction(['series','chapters','pages','glossary'], 'readwrite');
    tr.oncomplete = resolve;
    tr.onabort = () => reject(tr.error || Error('ลบเรื่องไม่ได้'));
    // Scope deletion by index. Reading the combined glossary would include shared terms.
    function deleteByIndex(table, field, value, onKey) {
      const store = tr.objectStore(table);
      const keys = store.index(field).getAllKeys(value);
      keys.onsuccess = () => {
        for (const id of keys.result) {
          onKey?.(id);
          store.delete(id);
        }
      };
    }
    deleteByIndex('chapters','seriesId',seriesId, id => {
      removed.push(id);
      deleteByIndex('pages','chapterId',id);
    });
    deleteByIndex('glossary','seriesId',seriesId);
    tr.objectStore('series').delete(seriesId);
  });
  for (const id of removed) setChapterQueue(id, null);
}

// ─── CHAPTERS ────────────────────────────────────────────────────────────────

export async function getChaptersBySeries(seriesId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('chapters', 'readonly');
    const idx = transaction.objectStore('chapters').index('seriesId');
    const req = idx.getAll(seriesId);
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getChapter(id) {
  return tx('chapters', 'readonly', (s) => s.get(id));
}

export async function saveChapter(chapter) {
  const now = Date.now();
  const record = {
    id: chapter.id || uid('ch'),
    seriesId: chapter.seriesId,
    title: chapter.title || 'ตอนที่ 1',
    sourceUrl: chapter.sourceUrl || '',
    coverUrl: chapter.coverUrl || '',
    nextChapterUrl: chapter.nextChapterUrl || '',
    prevChapterUrl: chapter.prevChapterUrl || '',
    pageCount: chapter.pageCount || 0,
    translatedCount: chapter.translatedCount || 0,
    readAt: chapter.readAt || 0,
    lastPageIndex: chapter.lastPageIndex || 0,
    createdAt: chapter.createdAt || now,
    updatedAt: now
  };
  await tx('chapters', 'readwrite', (s) => s.put(record));
  return record;
}

const QUEUE_PREFIX = 'hanru.queue.';

export function getChapterQueue(id) {
  try { return JSON.parse(localStorage.getItem(QUEUE_PREFIX + id)); }
  catch { return null; }
}

export function setChapterQueue(id, queue) {
  if (queue) localStorage.setItem(QUEUE_PREFIX + id, JSON.stringify(queue));
  else localStorage.removeItem(QUEUE_PREFIX + id);
}

export async function deleteChapter(chapterId) {
  const pages = await getPagesByChapter(chapterId);
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(['pages', 'chapters'], 'readwrite');
    const pageStore = transaction.objectStore('pages');
    for (const p of pages) {
      pageStore.delete(p.id);
    }
    transaction.objectStore('chapters').delete(chapterId);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  setChapterQueue(chapterId, null);
}

// ─── PAGES ───────────────────────────────────────────────────────────────────

export async function getPagesByChapter(chapterId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('pages', 'readonly');
    const idx = transaction.objectStore('pages').index('chapterId');
    const req = idx.getAll(chapterId);
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => (a.index || 0) - (b.index || 0));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getPage(id) {
  return tx('pages', 'readonly', (s) => s.get(id));
}

export async function savePage(page) {
  const record = {
    id: page.id || uid('pg'),
    chapterId: page.chapterId,
    index: page.index ?? 0,
    width: page.width || 0,
    height: page.height || 0,
    imageBlob: page.imageBlob || null,     // Blob (JPEG/PNG/WEBP)
    imageUrl: page.imageUrl || '',         // Fallback URL if remote
    referer: page.referer || '',
    bubbles: page.bubbles || [],           // Array of editable bubble objects
    watermarks: Array.isArray(page.watermarks) ? page.watermarks : [],
    reviewEmpty: Boolean(page.reviewEmpty),
    translated: Boolean(page.translated),
    ocrVersion: Number(page.ocrVersion || 0),
    engineUsed: page.engineUsed || '',
    translationDraft: page.translationDraft || null,
    updatedAt: Date.now()
  };
  if (page.id && !record.imageBlob) {
    await updateStoredPage(page.id, existing => ({ ...record, imageBlob: existing?.imageBlob || null }));
  } else {
    await tx('pages', 'readwrite', (s) => s.put(record));
  }
  return record;
}

// Serialize a download and an edit of the same page in one IndexedDB transaction.
async function updateStoredPage(id, update) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('pages', 'readwrite');
    const store = transaction.objectStore('pages');
    const req = store.get(id);
    req.onsuccess = () => {
      const next = update(req.result);
      if (next) store.put(next);
      else transaction.abort();
    };
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error || new Error('ไม่พบหน้าในคลัง'));
  });
}

export function pinPageImage(id, blob) {
  return updateStoredPage(id, page => page && { ...page, imageBlob: blob });
}

// ─── PERSISTENT OCR & TRANSLATION CACHES ─────────────────────────────────────

async function getCacheEntry(storeName, key) {
  if (!key || typeof indexedDB === 'undefined') return null;
  try {
    const rec = await tx(storeName, 'readonly', (s) => s.get(key));
    return rec ? rec.value : null;
  } catch {
    return null;
  }
}

async function pruneHalfCaches(db) {
  for (const sName of ['ocrCache', 'txCache']) {
    if (!db.objectStoreNames.contains(sName)) continue;
    await new Promise((resolve) => {
      const transaction = db.transaction(sName, 'readwrite');
      const store = transaction.objectStore(sName);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const total = countReq.result || 0;
        const toDelete = total ? Math.max(1, Math.floor(total * 0.5)) : 0;
        if (toDelete > 0) {
          const idx = store.index('updatedAt');
          let removed = 0;
          const cursorReq = idx.openCursor();
          cursorReq.onsuccess = (ev) => {
            const cursor = ev.target.result;
            if (cursor && removed < toDelete) {
              store.delete(cursor.primaryKey);
              removed++;
              cursor.continue();
            }
          };
        }
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    });
  }
}

async function setCacheEntry(storeName, key, value, maxEntries) {
  if (!key || typeof indexedDB === 'undefined') return;
  try {
    const db = await openDB();
    const writeOnce = () => new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      store.put({ key, value, updatedAt: Date.now() });
      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = (countReq.result || 0) - maxEntries;
        if (excess > 0) {
          const idx = store.index('updatedAt');
          let removed = 0;
          const cursorReq = idx.openCursor();
          cursorReq.onsuccess = (ev) => {
            const cursor = ev.target.result;
            if (cursor && removed < excess) {
              store.delete(cursor.primaryKey);
              removed++;
              cursor.continue();
            }
          };
        }
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('Transaction aborted'));
    });
    try {
      await writeOnce();
    } catch (err) {
      if (err?.name === 'QuotaExceededError' || /quota/i.test(String(err?.message || ''))) {
        await pruneHalfCaches(db);
        await writeOnce().catch(() => {});
      }
    }
  } catch {}
}

export async function getOcrCache(key) {
  return getCacheEntry('ocrCache', key);
}

export async function setOcrCache(key, value) {
  return setCacheEntry('ocrCache', key, value, 600);
}

export async function getTxCache(key) {
  return getCacheEntry('txCache', key);
}

export async function setTxCache(key, value) {
  return setCacheEntry('txCache', key, value, 3000);
}

export async function getCachedTranslationCount() {
  if (typeof indexedDB === 'undefined') return 0;
  try {
    const db = await openDB();
    if (!db.objectStoreNames.contains('txCache')) return 0;
    return await new Promise((resolve) => {
      const req = db.transaction('txCache', 'readonly').objectStore('txCache').count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  }
}

export async function clearTranslationCaches() {
  if (typeof indexedDB === 'undefined') return 0;
  try {
    const before = await getCachedTranslationCount();
    const db = await openDB();
    const stores = ['txCache', 'ocrCache'].filter((name) => db.objectStoreNames.contains(name));
    if (!stores.length) return 0;
    await new Promise((resolve) => {
      const transaction = db.transaction(stores, 'readwrite');
      for (const s of stores) transaction.objectStore(s).clear();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
    });
    globalThis.dispatchEvent?.(new Event('hanru-clear-cache'));
    return before;
  } catch {
    return 0;
  }
}

// ─── GLOSSARY ────────────────────────────────────────────────────────────────

export async function getGlossary(seriesId = null) {
  const all = await tx('glossary', 'readonly', (s) => s.getAll());
  if (seriesId === null) return (all || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return (all || [])
    .filter((g) => g.seriesId === seriesId || g.seriesId === '__global__')
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function saveGlossaryEntry(entry) {
  const record = {
    id: entry.id || uid('glo'),
    seriesId: entry.seriesId || '__global__',
    source: (entry.source || '').trim(),
    target: (entry.target || '').trim(),
    note: (entry.note || '').trim(),
    createdAt: entry.createdAt || Date.now()
  };
  await tx('glossary', 'readwrite', (s) => s.put(record));
  return record;
}

export async function deleteGlossaryEntry(id) {
  await tx('glossary', 'readwrite', (s) => s.delete(id));
}

// ─── SETTINGS (LocalStorage) ─────────────────────────────────────────────────

const SETTINGS_KEY = 'mangathai_x_settings_v2';

export const DEFAULT_SETTINGS = {
  engine: 'offline',            // 'offline' (Smart Neural Auto - Zero Setup) | 'gemini' (Optional Pro AI)
  ocrEngine: 'paddle',          // 'paddle' (On-device PP-OCR ONNX) | 'tesseract' (Classic)
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  ghToken: '',
  workerUrl: 'https://mangathai-x-worker.chaiyasit120354.workers.dev', // Free 24/7 Cloudflare Worker (contextual AI + web crawling)
  sourceLang: 'auto',           // 'auto' | 'kr' | 'jp' | 'en' | 'cn' | 'ru'
  tone: 'natural',              // 'natural' | 'shonen' | 'fantasy' | 'shojo' | 'comedy' | 'seinen' | 'polite' | 'adult_18'
  speakerGender: 'auto',        // 'auto' | 'male' | 'female'
  eraseWatermarks: true,        // visually erase site watermarks (TOON/뉴엑스툰/ATOON etc.)
  fontFamily: 'mali',           // 'mali' | 'kanit' | 'chakrapetch' | 'sriracha' | 'itim'
  fontSize: 16,                 // 13 - 22
  readingMode: 'webtoon',       // 'webtoon' | 'manga_rtl' | 'manga_ltr'
  theme: 'dark',                // 'dark' (Midnight) | 'oled' (OLED Black) | 'paper' (Light)
  brightness: 100,              // 50 - 115
  warmth: 0,                    // 0 - 45 (warm sepia overlay)
  economy: false,
  learnEdits: false,
  watchFavorites: false,
  autoTranslateAhead: false,
  hidePageBars: true,           // Seamless MangaX webtoon mode
  autoScrollMode: 'step',       // 'step' (page-by-page) | 'smooth' (continuous)
  autoScrollSpeed: 4,           // seconds per step (2..12) or speed level (1..5)
  tapToScroll: true,            // tap bottom/top of screen to scroll
  searchHistory: []
};

export function getSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const merged = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    if (!merged.workerUrl) merged.workerUrl = DEFAULT_SETTINGS.workerUrl;
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch) {
  const next = { ...getSettings(), ...patch };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

export async function getStorageEstimate() {
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      return {
        usageMB: ((est.usage || 0) / (1024 * 1024)).toFixed(1),
        quotaMB: ((est.quota || 0) / (1024 * 1024)).toFixed(0)
      };
    } catch {
      return null;
    }
  }
  return null;
}

export async function clearAllData() {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const stores = ['series', 'chapters', 'pages', 'glossary', 'ocrCache', 'txCache'].filter((name) =>
      db.objectStoreNames.contains(name)
    );
    const transaction = db.transaction(stores, 'readwrite');
    for (const s of stores) transaction.objectStore(s).clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  globalThis.dispatchEvent?.(new Event('hanru-clear-cache'));
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(QUEUE_PREFIX)) localStorage.removeItem(key);
  }
}
