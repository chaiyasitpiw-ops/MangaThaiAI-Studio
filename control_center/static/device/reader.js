const byId = id => document.getElementById(id);
const status = byId('status');
const languageCodes = { jpn: 'jpn_Jpan', eng: 'eng_Latn', kor: 'kor_Hang', chi_sim: 'zho_Hans', rus: 'rus_Cyrl' };
let pages = [];
let translator;
let busy = false;

function lock(value) {
    busy = value;
    for (const id of ['query', 'files', 'language']) byId(id).disabled = value;
    byId('translate').disabled = value || !pages.length;
}

function offerSource(input) {
    const url = httpAddress(input);
    if (!url) return;
    const link = document.createElement('a');
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'เปิดหน้าต้นฉบับ';
    byId('pages').prepend(link);
}

function showPages(sources) {
    for (const page of pages) if (page.url.startsWith('blob:')) URL.revokeObjectURL(page.url);
    byId('pages').replaceChildren();
    pages = sources.map((url, i) => {
        const article = document.createElement('article');
        const image = document.createElement('img');
        const note = document.createElement('p');
        image.onerror = () => { note.textContent = 'โหลดภาพไม่ได้ ลองเปิดหน้าต้นฉบับหรือเลือกภาพจากเครื่อง'; };
        image.onload = () => { note.textContent = ''; };
        image.referrerPolicy = 'no-referrer';
        image.src = url;
        image.loading = 'lazy';
        image.alt = 'หน้า ' + (i + 1);
        const result = document.createElement('p');
        article.append(image, result, note);
        byId('pages').append(article);
        return { url, result, image, note };
    });
    status.textContent = 'โหลดรายการแล้ว ' + pages.length + ' หน้า';
}

byId('files').onchange = event => {
    if (busy || !event.target.files.length) return;
    showPages(Array.from(event.target.files, file => URL.createObjectURL(file)));
    lock(false);
};

function offerChapters(chapters) {
    showPages([]);
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'เลือกตอน');
    select.add(new Option('เลือกตอนเพื่อโหลดภาพ', ''));
    for (const [url, title] of chapters) select.add(new Option(title, url));
    select.onchange = () => {
        if (!select.value || busy) return;
        byId('query').value = select.value;
        byId('open').requestSubmit();
    };
    byId('pages').append(select);
    status.textContent = 'เลือกตอนที่ต้องการอ่าน';
}

const chapterNumber = /(?:chapter|episode|(?:^|[^a-z])ch\.?|ตอนที่|ตอน|บทที่)[\s/_-]*(\d+(?:\.\d+)?)/i;

function httpAddress(value, base) {
    if (!value || !value.trim() || value.startsWith('#')) return null;
    try {
        const url = new URL(value, base);
        if (!['http:', 'https:'].includes(url.protocol)) return null;
        url.hash = '';
        return url;
    } catch { return null; }
}

function discoverChapters(doc, base, current) {
    const chapters = new Map();
    for (const item of doc.querySelectorAll('a[href], select option[value]')) {
        const raw = item.getAttribute('href') || item.getAttribute('value');
        if (item.matches('option') && !/[/?]/.test(raw)) continue;
        const url = httpAddress(raw, base);
        if (!url || url.origin !== current.origin || url.href === current.href) continue;
        const title = (item.textContent || item.getAttribute('title') || '').trim().replace(/\s+/g, ' ');
        const match = title.match(chapterNumber) || url.pathname.match(chapterNumber);
        const listed = item.closest('.wp-manga-chapter, .chapter-list, .chapterlist, #chapterlist, [data-chapter-list]');
        if (match || listed) chapters.set(url.href, title || (match ? 'ตอน ' + match[1] : url.pathname));
    }
    return chapters;
}

async function showSavedListing(input) {
    const target = new URL(input);
    const match = target.pathname.match(/^\/comics\/overgeared-[a-f0-9]+(?:\/chapter\/(343))?\/?$/i);
    if (target.hostname !== 'asurascans.com' || !match) return false;
    const response = await fetch('./overgeared-343.json');
    if (!response.ok) return false;
    const saved = await response.json();
    if (match[1]) {
        byId('language').value = 'eng';
        showPages(saved.images);
        status.textContent = 'เปิดรายการลิงก์ภาพที่บันทึกไว้ ' + pages.length + ' หน้า ภาพโหลดจากเว็บต้นทาง';
    } else {
        offerChapters([[saved.source_url, 'Overgeared ตอน 343 (รายการที่บันทึกไว้)']]);
        status.textContent = 'โหลดรายการสดไม่ได้ มีรายการที่บันทึกไว้เฉพาะตอน 343';
    }
    return true;
}

byId('open').onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const input = byId('query').value.trim();
    if (!input) return;
    if (!/^https?:\/\//i.test(input)) {
        window.open('https://www.google.com/search?q=' + encodeURIComponent(input + ' manga'), '_blank', 'noopener');
        return;
    }
    lock(true);
    showPages([]);
    try {
        status.textContent = 'กำลังเปิดตอน…';
        const response = await fetch(input, { credentials: 'omit' });
        if (!response.ok) throw Error(String(response.status));
        if (response.headers.get('content-type')?.startsWith('image/')) {
            showPages([URL.createObjectURL(await response.blob())]);
        } else {
            const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
            const current = new URL(response.url);
            current.hash = '';
            const base = httpAddress(doc.querySelector('base[href]')?.getAttribute('href'), current) || current;
            const reader = doc.querySelector('.reading-content, #readerarea, .chapter-content, .reader-images, [data-reader]');
            const chapters = discoverChapters(doc, base, current);
            const root = reader || doc.querySelector('main, article') || doc;
            const urls = new Set();
            const images = [...root.querySelectorAll('img')];
            const pageNumbers = new Map();
            for (const img of images) {
                const match = img.alt.trim().match(/^(?:page|หน้า)\s*#?\s*(\d+)\b/i);
                if (match) pageNumbers.set(Number(match[1]), img);
            }
            const indices = [...pageNumbers.keys()].sort((a, b) => a - b);
            const numbered = indices.map(n => pageNumbers.get(n));
            for (const img of numbered.length ? numbered : images) {
                if (img.closest('nav, header, footer, aside')) continue;
                const src = img.dataset.src || img.dataset.lazySrc || img.dataset.original || img.getAttribute('src');
                const url = httpAddress(src, base);
                if (url) urls.add(url.href);
            }
            if (chapters.size && (!urls.size || (!reader && !numbered.length && !chapterNumber.test(current.pathname)))) {
                offerChapters(chapters);
                return;
            }
            if (!urls.size) throw Error('ไม่มีภาพ');
            showPages([...urls]);
            if (indices.some((n, i) => n !== i + 1) || (indices.length && urls.size < indices.length)) {
                status.textContent += ' · พบลำดับภาพไม่ครบ โปรดตรวจหน้าต้นฉบับ';
            }
        }
    } catch {
        try {
            if (await showSavedListing(input)) return;
        } catch { /* The saved image list may be unavailable too. */ }
        status.textContent = 'อ่านภาพจากลิงก์นี้ไม่ได้ ลองเลือกภาพจากเครื่อง';
    } finally { offerSource(input); lock(false); }
};

byId('translate').onclick = async () => {
    if (busy) return;
    lock(true);
    const lang = byId('language').value;
    let worker;
    let done = 0;
    const failed = [];
    try {
        const { clearOverlay, showOverlay } = await import('./overlay.js');
        const { readPage, loadPageImage } = await import('./page-ocr.js');
        for (const [i, page] of pages.entries()) {
            status.textContent = 'กำลังแปลหน้า ' + (i + 1) + ' / ' + pages.length;
            if (page.translatedLang === lang) { done++; continue; }
            let stage = 'โหลดหรืออ่านข้อความจากภาพไม่ได้';
            try {
                clearOverlay(page);
                page.result.parentElement.querySelector('details')?.remove();
                const image = await loadPageImage(page.url);
                if (page.image.complete && !page.image.naturalWidth) {
                    image.alt = page.image.alt;
                    page.image.replaceWith(image);
                    page.image = image;
                    page.note.textContent = '';
                }
                if (!worker) {
                    status.textContent = 'กำลังเตรียมโมเดลอ่านภาพและแปลไทย…';
                    stage = 'เปิดโมเดลไม่ได้';
                    const ocr = await import('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js');
                    const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/transformers.min.js');
                    env.allowLocalModels = false;
                    env.backends.onnx.wasm.numThreads = 1;
                    translator ||= await pipeline('translation', 'Xenova/nllb-200-distilled-600M', { quantized: true });
                    worker = await (ocr.default || ocr).createWorker(lang);
                }
                stage = 'อ่านข้อความจากภาพไม่ได้';
                const paragraphs = await readPage(worker, image);
                if (!paragraphs.length) {
                    stage = 'ไม่พบข้อความที่อ่านได้';
                    throw Error(stage);
                }
                const details = document.createElement('details');
                const summary = document.createElement('summary');
                summary.textContent = 'ตรวจข้อความต้นฉบับที่อ่านได้';
                const transcript = document.createElement('div');
                transcript.style.whiteSpace = 'pre-line';
                transcript.textContent = paragraphs.map(item => item.text).join('\n\n');
                details.append(summary, transcript);
                page.result.after(details);

                stage = 'แปลข้อความไม่ครบ';
                const lines = [];
                for (const paragraph of paragraphs) {
                    const [translation] = await translator(paragraph.text, { src_lang: languageCodes[lang], tgt_lang: 'tha_Thai' });
                    const text = translation?.translation_text?.trim();
                    if (!text) throw Error(stage);
                    lines.push(text);
                }
                page.result.textContent = lines.join('\n\n');
                showOverlay(page, paragraphs, lines, image.naturalWidth, image.naturalHeight);
                page.translatedLang = lang;
                done++;
            } catch (error) {
                if (stage === 'เปิดโมเดลไม่ได้') throw error;
                page.translatedLang = null;
                failed.push(i + 1);
                page.result.textContent = 'หน้า ' + (i + 1) + ' · ' + stage;
            }
        }
        status.textContent = 'แปลสำเร็จ ' + done + ' / ' + pages.length + ' หน้า';
        if (failed.length) status.textContent += ' · ตรวจหน้า ' + failed.join(', ') + ' แล้วกดแปลอีกครั้ง';
    } catch {
        status.textContent = 'เปิดโมเดลไม่ได้ ตรวจอินเทอร์เน็ตและหน่วยความจำของเครื่อง แล้วลองอีกครั้ง';
    } finally {
        try { await worker?.terminate(); } finally { lock(false); }
    }
};

import { setupTabReader } from './tab-reader.js';
setupTabReader(byId('tabReader'), url => {
    showPages([url]);
    lock(false);
}, () => busy);
