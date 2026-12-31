import { polishConversation, neutralForRepeat } from './conversation.js';
import { hasForeignSentence } from './thai-dialogue.js';
import { detectPanels } from './panels.js';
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
  koreanEffect,
  polishThaiDialogue,
  normalizeEnglishComicText,
  normalizeKoreanOcrText
} from './slang.js';
import { styleProfile, styleOptions } from './translation-style.js';
import { exactTerm, relevantTerms } from './glossary-match.js';
import { devicePair, deviceTranslation } from './local-review.js';
import { contextSize, genreTerms, preApplyTerms, soundEffect } from './genre-guides.js';
import { dialogueLanguage, languageGuide } from './language-review.js';
import { nearbyContext, sceneLine, readingOrder } from './scene-language.js';
import {cacheHit} from './usage.js';
import { getOcrCache, setOcrCache, getCachedLines, getTxCache, setTxCache, setTxCacheBatch } from './db.js';
import * as ocrDispatch from './ocr-dispatch.js';
const {scanPage} = ocrDispatch;
import { isWatermarkText, recognizeRegionWithPaddle } from './ocr-paddle.js';
import { loadImageElement, joinDialogueRows } from './canvas-renderer.js';
import { translationOnline, isValidTranslatedBubble, fetchJsonWithTimeout, mapLimited, splitTranslationBatches, retryableTranslationError, createLiveRoutePolicy, stableBatchMarker, parseStableBatch } from './translation-reliability.js';

let tesseractScriptPromise = null;
let cachedWorker = null;
let cachedLang = null;

export function loadedTesseractLanguage() {
  return cachedWorker ? cachedLang : null;
}

export async function releaseTesseractWorker() {
  const w = cachedWorker;
  cachedWorker = null;
  cachedLang = null;
  if (w) {
    try { await w.terminate(); } catch {}
  }
}

function loadTesseractScript() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractScriptPromise) return tesseractScriptPromise;
  tesseractScriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = () => resolve(window.Tesseract);
    s.onerror = () => {
      tesseractScriptPromise = null;
      s.remove();
      reject(Object.assign(new Error('โหลดตัวอ่านข้อความไม่สำเร็จ'), {code:'OCR_RETRYABLE'}));
    };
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
 * Infer best OCR language automatically from title Unicode scripts or manga URL when user leaves language on "auto".
 */
export function inferLangFromUrl(url = '', userLang = 'auto', titleHint = '') {
  if (userLang && userLang !== 'auto') return userLang;
  const hint = String(titleHint || '');
  if (/[\uAC00-\uD7AF]/.test(hint)) return 'kr';
  if (/[\u3040-\u30FF]/.test(hint)) return 'jp';
  if (/第\s*\d+\s*話/.test(hint) && !/\/zh\b|manhuagui|kuaikan/i.test(url)) return 'jp';
  if (/[\u4E00-\u9FFF]/.test(hint)) return 'cn';
  if (/[\u0400-\u04FF]/.test(hint)) return 'ru';

  const u = String(url || '').toLowerCase();
  if (/newxtoon|newtoki|manatoki|bamtoki|agitoon|hoducomics|funbe|naver|kakao|toonkor|blacktoon|booktoki|\/ko\//.test(u)) return 'kr';
  if (/rawkuma|klmanga|nicovideo|pixiv|comic-walker|shonenjumpplus|\/ja\/|\/jp\//.test(u)) return 'jp';
  if (/manhuagui|ac\.qq|kuaikan|colamanga|\/zh/.test(u)) return 'cn';
  if (/mangalib|remanga|readmanga|\/ru\//.test(u)) return 'ru';
  const pathLang = u.match(/\/(pt|id|vi|fr|de)(?:-[a-z]{2})?\//);
  if (pathLang) return pathLang[1];
  if (/português|capítulo .* em português|não\b|você/i.test(hint)) return 'pt';
  if (/bahasa indonesia|\bbab \d+/i.test(hint)) return 'id';
  if (/chương|truyện|tiếng việt/i.test(hint)) return 'vi';
  if (/chapitre|français|\ble dernier\b/i.test(hint)) return 'fr';
  if (/kapitel|deutsch/i.test(hint)) return 'de';
  if (/[¡¿ñÑ]|cap[ií]tulo|en\s+espa[nñ]ol|\bespa[nñ]ol\b|\bepisodio\s*\d+/i.test(hint)) return 'es';
  if (/submanhwa|olympus(?:v2|biblioteca|scanlation)|lectormanga|tumanga|zonatmo|tmohentai|manhwaweb|manhwaes|manhwaonline|mangatigre|inmanga|vermanhwa|leermanga|leercapitulo|lectorjpg|ikigaimangas|\/es\/|\/capitulo|\/serie\/[^/]+-(?:para|con|del|las|los|una|por|que|como|mi)-/.test(u)) {
    return 'es';
  }
  // Default to English for international scanlation sites (Asura, Webtoons EN, MangaDex EN, etc.)
  return 'en';
}

/** Empty sentinels are sometimes wrapped in markdown by the live OCR model. */
export function isEmptyOcrText(value) {
  const text = String(value ?? '').trim()
    .replace(/^(?:```(?:text|json)?\s*|[	*_`"'“”‘’]+)|(?:\s*```|[	*_`"'“”‘’]+)$/gi, '')
    .trim().replace(/[.!?]+$/g, '').trim();
  return !text
    || /^(?:(?:new)?(?:[a-z]?toon\d*|xtoon\d*)|toonkor|blacktoon)$/i.test(text)
    || /^(?:empty|none|n\/a|no (?:readable |visible |legible )?(?:dialogue(?: text)?|text)(?: (?:in|on) (?:this|the) (?:image|crop|bubble))?|there is no (?:readable |visible |legible )?(?:dialogue|text)(?: (?:in|on) (?:this|the) (?:image|crop|bubble))?)$/i.test(text);
}

/**
 * Strictly validate OCR text to reject non-dialogue noise.
 */
const VALID_2CHAR_PLAIN = new Set([
  'no', 'ok', 'oh', 'ah', 'ha', 'go', 'eh', 'ow', 'uh', 'um',
  'eu','oi','ja','du','tu','ou','da','đi','em','ai','ya','de','je','il',
  'si', 'sí', 'ya', 'ay', 'yo', 'tu', 'tú', 'el', 'él', 'mi', 'te', 'me', 'se', 'lo', 'la', 'un', 'en', 'de', 'es'
]);
const VALID_SHORT_EN = new Set([
  'no', 'yes', 'ok', 'oh', 'ah', 'ha', 'hm', 'hmm', 'huh', 'hey', 'hi', 'bye',
  'why', 'who', 'how', 'run', 'go', 'die', 'now', 'you', 'sir', 'god', 'wow',
  'ugh', 'tsk', 'tch', 'heh', 'hah', 'eh', 'ow', 'uh', 'um', 'nah', 'yep',
  'yay', 'wtf', 'oof', 'end', 'war', 'one', 'two', 'ten', 'out', 'off', 'bad',
  'eu','oi','ja','du','tu','ou','da','đi','em','ai','ya','de','je','il',
  'si', 'sí', 'ya', 'ay', 'yo', 'tu', 'tú', 'el', 'él', 'mi', 'te', 'me',
  'se', 'lo', 'la', 'un', 'en', 'de', 'es', 'qué', 'que', 'por', 'con', 'más',
  'mas', 'muy', 'ven', 'ver', 'vez', 'voy', 'vas', 'soy', 'son', 'fue', 'ser',
  'dar', 'hay', 'hoy', 'mal', 'eso', 'ese', 'esa', 'uno', 'dos', 'mil', 'ojo',
  'oye', 'ten', 'pon', 'sal', 'haz', 'luz', 'paz', 'pan', 'mar', 'sol', 'rey',
  'día', 'dia', 'tío', 'tio', 'mía', 'mia', 'mío', 'mio', 'así', 'asi', 'ahí',
  'não','sim','vai','aku','kak','dia','iya','anh','tôi','chị','oui','non','toi','ich','wir','was',
  'ahi', 'ahh', 'ooh', 'mmm', 'uff', 'pff', 'bah', 'aja', 'ajá'
]);

export function cleanAndValidateOcrText(rawText) {
  if (isEmptyOcrText(rawText)) return null;
  const raw = String(rawText).normalize('NFC').replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!raw) return null;

  const hardJunk = raw.match(/[@©®™¥€£«»`^_+<>$•◆■□▪▫★☆●○]/g) || [];
  const junkSymbols = raw.match(/[\\|[\]{}@©®™¥€£«»~`^_=+<>$•◆■□▪▫★☆●○]/g) || [];
  const rawNonSpace = raw.replace(/[\s¡¿]/g, '').length;
  if (hardJunk.length >= 1 && rawNonSpace < 12) {
    return null;
  }
  if (rawNonSpace > 0 && junkSymbols.length >= 3 && junkSymbols.length / rawNonSpace > 0.22) {
    return null;
  }

  let text = raw
    .replace(/[\\|[\]{}@©®™¥€£«»~`^_=+<>•◆■□▪▫★☆●○]/g, ' ')
    .replace(/\?\//g, '?!')
    .replace(/^(?:[)/\\]+(?:\s+|$))+/, '')
    .replace(/(?:(?:\s+|^)[(/\\]+)+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text.includes('(')) {
    text = text.replace(/\s+\)+$/, '').trim();
  }
  if (!text.includes(')')) {
    text = text.replace(/^\(+\s+/, '').trim();
  }

  if (!text) return null;

  // CJK / Korean / Japanese (1+ real Hangul/Kana/Hanzi characters such as "아", "아.", "응", "뭐?")
  const cjkMatches = text.match(/[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF]/g) || [];
  if (cjkMatches.length >= 1) {
    const ratio = cjkMatches.length / Math.max(1, text.replace(/\s/g, '').length);
    if (ratio >= 0.4) return text;
  }

  // Cyrillic requires at least 2 characters
  const cyrMatches = text.match(/[\u0400-\u04FF]/g) || [];
  if (cyrMatches.length >= 2) {
    const ratio = cyrMatches.length / Math.max(1, text.replace(/\s/g, '').length);
    if (ratio >= 0.4) return text;
  }

  if (text.length < 2) return null;

  // English / Spanish / Latin (alphanumeric-aware for RPG numbers and Spanish accented short utterances)
  const letters = text.match(/[a-zA-Z\u00C0-\u024F\u1E00-\u1EFF]/g) || [];
  const alnum = text.match(/[a-zA-Z0-9\u00C0-\u024F\u1E00-\u1EFF]/g) || [];
  const nonSpaceLen = text.replace(/[\s¡¿]/g, '').length;
  if (!nonSpaceLen || letters.length < 2) return null;

  if (alnum.length / nonSpaceLen < 0.52) return null;

  const words = text.split(/\s+/).filter(Boolean);
  const alphaWords = words.map((w) => w.replace(/[^a-zA-Z\u00C0-\u024F\u1E00-\u1EFF']/g, '')).filter(Boolean);
  if (!alphaWords.length) return null;

  const isRpgStat = /\b(?:LV|HP|MP|SP|EXP)\b.*\d|\d.*\b(?:LV|HP|MP|SP|EXP)\b/i.test(text);
  const realWords = alphaWords.filter((w) => w.length >= 2 && /[aeiouy]/i.test(w.normalize('NFD')));

  if (!isRpgStat) {
    if (words.length === 1 && alphaWords[0].length <= 2) {
      const lw = alphaWords[0].toLowerCase();
      if (!VALID_2CHAR_PLAIN.has(lw) && !(/[!?¡¿]/.test(text) && VALID_SHORT_EN.has(lw))) {
        return null;
      }
    } else if (words.length === 1 && alphaWords[0].length === 3) {
      if (!VALID_SHORT_EN.has(alphaWords[0].toLowerCase())) {
        return null;
      }
    }

    const maxAlphaLen = Math.max(...alphaWords.map((w) => w.length));
    const totalLetters = letters.length;
    const singleValid2Char = alphaWords.length === 1 && VALID_2CHAR_PLAIN.has(alphaWords[0].toLowerCase());
    if (words.length >= 2 && maxAlphaLen <= 2 && totalLetters <= 4 && !/[!?¡¿]/.test(text) && !singleValid2Char) {
      return null;
    }
    if (alphaWords.length >= 2 && totalLetters <= 5 && realWords.length < alphaWords.length) {
      return null;
    }

    if (realWords.length === 0) return null;
    const nonNumericWords = words.filter((w) => /[a-zA-Z\u00C0-\u024F\u1E00-\u1EFF]/.test(w));
    if (nonNumericWords.length >= 3 && realWords.length / nonNumericWords.length < 0.5) return null;
  }

  const avgWordLen = alphaWords.reduce((s, w) => s + w.length, 0) / alphaWords.length;
  if (alphaWords.length >= 4 && avgWordLen < 2.5) return null;

  const weirdCaseCount = alphaWords.filter((w) => /[a-z\u00DF-\u00F6\u00F8-\u00FF][A-Z\u00C0-\u00D6\u00D8-\u00DE]/.test(w)).length;
  if (weirdCaseCount >= 2 && weirdCaseCount / alphaWords.length > 0.30) return null;
  if (alphaWords.length <= 2 && weirdCaseCount >= 1 && !/[!?]/.test(text)) return null;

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
  work.width = 0;
  work.height = 0;

  const total = gw * gh;
  const lum = new Uint8Array(total);
  const chromaArr = new Uint8Array(total);
  const whiteMask = new Uint8Array(total);
  const darkMask = new Uint8Array(total);

  for (let i = 0; i < total; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    lum[i] = l;
    chromaArr[i] = chroma;
    // White / soft cream speech bubble pixel (tight threshold stops thin anti-aliased borders from leaking)
    if (l >= 228 && chroma <= 28) whiteMask[i] = 1;
    // Solid dark/black & dark-navy/charcoal RPG system box pixel
    if (l <= 52 && chroma <= 48) darkMask[i] = 1;
  }

  function findEnclosedRegions(mask, isDarkBubble) {
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    const regions = [];

    // Step A: Flood-fill from outer edges so white panel gutters & page margins are excluded
    // while keeping speech bubbles clipped by top/bottom image/slice boundaries.
    let qh = 0, qt = 0;
    const seedEdge = (idx) => {
      if (mask[idx] && !visited[idx]) {
        visited[idx] = 1;
        queue[qt++] = idx;
      }
    };
    const seedHorizontalEdge = (rowY) => {
      let x = 0;
      const base = rowY * gw;
      while (x < gw) {
        if (!mask[base + x]) {
          x++;
          continue;
        }
        const runStart = x;
        while (x < gw && mask[base + x]) x++;
        const runEnd = x;
        if (runStart === 0 || runEnd === gw || (runEnd - runStart) >= gw * 0.65) {
          for (let k = runStart; k < runEnd; k++) seedEdge(base + k);
        }
      }
    };
    for (let y = 0; y < gh; y++) {
      seedEdge(y * gw);
      seedEdge(y * gw + (gw - 1));
    }
    seedHorizontalEdge(0);
    seedHorizontalEdge(gh - 1);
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
    const maxW = Math.round(gw * 0.86);
    const minH = Math.max(16, Math.round(gw * 0.05));
    const maxH = Math.round(gw * 0.82);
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

      // Build padded interior contour mask so ink ratio and OCR ignore outside art & spikes
      const pw = bw + 2;
      const ph = bh + 2;
      const compGrid = new Uint8Array(pw * ph);
      for (let k = 0; k < qt; k++) {
        const idx = queue[k];
        const cx = (idx % gw) - minX + 1;
        const cy = ((idx - (idx % gw)) / gw) - minY + 1;
        compGrid[cy * pw + cx] = 1;
      }

      let topFirst = pw, topLast = -1;
      let botFirst = pw, botLast = -1;
      for (let x = 1; x <= bw; x++) {
        if (compGrid[pw + x]) {
          if (x < topFirst) topFirst = x;
          if (x > topLast) topLast = x;
        }
        if (compGrid[bh * pw + x]) {
          if (x < botFirst) botFirst = x;
          if (x > botLast) botLast = x;
        }
      }

      const outside = new Uint8Array(pw * ph);
      const bq = new Int32Array(pw * ph);
      let bqh = 0, bqt = 0;
      const bSeed = (pIdx) => {
        if (!compGrid[pIdx] && !outside[pIdx]) {
          outside[pIdx] = 1;
          bq[bqt++] = pIdx;
        }
      };
      for (let y = 0; y < ph; y++) {
        bSeed(y * pw);
        bSeed(y * pw + (pw - 1));
      }
      for (let x = 0; x < pw; x++) {
        if (!(minY === 0 && topFirst <= topLast && x >= topFirst && x <= topLast)) {
          bSeed(x);
        }
        if (!(maxY === gh - 1 && botFirst <= botLast && x >= botFirst && x <= botLast)) {
          bSeed((ph - 1) * pw + x);
        }
      }
      while (bqh < bqt) {
        const cur = bq[bqh++];
        const cx = cur % pw;
        const cy = (cur - cx) / pw;
        if (cx > 0 && !compGrid[cur - 1] && !outside[cur - 1]) { outside[cur - 1] = 1; bq[bqt++] = cur - 1; }
        if (cx < pw - 1 && !compGrid[cur + 1] && !outside[cur + 1]) { outside[cur + 1] = 1; bq[bqt++] = cur + 1; }
        if (cy > 0 && !compGrid[cur - pw] && !outside[cur - pw]) { outside[cur - pw] = 1; bq[bqt++] = cur - pw; }
        if (cy < ph - 1 && !compGrid[cur + pw] && !outside[cur + pw]) { outside[cur + pw] = 1; bq[bqt++] = cur + pw; }
      }

      // Step C: Verify actual contrasting text pixels strictly inside (!outside) & collect row/col spans
      let innerTotal = 0;
      let inkCount = 0;
      const rowCounts = new Uint16Array(bh);
      const colCounts = new Uint16Array(bw);
      const rowInk = new Uint16Array(bh);
      const colInk = new Uint16Array(bw);
      for (let ly = 0; ly < bh; ly++) {
        for (let lx = 0; lx < bw; lx++) {
          if (!outside[(ly + 1) * pw + (lx + 1)]) {
            rowCounts[ly]++;
            colCounts[lx]++;
            innerTotal++;
            const l = lum[(minY + ly) * gw + (minX + lx)];
            const isInk = isDarkBubble ? l >= 185 : l <= 155;
            if (isInk) {
              inkCount++;
              rowInk[ly]++;
              colInk[lx]++;
            }
          }
        }
      }
      if (!innerTotal) continue;
      const inkRatio = inkCount / innerTotal;
      if (inkRatio < 0.02 || inkRatio > 0.52) continue;

      // Trim narrow speech tails off all 4 sides without ever clipping ink-bearing characters
      let maxRowC = 0, maxColC = 0;
      for (let ly = 0; ly < bh; ly++) if (rowCounts[ly] > maxRowC) maxRowC = rowCounts[ly];
      for (let lx = 0; lx < bw; lx++) if (colCounts[lx] > maxColC) maxColC = colCounts[lx];
      const rowThresh = Math.max(4, Math.floor(maxRowC * 0.16));
      const colThresh = Math.max(4, Math.floor(maxColC * 0.16));
      let trimMinY = bh, trimMaxY = -1, trimMinX = bw, trimMaxX = -1;
      for (let ly = 0; ly < bh; ly++) {
        if (rowCounts[ly] >= rowThresh || rowInk[ly] >= 2) {
          if (ly < trimMinY) trimMinY = ly;
          if (ly > trimMaxY) trimMaxY = ly;
        }
      }
      for (let lx = 0; lx < bw; lx++) {
        if (colCounts[lx] >= colThresh || colInk[lx] >= 2) {
          if (lx < trimMinX) trimMinX = lx;
          if (lx > trimMaxX) trimMaxX = lx;
        }
      }
      if (minY === 0 && rowCounts[0] >= Math.max(4, Math.floor(maxRowC * 0.12))) {
        trimMinY = 0;
      }
      if (maxY === gh - 1 && rowCounts[bh - 1] >= Math.max(4, Math.floor(maxRowC * 0.12))) {
        trimMaxY = bh - 1;
      }
      if (trimMaxY <= trimMinY || trimMaxX <= trimMinX) {
        trimMinX = 0;
        trimMaxX = bw - 1;
        trimMinY = 0;
        trimMaxY = bh - 1;
      }

      const mw = trimMaxX - trimMinX + 1;
      const mh = trimMaxY - trimMinY + 1;
      const insideMask = new Uint8Array(mw * mh);
      for (let ly = 0; ly < mh; ly++) {
        for (let lx = 0; lx < mw; lx++) {
          insideMask[ly * mw + lx] = outside[(trimMinY + ly + 1) * pw + (trimMinX + lx + 1)] ? 0 : 1;
        }
      }

      // Map trimmed bounds back to full slice pixels (insideMask already excludes outline)
      const x0 = Math.max(0, Math.round((minX + trimMinX) / scale));
      const y0 = Math.max(0, Math.round((minY + trimMinY) / scale));
      const x1 = Math.min(srcW, Math.round((minX + trimMaxX + 1) / scale));
      const y1 = Math.min(srcH, Math.round((minY + trimMaxY + 1) / scale));
      if (x1 - x0 < 24 || y1 - y0 < 18) continue;

      regions.push({
        x0,
        y0,
        x1,
        y1,
        isDark: isDarkBubble,
        priority: 1,
        insideMask,
        mw,
        mh,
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

  const openBoxes = [];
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
    if (group.length < 6 || (right - left + 1) * (bottom - top + 1) > Math.min(240, Math.max(18, cols * rows * 0.16))) continue;

    const gx0 = Math.max(0, left * tile - 5);
    const gy0 = Math.max(0, top * tile - 5);
    const gx1 = Math.min(gw - 1, (right + 1) * tile + 4);
    const gy1 = Math.min(gh - 1, (bottom + 1) * tile + 4);
    const boxW = gx1 - gx0 + 1;
    const boxH = gy1 - gy0 + 1;
    if (boxW < gw * 0.14 || boxH < gw * 0.06 || boxW > gw * 0.72 || boxH > gw * 0.52 || boxW * boxH > gw * gw * 0.24) continue;

    // Perimeter uniformity / clean-background check (rejects chaotic hair/armor/grid artwork and colored skin panels)
    let pCount = 0, pWhite = 0, pDark = 0, pLumSum = 0, pLumSqSum = 0;
    let rSum = 0, gSum = 0, bSum = 0;
    let rSqSum = 0, gSqSum = 0, bSqSum = 0;
    const samplePerimeter = (px, py) => {
      const idx = py * gw + px;
      const l = lum[idx];
      const chr = chromaArr[idx];
      const r = data[idx * 4];
      const g = data[idx * 4 + 1];
      const b = data[idx * 4 + 2];
      pCount++;
      if (l >= 205 && chr <= 42) pWhite++;
      if (l <= 58 && chr <= 42) pDark++;
      pLumSum += l;
      pLumSqSum += l * l;
      rSum += r;
      gSum += g;
      bSum += b;
      rSqSum += r * r;
      gSqSum += g * g;
      bSqSum += b * b;
    };
    for (let x = gx0; x <= gx1; x += 2) {
      samplePerimeter(x, gy0);
      samplePerimeter(x, gy1);
    }
    for (let y = gy0 + 1; y < gy1; y += 2) {
      samplePerimeter(gx0, y);
      samplePerimeter(gx1, y);
    }
    if (!pCount) continue;
    const whitePerimeterRatio = pWhite / pCount;
    const darkPerimeterRatio = pDark / pCount;
    const avgLum = pLumSum / pCount;
    const lumVar = Math.max(0, pLumSqSum / pCount - avgLum * avgLum);
    const perimeterLumStdDev = Math.sqrt(lumVar);

    const avgR = Math.round(rSum / pCount);
    const avgG = Math.round(gSum / pCount);
    const avgB = Math.round(bSum / pCount);
    const varR = Math.max(0, rSqSum / pCount - (rSum / pCount) ** 2);
    const varG = Math.max(0, gSqSum / pCount - (gSum / pCount) ** 2);
    const varB = Math.max(0, bSqSum / pCount - (bSum / pCount) ** 2);
    const perimeterColorStdDev = Math.sqrt((varR + varG + varB) / 3);
    const avgChroma = Math.max(avgR, avgG, avgB) - Math.min(avgR, avgG, avgB);
    const isWhiteOpen = whitePerimeterRatio >= 0.58 && perimeterLumStdDev < 38;
    const isDarkOpen = darkPerimeterRatio >= 0.65 && avgChroma <= 34 && perimeterLumStdDev < 28;
    const isFlatCaption = perimeterLumStdDev < 14 && perimeterColorStdDev < 12 && avgChroma <= 34 && boxW <= gw * 0.66 && boxH <= gw * 0.36;
    if (!isWhiteOpen && !isDarkOpen && !isFlatCaption) continue;

    const bgColor = (avgLum > 210 && avgChroma <= 30)
      ? '#ffffff'
      : (avgLum < 50 && avgChroma <= 30)
        ? '#111111'
        : '#' + [avgR, avgG, avgB].map((v) => v.toString(16).padStart(2, '0')).join('');
    const isDark = avgLum < 128;

    const x0 = Math.max(0, Math.floor(gx0 / scale));
    const y0 = Math.max(0, Math.floor(gy0 / scale));
    const x1 = Math.min(srcW, Math.ceil((gx1 + 1) / scale));
    const y1 = Math.min(srcH, Math.ceil((gy1 + 1) / scale));
    openBoxes.push({
      x0, y0, x1, y1,
      isDark,
      avgLum,
      priority: 2,
      bgColor,
      shape: (whitePerimeterRatio >= 0.72 || darkPerimeterRatio >= 0.75) ? 'rounded' : 'seamless',
      textColor: isDark ? '#ffffff' : '#111111'
    });
  }

  // Merge vertically adjacent open-tile boxes belonging to the same multi-line open bubble
  let mergedAny = true;
  while (mergedAny) {
    mergedAny = false;
    for (let i = 0; i < openBoxes.length && !mergedAny; i++) {
      for (let j = i + 1; j < openBoxes.length; j++) {
        const a = openBoxes[i];
        const b = openBoxes[j];
        const xOverlap = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
        const minW = Math.min(a.x1 - a.x0, b.x1 - b.x0);
        const yGap = Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));
        const mW = Math.max(a.x1, b.x1) - Math.min(a.x0, b.x0);
        const mH = Math.max(a.y1, b.y1) - Math.min(a.y0, b.y0);
        if (
          minW > 0 && xOverlap >= 0.35 * minW && yGap <= 36 && Math.abs(a.avgLum - b.avgLum) < 35 &&
          mW <= srcW * 0.74 && mH <= srcW * 0.56 && mW * mH <= srcW * srcW * 0.26
        ) {
          openBoxes[i] = {
            ...a,
            x0: Math.min(a.x0, b.x0),
            y0: Math.min(a.y0, b.y0),
            x1: Math.max(a.x1, b.x1),
            y1: Math.max(a.y1, b.y1)
          };
          openBoxes.splice(j, 1);
          mergedAny = true;
          break;
        }
      }
    }
  }

  const regions = [...enclosed];
  for (const ob of openBoxes) {
    const areaOb = Math.max(1, (ob.x1 - ob.x0) * (ob.y1 - ob.y0));
    const overlapsEnclosed = enclosed.some((r) => {
      const ix0 = Math.max(ob.x0, r.x0);
      const iy0 = Math.max(ob.y0, r.y0);
      const ix1 = Math.min(ob.x1, r.x1);
      const iy1 = Math.min(ob.y1, r.y1);
      if (ix1 <= ix0 || iy1 <= iy0) return false;
      const inter = (ix1 - ix0) * (iy1 - iy0);
      const areaR = Math.max(1, (r.x1 - r.x0) * (r.y1 - r.y0));
      return inter / Math.min(areaOb, areaR) > 0.30;
    });
    if (!overlapsEnclosed) {
      delete ob.avgLum;
      regions.push(ob);
    }
  }
  return regions.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

/**
 * Crop a single speech bubble with balanced upscaling & high-contrast prep
 * (Cloud Vision gets <=384px clean RGB; local Tesseract gets smooth linear stretch).
 */
function prepareBubbleCropForOcr(sliceCanvas, region, isCloud = false) {
  const cw = Math.max(16, region.x1 - region.x0);
  const ch = Math.max(16, region.y1 - region.y0);

  if (isCloud) {
    const scale = Math.min(1, 384 / Math.max(cw, ch));
    const drawW = Math.max(1, Math.round(cw * scale));
    const drawH = Math.max(1, Math.round(ch * scale));
    const pad = 8;

    const out = document.createElement('canvas');
    out.width = drawW + pad * 2;
    out.height = drawH + pad * 2;
    const ctx = out.getContext('2d');
    ctx.fillStyle = region.isDark ? '#111111' : '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(sliceCanvas, region.x0, region.y0, cw, ch, pad, pad, drawW, drawH);
    return out;
  }

  const upscale = cw < 240 ? 1.8 : cw > 560 ? 0.95 : 1.25;
  const pad = 16;
  const dw = Math.round(cw * upscale);
  const dh = Math.round(ch * upscale);

  const out = document.createElement('canvas');
  out.width = dw + pad * 2;
  out.height = dh + pad * 2;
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
    dw,
    dh
  );

  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const d = imgData.data;
  const applyAdaptiveContrast = (sampleIndices) => {
    let sum = 0;
    let sumSq = 0;
    const count = sampleIndices.length;
    for (let k = 0; k < count; k++) {
      const idx = sampleIndices[k];
      let v = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
      if (region.isDark) v = 255 - v;
      sum += v;
      sumSq += v * v;
    }
    const mean = count ? sum / count : 135;
    const std = count ? Math.sqrt(Math.max(0, sumSq / count - mean * mean)) : 50;
    const gain = Math.max(1.1, Math.min(2.6, 75 / Math.max(18, std)));
    const pivot = Math.max(70, Math.min(200, mean));
    const target = Math.max(128, Math.min(175, pivot));
    for (let k = 0; k < count; k++) {
      const idx = sampleIndices[k];
      let v = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
      if (region.isDark) v = 255 - v;
      v = Math.max(0, Math.min(255, Math.round((v - pivot) * gain + target)));
      d[idx] = d[idx + 1] = d[idx + 2] = v;
    }
  };
  const insideIndices = [];
  if (region.insideMask && region.mw > 0 && region.mh > 0) {
    const outW = out.width;
    for (let py = 0; py < dh; py++) {
      const my = Math.min(region.mh - 1, Math.floor((py / dh) * region.mh));
      for (let px = 0; px < dw; px++) {
        const mx = Math.min(region.mw - 1, Math.floor((px / dw) * region.mw));
        const idx = ((py + pad) * outW + (px + pad)) * 4;
        if (!region.insideMask[my * region.mw + mx]) {
          d[idx] = 255;
          d[idx + 1] = 255;
          d[idx + 2] = 255;
        } else {
          insideIndices.push(idx);
        }
      }
    }
  } else {
    for (let i = 0; i < d.length; i += 4) insideIndices.push(i);
  }
  applyAdaptiveContrast(insideIndices);
  ctx.putImageData(imgData, 0, 0);
  out._ocrCropMeta = { upscale, pad };
  return out;
}

const translationCache = new Map();
const liveRoute = createLiveRoutePolicy();
const workerRateLimitUntil = new Map();

function workerAvailable(base, live) {
  return Boolean(base && liveRoute.available(base, live) && (workerRateLimitUntil.get(base) || 0) <= Date.now());
}

function noteWorkerRateLimit(base, err) {
  if (!base || err?.status !== 429) return;
  const waitMs = Math.min(45000, Math.max(15000, (Number(err.retryAfter) || 20) * 1000));
  workerRateLimitUntil.set(base, Date.now() + waitMs);
}

export function retryReaderRoute(url) {
  const base = (url || '').trim().replace(/\/+$/, '');
  liveRoute.succeeded(base);
  workerRateLimitUntil.delete(base);
}

globalThis.addEventListener?.('hanru-clear-cache', () => { translationCache.clear(); });
const MAX_TRANSLATION_CACHE = 2500;

function normalizeSourceForLang(text, sourceLang) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  if (sourceLang === 'kr' || /[\uAC00-\uD7AF]/.test(raw)) {
    return normalizeKoreanOcrText(raw);
  }
  return normalizeEnglishComicText(raw, sourceLang);
}

function resolveFreeSourceLang(text, sourceLang = 'auto') {
  const raw = String(sourceLang || '').toLowerCase();
  const mapped = LANG_PRESETS[raw]?.apiCode || raw;
  if (mapped && mapped !== 'auto' && mapped !== 'autodetect') return mapped;
  const s = String(text || '');
  if (/[\uAC00-\uD7AF]/.test(s)) return 'ko';
  if (/[\u3040-\u30FF]/.test(s)) return 'ja';
  if (/[\u4E00-\u9FFF]/.test(s)) return 'zh-CN';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';
  if (/[ăâđêôơưĂÂĐÊÔƠƯạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/.test(s)) return 'vi';
  if (/[¿¡ñÑ]/.test(s)) return 'es';
  if (/[ãõçÃÕÇ]/.test(s)) return 'pt';
  if (/[äöüßÄÖÜ]/.test(s)) return 'de';
  if (/[àâæéèêëîïôœùûüÿ]/i.test(s)) return 'fr';
  return 'en';
}

function deviceLangKey(text, sourceLang = 'auto') {
  const raw = String(sourceLang || '').toLowerCase();
  if (raw && raw !== 'auto') {
    if (raw === 'ja') return 'jp';
    if (raw === 'ko') return 'kr';
    if (raw === 'zh' || raw === 'zh-cn' || raw === 'zh-tw') return 'cn';
    return raw;
  }
  const s = String(text || '');
  if (/[\uAC00-\uD7AF]/.test(s)) return 'kr';
  if (/[\u3040-\u30FF]/.test(s)) return 'jp';
  if (/[\u4E00-\u9FFF]/.test(s)) return 'cn';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';
  return 'en';
}

function getCompactGlossary(glossary) {
  return (glossary || [])
    .filter((g) => g && g.source && g.target)
    .slice(0, 50)
    .map((g) => ({ source: String(g.source).trim(), target: String(g.target).trim() }));
}

// A reader-approved rendering takes precedence over stylistic substitutions.
function finishTranslation(raw, glossary, tone, isLlm, speakerGender, source, style) {
  const before = applyGlossary(raw, glossary);
  const after = polishThaiDialogue(before, tone, isLlm, speakerGender, source, style);
  if (before !== after && glossary?.some(g => g.target && before.includes(g.target) && !after.includes(g.target))) return before;
  return after;
}

function makeTranslationCacheKey(langKey, tone, compactGlossary, normalizedText, speakerGender, style) {
  const scopedGlossary = relevantTerms(compactGlossary, normalizedText);
  const glossarySig = scopedGlossary.map((g) => `${g.source}=${g.target}`).join(';');
  const revision = 'tx_v24';
  return `${revision}|${JSON.stringify(styleOptions(style))}|${langKey}|${tone}|${speakerGender || 'auto'}|${glossarySig}|${normalizedText}`;
}

function hasSourceScriptLeak(text, langKey = 'auto') {
  const s = String(text || '');
  if (!s) return false;
  return hasForeignSentence(s) || /[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/.test(s);
}

function needsThaiOutput(src) {
  const s = String(src || '').trim();
  if (!s) return false;
  if (/[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/.test(s)) return true;
  const letters = s.match(/[a-zA-Z\u00C0-\u024F\u1E00-\u1EFF]/g) || [];
  if (!letters.length) return false;
  if (/^(?:HP|MP|EXP|[A-Z]+[.\s-]*\d+)$/.test(s)) return false;
  return true;
}

function unwrapCachedTranslation(entry) {
  if (!entry) return '';
  if (typeof entry === 'string') return entry;
  if (typeof entry === 'object' && typeof entry.thai === 'string') return entry.thai;
  return '';
}

function rememberTranslation(key, value) {
  if (!key || !value) return;
  if (translationCache.size >= MAX_TRANSLATION_CACHE) {
    const oldestKey = translationCache.keys().next().value;
    if (oldestKey !== undefined) translationCache.delete(oldestKey);
  }
  translationCache.set(key, value);
}

function setTranslationCache(key, thai) {
  if (!key || !thai) return;
  rememberTranslation(key, thai);
  setTxCache(key, thai).catch(() => {});
}

function setTranslationCacheBatch(items) {
  const entries = [];
  for (const item of items) {
    if (!item?.key || !item?.thai) continue;
    rememberTranslation(item.key, item.thai);
    entries.push({ key: item.key, value: item.thai });
  }
  if (entries.length) setTxCacheBatch(entries).catch(() => {});
}

function computeImageHashKey(img, imgW, imgH, langKey, ocrEngine) {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  try {
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '';
    ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    let hasAlpha = false;
    let h = 2166136261;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 0) hasAlpha = true;
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      h ^= lum;
      h = Math.imul(h, 16777619);
    }
    if (!hasAlpha) return '';
    const cacheVersion = 'v12';
    return `ocr_${cacheVersion}_${ocrEngine}_${langKey}_${imgW}x${imgH}_${(h >>> 0).toString(16)}`;
  } catch {
    return '';
  } finally {
    c.width = 0;
    c.height = 0;
  }
}

function isSuspiciousKoreanNoise(text, conf = 0) {
  const compact = String(text || '').replace(/[\s.,!?'"~…·\-:;()¡¿]/g, '');
  const hangul = (compact.match(/[\uAC00-\uD7AF]/g) || []).length;
  const digits = (compact.match(/\d/g) || []).length;
  return digits >= 1 && hangul >= 1 && hangul <= 3 && compact.length <= 6 && conf < 85;
}

/** Validate and tighten a Tesseract bubble-crop result against its source region and artwork bounds. */
export function extractTesseractRegionHit(reg, data, imgW, imgH, upscale = 1, pad = 16) {
  const isOpenBox = (reg.priority ?? 2) >= 2;
  const regW = Math.max(1, reg.x1 - reg.x0);
  const regH = Math.max(1, reg.fullY1 - reg.fullY0);
  const regArea = regW * regH;
  const conf = Number(data?.confidence ?? 0);
  const minConf = isOpenBox ? 66 : (regArea > imgW * imgW * 0.18 ? 56 : 44);
  if (conf < minConf) return { hit: null, watermark: null };

  let cleaned = cleanAndValidateOcrText(data?.text || '');
  if (!cleaned) return { hit: null, watermark: null };

  const wmPos = { x0: reg.x0, y0: reg.fullY0, x1: reg.x1, y1: reg.fullY1, inBubble: !isOpenBox };
  if (isWatermarkText(cleaned, wmPos, imgW, imgH)) {
    return {
      hit: null,
      watermark: {
        xmin: reg.x0 * 1000 / imgW,
        xmax: reg.x1 * 1000 / imgW,
        ymin: reg.fullY0 * 1000 / imgH,
        ymax: reg.fullY1 * 1000 / imgH,
        text: cleaned
      }
    };
  }
  if (isOpenBox && isSuspiciousKoreanNoise(cleaned, conf)) {
    return { hit: null, watermark: null };
  }

  let outReg = reg;
  const hasLines = Array.isArray(data?.lines) && data.lines.length > 0;
  if (hasLines) {
    const safeScale = upscale > 0 ? upscale : 1;
    const minLineConf = isOpenBox ? 58 : 42;
    const validLines = [];
    for (const line of data.lines) {
      if (!line?.bbox || Number(line.confidence ?? 0) < minLineConf) continue;
      const lineText = cleanAndValidateOcrText(line.text || '');
      if (!lineText || isWatermarkText(line.text || '', wmPos, imgW, imgH)) continue;
      const lx0 = Math.max(reg.x0, Math.min(reg.x1 - 2, reg.x0 + (line.bbox.x0 - pad) / safeScale));
      const ly0 = Math.max(reg.fullY0, Math.min(reg.fullY1 - 2, reg.fullY0 + (line.bbox.y0 - pad) / safeScale));
      const lx1 = Math.max(lx0 + 2, Math.min(reg.x1, reg.x0 + (line.bbox.x1 - pad) / safeScale));
      const ly1 = Math.max(ly0 + 2, Math.min(reg.fullY1, reg.fullY0 + (line.bbox.y1 - pad) / safeScale));
      if ((lx1 - lx0) > imgW * 0.48 && (ly1 - ly0) > imgW * 0.26) continue;
      validLines.push({ x0: lx0, y0: ly0, x1: lx1, y1: ly1, text: lineText });
    }
    if (isOpenBox && !validLines.length) return { hit: null, watermark: null };

    if (validLines.length > 0) {
      const uX0 = Math.min(...validLines.map((l) => l.x0));
      const uY0 = Math.min(...validLines.map((l) => l.y0));
      const uX1 = Math.max(...validLines.map((l) => l.x1));
      const uY1 = Math.max(...validLines.map((l) => l.y1));
      const textArea = Math.max(1, (uX1 - uX0) * (uY1 - uY0));
      const avgLineH = validLines.reduce((s, l) => s + (l.y1 - l.y0), 0) / validLines.length;
      const joinedText = cleanAndValidateOcrText(validLines.map((l) => l.text).join(' '));
      if (!joinedText || isWatermarkText(joinedText, wmPos, imgW, imgH)) {
        return { hit: null, watermark: null };
      }
      cleaned = joinedText;
      if (isOpenBox && isSuspiciousKoreanNoise(cleaned, conf)) {
        return { hit: null, watermark: null };
      }
      if (isOpenBox && regArea > imgW * imgW * 0.12 && (textArea / regArea < 0.06 || cleaned.replace(/\s+/g, '').length <= 3)) {
        return { hit: null, watermark: null };
      }
      const eraseLines = validLines.map(({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 }));
      if (isOpenBox || regArea > textArea * 4.2 || (regW > imgW * 0.62 && regH > imgW * 0.55 && regArea > textArea * 2.2)) {
        const px = Math.max(12, Math.round(avgLineH * 0.35));
        const py = Math.max(10, Math.round(avgLineH * 0.30));
        outReg = {
          ...reg,
          x0: Math.max(reg.x0, Math.round(uX0 - px)),
          fullY0: Math.max(reg.fullY0, Math.round(uY0 - py)),
          x1: Math.min(reg.x1, Math.round(uX1 + px)),
          fullY1: Math.min(reg.fullY1, Math.round(uY1 + py)),
          ...(isOpenBox ? { shape: (reg.bgColor === '#ffffff' || reg.bgColor === '#111111') ? reg.shape : 'seamless' } : {}),
          eraseLines
        };
      } else {
        outReg = { ...reg, eraseLines };
      }
    }
  } else if (isOpenBox && ((regW > imgW * 0.68 && regH > imgW * 0.48) || regArea > imgW * imgW * 0.28)) {
    return { hit: null, watermark: null };
  }

  return { hit: { reg: outReg, confidence: conf / 100, text: cleaned, thai: '' }, watermark: null };
}

/**
 * Translate a single text string (fallback when batch split mismatches).
 */
// Older Worker deployments accept context lines but do not have a dedicated memory field.
function workerMemory(meta, sourceLang, tone) {
  const guide = languageGuide(sourceLang, meta.speakerGender, meta.style);
  const fullProfile = styleProfile(tone, meta.style);
  const baseProfile = fullProfile.split('\n').slice(0, 3).join('\n');
  const spoken = sourceLang === 'kr' || sourceLang === 'ko'
    ? 'Korean dialogue: use concise spoken Thai. Resolve omitted subjects from context or leave them implicit. Distinguish -(으)ㄹ까 봐 (กลัวว่า / เผื่อว่า) from -아야 하다 (ต้อง). Keep negation, the speaker’s hesitations and politeness. Avoid literal passive chains.'
    : '';
  return [baseProfile, spoken, guide, meta.memory].filter(Boolean).join('\n').slice(0, 3000);
}

function workerContext(lines, memory, limit = 8) {
  const maxLines = Math.min(16, Math.max(8, limit));
  const recent = Array.isArray(lines) ? lines.slice(-maxLines) : [];
  if (!memory) return recent;
  const notes = memory.slice(0, 240).match(/[\s\S]{1,120}/gu) || [];
  return [...notes.map(note => 'Story reference: ' + note), ...recent.slice(Math.max(0, recent.length - Math.max(1, maxLines - notes.length)))];
}

async function translateWithMyMemory(text, sourceLang, signal) {
  const sl = resolveFreeSourceLang(text, sourceLang);
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 500))}&langpair=${encodeURIComponent(sl)}|th`;
  const json = await fetchJsonWithTimeout(url, { signal }, 6000);
  const status = Number(json?.responseStatus || 0);
  if (status === 429) throw Object.assign(new Error('HTTP 429'), { status: 429 });
  const raw = String(json?.responseData?.translatedText || '').trim();
  if ((status && status !== 200) || !raw || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(raw)) {
    return '';
  }
  return raw;
}

async function translateSingleDirectFree(rawText, normalized, sourceLang, tone, glossary, meta = {}, cacheKey = '') {
  const preGlossary = applyGlossary(normalized, glossary);
  const gtxGlossaryText = applyGlossary(normalized, glossary, { preserveKoreanParticles: true });
  const speakerGender = meta?.speakerGender || 'auto';
  const langCode = (LANG_PRESETS[sourceLang] || LANG_PRESETS.auto).apiCode;
  const gtxSl = langCode === 'autodetect' ? 'auto' : langCode;

  let attempted = 0;
  let allFailedWith429 = true;
  let last429 = null;

  const commit = (rawThai) => {
    const out = finishTranslation(rawThai, glossary, tone, false, speakerGender, rawText, meta.style);
    if (meta.fallback) meta.fallback.used = true;
    if (cacheKey && isValidTranslatedBubble({ original: rawText, thai: out })) {
      setTranslationCache(cacheKey, out);
    }
    return out;
  };

  // Layer 3a: Direct GTX single
  if (meta.skipGtx) {
    attempted++;
    last429 = meta.gtx429Error || Object.assign(new Error('HTTP 429'), { status: 429 });
  } else {
    attempted++;
    try {
      const gtxInput = preApplyTerms(gtxGlossaryText.slice(0, 800), genreTerms(tone, meta.style, normalized, glossary));
      const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(gtxSl)}&tl=th&dt=t&q=${encodeURIComponent(gtxInput)}`;
      const json = await fetchJsonWithTimeout(gtxUrl, { signal: meta.signal }, 6000);
      if (Array.isArray(json?.[0])) {
        let translated = json[0].map((seg) => seg?.[0] || '').join('').trim();
        // A multilingual provider response can contain an untranslated sentence.
        // Retry only those fragments once, keeping the rest of the translation.
        if (hasForeignSentence(translated) && !meta.repairLeak) {
          const segments = translated.split(/(?<=[!?.。！？])\s+/u);
          const foreign = segments.filter(hasForeignSentence);
          if (foreign.length && foreign.length <= 2 && foreign.every(part => !/[ก-๙]/u.test(part))) {
            for (const part of foreign) {
              const fix = await translateSingleClient(part, 'auto', tone, glossary, '', [], { ...meta, repairLeak: true });
              if (isValidTranslatedBubble({ original: part, thai: fix })) translated = translated.replace(part, () => fix);
            }
          }
        }
        if (isValidTranslatedBubble({ original: normalized, thai: translated })) {
          return commit(translated);
        }
      }
      allFailedWith429 = false;
    } catch (err) {
      if (meta.signal?.aborted) throw err;
      if (err.code === 'NETWORK_UNAVAILABLE' && !translationOnline()) throw err;
      if (err.status === 429) last429 = err;
      else allFailedWith429 = false;
    }
  }

  // Layer 3b: Free MyMemory
  attempted++;
  try {
    const mmThai = await translateWithMyMemory(normalized, sourceLang, meta.signal);
    if (isValidTranslatedBubble({ original: normalized, thai: mmThai })) {
      return commit(mmThai);
    }
    allFailedWith429 = false;
  } catch (err) {
    if (meta.signal?.aborted) throw err;
    if (err.code === 'NETWORK_UNAVAILABLE' && !translationOnline()) throw err;
    if (err.status === 429) last429 = err;
    else allFailedWith429 = false;
  }

  // Layer 3c: On-device Browser Translator API (only when already 'available')
  const localLang = deviceLangKey(normalized, sourceLang);
  const pair = await devicePair(localLang);
  if (pair) {
    attempted++;
    try {
      const localThai = await deviceTranslation(normalized, localLang);
      if (isValidTranslatedBubble({ original: normalized, thai: localThai })) {
        return commit(localThai);
      }
      allFailedWith429 = false;
    } catch {
      allFailedWith429 = false;
    }
  }

  if (attempted > 0 && last429 && allFailedWith429) throw last429;
  return preGlossary;
}

export async function translateSingleClient(text, sourceLang, tone, glossary, cloudBase = '', prevContext = [], meta = {}) {
  const normalized = normalizeSourceForLang(text, sourceLang);
  const preGlossary = applyGlossary(normalized, glossary);
  const gtxGlossaryText = applyGlossary(normalized, glossary, { preserveKoreanParticles: true });
  const slangHit = lookupSlang(preGlossary) || lookupSlang(normalized);
  if (slangHit && (!meta.force || !cloudBase || !translationOnline())) {
    if (meta.fallback) meta.fallback.used = true;
    return applyGlossary(slangHit, glossary);
  }
  if (!translationOnline()) return preGlossary;

  const compactGlossary = getCompactGlossary(glossary);
  const speakerGender = meta?.speakerGender || 'auto';
  const ctxLimit = contextSize(tone, meta.style?.blend);
  const cacheKey = makeTranslationCacheKey(sourceLang || 'auto', tone, compactGlossary, normalized, speakerGender, meta.style);
  if (!meta.force && translationCache.has(cacheKey)) {
    const cached = unwrapCachedTranslation(translationCache.get(cacheKey));
    if (isValidTranslatedBubble({ original: normalized, thai: cached })) {
      cacheHit();
      return cached;
    }
  }
  const persisted = !meta.force ? unwrapCachedTranslation(await getTxCache(cacheKey)) : '';
  if (persisted && isValidTranslatedBubble({ original: normalized, thai: persisted })) {
    rememberTranslation(cacheKey, persisted);
    cacheHit();
    return persisted;
  }

  const langCode = (LANG_PRESETS[sourceLang] || LANG_PRESETS.auto).apiCode;
  const gtxSl = langCode === 'autodetect' ? 'auto' : langCode;

  // Layer 1: Configured free Worker route
  if (workerAvailable(cloudBase, meta.liveRead)) {
    try {
      const json = await fetchJsonWithTimeout(cloudBase + '/translate', {
        method: 'POST', signal: meta.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [preApplyTerms(gtxGlossaryText.slice(0, 800), genreTerms(tone, meta.style, normalized, glossary))],
          webPageText: true, sl: gtxSl,
          tl: 'th',
          tone, style: styleOptions(meta.style),
          speakerGender,
          glossary: compactGlossary,
          seriesTitle: (meta?.seriesTitle || '').slice(0, 140),
          chapterTitle: (meta?.chapterTitle || '').slice(0, 140),
          memory: workerMemory(meta, sourceLang, tone),
          prevContext: workerContext(prevContext, meta.memory, ctxLimit)
        })
      }, liveRoute.timeout(meta.liveRead));
      const cand = Array.isArray(json?.translations) ? json.translations[0] : json?.translated;
      if (typeof cand === 'string' && /[\u0E00-\u0E7F]/.test(cand) && !hasSourceScriptLeak(cand, sourceLang)) {
        const out = finishTranslation(cand, glossary, tone, false, speakerGender, normalized, meta.style);
        liveRoute.succeeded(cloudBase);
        workerRateLimitUntil.delete(cloudBase);
        if (json?.fallback && meta.fallback) meta.fallback.used = true;
        if (isValidTranslatedBubble({ original: normalized, thai: out }) &&
            !neutralForRepeat(normalized,out,sourceLang,meta.autoLang)) {
          setTranslationCache(cacheKey, out);
        }
        return out;
      }
    } catch (err) {
      if (meta.signal?.aborted) throw err;
      if (err.status === 429) noteWorkerRateLimit(cloudBase, err);
      else liveRoute.failed(cloudBase, err, meta.liveRead);
    }
  }

  return translateSingleDirectFree(text, normalized, sourceLang, tone, glossary, meta, cacheKey);
}

/**
 * MangaX Whole-Page Contextual Batch Translator:
 * Deduplicates within-page phrases, uses durable phrase cache, tries configured free Worker,
 * then fails over seamlessly to batched direct GTX -> per-item GTX -> MyMemory -> Browser Translator.
 */
async function translateBatchClient(texts, sourceLang, tone, glossary, cloudBase = '', prevContext = [], meta = {}) {
  const results = new Array(texts.length).fill('');
  const pendingIndices = [];
  const pendingTexts = [];
  const pendingNormalized = [];
  const pendingCacheKeys = [];
  const pendingByKey = new Map();
  const compactGlossary = getCompactGlossary(glossary);
  const speakerGender = meta?.speakerGender || 'auto';
  const ctxLimit = contextSize(tone, meta.style?.blend);

  meta.prepareNext?.();
  const scene = meta.scene || texts.map(original => ({ original }));
  const position = i => meta.positions?.[i] ?? i;
  const lookups = [];
  const contextFor = (first, last) => {
    const start = position(first), end = position(last);
    const context = nearbyContext(scene, start, end, prevContext, meta.voices || [], ctxLimit);
    const cues = scene.slice(start, end + 1).filter(b => b.speaker || b.role && b.role !== 'auto' || b.shape === 'transparent');
    if (cues.length) context.push('Scene cues: ' + cues.map(sceneLine).join(' / ').slice(0, 125));
    return context.slice(-ctxLimit);
  };
  for (let i = 0; i < texts.length; i++) {
    const normalized = normalizeSourceForLang(texts[i], sourceLang);
    const preGlossary = applyGlossary(normalized, glossary);
    const gtxGlossaryText = applyGlossary(normalized, glossary, { preserveKoreanParticles: true });
    const exact = exactTerm(glossary, normalized);
    if (exact && /[ก-๙]/.test(exact.target)) {
      results[i] = exact.target;
      continue;
    }
    const sfx = soundEffect(normalized) || (scene[position(i)]?.role === 'sfx' && koreanEffect(normalized));
    if (sfx) {
      const line = scene[position(i)];
      if (line && (!line.role || line.role === 'auto')) line.role = 'sfx';
      const cue = scene.slice(Math.max(0, position(i) - 2), position(i) + 3).map(b => b.original).join(' ');
      results[i] = /^(?:ドン|쿵|轰)[ッ!！…]*$/u.test(normalized) && /爆発|폭발|爆炸|explosion/i.test(cue) ? 'ตูม!' : sfx;
      continue;
    }
    const slangHit = lookupSlang(preGlossary) || lookupSlang(normalized);
    if (slangHit && (!meta.force || !cloudBase || !translationOnline())) {
      meta.fallback.used = true;
      meta.fallbackSet?.add(i);
      results[i] = applyGlossary(slangHit, glossary);
      continue;
    }
    const cacheKey = makeTranslationCacheKey(sourceLang || 'auto', tone, compactGlossary, normalized, speakerGender, meta.style);
    if (!meta.force && translationCache.has(cacheKey)) {
      const cached = unwrapCachedTranslation(translationCache.get(cacheKey));
      if (isValidTranslatedBubble({ original: normalized, thai: cached })) {
        cacheHit();
        results[i] = cached;
        continue;
      }
    }
    lookups.push({ i, cacheKey, normalized, preGlossary, gtxGlossaryText });
  }
  const hits = meta.force ? [] : await getCachedLines(lookups.map(item => item.cacheKey));
  for (const [offset, { i, cacheKey, normalized, preGlossary, gtxGlossaryText }] of lookups.entries()) {
    const persisted = unwrapCachedTranslation(hits[offset]);
    if (isValidTranslatedBubble({ original: normalized, thai: persisted })) {
      rememberTranslation(cacheKey, persisted);
      cacheHit();
      results[i] = persisted;
      continue;
    }
    if (!translationOnline()) {
      results[i] = preGlossary;
      continue;
    }
    if (pendingByKey.has(cacheKey)) {
      pendingByKey.get(cacheKey).push(i);
    } else {
      pendingByKey.set(cacheKey, [i]);
      pendingIndices.push(i);
      pendingTexts.push(gtxGlossaryText);
      pendingNormalized.push(normalized);
      pendingCacheKeys.push(cacheKey);
    }
  }

  const assignPending = (entryIdx, value, { fallback = false, repeat = value } = {}) => {
    const repIdx = pendingIndices[entryIdx];
    const indices = pendingByKey.get(pendingCacheKeys[entryIdx]) || [repIdx];
    for (const idx of indices) {
      results[idx] = idx===repIdx ? value : repeat;
      if (fallback) meta.fallbackSet?.add(idx);
      if (idx !== repIdx && value && value !== '__WM_SKIP__') cacheHit();
    }
  };

  await meta.checkpoint?.(results);
  if (!pendingTexts.length) return results;

  const langCode = (LANG_PRESETS[sourceLang] || LANG_PRESETS.auto).apiCode;
  const gtxSl = langCode === 'autodetect' ? 'auto' : langCode;
  const thaiText = (text) => typeof text === 'string' && /[\u0E00-\u0E7F]/.test(text);
  const cleanThaiText = (text) => thaiText(text) && !hasSourceScriptLeak(text, sourceLang);
  const parse = (text, length) => {
    if (typeof text !== 'string') return null;
    const parts = text.split(/\[\[\[\s*B\s*\]\]\]/i).map((part) => part.trim());
    return parts.length === length && parts.every(cleanThaiText) ? parts : null;
  };

  // Layer 1: Try configured free Worker batch route
  const remainingAfterAi = [];
  if (workerAvailable(cloudBase, meta.liveRead)) {
    const aiGroups = splitTranslationBatches(pendingTexts, meta.liveRead && !meta.economy ? 8 : 20, meta.liveRead && !meta.economy ? 1400 : 3200, 3400);
    await mapLimited(aiGroups, meta.economy ? 1 : 2, async (group) => {
      if (!workerAvailable(cloudBase, meta.liveRead)) { remainingAfterAi.push(...group); return; }
      let parts = null;
      let workerFallback = false;
      try {
        const result = await fetchJsonWithTimeout(cloudBase + '/translate', {
          method: 'POST', signal: meta.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: group.map(g => preApplyTerms(g.text, genreTerms(tone, meta.style, texts[pendingIndices[g.index]], glossary))),
            webPageText: true, sl: gtxSl,
            tl: 'th',
            tone, style: styleOptions(meta.style),
            speakerGender,
            glossary: compactGlossary,
            seriesTitle: (meta?.seriesTitle || '').slice(0, 140),
            chapterTitle: (meta?.chapterTitle || '').slice(0, 140),
            memory: workerMemory(meta, sourceLang, tone),
            prevContext: workerContext(contextFor(pendingIndices[group[0].index], pendingIndices[group[group.length - 1].index]), meta.memory, ctxLimit)
          })
        }, liveRoute.timeout(meta.liveRead));
        workerFallback = Boolean(result?.fallback);
        if (Array.isArray(result?.translations) && result.translations.length === group.length) {
          parts = result.translations;
        } else if (typeof result?.translated === 'string') {
          parts = parse(result.translated, group.length);
        }
      } catch (err) {
        if (meta.signal?.aborted) throw err;
        if (err.status === 429) noteWorkerRateLimit(cloudBase, err);
        else liveRoute.failed(cloudBase, err, meta.liveRead);
      }
      if (parts) {
        const cacheBatch = [];
        let accepted = 0;
        group.forEach((entry, i) => {
          const origIdx = pendingIndices[entry.index];
          const rawPart = String(parts[i] ?? '').trim();
          const validPart = Boolean(rawPart)
            && !hasSourceScriptLeak(rawPart, sourceLang)
            && (needsThaiOutput(entry.text) ? thaiText(rawPart) : true);
          if (!validPart) {
            remainingAfterAi.push(entry);
            return;
          }
          accepted++;
          const polished = finishTranslation(rawPart, glossary, tone, false, speakerGender, texts[origIdx], meta.style);
          const repeat=neutralForRepeat(texts[origIdx],polished,sourceLang,meta.autoLang);
          assignPending(entry.index, polished, { fallback: workerFallback, repeat });
          if (!repeat && isValidTranslatedBubble({ original: texts[origIdx], thai: polished })) {
            cacheBatch.push({ key: pendingCacheKeys[entry.index], thai: polished });
          }
        });
        if (accepted > 0) {
          liveRoute.succeeded(cloudBase);
          workerRateLimitUntil.delete(cloudBase);
          if (workerFallback && meta.fallback) meta.fallback.used = true;
          if (cacheBatch.length) setTranslationCacheBatch(cacheBatch);
          await meta.checkpoint?.(results);
        }
      } else {
        remainingAfterAi.push(...group);
      }
    });
    remainingAfterAi.sort((a, b) => a.index - b.index);
  } else {
    pendingTexts.forEach((text, index) => remainingAfterAi.push({ index, text }));
  }

  if (!remainingAfterAi.length) return results;

  meta.fallback.used = true;
  // Layer 2: Direct client Google GTX batched fallback (concurrency 3)
  const fallback = [];
  const remTexts = remainingAfterAi.map((g) => g.text);
  await mapLimited(splitTranslationBatches(remTexts, 12, 1800, 3000), meta.economy ? 1 : 3, async (group) => {
    if (group.length === 1) {
      fallback.push({ item: remainingAfterAi[group[0].index], batch429: false, batch429Err: null });
      return;
    }
    const origItems = group.map((g) => remainingAfterAi[g.index]);
    const sourceLines = origItems.map(item => texts[pendingIndices[item.index]]);
    const sendLines = origItems.map((item) => preApplyTerms(item.text, genreTerms(tone, meta.style, texts[pendingIndices[item.index]], glossary)));
    const marker = stableBatchMarker([...sourceLines, ...sendLines]);
    const joined = sendLines.join('\n' + marker + '\n');
    let parts = null;
    let batch429 = false;
    let batch429Err = null;
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(gtxSl)}&tl=th&dt=t&q=${encodeURIComponent(joined)}`;
      const json = await fetchJsonWithTimeout(url, { signal: meta.signal }, 6000);
      if (Array.isArray(json?.[0])) {
        parts = parseStableBatch(json[0].map((seg) => seg?.[0] || '').join(''), marker, sourceLines);
      }
    } catch (err) {
      if (meta.signal?.aborted) throw err;
      if (err.code === 'NETWORK_UNAVAILABLE' && !translationOnline()) throw err;
      if (err.status === 429) {
        batch429 = true;
        batch429Err = err;
      }
    }
    if (!parts) {
      for (const item of origItems) fallback.push({ item, batch429, batch429Err });
      return;
    }
    const cacheBatch = [];
    origItems.forEach(({ index }, i) => {
      const origIdx = pendingIndices[index];
      const polished = finishTranslation(parts[i], glossary, tone, false, speakerGender, texts[origIdx], meta.style);
      assignPending(index, polished, { fallback: true });
      if (isValidTranslatedBubble({ original: texts[origIdx], thai: polished })) {
        cacheBatch.push({ key: pendingCacheKeys[index], thai: polished });
      }
    });
    if (cacheBatch.length) setTranslationCacheBatch(cacheBatch);
    await meta.checkpoint?.(results);
  });

  // Layer 3: Per-item multi-provider failover (GTX single -> MyMemory -> Browser Translator API)
  const fallbackRequests = new Map();
  await mapLimited(fallback, meta.economy ? 1 : 2, async ({ item, batch429, batch429Err }) => {
    const origIdx = pendingIndices[item.index];
    const srcText = texts[origIdx];
    const normText = pendingNormalized[item.index];
    const cacheKey = pendingCacheKeys[item.index];
    if (!fallbackRequests.has(srcText)) {
      const itemMeta = batch429 ? { ...meta, skipGtx: true, gtx429Error: batch429Err } : meta;
      fallbackRequests.set(srcText, translateSingleDirectFree(srcText, normText, sourceLang, tone, glossary, itemMeta, cacheKey));
    }
    const value = await fallbackRequests.get(srcText);
    assignPending(item.index, value, { fallback: true });
    await meta.checkpoint?.(results);
  });

  return results;
}

/**
 * Translate a manga/webtoon page using On-Device Neural OCR (PaddleOCR ONNX) + Whole-Page Contextual Thai.
 */
let ocrChain = Promise.resolve();

// One Paddle worker handles both foreground and speculative scans. Never let a
// second call replace its message handler. Only reuse work for the same image.
let scanQueue = Promise.resolve();
const prepared = new WeakMap();

// Start model setup during the actual image fetch/decoding (especially useful
// when iOS has reclaimed the worker after backgrounding the reader).
export function warmReaderOcr({sourceLang, sourceUrl, titleHint, workerUrl, signal, onProgress} = {}) {
  if (!ocrDispatch.warmOcrWorker || signal?.aborted) return Promise.resolve(false);
  const langKey = inferLangFromUrl(sourceUrl, sourceLang, titleHint);
  const work = scanQueue.then(() => signal?.aborted ? false : ocrDispatch.warmOcrWorker({
    langKey, workerUrl:(workerUrl || '').trim().replace(/\/+$/, ''), signal, onProgress
  }));
  scanQueue = work.catch(() => {});
  return work.catch(() => false);
}

function scanInOrder(img, options) {
  const work = scanQueue.then(() => options.shouldRun && !options.shouldRun() ? null : scanPage(img, options));
  scanQueue = work.catch(() => {});
  return work;
}

async function prepareNextImage(nextImage, langKey, workerUrl, mode, signal, freshRun) {
  const img = await nextImage();
  if (!img || signal?.aborted) return;
  const prior = prepared.get(img);
  if (prior && prior.freshRun === freshRun && prior.langKey === langKey &&
      prior.workerUrl === workerUrl && prior.mode === mode) return;
  const key = computeImageHashKey(img, img.naturalWidth, img.naturalHeight, langKey, 'paddle-' + mode);
  const work = (async () => {
    const cached = !freshRun && key && await getOcrCache(key);
    if (cached?.regions?.length || cached?.watermarks?.length) return cached;
    const scanned = await scanInOrder(img,{langKey,workerUrl,mode,shouldRun:()=>!signal?.aborted});
    if (key && scanned && (scanned.regions?.length || scanned.watermarks?.length)) {
      setOcrCache(key, { regions: scanned.regions, watermarks: scanned.watermarks }).catch(() => {});
    }
    return scanned;
  })();
  const entry = {langKey, workerUrl, mode, freshRun, work};
  prepared.set(img, entry);
  // A late failure must not evict work from a newer restart.
  const scanned = await work.catch(() => null);
  if (!scanned && prepared.get(img) === entry) prepared.delete(img);
}
export function translatePageOffline(srcOrBlob, options = {}) {
  // Keep normal page work serialized. An expired attempt must not hold later retries in this lane.
  const signal = options.signal;
  const run = ocrChain.then(async () => {
    if (!signal) return translatePageOfflineInner(srcOrBlob, options);
    const timeout = () => Object.assign(new Error('ตัวอ่านภาพไม่ตอบสนอง'), {code:'TIMEOUT'});
    if (signal.aborted) throw timeout();
    let onAbort;
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(timeout());
      signal.addEventListener('abort', onAbort, {once:true});
    });
    const onProgress = msg => {
      if (signal.aborted) throw timeout();
      options.onProgress?.(msg);
    };
    try {
      return await Promise.race([aborted, translatePageOfflineInner(srcOrBlob, {...options, onProgress})]);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  });
  ocrChain = run.catch(() => {});
  return run;
}

async function translatePageOfflineInner(srcOrBlob, options = {}) {
  const {
    sourceLang = 'auto',
    sourceUrl = '',
    titleHint = '',
    seriesTitle = '',
    chapterTitle = '',
    tone = 'natural',
    speakerGender = 'auto',
    glossary = [],
    prevContext = [],
    workerUrl = '',
    ocrEngine = 'paddle',
    force = false,
    resume = null,
    onProgress = null
  } = options;

  const mode = options.mode || 'balanced';
  const meta = {
    mode, liveRead:Boolean(options.liveRead), signal:options.signal, style: styleOptions(options.style), autoLang: !sourceLang || sourceLang === 'auto',
    fallback: {used:false},
    memory: options.memory || '',
    previousTurn: options.previousTurn,
    economy: options.economy,
    force, onCheckpoint: options.onCheckpoint, voices: options.voices || [], rtl: options.readingMode === 'manga_rtl',
    seriesTitle: (seriesTitle || titleHint || '').trim(),
    chapterTitle: (chapterTitle || '').trim(),
    speakerGender: speakerGender || 'auto'
  };

  const img = options.decodedImage || await loadImageElement(srcOrBlob);
  if (!options.reuseText) meta.dialogueImage = img;
  if (mode !== 'fast') meta.panelImage = meta.dialogueImage;
  const imgW = img.naturalWidth;
  const imgH = img.naturalHeight;

  const langKey = inferLangFromUrl(sourceUrl, sourceLang, titleHint);
  const cloudBase = (workerUrl || '').trim().replace(/\/+$/, '');
  // Force still bypasses all old OCR and Thai results. Only a scan started
  // during this exact restart, on this decoded image, is eligible for reuse.
  const freshRun = force && !options.detailedScan ? options.freshRun : undefined;
  const pipeline = (!force || freshRun) && !options.allowFallbackOcr && ocrEngine === 'paddle';
  if (pipeline && options.nextImage && !meta.economy) {
    meta.prepareNext = () => prepareNextImage(options.nextImage, langKey, cloudBase, mode,options.signal,freshRun).catch(() => {});
  }
  const version = JSON.stringify([langKey, tone, meta.speakerGender, ...(meta.memory ? [meta.memory] : []), meta.voices, cloudBase, ocrEngine, glossary.map(({ source, target }) => [source, target])]);
  // Speaker examples and nearby dialogue can change as later pages finish.
  // They must not invalidate the remaining boxes on this same image.
  let samePageDraft = resume?.missing?.length && Array.isArray(resume.ready) && !resume.nextSlice
    && resume.version !== 'gemini-regions-v1';
  let prior = null;
  try { prior = JSON.parse(resume?.version || 'null'); } catch {}
  if (samePageDraft && Array.isArray(prior) && prior[0] !== langKey) samePageDraft = false;
  const profile = JSON.stringify([langKey,tone,meta.style,meta.speakerGender]);
  const changed = resume?.profile ? resume.profile !== profile :
    Array.isArray(prior) ? prior[1] !== tone || prior[2] !== meta.speakerGender : Boolean(resume?.version && resume.version !== 'github_cloud');
  meta.profile = profile;
  if ((resume?.version === version || resume?.version === 'github_cloud' || samePageDraft) && Array.isArray(resume.missing)) {
    meta.force = true;
    if (resume.missing.length) meta.mode = 'balanced';
    const redo = changed && !options.reuseText ? resume.ready.filter(b=>!b.manual && !(b.manual == null && b.previousThai) && b.original) : [];
    return finishThaiBubbles([...resume.missing,...redo.map(b=>({...b,thai:''}))], resume.ready.filter(b=>!redo.includes(b)), {
      imgW,
      imgH,
      langKey,
      tone,
      glossary,
      cloudBase,
      prevContext,
      meta,
      version,
      watermarks: Array.isArray(resume.watermarks) ? resume.watermarks : [],
      onProgress
    });
  }

  const imageHashKey = computeImageHashKey(img, imgW, imgH, langKey, ocrEngine + '-' + mode);
  const ahead = prepared.get(img);
  prepared.delete(img);
  const reuse = pipeline && ahead?.freshRun === freshRun
    && ahead?.langKey === langKey && ahead.workerUrl === cloudBase && ahead.mode === mode;
  if (!reuse && !force && !options.allowFallbackOcr && imageHashKey) {
    const cachedOcr = await getOcrCache(imageHashKey);
    const cachedRegions = Array.isArray(cachedOcr) ? cachedOcr : cachedOcr?.regions;
    const cachedWatermarks = Array.isArray(cachedOcr?.watermarks) ? cachedOcr.watermarks : [];
    // Old watermark-only entries do not tell us if story text was unreadable.
    if (Array.isArray(cachedRegions) && cachedRegions.length) {
      return finishThaiBubbles(
        cachedRegions.map((r, i) => ({ ...r, id: r.id || `px_${i}`, thai: '' })),
        [],
        { imgW, imgH, langKey, tone, glossary, cloudBase, prevContext, meta, version, watermarks: cachedWatermarks, onProgress }
      );
    }
  }

  // Primary Engine: On-Device Neural OCR (PaddleOCR ONNX, zero Cloudflare vision quota!)
  let paddleFailed = false;
  if (ocrEngine !== 'tesseract' && !options.allowFallbackOcr) {
    try {
      if (reuse) onProgress?.('กำลังอ่านข้อความที่เตรียมไว้...');
      const scanned = reuse && await ahead.work.catch(() => null);
      let activeLangKey = langKey;
      let paddleRes;
      try {
        paddleRes = scanned || await scanInOrder(img, {
          langKey: activeLangKey, workerUrl: cloudBase, mode: options.detailedScan ? 'quality' : mode,
          detailedScan: options.detailedScan, rtl: meta.rtl, onProgress
        });
      } catch (scanErr) {
        if (meta.autoLang && activeLangKey === 'en' && scanErr?.detectedText && !options.signal?.aborted) {
          const retryLang = scanErr.hasVerticalBoxes ? 'jp' : 'kr';
          onProgress?.(`ตรวจพบอักษรต่างภาษา กำลังลองอ่านแบบ ${retryLang.toUpperCase()}...`);
          activeLangKey = retryLang;
          paddleRes = await scanInOrder(img, {
            langKey: retryLang, workerUrl: cloudBase, mode: options.detailedScan ? 'quality' : mode,
            detailedScan: options.detailedScan, rtl: retryLang === 'jp' || meta.rtl, onProgress
          });
        } else {
          throw scanErr;
        }
      }
      if (meta.autoLang && activeLangKey === 'en' && paddleRes?.detectedText &&
          ((!paddleRes.regions?.length) || (Number(paddleRes.avgConf || 0) > 0 && Number(paddleRes.avgConf) < 0.55))) {
        const retryLang = paddleRes.hasVerticalBoxes ? 'jp' : 'kr';
        const alt = await scanInOrder(img, {
          langKey: retryLang, workerUrl: cloudBase, mode: options.detailedScan ? 'quality' : mode,
          detailedScan: options.detailedScan, rtl: retryLang === 'jp' || meta.rtl, onProgress
        }).catch(() => null);
        if (alt && (alt.regions?.length || 0) > 0 &&
            (!paddleRes.regions?.length || Number(alt.avgConf || 0) > Number(paddleRes.avgConf || 0) + 0.08)) {
          activeLangKey = retryLang;
          paddleRes = alt;
        }
      }
      const regions = (paddleRes?.regions || []).filter((r) => !isEmptyOcrText(r.original));
      const watermarks = Array.isArray(paddleRes?.watermarks) ? paddleRes.watermarks : [];
      if (imageHashKey && (regions.length || watermarks.length)) {
        setOcrCache(imageHashKey, { regions, watermarks }).catch(() => {});
      }
      if (!regions.length) {
        return { bubbles: [], watermarks, width: imgW, height: imgH,
          noStoryText: paddleRes?.regions?.length === 0 };
      }
      return finishThaiBubbles(
        regions.map((r) => ({ ...r, thai: '' })),
        [],
        { imgW, imgH, langKey: activeLangKey, tone, glossary, cloudBase, prevContext, meta, version, watermarks, onProgress }
      );
    } catch (err) {
      if (err.status || ['NETWORK_UNAVAILABLE','TIMEOUT'].includes(err.code)) throw err;
      paddleFailed = true;
      console.warn('PaddleOCR error:', err?.message || err);
      if (!options.allowFallbackOcr && (err?.code === 'OCR_RETRYABLE' || (typeof navigator !== 'undefined' && translationOnline()))) {
        throw Object.assign(new Error(err?.message || 'ตัวอ่าน Neural OCR ขัดข้องชั่วคราว กำลังรีเช็คใหม่'), { code: 'OCR_RETRYABLE' });
      }
      onProgress?.('สลับไปตัวอ่านสำรองบนเครื่อง...');
    }
  }

  // Fallback Engine: Contour Bubble Detection + Local Tesseract.js (never burns cloud vision quota)
  const tessLang = (LANG_PRESETS[langKey] || LANG_PRESETS.en).tesseract;
  const isTall = imgH > 1800 && imgH / imgW > 2.2;
  const slices = [];
  if (!isTall) {
    slices.push({ y: 0, h: imgH });
  } else {
    const probeW = 160;
    const probeH = Math.max(1, Math.min(4000, Math.round(imgH * (probeW / imgW))));
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = probeW;
    probeCanvas.height = probeH;
    const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
    probeCtx.drawImage(img, 0, 0, imgW, imgH, 0, 0, probeW, probeH);
    const probeData = probeCtx.getImageData(0, 0, probeW, probeH).data;
    probeCanvas.width = 0;
    probeCanvas.height = 0;

    const rowRange = new Uint8Array(probeH);
    for (let py = 0; py < probeH; py++) {
      let minL = 255, maxL = 0;
      const rowOffset = py * probeW * 4;
      for (let px = 0; px < probeW; px++) {
        const idx = rowOffset + px * 4;
        const lum = (probeData[idx] * 77 + probeData[idx + 1] * 150 + probeData[idx + 2] * 29) >> 8;
        if (lum < minL) minL = lum;
        if (lum > maxL) maxL = lum;
      }
      rowRange[py] = Math.min(255, maxL - minL);
    }

    const findCleanCutY = (targetY, minY, maxY) => {
      for (let offset = 0; offset <= 280; offset += 2) {
        const candidates = offset === 0 ? [targetY] : [targetY - offset, targetY + offset];
        for (const cy of candidates) {
          if (cy < minY || cy > maxY) continue;
          const py = Math.min(probeH - 1, Math.max(0, Math.floor((cy / imgH) * probeH)));
          if (rowRange[py] <= 18) return Math.round(cy);
        }
      }
      return null;
    };

    const sliceH = Math.min(1800, Math.round(imgW * 2.0));
    let y = 0;
    while (y < imgH) {
      if (y + sliceH >= imgH) {
        slices.push({ y, h: imgH - y });
        break;
      }
      const targetY = y + sliceH;
      const minY = Math.max(y + 320, targetY - 280);
      const maxY = Math.min(imgH - 1, targetY + 280);
      const cutY = findCleanCutY(targetY, minY, maxY);
      if (cutY !== null) {
        const h = Math.min(imgH - y, cutY - y);
        slices.push({ y, h });
        if (y + h >= imgH) break;
        y = Math.max(y + 200, cutY - 24);
      } else {
        slices.push({ y, h: sliceH });
        y = Math.max(y + 200, y + sliceH - 440);
      }
    }
  }

  onProgress?.('จับบอลลูน...');
  const detectedRegions = [];
  const watermarks = [];
  const hits = [];
  let uncertainText = false;

  const isBetterRegion = (a, b) => {
    if (Boolean(a.clippedEdge) !== Boolean(b.clippedEdge)) return !a.clippedEdge;
    const pa = a.priority ?? 2;
    const pb = b.priority ?? 2;
    if (pa !== pb) return pa < pb;
    return a.area > b.area;
  };

  try {
    const worker = await getWorker(tessLang, onProgress);
    for (let sIdx = 0; sIdx < slices.length; sIdx++) {
      const { y, h } = slices[sIdx];
      const canvas = document.createElement('canvas');
      canvas.width = imgW;
      canvas.height = h;
      try {
        canvas.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, y, imgW, h, 0, 0, imgW, h);
        const regions = detectSpeechBubbles(canvas);
        const sliceRegions = [];
        for (const r of regions) {
          const fullY0 = y + r.y0;
          const fullY1 = y + r.y1;
          const area = Math.max(1, (r.x1 - r.x0) * (fullY1 - fullY0));
          const priority = r.priority ?? 2;
          const clippedEdge = (y > 0 && r.y0 <= 6) || (y + h < imgH && r.y1 >= h - 6);
          const candidate = { ...r, sliceIdx: sIdx, fullY0, fullY1, area, priority, clippedEdge };

          const matchIndices = [];
          for (let i = 0; i < detectedRegions.length; i++) {
            const prev = detectedRegions[i];
            const ix0 = Math.max(candidate.x0, prev.x0);
            const iy0 = Math.max(candidate.fullY0, prev.fullY0);
            const ix1 = Math.min(candidate.x1, prev.x1);
            const iy1 = Math.min(candidate.fullY1, prev.fullY1);
            if (ix1 > ix0 && iy1 > iy0) {
              const interArea = (ix1 - ix0) * (iy1 - iy0);
              if (interArea / Math.min(candidate.area, prev.area) >= 0.40) matchIndices.push(i);
            }
          }

          if (matchIndices.length === 0) {
            detectedRegions.push(candidate);
            sliceRegions.push(candidate);
          } else if (matchIndices.every((idx) => isBetterRegion(candidate, detectedRegions[idx]))) {
            const replaced = matchIndices.map((idx) => detectedRegions[idx]);
            detectedRegions[matchIndices[0]] = candidate;
            for (let k = matchIndices.length - 1; k >= 1; k--) {
              detectedRegions.splice(matchIndices[k], 1);
            }
            for (let k = hits.length - 1; k >= 0; k--) {
              if (replaced.includes(hits[k].sourceRegion)) hits.splice(k, 1);
            }
            sliceRegions.push(candidate);
          }
        }

        for (let i = 0; i < sliceRegions.length; i++) {
          if (!detectedRegions.includes(sliceRegions[i])) continue;
          onProgress?.(`อ่านบอลลูนช่วง ${sIdx + 1}/${slices.length} (${i + 1}/${sliceRegions.length})...`);
          const reg = sliceRegions[i];
          const cropCanvas = prepareBubbleCropForOcr(canvas, reg, false);
          const { upscale = 1, pad = 16 } = cropCanvas._ocrCropMeta || {};
          let data;
          try {
            ({ data } = await worker.recognize(cropCanvas));
          } catch {
            try { await cachedWorker?.terminate(); } catch {}
            cachedWorker = null;
            throw Object.assign(new Error('ตัวอ่านหยุดก่อนตรวจครบหน้า'), { code: 'OCR_RETRYABLE' });
          } finally {
            cropCanvas.width = 0;
            cropCanvas.height = 0;
          }
          const extracted = extractTesseractRegionHit(reg, data, imgW, imgH, upscale, pad);
          // The crop may have been tightened to new bounds. Retain the
          // detector identity so a better slice can replace its OCR too.
          if (extracted.watermark) watermarks.push(extracted.watermark);
          else if (extracted.hit) hits.push({ ...extracted.hit, sourceRegion: reg });
        }

        // Balloon crops exclude captions printed directly on artwork and many site stamps.
        const { data } = await worker.recognize(canvas, options.detailedScan ? { tessedit_pageseg_mode: '11' } : {});
        if (!Array.isArray(data.lines) || (!data.lines.length && data.text?.trim())) uncertainText = true;
        for (const line of data.lines || []) {
          if (!line.bbox || line.confidence < 55) {
            if (/[\p{L}\p{N}]/u.test(line.text || '')) uncertainText = true;
            continue;
          }
          const { x0, x1, y0, y1 } = line.bbox;
          const fullY0 = y0 + y;
          const fullY1 = y1 + y;
          const cx = (x0 + x1) / 2, cy = (fullY0 + fullY1) / 2;
          if (isWatermarkText(line.text)) {
            watermarks.push({ xmin: x0 * 1000 / imgW, xmax: x1 * 1000 / imgW,
              ymin: fullY0 * 1000 / imgH, ymax: fullY1 * 1000 / imgH, text: line.text });
            continue;
          }
          if (hits.some((hit) => hit && cx >= hit.reg.x0 && cx <= hit.reg.x1 &&
              cy >= hit.reg.fullY0 && cy <= hit.reg.fullY1)) continue;
          const text = cleanAndValidateOcrText(line.text);
          if (!text && !isEmptyOcrText(line.text)) uncertainText = true;
          if (!text) continue;
          const lw = x1 - x0;
          const lh = y1 - y0;
          const compact = text.replace(/[\s.,!?'"~…·\-:;()¡¿]/g, '');
          if ((lw > imgW * 0.48 && lh > imgW * 0.22) || (lh > imgW * 0.16 && compact.length <= 6)) continue;
          if (compact.length <= 2 && line.confidence < 74) {
            uncertainText = true;
            continue;
          }
          if (isSuspiciousKoreanNoise(text, line.confidence)) continue;
          hits.push({
            reg: {
              x0, x1, fullY0, fullY1, shape: 'transparent',
              eraseLines: [{ x0, y0: fullY0, x1, y1: fullY1 }]
            },
            confidence: line.confidence / 100,
            text,
            thai: ''
          });
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  } catch (err) {
    throw err;
  }

  const ocrHits = hits.filter(Boolean);
  const hasEnclosedBubble = detectedRegions.some((r) => r.priority === 1);
  if (!ocrHits.length) {
    if (!watermarks.length && (paddleFailed || hasEnclosedBubble)) {
      throw Object.assign(new Error('ตัวอ่าน Neural OCR ขัดข้องชั่วคราว กำลังรีเช็คใหม่'), { code: 'OCR_RETRYABLE' });
    }
    return { bubbles: [], watermarks, width: imgW, height: imgH,
      noStoryText: !paddleFailed && !hasEnclosedBubble && !uncertainText };
  }

  const localized = ocrHits.map(({ reg, text, thai, confidence }, i) => ({
    confidence,
    id: `sb_${i}`,
    xmin: Math.round(reg.x0 / imgW * 1000),
    ymin: reg.fullY0 / imgH * 1000,
    xmax: Math.round(reg.x1 / imgW * 1000),
    ymax: reg.fullY1 / imgH * 1000,
    original: text,
    thai,
    shape: reg.shape,
    bgColor: reg.bgColor,
    textColor: reg.textColor,
    ...(Array.isArray(reg.eraseLines) && reg.eraseLines.length ? {
      eraseLines: reg.eraseLines.map((el) => ({
        xmin: Math.max(0, Math.min(998, Math.round(((el.x0 / imgW) * 1000) * 10) / 10)),
        ymin: Math.max(0, Math.min(998, Math.round(((el.y0 / imgH) * 1000) * 10) / 10)),
        xmax: Math.max(2, Math.min(1000, Math.round(((el.x1 / imgW) * 1000) * 10) / 10)),
        ymax: Math.max(2, Math.min(1000, Math.round(((el.y1 / imgH) * 1000) * 10) / 10))
      }))
    } : {})
  }));
  if (ocrEngine === 'tesseract' && imageHashKey && localized.length) setOcrCache(imageHashKey, { regions: localized, watermarks }).catch(() => {});
  return finishThaiBubbles(localized, [], { imgW, imgH, langKey, tone, glossary, cloudBase, prevContext, meta, version, watermarks, onProgress });
}

const hasThai = (value) => typeof value === 'string' && /[\u0E00-\u0E7F]/.test(value);

async function finishThaiBubbles(input, saved, { imgW, imgH, langKey, tone, glossary, cloudBase, prevContext = [], meta = {}, version, watermarks = [], onProgress }) {
  if (meta.autoLang) langKey = dialogueLanguage([...saved,...input].map(b=>b.original).join(' '),langKey);
  const cleanForOrig = (value, orig) => value !== '__WM_SKIP__' && isValidTranslatedBubble({original:orig, thai:value});
  const usableSaved = saved.filter(b => isValidTranslatedBubble(b) || !isEmptyOcrText(b.original));
  const ready = usableSaved.filter(isValidTranslatedBubble);
  input = [...input, ...usableSaved.filter(b => !isValidTranslatedBubble(b) && !input.some(p => p.id && p.id === b.id))];
  const unreadable = input.filter(b=>isEmptyOcrText(b.original) && b.xmax>b.xmin && b.ymax>b.ymin);
  input = input.filter((b) => !isEmptyOcrText(b.original));
  input = joinDialogueRows(input, meta.dialogueImage, b=>!b.hidden && !b.thai);
  const panels = detectPanels(meta.panelImage,[...input,...ready],meta.rtl);
  const scene = readingOrder([...input, ...ready], meta.rtl);
  const outstanding = scene.filter(b => input.includes(b) && !cleanForOrig(b.thai, b.original));
  const positions = outstanding.map(b => scene.indexOf(b));
  const phrases = outstanding.map(b => b.original);
  if (phrases.length) onProgress?.(`แปลบทพูด ${phrases.length} ข้อความ...`);
  const checkpoint = meta.onCheckpoint && (async results => {
    const done = [...ready, ...input.filter(b => cleanForOrig(b.thai, b.original))];
    const missing = [...unreadable];
    outstanding.forEach((b,i) => {
      if (cleanForOrig(results[i], b.original)) done.push({ ...b, thai: results[i] });
      else missing.push(b);
    });
    await meta.onCheckpoint({version, profile:meta.profile, ready: done, missing, watermarks});
  });
  const fallbackSet = new Set();
  const translated = await translateBatchClient(phrases, langKey, tone, glossary, cloudBase, prevContext,
    { ...meta, scene, positions, checkpoint, fallbackSet });
  const byRegion = new Map();
  const fallbackBubbles = new Set();
  for (const [i, bubble] of outstanding.entries()) {
    let value = translated[i];
    if (fallbackSet.has(i)) fallbackBubbles.add(bubble);
    if (!(value === '__WM_SKIP__' && isWatermarkText(bubble.original)) && !cleanForOrig(value, bubble.original)) {
      if (meta.mode === 'fast') continue; // Leave failed lines in the resumable draft.
      value = await translateSingleClient(bubble.original, langKey, tone, glossary, '',
        nearbyContext(scene, positions[i], positions[i], prevContext, meta.voices || []), meta);
      if (!cleanForOrig(value, bubble.original)) continue;
      fallbackBubbles.add(bubble);
    }
    byRegion.set(bubble, value);
  }
  // Run after deduplication and cache reads. Never store the context-specific
  // answer under the key of the isolated line, or change an existing draft.
  if (byRegion.size) {
    const localized=scene.map(b=>byRegion.has(b)?{...b,thai:byRegion.get(b)}:b);
    const editable=new Set(localized.filter((b,i)=>byRegion.has(scene[i]) && b.thai!=='__WM_SKIP__'));
    polishConversation(localized,{lang:langKey,auto:meta.autoLang,tone,glossary,
      canEdit:b=>editable.has(b),previous:meta.previousTurn});
    localized.forEach((b,i)=>{ if (editable.has(b)) byRegion.set(scene[i],b.thai); });
  }
  const missing = [...unreadable];
  const skippedWatermarks = [];
  for (const bubble of input) {
    const rawThai = cleanForOrig(bubble.thai, bubble.original) ? bubble.thai : byRegion.get(bubble);
    if (rawThai === '__WM_SKIP__') {
      // Only erase when the text really looks like a watermark; otherwise keep the original art/text untouched.
      if (!isWatermarkText(String(bubble.original || ''))) continue;
      skippedWatermarks.push({
        xmin: bubble.xmin,
        ymin: bubble.ymin,
        xmax: bubble.xmax,
        ymax: bubble.ymax,
        text: bubble.original
      });
      continue;
    }
    if (cleanForOrig(rawThai, bubble.original)) {
      const isFallback = byRegion.has(bubble) ? fallbackBubbles.has(bubble) : Boolean(bubble.fallback);
      ready.push({ ...bubble, thai: String(rawThai).trim(), fallback: isFallback });
    } else {
      missing.push({ ...bubble, thai: '' });
    }
  }
  ready.splice(0, ready.length, ...readingOrder(ready,meta.rtl));
  const safeWatermarks = [
    ...(Array.isArray(watermarks) ? watermarks : []),
    ...skippedWatermarks
  ];
  return {
    bubbles: ready, panels,
    resumeVersion: version,
    watermarks: safeWatermarks,
    width: imgW,
    height: imgH,
    translationFallback: meta.fallback.used,
    draft: missing.length ? { version, profile:meta.profile, missing, ready, watermarks: safeWatermarks } : null
  };
}

/**
 * Re-translate a single user-selected region using local OCR (On-device PaddleOCR -> Tesseract fallback).
 */
export async function retranslateRegionOffline(srcOrBlob, normRect, options = {}) {
  const {
    sourceLang = 'auto',
    sourceUrl = '',
    titleHint = '',
    tone = 'natural',
    speakerGender = 'auto',
    glossary = [],
    workerUrl = '',
    ocrEngine = 'paddle'
  } = options;

  const img = await loadImageElement(srcOrBlob);
  const imgW = img.naturalWidth;
  const imgH = img.naturalHeight;

  const xmin = Math.max(0, Math.min(990, Math.round(normRect.xmin)));
  const ymin = Math.max(0, Math.min(990, Math.round(normRect.ymin)));
  const xmax = Math.max(xmin + 10, Math.min(1000, Math.round(normRect.xmax)));
  const ymax = Math.max(ymin + 10, Math.min(1000, Math.round(normRect.ymax)));

  const x0 = Math.max(0, Math.floor((xmin / 1000) * imgW));
  const y0 = Math.max(0, Math.floor((ymin / 1000) * imgH));
  const x1 = Math.min(imgW, Math.ceil((xmax / 1000) * imgW));
  const y1 = Math.min(imgH, Math.ceil((ymax / 1000) * imgH));
  const cw = Math.max(8, x1 - x0);
  const ch = Math.max(8, y1 - y0);

  const sliceCanvas = document.createElement('canvas');
  sliceCanvas.width = cw;
  sliceCanvas.height = ch;
  const sctx = sliceCanvas.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(img, x0, y0, cw, ch, 0, 0, cw, ch);

  const cloudBase = (workerUrl || '').trim().replace(/\/+$/, '');
  const langKey = inferLangFromUrl(sourceUrl, sourceLang, titleHint);
  let cleaned = null;

  try {
    if (ocrEngine !== 'tesseract') {
      try {
        const regionFn = ocrDispatch.scanRegion || recognizeRegionWithPaddle;
        const paddleText = await scanQueue.then(() => regionFn(sliceCanvas, { langKey, workerUrl: cloudBase }));
        cleaned = cleanAndValidateOcrText(paddleText || '');
      } catch (err) {
        console.warn('PaddleOCR region fallback:', err?.message || err);
      }
    }

    if (!cleaned) {
      let isDark = false;
      try {
        const px = sctx.getImageData(0, 0, cw, ch).data;
        let sum = 0, cnt = 0;
        const step = Math.max(1, Math.floor((cw * ch) / 200));
        for (let i = 0; i < px.length; i += step * 4) {
          sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
          cnt++;
        }
        isDark = cnt > 0 && (sum / cnt) < 110;
      } catch {}

      const localReg = { x0: 0, y0: 0, x1: cw, y1: ch, isDark };
      const cropCanvas = prepareBubbleCropForOcr(sliceCanvas, localReg, false);
      const tessLang = (LANG_PRESETS[langKey] || LANG_PRESETS.en).tesseract;
      const runLocal = ocrChain.then(async () => {
        try {
          const localWorker = await getWorker(tessLang);
          const { data } = await localWorker.recognize(cropCanvas);
          return data;
        } finally {
          cropCanvas.width = 0;
          cropCanvas.height = 0;
        }
      });
      ocrChain = runLocal.catch(() => {});
      const data = await runLocal;
      if ((data?.confidence ?? 0) >= 35) {
        cleaned = cleanAndValidateOcrText(data?.text || '');
      }
    }
  } finally {
    sliceCanvas.width = 0;
    sliceCanvas.height = 0;
  }

  if (!cleaned) return [];

  const thai = await translateSingleClient(cleaned, langKey, tone, glossary, cloudBase, options.prevContext || [], { speakerGender, memory:options.memory, style:options.style });
  if (!thai || !hasThai(thai)) return [];

  return [
    {
      id: `manual_${Date.now().toString(36)}`,
      xmin,
      ymin,
      xmax,
      ymax,
      original: cleaned,
      thai,
      shape: 'rounded',
      bgColor: 'auto',
      textColor: 'auto'
    }
  ];
}
