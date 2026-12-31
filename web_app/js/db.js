import { stamp, voiceHistory } from './chronology.js';
/**
 * MangaThai X — Offline IndexedDB Storage Engine
 * Stores series, chapters, page blobs, editable bubbles, reading history, and glossaries
 * 100% locally on the user's phone / browser (zero backend server required).
 */

import { globalScope, inShelf, privateSeries, privateSpace } from './private-space.js';
import { CURRENT_OCR_VERSION, isCompleteImageTranslation } from './translation-reliability.js';
import { applySavedName, meaningChecks } from './scene-language.js';

const DB_NAME = 'MangaThaiX_DB';
const DB_VERSION = 4;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      const upgradeTx = e.target.transaction;
      if (!db.objectStoreNames.contains('vault')) db.createObjectStore('vault',{keyPath:'id'});
      if (!db.objectStoreNames.contains('series')) {
        const s = db.createObjectStore('series', { keyPath: 'id' });
        s.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      let chaptersStore;
      if (!db.objectStoreNames.contains('chapters')) {
        chaptersStore = db.createObjectStore('chapters', { keyPath: 'id' });
        chaptersStore.createIndex('seriesId', 'seriesId', { unique: false });
        chaptersStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      } else {
        chaptersStore = upgradeTx.objectStore('chapters');
      }
      if (!chaptersStore.indexNames.contains('importKey')) {
        chaptersStore.createIndex('importKey', 'importKey', { unique: false });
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
    req.onblocked = () => globalThis.dispatchEvent(new Event('hanru-db-blocked'));
    req.onsuccess = () => {
      const db=req.result;
      db.onversionchange=()=>{db.close();dbPromise=null;};
      resolve(db);
    };
    req.onerror = () => {dbPromise=null;reject(req.error);};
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
  const list = (await tx('series', 'readonly', (s) => s.getAll())).filter(inShelf);
  return (list || []).sort((a, b) => (b.lastReadAt || b.updatedAt || 0) - (a.lastReadAt || a.updatedAt || 0));
}

// Legacy browser logs mixed both shelves. Only migrate matches unique to
// private books, so a shared URL never takes a general tab or search with it.
export async function legacyPrivateTerms() {
  const {transaction, result} = await import('./vault.js');
  return transaction(['series','chapters'], 'readonly', async store => {
    const all = await result(store('series').getAll());
    const owners = new Set(all.filter(privateSeries).map(s=>s.id));
    const terms = new Set(), common = new Set();
    if (!owners.size) return terms;
    const add = (id,text) => {
      if (text) (owners.has(id) ? terms : common).add(String(text).toLowerCase());
    };
    for (const s of all) add(s.id,s.title);
    for (const ch of await result(store('chapters').getAll())) {
      add(ch.seriesId,ch.sourceUrl);
      add(ch.seriesId,ch.coverUrl);
    }
    for (const text of common) terms.delete(text);
    return terms;
  });
}

export async function getSeries(id) {
  return tx('series', 'readonly', (s) => s.get(id));
}

function seriesRecord(series) {
  const now = Date.now();
  return {
    id: series.id || uid('ser'),
    title: series.title || 'มังงะไม่มีชื่อ',
    coverDataUrl: series.coverDataUrl || '',
    sourceLang: series.sourceLang || 'auto',
    tone: series.tone || getSettings().tone || 'natural',
    style: series.style || {},
    speakerGender: series.speakerGender || getSettings().speakerGender || 'auto',
    portraits: Array.isArray(series.portraits) ? series.portraits : [],
    speakerVoices: Array.isArray(series.speakerVoices) ? series.speakerVoices : [],
    createdAt: series.createdAt || now,
    updatedAt: now,
    lastReadAt: series.lastReadAt || 0,
    lastChapterId: series.lastChapterId || null,
    category: series.category || '',
    readingStatus: series.readingStatus || '',
    rating: Math.max(0, Math.min(5,Number(series.rating)||0)),
    review: String(series.review || '').slice(0,1200),
    favorite: Boolean(series.favorite),
    memory: series.memory || '',
    readerPrefs: series.readerPrefs || {},
    notesFrom: series.notesFrom,
    autoNotes: series.autoNotes || '',
    genreSuggested: Boolean(series.genreSuggested),
    recaps: series.recaps || [],
    bookmarks: Array.isArray(series.bookmarks)?series.bookmarks:[],
    wordbook: Array.isArray(series.wordbook)?series.wordbook:[],
    voiceMap: Array.isArray(series.voiceMap)?series.voiceMap:[],
    corrections: series.corrections || [],
    privateShelf: privateSeries(series) || (privateSpace && series.privateShelf == null),
    isDemo: Boolean(series.isDemo)
  };
}

export async function saveSeries(series) {
  const record = seriesRecord(series);
  await tx('series', 'readwrite', (s) => s.put(record));
  return record;
}

export async function deleteSeries(id) {
  const {recycle}=await import('./vault.js');
  await recycle(id,true);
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

function chapterRecord(chapter) {
  const now = Date.now();
  return {
    id: chapter.id || uid('ch'),
    seriesId: chapter.seriesId,
    title: chapter.title || 'ตอนที่ 1',
    importKey: chapter.importKey || '',
    sourceUrl: chapter.sourceUrl || '',
    coverUrl: chapter.coverUrl || '',
    nextChapterUrl: chapter.nextChapterUrl || '',
    prevChapterUrl: chapter.prevChapterUrl || '',
    nextPageUrl: chapter.nextPageUrl || '',
    prevPageUrl: chapter.prevPageUrl || '',
    streamMode: Boolean(chapter.streamMode),
    streamEnded: Boolean(chapter.streamEnded),
    visitedPageUrls: Array.isArray(chapter.visitedPageUrls) ? chapter.visitedPageUrls : [],
    pageCount: chapter.pageCount || 0,
    translatedCount: chapter.translatedCount || 0,
    journal: chapter.journal || { visits: [], notes: [] },
    readAt: chapter.readAt || 0,
    pageOffset: Math.max(0,Math.min(1,Number(chapter.pageOffset)||0)),
    lastPageIndex: chapter.lastPageIndex || 0,
    createdAt: chapter.createdAt || now,
    updatedAt: now
  };
}

export async function saveChapter(chapter) {
  const record = chapterRecord(chapter);
  // Progress, background jobs and the reader's journal can save independently.
  await tx('chapters', 'readwrite', (store) => {
    const request = store.get(record.id);
    request.onsuccess = () => {
      const old = request.result;
      if (old?.seriesId === record.seriesId && old.journal) record.journal = old.journal;
      store.put(record);
    };
  });
  return record;
}

// Keep routing fragments and chapter/language query parameters. Strip only known tracking and reader position.
export function chapterSourceKey(raw) {
  if (!raw) return '';
  try {
    return raw.trim().split(/\r?\n/).map(line => {
      const url = new URL(line.trim());
      if (!['http:', 'https:'].includes(url.protocol)) return '';
      for (const name of [...url.searchParams.keys()]) {
        if (/^(?:utm_.+|fbclid|gclid)$/i.test(name)) url.searchParams.delete(name);
      }
      if (/^#(?:page[-=]?)?\d+$/i.test(url.hash)) url.hash = '';
      if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/$/, '');
      return url.href;
    }).join('\n');
  } catch { return ''; }
}

// A source URL identifies a chapter within a shelf. A more complete copy
// on the other shelf must never win the ranking or expose its reading data.
function chapterMatches(chapters, key) {
  if (!key) return [];
  return chapters.filter(ch => (ch.importKey || chapterSourceKey(ch.sourceUrl)) === key)
    .sort((a,b) => b.translatedCount - a.translatedCount || b.updatedAt - a.updatedAt);
}

export async function findSavedChapter(raw) {
  const key = chapterSourceKey(raw);
  if (!key) return null;
  const {transaction, result} = await import('./vault.js');
  return transaction(['chapters','series'], 'readonly', async store => {
    const chapters = store('chapters');
    const indexed = await result(chapters.index('importKey').getAll(key));
    const owners = new Map();
    async function lookup(records) {
      for (const chapter of chapterMatches(records,key)) {
        if (!owners.has(chapter.seriesId)) {
          owners.set(chapter.seriesId, await result(store('series').get(chapter.seriesId)));
        }
        const series = owners.get(chapter.seriesId);
        if (inShelf(series)) return {series,chapter};
      }
      return null;
    }
    // Older chapters may have only sourceUrl, even when another shelf
    // already has an indexed copy of the link.
    return await lookup(indexed) || lookup(await result(chapters.getAll()));
  });
}

export function importChapter(data, seriesDefaults, preferredId) {
  return storeChapter(data,seriesDefaults,preferredId,false);
}

// When the user opens a general-shelf link in the private reader, use the
// original pages locally. Never carry over translations, edits or history.
export async function importGeneralSource(raw, defaults, preferredId) {
  if (!privateSpace) return null;
  return storeChapter({sourceUrl:raw},defaults,preferredId,true);
}

async function storeChapter(data, defaults, preferredId, fromGeneral) {
  const key = chapterSourceKey(data.importSource || data.sourceUrl);
  const {transaction, result} = await import('./vault.js');
  return transaction(['chapters','series','pages'], 'readwrite', async store => {
    const [seriesList, chapters] = await Promise.all([
      result(store('series').getAll()), result(store('chapters').getAll())
    ]);
    const owners = new Map(seriesList.map(s=>[s.id,s]));
    const matches = chapterMatches(chapters,key);
    const saved = matches.find(ch=>inShelf(owners.get(ch.seriesId)));
    if (saved) return {series:owners.get(saved.seriesId), chapter:saved, reused:true};

    let sources;
    if (fromGeneral) {
      const source = matches.find(ch=>owners.has(ch.seriesId) && !privateSeries(owners.get(ch.seriesId)));
      if (!source) return null;
      const owner = owners.get(source.seriesId);
      const pages = await result(store('pages').index('chapterId').getAll(source.id));
      pages.sort((a,b)=>a.index-b.index);
      if (!pages.length || pages.length < source.pageCount ||
          pages.some((p,i)=>p.index!==i || (!p.imageBlob?.size && !p.imageUrl))) return null;
      sources = pages.map(({imageBlob,imageUrl,referer,width,height})=>({imageBlob,imageUrl,referer,width,height}));
      const {title,sourceUrl,coverUrl,nextChapterUrl,prevChapterUrl,nextPageUrl,prevPageUrl,streamMode,streamEnded,visitedPageUrls} = source;
      data = {title,sourceUrl,coverUrl,nextChapterUrl,prevChapterUrl,nextPageUrl,prevPageUrl,streamMode,streamEnded,visitedPageUrls};
      defaults = {...defaults, title:owner.title, coverDataUrl:owner.coverDataUrl, privateShelf:true};
    } else {
      sources = data.images.map(imageUrl=>({imageUrl,referer:data.referer}));
    }
    const preferred = owners.get(preferredId);
    if (preferredId && !inShelf(preferred)) throw Error('ไม่พบเรื่องในชั้นนี้');
    const series = preferred || seriesList.find(s=>inShelf(s) && !s.isDemo && s.title===defaults.title)
      || seriesRecord({...defaults, id:undefined, privateShelf:privateSpace});
    if (!inShelf(series)) throw Error('เปิดลิงก์นี้จากชั้นส่วนตัวในหน้าตั้งค่า');
    if (!series.coverDataUrl) series.coverDataUrl = defaults.coverDataUrl;
    store('series').put(series);
    const chapter = chapterRecord({...data, id:undefined, seriesId:series.id, importKey:key, pageCount:sources.length});
    store('chapters').add(chapter);
    sources.forEach((source,index)=>store('pages').add(pageRecord({...source,chapterId:chapter.id,index})));
    return {series,chapter,reused:false};
  });
}

const QUEUE_PREFIX = 'hanru.queue.';

export function getChapterQueue(id) {
  try {
    const queue = JSON.parse(localStorage.getItem(QUEUE_PREFIX + id));
    return queue?.reason === 'key' ? {reason:'paused'} : queue;
  }
  catch { return null; }
}

export function setChapterQueue(id, queue) {
  if (queue) localStorage.setItem(QUEUE_PREFIX + id, JSON.stringify(queue));
  else localStorage.removeItem(QUEUE_PREFIX + id);
}

export async function deleteChapter(id) {
  const {recycle}=await import('./vault.js');
  await recycle(id,false);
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

export async function forEachPageByChapter(chapterId, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('pages', 'readonly');
    const idx = transaction.objectStore('pages').index('chapterId');
    const req = idx.openCursor(chapterId);
    let stopped = false;
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor || stopped) return resolve();
      try {
        if (fn(cursor.value) === false) {
          stopped = true;
          return resolve();
        }
      } catch (err) {
        stopped = true;
        return reject(err);
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function getPage(id) {
  return tx('pages', 'readonly', (s) => s.get(id));
}

function pageRecord(page) {
  return {
    id: page.id || uid('pg'),
    chapterId: page.chapterId,
    index: page.index ?? 0,
    width: page.width || 0,
    height: page.height || 0,
    imageBlob: page.imageBlob || null,     // Blob (JPEG/PNG/WEBP)
    imageUrl: page.imageUrl || '',         // Fallback URL if remote
    referer: page.referer || '',
    panels: page.panels || [],
    bubbles: page.bubbles || [],           // Array of editable bubble objects
    watermarks: Array.isArray(page.watermarks) ? page.watermarks : [],
    reviewEmpty: Boolean(page.reviewEmpty),
    reviewUnavailable: Boolean(page.reviewUnavailable),
    translated: Boolean(page.translated),
    ocrVersion: Number(page.ocrVersion || 0),
    translatedStyle: page.translatedStyle || '',
    translationRunAt: page.translationRunAt || 0,
    engineUsed: page.engineUsed || '',
    translationDraft: page.translationDraft || null,
    updatedAt: Date.now()
  };
}

// Commit the in-place result and both archive counters together. Re-read under
// the write lock so a reader edit, shelf move or deletion wins over slow OCR.
export async function saveBrowserPage(pageId, imageUrl, result, engineUsed, previous) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tr = db.transaction(['pages', 'chapters', 'series'], 'readwrite');
    const pages = tr.objectStore('pages');
    const chapters = tr.objectStore('chapters');
    const series = tr.objectStore('series');
    tr.oncomplete = () => resolve();
    tr.onabort = () => reject(tr.error || Error('บันทึกคำแปลไม่สำเร็จ'));
    pages.get(pageId).onsuccess = event => {
      const page = event.target.result;
      if (!page || page.imageUrl !== imageUrl) return tr.abort();
      chapters.get(page.chapterId).onsuccess = event => {
        const chapter = event.target.result;
        if (!chapter) return tr.abort();
        series.get(chapter.seriesId).onsuccess = event => {
          const owner = event.target.result;
          if (!inShelf(owner)) return tr.abort();
          if (page.translated) return;
          // A retry may advance an existing draft only if it has not been edited since it was read.
          if (page.translationDraft || page.bubbles?.length) {
            if (!page.translationDraft || previous?.id !== page.id || previous.updatedAt !== page.updatedAt ||
                JSON.stringify(previous.draft) !== JSON.stringify(page.translationDraft)) return;
            if (!result.bubbles?.length || (page.bubbles || []).some(b =>
                !result.bubbles.some(next=>next.id === b.id && next.thai === b.thai))) return;
          }
          const { bubbles, watermarks, width, height, draft } = result;
          const translated = isCompleteImageTranslation(result);
          const reviewEmpty = !translated && !bubbles?.length && !draft;
          pages.put(pageRecord({ ...page, bubbles, watermarks, width, height,
            engineUsed: translated && !bubbles.length ? 'verified_blank' : engineUsed,
            translated, reviewEmpty, reviewUnavailable:result.reviewUnavailable, translationDraft: draft, ocrVersion: CURRENT_OCR_VERSION }));
          if (translated) chapter.translatedCount = (chapter.translatedCount || 0) + 1;
          chapters.put(chapterRecord(chapter));
          series.put(seriesRecord({ ...owner, lastChapterId: chapter.id, lastReadAt: Date.now() }));
        };
      };
    };
  });
}

export async function savePage(page, editTitle='') {
  const record = pageRecord(page);
  if(editTitle) {
    // When a page is edited twice, WebKit can leave a new IDB Blob pointing
    // at the previous record's retired file. Detach the image before opening
    // the transaction. Never re-encode it or overwrite it on a failed read.
    const ua=globalThis.navigator?.userAgent || '';
    if (record.imageBlob && /AppleWebKit/i.test(ua) && !/(?:Chrome|Chromium|Edg)\//i.test(ua)) {
      const blob=record.imageBlob;
      const buffer=await blob.arrayBuffer();
      if (buffer.byteLength!==blob.size) throw Error('อ่านรูปต้นฉบับไม่ครบ กรุณาลองอีกครั้ง');
      record.imageBlob=new Blob([buffer],{type:blob.type});
    }
    const {transaction,result,putArchive}=await import('./vault.js');
    await transaction(['pages','vault'],'readwrite',async s=>{
      const old=await result(s('pages').get(record.id));
      if(!old) throw Error('หน้านี้ถูกลบแล้ว');
      await putArchive(s('vault'),'edit',editTitle,{...old,imageBlob:null});
      s('pages').put({...record,imageBlob:record.imageBlob||old.imageBlob});
    });
    return record;
  }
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

// Re-read under one write lock so concurrent edits, pins or shelf changes
// cannot be overwritten by a chapter repair started from an older view.
export async function repairChapterImages(chapterId, changes) {
  const {transaction, result} = await import('./vault.js');
  return transaction(['series','chapters','pages'], 'readwrite', async store => {
    const chapter = await result(store('chapters').get(chapterId));
    if (!chapter || !inShelf(await result(store('series').get(chapter.seriesId)))) throw Error('ไม่พบตอนในชั้นนี้');
    const pages = store('pages');
    for (const {id,index,originalUrl,imageUrl,imageBlob} of changes) {
      const saved = await result(pages.get(id));
      if (!saved || saved.chapterId !== chapterId || saved.index !== index ||
          saved.imageUrl !== originalUrl || saved.imageBlob || saved.translated ||
          saved.translationDraft || saved.bubbles?.length) throw Error('ข้อมูลหน้าเปลี่ยนไป เปิดตอนนี้ใหม่แล้วลองอีกครั้ง');
      if (imageBlob) saved.imageBlob = imageBlob;
      else saved.imageUrl = imageUrl;
      await result(pages.put(saved));
    }
  });
}

// ─── PERSISTENT OCR & TRANSLATION CACHES ─────────────────────────────────────

// Old unscoped entries cannot reliably be attributed to either shelf.
const cacheKey = key => [globalScope, key];
export const shelfCacheRange = () => IDBKeyRange.bound([globalScope], [globalScope, []]);

async function getCacheEntry(storeName, key) {
  if (!key || typeof indexedDB === 'undefined') return null;
  try {
    const rec = await tx(storeName, 'readonly', s => s.get(cacheKey(key)));
    return rec ? rec.value : null;
  } catch { return null; }
}

function trimCache(store, limit) {
  const count = store.count(shelfCacheRange());
  count.onsuccess = () => {
    let remove = limit == null ? Math.ceil(count.result / 2) : count.result - limit;
    if (remove <= 0) return;
    const request = store.index('updatedAt').openKeyCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (cursor.primaryKey[0] === globalScope) {
        store.delete(cursor.primaryKey);
        remove--;
      }
      if (remove > 0) cursor.continue();
    };
  };
}

async function writeCache(name, entries, limit) {
  if (!entries.length || typeof indexedDB === 'undefined') return;
  const write = () => tx(name, 'readwrite', store => {
    const updatedAt = Date.now();
    for (const {key,value} of entries) store.put({key:cacheKey(key), value, updatedAt});
    trimCache(store, limit);
  });
  try { await write(); }
  catch (err) {
    if (err?.name !== 'QuotaExceededError' && !/quota/i.test(String(err?.message))) return;
    for (const table of ['ocrCache','txCache']) {
      await tx(table, 'readwrite', store => trimCache(store, null)).catch(() => {});
    }
    await write().catch(() => {});
  }
}

export async function getOcrCache(key) {
  return getCacheEntry('ocrCache', key);
}

export async function setOcrCache(key, value) {
  if (key) return writeCache('ocrCache', [{key,value}], 600);
}

// Issue all reads in one transaction and keep source order even on partial hits.
export async function getCachedLines(keys) {
  if (!keys.length || typeof indexedDB === 'undefined') return [];
  try {
    const db = await openDB();
    const store = db.transaction('txCache', 'readonly').objectStore('txCache');
    return await Promise.all(keys.map(key => new Promise(resolve => {
      const req = store.get(cacheKey(key));
      req.onsuccess = () => resolve(req.result?.value);
      req.onerror = () => resolve(undefined);
    })));
  } catch { return []; }
}

export async function getTxCache(key) {
  return getCacheEntry('txCache', key);
}

export async function setTxCache(key, value) {
  if (key) return writeCache('txCache', [{key,value}], 3000);
}

export async function setTxCacheBatch(entries, maxEntries = 3000) {
  const valid = (Array.isArray(entries) ? entries : []).filter((e) => e && e.key && e.value !== undefined);
  return writeCache('txCache', valid, maxEntries);
}

export async function getCachedTranslationCount() {
  if (typeof indexedDB === 'undefined') return 0;
  try {
    const db = await openDB();
    if (!db.objectStoreNames.contains('txCache')) return 0;
    return await new Promise((resolve) => {
      const req = db.transaction('txCache', 'readonly').objectStore('txCache').count(shelfCacheRange());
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
      for (const s of stores) transaction.objectStore(s).delete(shelfCacheRange());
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
  const isTerm = (g) => g.kind !== 'voice' && g.kind !== 'voiceSample';
  if (seriesId === null) {
    const ids = new Set([globalScope,...(await getAllSeries()).map(s=>s.id)]);
    const all = (await tx('glossary', 'readonly', (s) => s.getAll())).filter(g=>isTerm(g) && ids.has(g.seriesId));
    return (all || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }
  const db = await openDB();
  const [localRows, globalRows] = await new Promise((resolve, reject) => {
    const transaction = db.transaction('glossary', 'readonly');
    const idx = transaction.objectStore('glossary').index('seriesId');
    const localReq = idx.getAll(seriesId);
    const globalReq = seriesId === globalScope ? null : idx.getAll(globalScope);
    let localRes = [];
    let globalRes = [];
    localReq.onsuccess = () => { localRes = localReq.result || []; };
    if (globalReq) globalReq.onsuccess = () => { globalRes = globalReq.result || []; };
    transaction.oncomplete = () => resolve([localRes, globalRes]);
    transaction.onerror = () => reject(transaction.error);
  });
  const local = localRows.filter(isTerm);
  const localSources = new Set(local.map((g) => g.source));
  const inherited = globalRows.filter((g) => isTerm(g) && !localSources.has(g.source));
  return [...local, ...inherited].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function getVoicePairs(seriesId, chapter) {
  const all = await tx('glossary', 'readonly', s => s.index('seriesId').getAll(seriesId));
  return voiceHistory(all,chapter);
}

export async function rememberSpokenExamples(seriesId, bubbles, chapter) {
  const known = name => typeof name === 'string' && name.trim() && !/^(unknown|null|speaker|listener|auto|ไม่ทราบ)$/i.test(name.trim());
  const examples = bubbles.filter(b => known(b.speaker) && known(b.listener) && b.speaker !== b.listener &&
    ['auto','speech',undefined].includes(b.role) && b.original && b.thai && !meaningChecks(b.original, b.thai).length);
  if (!examples.length) return;
  await tx('glossary', 'readwrite', store => {
    for (const { speaker, listener, thai, mood } of examples) store.put({
      id: JSON.stringify(['voiceSample', seriesId, speaker, listener, chapter?.id]), since:stamp(chapter), kind: 'voiceSample',
      seriesId, speaker, listener, mood, sample: thai.slice(0, 100)
    });
  });
}

export async function saveVoicePair(seriesId, speaker, listener, register, chapter, {relation='',self='',address=''}={}) {
  const active=Boolean(register || relation || self || address);
  const id = JSON.stringify(['voice', seriesId, speaker, listener, ...(chapter ? [chapter.id] : [])]);
  return tx('glossary', 'readwrite', s => active || chapter
    ? s.put({id, since:stamp(chapter), kind: 'voice', seriesId, speaker, listener, register, relation, self, address, reset:!active})
    : s.delete(id));
}

export async function saveGlossaryEntry(entry) {
  const record = {
    id: entry.id || uid('glo'),
    seriesId: entry.seriesId || globalScope,
    source: (entry.source || '').trim(),
    target: (entry.target || '').trim(),
    note: (entry.note || '').trim(),
    updatedAt: Date.now(),
    createdAt: entry.createdAt || Date.now()
  };
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('glossary', 'readwrite');
    const store = transaction.objectStore('glossary');
    const matches = store.index('seriesId').getAll(record.seriesId);
    matches.onsuccess = () => {
      for (const old of matches.result) {
        if (old.kind === 'voice' || old.source !== record.source) continue;
        if (!entry.id) record.id = old.id;
      }
      for (const old of matches.result) {
        if (old.source === record.source && old.id !== record.id) store.delete(old.id);
      }
      store.put(record);
    };
    transaction.oncomplete = () => resolve(record);
    transaction.onabort = () => reject(transaction.error);
  });
}

// Revisit saved name-only regions and untranslated Latin spellings under the same write lock.
export async function applyNameToSeries(seriesId, source, target) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tr = db.transaction(['chapters', 'pages'], 'readwrite');
    const chapters = tr.objectStore('chapters').index('seriesId').getAllKeys(seriesId);
    const pages = tr.objectStore('pages').index('chapterId');
    let changed = 0;
    chapters.onsuccess = () => {
      for (const chapterId of chapters.result) {
        const cursor = pages.openCursor(chapterId);
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          const page = row.value;
          let dirty = false;
          for (const b of [...(page.bubbles || []), ...(page.translationDraft?.ready || [])]) {
            if (applySavedName(b, source, target)) dirty = true;
          }
          if (dirty) { page.updatedAt = Date.now(); row.update(page); changed++; }
          row.continue();
        };
      }
    };
    tr.oncomplete = () => resolve(changed);
    tr.onabort = () => reject(tr.error);
  });
}

export async function deleteGlossaryEntry(id) {
  await tx('glossary', 'readwrite', (s) => s.delete(id));
}

// ─── SETTINGS (LocalStorage) ─────────────────────────────────────────────────

const SETTINGS_KEY = 'mangathai_x_settings_v2';

export const DEFAULT_SETTINGS = {
  engine: 'offline',
  ocrEngine: 'paddle',          // 'paddle' (On-device PP-OCR ONNX) | 'tesseract' (Classic)
  autoBackground: false,
  backgroundNotify: false,
  ghToken: '',
  workerUrl: 'https://mangathai-x-worker.chaiyasit120354.workers.dev', // Free Worker for web crawling and fast multi-provider free translation
  sourceLang: 'auto',           // LANG_PRESETS key
  tone: 'natural',              // 'natural' | 'shonen' | 'fantasy' | 'shojo' | 'comedy' | 'seinen' | 'polite' | 'adult_18'
  speakerGender: 'auto',        // 'auto' | 'male' | 'female'
  eraseWatermarks: true,        // visually erase site watermarks (TOON/뉴엑스툰/ATOON etc.)
  fontFamily: 'mali',           // 'mali' | 'kanit' | 'chakrapetch' | 'sriracha' | 'itim'
  fontSize: 16,                 // 13 - 22
  readingMode: 'webtoon',       // 'webtoon' | 'manga_rtl' | 'manga_ltr'
  theme: 'dark',                // 'dark' (Midnight) | 'oled' (OLED Black) | 'paper' (Light)
  brightness: 100,              // 50 - 115
  warmth: 0,                    // 0 - 45 (warm sepia overlay)
  translationMode: 'balanced',
  economy: false,
  learnEdits: false,
  watchFavorites: false,
  autoTranslateAhead: true,
  hidePageBars: true,           // Seamless MangaX webtoon mode
  hideReaderAddress: false,
  autoHideReaderBars: false,
  autoScrollMode: 'step',       // 'step' (page-by-page) | 'smooth' (continuous)
  autoScrollSpeed: 4,           // seconds per step (2..12) or speed level (1..5)
  tapToScroll: true,            // tap bottom/top of screen to scroll
  searchHistory: []
};

function freeSettings(settings) {
  delete settings.geminiApiKey;
  delete settings.geminiModel;
  delete settings.requestPrice;
  delete settings.dailyLimit;
  delete settings.monthlyLimit;
  settings.engine = 'offline';
  return settings;
}

export function allowPrefetch() {
  return !getSettings().wifiOnly || navigator.connection?.type === 'wifi';
}

const PRIVATE_SETTINGS_KEY = 'hanru.private.settings.v1';
// Connection details belong to the device. Never copy searches, learned
// phrasing or automatic upload preferences to another reading profile.
const deviceKeys = ['workerUrl','ghToken'];
function readPreferences(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}

function preferences() {
  const main = readPreferences(SETTINGS_KEY);
  let dirty = 'geminiApiKey' in main || 'geminiModel' in main ||
    'requestPrice' in main || 'dailyLimit' in main || 'monthlyLimit' in main ||
    main.engine === 'gemini';
  const legacy = {privateTone:'tone', privateHistory:'searchHistory',
    privateAutoBackground:'autoBackground', autoBackuptrue:'autoBackuptrue'};
  if (Object.keys(legacy).some(k => k in main)) {
    const personal = readPreferences(PRIVATE_SETTINGS_KEY);
    for (const [old,key] of Object.entries(legacy)) {
      if (old in main) personal[key] ??= main[old];
      delete main[old];
    }
    // Write the destination first so quota failures cannot lose history.
    localStorage.setItem(PRIVATE_SETTINGS_KEY, JSON.stringify(personal));
    dirty = true;
  }
  if (main.tone === 'adult_18') { main.tone = 'natural'; dirty = true; }
  if (dirty) localStorage.setItem(SETTINGS_KEY, JSON.stringify(freeSettings(main)));
  return main;
}

export function addPrivateHistory(entries) {
  const personal = readPreferences(PRIVATE_SETTINGS_KEY);
  personal.searchHistory = [...new Set([...(personal.searchHistory || []), ...entries])];
  localStorage.setItem(PRIVATE_SETTINGS_KEY, JSON.stringify(personal));
}

export function getSettings() {
  const settings = {...DEFAULT_SETTINGS, tone:privateSpace ? 'adult_18' : 'natural'};
  try {
    const main = preferences();
    if (privateSpace) {
      Object.assign(settings, readPreferences(PRIVATE_SETTINGS_KEY));
      for (const key of deviceKeys) if (key in main) settings[key] = main[key];
    } else Object.assign(settings, main);
    if (!settings.workerUrl) settings.workerUrl = DEFAULT_SETTINGS.workerUrl;
  } catch {}
  return freeSettings(settings);
}

export function saveSettings(patch) {
  const main = preferences();
  if (privateSpace) {
    const personal = readPreferences(PRIVATE_SETTINGS_KEY);
    for (const [key,value] of Object.entries(patch)) {
      if (deviceKeys.includes(key)) main[key] = value;
      else personal[key] = value;
    }
    localStorage.setItem(PRIVATE_SETTINGS_KEY, JSON.stringify(freeSettings(personal)));
    if (!deviceKeys.some(k => k in patch)) return getSettings();
  } else Object.assign(main,patch);
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(freeSettings(main)));
  return getSettings();
}

export async function getStorageEstimate() {
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      return {
        usageMB: ((est.usage || 0) / (1024 * 1024)).toFixed(1),
        remainingMB: (Math.max(0,(est.quota || 0)-(est.usage || 0))/1048576).toFixed(0),
        quotaMB: ((est.quota || 0) / (1024 * 1024)).toFixed(0)
      };
    } catch {
      return null;
    }
  }
  return null;
}

// Delete children under the same write lock as their owners. Never use
// objectStore.clear() here: the other shelf can be open in another tab.
export async function clearShelfData() {
  const {transaction, result, tables} = await import('./vault.js');
  const ids = await transaction([...tables,'vault','ocrCache','txCache'], 'readwrite', async store => {
    const series = (await result(store('series').getAll())).filter(inShelf).map(s=>s.id);
    const chapters = (await Promise.all(series.map(id=>
      result(store('chapters').index('seriesId').getAllKeys(id))))).flat();
    async function deleteChildren(table,index,id) {
      const rows = store(table);
      for (const key of await result(rows.index(index).getAllKeys(id))) rows.delete(key);
    }
    await Promise.all([
      ...chapters.map(id=>deleteChildren('pages','chapterId',id)),
      ...[...series,globalScope].map(id=>deleteChildren('glossary','seriesId',id))
    ]);
    for (const id of chapters) store('chapters').delete(id);
    for (const id of series) store('series').delete(id);
    for (const name of ['ocrCache','txCache']) store(name).delete(shelfCacheRange());
    const archives = store('vault').openCursor();
    archives.onsuccess = () => {
      const row = archives.result;
      if (!row) return;
      if (row.value.privateSpace === privateSpace) row.delete();
      row.continue();
    };
    return {series,chapters};
  });
  for (const id of ids.chapters) {
    setChapterQueue(id,null);
    localStorage.removeItem('hanru.background.'+id);
  }
  for (const id of ids.series) localStorage.removeItem('hanru.update.'+id);
  localStorage.removeItem(privateSpace ? 'hanru.daily.private' : 'hanru.daily.main');
  globalThis.dispatchEvent?.(new Event('hanru-clear-cache'));
}
