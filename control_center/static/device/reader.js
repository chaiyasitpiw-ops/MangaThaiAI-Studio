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

function showPages(sources) {
    for (const page of pages) if (page.url.startsWith('blob:')) URL.revokeObjectURL(page.url);
    byId('pages').replaceChildren();
    pages = sources.map((url, i) => {
        const article = document.createElement('article');
        const image = document.createElement('img');
        image.src = url;
        image.loading = 'lazy';
        image.alt = 'หน้า ' + (i + 1);
        const result = document.createElement('p');
        article.append(image, result);
        byId('pages').append(article);
        return { url, result };
    });
    status.textContent = 'โหลดรายการแล้ว ' + pages.length + ' หน้า';
}

byId('files').onchange = event => {
    if (busy || !event.target.files.length) return;
    showPages(Array.from(event.target.files, file => URL.createObjectURL(file)));
    lock(false);
};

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
    try {
        status.textContent = 'กำลังเปิดตอน…';
        const response = await fetch(input, { credentials: 'omit' });
        if (!response.ok) throw Error(String(response.status));
        if (response.headers.get('content-type')?.startsWith('image/')) {
            showPages([URL.createObjectURL(await response.blob())]);
        } else {
            const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
            const reader = doc.querySelector('.reading-content, #readerarea, .chapter-content, main, article') || doc;
            const urls = new Set();
            for (const img of reader.querySelectorAll('img')) {
                const src = img.dataset.src || img.dataset.lazySrc || img.getAttribute('src');
                if (!src) continue;
                try {
                    const url = new URL(src, response.url);
                    if (['http:', 'https:'].includes(url.protocol)) urls.add(url.href);
                } catch { continue; }
            }
            if (!urls.size) throw Error('ไม่มีภาพ');
            showPages([...urls]);
        }
    } catch {
        status.textContent = 'อ่านภาพจากลิงก์นี้ไม่ได้ ลองเลือกภาพจากเครื่อง';
    } finally { lock(false); }
};

byId('translate').onclick = async () => {
    if (busy) return;
    lock(true);
    const lang = byId('language').value;
    let worker;
    let done = 0;
    try {
        status.textContent = 'กำลังเตรียมโมเดลอ่านภาพและแปลไทย…';
        const ocr = await import('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js');
        const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/transformers.min.js');
        env.allowLocalModels = false;
        env.backends.onnx.wasm.numThreads = 1;
        translator ||= await pipeline('translation', 'Xenova/nllb-200-distilled-600M', { quantized: true });
        worker = await (ocr.default || ocr).createWorker(lang);
        for (const [i, page] of pages.entries()) {
            status.textContent = 'กำลังแปลหน้า ' + (i + 1) + ' / ' + pages.length;
            if (page.translatedLang === lang) { done++; continue; }
            try {
                const { data } = await worker.recognize(page.url);
                const paragraphs = data.text.trim().split(/\n\s*\n/).filter(Boolean);
                if (!paragraphs.length) throw Error('อ่านข้อความไม่ได้');
                const lines = [];
                for (const paragraph of paragraphs) {
                    const [translation] = await translator(paragraph, { src_lang: languageCodes[lang], tgt_lang: 'tha_Thai' });
                    lines.push(translation.translation_text);
                }
                page.result.textContent = lines.join('\n\n');
                page.translatedLang = lang;
                done++;
            } catch {
                page.translatedLang = null;
                page.result.textContent = 'แปลหน้านี้ไม่ได้ ตรวจภาษาหรือเลือกภาพจากเครื่องแล้วลองอีกครั้ง';
            }
        }
        status.textContent = 'แปลสำเร็จ ' + done + ' / ' + pages.length + ' หน้า';
    } catch {
        status.textContent = 'เปิดโมเดลไม่ได้ ตรวจอินเทอร์เน็ตและหน่วยความจำของเครื่อง แล้วลองอีกครั้ง';
    } finally {
        try { await worker?.terminate(); } finally { lock(false); }
    }
};
