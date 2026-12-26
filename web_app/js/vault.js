// Transactions keep the live library and the recycle bin consistent, including on quota failure.
import { openDB, setChapterQueue } from './db.js';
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
