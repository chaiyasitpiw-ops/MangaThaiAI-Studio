/**
 * MangaThai X — On-Device Offline OCR Engine (Tesseract.js v5) — Artwork-Safe Edition
 * Zero backend host & zero API key required:
 * - Automatic tall webtoon strip slicing (for Overgeared / Manhwa long strips)
 * - Strict confidence & gibberish filtering (prevents hallucinating text on artwork/magic circles)
 * - Perimeter uniformity analysis (only fills solid bubbles on real speech bubbles; never erases artwork!)
 * - Hard size caps on merged bubbles (eliminates giant blobs)
 * - Fast CORS-enabled Google GTX translation + Thai Manga Slang & Glossary polish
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
  onProgress?.(`เตรียม OCR (${tessLang})...`);
  cachedWorker = await Tesseract.createWorker(tessLang, 1, {
    logger: (m) => {
      if (m.status === 'loading language traineddata') {
        onProgress?.(`โหลดภาษา ${Math.round((m.progress || 0) * 100)}%`);
      } else if (m.status === 'recognizing text') {
        onProgress?.(`สแกน ${Math.round((m.progress || 0) * 100)}%`);
      }
    }
  });
  cachedLang = tessLang;
  return cachedWorker;
}

/**
 * Strictly validate OCR line text to eliminate artwork-line hallucinations
 * like "Tt ANT am \ yA = » ®, a PL [I } & | 5 | D 4 ® )".
 */
function cleanAndValidateOcrText(rawText, sourceLang) {
  if (!rawText) return null;
  const raw = String(rawText).trim();
  if (raw.length < 2) return null;

  // 1. Check raw junk symbol density BEFORE stripping! Real manga dialogue never contains \, |, [], {}, ®, ¥, =, «, »
  const junkSymbols = raw.match(/[\\|[\]{}©®™¥€£«»~`^_=+<>$•◆■□▪▫★☆●○]/g) || [];
  const rawNonSpace = raw.replace(/\s/g, '').length;
  if (junkSymbols.length >= 2 || (rawNonSpace > 0 && junkSymbols.length / rawNonSpace > 0.12)) {
    return null;
  }

  let text = raw
    .replace(/[\\|[\]{}©®™¥€£«»~`^_=+<>•◆■□▪▫★☆●○]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length < 2) return null;

  // 2. Check for CJK / Korean / Japanese / Cyrillic characters
  const cjkMatches = text.match(/[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/g) || [];
  if (cjkMatches.length >= 2) {
    const ratio = cjkMatches.length / text.replace(/\s/g, '').length;
    if (ratio >= 0.45) return text;
  }

  // 3. Validate Latin/English dialogue
  const letters = text.match(/[a-zA-Z]/g) || [];
  const nonSpaceLen = text.replace(/\s/g, '').length;
  if (!nonSpaceLen) return null;

  const letterRatio = letters.length / nonSpaceLen;
  if (letterRatio < 0.68) return null;

  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return null;

  // Require real words (length >= 2 with a vowel, or common 1-letter 'I'/'a')
  const alphaWords = words.map((w) => w.replace(/[^a-zA-Z']/g, '')).filter(Boolean);
  if (!alphaWords.length) return null;

  const realWords = alphaWords.filter((w) => w.length >= 2 && /[aeiouyAEIOUY]/.test(w));
  if (realWords.length === 0) return null;
  if (words.length >= 3 && realWords.length / words.length < 0.55) return null;

  // Reject random short-fragment soup like "Ww BY es Pe sie Go"
  const avgWordLen = alphaWords.reduce((s, w) => s + w.length, 0) / alphaWords.length;
  if (alphaWords.length >= 4 && avgWordLen < 2.6) return null;

  // Reject random mixed-case gibberish like "iS", "yA", "pA"
  const weirdCaseCount = alphaWords.filter((w) => /[a-z][A-Z]/.test(w)).length;
  if (weirdCaseCount >= 1 && weirdCaseCount / alphaWords.length > 0.2) return null;

  if (words.length === 1 && letters.length < 2) return null;

  return text;
}

/**
 * Inspect perimeter pixel color & variance around a candidate box to tell if it's
 * a real uniform speech bubble vs colorful background artwork.
 */
function inspectRegionBackdrop(ctx, x0, y0, x1, y1, canvasW, canvasH) {
  try {
    const sx = Math.max(0, Math.floor(x0));
    const sy = Math.max(0, Math.floor(y0));
    const sw = Math.min(canvasW - sx, Math.max(4, Math.floor(x1 - x0)));
    const sh = Math.min(canvasH - sy, Math.max(4, Math.floor(y1 - y0)));
    const data = ctx.getImageData(sx, sy, sw, sh).data;

    const samples = [];
    const stepX = Math.max(1, Math.floor(sw / 14));
    const stepY = Math.max(1, Math.floor(sh / 14));

    for (let px = 0; px < sw; px += stepX) {
      for (const py of [0, Math.max(0, sh - 1)]) {
        const i = (py * sw + px) * 4;
        samples.push([data[i], data[i + 1], data[i + 2]]);
      }
    }
    for (let py = 0; py < sh; py += stepY) {
      for (const px of [0, Math.max(0, sw - 1)]) {
        const i = (py * sw + px) * 4;
        samples.push([data[i], data[i + 1], data[i + 2]]);
      }
    }

    if (!samples.length) return { isBubble: false, bgColor: 'auto', textColor: '#111111' };

    const n = samples.length;
    const meanR = samples.reduce((s, p) => s + p[0], 0) / n;
    const meanG = samples.reduce((s, p) => s + p[1], 0) / n;
    const meanB = samples.reduce((s, p) => s + p[2], 0) / n;

    const variance =
      samples.reduce((s, p) => s + ((p[0] - meanR) ** 2 + (p[1] - meanG) ** 2 + (p[2] - meanB) ** 2) / 3, 0) / n;
    const stdDev = Math.sqrt(variance);
    const lum = 0.299 * meanR + 0.587 * meanG + 0.114 * meanB;

    // Color saturation check (speech bubbles are almost always near-neutral white/gray/black/cream)
    const maxC = Math.max(meanR, meanG, meanB);
    const minC = Math.min(meanR, meanG, meanB);
    const chroma = maxC - minC;

    const isUniformBubble = stdDev < 34 && chroma < 48;
    const bgColor = lum > 205 ? '#ffffff' : lum < 52 ? '#111111' : `#${[meanR, meanG, meanB].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    const textColor = lum > 135 ? '#111111' : '#ffffff';

    return { isBubble: isUniformBubble, stdDev, chroma, lum, bgColor, textColor };
  } catch {
    return { isBubble: false, bgColor: 'auto', textColor: '#111111' };
  }
}

/**
 * Safely merge nearby validated OCR lines into speech bubbles with strict size caps
 * so background artwork is NEVER covered by giant blobs.
 */
function mergeLinesIntoBubbles(lines, ctx, sliceW, sliceH, sliceOffsetY, fullW, fullH, sourceLang) {
  const maxBoxW = sliceW * 0.58;
  const maxBoxH = Math.min(sliceH * 0.45, sliceW * 0.62);

  const boxes = [];
  for (const l of lines || []) {
    if (!l || !l.bbox) continue;
    const conf = l.confidence ?? 0;
    if (conf < 58) continue; // Strict confidence floor eliminates artwork noise!

    const cleaned = cleanAndValidateOcrText(l.text, sourceLang);
    if (!cleaned) continue;

    const bw = l.bbox.x1 - l.bbox.x0;
    const bh = l.bbox.y1 - l.bbox.y0;
    if (bw < 10 || bh < 8 || bw > maxBoxW || bh > maxBoxH * 0.65) continue;

    const backdrop = inspectRegionBackdrop(ctx, l.bbox.x0, l.bbox.y0, l.bbox.x1, l.bbox.y1, sliceW, sliceH);
    // On non-bubble colorful artwork, require very high OCR confidence (e.g. crisp narration over art)
    if (!backdrop.isBubble && conf < 76) continue;

    boxes.push({
      x0: l.bbox.x0,
      y0: l.bbox.y0,
      x1: l.bbox.x1,
      y1: l.bbox.y1,
      text: cleaned,
      conf,
      backdrop
    });
  }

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
      const padX = Math.min(avgH * 0.9, sliceW * 0.03);
      const padY = Math.min(avgH * 0.9, sliceW * 0.035);

      for (let j = 0; j < boxes.length; j++) {
        if (used[j]) continue;
        const b = boxes[j];
        // Don't merge uniform speech bubble text with floating artwork text
        if (b.backdrop.isBubble !== group[0].backdrop.isBubble) continue;

        const nearX = b.x0 <= gx1 + padX && b.x1 >= gx0 - padX;
        const nearY = b.y0 <= gy1 + padY && b.y1 >= gy0 - padY;
        if (!nearX || !nearY) continue;

        // Enforce strict max merged bubble dimensions so bubbles never blow up!
        const nextW = Math.max(gx1, b.x1) - Math.min(gx0, b.x0);
        const nextH = Math.max(gy1, b.y1) - Math.min(gy0, b.y0);
        if (nextW > maxBoxW || nextH > maxBoxH) continue;

        group.push(b);
        used[j] = true;
        expanded = true;
      }
    }

    group.sort((a, b) => a.y0 - b.y0);
    const padPxX = Math.min(12, sliceW * 0.012);
    const padPxY = Math.min(10, sliceW * 0.01);
    const x0 = Math.max(0, Math.min(...group.map((g) => g.x0)) - padPxX);
    const y0 = Math.max(0, Math.min(...group.map((g) => g.y0)) - padPxY);
    const x1 = Math.min(sliceW, Math.max(...group.map((g) => g.x1)) + padPxX);
    const y1 = Math.min(sliceH, Math.max(...group.map((g) => g.y1)) + padPxY);

    const finalBackdrop = inspectRegionBackdrop(ctx, x0, y0, x1, y1, sliceW, sliceH);
    const fullY0 = sliceOffsetY + y0;
    const fullY1 = sliceOffsetY + y1;

    groups.push({
      xmin: Math.round((x0 / fullW) * 1000),
      ymin: Math.round((fullY0 / fullH) * 1000),
      xmax: Math.round((x1 / fullW) * 1000),
      ymax: Math.round((fullY1 / fullH) * 1000),
      original: group.map((g) => g.text).join(' ').trim(),
      // Use solid ellipse ONLY on genuine uniform speech bubbles; transparent outlined text on artwork!
      shape: finalBackdrop.isBubble ? 'ellipse' : 'transparent',
      bgColor: finalBackdrop.isBubble ? finalBackdrop.bgColor : 'auto',
      textColor: finalBackdrop.textColor
    });
  }

  return groups;
}

/**
 * Translate text client-side using Glossary + Slang Dict -> Google GTX (CORS-enabled!) -> MyMemory fallback.
 */
async function translateTextClient(text, sourceLang, tone, glossary) {
  const preGlossary = applyGlossary(text, glossary);
  const slangHit = lookupSlang(preGlossary);
  if (slangHit) return applyGlossary(slangHit, glossary);

  if (!navigator.onLine) return preGlossary;

  const langCode = (LANG_PRESETS[sourceLang] || LANG_PRESETS.auto).apiCode;
  const gtxSl = langCode === 'autodetect' ? 'auto' : langCode;

  // 1. Primary: Google Translate GTX endpoint (Access-Control-Allow-Origin: *, fast & accurate Thai!)
  try {
    const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(gtxSl)}&tl=th&dt=t&q=${encodeURIComponent(preGlossary.slice(0, 800))}`;
    const res = await fetch(gtxUrl);
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json?.[0])) {
        const translated = json[0].map((seg) => seg?.[0] || '').join('').trim();
        if (translated) {
          return polishThaiDialogue(applyGlossary(translated, glossary), tone);
        }
      }
    }
  } catch {}

  // 2. Fallback: MyMemory free CORS API
  try {
    const langpair = `${langCode === 'autodetect' ? 'en' : langCode}|th`;
    const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(preGlossary.slice(0, 450))}&langpair=${encodeURIComponent(langpair)}`;
    const res = await fetch(mmUrl);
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
 * Translate a manga/webtoon page on-device using Tesseract.js OCR (with tall-strip slicing & artwork safety).
 */
export async function translatePageOffline(srcOrBlob, options = {}) {
  const {
    sourceLang = 'en',
    tone = 'shonen',
    glossary = [],
    onProgress = null
  } = options;

  const img = await loadImageElement(srcOrBlob);
  const imgW = img.naturalWidth;
  const imgH = img.naturalHeight;

  // Default 'auto' in offline mode to English+Korean+Japanese (or 'eng' if user picked 'en')
  const langKey = sourceLang === 'auto' ? 'en' : sourceLang;
  const tessLang = (LANG_PRESETS[langKey] || LANG_PRESETS.en).tesseract;
  const worker = await getWorker(tessLang, onProgress);

  // Slice tall webtoon strips so OCR stays sharp and never explodes box coordinates
  const isTall = imgH > 1800 && imgH / imgW > 2.2;
  const slices = [];
  if (!isTall) {
    slices.push({ y: 0, h: imgH });
  } else {
    const sliceH = Math.min(1500, Math.round(imgW * 1.7));
    const overlap = 80;
    for (let y = 0; y < imgH; y += sliceH - overlap) {
      const h = Math.min(sliceH, imgH - y);
      slices.push({ y, h });
      if (y + h >= imgH) break;
    }
  }

  const allGroups = [];
  for (let sIdx = 0; sIdx < slices.length; sIdx++) {
    const { y, h } = slices[sIdx];
    const canvas = document.createElement('canvas');
    canvas.width = imgW;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, y, imgW, h, 0, 0, imgW, h);

    onProgress?.(slices.length > 1 ? `สแกนช่วง ${sIdx + 1}/${slices.length}...` : 'สแกนข้อความ...');
    const { data } = await worker.recognize(canvas);
    const found = mergeLinesIntoBubbles(data.lines || [], ctx, imgW, h, y, imgW, imgH, langKey);

    for (const g of found) {
      // Avoid duplicates in slice overlap zone
      const isDup = allGroups.some(
        (prev) =>
          Math.abs(prev.ymin - g.ymin) < 25 &&
          Math.abs(prev.xmin - g.xmin) < 40
      );
      if (!isDup) allGroups.push(g);
    }
  }

  const bubbles = [];
  for (let i = 0; i < allGroups.length; i++) {
    const g = allGroups[i];
    onProgress?.(`แปลบับเบิล ${i + 1}/${allGroups.length}...`);
    const thai = await translateTextClient(g.original, langKey, tone, glossary);
    if (!thai || thai.trim().length < 1) continue;
    bubbles.push({
      id: `off_${Date.now().toString(36)}_${i}`,
      ...g,
      thai
    });
  }

  return { bubbles, width: imgW, height: imgH };
}
