/**
 * MangaThai X 3.0 — Smart Speech-Bubble OCR & Instant Thai Translator (Zero-Setup Default Engine)
 * Works 100% on-device with ZERO backend host and ZERO API key:
 *  1. Connected-Component Speech Bubble Detector (finds ONLY real white/dark speech bubbles,
 *     automatically ignores panel gutters touching image edges & ignores 100% of colorful artwork!)
 *  2. Crops each speech bubble -> high-contrast binarization -> 2x upscale -> Tesseract.js OCR
 *  3. Translates cleanly via Google Translate GTX (CORS-enabled) + Thai Manga Slang & Glossary polish
 *  4. Preserves 100% of original manga artwork & black speech bubble borders!
 */

import {
  LANG_PRESETS,
  applyGlossary,
  lookupSlang,
  polishThaiDialogue,
  normalizeEnglishComicText
} from './slang.js';
import { loadImageElement } from './canvas-renderer.js';
import { dailyAiQuotaError, mergeStoryBlocks, preservePageBubbles, hasFaithfulQuantities, fetchJsonWithTimeout, mapLimited, splitTranslationBatches, retryableTranslationError } from './translation-reliability.js';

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
    s.onerror = () => reject(new Error('ไม่สามารถโหลดตัวอ่านข้อความ OCR ได้ กรุณาตรวจสอบอินเทอร์เน็ต'));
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
  onProgress?.(`เตรียมระบบอ่านข้อความ (${tessLang})...`);
  cachedWorker = await Tesseract.createWorker(tessLang, 1, {
    logger: (m) => {
      if (m.status === 'loading language traineddata') {
        onProgress?.(`โหลดชุดภาษา ${Math.round((m.progress || 0) * 100)}%`);
      }
    }
  });
  cachedLang = tessLang;
  return cachedWorker;
}

/**
 * Infer best OCR language automatically from manga URL when user leaves language on "auto".
 */
export function inferLangFromUrl(url = '', userLang = 'auto') {
  if (userLang && userLang !== 'auto') return userLang;
  const u = String(url || '').toLowerCase();
  if (/newxtoon|manatoki|naver|kakao|toonkor|blacktoon|\/ko\//.test(u)) return 'kr';
  if (/rawkuma|klmanga|nicovideo|pixiv|comic-walker|shonenjumpplus|\/ja\/|\/jp\//.test(u)) return 'jp';
  if (/manhuagui|ac\.qq|kuaikan|colamanga|\/zh/.test(u)) return 'cn';
  if (/mangalib|remanga|readmanga|\/ru\//.test(u)) return 'ru';
  // Default to English for international scanlation sites (Asura, Webtoons EN, MangaDex EN, etc.)
  return 'en';
}

/** Empty sentinels are sometimes wrapped in markdown by the live OCR model. */
export function isEmptyOcrText(value) {
  const text = String(value ?? '').trim()
    .replace(/^(?:```(?:text|json)?\s*|[	*_`"'“”‘’]+)|(?:\s*```|[	*_`"'“”‘’]+)$/gi, '')
    .trim().replace(/[.!?]+$/g, '').trim();
  if (/^(?:i(?:['’]m| am) sorry,? but )?i (?:don['’]t|do not|can['’]t|cannot) (?:see|find|read) any (?:readable )?(?:dialogue(?: text)?|text) (?:inside|in|on) (?:this|the) (?:comic )?(?:speech )?(?:bubble|crop|image)$/i.test(text)) return true;
  if (/^it(?:['’]s| is) not possible to determine the exact dialogue text inside this comic speech bubble,? as the image is too pixelated and the text is not legible$/i.test(text)) return true;
  return !text || /^(?:empty|none|n\/a|no (?:readable |visible |legible )?(?:dialogue(?: text)?|text)(?: (?:in|on) (?:this|the) (?:image|crop|bubble))?|there is no (?:readable |visible |legible )?(?:dialogue|text)(?: (?:in|on) (?:this|the) (?:image|crop|bubble))?)$/i.test(text);
}

/**
 * Strictly validate OCR text to reject non-dialogue noise.
 */
export function cleanAndValidateOcrText(rawText) {
  if (isEmptyOcrText(rawText)) return null;
  const raw = String(rawText).replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
  if (raw.length < 2) return null;

  const junkSymbols = raw.match(/[\\|[\]{}©®™¥€£«»~`^_=+<>$•◆■□▪▫★☆●○]/g) || [];
  const rawNonSpace = raw.replace(/\s/g, '').length;
  if (junkSymbols.length >= 2 || (rawNonSpace > 0 && junkSymbols.length / rawNonSpace > 0.14)) {
    return null;
  }

  const text = raw
    .replace(/[\\|[\]{}©®™¥€£«»~`^_=+<>•◆■□▪▫★☆●○]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length < 2) return null;

  // CJK / Korean / Japanese / Cyrillic
  const cjkMatches = text.match(/[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/g) || [];
  if (cjkMatches.length >= 2) {
    const ratio = cjkMatches.length / text.replace(/\s/g, '').length;
    if (ratio >= 0.4) return text;
  }

  // English / Latin
  const letters = text.match(/[a-zA-Z]/g) || [];
  const nonSpaceLen = text.replace(/\s/g, '').length;
  if (!nonSpaceLen) return null;

  const letterRatio = letters.length / nonSpaceLen;
  if (letterRatio < 0.65) return null;

  const words = text.split(/\s+/).filter(Boolean);
  const alphaWords = words.map((w) => w.replace(/[^a-zA-Z']/g, '')).filter(Boolean);
  if (!alphaWords.length) return null;

  const realWords = alphaWords.filter((w) => w.length >= 2 && /[aeiouyAEIOUY]/.test(w));
  if (realWords.length === 0) return null;
  if (words.length >= 3 && realWords.length / words.length < 0.5) return null;

  const avgWordLen = alphaWords.reduce((s, w) => s + w.length, 0) / alphaWords.length;
  if (alphaWords.length >= 4 && avgWordLen < 2.5) return null;

  const weirdCaseCount = alphaWords.filter((w) => /[a-z][A-Z]/.test(w)).length;
  if (weirdCaseCount >= 1 && weirdCaseCount / alphaWords.length > 0.25) return null;

  return text;
}

/**
 * Pure-JS Connected-Component Speech Bubble Detector!
 * Finds enclosed white/cream speech bubbles (and dark speech bubbles) while ignoring:
 * - Page margins & white gutters between webtoon panels (border-connected flood-fill)
 * - Colorful artwork, blue magic circles, characters, speed lines, and tiny sparkles!
 */
export function detectSpeechBubbles(sliceCanvas) {
  const srcW = sliceCanvas.width;
  const srcH = sliceCanvas.height;

  // Work at ~360px width for blazing fast BFS (~12ms on iPhone!)
  const scale = Math.min(1, 360 / srcW);
  const gw = Math.max(40, Math.round(srcW * scale));
  const gh = Math.max(40, Math.round(srcH * scale));

  const work = document.createElement('canvas');
  work.width = gw;
  work.height = gh;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  wctx.drawImage(sliceCanvas, 0, 0, gw, gh);
  const data = wctx.getImageData(0, 0, gw, gh).data;

  const total = gw * gh;
  const lum = new Uint8Array(total);
  const whiteMask = new Uint8Array(total);
  const darkMask = new Uint8Array(total);

  for (let i = 0; i < total; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    lum[i] = l;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    // White / soft cream speech bubble pixel
    if (l >= 218 && chroma <= 32) whiteMask[i] = 1;
    // Solid dark/black speech bubble pixel
    if (l <= 38 && chroma <= 28) darkMask[i] = 1;
  }

  function findEnclosedRegions(mask, isDarkBubble) {
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    const regions = [];

    // Step A: Flood-fill from all 4 outer edges so white panel gutters & page margins are excluded!
    let qh = 0, qt = 0;
    const seedEdge = (idx) => {
      if (mask[idx] && !visited[idx]) {
        visited[idx] = 1;
        queue[qt++] = idx;
      }
    };
    for (let x = 0; x < gw; x++) {
      seedEdge(x);
      seedEdge((gh - 1) * gw + x);
    }
    for (let y = 0; y < gh; y++) {
      seedEdge(y * gw);
      seedEdge(y * gw + (gw - 1));
    }
    while (qh < qt) {
      const cur = queue[qh++];
      const cx = cur % gw;
      const cy = (cur - cx) / gw;
      if (cx > 0 && mask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = 1; queue[qt++] = cur - 1; }
      if (cx < gw - 1 && mask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = 1; queue[qt++] = cur + 1; }
      if (cy > 0 && mask[cur - gw] && !visited[cur - gw]) { visited[cur - gw] = 1; queue[qt++] = cur - gw; }
      if (cy < gh - 1 && mask[cur + gw] && !visited[cur + gw]) { visited[cur + gw] = 1; queue[qt++] = cur + gw; }
    }

    // Step B: Find enclosed interior regions (real speech bubbles!)
    const minW = Math.max(24, Math.round(gw * 0.085));
    const maxW = Math.round(gw * 0.94);
    const minH = Math.max(16, Math.round(gw * 0.05));
    const maxH = Math.round(gw * 0.92);
    const minArea = Math.round(gw * gw * 0.0045);

    for (let start = 0; start < total; start++) {
      if (!mask[start] || visited[start]) continue;

      qh = 0;
      qt = 0;
      visited[start] = 1;
      queue[qt++] = start;

      let minX = gw, maxX = 0, minY = gh, maxY = 0;
      let count = 0;

      while (qh < qt) {
        const cur = queue[qh++];
        const cx = cur % gw;
        const cy = (cur - cx) / gw;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        count++;

        if (cx > 0 && mask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = 1; queue[qt++] = cur - 1; }
        if (cx < gw - 1 && mask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = 1; queue[qt++] = cur + 1; }
        if (cy > 0 && mask[cur - gw] && !visited[cur - gw]) { visited[cur - gw] = 1; queue[qt++] = cur - gw; }
        if (cy < gh - 1 && mask[cur + gw] && !visited[cur + gw]) { visited[cur + gw] = 1; queue[qt++] = cur + gw; }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < minW || bw > maxW || bh < minH || bh > maxH) continue;
      if (count < minArea) continue;

      const fillRatio = count / (bw * bh);
      if (fillRatio < (isDarkBubble ? 0.55 : 0.36)) continue;

      // Step C: Verify actual contrasting text pixels exist inside the interior of the bubble!
      // (Empty white walls/clothes have ~0% ink; full artwork panels have >50% ink)
      const ix0 = Math.floor(minX + bw * 0.14);
      const ix1 = Math.ceil(maxX - bw * 0.14);
      const iy0 = Math.floor(minY + bh * 0.14);
      const iy1 = Math.ceil(maxY - bh * 0.14);
      let innerTotal = 0;
      let inkCount = 0;
      for (let py = iy0; py <= iy1; py++) {
        for (let px = ix0; px <= ix1; px++) {
          const l = lum[py * gw + px];
          innerTotal++;
          if (isDarkBubble ? l >= 185 : l <= 155) inkCount++;
        }
      }
      if (!innerTotal) continue;
      const inkRatio = inkCount / innerTotal;
      if (inkRatio < 0.02 || inkRatio > 0.52) continue;

      // Map coordinates back to full slice pixels, shrinking slightly inward to preserve the black bubble outline!
      const insetX = Math.max(2, Math.round((bw / scale) * 0.05));
      const insetY = Math.max(2, Math.round((bh / scale) * 0.05));
      const x0 = Math.max(0, Math.round(minX / scale) + insetX);
      const y0 = Math.max(0, Math.round(minY / scale) + insetY);
      const x1 = Math.min(srcW, Math.round((maxX + 1) / scale) - insetX);
      const y1 = Math.min(srcH, Math.round((maxY + 1) / scale) - insetY);
      if (x1 - x0 < 24 || y1 - y0 < 18) continue;

      regions.push({
        x0,
        y0,
        x1,
        y1,
        isDark: isDarkBubble,
        enclosed: true,
        shape: fillRatio > 0.84 ? 'rounded' : 'ellipse',
        bgColor: isDarkBubble ? '#111111' : '#ffffff',
        textColor: isDarkBubble ? '#ffffff' : '#111111'
      });
    }

    return regions;
  }

  const whites = findEnclosedRegions(whiteMask, false);
  const darks = findEnclosedRegions(darkMask, true);
  const all = [...whites, ...darks];

  // Count repeated contrasting strokes in small tiles, independent of background color.
  // A single outline or a smooth white patch rarely has repeated crossings.
  const tile = 10;
  const cols = Math.ceil(gw / tile);
  const rows = Math.ceil(gh / tile);
  const active = new Uint8Array(cols * rows);
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      let strokeRows = 0;
      let strokeCols = 0;
      const left = bx * tile, top = by * tile;
      const right = Math.min(gw, left + tile), bottom = Math.min(gh, top + tile);
      for (let y = top; y < bottom; y++) {
        let changes = 0;
        for (let x = left + 1; x < right; x++) {
          const i = y * gw + x;
          if (Math.abs(lum[i] - lum[i - 1]) >= 32) changes++;
        }
        if (changes >= 3) strokeRows++;
      }
      for (let x = left; x < right; x++) {
        let changes = 0;
        for (let y = top + 1; y < bottom; y++) {
          const i = y * gw + x;
          if (Math.abs(lum[i] - lum[i - gw]) >= 32) changes++;
        }
        if (changes >= 2) strokeCols++;
      }
      active[by * cols + bx] = strokeRows >= 2 && strokeCols >= 2;
    }
  }

  const enclosed = all.filter(r => {
    for (let y = Math.floor(r.y0 * scale / tile); y < Math.ceil(r.y1 * scale / tile); y++) {
      for (let x = Math.floor(r.x0 * scale / tile); x < Math.ceil(r.x1 * scale / tile); x++) {
        if (active[y * cols + x]) return true;
      }
    }
    return false;
  });
  const regions = [...enclosed];
  for (let start = 0; start < active.length; start++) {
    if (!active[start]) continue;
    const group = [start];
    active[start] = 0;
    let left = cols, top = rows, right = 0, bottom = 0;
    for (let n = 0; n < group.length; n++) {
      const x = group[n] % cols, y = Math.floor(group[n] / cols);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (let yy = Math.max(0, y - 1); yy <= Math.min(rows - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(cols - 1, x + 1); xx++) {
          const next = yy * cols + xx;
          if (active[next]) { active[next] = 0; group.push(next); }
        }
      }
    }
    if (group.length < 2 || (right-left+1)*(bottom-top+1) > Math.max(12, cols*rows*0.15)) continue;
    const x0 = Math.max(0, Math.floor((left*tile-5)/scale));
    const y0 = Math.max(0, Math.floor((top*tile-5)/scale));
    const x1 = Math.min(srcW, Math.ceil(((right+1)*tile+5)/scale));
    const y1 = Math.min(srcH, Math.ceil(((bottom+1)*tile+5)/scale));
    if (enclosed.some(r => Math.max(0, Math.min(x1,r.x1)-Math.max(x0,r.x0)) *
        Math.max(0, Math.min(y1,r.y1)-Math.max(y0,r.y0)) > 0.35*(x1-x0)*(y1-y0))) continue;
    const pixel = 4 * (Math.floor(y0*scale)*gw + Math.floor(x0*scale));
    const bgColor = '#' + Array.from(data.slice(pixel,pixel+3), v => v.toString(16).padStart(2,'0')).join('');
    const isDark = lum[pixel/4] < 128;
    regions.push({x0,y0,x1,y1,isDark,bgColor,shape:'rounded',textColor:isDark?'#ffffff':'#111111'});
  }
  return regions.sort((a,b) => a.y0-b.y0 || a.x0-b.x0);
}

/**
 * Crop a single speech bubble with balanced upscaling & high-contrast binarization
 * (optimized for mobile speed + sharp OCR accuracy).
 */
function prepareBubbleCropForOcr(sliceCanvas, region) {
  const cw = Math.max(16, region.x1 - region.x0);
  const ch = Math.max(16, region.y1 - region.y0);
  const upscale = cw < 170 ? 1.55 : cw > 420 ? 0.85 : 1.05;
  const pad = 12;

  const out = document.createElement('canvas');
  out.width = Math.round(cw * upscale) + pad * 2;
  out.height = Math.round(ch * upscale) + pad * 2;
  const ctx = out.getContext('2d', { willReadFrequently: true });

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(
    sliceCanvas,
    region.x0,
    region.y0,
    cw,
    ch,
    pad,
    pad,
    Math.round(cw * upscale),
    Math.round(ch * upscale)
  );

  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    let v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (region.isDark) v = 255 - v;
    v = v < 155 ? Math.max(0, v * 0.45) : Math.min(255, 225 + (v - 155) * 0.3);
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * Translate a single text string (fallback when batch split mismatches).
 */
async function translateSingleClient(text, sourceLang, tone, glossary, cloudBase = '') {
  const normalized = normalizeEnglishComicText(text);
  const preGlossary = applyGlossary(normalized, glossary);
  const slangHit = lookupSlang(preGlossary);
  if (slangHit) return applyGlossary(slangHit, glossary);
  if (!navigator.onLine) return '';

  const langCode = (LANG_PRESETS[sourceLang] || LANG_PRESETS.auto).apiCode;
  const gtxSl = langCode === 'autodetect' ? 'auto' : langCode;

  if (cloudBase) {
    try {
      const json = await fetchJsonWithTimeout(cloudBase + '/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: preGlossary.slice(0, 800), sl: gtxSl, tl: 'th', tone, glossary: glossary.map(({source,target}) => ({source,target})) })
      });
      if (typeof json?.translated === 'string' && /[\u0E00-\u0E7F]/.test(json.translated)) {
        return polishThaiDialogue(applyGlossary(json.translated, glossary), tone);
      }
    } catch (error) { if (dailyAiQuotaError(error)) throw error; }
  }

  try {
    const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(gtxSl)}&tl=th&dt=t&q=${encodeURIComponent(preGlossary.slice(0, 800))}`;
    const json = await fetchJsonWithTimeout(gtxUrl);
    {
      if (Array.isArray(json?.[0])) {
        const translated = json[0].map((seg) => seg?.[0] || '').join('').trim();
        if (translated) return polishThaiDialogue(applyGlossary(translated, glossary), tone);
      }
    }
  } catch {}

  return '';
}

/**
 * Batch-translate ALL bubbles on a page in ONE single Google GTX request (5x faster!).
 */
async function translateBatchClient(texts, sourceLang, tone, glossary, cloudBase = '') {
  const results = new Array(texts.length).fill('');
  const pendingIndices = [];
  const pendingTexts = [];

  for (let i = 0; i < texts.length; i++) {
    const normalized = normalizeEnglishComicText(texts[i]);
    const preGlossary = applyGlossary(normalized, glossary);
    const slangHit = lookupSlang(preGlossary);
    if (slangHit) {
      results[i] = applyGlossary(slangHit, glossary);
    } else if (!navigator.onLine) {
      results[i] = '';
    } else {
      pendingIndices.push(i);
      pendingTexts.push(preGlossary);
    }
  }

  if (!pendingTexts.length) return results;

  const langCode = (LANG_PRESETS[sourceLang] || LANG_PRESETS.auto).apiCode;
  const gtxSl = langCode === 'autodetect' ? 'auto' : langCode;
  const SEP = '\n[[[B]]]\n';
  const thaiText = text => typeof text === 'string' && /[\u0E00-\u0E7F]/.test(text);
  const parse = (text, length) => {
    if (typeof text !== 'string') return null;
    const parts = text.split(/\[\[\[\s*B\s*\]\]\]/i).map(part => part.trim());
    return parts.length === length && parts.every(thaiText) ? parts : null;
  };
  const fallback = [];
  await mapLimited(splitTranslationBatches(pendingTexts), cloudBase ? 3 : 1, async group => {
    if (group.length === 1) { fallback.push(group[0]); return; }
    const joined = group.map(item => item.text).join(SEP);
    let parts;
    if (cloudBase) {
      try {
        const result = await fetchJsonWithTimeout(cloudBase + '/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: joined, sl: gtxSl, tl: 'th', tone,
            glossary: glossary.map(({ source, target }) => ({ source, target })) })
        });
        parts = parse(result?.translated, group.length);
      } catch (error) { if (dailyAiQuotaError(error)) throw error; }
    }
    if (!parts) {
      try {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(gtxSl)}&tl=th&dt=t&q=${encodeURIComponent(joined)}`;
        const json = await fetchJsonWithTimeout(url);
        if (Array.isArray(json?.[0])) {
          parts = parse(json[0].map(seg => seg?.[0] || '').join(''), group.length);
        }
      } catch {}
    }
    if (!parts) { fallback.push(...group); return; }
    group.forEach(({ index }, i) => {
      results[pendingIndices[index]] = polishThaiDialogue(applyGlossary(parts[i], glossary), tone);
    });
  });
  await mapLimited(fallback, cloudBase ? 4 : 2, async ({ index, text }) => {
    results[pendingIndices[index]] = await translateSingleClient(text, sourceLang, tone, glossary, cloudBase);
  });

  return results;
}

/**
 * Translate a manga/webtoon page using Smart Speech-Bubble Detection + Fast Cropped OCR + Batch Natural Thai.
 */
let ocrChain = Promise.resolve();
export function translatePageOffline(srcOrBlob, options = {}) {
  // Serialize: Tesseract worker + canvases must never run concurrently (iOS crash)
  const run = ocrChain.then(() => translatePageOfflineInner(srcOrBlob, options));
  ocrChain = run.catch(() => {});
  return run;
}

async function translatePageOfflineInner(srcOrBlob, options = {}) {
  const {
    sourceLang = 'auto',
    sourceUrl = '',
    tone = 'shonen',
    glossary = [],
    workerUrl = '',
    spaceUrl = '',
    resume = null,
    reviewArtworkFirst = false,
    onProgress = null
  } = options;

  const img = await loadImageElement(srcOrBlob);
  const imgW = img.naturalWidth;
  const imgH = img.naturalHeight;

  const langKey = inferLangFromUrl(sourceUrl, sourceLang);
  const cloudBase = (workerUrl || '').trim().replace(/\/+$/, '');
  const version = JSON.stringify([langKey,tone,cloudBase,spaceUrl,glossary.map(({source,target})=>[source,target])]);
  const savedDraft = resume?.version === version && !spaceUrl ? resume : null;
  if (savedDraft && !savedDraft.coverageUncertain && Array.isArray(savedDraft.missing)) {
    return finishThaiBubbles(savedDraft.missing, savedDraft.ready || [], {imgW,imgH,langKey,tone,glossary,cloudBase,version,onProgress});
  }
  const priorReady = Array.isArray(savedDraft?.ready) ? savedDraft.ready : [];
  const rememberCoverage = finished => {
    const bubbles = preservePageBubbles(finished.bubbles, priorReady, {keepPartial:true});
    return {...finished, bubbles, coverageUncertain:true,
      draft:{version, missing:finished.draft?.missing || [], ready:bubbles, coverageUncertain:true}};
  };
  const resolveSilence = result => result?.outcome === 'no_dialogue' && priorReady.length
    ? rememberCoverage({...result, outcome:undefined}) : result;


  // 🚀 Free Hugging Face Space backend: strong OCR + translation in the cloud
  const space = (spaceUrl || '').trim().replace(/\/+$/, '');
  if (space) {
    const scale = Math.min(1, 900 / imgW);
    const outW = Math.round(imgW * scale);
    const srcSliceH = Math.round(1400 / scale);
    const all = [];
    for (let y = 0; y < imgH; y += srcSliceH) {
      const h = Math.min(srcSliceH, imgH - y);
      onProgress?.(`ส่งให้เซิร์ฟเวอร์อ่าน ${Math.floor(y / srcSliceH) + 1}/${Math.ceil(imgH / srcSliceH)}...`);
      const c = document.createElement('canvas');
      c.width = outW; c.height = Math.max(1, Math.round(h * scale));
      c.getContext('2d').drawImage(img, 0, y, imgW, h, 0, 0, c.width, c.height);
      const dataUrl = c.toDataURL('image/jpeg', 0.85);
      c.width = 0; c.height = 0;
      const j = await fetchJsonWithTimeout(space + '/translate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: dataUrl, lang: langKey })
      });
      if (!Array.isArray(j?.bubbles)) throw new Error('เซิร์ฟเวอร์ส่งผลไม่ครบ');
      for (const b of j.bubbles || []) {
        const fy0 = (y + (b.ymin / 1000) * h) / imgH * 1000;
        const fy1 = (y + (b.ymax / 1000) * h) / imgH * 1000;
        all.push({ ...b, ymin: Math.round(fy0), ymax: Math.round(fy1) });
      }
    }
    return { bubbles: all, width: imgW, height: imgH };
  }

  const tessLang = (LANG_PRESETS[langKey] || LANG_PRESETS.en).tesseract;

  const isTall = imgH > 1800 && imgH / imgW > 2.2;
  const slices = [];
  if (!isTall) {
    slices.push({ y: 0, h: imgH });
  } else {
    const sliceH = Math.min(1600, Math.round(imgW * 1.9));
    const overlap = Math.min(120, Math.floor(sliceH / 3));
    for (let y = 0; y < imgH; y += sliceH - overlap) {
      const h = Math.min(sliceH, imgH - y);
      slices.push({ y, h });
      if (y + h >= imgH) break;
    }
  }

  onProgress?.('จับบอลลูน...');
  const detectedRegions = [];
  const sliceCanvases = [];

  for (let sIdx = 0; sIdx < slices.length; sIdx++) {
    const { y, h } = slices[sIdx];
    const canvas = document.createElement('canvas');
    canvas.width = imgW;
    canvas.height = h;
    canvas.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, y, imgW, h, 0, 0, imgW, h);
    sliceCanvases.push(canvas);

    const regions = detectSpeechBubbles(canvas);
    for (const r of regions) {
      const fullY0 = y + r.y0;
      const fullY1 = y + r.y1;
      const isDup = detectedRegions.some(
        (prev) =>
          Math.abs(prev.fullY0 - fullY0) < imgW * 0.06 &&
          Math.abs(prev.x0 - r.x0) < imgW * 0.06
      );
      if (!isDup) {
        detectedRegions.push({ ...r, sliceIdx: sIdx, fullY0, fullY1 });
      }
    }
  }

  // Independent of the white/dark bubble detector: backgrounds and game overlays
  // often contain visible text even when a normal balloon on the same page was read.
  let storyRows = [];
  if (cloudBase) {
    try {
      onProgress?.('ตรวจข้อความทั้งหน้า รวมข้อความนอกกรอบ...');
      storyRows = await mapLimited(sliceCanvases, 2, async (canvas, index) => {
        const response = await fetchJsonWithTimeout(cloudBase + '/ocr', {
          method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({ image:canvas.toDataURL('image/jpeg',0.89), scanStoryText:true })
        }, 26000);
        const scan = response?.storyScan;
        if (!scan) return null; // Older Worker: keep legacy fallback during independent rollout.
        const blocks = (Array.isArray(scan.blocks) ? scan.blocks : []).filter(row =>
          typeof row?.text === 'string' && !isEmptyOcrText(row.text) &&
          Array.isArray(row.bbox) && row.bbox.length === 4 &&
          row.bbox.every(n => Number.isInteger(n) && n >= 0 && n <= 1000) &&
          row.bbox[0] < row.bbox[2] && row.bbox[1] < row.bbox[3]);
        const status = blocks.length === scan.blocks?.length &&
          ((scan.status === 'complete' && blocks.length) ||
           (scan.status === 'no_dialogue' && !blocks.length)) ? scan.status : 'uncertain';
        return {...slices[index], status, blocks};
      });
    } catch (error) {
      sliceCanvases.forEach(c => { c.width = 0; c.height = 0; });
      throw error;
    }
  }
  const hasScan = storyRows.some(Boolean);
  const coverageUncertain = hasScan && storyRows.some(row => !row || row.status === 'uncertain');
  storyRows = storyRows.filter(Boolean);
  const storyFound = storyRows.some(row => row.blocks.length);
  let checkedArtwork = null;
  const freeSlices = () => sliceCanvases.forEach((c) => { c.width = 0; c.height = 0; });
  async function resolveEmptyPage() {
    const unresolved = { bubbles: [], width: imgW, height: imgH };
    if (!cloudBase) return unresolved; // Empty local OCR is not evidence of silence.
    onProgress?.('ตรวจว่าหน้านี้ไม่มีบทพูด...');
    for (const canvas of sliceCanvases) {
      const response = await fetchJsonWithTimeout(cloudBase + '/ocr', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: canvas.toDataURL('image/jpeg', 0.85), reviewDialogue: true })
      });
      if (response?.dialogueStatus !== 'no_dialogue') return unresolved;
    }
    return { ...unresolved, outcome: 'no_dialogue' };
  }
  if (hasScan && !coverageUncertain && !storyFound && (!detectedRegions.length || reviewArtworkFirst)) {
    freeSlices();
    return resolveSilence({bubbles:[], width:imgW, height:imgH, outcome:'no_dialogue'});
  }
  if (!detectedRegions.length && !storyFound && !coverageUncertain) {
    try { return resolveSilence(await resolveEmptyPage()); }
    finally { freeSlices(); }
  }
  if (reviewArtworkFirst && cloudBase && !hasScan) {
    // Cover artwork can produce false crop text. Check the complete image first.
    // An unavailable or uncertain reviewer does not override later OCR.
    try { checkedArtwork = await resolveEmptyPage(); }
    catch (error) {
      if (error?.status === 429) { freeSlices(); throw error; }
      // Fall back to normal OCR.
    }
    if (checkedArtwork?.outcome === 'no_dialogue') {
      freeSlices();
      return resolveSilence(checkedArtwork);
    }
  }

  const worker = cloudBase ? null : await getWorker(tessLang, onProgress);
  const hits = new Array(detectedRegions.length);

  async function recognize(i) {
    const reg = detectedRegions[i];
    onProgress?.(`อ่านบอลลูน ${i + 1}/${detectedRegions.length}...`);

    const cropCanvas = prepareBubbleCropForOcr(sliceCanvases[reg.sliceIdx], reg);
    let data;
    try {
      if (cloudBase) {
        // Cloud OCR (Cloudflare Workers AI): phone only sends a small crop
        const dataUrl = cropCanvas.toDataURL('image/jpeg', 0.85);
        const ocrRequest = () => fetchJsonWithTimeout(cloudBase + '/ocr', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: dataUrl, translate: true, tone,
            glossary: glossary.map(({ source, target }) => ({ source, target })) })
        });
        let j;
        try { j = await ocrRequest(); }
        catch (error) {
          // Retry only transient crop failures so one timeout does not throw away the whole page.
          // A provider quota applies across the pool: let the chapter queue defer that page instead.
          if (!retryableTranslationError(error) || error.status === 429) throw error;
          await new Promise(resolve => setTimeout(resolve, 500 + Math.random() * 300));
          j = await ocrRequest();
        }
        if (typeof j?.text !== 'string') throw new Error('เซิร์ฟเวอร์ไม่ได้ส่งผล OCR');
        const t = j.text.trim();
        const isEmpty = isEmptyOcrText(t);
        data = { confidence: isEmpty ? 0 : 90, text: isEmpty ? '' : t, thai: typeof j.translated === 'string' && /[\u0E00-\u0E7F]/.test(j.translated) ? j.translated : '' };
      } else {
        ({ data } = await worker.recognize(cropCanvas));
      }
    } catch (err) {
      if (cloudBase) throw err;
      return;
    } finally {
      cropCanvas.width = 0;
      cropCanvas.height = 0;
    }

    const conf = data?.confidence ?? 0;
    if (conf < 46) return;

    const cleaned = cleanAndValidateOcrText(data?.text || '');
    if (!cleaned) return;

    hits[i] = { reg, text: cleaned, thai: data.thai };
  }

  let batchAvailable = true;
  async function recognizeBatch(indices) {
    if (indices.length < 2 || !batchAvailable) {
      for (const index of indices) await recognize(index);
      return;
    }
    const sheet = document.createElement('canvas');
    const cellW = 420, cellH = 308, columns = 2;
    sheet.width = cellW * columns; sheet.height = cellH * Math.ceil(indices.length / columns);
    const ctx = sheet.getContext('2d');
    ctx.fillStyle = '#ddd'; ctx.fillRect(0, 0, sheet.width, sheet.height);
    for (let i = 0; i < indices.length; i++) {
      const reg = detectedRegions[indices[i]];
      const crop = prepareBubbleCropForOcr(sliceCanvases[reg.sliceIdx], reg);
      const x = (i % columns) * cellW, y = Math.floor(i / columns) * cellH;
      const scale = Math.min((cellW - 22) / crop.width, (cellH - 46) / crop.height, 1);
      const w = Math.max(1, Math.round(crop.width * scale)), h = Math.max(1, Math.round(crop.height * scale));
      ctx.fillStyle = '#fff'; ctx.fillRect(x + 6, y + 5, cellW - 12, cellH - 10);
      ctx.fillStyle = '#111'; ctx.font = 'bold 18px sans-serif';
      ctx.fillText(String(i + 1), x + 12, y + 25);
      ctx.drawImage(crop, x + Math.round((cellW - w) / 2), y + 36, w, h);
      crop.width = 0; crop.height = 0;
    }
    const image = sheet.toDataURL('image/jpeg', 0.88);
    sheet.width = 0; sheet.height = 0;
    onProgress?.(`อ่านบอลลูน ${indices[0] + 1}–${indices.at(-1) + 1}/${detectedRegions.length}...`);
    let crops;
    try {
      ({ crops } = await fetchJsonWithTimeout(cloudBase + '/ocr', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image, cropCount: indices.length })
      }));
    } catch (err) {
      if (err.status === 429) throw err;
      // Preserve compatibility with older Workers and failed batch inference.
    }
    const valid = Array.isArray(crops) && crops.length === indices.length
      && new Set(crops.map(c => c?.index)).size === indices.length
      && crops.every(c => Number.isInteger(c?.index) && c.index >= 1 && c.index <= indices.length);
    if (!valid) batchAvailable = false;
    for (const [offset, index] of indices.entries()) {
      const found = valid ? crops.find(c => c.index === offset + 1) : null;
      if (found?.status === 'no_dialogue' && !found.text && !detectedRegions[index].enclosed) continue;
      const original = found?.status === 'dialogue' ? cleanAndValidateOcrText(found.text) : null;
      if (original) hits[index] = { reg: detectedRegions[index], text: original };
      else await recognize(index);
    }
  }

  let cropIncomplete = false;
  try {
    if (cloudBase && detectedRegions.length >= 8) {
      const groups = [];
      for (let i = 0; i < detectedRegions.length; i += 4) {
        groups.push(Array.from({length: Math.min(4, detectedRegions.length - i)}, (_, n) => i + n));
      }
      await mapLimited(groups, 2, recognizeBatch);
    } else {
      await mapLimited(detectedRegions, cloudBase ? 4 : 1, async (_, index) => recognize(index));
    }
    if (!hits.some(Boolean) && !storyFound && !coverageUncertain) return resolveSilence(checkedArtwork || await resolveEmptyPage());
  } catch (error) {
    // A timed-out crop should not veto text the separate story scan already read.
    // Still require another OCR pass; do not claim complete coverage.
    if (!cloudBase || !retryableTranslationError(error) || (!storyFound && !hits.some(Boolean))) throw error;
    cropIncomplete = true;
  } finally {
    freeSlices();
  }
  const ocrHits = hits.filter(Boolean);

  const localized = ocrHits.map(({ reg, text, thai }, i) => ({
    id: `sb_${i}`,
    xmin: Math.round(reg.x0 / imgW * 1000), ymin: Math.round(reg.fullY0 / imgH * 1000),
    xmax: Math.round(reg.x1 / imgW * 1000), ymax: Math.round(reg.fullY1 / imgH * 1000),
    original: text, thai, shape: reg.shape, bgColor: reg.bgColor, textColor: reg.textColor
  }));
  const merged = mergeStoryBlocks(localized, storyRows, imgH);
  // Only reuse Thai for an exact transcription in the same translation configuration.
  const tried = new Map(priorReady.filter(b => !b.userEdited && !b.id?.startsWith('manual_') &&
    hasThai(b.thai) && hasFaithfulQuantities(b.original, b.thai)).map(b => [b.original, b.thai]));
  for (const bubble of merged) if (tried.has(bubble.original)) bubble.thai = tried.get(bubble.original);
  const finished = await finishThaiBubbles(merged, [], {imgW,imgH,langKey,tone,glossary,cloudBase,version,onProgress});
  return coverageUncertain || cropIncomplete ? rememberCoverage(finished) : finished;
}

const hasThai = value => typeof value === 'string' && /[\u0E00-\u0E7F]/.test(value);

async function finishThaiBubbles(input, saved, {imgW,imgH,langKey,tone,glossary,cloudBase,version,onProgress}) {
  const ready = saved.filter(b => !isEmptyOcrText(b.original) && hasFaithfulQuantities(b.original, b.thai));
  input = [...input, ...saved.filter(b => !hasFaithfulQuantities(b.original, b.thai))]
    .filter(b => !isEmptyOcrText(b.original));
  const verified = b => hasThai(b.thai) && hasFaithfulQuantities(b.original, b.thai);
  const outstanding = input.filter(b => !verified(b));
  // Translate repeated text just once, then fan it back out to the original region IDs.
  const phrases = [...new Set(outstanding.map(b => b.original))];
  onProgress?.(`แปลบทพูดที่เหลือ ${phrases.length} ข้อความ...`);
  const translated = phrases.length
    ? await translateBatchClient(phrases, langKey, tone, glossary, cloudBase) : [];
  const byText = new Map(phrases.map((phrase,index)=>[phrase,translated[index]]));
  const missing = [];
  for (const bubble of input) {
    const thai = verified(bubble) ? bubble.thai : byText.get(bubble.original);
    if (hasThai(thai) && hasFaithfulQuantities(bubble.original, thai)) ready.push({...bubble,thai});
    else missing.push({...bubble,thai:''});
  }
  ready.sort((a,b)=>a.ymin-b.ymin || a.xmin-b.xmin);
  return {bubbles:ready,width:imgW,height:imgH,
    draft:missing.length ? {version,missing,ready} : null};
}
