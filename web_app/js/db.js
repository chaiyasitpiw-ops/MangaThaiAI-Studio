/**
 * MangaThai X — Offline IndexedDB Storage Engine
 * Stores series, chapters, page blobs, editable bubbles, reading history, and glossaries
 * 100% locally on the user's phone / browser (zero backend server required).
 */

const DB_NAME = 'MangaThaiX_DB';
const DB_VERSION = 1;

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
    createdAt: series.createdAt || now,
    updatedAt: now,
    lastReadAt: series.lastReadAt || now,
    lastChapterId: series.lastChapterId || null,
    isDemo: Boolean(series.isDemo)
  };
  await tx('series', 'readwrite', (s) => s.put(record));
  return record;
}

export async function deleteSeries(seriesId) {
  const chapters = await getChaptersBySeries(seriesId);
  for (const ch of chapters) {
    await deleteChapter(ch.id);
  }
  const glossaryEntries = await getGlossary(seriesId);
  for (const g of glossaryEntries) {
    await deleteGlossaryEntry(g.id);
  }
  await tx('series', 'readwrite', (s) => s.delete(seriesId));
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
    pageCount: chapter.pageCount || 0,
    translatedCount: chapter.translatedCount || 0,
    lastPageIndex: chapter.lastPageIndex || 0,
    createdAt: chapter.createdAt || now,
    updatedAt: now
  };
  await tx('chapters', 'readwrite', (s) => s.put(record));
  return record;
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
    translated: Boolean(page.translated),
    translationOutcome: page.translationOutcome || null,
    manuallyEdited: Boolean(page.manuallyEdited),
    engineUsed: page.engineUsed || '',
    translationDraft: page.translationDraft || null,
    updatedAt: Date.now()
  };
  await tx('pages', 'readwrite', (s) => s.put(record));
  return record;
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
  engine: 'offline',            // 'offline' (Smart Bubble Auto - Zero Setup) | 'gemini' (Optional Pro AI)
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  ghToken: '',
  spaceUrl: '',
  workerUrl: 'https://mangathai-x-worker.chaiyasit120354.workers.dev', // Free 24/7 Cloudflare Worker (OCR + web crawling)
  sourceLang: 'auto',           // 'auto' | 'kr' | 'jp' | 'en' | 'cn' | 'ru'
  tone: 'shonen',               // 'shonen' | 'adult_18' | 'shojo' | 'seinen' | 'comedy'
  fontFamily: 'mali',           // 'mali' | 'kanit' | 'chakrapetch' | 'sriracha' | 'itim'
  readingMode: 'webtoon',       // 'webtoon' | 'manga_rtl' | 'manga_ltr'
  theme: 'dark',                // 'dark' | 'paper'
  brightness: 100,              // 50 - 110
  warmth: 0,                    // 0 - 45 (warm sepia overlay)
  autoTranslateAhead: false
};

export function getSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const merged = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    if (merged.spaceUrl === 'https://chaiyasit2545-mangathai-ocr.hf.space') merged.spaceUrl = '';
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
    const transaction = db.transaction(['series', 'chapters', 'pages', 'glossary'], 'readwrite');
    transaction.objectStore('series').clear();
    transaction.objectStore('chapters').clear();
    transaction.objectStore('pages').clear();
    transaction.objectStore('glossary').clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}
