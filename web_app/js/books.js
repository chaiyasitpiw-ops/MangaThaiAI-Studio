import { privateSpace } from './private-space.js';
import { openDB, getPagesByChapter, getSettings } from './db.js';
import { renderPageToBlob, createThumbnailDataUrl, loadImageElement } from './canvas-renderer.js';
import { fetchImageAsBlob } from './url-fetcher.js';
import { downloadBlob } from './dom-utils.js';

const tables = ['series', 'chapters', 'pages', 'glossary'];
const limit = 192 * 1024 * 1024;
const imagePattern = /\.(jpe?g|png|webp|avif)$/i;
function check(ok, message = 'ไฟล์ไม่สมบูรณ์หรือรูปแบบไม่รองรับ') {
  if (!ok) throw Error(message);
}

export function download(blob, name) {
  downloadBlob(blob, name, 60000);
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
export async function readBookImages(files, progress) {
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
  return images;
}

export async function importBook(files, title, progress, existing = null) {
  const images = await readBookImages(files, progress);
  const now = Date.now(),
    settings = getSettings();
  const series = existing || {
    id: crypto.randomUUID(),
    privateShelf: privateSpace,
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
