/**
 * MangaThai X — Local File Importer (Images / .ZIP / .CBZ) & Exporter (PNG / .CBZ)
 * 100% on-device using JSZip (cached offline by Service Worker)
 */

import { saveSeries, saveChapter, savePage, getPagesByChapter } from './db.js';
import { createThumbnailDataUrl, loadImageElement, renderPageToBlob } from './canvas-renderer.js';

const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp|gif|bmp|avif)$/i;
const ARCHIVE_EXT_RE = /\.(zip|cbz)$/i;

let jsZipPromise = null;

export function loadJSZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  if (jsZipPromise) return jsZipPromise;
  jsZipPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
    s.onload = () => resolve(window.JSZip);
    s.onerror = () => reject(new Error('ไม่สามารถโหลด JSZip สำหรับแตกไฟล์ .cbz/.zip ได้'));
    document.head.appendChild(s);
  });
  return jsZipPromise;
}

function naturalSort(a, b) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Import user-selected files (multiple images, or .cbz/.zip archives) directly into IndexedDB.
 */
export async function importFilesToLibrary(fileList, options = {}) {
  const files = Array.from(fileList || []);
  if (!files.length) throw new Error('ยังไม่ได้เลือกไฟล์');

  const { seriesTitle = '', chapterTitle = '', sourceLang = 'auto', tone = 'shonen', onProgress = null } = options;
  const pageBlobs = [];
  let inferredName = seriesTitle.trim();

  // Check if archives (.cbz / .zip) were selected
  const archives = files.filter((f) => ARCHIVE_EXT_RE.test(f.name));
  const images = files.filter((f) => f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name));

  if (archives.length > 0) {
    const JSZip = await loadJSZip();
    for (const arch of archives) {
      onProgress?.(`กำลังแตกไฟล์ ${arch.name}...`);
      if (!inferredName) inferredName = arch.name.replace(/\.(cbz|zip)$/i, '');
      const zip = await JSZip.loadAsync(arch);
      const entries = Object.values(zip.files)
        .filter((e) => !e.dir && !e.name.includes('__MACOSX') && IMAGE_EXT_RE.test(e.name))
        .sort((a, b) => naturalSort(a.name, b.name));

      for (const entry of entries) {
        const blob = await entry.async('blob');
        pageBlobs.push({ name: entry.name, blob });
      }
    }
  }

  if (images.length > 0) {
    images.sort((a, b) => naturalSort(a.name, b.name));
    if (!inferredName) {
      inferredName = images[0].name.replace(/\.[^.]+$/, '').replace(/[_-]?\d+$/, '') || 'มังงะนำเข้า';
    }
    for (const imgFile of images) {
      pageBlobs.push({ name: imgFile.name, blob: imgFile });
    }
  }

  if (!pageBlobs.length) {
    throw new Error('ไม่พบไฟล์รูปภาพในไฟล์ที่เลือก (รองรับ PNG, JPG, WEBP, .ZIP, .CBZ)');
  }

  onProgress?.(`กำลังสร้างปกและบันทึก ${pageBlobs.length} หน้าลงคลังออฟไลน์...`);
  const coverDataUrl = await createThumbnailDataUrl(pageBlobs[0].blob, 380);

  const series = await saveSeries({
    title: inferredName || 'มังงะของฉัน',
    coverDataUrl,
    sourceLang,
    tone
  });

  const chapter = await saveChapter({
    seriesId: series.id,
    title: chapterTitle.trim() || 'ตอนที่ 1',
    pageCount: pageBlobs.length,
    translatedCount: 0
  });

  for (let i = 0; i < pageBlobs.length; i++) {
    let w = 0, h = 0;
    try {
      const im = await loadImageElement(pageBlobs[i].blob);
      w = im.naturalWidth;
      h = im.naturalHeight;
    } catch {}
    await savePage({
      chapterId: chapter.id,
      index: i,
      width: w,
      height: h,
      imageBlob: pageBlobs[i].blob,
      bubbles: [],
      translated: false
    });
  }

  await saveSeries({ ...series, lastChapterId: chapter.id });
  return { series, chapter, pageCount: pageBlobs.length };
}

/**
 * Export an entire translated chapter as a downloadable .cbz comic archive!
 */
export async function exportChapterAsCBZ(seriesTitle, chapter, defaultFont = 'mali', onProgress = null) {
  const JSZip = await loadJSZip();
  const pages = await getPagesByChapter(chapter.id);
  const zip = new JSZip();

  for (let i = 0; i < pages.length; i++) {
    onProgress?.(`กำลังเรนเดอร์หน้า ${i + 1}/${pages.length}...`);
    const p = pages[i];
    const src = p.imageBlob || p.imageUrl;
    if (!src) continue;
    const rendered = await renderPageToBlob(src, p.bubbles || [], {
      defaultFont,
      mimeType: 'image/jpeg',
      quality: 0.92
    });
    const num = String(i + 1).padStart(3, '0');
    zip.file(`page_${num}.jpg`, rendered);
  }

  onProgress?.('กำลังบีบอัดไฟล์ .cbz...');
  const cbzBlob = await zip.generateAsync({ type: 'blob' });
  const safeName = `${seriesTitle}_${chapter.title}`.replace(/[^\w\u0E00-\u0E7F-]+/g, '_');
  triggerDownload(cbzBlob, `${safeName}.cbz`);
}

export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
