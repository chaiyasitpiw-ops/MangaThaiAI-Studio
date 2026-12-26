import {
  importChapter,
  getSettings,
  saveSettings,
  getAllSeries,
  getSeries,
  getChapter,
  getChaptersBySeries,
  getPagesByChapter,
  saveSeries,
  saveChapter
} from './db.js';
import { inShelf, privateSpace } from './private-space.js';
import { importBook } from './books.js';
import { fetchMangaFromUrl } from './url-fetcher.js';

const el = (id) => document.getElementById(id);
function result(parent, label, action) {
  const button = document.createElement('button');
  button.textContent = label;
  button.onclick = action;
  parent.append(button);
}

async function syncReading(url) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:') throw Error('ใช้ที่อยู่ HTTPS เท่านั้น');
  const init = { credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' };
  const response = await fetch(endpoint, init);
  if (!response.ok && response.status !== 404) throw Error('อ่านไฟล์ซิงก์ไม่ได้');
  const data = response.ok ? await response.json() : { format: 'hanru-progress-1', positions: {} };
  if (
    data?.format !== 'hanru-progress-1' ||
    !data.positions ||
    Array.isArray(data.positions) ||
    typeof data.positions !== 'object'
  )
    throw Error('รูปแบบไฟล์ซิงก์ไม่ถูกต้อง');
  const updates = [];
  for (const series of (await getAllSeries()).filter(inShelf)) {
    if (series.isDemo) continue;
    for (const ch of await getChaptersBySeries(series.id)) {
      const remote = data.positions[ch.id];
      const at = ch.readAt || 0;
      if (
        Number.isSafeInteger(remote?.at) &&
        remote.at > at &&
        Number.isInteger(remote.page) &&
        remote.page >= 0 &&
        remote.page < ch.pageCount
      ) {
        updates.push({ series, ch: { ...ch, lastPageIndex: remote.page, readAt: remote.at } });
      } else if (at) data.positions[ch.id] = { at, page: ch.lastPageIndex };
    }
  }
  const etag = response.headers.get('etag');
  const headers = { 'Content-Type': 'application/json' };
  if (etag) headers['If-Match'] = etag;
  if (response.status === 404) headers['If-None-Match'] = '*';
  const saved = await fetch(endpoint, { ...init, method: 'PUT', headers, body: JSON.stringify(data) });
  if (!saved.ok) throw Error('บันทึกไฟล์ซิงก์ไม่ได้ ลองใหม่อีกครั้ง');
  for (const { ch, series } of updates) {
    await saveChapter(ch);
    if (ch.readAt > (series.lastReadAt || 0)) {
      series.lastReadAt = ch.readAt;
      series.lastChapterId = ch.id;
      await saveSeries(series);
    }
  }
}

export function installLibraryTools({ reader, refresh, notify, progress, openNext }) {
  const settings = getSettings();
  let active, chapters;
  function run(id, action, event = 'click') {
    const node = el(id);
    node.addEventListener(event, async (e) => {
      e.preventDefault();
      const files = Array.from(node.files || []);
      node.disabled = true;
      try {
        await action(files);
      } catch (error) {
        notify(error.message || 'ทำรายการไม่สำเร็จ', 4500);
      } finally {
        node.disabled = false;
        if (node.type === 'file') node.value = '';
        progress(false);
      }
    });
  }
  for (const id of ['economy', 'learnEdits', 'watchFavorites']) {
    el(id).checked = !!settings[id];
    el(id).onchange = () => saveSettings({ [id]: el(id).checked });
  }
  el('favoritesOnly').onchange = refresh;
  for (const id of ['bookFile', 'chapterFile'])
    run(
      id,
      async (files) => {
        if (!files.length) return;
        const existing = id === 'chapterFile' ? active : null;
        const title = prompt(
          existing ? 'ชื่อตอน' : 'ชื่อหนังสือ',
          files[0].name.replace(/\.[^.]+$/, '')
        )?.trim();
        if (!title) return;
        const book = await importBook(
          files,
          title,
          (i, n) => progress(true, 'นำเข้าหน้า ' + i + '/' + n, (i / n) * 100),
          existing
        );
        el('seriesModal').classList.remove('open');
        await refresh();
        await reader.openChapter(book.series, book.chapter);
      },
      'change'
    );
  run('syncProgress', async () => {
    if (!el('syncUrl').value.trim()) return notify('กรอกที่อยู่ไฟล์ตำแหน่งอ่านก่อน');
    await syncReading(el('syncUrl').value.trim());
    await refresh();
    notify('ซิงก์ตำแหน่งอ่านแล้ว');
  });
  run('saveProfile', async () => {
    const saved = await saveSeries({
      ...active,
      category: el('category').value.trim(),
      favorite: el('favorite').checked,
      memory: el('memory').value.trim()
    });
    if (active.id === saved.id) Object.assign(active, saved);
    await refresh();
    notify('บันทึกข้อมูลเรื่องแล้ว');
  });
  run('forgetEdits', async () => {
    if (!confirm('ล้างคำแก้ไขที่จำไว้ของเรื่องนี้หรือไม่? คำแปลบนหน้าเดิมยังอยู่')) return;
    const saved = await saveSeries({ ...active, corrections: [] });
    if (active.id === saved.id) {
      Object.assign(active, saved);
      el('seriesSpace').textContent = el('seriesSpace').textContent.replace(
        /จำคำแก้ไข .+$/,
        'จำคำแก้ไข 0 รายการ'
      );
    }
    await refresh();
    notify('ล้างคำแก้ไขแล้ว');
  });
  run('translateSelected', async () => {
    const chosen = new Set([...el('seriesChaptersList').querySelectorAll('input:checked')].map((x) => x.value));
    const queue = chapters.filter((ch) => chosen.has(ch.id)).reverse();
    if (!queue.length) return notify('เลือกตอนก่อนเริ่มแปล');
    el('seriesModal').classList.remove('open');
    await reader.openChapter(active, queue.shift(), { autoTranslateMissing: true, remaining: queue });
  });
  run(
    'searchDialog',
    async () => {
      const query = el('dialogQuery').value.trim().toLowerCase();
      const output = el('dialogResults');
      output.replaceChildren();
      if (!query) return;
      for (const series of (await getAllSeries()).filter(inShelf)) {
        for (const chapter of await getChaptersBySeries(series.id)) {
          for (const page of await getPagesByChapter(chapter.id)) {
            const hit = page.bubbles.find((b) =>
              [b.original, b.thai].some((text) => text?.toLowerCase().includes(query))
            );
            if (!hit) continue;
            result(
              output,
              series.title +
                ' · ' +
                chapter.title +
                ' หน้า ' +
                (page.index + 1) +
                ' — ' +
                (hit.thai || hit.original),
              async () => {
                const savedSeries = await getSeries(series.id);
                const savedChapter = await getChapter(chapter.id);
                if (!savedChapter || !inShelf(savedSeries)) {
                  output.replaceChildren();
                  return notify('ตอนนี้ถูกลบออกจากคลังแล้ว');
                }
                await reader.openChapter(savedSeries, { ...savedChapter, lastPageIndex: page.index });
              }
            );
            if (output.childElementCount >= 100) {
              output.append('แสดง 100 หน้าแรก');
              return;
            }
          }
        }
      }
      if (!output.childElementCount) output.textContent = 'ไม่พบบทพูด';
    },
    'submit'
  );
  async function checkNew() {
    let downloaded=0;
    const output = el('updateResults');
    output.replaceChildren();
    let errors = 0,
      checked = 0;
    for (const series of (await getAllSeries()).filter((s) => inShelf(s) && s.favorite)) {
      const list = await getChaptersBySeries(series.id);
      const latest = list.find((ch) => ch.sourceUrl);
      if (!latest) continue;
      checked++;
      try {
        const fresh = await fetchMangaFromUrl(latest.sourceUrl, getSettings().workerUrl);
        const url = fresh.nextChapterUrl;
        if (/^https?:\/\//i.test(url) && !list.some((ch) => ch.sourceUrl === url)) {
          if(!privateSpace && getSettings().autoDownload && !getSettings().economy) {
            const data=await fetchMangaFromUrl(url,getSettings().workerUrl);
            if(!data.images?.length || data.images.length>500) throw Error('จำนวนหน้าเกินขีดจำกัด');
            const {chapter}=await importChapter({...data,sourceUrl:url},series,series.id);
            const {pinMissing}=await import('./library-care.js');
            await pinMissing(chapter,192*1048576);
            downloaded++;
          }
          result(output, series.title + ' · เปิดตอนถัดไป', () => openNext(url, series.id));
        }
      } catch {
        errors++;
      }
    }
    if (output.childElementCount) notify('มีตอนถัดไป ' + output.childElementCount + ' เรื่อง ดูที่คลัง', 5000);
    else output.textContent = checked ? 'ยังไม่พบตอนใหม่' : 'เพิ่มเรื่องจากลิงก์ในรายการโปรดก่อน';
    if(downloaded) {await refresh(); output.append(' · ดาวน์โหลดแล้ว '+downloaded+' ตอน');}
    if (errors) output.append(' · ตรวจไม่ได้ ' + errors + ' เรื่อง');
  }
  run('checkUpdates', checkNew);
  if (!privateSpace && (settings.watchFavorites || settings.autoDownload) && navigator.onLine && !settings.economy)
    checkNew().catch(() => notify('ตรวจตอนใหม่ไม่สำเร็จ'));
  return async (series, list) => {
    active = series;
    chapters = list;
    el('category').value = series.category || '';
    el('memory').value = series.memory || '';
    el('favorite').checked = !!series.favorite;
    el('seriesSpace').textContent = 'กำลังคำนวณพื้นที่…';
    let size = 0;
    for (const ch of list) {
      if (active !== series) return;
      for (const p of await getPagesByChapter(ch.id)) size += p.imageBlob?.size || 0;
    }
    if (active === series)
      el('seriesSpace').textContent =
        'ภาพบนเครื่อง ' +
        (size / 1048576).toFixed(1) +
        ' MB · จำคำแก้ไข ' +
        (series.corrections?.length || 0) +
        ' รายการ';
  };
}
