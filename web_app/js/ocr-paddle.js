/**
 * MangaThai X 4.0 — On-Device Neural OCR Engine (MangaX Architecture)
 * Runs PaddleOCR Mobile ONNX (PP-OCRv4 Detector + PP-OCRv5/v4/v3 Recognizer)
 * directly in the browser via onnxruntime-web + CacheStorage (0 server vision quota!).
 *
 * Pure helper functions (filterOcrLines, groupOcrLinesIntoBubbles, resolveBubbleCollisions)
 * have zero DOM side effects so they can be unit-tested cleanly in Node.
 */

const ORT_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.min.js';
const ORT_WASM_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
const MODEL_CACHE_NAME = 'mangathai-ocr-models-v1';

const DET_MODEL_URLS = [
  'https://huggingface.co/deepghs/paddleocr/resolve/main/det/ch_PP-OCRv4_det/model.onnx',
  'https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_det_infer.onnx'
];

export const OCR_MODEL_REGISTRY = {
  kr: {
    label: 'Korean (PP-OCRv5)',
    recUrls: [
      'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/korean/rec.onnx',
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/korean_PP-OCRv3_rec/model.onnx'
    ],
    dictUrls: [
      'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/korean/dict.txt',
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/korean_PP-OCRv3_rec/dict.txt'
    ]
  },
  en: {
    label: 'English (PP-OCRv5)',
    recUrls: [
      'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/english/rec.onnx',
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/en_PP-OCRv4_rec/model.onnx'
    ],
    dictUrls: [
      'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/english/dict.txt',
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/en_PP-OCRv4_rec/dict.txt'
    ]
  },
  jp: {
    label: 'Japanese (PP-OCRv3)',
    recUrls: [
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/japan_PP-OCRv3_rec/model.onnx'
    ],
    dictUrls: [
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/japan_PP-OCRv3_rec/dict.txt'
    ]
  },
  cn: {
    label: 'Chinese (PP-OCRv4)',
    recUrls: [
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/ch_PP-OCRv4_rec/model.onnx'
    ],
    dictUrls: [
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/ch_PP-OCRv4_rec/dict.txt'
    ]
  },
  ru: {
    label: 'Cyrillic (PP-OCRv3)',
    recUrls: [
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/cyrillic_PP-OCRv3_rec/model.onnx'
    ],
    dictUrls: [
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/cyrillic_PP-OCRv3_rec/dict.txt'
    ]
  }
};

const WATERMARK_RE =
  /^(?:(?:ca|a|e|[a-z]{1,2})?toon\d*|tr[o0]n\d*|(?:뉴|노|유)?[에엑]스?[툰트분문토톤]|(?:newxtoon|newtoki|manatoki|blacktoon|toonkor|booktoki|marumaru|asura|reaper|flame|luminous|mangadex).*|(?:뉴|마나|북)토끼.*)$/i;
const WATERMARK_DOMAIN_RE =
  /(?:https?:\/\/|www\.|\.(?:com|net|org|xyz|top|kr|jp|io|gg)\b)/i;

const SHORT_VALID_WORDS_EN = new Set([
  'no', 'ok', 'oh', 'ah', 'ha', 'go', 'hi', 'no', 'yes', 'why', 'who', 'how',
  'hey', 'run', 'die', 'now', 'you', 'wow', 'ugh', 'huh', 'hmm', 'oof', 'yay'
]);

// ─── RUNTIME SINGLETONS (lazy-initialized inside browser only) ───────────────

let ortScriptPromise = null;
let detSessionPromise = null;
let currentRecLang = null;
let currentRecSession = null;
let currentRecMeta = null;
let recLoadPromise = null;
const memoryModelCache = new Map();

function loadOrtRuntime() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('ONNX Runtime requires a browser environment'));
  }
  if (window.ort) {
    window.ort.env.wasm.wasmPaths = ORT_WASM_BASE;
    window.ort.env.wasm.numThreads = 1;
    return Promise.resolve(window.ort);
  }
  if (ortScriptPromise) return ortScriptPromise;
  ortScriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = ORT_CDN;
    s.onload = () => {
      if (!window.ort) {
        reject(new Error('Failed to initialize onnxruntime-web'));
        return;
      }
      window.ort.env.wasm.wasmPaths = ORT_WASM_BASE;
      window.ort.env.wasm.numThreads = 1;
      resolve(window.ort);
    };
    s.onerror = () => {
      ortScriptPromise = null;
      reject(new Error('ไม่สามารถโหลดเอนจิน ONNX OCR ได้ กรุณาตรวจสอบอินเทอร์เน็ต'));
    };
    document.head.appendChild(s);
  });
  return ortScriptPromise;
}

async function fetchWithModelCache(urls, kind = 'arrayBuffer', onProgress = null, workerUrl = '') {
  let cache = null;
  if (typeof caches !== 'undefined') {
    try { cache = await caches.open(MODEL_CACHE_NAME); } catch {}
  }

  for (const url of urls) {
    try {
      if (memoryModelCache.has(url)) {
        return memoryModelCache.get(url);
      }
      if (cache) {
        const hit = await cache.match(url);
        if (hit && hit.ok) {
          const val = kind === 'text' ? await hit.text() : await hit.arrayBuffer();
          memoryModelCache.set(url, val);
          return val;
        }
      }
    } catch {}
  }

  const cleanWorker = String(workerUrl || '').trim().replace(/\/+$/, '');
  const fetchPlan = urls.map((u) => ({ cacheKey: u, fetchUrl: u }));
  if (cleanWorker) {
    for (const u of urls) {
      fetchPlan.push({
        cacheKey: u,
        fetchUrl: `${cleanWorker}/model?url=${encodeURIComponent(u)}`
      });
    }
  }

  let lastErr = null;
  for (const { cacheKey, fetchUrl } of fetchPlan) {
    try {
      onProgress?.(`กำลังดาวน์โหลดโมเดล OCR (${cacheKey.split('/').slice(-2).join('/')})...`);
      const res = await fetch(fetchUrl, { mode: 'cors' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const clone = res.clone();
      const val = kind === 'text' ? await res.text() : await res.arrayBuffer();
      if (cache) {
        try { await cache.put(cacheKey, clone); } catch {}
      }
      memoryModelCache.set(cacheKey, val);
      return val;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('ดาวน์โหลดโมเดล OCR ไม่สำเร็จ');
}

async function getDetSession(onProgress, workerUrl = '') {
  if (detSessionPromise) return detSessionPromise;
  detSessionPromise = (async () => {
    const ort = await loadOrtRuntime();
    const buf = await fetchWithModelCache(DET_MODEL_URLS, 'arrayBuffer', onProgress, workerUrl);
    onProgress?.('เตรียมตัวตรวจจับข้อความ (PaddleOCR)...');
    return ort.InferenceSession.create(new Uint8Array(buf), { executionProviders: ['wasm'] });
  })().catch((err) => {
    detSessionPromise = null;
    throw err;
  });
  return detSessionPromise;
}

async function getRecSession(langKey, onProgress, workerUrl = '') {
  const key = OCR_MODEL_REGISTRY[langKey] ? langKey : 'en';
  if (currentRecLang === key && currentRecSession && currentRecMeta) {
    return { session: currentRecSession, meta: currentRecMeta };
  }
  if (recLoadPromise && currentRecLang === key) return recLoadPromise;

  const entry = OCR_MODEL_REGISTRY[key];
  currentRecLang = key;
  recLoadPromise = (async () => {
    const ort = await loadOrtRuntime();
    if (currentRecSession) {
      try { await currentRecSession.release?.(); } catch {}
      currentRecSession = null;
      currentRecMeta = null;
    }
    const [recBuf, dictText] = await Promise.all([
      fetchWithModelCache(entry.recUrls, 'arrayBuffer', onProgress, workerUrl),
      fetchWithModelCache(entry.dictUrls, 'text', onProgress, workerUrl)
    ]);
    onProgress?.(`เตรียมโมเดลอ่านภาษา (${entry.label})...`);
    const sess = await ort.InferenceSession.create(new Uint8Array(recBuf), { executionProviders: ['wasm'] });

    const dictLines = String(dictText || '').replace(/\r/g, '').split('\n');
    while (dictLines.length && dictLines[dictLines.length - 1] === '') dictLines.pop();

    // Probe input height (48 vs 32) and output vocab dimension
    let recH = 48;
    let recClasses = 0;
    try {
      const probe = new ort.Tensor('float32', new Float32Array(3 * 48 * 64), [1, 3, 48, 64]);
      const out = await sess.run({ [sess.inputNames[0]]: probe });
      recClasses = out[sess.outputNames[0]].dims[2];
    } catch {
      recH = 32;
      const probe = new ort.Tensor('float32', new Float32Array(3 * 32 * 64), [1, 3, 32, 64]);
      const out = await sess.run({ [sess.inputNames[0]]: probe });
      recClasses = out[sess.outputNames[0]].dims[2];
    }

    const chars = [''].concat(dictLines);
    if (recClasses === chars.length + 1) chars.push(' ');

    currentRecSession = sess;
    currentRecMeta = { recH, recClasses, chars };
    return { session: sess, meta: currentRecMeta };
  })().catch((err) => {
    currentRecLang = null;
    recLoadPromise = null;
    throw err;
  });

  return recLoadPromise;
}

export async function getCachedModelInfo() {
  if (typeof caches === 'undefined') return { supported: false, count: 0, urls: [] };
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    const keys = await cache.keys();
    return {
      supported: true,
      count: keys.length,
      urls: keys.map((r) => r.url)
    };
  } catch {
    return { supported: false, count: 0, urls: [] };
  }
}

export async function clearOcrModelCache() {
  memoryModelCache.clear();
  if (typeof caches !== 'undefined') {
    try { await caches.delete(MODEL_CACHE_NAME); } catch {}
  }
  if (currentRecSession) {
    try { await currentRecSession.release?.(); } catch {}
    currentRecSession = null;
    currentRecMeta = null;
    currentRecLang = null;
  }
  recLoadPromise = null;
  if (detSessionPromise) {
    try {
      const s = await detSessionPromise;
      await s.release?.();
    } catch {}
    detSessionPromise = null;
  }
}

// ─── TEXT NORMALIZATION, WATERMARK & NOISE FILTERING (PURE) ──────────────────

function isWatermarkText(text) {
  const clean = String(text || '').trim();
  const compact = clean.replace(/\s+/g, '');
  if (!compact) return false;
  if (WATERMARK_RE.test(compact) || WATERMARK_DOMAIN_RE.test(compact)) return true;
  // Partial logo strings like "TOON 뉴엑스툰", "CA TOON", "ATOON", "ETOON", "NEWXTOON5", "TOONKOR"
  if (/(?:^|\b)(?:new|ca|a|e|x)?toon\d*(?:\b|$)/i.test(clean) && compact.length <= 18) return true;
  if (/^(?:newxtoon|xtoon|newtoon|toonkor|blacktoon|mangat)\d*$/i.test(compact)) return true;
  if (/뉴엑스[툰트분문토톤]|노엑스[툰트분문토톤]|유엑스[툰트분문토톤]|에툰/.test(compact)) return true;
  return false;
}

/**
 * Extract bounding boxes of detected site watermarks (plus paired logo tags and adjacent mascot icon)
 * so canvas rendering can seamlessly erase them without disturbing actual comic dialogue.
 */
export function extractWatermarkRegions(rawLines, imgW = 720, imgH = 2500, dialogueBoxes = []) {
  if (!Array.isArray(rawLines) || !rawLines.length) return [];

  const matched = new Set();
  rawLines.forEach((line, idx) => {
    if (!isWatermarkText(line?.text)) return;
    matched.add(idx);
    const lx0 = line.x0 ?? 0;
    const lx1 = line.x1 ?? 0;
    const ly0 = line.y0 ?? 0;
    const ly1 = line.y1 ?? 0;
    rawLines.forEach((other, j) => {
      if (j === idx || matched.has(j) || !other) return;
      const oh = (other.y1 ?? 0) - (other.y0 ?? 0);
      if (oh > 44) return;
      const xOverlap = Math.min(lx1, other.x1 ?? 0) - Math.max(lx0, other.x0 ?? 0);
      const minW = Math.max(1, Math.min(lx1 - lx0, (other.x1 ?? 0) - (other.x0 ?? 0)));
      const yGap = Math.max(0, Math.max(ly0, other.y0 ?? 0) - Math.min(ly1, other.y1 ?? 0));
      if (xOverlap >= minW * 0.25 && yGap <= 22) {
        matched.add(j);
      }
    });
  });

  if (!matched.size) return [];

  const items = [...matched].map((idx) => {
    const l = rawLines[idx];
    return {
      x0: Number(l.x0) || 0,
      y0: Number(l.y0) || 0,
      x1: Number(l.x1) || 0,
      y1: Number(l.y1) || 0,
      text: String(l.text || '').trim()
    };
  }).filter((l) => l.x1 > l.x0 && l.y1 > l.y0);

  const merged = [];
  const used = new Array(items.length).fill(false);
  for (let i = 0; i < items.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const cur = { ...items[i], texts: [items[i].text] };
    let changed = true;
    while (changed) {
      changed = false;
      for (let j = 0; j < items.length; j++) {
        if (used[j]) continue;
        const o = items[j];
        const xGap = Math.max(0, Math.max(cur.x0, o.x0) - Math.min(cur.x1, o.x1));
        const yGap = Math.max(0, Math.max(cur.y0, o.y0) - Math.min(cur.y1, o.y1));
        if (xGap <= 36 && yGap <= 26) {
          cur.x0 = Math.min(cur.x0, o.x0);
          cur.y0 = Math.min(cur.y0, o.y0);
          cur.x1 = Math.max(cur.x1, o.x1);
          cur.y1 = Math.max(cur.y1, o.y1);
          if (o.text) cur.texts.push(o.text);
          used[j] = true;
          changed = true;
        }
      }
    }
    merged.push({ x0: cur.x0, y0: cur.y0, x1: cur.x1, y1: cur.y1, text: cur.texts.join(' ') });
  }

  const dBoxes = (Array.isArray(dialogueBoxes) ? dialogueBoxes : [])
    .map((d) => ({
      x0: Number(d.x0 ?? 0),
      y0: Number(d.y0 ?? 0),
      x1: Number(d.x1 ?? 0),
      y1: Number(d.y1 ?? 0),
      area: Math.max(1, (Number(d.x1 ?? 0) - Number(d.x0 ?? 0)) * (Number(d.y1 ?? 0) - Number(d.y0 ?? 0)))
    }))
    .filter((d) => d.x1 > d.x0 && d.y1 > d.y0);

  const out = [];
  for (const box of merged) {
    let x0 = box.x0;
    let y0 = box.y0;
    let x1 = box.x1;
    let y1 = box.y1;
    const bh = Math.max(8, y1 - y0);

    if (/(?:toon|뉴엑스|노엑스|유엑스|에툰)/i.test(box.text)) {
      const expandLeft = Math.round(Math.min(110, bh * 1.15));
      let candX0 = Math.max(0, x0 - expandLeft);
      for (const db of dBoxes) {
        const yOverlap = Math.min(y1 + 5, db.y1) - Math.max(y0 - 5, db.y0);
        if (yOverlap > 0 && db.x1 <= x0 && db.x1 + 6 > candX0) {
          candX0 = Math.max(candX0, Math.min(x0, db.x1 + 6));
        }
      }
      x0 = candX0;
    }

    const padX = 6;
    const padY = 5;
    x0 = Math.max(0, Math.floor(x0 - padX));
    y0 = Math.max(0, Math.floor(y0 - padY));
    x1 = Math.min(imgW, Math.ceil(x1 + padX));
    y1 = Math.min(imgH, Math.ceil(y1 + padY));
    if (x1 <= x0 + 4 || y1 <= y0 + 4) continue;

    const touchesDialogue = dBoxes.some((db) => {
      const ix0 = Math.max(x0, db.x0);
      const iy0 = Math.max(y0, db.y0);
      const ix1 = Math.min(x1, db.x1);
      const iy1 = Math.min(y1, db.y1);
      if (ix1 <= ix0 || iy1 <= iy0) return false;
      return ((ix1 - ix0) * (iy1 - iy0)) / db.area > 0.15;
    });
    if (touchesDialogue) continue;

    out.push({ x0, y0, x1, y1, text: box.text });
  }
  return out;
}

/**
 * Filter detected OCR lines: remove site watermarks (+ paired logo labels),
 * wall-clock/stray numbers, pure punctuation, low-confidence background noise,
 * short Latin background props in CJK manga, and giant distorted SFX while keeping
 * valid 1-char Hangul/CJK dialogue (including edge-clipped bubbles) & small crisp SFX.
 */
export function filterOcrLines(lines, imgW = 720, imgH = 2500, langKey = '') {
  if (!Array.isArray(lines) || !lines.length) return [];

  // 1. Identify watermarks + paired labels within 22px vertical distance and overlapping X
  const dropIdx = new Set();
  lines.forEach((line, idx) => {
    if (isWatermarkText(line.text)) {
      dropIdx.add(idx);
      const lx0 = line.x0, lx1 = line.x1, ly0 = line.y0, ly1 = line.y1;
      lines.forEach((other, j) => {
        if (j === idx || dropIdx.has(j)) return;
        const oh = other.y1 - other.y0;
        if (oh > 44) return;
        const xOverlap = Math.min(lx1, other.x1) - Math.max(lx0, other.x0);
        const minW = Math.max(1, Math.min(lx1 - lx0, other.x1 - other.x0));
        const yGap = Math.max(0, Math.max(ly0, other.y0) - Math.min(ly1, other.y1));
        if (xOverlap >= minW * 0.25 && yGap <= 22) {
          dropIdx.add(j);
        }
      });
    }
  });

  const isCjkLang = langKey === 'kr' || langKey === 'jp' || langKey === 'cn';
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    if (dropIdx.has(i)) continue;
    const line = lines[i];
    const text = String(line.text || '').normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!text) continue;

    const conf = Number(line.conf ?? 1);
    const inBubble = Boolean(line.inBubble);
    const lineW = Math.max(1, (line.x1 ?? 0) - (line.x0 ?? 0));
    const lineH = Math.max(1, (line.y1 ?? 0) - (line.y0 ?? 0));
    const atEdge = (line.y0 ?? 999) <= 12 || (line.y1 ?? 0) >= imgH - 12;

    // Must contain at least one letter, CJK/Hangul/Kana character, or multi-digit stat
    const cjkChars = text.match(/[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF]/g) || [];
    const cyrillicChars = text.match(/[\u0400-\u04FF]/g) || [];
    const latinChars = text.match(/[a-zA-Z]/g) || [];
    const digits = text.match(/\d/g) || [];
    const alnumCount = cjkChars.length + cyrillicChars.length + latinChars.length + digits.length;

    // Pure punctuation like "..." or "?!" with zero word characters -> skip
    if (cjkChars.length + cyrillicChars.length + latinChars.length === 0) {
      // Allow 3+ digit numbers inside a bubble (e.g. "1000"), drop stray 1-2 digit clock numbers
      if (!inBubble || digits.length <= 2) continue;
    }

    // Stray 1-2 digit numbers outside bubbles (clock faces, page numbers)
    if (!inBubble && /^[\d.\s,:-]+$/.test(text) && digits.length <= 2) continue;

    // Confidence threshold (keep multi-char borderless narration over busy/gradient art)
    const minOutsideConf = (cjkChars.length >= 2 || latinChars.length >= 4) ? 0.60 : 0.72;
    if (!inBubble && conf < minOutsideConf) continue;
    if (inBubble && conf < 0.55) continue;

    // Reject noisy symbol strings (e.g. "×…", "dedd" at low conf handled above, or pure junk symbols)
    const nonSpaceLen = text.replace(/\s/g, '').length;
    if (nonSpaceLen > 0 && alnumCount / nonSpaceLen < 0.35 && cjkChars.length === 0) continue;

    // Latin validation (single letters like 'K' and CJK background Latin props like IHE/THE/Nunez)
    if (cjkChars.length === 0 && cyrillicChars.length === 0) {
      if (latinChars.length === 1) continue;
      if (isCjkLang && !inBubble && latinChars.length <= 6 && !/\s/.test(text)) continue;
      if (latinChars.length === 2 && !inBubble && !SHORT_VALID_WORDS_EN.has(text.toLowerCase().replace(/[^a-z]/g, ''))) {
        continue;
      }
    }

    // Giant or noisy 1-2 char SFX outside bubbles (preserve edge-clipped 1-char dialogue)
    const cleanChars = text.replace(/[\s.,!?'"~…·\-:;()]/g, '').length;
    if (!inBubble && cleanChars <= 1) {
      if (atEdge) {
        if (conf < 0.72 || lineH > imgW * 0.11) continue;
      } else if (lineH > imgW * 0.085 || conf < 0.85) {
        continue;
      }
    }
    if (!inBubble && cleanChars <= 2 && lineH > imgW * 0.16) continue;

    const isSmallSfx = !inBubble && !atEdge && cleanChars <= 2 && conf >= 0.80;
    kept.push({
      ...line,
      text,
      conf,
      inBubble,
      isSmallSfx,
      lineW,
      lineH
    });
  }
  return kept;
}

// ─── ENCLOSED SPEECH BUBBLE CONTOUR SCANNER ──────────────────────────────────

function findEnclosedBubbleContours(sliceCanvas) {
  const srcW = sliceCanvas.width;
  const srcH = sliceCanvas.height;
  const scale = Math.min(1, 400 / srcW);
  const gw = Math.max(40, Math.round(srcW * scale));
  const gh = Math.max(40, Math.round(srcH * scale));

  const work = document.createElement('canvas');
  work.width = gw;
  work.height = gh;
  let data;
  try {
    const wctx = work.getContext('2d', { willReadFrequently: true });
    if (!wctx) {
      throw Object.assign(new Error('Canvas context unavailable'), { code: 'OCR_RETRYABLE' });
    }
    wctx.drawImage(sliceCanvas, 0, 0, gw, gh);
    data = wctx.getImageData(0, 0, gw, gh).data;
  } finally {
    work.width = 0;
    work.height = 0;
  }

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
    if (l >= 225 && chroma <= 32) whiteMask[i] = 1;
    if (l <= 55 && chroma <= 50) darkMask[i] = 1;
  }

  function scanMask(mask, isDark) {
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    const contours = [];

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
        if (!mask[base + x]) { x++; continue; }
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

    const minW = Math.max(24, Math.round(gw * 0.08));
    const maxW = Math.round(gw * 0.94);
    const minH = Math.max(16, Math.round(gw * 0.05));
    const maxH = Math.round(gw * 0.92);
    const minArea = Math.round(gw * gw * 0.004);

    for (let start = 0; start < total; start++) {
      if (!mask[start] || visited[start]) continue;
      qh = 0; qt = 0;
      visited[start] = 1;
      queue[qt++] = start;
      let minX = gw, maxX = 0, minY = gh, maxY = 0, count = 0;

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
      if (fillRatio < (isDark ? 0.50 : 0.35)) continue;

      const pw = bw + 2, ph = bh + 2;
      const compGrid = new Uint8Array(pw * ph);
      for (let k = 0; k < qt; k++) {
        const idx = queue[k];
        const cx = (idx % gw) - minX + 1;
        const cy = ((idx - (idx % gw)) / gw) - minY + 1;
        compGrid[cy * pw + cx] = 1;
      }

      let topFirst = pw, topLast = -1, botFirst = pw, botLast = -1;
      for (let x = 1; x <= bw; x++) {
        if (compGrid[pw + x]) { if (x < topFirst) topFirst = x; if (x > topLast) topLast = x; }
        if (compGrid[bh * pw + x]) { if (x < botFirst) botFirst = x; if (x > botLast) botLast = x; }
      }

      const outside = new Uint8Array(pw * ph);
      const bq = new Int32Array(pw * ph);
      let bqh = 0, bqt = 0;
      const bSeed = (pIdx) => {
        if (!compGrid[pIdx] && !outside[pIdx]) { outside[pIdx] = 1; bq[bqt++] = pIdx; }
      };
      for (let y = 0; y < ph; y++) { bSeed(y * pw); bSeed(y * pw + (pw - 1)); }
      for (let x = 0; x < pw; x++) {
        if (!(minY === 0 && topFirst <= topLast && x >= topFirst && x <= topLast)) bSeed(x);
        if (!(maxY === gh - 1 && botFirst <= botLast && x >= botFirst && x <= botLast)) bSeed((ph - 1) * pw + x);
      }
      while (bqh < bqt) {
        const cur = bq[bqh++];
        const cx = cur % pw, cy = (cur - cx) / pw;
        if (cx > 0 && !compGrid[cur - 1] && !outside[cur - 1]) { outside[cur - 1] = 1; bq[bqt++] = cur - 1; }
        if (cx < pw - 1 && !compGrid[cur + 1] && !outside[cur + 1]) { outside[cur + 1] = 1; bq[bqt++] = cur + 1; }
        if (cy > 0 && !compGrid[cur - pw] && !outside[cur - pw]) { outside[cur - pw] = 1; bq[bqt++] = cur - pw; }
        if (cy < ph - 1 && !compGrid[cur + pw] && !outside[cur + pw]) { outside[cur + pw] = 1; bq[bqt++] = cur + pw; }
      }

      const rowCounts = new Uint16Array(bh);
      const colCounts = new Uint16Array(bw);
      const rowInk = new Uint16Array(bh);
      const colInk = new Uint16Array(bw);
      let innerTotal = 0;
      for (let ly = 0; ly < bh; ly++) {
        for (let lx = 0; lx < bw; lx++) {
          if (!outside[(ly + 1) * pw + (lx + 1)]) {
            rowCounts[ly]++; colCounts[lx]++; innerTotal++;
            const l = lum[(minY + ly) * gw + (minX + lx)];
            if (isDark ? l >= 180 : l <= 160) {
              rowInk[ly]++; colInk[lx]++;
            }
          }
        }
      }
      if (!innerTotal) continue;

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
      if (minY === 0 && rowCounts[0] >= Math.max(4, Math.floor(maxRowC * 0.12))) trimMinY = 0;
      if (maxY === gh - 1 && rowCounts[bh - 1] >= Math.max(4, Math.floor(maxRowC * 0.12))) trimMaxY = bh - 1;
      if (trimMaxY <= trimMinY || trimMaxX <= trimMinX) {
        trimMinX = 0; trimMaxX = bw - 1; trimMinY = 0; trimMaxY = bh - 1;
      }

      const x0 = Math.max(0, Math.round((minX + trimMinX) / scale));
      const y0 = Math.max(0, Math.round((minY + trimMinY) / scale));
      const x1 = Math.min(srcW, Math.round((minX + trimMaxX + 1) / scale));
      const y1 = Math.min(srcH, Math.round((minY + trimMaxY + 1) / scale));
      if (x1 - x0 < 24 || y1 - y0 < 18) continue;

      contours.push({
        x0, y0, x1, y1,
        area: (x1 - x0) * (y1 - y0),
        isDark,
        shape: fillRatio > 0.84 ? 'rounded' : 'ellipse',
        bgColor: isDark ? '#111111' : '#ffffff',
        textColor: isDark ? '#ffffff' : '#111111'
      });
    }
    return contours;
  }

  return [...scanMask(whiteMask, false), ...scanMask(darkMask, true)];
}

// ─── PIXEL BACKDROP SAMPLING & DIVIDER GUARD ────────────────────────────────

function sampleBackdropAtBox(imgData, imgW, imgH, x0, y0, x1, y1) {
  const data = imgData.data;
  const rx0 = Math.max(0, Math.floor(x0 - 4));
  const ry0 = Math.max(0, Math.floor(y0 - 4));
  const rx1 = Math.min(imgW - 1, Math.ceil(x1 + 4));
  const ry1 = Math.min(imgH - 1, Math.ceil(y1 + 4));

  let rSum = 0, gSum = 0, bSum = 0, cnt = 0;
  const lums = [];
  const samplePx = (px, py) => {
    const idx = (py * imgW + px) * 4;
    const r = data[idx], g = data[idx + 1], b = data[idx + 2];
    rSum += r; gSum += g; bSum += b;
    lums.push(0.299 * r + 0.587 * g + 0.114 * b);
    cnt++;
  };

  const stepX = Math.max(1, Math.floor((rx1 - rx0) / 18));
  const stepY = Math.max(1, Math.floor((ry1 - ry0) / 12));
  for (let x = rx0; x <= rx1; x += stepX) {
    samplePx(x, ry0);
    samplePx(x, ry1);
  }
  for (let y = ry0 + 1; y < ry1; y += stepY) {
    samplePx(rx0, y);
    samplePx(rx1, y);
  }
  if (!cnt) {
    return { avgLum: 255, stdDev: 0, chroma: 0, bgHex: '#ffffff', textColor: '#111111' };
  }
  const r = Math.round(rSum / cnt);
  const g = Math.round(gSum / cnt);
  const b = Math.round(bSum / cnt);
  const avgLum = 0.299 * r + 0.587 * g + 0.114 * b;
  let varSum = 0;
  for (const l of lums) varSum += (l - avgLum) ** 2;
  const stdDev = Math.sqrt(varSum / lums.length);
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  const bgHex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return {
    avgLum,
    stdDev,
    chroma,
    bgHex,
    textColor: avgLum > 135 ? '#111111' : '#ffffff'
  };
}

function hasHorizontalDivider(imgData, imgW, imgH, x0, y1A, y0B, x1, bgLum) {
  if (!imgData || y0B - y1A <= 3) return false;
  const data = imgData.data;
  const sx0 = Math.max(0, Math.floor(x0));
  const sx1 = Math.min(imgW - 1, Math.ceil(x1));
  const sy0 = Math.max(0, Math.floor(y1A + 1));
  const sy1 = Math.min(imgH - 1, Math.floor(y0B - 1));
  if (sx1 - sx0 < 12 || sy1 < sy0) return false;
  const totalCols = Math.floor((sx1 - sx0) / 2) + 1;
  for (let y = sy0; y <= sy1; y++) {
    let wallCount = 0;
    for (let x = sx0; x <= sx1; x += 2) {
      const idx = (y * imgW + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (Math.abs(lum - bgLum) >= 62) wallCount++;
    }
    if (wallCount / totalCols > 0.70) return true;
  }
  return false;
}

// ─── LINE-TO-BUBBLE GROUPING & COLLISION RESOLUTION (PURE) ───────────────────

/**
 * Group detected OCR lines into complete speech/narration bubbles:
 *  Stage 1: Enclosed bubble contour ownership (groups lines inside the same bubble border)
 *  Stage 2: Spatial + backdrop grouping for borderless narration & open-tail bubbles
 */
export function groupOcrLinesIntoBubbles(lines, options = {}) {
  const {
    imgW = 720,
    imgH = 2500,
    contours = [],
    imgData = null
  } = options;

  if (!Array.isArray(lines) || !lines.length) return [];

  // Enrich backdrop lum when imgData is available
  const enriched = lines.map((l) => {
    if (typeof l.bgLum === 'number') return l;
    if (imgData) {
      const bd = sampleBackdropAtBox(imgData, imgW, imgH, l.x0, l.y0, l.x1, l.y1);
      return { ...l, bgLum: bd.avgLum, _bd: bd };
    }
    return { ...l, bgLum: 255 };
  });

  const sliceArea = Math.max(1, imgW * imgH);
  const bubbleBuckets = new Map();
  const unassigned = [];

  for (const line of enriched) {
    const cx = (line.x0 + line.x1) / 2;
    const cy = (line.y0 + line.y1) / 2;
    let bestContour = null;
    let bestArea = Infinity;
    for (let idx = 0; idx < contours.length; idx++) {
      const c = contours[idx];
      if (c.area >= sliceArea * 0.42) continue;
      if (cx >= c.x0 && cx <= c.x1 && cy >= c.y0 && cy <= c.y1) {
        if (c.area < bestArea) {
          bestArea = c.area;
          bestContour = idx;
        }
      }
    }
    if (bestContour !== null) {
      if (!bubbleBuckets.has(bestContour)) bubbleBuckets.set(bestContour, []);
      bubbleBuckets.get(bestContour).push(line);
    } else {
      unassigned.push(line);
    }
  }

  const results = [];

  // Emit Stage 1 enclosed bubble groups
  for (const [cIdx, group] of bubbleBuckets.entries()) {
    const c = contours[cIdx];
    group.sort((a, b) => {
      const dy = a.y0 - b.y0;
      const minH = Math.min(a.y1 - a.y0, b.y1 - b.y0);
      if (Math.abs(dy) < minH * 0.45) return a.x0 - b.x0;
      return dy;
    });
    const text = group.map((g) => g.text).join(' ').replace(/\s+/g, ' ').trim();
    const uX0 = Math.min(...group.map((g) => g.x0));
    const uY0 = Math.min(...group.map((g) => g.y0));
    const uX1 = Math.max(...group.map((g) => g.x1));
    const uY1 = Math.max(...group.map((g) => g.y1));
    const avgH = group.reduce((s, g) => s + (g.y1 - g.y0), 0) / group.length;
    const padX = Math.max(10, Math.round(avgH * 0.30));
    const padY = Math.max(8, Math.round(avgH * 0.25));
    const tArea = Math.max(1, (uX1 - uX0) * (uY1 - uY0));

    let bx0, by0, bx1, by1, shape;
    if (c.area > tArea * 4.2) {
      bx0 = Math.max(0, uX0 - Math.max(14, padX * 1.4));
      by0 = Math.max(0, uY0 - Math.max(12, padY * 1.4));
      bx1 = Math.min(imgW, uX1 + Math.max(14, padX * 1.4));
      by1 = Math.min(imgH, uY1 + Math.max(12, padY * 1.4));
      shape = 'rounded';
    } else {
      bx0 = Math.max(0, Math.min(c.x0, uX0 - padX));
      by0 = Math.max(0, Math.min(c.y0, uY0 - padY));
      bx1 = Math.min(imgW, Math.max(c.x1, uX1 + padX));
      by1 = Math.min(imgH, Math.max(c.y1, uY1 + padY));
      shape = c.shape || 'ellipse';
    }

    results.push({
      x0: bx0,
      y0: by0,
      x1: bx1,
      y1: by1,
      text,
      shape,
      bgColor: c.bgColor || '#ffffff',
      textColor: c.textColor || '#111111',
      isDark: Boolean(c.isDark)
    });
  }

  // Stage 2A: Merge horizontally adjacent fragments on the same baseline
  const horizSorted = [...unassigned].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const hGroups = [];
  for (const line of horizSorted) {
    let merged = false;
    for (let i = hGroups.length - 1; i >= 0; i--) {
      const g = hGroups[i];
      const hA = g.y1 - g.y0;
      const hB = line.y1 - line.y0;
      const vertOverlap = Math.min(g.y1, line.y1) - Math.max(g.y0, line.y0);
      const horizGap = line.x0 - g.x1;
      if (
        vertOverlap >= 0.50 * Math.min(hA, hB) &&
        horizGap >= -Math.min(g.x1 - g.x0, line.x1 - line.x0) * 0.25 &&
        horizGap <= Math.max(hA, hB) * 1.4 &&
        Math.abs(g.bgLum - line.bgLum) < 45
      ) {
        g.lines.push(line);
        g.x0 = Math.min(g.x0, line.x0);
        g.y0 = Math.min(g.y0, line.y0);
        g.x1 = Math.max(g.x1, line.x1);
        g.y1 = Math.max(g.y1, line.y1);
        g.lineH = Math.max(g.lineH, hB);
        merged = true;
        break;
      }
    }
    if (!merged) {
      hGroups.push({
        lines: [line],
        x0: line.x0,
        y0: line.y0,
        x1: line.x1,
        y1: line.y1,
        lineH: line.y1 - line.y0,
        bgLum: line.bgLum
      });
    }
  }

  // Stage 2B: Merge vertically stacked lines belonging to the same narration/dialogue block
  hGroups.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const vGroups = [];
  for (const item of hGroups) {
    let bestTarget = null;
    let bestGap = Infinity;
    for (let i = vGroups.length - 1; i >= 0; i--) {
      const g = vGroups[i];
      const gapY = item.y0 - g.y1;
      if (gapY > Math.max(g.lineH, item.lineH) * 1.45) {
        // Still check older groups if their horizontal position differs, don't break early unnecessarily
        continue;
      }
      const refH = Math.max(g.lineH, item.lineH);
      const minH = Math.max(1, Math.min(g.lineH, item.lineH));
      if (gapY < -0.25 * minH || gapY > 1.35 * refH) continue;
      if (refH / minH > 1.7) continue;

      const wA = g.x1 - g.x0;
      const wB = item.x1 - item.x0;
      const horizOverlap = Math.max(0, Math.min(g.x1, item.x1) - Math.max(g.x0, item.x0));
      const cxA = (g.x0 + g.x1) / 2;
      const cxB = (item.x0 + item.x1) / 2;
      const xAligned = horizOverlap >= 0.18 * Math.min(wA, wB) || Math.abs(cxA - cxB) <= Math.max(wA, wB) * 0.58;
      if (!xAligned) continue;
      if (Math.abs(g.bgLum - item.bgLum) >= 55) continue;
      if (hasHorizontalDivider(imgData, imgW, imgH, Math.min(g.x0, item.x0), g.y1, item.y0, Math.max(g.x1, item.x1), g.bgLum)) {
        continue;
      }
      if (gapY < bestGap) {
        bestGap = gapY;
        bestTarget = g;
      }
    }
    if (bestTarget) {
      bestTarget.lines.push(...item.lines);
      bestTarget.x0 = Math.min(bestTarget.x0, item.x0);
      bestTarget.y0 = Math.min(bestTarget.y0, item.y0);
      bestTarget.x1 = Math.max(bestTarget.x1, item.x1);
      bestTarget.y1 = Math.max(bestTarget.y1, item.y1);
      bestTarget.lineH = Math.max(bestTarget.lineH, item.lineH);
    } else {
      vGroups.push({ ...item, lines: [...item.lines] });
    }
  }

  for (const g of vGroups) {
    g.lines.sort((a, b) => {
      const dy = a.y0 - b.y0;
      const minH = Math.min(a.y1 - a.y0, b.y1 - b.y0);
      if (Math.abs(dy) < minH * 0.45) return a.x0 - b.x0;
      return dy;
    });
    const text = g.lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();
    const avgLineH = g.lines.reduce((s, l) => s + (l.y1 - l.y0), 0) / g.lines.length;
    const bd = imgData
      ? sampleBackdropAtBox(imgData, imgW, imgH, g.x0, g.y0, g.x1, g.y1)
      : (g.lines[0]._bd || {
          avgLum: g.bgLum,
          stdDev: g.lines[0].stdDev ?? 10,
          chroma: g.lines[0].chroma ?? 5,
          bgHex: g.bgLum < 128 ? '#111111' : '#ffffff',
          textColor: g.bgLum < 128 ? '#ffffff' : '#111111'
        });

    const isUniformGutter = bd.stdDev < 18 && g.lines.length >= 1;
    const padX = isUniformGutter
      ? Math.max(18, Math.round(avgLineH * 0.65))
      : Math.max(12, Math.round(avgLineH * 0.38));
    const padY = Math.max(11, Math.round(avgLineH * 0.34));
    const x0 = Math.max(0, Math.round(g.x0 - padX));
    const y0 = Math.max(0, Math.round(g.y0 - padY));
    const x1 = Math.min(imgW, Math.round(g.x1 + padX));
    const y1 = Math.min(imgH, Math.round(g.y1 + padY));

    const isSmallSfx = g.lines.length === 1 && Boolean(g.lines[0].isSmallSfx);
    const shape = isSmallSfx ? 'transparent' : 'seamless';
    const bgColor = bd.bgHex || (bd.avgLum < 128 ? '#111111' : '#ffffff');
    const textColor = bd.avgLum > 140 ? '#111111' : '#ffffff';

    results.push({
      x0, y0, x1, y1,
      text,
      shape,
      bgColor,
      textColor,
      isDark: bd.avgLum < 128
    });
  }

  return results.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

/**
 * Prevent neighboring speech/narration bubbles from overlapping each other (0..1000 coords).
 */
export function resolveBubbleCollisions(bubbles, minW = 40, minH = 22) {
  if (!Array.isArray(bubbles) || bubbles.length < 2) return bubbles || [];
  const out = bubbles.map((b) => ({ ...b }));
  const pad = 4;

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i];
        const b = out[j];
        const ix0 = Math.max(a.xmin, b.xmin);
        const iy0 = Math.max(a.ymin, b.ymin);
        const ix1 = Math.min(a.xmax, b.xmax);
        const iy1 = Math.min(a.ymax, b.ymax);
        if (ix1 <= ix0 || iy1 <= iy0) continue;

        const inter = (ix1 - ix0) * (iy1 - iy0);
        const areaA = Math.max(1, (a.xmax - a.xmin) * (a.ymax - a.ymin));
        const areaB = Math.max(1, (b.xmax - b.xmin) * (b.ymax - b.ymin));
        if (inter / Math.min(areaA, areaB) <= 0.04) continue;

        const ovX = ix1 - ix0;
        const ovY = iy1 - iy0;
        const relX = ovX / Math.max(1, Math.min(a.xmax - a.xmin, b.xmax - b.xmin));
        const relY = ovY / Math.max(1, Math.min(a.ymax - a.ymin, b.ymax - b.ymin));

        if (relY <= relX) {
          const topFirst = (a.ymin + a.ymax) / 2 <= (b.ymin + b.ymax) / 2;
          const top = topFirst ? a : b;
          const bot = topFirst ? b : a;
          const midY = Math.round((top.ymax + bot.ymin) / 2);
          const newTopMax = Math.max(top.ymin + minH, midY - Math.floor(pad / 2));
          const newBotMin = Math.min(bot.ymax - minH, midY + Math.ceil(pad / 2));
          if (newTopMax <= newBotMin) {
            top.ymax = newTopMax;
            bot.ymin = newBotMin;
          } else {
            top.ymax = Math.max(top.ymin + minH, bot.ymin - 2);
          }
        } else {
          const leftFirst = (a.xmin + a.xmax) / 2 <= (b.xmin + b.xmax) / 2;
          const left = leftFirst ? a : b;
          const right = leftFirst ? b : a;
          const midX = Math.round((left.xmax + right.xmin) / 2);
          const newLeftMax = Math.max(left.xmin + minW, midX - Math.floor(pad / 2));
          const newRightMin = Math.min(right.xmax - minW, midX + Math.ceil(pad / 2));
          if (newLeftMax <= newRightMin) {
            left.xmax = newLeftMax;
            right.xmin = newRightMin;
          } else {
            left.xmax = Math.max(left.xmin + minW, right.xmin - 2);
          }
        }
      }
    }
  }
  return out;
}

// ─── ONNX DETECTOR & RECOGNIZER EXECUTION ────────────────────────────────────

const DET_MEAN = [0.485, 0.456, 0.406];
const DET_STD = [0.229, 0.224, 0.225];

async function detectTextLinesOnSlice(sliceCanvas, detSession) {
  const ort = window.ort;
  const srcW = sliceCanvas.width;
  const srcH = sliceCanvas.height;
  const maxSide = Math.max(srcW, srcH) > 1650 ? 1280 : 768;
  const ratio = Math.min(1, maxSide / Math.max(srcW, srcH));
  const nw = Math.max(32, Math.round((srcW * ratio) / 32) * 32);
  const nh = Math.max(32, Math.round((srcH * ratio) / 32) * 32);

  const c = document.createElement('canvas');
  c.width = nw;
  c.height = nh;
  let d;
  try {
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw Object.assign(new Error('Canvas context unavailable'), { code: 'OCR_RETRYABLE' });
    }
    ctx.drawImage(sliceCanvas, 0, 0, nw, nh);
    d = ctx.getImageData(0, 0, nw, nh).data;
  } finally {
    c.width = 0;
    c.height = 0;
  }

  const plane = nw * nh;
  const alphaStep = Math.max(1, Math.floor(plane / 64));
  let hasAlpha = false;
  for (let i = 0; i < plane; i += alphaStep) {
    if (d[i * 4 + 3] > 0) { hasAlpha = true; break; }
  }
  if (!hasAlpha) {
    throw Object.assign(new Error('Blank canvas buffer detected'), { code: 'OCR_RETRYABLE' });
  }

  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    const r = d[i * 4] / 255;
    const g = d[i * 4 + 1] / 255;
    const b = d[i * 4 + 2] / 255;
    input[i] = (b - DET_MEAN[0]) / DET_STD[0];
    input[plane + i] = (g - DET_MEAN[1]) / DET_STD[1];
    input[2 * plane + i] = (r - DET_MEAN[2]) / DET_STD[2];
  }

  const outMap = await detSession.run({
    [detSession.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, nh, nw])
  });
  const prob = outMap[detSession.outputNames[0]].data;

  const visited = new Uint8Array(plane);
  const queue = new Int32Array(plane);
  const boxes = [];

  for (let start = 0; start < plane; start++) {
    if (prob[start] < 0.28 || visited[start]) continue;
    let qh = 0, qt = 0;
    visited[start] = 1;
    queue[qt++] = start;
    let minX = nw, maxX = 0, minY = nh, maxY = 0, cnt = 0, scoreSum = 0;
    while (qh < qt) {
      const cur = queue[qh++];
      const x = cur % nw;
      const y = (cur - x) / nw;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      cnt++;
      scoreSum += prob[cur];
      if (x > 0 && prob[cur - 1] >= 0.28 && !visited[cur - 1]) { visited[cur - 1] = 1; queue[qt++] = cur - 1; }
      if (x < nw - 1 && prob[cur + 1] >= 0.28 && !visited[cur + 1]) { visited[cur + 1] = 1; queue[qt++] = cur + 1; }
      if (y > 0 && prob[cur - nw] >= 0.28 && !visited[cur - nw]) { visited[cur - nw] = 1; queue[qt++] = cur - nw; }
      if (y < nh - 1 && prob[cur + nw] >= 0.28 && !visited[cur + nw]) { visited[cur + nw] = 1; queue[qt++] = cur + nw; }
    }
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw < 3 || bh < 3 || cnt < 6) continue;
    const meanScore = scoreSum / cnt;
    if (meanScore < 0.48) continue;

    // DBNet unclip expansion
    const area = bw * bh;
    const perim = 2 * (bw + bh);
    const dist = (area * 1.65) / Math.max(1, perim);
    const ux0 = Math.max(0, minX - dist * 0.95);
    const uy0 = Math.max(0, minY - dist * 0.90);
    const ux1 = Math.min(nw, maxX + 1 + dist * 0.95);
    const uy1 = Math.min(nh, maxY + 1 + dist * 0.90);

    boxes.push({
      x0: Math.round((ux0 * srcW) / nw),
      y0: Math.round((uy0 * srcH) / nh),
      x1: Math.round((ux1 * srcW) / nw),
      y1: Math.round((uy1 * srcH) / nh),
      score: meanScore
    });
  }
  return boxes;
}

async function recognizeBoxOnSlice(sliceCanvas, box, recBundle, langKey) {
  const ort = window.ort;
  const { session, meta } = recBundle;
  const srcW = sliceCanvas.width;
  const srcH = sliceCanvas.height;

  const sx0 = Math.max(0, box.x0 - 2);
  const sy0 = Math.max(0, box.y0 - 2);
  const sx1 = Math.min(srcW, box.x1 + 2);
  const sy1 = Math.min(srcH, box.y1 + 2);
  const cw = Math.max(4, sx1 - sx0);
  const ch = Math.max(4, sy1 - sy0);

  const rotateVertical = langKey === 'jp' && ch > cw * 1.45 && ch > 50;
  const effW = rotateVertical ? ch : cw;
  const effH = rotateVertical ? cw : ch;
  const targetH = meta.recH;
  const targetW = Math.max(16, Math.min(1024, Math.ceil(effW * (targetH / effH))));

  const c = document.createElement('canvas');
  c.width = targetW;
  c.height = targetH;
  let d;
  try {
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw Object.assign(new Error('Canvas context unavailable'), { code: 'OCR_RETRYABLE' });
    }

    if (rotateVertical) {
      ctx.translate(targetW / 2, targetH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(sliceCanvas, sx0, sy0, cw, ch, -targetH / 2, -targetW / 2, targetH, targetW);
    } else {
      ctx.drawImage(sliceCanvas, sx0, sy0, cw, ch, 0, 0, targetW, targetH);
    }

    d = ctx.getImageData(0, 0, targetW, targetH).data;
  } finally {
    c.width = 0;
    c.height = 0;
  }

  const plane = targetW * targetH;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    const r = d[i * 4] / 255;
    const g = d[i * 4 + 1] / 255;
    const b = d[i * 4 + 2] / 255;
    input[i] = (b - 0.5) / 0.5;
    input[plane + i] = (g - 0.5) / 0.5;
    input[2 * plane + i] = (r - 0.5) / 0.5;
  }

  const outMap = await session.run({
    [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, targetH, targetW])
  });
  const logits = outMap[session.outputNames[0]];
  const [, seqLen, numCls] = logits.dims;
  const data = logits.data;

  let text = '';
  let prevIdx = -1;
  let confSum = 0;
  let confCnt = 0;

  for (let t = 0; t < seqLen; t++) {
    const off = t * numCls;
    let bestIdx = 0;
    let bestVal = data[off];
    for (let k = 1; k < numCls; k++) {
      if (data[off + k] > bestVal) {
        bestVal = data[off + k];
        bestIdx = k;
      }
    }
    if (bestIdx !== 0 && bestIdx !== prevIdx) {
      text += meta.chars[bestIdx] || '';
      let prob = bestVal;
      if (prob > 1.001 || prob < 0) {
        // Logits not yet softmax-normalized: compute softmax probability for bestIdx
        let expSum = 0;
        for (let k = 0; k < numCls; k++) {
          expSum += Math.exp(data[off + k] - bestVal);
        }
        prob = 1 / Math.max(1, expSum);
      }
      confSum += prob;
      confCnt++;
    }
    prevIdx = bestIdx;
  }

  return {
    text: text.normalize('NFC').trim(),
    conf: confCnt ? confSum / confCnt : 0
  };
}

function buildSmartSlices(img) {
  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  if (imgH <= 2650) return [{ y: 0, h: imgH }];

  // Probe low-res vertical profile to cut cleanly along blank gutters whenever possible
  const probeW = 160;
  const probeH = Math.max(1, Math.min(4000, Math.round(imgH * (probeW / imgW))));
  const probeCanvas = document.createElement('canvas');
  probeCanvas.width = probeW;
  probeCanvas.height = probeH;
  const pctx = probeCanvas.getContext('2d', { willReadFrequently: true });
  pctx.drawImage(img, 0, 0, imgW, imgH, 0, 0, probeW, probeH);
  const pd = pctx.getImageData(0, 0, probeW, probeH).data;
  probeCanvas.width = 0;
  probeCanvas.height = 0;

  const rowRange = new Uint8Array(probeH);
  for (let py = 0; py < probeH; py++) {
    let minL = 255, maxL = 0;
    const off = py * probeW * 4;
    for (let px = 0; px < probeW; px++) {
      const i = off + px * 4;
      const lum = (pd[i] * 77 + pd[i + 1] * 150 + pd[i + 2] * 29) >> 8;
      if (lum < minL) minL = lum;
      if (lum > maxL) maxL = lum;
    }
    rowRange[py] = Math.min(255, maxL - minL);
  }

  const findCleanCutY = (targetY, minY, maxY) => {
    for (let offset = 0; offset <= 220; offset += 2) {
      const cands = offset === 0 ? [targetY] : [targetY - offset, targetY + offset];
      for (const cy of cands) {
        if (cy < minY || cy > maxY) continue;
        const py = Math.min(probeH - 1, Math.max(0, Math.floor((cy / imgH) * probeH)));
        if (rowRange[py] <= 16) return Math.round(cy);
      }
    }
    return null;
  };

  const slices = [];
  const sliceH = 1600;
  let y = 0;
  while (y < imgH) {
    if (y + sliceH >= imgH) {
      slices.push({ y, h: imgH - y });
      break;
    }
    const targetY = y + sliceH;
    const cutY = findCleanCutY(targetY, Math.max(y + 360, targetY - 220), Math.min(imgH - 1, targetY + 220));
    if (cutY !== null) {
      const h = Math.min(imgH - y, cutY - y);
      slices.push({ y, h });
      if (y + h >= imgH) break;
      y = Math.max(y + 200, cutY - 36);
    } else {
      slices.push({ y, h: sliceH });
      y = Math.max(y + 200, y + sliceH - 200);
    }
  }
  return slices;
}

/**
 * Full-page on-device PaddleOCR recognition + MangaX line-to-bubble grouping.
 * Returns normalized 0..1000 regions ready for contextual page-batch translation.
 */
export async function recognizePageWithPaddle(img, options = {}) {
  const { langKey = 'en', workerUrl = '', onProgress = null } = options;
  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;

  const detSession = await getDetSession(onProgress, workerUrl);
  const recBundle = await getRecSession(langKey, onProgress, workerUrl);

  const slices = buildSmartSlices(img);
  const pageGroups = [];
  const pageWatermarks = [];

  for (let sIdx = 0; sIdx < slices.length; sIdx++) {
    const { y, h } = slices[sIdx];
    onProgress?.(slices.length > 1
      ? `อ่านข้อความ Neural OCR ช่วงที่ ${sIdx + 1}/${slices.length}...`
      : 'อ่านข้อความ Neural OCR...');

    const sc = document.createElement('canvas');
    sc.width = imgW;
    sc.height = h;
    let sliceImgData, contours, rawLines;
    try {
      const sctx = sc.getContext('2d', { willReadFrequently: true });
      if (!sctx) {
        throw Object.assign(new Error('Canvas context unavailable'), { code: 'OCR_RETRYABLE' });
      }
      sctx.drawImage(img, 0, y, imgW, h, 0, 0, imgW, h);

      const detBoxes = await detectTextLinesOnSlice(sc, detSession);
      if (!detBoxes.length) continue;

      sliceImgData = sctx.getImageData(0, 0, imgW, h);
      contours = findEnclosedBubbleContours(sc);

      rawLines = [];
      for (const box of detBoxes) {
        const rec = await recognizeBoxOnSlice(sc, box, recBundle, langKey);
        if (!rec.text) continue;
        const cx = (box.x0 + box.x1) / 2;
        const cy = (box.y0 + box.y1) / 2;
        const inBubble = contours.some(
          (c) => c.area < imgW * h * 0.42 && cx >= c.x0 && cx <= c.x1 && cy >= c.y0 && cy <= c.y1
        );
        rawLines.push({
          x0: box.x0,
          y0: box.y0,
          x1: box.x1,
          y1: box.y1,
          text: rec.text,
          conf: rec.conf,
          inBubble
        });
      }
    } finally {
      sc.width = 0;
      sc.height = 0;
    }

    const filteredLines = filterOcrLines(rawLines, imgW, h, langKey);
    const grouped = groupOcrLinesIntoBubbles(filteredLines, {
      imgW,
      imgH: h,
      contours,
      imgData: sliceImgData
    });

    const sliceWms = extractWatermarkRegions(rawLines, imgW, h, grouped);
    for (const wm of sliceWms) {
      const fy0 = y + wm.y0;
      const fy1 = y + wm.y1;
      const area = Math.max(1, (wm.x1 - wm.x0) * (fy1 - fy0));
      const candWm = { x0: wm.x0, y0: fy0, x1: wm.x1, y1: fy1, text: wm.text, area };
      const dupIdx = pageWatermarks.findIndex((prev) => {
        const ix0 = Math.max(candWm.x0, prev.x0);
        const iy0 = Math.max(candWm.y0, prev.y0);
        const ix1 = Math.min(candWm.x1, prev.x1);
        const iy1 = Math.min(candWm.y1, prev.y1);
        if (ix1 <= ix0 || iy1 <= iy0) return false;
        return ((ix1 - ix0) * (iy1 - iy0)) / Math.min(candWm.area, prev.area) >= 0.35;
      });
      if (dupIdx === -1) {
        pageWatermarks.push(candWm);
      } else if (candWm.area > pageWatermarks[dupIdx].area) {
        pageWatermarks[dupIdx] = candWm;
      }
    }

    for (const g of grouped) {
      const fy0 = y + g.y0;
      const fy1 = y + g.y1;
      const clippedEdge = (y > 0 && g.y0 <= 4) || (y + h < imgH && g.y1 >= h - 4);
      const area = Math.max(1, (g.x1 - g.x0) * (fy1 - fy0));
      const cand = { ...g, y0: fy0, y1: fy1, area, clippedEdge };

      // Deduplicate across overlapping slices, preferring unclipped & more complete groups
      const matchIndices = [];
      for (let i = 0; i < pageGroups.length; i++) {
        const prev = pageGroups[i];
        const ix0 = Math.max(cand.x0, prev.x0);
        const iy0 = Math.max(cand.y0, prev.y0);
        const ix1 = Math.min(cand.x1, prev.x1);
        const iy1 = Math.min(cand.y1, prev.y1);
        if (ix1 > ix0 && iy1 > iy0) {
          const inter = (ix1 - ix0) * (iy1 - iy0);
          if (inter / Math.min(cand.area, prev.area) >= 0.38) {
            matchIndices.push(i);
          }
        }
      }
      if (!matchIndices.length) {
        pageGroups.push(cand);
      } else {
        const betterThan = (a, b) => {
          if (Boolean(a.clippedEdge) !== Boolean(b.clippedEdge)) return !a.clippedEdge;
          if (a.text.length !== b.text.length) return a.text.length > b.text.length;
          return a.area > b.area;
        };
        if (matchIndices.every((idx) => betterThan(cand, pageGroups[idx]))) {
          pageGroups[matchIndices[0]] = cand;
          for (let k = matchIndices.length - 1; k >= 1; k--) {
            pageGroups.splice(matchIndices[k], 1);
          }
        }
      }
    }
  }

  const normalized = pageGroups
    .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
    .map((g, idx) => ({
      id: `px_${idx}`,
      xmin: Math.max(0, Math.min(995, Math.round((g.x0 / imgW) * 1000))),
      ymin: Math.max(0, Math.min(995, Math.round((g.y0 / imgH) * 1000))),
      xmax: Math.max(5, Math.min(1000, Math.round((g.x1 / imgW) * 1000))),
      ymax: Math.max(5, Math.min(1000, Math.round((g.y1 / imgH) * 1000))),
      original: g.text,
      shape: g.shape,
      bgColor: g.bgColor,
      textColor: g.textColor
    }))
    .filter((b) => b.ymax > b.ymin + 3 && b.xmax > b.xmin + 3);

  const watermarks = pageWatermarks
    .map((wm) => ({
      xmin: Math.max(0, Math.min(997, Math.floor((wm.x0 / imgW) * 1000))),
      ymin: Math.max(0, Math.min(997, Math.floor((wm.y0 / imgH) * 1000))),
      xmax: Math.max(3, Math.min(1000, Math.ceil((wm.x1 / imgW) * 1000))),
      ymax: Math.max(3, Math.min(1000, Math.ceil((wm.y1 / imgH) * 1000))),
      text: wm.text
    }))
    .filter((w) => w.xmax > w.xmin + 2 && w.ymax > w.ymin + 2);

  const regions = resolveBubbleCollisions(normalized);
  return { regions, watermarks, width: imgW, height: imgH };
}

/**
 * Region OCR for the interactive "ลากกรอบแปลเฉพาะจุด" marquee tool.
 */
export async function recognizeRegionWithPaddle(sliceCanvas, options = {}) {
  const { langKey = 'en', workerUrl = '', onProgress = null } = options;
  const detSession = await getDetSession(onProgress, workerUrl);
  const recBundle = await getRecSession(langKey, onProgress, workerUrl);

  const cw = sliceCanvas.width;
  const ch = sliceCanvas.height;
  let detBoxes = await detectTextLinesOnSlice(sliceCanvas, detSession);
  if (!detBoxes.length) {
    // Fallback: recognize the user-drawn crop as a single line
    detBoxes = [{ x0: 0, y0: 0, x1: cw, y1: ch, score: 0.9 }];
  }

  const lines = [];
  for (const box of detBoxes) {
    const rec = await recognizeBoxOnSlice(sliceCanvas, box, recBundle, langKey);
    if (rec.text && rec.conf >= 0.45) {
      lines.push({ ...box, text: rec.text, conf: rec.conf, inBubble: true });
    }
  }
  lines.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  return lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();
}
