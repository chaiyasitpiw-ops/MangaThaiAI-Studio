import { downloadBudget } from './reader-extras.js';
import {
  allowPrefetch, clearTranslationCaches, shelfCacheRange,
  getSettings,
  saveSettings,
  getStorageEstimate,
  getAllSeries,
  getChaptersBySeries,
  getPagesByChapter,
  forEachPageByChapter,
  pinPageImage
} from './db.js';
import { clearImageCache, fetchImageAsBlob } from './url-fetcher.js';
import { privateSpace, inShelf } from './private-space.js';
import {
  transaction,
  result,
  putArchive,
  snapshotKey,
  listArchive,
  undoEdit,
  archiveItem,
  day
} from './vault.js';
import { lock, unlock, syncLibrary, installPin } from './portable.js';
import { exportLibrary, readLibraryBackup, restoreLibrary } from './library-backup.js';
import { usage, logIssue, diagnosticsKey } from './usage.js';
import { download } from './books.js';

const el = (id) => document.getElementById(id);
const mb = (n) => (n / 1048576).toFixed(1);
const autoKey = 'autoBackup' + privateSpace;
const totals = (c) =>
  'เพิ่ม ' + c.added + ' ตอน · เติม ' + c.repaired + ' หน้า · รับการแก้ไข ' + c.edited + ' หน้า';

export async function pinMissing(chapter, limit = Infinity, automatic = false) {
  limit = await downloadBudget(limit);
  let saved = 0,
    bytes = 0;
  const pages = await getPagesByChapter(chapter.id);
  for (const p of pages) {
    if (p.imageBlob?.size || !/^https?:\/\//i.test(p.imageUrl)) continue;
    if (bytes >= limit) throw Error('พื้นที่ว่างไม่พอสำหรับเก็บตอนนี้');
    if (automatic && !allowPrefetch()) throw Error('หยุดดาวน์โหลด · ตรวจไม่พบ Wi-Fi');
    const blob = await fetchImageAsBlob(p.imageUrl, p.referer || chapter.sourceUrl, getSettings().workerUrl);
    if (!blob?.size || bytes + blob.size > limit)
      throw Error('ดาวน์โหลดไม่ครบ เก็บภาพที่เหลือในหน้าสถานะตอน');
    await pinPageImage(p.id, blob);
    saved++;
    bytes += blob.size;
  }
  return saved;
}
async function recount(id) {
  return transaction(['chapters', 'pages'], 'readwrite', async (s) => {
    const c = await result(s('chapters').get(id));
    if (!c) return;
    const pages = await result(s('pages').index('chapterId').getAll(id));
    const slots = new Set(pages.map((p) => p.index));
    if (slots.size !== pages.length || pages.some((p) => p.index < 0 || p.index >= pages.length)) return;
    s('chapters').put({
      ...c,
      pageCount: Math.max(c.pageCount, pages.length),
      translatedCount: pages.filter((p) => p.translated).length
    });
  });
}
export async function inspectLibrary(repair = false) {
  let chapters = 0,
    read = 0,
    total = 0,
    translated = 0,
    images = 0,
    text = 0,
    remote = 0,
    failed = 0;
  const issues = [];
  for (const series of (await getAllSeries()).filter(inShelf)) {
    for (const c of await getChaptersBySeries(series.id)) {
      chapters++;
      if (c.readAt) read++;
      if (repair) {
        await recount(c.id);
        try {
          await pinMissing(c);
        } catch {
          failed++;
        }
      }
      let chapterPages = 0;
      let chapterTranslated = 0;
      const seenIndices = new Set();
      let indexInvalid = false;
      await forEachPageByChapter(c.id, (p) => {
        chapterPages++;
        if (Number.isInteger(p.index) && p.index >= 0) seenIndices.add(p.index);
        else indexInvalid = true;
        if (p.translated) {
          chapterTranslated++;
          translated++;
        }
        if (!p.imageBlob?.size) remote++;
        images += p.imageBlob?.size || 0;
        text += new Blob([JSON.stringify([p.bubbles, p.translationDraft])]).size;
      });
      if (!indexInvalid) {
        for (let i = 0; i < chapterPages; i++) {
          if (!seenIndices.has(i)) { indexInvalid = true; break; }
        }
      }
      if (
        (repair ? c.pageCount > chapterPages : c.pageCount !== chapterPages) ||
        indexInvalid ||
        (!repair && c.translatedCount !== chapterTranslated)
      )
        issues.push(series.title + ' · ' + c.title);
      total += chapterPages;
    }
  }
  const cache = await transaction(['ocrCache', 'txCache'], 'readonly', async (s) => {
    let bytes = 0;
    for (const name of ['ocrCache', 'txCache']) {
      await new Promise((resolve, reject) => {
        const cursor = s(name).openCursor(shelfCacheRange());
        cursor.onerror = () => reject(cursor.error);
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c) return resolve();
          bytes += new TextEncoder().encode(JSON.stringify(c.value)).length;
          c.continue();
        };
      });
    }
    return bytes;
  });
  return (
    'อ่านแล้ว ' +
    read +
    '/' +
    chapters +
    ' ตอน · แปลแล้ว ' +
    translated +
    '/' +
    total +
    ' หน้า\nภาพ ' +
    mb(images) +
    ' MB · บทพูดและร่าง ' +
    mb(text) +
    ' MB · แคชข้อความและ OCR ชั้นนี้ ~' +
    mb(cache) +
    ' MB\nยังไม่มีภาพในเครื่อง ' +
    remote +
    ' หน้า · โหลดไม่สำเร็จ ' +
    failed +
    ' ตอน\nตอนที่ควรตรวจ ' +
    issues.length +
    (issues.length ? ' · ' + issues.slice(0, 10).join(', ') + '\nใช้ไฟล์สำรองที่ครบเพื่อเติมหน้าที่ขาด' : '')
  );
}

export function installCare({ notify, refresh }) {
  const backup = el('restorePreview'),
    confirmRestore = el('restoreConfirm');
  let pending;
  const fail = (e) => {
    logIssue(e, 'care');
    notify(e.message || 'ทำรายการไม่สำเร็จ', 5000);
  };
  function run(id, fn, event = 'click') {
    const node = typeof id === 'string' ? el(id) : id;
    node.addEventListener(event, async () => {
      if (node.dataset.busy) return;
      node.dataset.busy = 'true';
      node.disabled = true;
      try {
        const message = await fn();
        if (message) notify(message, 4000);
      } catch (e) {
        fail(e);
      } finally {
        node.disabled = false;
        delete node.dataset.busy;
      }
    });
  }
  installPin(run);
  const password = () => {
    const input = el('backupPassword');
    const value = input.value;
    input.value = '';
    return value;
  };
  function send(file) {
    download(file, 'Hanru-' + new Date().toISOString().slice(0, 10) + '.hanru');
  }
  run('exportLibrary', async () => {
    const pass = password();
    const file = await exportLibrary();
    send(pass ? await lock(file, pass) : file);
    return pass ? 'ส่งออกไฟล์เข้ารหัสแล้ว' : 'ส่งออกไฟล์ไม่เข้ารหัสแล้ว';
  });
  run('importLibrary', () => el('backupFile').click());
  run(
    'backupFile',
    async () => {
      const file = el('backupFile').files[0];
      el('backupFile').value = '';
      pending = null;
      confirmRestore.hidden = true;
      if (!file) return;
      backup.textContent = 'กำลังตรวจไฟล์…';
      try {
        const data = await readLibraryBackup(await unlock(file, password()));
        const counts = await restoreLibrary(data, true, { detail: true });
        pending = data;
        backup.textContent = totals(counts) + ' · เก็บคำแปลเดิมไว้';
        confirmRestore.hidden = false;
      } catch (e) {
        backup.textContent = e.message;
        throw e;
      }
    },
    'change'
  );
  run(confirmRestore, async () => {
    if (!pending) return;
    backup.textContent = totals(await restoreLibrary(pending, false, { detail: true }));
    pending = null;
    confirmRestore.hidden = true;
    await refresh();
  });
  run('syncLibrary', async () => {
    if (!confirm('รวมข้อมูลกับไฟล์ส่วนตัวนี้แล้วอัปโหลดคลังเข้ารหัสทั้งชั้น?')) return;
    const url = el('libraryEndpoint').value.trim();
    el('libraryEndpoint').value = '';
    try {
      backup.textContent = totals(await syncLibrary(url, password()));
    } finally {
      await refresh();
    }
  });
  async function snapshot(manual = false) {
    if (!manual && (!getSettings()[autoKey] || document.hidden)) return;
    const last = await transaction(['vault'], 'readonly', (s) => result(s('vault').get(snapshotKey)));
    if (!manual && last && Date.now() - last.at < day) return;
    const file = await exportLibrary();
    const data = await readLibraryBackup(file);
    if (!data.chapters.length) return manual ? 'ยังไม่มีตอนให้สำรอง' : undefined;
    await transaction(['vault'], 'readwrite', (s) =>
      putArchive(s('vault'), 'auto', 'สำเนาในเครื่อง · ' + mb(file.size) + ' MB', file, snapshotKey)
    );
    if (el('carePanel').open) await renderArchive();
    if (manual) return 'เก็บสำเนาแล้ว';
  }
  el('autoBackup').checked = !!getSettings()[autoKey];
  run(
    'autoBackup',
    async () => {
      saveSettings({ [autoKey]: el('autoBackup').checked });
      await snapshot();
    },
    'change'
  );
  run('snapshotNow', () => snapshot(true));
  const tick = () => snapshot().catch(fail);
  setInterval(tick, 3600000);
  window.addEventListener('pageshow', tick);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) tick();
  });
  async function renderArchive() {
    const rows = await listArchive();
    const host = el('archiveRows');
    host.replaceChildren();
    if (!rows.length) host.textContent = 'ยังไม่มีรายการ';
    for (const { id, kind, title, at } of rows) {
      const row = document.createElement('article');
      row.textContent =
        { edit: 'ก่อนแก้ไข · ', trash: 'ลบแล้ว · ', auto: '' }[kind] +
        title +
        ' · ' +
        new Date(at).toLocaleString('th-TH');
      row.append(document.createElement('br'));
      const action = (label, fn) => {
        const btn = document.createElement('button');
        btn.className = 'mini-btn';
        btn.textContent = label;
        run(btn, fn);
        row.append(btn);
      };
      action(kind === 'edit' ? 'ย้อนการแก้ไข' : 'กู้คืน', async () => {
        if (
          !confirm(
            kind === 'edit'
              ? 'ย้อนคำแปลหน้านี้และเก็บฉบับปัจจุบันไว้ในประวัติ?'
              : 'เพิ่มตอนที่ไม่มีและเติมหน้าที่ขาด?'
          )
        )
          return;
        let message = 'ย้อนการแก้ไขแล้ว';
        if (kind === 'edit') await undoEdit(id);
        else {
          const { data } = await archiveItem(id);
          const counts = await restoreLibrary(kind === 'auto' ? await readLibraryBackup(data) : data, false, {
            detail: true,
            trash: kind === 'trash'
          });
          message = totals(counts);
          if (kind === 'trash' && counts.added === data.chapters.length) await archiveItem(id, true);
        }
        await refresh();
        await renderArchive();
        return message;
      });
      action('ลบถาวร', async () => {
        if (!confirm('ลบรายการนี้จากประวัติถาวร?')) return;
        await archiveItem(id, true);
        await renderArchive();
      });
      host.append(row);
    }
  }
  const stats = async () => {
    const est = await getStorageEstimate();
    if (!est) {
      el('careStats').textContent = 'เบราว์เซอร์ไม่แจ้งโควตา';
      return;
    }
    const pct = Math.min(100, Math.round((est.usageMB / Math.max(1, est.quotaMB)) * 100));
    el('usedBar').value = pct;
    el('careStats').textContent =
      'ใช้ ' +
      est.usageMB +
      ' MB · ว่างประมาณ ' +
      est.remainingMB +
      ' MB จากโควตา ' +
      est.quotaMB +
      ' MB' +
      (pct >= 85 ? ' · พื้นที่ใกล้เต็ม โปรดสำรองคลัง' : '');
  };
  el('carePanel').ontoggle = () => {
    if (el('carePanel').open) Promise.all([stats(), renderArchive()]).catch(fail);
  };
  listArchive().catch(fail);
  for (const id of ['inspectLibrary', 'repairLibrary'])
    run(id, async () => {
      const repair = id === 'repairLibrary';
      if (
        repair &&
        !confirm('ซ่อมตัวนับและขอภาพที่ยังไม่มีจากเว็บไซต์ต้นทางผ่านบริการดึงภาพ? อาจใช้เน็ตและพื้นที่มาก')
      )
        return;
      const out = el('healthResults');
      out.textContent = 'กำลังตรวจคลัง…';
      out.textContent = await inspectLibrary(repair);
      if (repair) await refresh();
      await stats();
    });
  run('clearTemp', async () => {
    if (!confirm('ล้างแคชภาพชั่วคราว OCR และคำแปลเฉพาะชั้นนี้? ภาพที่เก็บในคลังและคำแปลบนหน้าจะยังอยู่')) return;
    await clearTranslationCaches();
    await clearImageCache();
    await stats();
    await refresh();
    el('healthResults').textContent = '';
    return 'ล้างแคชแล้ว';
  });
  run('persistLibrary', async () =>
    (await navigator.storage?.persist?.())
      ? 'เบราว์เซอร์อนุญาตให้เก็บข้อมูลถาวร'
      : 'เบราว์เซอร์ยังไม่อนุญาต ควรสำรองแยก'
  );
  const flags = privateSpace ? ['pasteStart','wifiOnly'] : ['autoSummary','autoDownload','pasteStart','wifiOnly','newAlerts'];
  if (privateSpace) {
    for (const id of ['autoSummary','autoDownload','newAlerts']) el(id).closest('label').hidden = true;
  }
  const settings = getSettings();
  for (const id of flags) el(id).checked = !!settings[id];
  run('saveAutomation', async () => {
    const patch = Object.fromEntries(flags.map(id=>[id,el(id).checked]));
    if (patch.newAlerts && (!window.Notification || await Notification.requestPermission() !== 'granted')) {
      patch.newAlerts = el('newAlerts').checked = false;
      notify('เปิดสิทธิ์แจ้งเตือนก่อน');
    }
    saveSettings(patch);
    return 'บันทึกแล้ว';
  });
  el('costPanel').ontoggle = () => {
    el('usageStats').textContent = 'เดือนนี้ใช้คำแปลจากแคช ' + usage().hits + ' บรรทัด';
  };
  run('exportLog', () =>
    download(
      new Blob([localStorage.getItem(diagnosticsKey) || '[]'], { type: 'application/json' }),
      'hanru-errors.json'
    )
  );
  window.addEventListener('error', (e) => logIssue(e.error));
  window.addEventListener('unhandledrejection', (e) => logIssue(e.reason));
  window.addEventListener('hanru-db-blocked', () => notify('ปิดแท็บ Hanru รุ่นเก่าเพื่ออัปเกรดคลัง', 10000));
}
