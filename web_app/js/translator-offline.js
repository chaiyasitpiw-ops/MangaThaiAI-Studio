/**
 * MangaThai X — On-Device Offline OCR Engine (Tesseract.js)
 * Works 100% without a backend host or API key!
 * - Loads Tesseract.js v5 lazily on demand (cached by Service Worker for offline use)
 * - Groups nearby text lines into cohesive speech bubbles
 * - Translates using Glossary + Built-in Manga Slang Dict + Free CORS-friendly client translation
 */

import { LANG_PRESETS, applyGlossary, lookupSlang, polishThaiDialogue } from './slang.js';
import { loadImageElement } from './canvas-renderer.js';

let tesseractScriptPromise = null;
let cachedWorker = null;
let cachedLang = null;

function loadTesseractScript() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractScriptPromise) return tesseractScriptPromise;
  tesseractScriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = () => resolve(window.Tesseract);
    s.onerror = () => reject(new Error('ไม่สามารถโหลด Tesseract OCR ได้ (ต้องต่อเน็ตครั้งแรกเพื่อแคชโมเดลลงเครื่อง)'));
    document.head.appendChild(s);
  });
  return tesseractScriptPromise;
}

async function getWorker(tessLang, onProgress) {
  const Tesseract = await loadTesseractScript();
  if (cachedWorker && cachedLang === tessLang) return cachedWorker;
  if (cachedWorker) {
    try { await cachedWorker.terminate(); } catch {}
    cachedWorker = null;
  }
  onProgress?.(`กำลังเตรียมโมเดล OCR บนเครื่อง (${tessLang})...`);
  cachedWorker = await Tesseract.createWorker(tessLang, 1, {
    logger: (m) => {
      if (m.status === 'loading language traineddata') {
        onProgress?.(`กำลังดาวน์โหลดไฟล์ภาษาลงเครื่อง ${Math.round((m.progress || 0) * 100)}%...`);
      } else if (m.status === 'recognizing text') {
        onProgress?.(`กำลังสแกนข้อความบนเครื่อง ${Math.round((m.progress || 0) * 100)}%...`);
      }
    }
  });
  cachedLang = tessLang;
  return cachedWorker;
}

/**
 * Group nearby OCR lines into merged speech bubbles.
 */
function mergeLinesIntoBubbles(lines, imgW, imgH) {
  const boxes = (lines || [])
    .filter((l) => l && l.text && l.text.trim().length >= 1 && (l.confidence ?? 60) > 28)
    .map((l) => ({
      x0: l.bbox.x0,
      y0: l.bbox.y0,
      x1: l.bbox.x1,
      y1: l.bbox.y1,
      text: l.text.replace(/\s+/g, ' ').trim()
    }))
    .filter((b) => b.x1 - b.x0 > 8 && b.y1 - b.y0 > 8 && b.text.length > 0);

  if (!boxes.length) return [];

  const groups = [];
  const used = new Array(boxes.length).fill(false);

  for (let i = 0; i < boxes.length; i++) {
    if (used[i]) continue;
    const group = [boxes[i]];
    used[i] = true;

    let expanded = true;
    while (expanded) {
      expanded = false;
      const gx0 = Math.min(...group.map((g) => g.x0));
      const gy0 = Math.min(...group.map((g) => g.y0));
      const gx1 = Math.max(...group.map((g) => g.x1));
      const gy1 = Math.max(...group.map((g) => g.y1));
      const avgH = group.reduce((s, g) => s + (g.y1 - g.y0), 0) / group.length;
      const padX = Math.max(avgH * 1.4, imgW * 0.035);
      const padY = Math.max(avgH * 1.25, imgH * 0.02);

      for (let j = 0; j < boxes.length; j++) {
        if (used[j]) continue;
        const b = boxes[j];
        const nearX = b.x0 <= gx1 + padX && b.x1 >= gx0 - padX;
        const nearY = b.y0 <= gy1 + padY && b.y1 >= gy0 - padY;
        if (nearX && nearY) {
          group.push(b);
          used[j] = true;
          expanded = true;
        }
      }
    }

    group.sort((a, b) => a.y0 - b.y0);
    const x0 = Math.max(0, Math.min(...group.map((g) => g.x0)) - imgW * 0.015);
    const y0 = Math.max(0, Math.min(...group.map((g) => g.y0)) - imgH * 0.01);
    const x1 = Math.min(imgW, Math.max(...group.map((g) => g.x1)) + imgW * 0.015);
    const y1 = Math.min(imgH, Math.max(...group.map((g) => g.y1)) + imgH * 0.01);

    groups.push({
      xmin: Math.round((x0 / imgW) * 1000),
      ymin: Math.round((y0 / imgH) * 1000),
      xmax: Math.round((x1 / imgW) * 1000),
      ymax: Math.round((y1 / imgH) * 1000),
      original: group.map((g) => g.text).join(' ').trim()
    });
  }

  return groups;
}

/**
 * Translate a short string client-side using Slang Dict -> Free CORS API -> Glossary.
 */
async function translateTextClient(text, sourceLang, tone, glossary) {
  const preGlossary = applyGlossary(text, glossary);
  const slangHit = lookupSlang(preGlossary);
  if (slangHit) return applyGlossary(slangHit, glossary);

  if (!navigator.onLine) {
    return preGlossary;
  }

  // Try free CORS-friendly MyMemory API (no API key needed, works from static PWA)
  const langCode = (LANG_PRESETS[sourceLang] || LANG_PRESETS.auto).apiCode;
  const langpair = `${langCode === 'autodetect' ? 'en' : langCode}|th`;
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(preGlossary.slice(0, 450))}&langpair=${encodeURIComponent(langpair)}`;
    const res = await fetch(url);
    if (res.ok) {
      const json = await res.json();
      const translated = json?.responseData?.translatedText;
      if (translated && translated.toUpperCase() !== 'INVALID LANGUAGE PAIR') {
        return polishThaiDialogue(applyGlossary(translated, glossary), tone);
      }
    }
  } catch {}

  return preGlossary;
}

/**
 * Translate a page on-device using Tesseract.js OCR.
 */
export async function translatePageOffline(srcOrBlob, options = {}) {
  const {
    sourceLang = 'en',
    tone = 'shonen',
    glossary = [],
    onProgress = null
  } = options;

  const img = await loadImageElement(srcOrBlob);
  const tessLang = (LANG_PRESETS[sourceLang] || LANG_PRESETS.en).tesseract;
  const worker = await getWorker(tessLang, onProgress);

  // Render to canvas for reliable Tesseract input
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d').drawImage(img, 0, 0);

  onProgress?.('กำลังสแกนข้อความด้วย OCR บนเครื่อง...');
  const { data } = await worker.recognize(canvas);
  const rawGroups = mergeLinesIntoBubbles(data.lines || [], img.naturalWidth, img.naturalHeight);

  const bubbles = [];
  for (let i = 0; i < rawGroups.length; i++) {
    const g = rawGroups[i];
    onProgress?.(`กำลังแปลบับเบิล ${i + 1}/${rawGroups.length}...`);
    const thai = await translateTextClient(g.original, sourceLang, tone, glossary);
    bubbles.push({
      id: `off_${Date.now().toString(36)}_${i}`,
      ...g,
      thai,
      shape: 'ellipse',
      bgColor: 'auto',
      textColor: 'auto'
    });
  }

  return { bubbles, width: img.naturalWidth, height: img.naturalHeight };
}
