// Transactions keep the live library and the recycle bin consistent, including on quota failure.
import { openDB, setChapterQueue, getPagesByChapter } from './db.js';
import { inShelf, privateSpace } from './private-space.js';

export const day = 86400000;
export const result = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
export async function transaction(names, mode, work) {
  const db = await openDB();
  const tr = db.transaction(names, mode);
  const done = new Promise((resolve, reject) => {
    tr.oncomplete = resolve;
    tr.onabort = () => reject(tr.error || Error('บันทึกไม่สำเร็จ'));
  });
  try {
    const value = await work((name) => tr.objectStore(name));
    await done;
    return value;
  } catch (error) {
    try {
      tr.abort();
    } catch {}
    await done.catch(() => {});
    throw error;
  }
}
export const tables = ['series', 'chapters', 'pages', 'glossary'];
export const snapshotKey = 'auto-' + privateSpace;
export function putArchive(store, kind, title, data, id = crypto.randomUUID()) {
  return result(store.put({ id, kind, title, privateSpace, at: Date.now(), data }));
}
export async function recycle(id, whole) {
  const removed = await transaction([...tables, 'vault'], 'readwrite', async (s) => {
    const chapter = whole ? null : await result(s('chapters').get(id));
    if (!whole && !chapter) return [];
    const owner = await result(s('series').get(whole ? id : chapter.seriesId));
    if (!inShelf(owner)) throw Error('ไม่พบเรื่องในชั้นนี้');
    const chapters = whole ? await result(s('chapters').index('seriesId').getAll(id)) : [chapter];
    const glossary = whole ? await result(s('glossary').index('seriesId').getAll(id)) : [];
    const pages = (
      await Promise.all(chapters.map((c) => result(s('pages').index('chapterId').getAll(c.id))))
    ).flat();
    const data = { series: [owner], chapters, glossary, pages };
    await putArchive(s('vault'), 'trash', whole ? owner.title : owner.title + ' · ' + chapter.title, data);
    for (const name of tables)
      if (whole || name !== 'series') for (const row of data[name]) s(name).delete(row.id);
    return chapters.map((c) => c.id);
  });
  for (const id of removed) setChapterQueue(id, null);
}
export function listArchive() {
  return transaction(
    ['vault'],
    'readwrite',
    (s) =>
      new Promise((resolve, reject) => {
        const rows = [];
        const cursor = s('vault').openCursor();
        cursor.onerror = () => reject(cursor.error);
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c) return resolve(rows.sort((a, b) => b.at - a.at));
          const { id, kind, title, at, privateSpace: priv } = c.value;
          if (kind !== 'auto' && Date.now() - at >= 30 * day) c.delete();
          else if (priv === privateSpace) rows.push({ id, kind, title, at });
          c.continue();
        };
      })
  );
}
export async function archiveItem(id, remove = false) {
  return transaction(['vault'], remove ? 'readwrite' : 'readonly', async (s) => {
    const item = await result(s('vault').get(id));
    if (item?.privateSpace !== privateSpace) throw Error('ไม่พบรายการ');
    if (remove) await result(s('vault').delete(id));
    return item;
  });
}
// Keep the previous lettering in edit history only. If any write fails, the
// whole chapter (including the progress count) stays at its previous version.
export async function resetChapterTranslations(chapter, pages, active) {
  const detached = new Map();
  // WebKit can retire the backing file of a Blob when replacing its record.
  // Read bytes outside the write transaction and recheck each version inside.
  const ua = globalThis.navigator?.userAgent || '';
  if (/AppleWebKit/i.test(ua) && !/(?:Chrome|Chromium|Edg)\//i.test(ua)) {
    for (const old of await getPagesByChapter(chapter.id)) {
      if (!active()) throw Error('หยุดเริ่มรอบใหม่แล้ว');
      if (!old.imageBlob) continue;
      const bytes = await old.imageBlob.arrayBuffer();
      if (bytes.byteLength !== old.imageBlob.size) throw Error('อ่านภาพต้นฉบับไม่ครบ');
      detached.set(old.id, {version:old.updatedAt, blob:new Blob([bytes], {type:old.imageBlob.type})});
    }
  }
  return transaction(['pages','vault','series','chapters'], 'readwrite', async store => {
    const current = await result(store('chapters').get(chapter.id));
    const owner = current && await result(store('series').get(current.seriesId));
    if (!inShelf(owner) || current.seriesId !== chapter.seriesId) throw Error('ไม่พบตอนในชั้นนี้');
    const records = store('pages');
    const stored = await result(records.index('chapterId').getAll(chapter.id));
    if (stored.length !== pages.length || stored.some(p => pages[p.index]?.id !== p.id))
      throw Error('รายการหน้าเปลี่ยนไป กรุณาเปิดตอนใหม่');
    const now = Date.now();
    const cleared = [];
    for (const old of stored) {
      if (!active()) throw Error('หยุดเริ่มรอบใหม่แล้ว');
      const image = detached.get(old.id);
      if (image && image.version !== old.updatedAt) throw Error('หน้านี้มีการแก้ไข กรุณาเปิดตอนใหม่');
      if (old.translated || old.bubbles?.length || old.translationDraft) {
        await putArchive(store('vault'), 'edit',
          owner.title+' · '+current.title+' ก่อนแปลใหม่ หน้า '+(old.index+1), {...old,imageBlob:null});
      }
      const next = {...old, imageBlob:image?.blob || old.imageBlob, bubbles:[], watermarks:[],
        translated:false, translationDraft:null, translatedStyle:'', engineUsed:'', ocrVersion:0,
        reviewEmpty:false, reviewUnavailable:false, translationRunAt:now, updatedAt:now};
      await result(records.put(next));
      cleared[old.index] = next;
    }
    if (!active()) throw Error('หยุดเริ่มรอบใหม่แล้ว');
    await result(store('chapters').put({...current, translatedCount:0, updatedAt:now}));
    return cleared;
  });
}

export function undoEdit(id) {
  return transaction(['vault', 'pages', 'series', 'chapters'], 'readwrite', async (s) => {
    const item = await result(s('vault').get(id));
    if (item?.privateSpace !== privateSpace || item.kind !== 'edit') throw Error('ไม่พบประวัติ');
    const old = item.data;
    const page = await result(s('pages').get(old.id));
    const ch = page && (await result(s('chapters').get(page.chapterId)));
    if (!ch || ch.id !== old.chapterId || !inShelf(await result(s('series').get(ch.seriesId))))
      throw Error('กรุณากู้ตอนก่อน');
    await putArchive(s('vault'), 'edit', item.title, { ...page, imageBlob: null });
    s('pages').put({ ...old, imageBlob: page.imageBlob, updatedAt: Date.now() });
    ch.translatedCount = Math.max(
      0,
      ch.translatedCount + Number(!!old.translated) - Number(!!page.translated)
    );
    s('chapters').put(ch);
    s('vault').delete(id);
  });
}
