import { openDB, getPagesByChapter, getSettings } from './db.js';
import { renderPageToBlob, createThumbnailDataUrl, loadImageElement } from './canvas-renderer.js';
import { fetchImageAsBlob } from './url-fetcher.js';

const tables = ['series', 'chapters', 'pages', 'glossary'];
const limit = 192 * 1024 * 1024;
const imagePattern = /\.(jpe?g|png|webp|avif)$/i;
function check(ok, message = 'ไฟล์ไม่สมบูรณ์หรือรูปแบบไม่รองรับ') {
  if (!ok) throw Error(message);
}

export function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

// One transaction prevents partial imports and never overwrites an existing project.
async function insert(data) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(tables, 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () =>
      reject(
        tx.error?.name === 'ConstraintError'
          ? Error('มีข้อมูลรหัสเดียวกันอยู่แล้ว ยกเลิกโดยไม่เขียนทับ')
          : tx.error || Error('บันทึกไม่สำเร็จ')
      );
    try {
      for (const name of tables) for (const row of data[name] || []) tx.objectStore(name).add(row);
    } catch (e) {
      tx.abort();
      reject(e);
    }
  });
}

// Length-prefixed metadata followed by raw image blobs, no base64 expansion.
export async function backup() {
  const db = await openDB();
  const tx = db.transaction(tables);
  const data = { format: 'hanru-1' };
  await Promise.all(
    tables.map(
      (name) =>
        new Promise((resolve, reject) => {
          const req = tx.objectStore(name).getAll();
          req.onsuccess = () => {
            data[name] = req.result;
            resolve();
          };
          req.onerror = () => reject(req.error);
        })
    )
  );
  data.series = data.series.filter((s) => !s.isDemo);
  const seriesIds = new Set(data.series.map((s) => s.id));
  data.chapters = data.chapters.filter((c) => seriesIds.has(c.seriesId));
  const ids = new Set(data.chapters.map((c) => c.id));
  data.pages = data.pages.filter((p) => ids.has(p.chapterId));
  data.glossary = data.glossary.filter((g) => g.seriesId === '__global__' || seriesIds.has(g.seriesId));
  const images = [];
  for (const p of data.pages) {
    if (p.imageBlob) {
      images.push(p.imageBlob);
      p.imageBlob = { size: p.imageBlob.size, type: p.imageBlob.type };
    }
  }
  const meta = new Blob([JSON.stringify(data)]);
  check(meta.size <= limit, 'ข้อมูลคำแปลและปกหนังสือรวมเกินขนาดไฟล์สำรองที่รองรับ');
  const header = new DataView(new ArrayBuffer(4));
  header.setUint32(0, meta.size);
  return new Blob([header, meta, ...images], { type: 'application/octet-stream' });
}

export async function restore(file) {
  const len = new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0);
  check(len > 0 && len <= file.size - 4 && len <= limit);
  let pos = len + 4;
  const data = JSON.parse(await file.slice(4, pos).text());
  check(data.format === 'hanru-1');
  for (const name of tables) {
    check(Array.isArray(data[name]));
    for (const row of data[name]) check(typeof row.id === 'string' && /^[\w.-]+$/.test(row.id));
  }
  const ids = new Set(data.series.map((s) => s.id));
  const chapters = new Set(data.chapters.map((c) => c.id));
  for (const s of data.series)
    check(
      typeof s.title === 'string' &&
        s.id !== '__global__' &&
        (!s.coverDataUrl || /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(s.coverDataUrl)) &&
        (!s.corrections ||
          (Array.isArray(s.corrections) &&
            s.corrections.every((c) => typeof c.source === 'string' && typeof c.target === 'string')))
    );
  for (const g of data.glossary)
    check(
      (g.seriesId === '__global__' || ids.has(g.seriesId)) &&
        typeof g.source === 'string' &&
        typeof g.target === 'string'
    );
  for (const c of data.chapters) {
    check(ids.has(c.seriesId) && typeof c.title === 'string');
    for (const link of [c.sourceUrl, c.coverUrl, c.nextChapterUrl, c.prevChapterUrl])
      check(!link || /^https?:\/\//i.test(link));
  }
  for (const p of data.pages) {
    check(
      chapters.has(p.chapterId) && Array.isArray(p.bubbles) && (!p.imageUrl || /^https?:\/\//i.test(p.imageUrl))
    );
    for (const b of p.bubbles)
      check(typeof b?.thai === 'string' && (!b.original || typeof b.original === 'string'));
    if (p.imageBlob) {
      const { size, type } = p.imageBlob;
      check(Number.isSafeInteger(size) && size > 0 && pos + size <= file.size);
      p.imageBlob = file.slice(pos, pos + size, type);
      pos += size;
    }
  }
  check(pos === file.size);
  await insert(data);
}

async function pdfImages(file, progress) {
  const pdf = await import('../vendor/pdf.js');
  pdf.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.js', import.meta.url).href;
  const task = pdf.getDocument({
    data: await file.arrayBuffer(),
    isEvalSupported: false,
    maxImageSize: 24000000
  });
  const images = [];
  try {
    const doc = await task.promise;
    check(doc.numPages <= 500, 'รองรับ PDF สูงสุด 500 หน้า');
    for (let i = 1; i <= doc.numPages; i++) {
      progress(i, doc.numPages);
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 2000 / base.width, 6000 / base.height) });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ viewport, canvasContext: canvas.getContext('2d') }).promise;
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.93));
      check(blob);
      images.push(blob);
      check(images.reduce((sum, img) => sum + img.size, 0) <= limit, 'ภาพใน PDF เกิน 192 MB');
      page.cleanup();
      canvas.width = canvas.height = 0;
    }
    return images;
  } finally {
    await task.destroy();
  }
}

async function unpack(file) {
  const { unzipSync } = await import('../vendor/fflate.js');
  let total = 0,
    count = 0;
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter(entry) {
      if (!imagePattern.test(entry.name) || entry.name.startsWith('__MACOSX/')) return false;
      total += entry.originalSize;
      check(total <= limit && ++count <= 500, 'ไฟล์แตกแล้วเกิน 192 MB หรือ 500 หน้า');
      return true;
    }
  });
  return Object.keys(files)
    .sort(natural)
    .map(
      (name) =>
        new Blob([files[name]], {
          type: 'image/' + name.split('.').pop().toLowerCase().replace(/^jpg$/, 'jpeg')
        })
    );
}
const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });
export async function importBook(files, title, progress, existing = null) {
  const [first] = files;
  check(files.reduce((sum, f) => sum + f.size, 0) <= limit, 'นำเข้าครั้งละไม่เกิน 192 MB');
  const images =
    files.length === 1 && /\.pdf$/i.test(first.name)
      ? await pdfImages(first, progress)
      : files.length === 1 && /\.(zip|cbz)$/i.test(first.name)
        ? await unpack(first)
        : files.sort((a, b) => natural(a.name, b.name));
  check(images.length > 0 && images.length <= 500, 'กรุณาเลือกภาพ 1–500 หน้า');
  for (const [i, blob] of images.entries()) {
    check(/^image\/(png|jpeg|webp|avif)$/.test(blob.type), 'เลือกภาพหลายภาพหรือหนังสือทีละไฟล์');
    progress(i + 1, images.length);
    const img = await loadImageElement(blob).catch(() => {
      throw Error('อ่านภาพหน้า ' + (i + 1) + ' ไม่สำเร็จ');
    });
    check(img.naturalWidth * img.naturalHeight <= 60000000, 'ภาพใหญ่เกิน 60 ล้านพิกเซล');
    img.src = '';
  }
  const now = Date.now(),
    settings = getSettings();
  const series = existing || {
    id: crypto.randomUUID(),
    title,
    coverDataUrl: await createThumbnailDataUrl(images[0]),
    createdAt: now,
    updatedAt: now,
    sourceLang: settings.sourceLang,
    tone: settings.tone
  };
  const chapter = {
    id: crypto.randomUUID(),
    seriesId: series.id,
    title: existing ? title : 'ตอนที่ 1',
    createdAt: now,
    updatedAt: now,
    pageCount: images.length,
    translatedCount: 0
  };
  const pages = images.map((imageBlob, index) => ({
    id: crypto.randomUUID(),
    chapterId: chapter.id,
    index,
    imageBlob,
    bubbles: [],
    translated: false
  }));
  await insert({ series: existing ? [] : [series], chapters: [chapter], pages });
  return { series, chapter };
}

export async function exportBook(chapter, format, progress) {
  const pages = await getPagesByChapter(chapter.id);
  check(pages.length);
  const settings = getSettings();
  const pdf = format === 'pdf' ? await (await import('../vendor/pdf-lib.js')).PDFDocument.create() : null;
  const files = {};
  let size = 0;
  for (const [i, p] of pages.entries()) {
    progress(i + 1, pages.length);
    const source = p.imageBlob || (await fetchImageAsBlob(p.imageUrl, p.referer, settings.workerUrl));
    const blob = await renderPageToBlob(source, p.bubbles, {
      defaultFont: settings.fontFamily,
      fontScale: settings.fontSize / 16,
      watermarks: p.watermarks,
      eraseWatermarks: settings.eraseWatermarks
    });
    check(blob, 'วาดภาพหน้า ' + (i + 1) + ' ไม่สำเร็จ');
    size += blob.size;
    check(size <= limit, 'ไฟล์ภาพรวมเกิน 192 MB');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (pdf) {
      const image = await pdf.embedJpg(bytes);
      const scale = Math.min(1, 14400 / Math.max(image.width, image.height));
      const dimensions = image.scale(scale);
      pdf.addPage([dimensions.width, dimensions.height]).drawImage(image, dimensions);
    } else files[String(i + 1).padStart(4, '0') + '.jpg'] = bytes;
  }
  const bytes = pdf ? await pdf.save() : (await import('../vendor/fflate.js')).zipSync(files, { level: 0 });
  return new Blob([bytes], { type: pdf ? 'application/pdf' : 'application/zip' });
}
