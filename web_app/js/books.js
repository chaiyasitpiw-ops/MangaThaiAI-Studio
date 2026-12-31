import { privateSpace } from './private-space.js';
import { openDB, getPagesByChapter, getSettings } from './db.js';
import { renderPageToBlob, createThumbnailDataUrl, loadImageElement, stripSlices, layoutBubbles, tileBubble, drawBubbleOnCanvas, loadPageFonts, eraseWatermarksOnCanvas } from './canvas-renderer.js';
import { fetchReaderImage } from './url-fetcher.js';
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

// Render long webtoons as consecutive strips. Scaling a whole strip down to
// the phone's canvas height can shrink Thai lettering to a few pixels.
async function* renderedImages(img, page, options) {
  const w=img.naturalWidth, h=img.naturalHeight;
  const bubbles=(page.bubbles || []).filter(b=>!b.peekOnly && !b.hidden);
  const marks=options.eraseWatermarks ? (page.watermarks || []) : [];
  const tileSize=Math.min(4096,Math.floor(12_000_000/w));
  if (h<=tileSize || h<=w*2 || w>4096) {
    yield {blob:await renderPageToBlob(null,bubbles,{...options,decodedImage:img,watermarks:marks})};
    return;
  }
  await loadPageFonts(bubbles,options.defaultFont);
  const draw=layoutBubbles(bubbles,undefined,img).filter(b=>!b.hidden);
  for (const [index,{top,height}] of stripSlices(h,[...draw,...marks],tileSize).entries()) {
    const canvas=document.createElement('canvas');
    canvas.width=w;
    canvas.height=height;
    const inside=b=>b.ymax*h/1000>top && b.ymin*h/1000<top+height;
    try {
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(img,0,top,w,height,0,0,w,height);
      if (options.eraseWatermarks) {
        eraseWatermarksOnCanvas(ctx,marks.filter(inside).map(b=>tileBubble(b,h,top,height)),w,height,{
          cleanTopMargin:top===0,cleanBottomMargin:top+height===h,fullImgH:h,tileTop:top
        });
      }
      for (const b of draw.filter(inside))
        drawBubbleOnCanvas(ctx,tileBubble(b,h,top,height),w,height,options.defaultFont,options.fontScale,false,h);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',options.quality));
      yield {blob,part:index+1};
    } finally {
      canvas.width=canvas.height=0;
    }
  }
}

// Write each JPEG once and release its working buffers before the next page.
async function zipWriter() {
  const {Zip,ZipPassThrough}=await import('../vendor/fflate.js');
  const parts=[];
  let failure,complete=false;
  const zip=new Zip((error,chunk,last)=>{
    if (error) { failure=error; return; }
    parts.push(new Blob([chunk]));
    complete=last;
  });
  return {
    add(name,bytes) {
      const entry=new ZipPassThrough(name);
      zip.add(entry);
      entry.push(bytes,true);
      if (failure) throw failure;
    },
    finish() {
      zip.end();
      if (failure) throw failure;
      check(complete,'สร้าง ZIP ไม่สำเร็จ');
      return new Blob(parts,{type:'application/zip'});
    }
  };
}

export async function exportBook(chapter,format,progress=()=>{},options={}) {
  const pages=options.pages || await getPagesByChapter(chapter.id);
  check(pages.length,'ยังไม่มีหน้าให้บันทึก');
  const settings=getSettings();
  const render={
    defaultFont:options.font || settings.fontFamily || 'mali',
    fontScale:(Number(settings.fontSize)||16)/16,
    quality:.95,eraseWatermarks:settings.eraseWatermarks!==false
  };
  const pdf=format==='pdf' ? await (await import('../vendor/pdf-lib.js')).PDFDocument.create() : null;
  const zip=pdf ? null : await zipWriter();
  const verify=()=>options.signal?.throwIfAborted();
  let size=0;
  for (const [i,page] of pages.entries()) {
    verify();
    const n=page.index+1;
    progress(i+1,pages.length);
    try {
      const source=page.imageBlob || page._runtimeBlob;
      const img=options.imageFor ? await options.imageFor(page)
        : source ? await loadImageElement(source)
        : (await fetchReaderImage(page.imageUrl,page.referer,settings.workerUrl,loadImageElement)).decodedImage;
      verify();
      for await (const {blob,part} of renderedImages(img,page,render)) {
        verify();
        check(blob?.size,'วาดภาพไม่สำเร็จ');
        size+=blob.size;
        check(!pdf || size<=limit,'PDF เกิน 192 MB กรุณาเลือก ZIP');
        check(size<4_000_000_000,'ไฟล์ใหญ่เกินขนาด ZIP ที่รองรับ');
        const bytes=new Uint8Array(await blob.arrayBuffer());
        if (pdf) {
          const image=await pdf.embedJpg(bytes);
          const dimensions=image.scale(Math.min(1,14400 / Math.max(image.width,image.height)));
          pdf.addPage([dimensions.width,dimensions.height]).drawImage(image,dimensions);
        } else {
          const suffix=part ? '_'+String(part).padStart(3,'0') : '';
          zip.add((options.folder || '')+String(n).padStart(4,'0')+suffix+'.jpg',bytes);
        }
      }
    } catch (error) {
      verify();
      throw Error('หน้า '+n+' · '+error.message);
    }
  }
  verify();
  if (pdf) return new Blob([await pdf.save()],{type:'application/pdf'});
  for (const [name,text] of Object.entries(options.textFiles || {}))
    zip.add(name,new TextEncoder().encode(text));
  return zip.finish();
}
