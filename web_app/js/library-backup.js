// A binary container keeps image blobs out of base64 strings on memory-limited phones.
import { globalScope, inShelf, privateSpace } from './private-space.js';
import { transaction, result, putArchive, tables as stores } from './vault.js';
import { chapterSourceKey } from './db.js';

const magic = 'HanruLibrary1\n';
// One consistent snapshot. Read each chapter via its index, never unrelated shelf images.
export async function exportLibrary() {
  const blobs = [];
  let offset = 0;
  const data = await transaction(stores, 'readonly', async (s) => {
    const series = (await result(s('series').getAll())).filter(inShelf);
    const owners = new Set(series.map((row) => row.id));
    const chapters = (await result(s('chapters').getAll())).filter((c) => owners.has(c.seriesId));
    const glossary = (await result(s('glossary').getAll())).filter(
      (g) => g.seriesId === globalScope || owners.has(g.seriesId)
    );
    const pages = [];
    for (const c of chapters) {
      const group = await result(s('pages').index('chapterId').getAll(c.id));
      for (const page of group) {
        const blob = page.imageBlob;
        if (blob instanceof Blob) {
          page.imagePart = { offset, length: blob.size, type: blob.type };
          offset += blob.size;
          blobs.push(blob);
        }
        delete page.imageBlob;
        pages.push(page);
      }
    }
    return { series, chapters, pages, glossary, shelf: privateSpace };
  });
  validatePages(data);
  const json = new TextEncoder().encode(JSON.stringify(data));
  const size = new DataView(new ArrayBuffer(4));
  size.setUint32(0, json.length);
  return new Blob([magic, size, json, ...blobs], { type: 'application/octet-stream' });
}
export async function readLibraryBackup(file) {
  const prefix = magic.length + 4;
  if ((await file.slice(0, magic.length).text()) !== magic) throw Error('ไฟล์นี้ไม่ใช่คลัง Hanru');
  if (file.size < prefix) throw Error('ไฟล์สำรองไม่ครบ');
  const length = new DataView(await file.slice(magic.length, prefix).arrayBuffer()).getUint32(0);
  if (length > file.size - prefix) throw Error('ไฟล์สำรองไม่ครบ');
  const data = JSON.parse(await file.slice(prefix, prefix + length).text());
  for (const s of stores) {
    if (
      !Array.isArray(data[s]) ||
      data[s].some((r) => !r || typeof r.id !== 'string') ||
      new Set(data[s].map((r) => r.id)).size !== data[s].length
    )
      throw Error('รายการในไฟล์สำรองไม่ถูกต้อง');
  }
  for (const ch of data.chapters) {
    for (const name of ['pageCount', 'translatedCount', 'lastPageIndex']) {
      if (ch[name] != null && (!Number.isSafeInteger(ch[name]) || ch[name] < 0))
        throw Error('เลขหน้าในไฟล์ไม่ถูกต้อง');
    }
    if (ch.sourceUrl && typeof ch.sourceUrl !== 'string') throw Error('ลิงก์ตอนไม่ถูกต้อง');
  }
  for (const p of data.pages) {
    if (
      !Array.isArray(p.bubbles) ||
      (p.translationDraft &&
        (!Array.isArray(p.translationDraft.missing) || !Array.isArray(p.translationDraft.ready)))
    )
      throw Error('ข้อมูลคำแปลไม่ถูกต้อง');
  }
  const series = new Set(data.series.map((s) => s.id)),
    chapters = new Set(data.chapters.map((c) => c.id));
  if (
    data.chapters.some((c) => !series.has(c.seriesId)) ||
    data.pages.some((p) => !chapters.has(p.chapterId) || !Number.isSafeInteger(p.index))
  )
    throw Error('ข้อมูลตอนในไฟล์ไม่ครบ');
  let end = 0;
  for (const p of data.pages) {
    const part = p.imagePart;
    delete p.imagePart;
    p.imageBlob = null;
    if (!part) continue;
    if (
      ![part.offset, part.length].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      prefix + length + part.offset + part.length > file.size
    )
      throw Error('ภาพในไฟล์ไม่ครบ');
    if (part.offset !== end || !part.length) throw Error('ตำแหน่งข้อมูลภาพไม่ถูกต้อง');
    end += part.length;
    p.imageBlob = file.slice(
      prefix + length + part.offset,
      prefix + length + part.offset + part.length,
      part.type
    );
  }
  if (prefix + length + end !== file.size) throw Error('ขนาดไฟล์สำรองไม่ถูกต้อง');
  validatePages(data);
  return data;
}

export function validatePages(data) {
  const groups = new Map(data.chapters.map((c) => [c.id, new Map()]));
  for (const p of data.pages) {
    const group = groups.get(p.chapterId);
    if (!group || !Number.isSafeInteger(p.index) || p.index < 0 || group.has(p.index))
      throw Error('เลขหน้าติดลบ ซ้ำ หรือไม่พบตอน');
    group.set(p.index, p);
  }
  for (const c of data.chapters) {
    const group = groups.get(c.id);
    if (
      !Number.isSafeInteger(c.pageCount) ||
      c.pageCount !== group.size ||
      [...group.keys()].some((i) => i >= c.pageCount)
    )
      throw Error('จำนวนหน้าหรือเลขหน้าไม่ตรงกับตอน ' + (c.title || c.id));
  }
  return groups;
}
const source = (c) => c.importKey || chapterSourceKey(c.sourceUrl);
export async function restoreLibrary(data, preview = false, options = {}) {
  const groups = validatePages(data);
  const owners = new Set(data.series.map((r) => r.id));
  if (
    data.series.some((row) => !inShelf(row)) ||
    data.glossary.some((g) => g.seriesId !== globalScope && !owners.has(g.seriesId))
  )
    throw Error('เปิดชั้นหนังสือให้ตรงกับไฟล์ก่อนกู้คืน');
  return transaction([...stores, 'vault'], preview ? 'readonly' : 'readwrite', async (s) => {
    const existing = await result(s('chapters').getAll());
    const ids = new Map(existing.map((c) => [c.id, c]));
    const shelfIds = new Set((await result(s('series').getAll())).filter(inShelf).map(row=>row.id));
    const keys = new Set(existing.filter(ch=>shelfIds.has(ch.seriesId)).map(source).filter(Boolean));
    const incoming = new Set(data.chapters.filter(ch=>!keys.has(source(ch))).map(ch=>ch.seriesId));
    let added = 0,
      repaired = 0,
      edited = 0;
    for (const row of data.series) {
      const local = await result(s('series').get(row.id));
      if (local && !inShelf(local)) throw Error('รหัสเรื่องซ้ำกับชั้นอื่น');
      if (
        !preview &&
        !local &&
        (options.trash || incoming.has(row.id) || !data.chapters.some(ch=>ch.seriesId===row.id))
      )
        s('series').add(row);
      else if (!preview && local && options.sync && row.updatedAt > local.updatedAt) {
        s('series').put({ ...row, privateShelf: local.privateShelf });
      }
    }
    for (const ch of data.chapters) {
      const local = ids.get(ch.id);
      const key = source(ch);
      const pages = groups.get(ch.id);
      if (!local) {
        if (key && keys.has(key)) {
          if (options.sync) throw Error('พบตอนจากลิงก์เดียวกันแต่คนละรหัส กรุณาซิงก์จากไฟล์ต้นทางเดียวกัน');
          continue;
        }
        if (key) keys.add(key);
        added++;
        if (!preview) {
          s('chapters').add({
            ...ch,
            translatedCount: [...pages.values()].filter((p) => p.translated).length
          });
          for (const p of pages.values()) s('pages').add(p);
        }
        continue;
      }
      if (local.seriesId !== ch.seriesId || (key && source(local) && key !== source(local)))
        throw Error('รหัสตอนขัดแย้งกัน');
      const current = await result(s('pages').index('chapterId').getAll(ch.id));
      const slots = new Map(current.map((p) => [p.index, p]));
      if (
        slots.size !== current.length ||
        current.some((p) => p.index < 0 || p.index >= Math.max(ch.pageCount, local.pageCount))
      )
        throw Error('เลขหน้าเดิมผิดปกติ กรุณาตรวจคลังก่อน');
      for (const [index, page] of pages) {
        const old = slots.get(index);
        if (!old) {
          if (!preview) s('pages').add(page);
          slots.set(index, page);
          repaired++;
          continue;
        }
        const imageBlob = old.imageBlob || page.imageBlob;
        const fill = !old.imageBlob && !!imageBlob;
        const newer =
          options.sync &&
          page.updatedAt > old.updatedAt &&
          page.translated &&
          (!old.bubbles?.some((b) => b.manual) || page.bubbles?.some((b) => b.manual));
        if (newer || fill) {
          if (old.id !== page.id || (old.imageUrl && page.imageUrl && old.imageUrl !== page.imageUrl))
            throw Error('หน้าคนละต้นฉบับ');
          if (newer) edited++;
          if (fill) repaired++;
          const merged = { ...(newer ? page : old), imageBlob };
          if (!preview) {
            if (newer)
              await putArchive(s('vault'), 'edit', ch.title + ' หน้า ' + (index + 1), {
                ...old,
                imageBlob: null
              });
            s('pages').put(merged);
          }
          slots.set(index, merged);
        }
      }
      if (!preview) {
        const base =
          options.sync && ch.readAt > local.readAt
            ? { ...local, lastPageIndex: ch.lastPageIndex, readAt: ch.readAt }
            : local;
        s('chapters').put({
          ...base,
          pageCount: Math.max(ch.pageCount, local.pageCount),
          translatedCount: [...slots.values()].filter((p) => p.translated).length
        });
      }
    }
    if (!preview)
      for (const row of data.glossary) {
        if (row.seriesId !== globalScope && !(await result(s('series').getKey(row.seriesId)))) continue;
        const old = await result(s('glossary').get(row.id));
        if (!old) s('glossary').add(row);
        else if (options.sync && old.seriesId === row.seriesId && row.updatedAt > old.updatedAt)
          s('glossary').put(row);
      }
    return options.detail ? { added, repaired, edited } : added;
  });
}
