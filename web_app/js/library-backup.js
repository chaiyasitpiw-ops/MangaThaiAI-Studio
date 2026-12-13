// A binary container keeps image blobs out of base64 strings on memory-limited phones.
import { globalScope, inShelf } from './private-space.js';
import { chapterSourceKey, openDB } from './db.js';

const stores = ['series', 'chapters', 'pages', 'glossary'];
const magic = 'HanruLibrary1\n';
function readAll(tr, name) {
  return new Promise((resolve, reject) => {
    const r = tr.objectStore(name).getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function exportLibrary() {
  const db = await openDB();
  const tr = db.transaction(stores);
  const entries = await Promise.all(stores.map(s => readAll(tr, s)));
  const data = Object.fromEntries(stores.map((s,i) => [s, entries[i]]));
  data.series = data.series.filter(inShelf);
  const owners = new Set(data.series.map(s=>s.id));
  data.chapters = data.chapters.filter(c=>owners.has(c.seriesId));
  const chapters = new Set(data.chapters.map(c=>c.id));
  data.pages = data.pages.filter(p=>chapters.has(p.chapterId));
  data.glossary = data.glossary.filter(g=>g.seriesId===globalScope || owners.has(g.seriesId));
  const blobs = [];
  let offset = 0;
  for (const page of data.pages) {
    if (page.imageBlob instanceof Blob) {
      const blob = page.imageBlob;
      page.imagePart = { offset, length: blob.size, type: blob.type };
      offset += blob.size;
      blobs.push(blob);
    }
    delete page.imageBlob;
  }
  const json = new TextEncoder().encode(JSON.stringify(data));
  const size = new DataView(new ArrayBuffer(4));
  size.setUint32(0, json.length);
  return new Blob([magic, size, json, ...blobs], { type: 'application/octet-stream' });
}
export async function readLibraryBackup(file) {
  const prefix = magic.length + 4;
  if ((await file.slice(0, magic.length).text()) !== magic) throw Error('ไฟล์นี้ไม่ใช่คลัง Hanru');
  const length = new DataView(await file.slice(magic.length, prefix).arrayBuffer()).getUint32(0);
  if (length > file.size - prefix) throw Error('ไฟล์สำรองไม่ครบ');
  const data = JSON.parse(await file.slice(prefix, prefix + length).text());
  for (const s of stores) {
    if (!Array.isArray(data[s]) || data[s].some(r => !r || typeof r.id !== 'string') ||
        new Set(data[s].map(r => r.id)).size !== data[s].length) throw Error('รายการในไฟล์สำรองไม่ถูกต้อง');
  }
  for (const ch of data.chapters) {
    for (const name of ['pageCount','translatedCount','lastPageIndex']) {
      if (ch[name] != null && (!Number.isSafeInteger(ch[name]) || ch[name] < 0)) throw Error('เลขหน้าในไฟล์ไม่ถูกต้อง');
    }
    if (ch.sourceUrl && typeof ch.sourceUrl !== 'string') throw Error('ลิงก์ตอนไม่ถูกต้อง');
  }
  for (const p of data.pages) {
    if (!Array.isArray(p.bubbles) || (p.translationDraft && (!Array.isArray(p.translationDraft.missing) || !Array.isArray(p.translationDraft.ready)))) throw Error('ข้อมูลคำแปลไม่ถูกต้อง');
  }
  const series = new Set(data.series.map(s => s.id)), chapters = new Set(data.chapters.map(c => c.id));
  if (data.chapters.some(c => !series.has(c.seriesId)) || data.pages.some(p => !chapters.has(p.chapterId) || !Number.isSafeInteger(p.index))) throw Error('ข้อมูลตอนในไฟล์ไม่ครบ');
  for (const p of data.pages) {
    const part = p.imagePart;
    delete p.imagePart;
    p.imageBlob = null;
    if (!part) continue;
    if (![part.offset,part.length].every(n => Number.isSafeInteger(n) && n >= 0) || prefix + length + part.offset + part.length > file.size) throw Error('ภาพในไฟล์ไม่ครบ');
    p.imageBlob = file.slice(prefix + length + part.offset, prefix + length + part.offset + part.length, part.type);
  }
  return data;
}
function importPlan(chapters, existing) {
  const ids = new Set(existing.map(c => c.id));
  const keys = new Set(existing.map(c => c.importKey || chapterSourceKey(c.sourceUrl)).filter(Boolean));
  return chapters.filter(c => {
    const key = c.importKey || chapterSourceKey(c.sourceUrl);
    if (ids.has(c.id) || key && keys.has(key)) return false;
    ids.add(c.id);
    if (key) keys.add(key);
    return true;
  });
}
export async function restoreLibrary(data, preview = false) {
  const db = await openDB();
  if (preview) return importPlan(data.chapters, await readAll(db.transaction('chapters'), 'chapters')).length;
  return new Promise((resolve, reject) => {
    const tr = db.transaction(stores, 'readwrite');
    const request = tr.objectStore('chapters').getAll();
    let count = 0;
    request.onsuccess = () => {
      const chapters = importPlan(data.chapters, request.result);
      count = chapters.length;
      const ids = new Set(chapters.map(c => c.id));
      const seriesIds = new Set(chapters.map(c => c.seriesId));
      const addMissing = (name,row) => {
        const store = tr.objectStore(name);
        const key = store.getKey(row.id);
        key.onsuccess = () => { if (key.result === undefined) store.add(row); };
      };
      for (const row of data.series) if (seriesIds.has(row.id)) addMissing('series', row);
      for (const row of chapters) tr.objectStore('chapters').add(row);
      for (const row of data.pages) if (ids.has(row.chapterId)) tr.objectStore('pages').add(row);
      for (const row of data.glossary) {
        if (['__global__','__private_global__'].includes(row.seriesId) || seriesIds.has(row.seriesId) || request.result.some(c => c.seriesId === row.seriesId)) addMissing('glossary',row);
      }
    };
    tr.oncomplete = () => resolve(count);
    tr.onabort = () => reject(tr.error || Error('กู้คืนไม่สำเร็จ'));
  });
}
