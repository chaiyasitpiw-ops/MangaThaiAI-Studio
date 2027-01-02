import { koreanEffect } from './slang.js';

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
  es: {
    label: 'Latin (PP-OCRv5)',
    recUrls: [
      'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/latin/rec.onnx',
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/latin_PP-OCRv3_rec/model.onnx'
    ],
    dictUrls: [
      'https://huggingface.co/monkt/paddleocr-onnx/resolve/main/languages/latin/dict.txt',
      'https://huggingface.co/deepghs/paddleocr/resolve/main/rec/latin_PP-OCRv3_rec/dict.txt'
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
  /^(?:(?:ca|a|e|[a-z]{1,2})?toon\d*|tr[o0]n\d*|(?:뉴|노|유)?[에엑]스?[툰트분문토톤]|(?:newxtoon|newtoki|manatoki|blacktoon|toonkor|booktoki|marumaru|asura|reaper|flame|luminous|mangadex|submanhwa).*|(?:뉴|마나|북)토끼.*)$/i;
const WATERMARK_ANYWHERE_RES = [
  /(?:[가기]장\s*[빠받][른를]|[가기]장[빠받][른를]).{0,14}(?:웹툰|미리보기|의문|일론|만화|[토로도][끼기])/i,
  /(?:웹툰\s*미리보기|미리보기\s*(?:뉴|마나|북|구|누|노)?\s*[토로도][끼기])/i,
  /(?:구?글|구을|글)\s*(?:검색|겸색|겸)\s*(?:뉴|마나|북)?[토로도]?[끼기]?/i,
  /(?:검색\s*뉴|뉴\s*토끼|마나\s*토끼|북\s*토끼|밤\s*토끼|[뉴노누마북밤구][토로도][끼기])/i,
  /(?:newtoki|manatoki|booktoki|bamtoki|newxtoon|xtoon|newtoon|toonkor|blacktoon|hoducomics|funbe|agitoon|wolfdotcom|marumaru|colamanga|baozimh|manhuagui|kuaikan|submanhwa)\d*/i,
  /(?:호두코믹스|펀비|아지툰|늑대닷컴|툰코|블랙툰|조아툰|오케이툰|카피툰|마루마루|와우코믹스|뉴엑스[툰트분문토톤]|노엑스[툰트분문토톤]|유엑스[툰트분문토톤]|에툰)/i,
  /(?:asura\s*scans?|asuracomic|reaper\s*scans?|flame\s*(?:scans?|comics?)|luminous\s*scans?|void\s*scans?|hive\s*toons?|rizz\s*fables?|manhuaplus|submanhwa(?:\.(?:com|net))?|discord\.gg\/\S+|(?:read|leer)\s+(?:only\s+|solo\s+)?(?:at|on|en)\s+[a-z0-9.-]+)/i
];
const WATERMARK_CORNER_FRAGMENT_RE =
  /^(?:가장빠른|기장빠른|기장받를|미리보기|일론|웹툰|구?글검색|구을검색|글검색|구글겸|겸색|검색뉴|검색|로끼|구로끼|토끼|뉴토|뉴토끼|마나토끼|북토끼)$/i;
const WATERMARK_DOMAIN_RE =
  /(?:https?:\/\/|www\.|\.(?:com|net|org|xyz|top|kr|jp|io|gg)\b)/i;

const SHORT_VALID_WORDS_EN = new Set([
  'no', 'ok', 'oh', 'ah', 'ha', 'go', 'hi', 'yes', 'why', 'who', 'how',
  'hey', 'run', 'die', 'now', 'you', 'wow', 'ugh', 'huh', 'hmm', 'oof', 'yay',
  'to', 'of', 'in', 'on', 'is', 'it', 'at', 'by', 'we', 'he', 'me', 'my',
  'us', 'up', 'so', 'do', 'be', 'as', 'or', 'if', 'an', 'am', 'eh', 'ow',
  'uh', 'um', 'lv', 'hp', 'mp', 'sp', 'vs', 'mr', 'ms', 'dr',
  'si', 'sí', 'ya', 'ay', 'yo', 'tu', 'tú', 'el', 'él', 'mi', 'te', 'se',
  'lo', 'la', 'un', 'en', 'de', 'es', 'ni', 'su', 'al', 've', 'va', 'ir',
  'di', 'vi', 'eu', 'oi', 'ja', 'du', 'ou', 'da', 'đi', 'em', 'ai', 'je', 'il'
]);

// ─── RUNTIME SINGLETONS (lazy-initialized inside browser only) ───────────────

let ortScriptPromise = null;
let detSessionPromise = null;
let currentRecLang = null;
let currentRecSession = null;
let currentRecMeta = null;
let recLoadPromise = null;
const memoryModelCache = new Map();

const makeCanvas = () => typeof document === 'undefined' ? new OffscreenCanvas(1,1) : document.createElement('canvas');

function loadOrtRuntime() {
  if (typeof importScripts === 'function') {
    if (!globalThis.ort) importScripts(ORT_CDN);
    globalThis.ort.env.wasm.wasmPaths = ORT_WASM_BASE;
    globalThis.ort.env.wasm.numThreads = 1;
    return Promise.resolve(globalThis.ort);
  }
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

export async function fetchWithModelCache(urls, kind = 'arrayBuffer', onProgress = null, workerUrl = '', idleMs = 9000) {
  let cache = null;
  if (typeof caches !== 'undefined') {
    try { cache = await caches.open(MODEL_CACHE_NAME); } catch {}
  }

  for (const url of urls) {
    try {
      if (kind === 'text' && memoryModelCache.has(url)) {
        return memoryModelCache.get(url);
      }
      if (cache) {
        const hit = await cache.match(url);
        if (hit && hit.ok) {
          const val = kind === 'text' ? await hit.text() : await hit.arrayBuffer();
          if (kind === 'text') memoryModelCache.set(url, val);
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
    const controller = new AbortController();
    let timer;
    const heartbeat = () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), idleMs);
    };
    try {
      const label = kind === 'text' ? 'พจนานุกรม' : urls === DET_MODEL_URLS ? 'ตรวจจับข้อความ' : 'อ่านภาษา';
      const start = performance.now();
      let last = start, loaded = 0;
      const update = text => onProgress?.('โหลด OCR · ' + label + ' ' + text + ' · ' + Math.round((performance.now()-start)/1000) + ' วิ');
      update(lastErr ? 'เปลี่ยนแหล่งดาวน์โหลด' : '…');
      heartbeat();
      const res = await fetch(fetchUrl, { mode: 'cors', signal:controller.signal });
      if (!res.ok || res.headers.get('content-type')?.includes('text/html')) throw Error('HTTP '+res.status);
      const total = Number(res.headers.get('content-length'));
      const reader = res.body?.getReader();
      if (!reader) throw Error('ไม่มีข้อมูลโมเดล');
      const parts = [];
      for (;;) {
        const {value,done} = await reader.read();
        if (done) break;
        parts.push(value);
        loaded += value.byteLength;
        heartbeat();
        if (performance.now()-last >= 300) {
          last = performance.now();
          update(total ? Math.min(99, Math.floor(loaded*100/total))+'%' : (loaded/1048576).toFixed(1)+' MB');
        }
      }
      clearTimeout(timer);
      if (!loaded) throw Error('ไฟล์ว่าง');
      const blob = new Blob(parts);
      const val = kind === 'text' ? await blob.text() : await blob.arrayBuffer();
      if (kind === 'text' && !val.trim()) throw Error('พจนานุกรมไม่ถูกต้อง');
      if (cache) {
        try { await cache.put(cacheKey, new Response(blob)); } catch {}
      }
      if (kind === 'text') memoryModelCache.set(cacheKey, val);
      update('100%');
      return val;
    } catch (err) {
      controller.abort();
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('ดาวน์โหลดโมเดล OCR ไม่สำเร็จ');
}

function disposeTensorMap(map) {
  if (!map || typeof map !== 'object') return;
  for (const t of Object.values(map)) {
    try { t?.dispose?.(); } catch {}
  }
}

async function getDetSession(onProgress, workerUrl = '') {
  if (detSessionPromise) return detSessionPromise;
  detSessionPromise = (async () => {
    const [ort, buf] = await Promise.all([loadOrtRuntime(),fetchWithModelCache(DET_MODEL_URLS, 'arrayBuffer', onProgress, workerUrl)]);
    onProgress?.('เตรียมตัวตรวจจับข้อความ (PaddleOCR)...');
    return ort.InferenceSession.create(new Uint8Array(buf), { executionProviders: ['wasm'] });
  })().catch((err) => {
    detSessionPromise = null;
    throw err;
  });
  return detSessionPromise;
}

async function recognitionFiles(entry, onProgress, workerUrl) {
  // The class index maps to the dictionary of this exact recognizer version.
  let lastError;
  for (let i=0; i<entry.recUrls.length; i++) {
    try {
      return await Promise.all([
        fetchWithModelCache([entry.recUrls[i]], 'arrayBuffer', onProgress, workerUrl),
        fetchWithModelCache([entry.dictUrls[i]], 'text', onProgress, workerUrl)
      ]);
    } catch (error) { lastError = error; }
  }
  throw lastError;
}

async function getRecSession(langKey, onProgress, workerUrl = '', detector) {
  const key = ['pt','id','vi','fr','de'].includes(langKey) ? 'es' : OCR_MODEL_REGISTRY[langKey] ? langKey : 'en';
  if (currentRecLang === key && currentRecSession && currentRecMeta) {
    return { session: currentRecSession, meta: currentRecMeta };
  }
  if (recLoadPromise && currentRecLang === key) return recLoadPromise;

  const entry = OCR_MODEL_REGISTRY[key];
  const targetLang = key;
  currentRecLang = targetLang;
  const loadToken = Symbol(targetLang);
  getRecSession._token = loadToken;
  recLoadPromise = (async () => {
    const ort = await loadOrtRuntime();
    if (currentRecSession) {
      try { await currentRecSession.release?.(); } catch {}
      currentRecSession = null;
      currentRecMeta = null;
    }
    // Overlap file transfers but serialize ONNX initialization on the same WASM runtime.
    const [[recBuf, dictText]] = await Promise.all([recognitionFiles(entry, onProgress, workerUrl), detector]);
    onProgress?.(`เตรียมโมเดลอ่านภาษา (${entry.label})...`);
    const sess = await ort.InferenceSession.create(new Uint8Array(recBuf), { executionProviders: ['wasm'] });
    if (getRecSession._token !== loadToken || currentRecLang !== targetLang) {
      try { await sess.release?.(); } catch {}
      throw Object.assign(new Error('OCR language switched'), { code: 'OCR_CANCELLED' });
    }

    const dictLines = String(dictText || '').replace(/\r/g, '').split('\n');
    while (dictLines.length && dictLines[dictLines.length - 1] === '') dictLines.pop();

    // Probe input height (48 vs 32) and output vocab dimension
    let recH = 48;
    let recClasses = 0;
    let probe = null;
    let out = null;
    try {
      probe = new ort.Tensor('float32', new Float32Array(3 * 48 * 64), [1, 3, 48, 64]);
      out = await sess.run({ [sess.inputNames[0]]: probe });
      recClasses = out[sess.outputNames[0]].dims[2];
    } catch {
      probe?.dispose?.();
      disposeTensorMap(out);
      probe = null;
      out = null;
      recH = 32;
      probe = new ort.Tensor('float32', new Float32Array(3 * 32 * 64), [1, 3, 32, 64]);
      out = await sess.run({ [sess.inputNames[0]]: probe });
      recClasses = out[sess.outputNames[0]].dims[2];
    } finally {
      try { probe?.dispose?.(); } catch {}
      disposeTensorMap(out);
    }

    const chars = [''].concat(dictLines);
    if (recClasses === chars.length + 1) chars.push(' ');

    if (getRecSession._token !== loadToken || currentRecLang !== targetLang) {
      try { await sess.release?.(); } catch {}
      throw Object.assign(new Error('OCR language switched'), { code: 'OCR_CANCELLED' });
    }
    currentRecSession = sess;
    currentRecMeta = { recH, recClasses, chars };
    return { session: sess, meta: currentRecMeta };
  })().catch((err) => {
    if (getRecSession._token === loadToken) {
      currentRecLang = null;
      recLoadPromise = null;
    }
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

export function loadedPaddleLanguage() {
  return currentRecSession && currentRecMeta ? OCR_MODEL_REGISTRY[currentRecLang]?.label : null;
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

export function isWatermarkText(text, pos = null, imgW = 720, imgH = 2500) {
  const clean = String(text || '').trim();
  const compact = clean.replace(/\s+/g, '');
  if (!compact) return false;
  if (WATERMARK_RE.test(compact) || WATERMARK_DOMAIN_RE.test(compact)) return true;
  if (compact.length <= 36 && WATERMARK_ANYWHERE_RES.some((re) => re.test(clean) || re.test(compact))) return true;
  // Partial logo strings like "TOON 뉴엑스툰", "CA TOON", "ATOON", "ETOON", "NEWXTOON5", "TOONKOR"
  if (/(?:^|\b)(?:new|ca|a|e|x)?toon\d*(?:\b|$)/i.test(clean) && compact.length <= 18) return true;
  if (/^(?:newxtoon|xtoon|newtoon|toonkor|blacktoon|mangat)\d*$/i.test(compact)) return true;
  if (/뉴엑스[툰트분문토톤]|노엑스[툰트분문토톤]|유엑스[툰트분문토톤]|에툰/.test(compact)) return true;
  if (pos && !pos.inBubble) {
    const inRightCorner = (pos.x1 ?? 0) >= imgW * 0.78 && ((pos.y1 ?? 0) >= imgH - 260 || (pos.y0 ?? 9999) <= 260);
    if (inRightCorner && compact.length <= 16 && WATERMARK_CORNER_FRAGMENT_RE.test(compact)) {
      return true;
    }
  }
  return false;
}

/**
 * Extract bounding boxes of detected site watermarks (plus paired logo tags and directional mascot art)
 * so canvas rendering can seamlessly erase them without disturbing actual comic dialogue.
 */
export function extractWatermarkRegions(rawLines, imgW = 720, imgH = 2500, dialogueBoxes = []) {
  if (!Array.isArray(rawLines) || !rawLines.length) return [];

  const matched = new Set();
  rawLines.forEach((line, idx) => {
    if (!isWatermarkText(line?.text, line, imgW, imgH)) return;
    matched.add(idx);
    const lx0 = line.x0 ?? 0;
    const lx1 = line.x1 ?? 0;
    const ly0 = line.y0 ?? 0;
    const ly1 = line.y1 ?? 0;
    rawLines.forEach((other, j) => {
      if (j === idx || matched.has(j) || !other) return;
      const oh = (other.y1 ?? 0) - (other.y0 ?? 0);
      if (oh > 56) return;
      const xOverlap = Math.min(lx1, other.x1 ?? 0) - Math.max(lx0, other.x0 ?? 0);
      const minW = Math.max(1, Math.min(lx1 - lx0, (other.x1 ?? 0) - (other.x0 ?? 0)));
      const yGap = Math.max(0, Math.max(ly0, other.y0 ?? 0) - Math.min(ly1, other.y1 ?? 0));
      if ((xOverlap >= minW * 0.20 || Math.abs((lx0 + lx1) / 2 - ((other.x0 ?? 0) + (other.x1 ?? 0)) / 2) <= 75) && yGap <= 38) {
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
        if (xGap <= 48 && yGap <= 42) {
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
    const bwWm = Math.max(12, x1 - x0);
    const bh = Math.max(8, y1 - y0);

    const isNewtoki =
      /(?:가장\s*빠른|가장빠른|기장|미리보기|의문|일론|구?글검색|구을검색|글검색|구글겸|검색뉴|로끼|구로끼|토끼|뉴토|마나토|북토|밤토|toki)/i.test(box.text) ||
      (x1 >= imgW * 0.78 && y1 >= imgH - 260);

    const candRects = [];
    if (isNewtoki) {
      const expandUp = Math.round(Math.min(220, Math.max(175, bwWm * 1.0, bh * 3.3)));
      const expandSideL = Math.round(Math.min(34, bwWm * 0.18));
      let candX0 = Math.max(0, x0 - expandSideL);
      let candX1 = (imgW - x1 <= 72) ? imgW : Math.min(imgW, x1 + 48);
      let candY0 = Math.max(0, y0 - expandUp);
      const candY1 = (imgH - y1 <= 72) ? imgH : Math.min(imgH, y1 + Math.round(Math.min(54, bh * 1.1)));

      let splitDbY1 = null;
      let upperMinX = candX0;
      for (const db of dBoxes) {
        const coreThresh = Math.min(48, bwWm * 0.35);
        const coreXOv = Math.min(x1, db.x1) - Math.max(x0, db.x0);
        const yOv = Math.min(candY1 + 5, db.y1) - Math.max(candY0 - 5, db.y0);
        if (yOv > 10 && db.x1 <= x0 + coreThresh && db.x1 + 10 > candX0) {
          if (db.y1 <= y0) {
            splitDbY1 = Math.max(splitDbY1 ?? 0, db.y1);
            upperMinX = Math.max(upperMinX, db.x1 + 10);
          } else {
            candX0 = Math.max(candX0, db.x1 + 10);
          }
        } else if (coreXOv > coreThresh && db.y1 <= y0 && db.y1 + 10 > candY0) {
          candY0 = Math.max(candY0, Math.min(y0, db.y1 + 10));
        }
        if (yOv > 10 && db.x0 >= x1 - coreThresh && db.x0 - 10 < candX1) {
          candX1 = Math.min(candX1, Math.max(x1, db.x0 - 10));
        }
      }

      if (splitDbY1 !== null && upperMinX > candX0 + 4 && splitDbY1 + 10 <= y0 + 2) {
        const upperY1 = Math.max(candY0 + 10, Math.min(y0 + 2, splitDbY1 + 14));
        if (candX1 > upperMinX + 16 && upperY1 > candY0 + 8) {
          candRects.push({ x0: upperMinX, y0: candY0, x1: candX1, y1: upperY1 });
        }
        candRects.push({ x0: candX0, y0: Math.max(candY0, splitDbY1 + 10), x1: candX1, y1: candY1 });
      } else {
        candRects.push({ x0: candX0, y0: candY0, x1: candX1, y1: candY1 });
      }
    } else if (/(?:toon|뉴엑스|노엑스|유엑스|에툰)/i.test(box.text)) {
      const expandLeft = Math.round(Math.min(110, bh * 1.15));
      let candX0 = Math.max(0, x0 - expandLeft);
      let candY0 = y0;
      let candY1 = y1;
      const hasEnToon = /toon/i.test(box.text);
      const hasKrToon = /뉴엑스|노엑스|유엑스/.test(box.text);
      if (hasEnToon && !hasKrToon && bh <= 52) {
        candY1 = Math.min(imgH, y1 + Math.round(Math.min(34, Math.max(14, bh * 0.65))));
      } else if (hasKrToon && !hasEnToon && bh <= 40) {
        candY0 = Math.max(0, y0 - Math.round(Math.min(48, Math.max(18, bh * 1.25))));
      }
      for (const db of dBoxes) {
        const yOverlap = Math.min(candY1 + 5, db.y1) - Math.max(candY0 - 5, db.y0);
        if (yOverlap > 0 && db.x1 <= x0 && db.x1 + 10 > candX0) {
          candX0 = Math.max(candX0, Math.min(x0, db.x1 + 10));
        }
        const xOverlap = Math.min(x1 + 5, db.x1) - Math.max(candX0 - 5, db.x0);
        if (xOverlap > 0) {
          if (hasEnToon && !hasKrToon && db.y0 >= y1 && db.y0 - 10 < candY1) {
            candY1 = Math.max(y1, db.y0 - 10);
          }
          if (hasKrToon && !hasEnToon && db.y1 <= y0 && db.y1 + 10 > candY0) {
            candY0 = Math.min(y0, db.y1 + 10);
          }
        }
      }
      candRects.push({ x0: candX0, y0: candY0, x1, y1: candY1 });
    } else {
      candRects.push({ x0, y0, x1, y1 });
    }

    const padX = 6;
    const padY = 5;
    for (const r of candRects) {
      const rx0 = Math.max(0, Math.floor(r.x0 - padX));
      const ry0 = Math.max(0, Math.floor(r.y0 - padY));
      const rx1 = Math.min(imgW, Math.ceil(r.x1 + padX));
      const ry1 = Math.min(imgH, Math.ceil(r.y1 + padY));
      if (rx1 <= rx0 + 4 || ry1 <= ry0 + 4) continue;

      const touchesDialogue = dBoxes.some((db) => {
        const ix0 = Math.max(rx0, db.x0);
        const iy0 = Math.max(ry0, db.y0);
        const ix1 = Math.min(rx1, db.x1);
        const iy1 = Math.min(ry1, db.y1);
        if (ix1 <= ix0 || iy1 <= iy0) return false;
        return ((ix1 - ix0) * (iy1 - iy0)) / db.area > 0.15;
      });
      if (touchesDialogue) continue;

      out.push({ x0: rx0, y0: ry0, x1: rx1, y1: ry1, text: box.text });
    }
  }
  return out;
}

// Spaced lettering such as 찰 칵 can arrive as separate detection boxes.
// Join only adjacent, similarly sized glyphs on one baseline outside a balloon.
function joinEffectGlyphs(lines) {
  const candidates = lines.filter(l => !l.inBubble && /^[가-힣]$/u.test(l.text?.trim())
    && Number(l.conf ?? 1) >= .75 && Math.abs(l.angle || 0) < .08)
    .sort((a,b) => a.x0 - b.x0);
  const joined = new Map();
  const consumed = new Set();
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i];
    if (consumed.has(a)) continue;
    const h = a.y1 - a.y0;
    for (let j = i + 1; j < candidates.length; j++) {
      const b = candidates[j];
      if (b.x0 - a.x1 > h * .95) break;
      if (consumed.has(b) || b.x0 < a.x1 - h * .15 ||
          Math.abs(b.y0 - a.y0) > h * .35 || Math.abs(b.y1 - a.y1) > h * .35 ||
          Math.abs(b.y1 - b.y0 - h) > h * .35) continue;
      const text = a.text.trim() + b.text.trim();
      if (koreanEffect(text)) {
        joined.set(a, { x0:a.x0, x1:b.x1, y0:Math.min(a.y0,b.y0), y1:Math.max(a.y1,b.y1),
          text, conf:Math.min(a.conf ?? 1,b.conf ?? 1), inBubble:false, glyphs:[a,b] });
        consumed.add(b);
      }
      break;
    }
  }
  return lines.filter(l => !consumed.has(l)).map(l => joined.get(l) || l);
}

/**
 * Filter detected OCR lines: remove site watermarks (+ paired logo labels),
 * wall-clock/stray numbers, pure punctuation, low-confidence background noise,
 * short Latin background props in CJK manga, and giant distorted SFX while keeping
 * valid 1-char Hangul/CJK dialogue (including edge-clipped bubbles) & small crisp SFX.
 */
export function filterOcrLines(lines, imgW = 720, imgH = 2500, langKey = '') {
  if (!Array.isArray(lines) || !lines.length) return [];

  // 1. Identify watermarks + paired labels within 38px vertical distance and overlapping X
  const dropIdx = new Set();
  lines.forEach((line, idx) => {
    if (isWatermarkText(line.text, line, imgW, imgH)) {
      dropIdx.add(idx);
      const lx0 = line.x0, lx1 = line.x1, ly0 = line.y0, ly1 = line.y1;
      lines.forEach((other, j) => {
        if (j === idx || dropIdx.has(j)) return;
        const oh = other.y1 - other.y0;
        if (oh > 56) return;
        const xOverlap = Math.min(lx1, other.x1) - Math.max(lx0, other.x0);
        const minW = Math.max(1, Math.min(lx1 - lx0, other.x1 - other.x0));
        const yGap = Math.max(0, Math.max(ly0, other.y0) - Math.min(ly1, other.y1));
        if ((xOverlap >= minW * 0.20 || Math.abs((lx0 + lx1) / 2 - (other.x0 + other.x1) / 2) <= 75) && yGap <= 38) {
          dropIdx.add(j);
        }
      });
    }
  });

  const isCjkLang = ['kr', 'ko', 'jp', 'ja', 'cn', 'zh'].includes(langKey);
  const korean = ['kr', 'ko', 'auto'].includes(langKey);
  const clean = lines.filter((_, i) => !dropIdx.has(i));
  const kept = [];
  for (const line of korean ? joinEffectGlyphs(clean) : clean) {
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
    const latinChars = text.match(/[a-zA-Z\u00C0-\u024F\u1E00-\u1EFF]/g) || [];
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
    const nonSpaceLen = text.replace(/[\s¡¿]/g, '').length;
    if (nonSpaceLen > 0 && alnumCount / nonSpaceLen < 0.35 && cjkChars.length === 0) continue;

    const orientedH = Number(line.obbH || lineH);
    const isOrientedUiTag = Math.abs(line.angle || 0) >= 0.075 && conf >= 0.90 && latinChars.length >= 4 && orientedH <= imgW * 0.11;
    const isBracketedTag = /^<[^<>]{2,18}>$|^\[[^\[\]]{2,24}\]$/.test(text) && conf >= 0.85;
    const isRpgStat = /\b(?:LV|HP|MP|SP|EXP)\b.*\d|\d.*\b(?:LV|HP|MP|SP|EXP)\b/i.test(text);
    const words = text.split(/\s+/).filter(Boolean);
    const cleanChars = text.replace(/[\s.,!?'"~…·\-:;()¡¿]/g, '').length;

    // Keep legible Korean lettering larger than a normal speech line, but
    // never relax the logo guard for unknown words or low-confidence noise.
    const effect = korean && !inBubble && conf >= (cleanChars === 1 ? .85 : .72)
      && lineH <= imgW * .22 && lineW <= imgW * .78 && koreanEffect(text);
    if (effect) {
      kept.push({ ...line, text, conf, inBubble, lineW, lineH, koreanSfx: true });
      continue;
    }

    // Reject oversized single-line artwork blobs even if inside a large contour
    if (lineW > imgW * 0.40 && lineH > imgW * 0.26) continue;

    // Oversized non-bubble graphic/logo guards (giant stylized letters / title splash art)
    if (!inBubble && !isOrientedUiTag && !isBracketedTag) {
      if (lineH > imgW * 0.145) continue;
      if (lineH > imgW * 0.105 && cleanChars <= 8) continue;
    }

    // Latin validation (single letters like 'K', CJK props, stylized logo fragments & vowel-less OCR gibberish)
    if (cjkChars.length === 0 && cyrillicChars.length === 0) {
      if (latinChars.length === 1) continue;
      if (isCjkLang && !inBubble && !isOrientedUiTag && !isBracketedTag && latinChars.length <= 6 && !/\s/.test(text)) continue;

      const cleanAlpha = text.replace(/[^a-zA-Z\u00C0-\u024F\u1E00-\u1EFF]/g, '');
      const cleanAlphaLower = cleanAlpha.toLowerCase();
      if (latinChars.length === 2 && !inBubble && !SHORT_VALID_WORDS_EN.has(cleanAlphaLower)) {
        continue;
      }

      if (!inBubble && !isOrientedUiTag && !isBracketedTag) {
        const aspect = lineW / lineH;
        if (cleanChars >= 5 && aspect < 1.35) continue;
        if (cleanChars >= 3 && aspect < 0.95) continue;
        if (cleanChars <= 4 && lineH > imgW * 0.085) continue;

        if (words.length === 1 && !isRpgStat) {
          if (conf < 0.80) continue;
          if (latinChars.length === 2) {
            const hasQuote = /['"“”‘’]/.test(text);
            if (!SHORT_VALID_WORDS_EN.has(cleanAlphaLower) || conf < 0.86 || lineH > imgW * 0.065 || hasQuote) {
              continue;
            }
          }
          if (
            latinChars.length >= 3 &&
            !/[aeiouy]/i.test(text.normalize('NFD')) &&
            !/^(?:sh+h*|h+m+|z+z+|tsk|tch|gr+r*|br+r*|ps+h*|pff+t*|mm+m*|ngh+|ffs|wtf|omg|lv|hp|mp|sp|exp|npc|pvp|rpg|sfx|mr|ms|mrs|dr|vs|tv|pc|vr|id|pm|am)$/i.test(cleanAlphaLower)
          ) {
            continue;
          }
          if (/[a-z\u00DF-\u00F6\u00F8-\u00FF][A-Z\u00C0-\u00D6\u00D8-\u00DE]/.test(cleanAlpha)) continue;
          if (/[bcdfghjklmnpqrstvwxz]{5,}/i.test(cleanAlpha) && !/([a-z])\1\1/i.test(cleanAlpha)) {
            continue;
          }
        }
      }
    }

    // Giant or noisy 1-2 char SFX outside bubbles (preserve edge-clipped 1-char dialogue)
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

  const work = makeCanvas();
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
  const pastelMask = new Uint8Array(total);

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
    if (l >= 180 && l < 225 && chroma <= 90) pastelMask[i] = 1;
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
      let inkCount = 0;
      for (let ly = 0; ly < bh; ly++) {
        for (let lx = 0; lx < bw; lx++) {
          if (!outside[(ly + 1) * pw + (lx + 1)]) {
            rowCounts[ly]++; colCounts[lx]++; innerTotal++;
            const l = lum[(minY + ly) * gw + (minX + lx)];
            if (isDark ? l >= 180 : l <= 160) {
              inkCount++;
              rowInk[ly]++; colInk[lx]++;
            }
          }
        }
      }
      if (!innerTotal || inkCount < 8) continue;
      const inkRatio = inkCount / innerTotal;
      if (inkRatio < (isDark ? 0.012 : 0.005) || inkRatio > 0.52) continue;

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

  const baseContours = [...scanMask(whiteMask, false), ...scanMask(darkMask, true)];
  const pastelContours = scanMask(pastelMask, false).filter((pc) => {
    const pArea = Math.max(1, (pc.x1 - pc.x0) * (pc.y1 - pc.y0));
    return !baseContours.some((bc) => {
      const ix0 = Math.max(pc.x0, bc.x0);
      const iy0 = Math.max(pc.y0, bc.y0);
      const ix1 = Math.min(pc.x1, bc.x1);
      const iy1 = Math.min(pc.y1, bc.y1);
      if (ix1 <= ix0 || iy1 <= iy0) return false;
      const bArea = Math.max(1, (bc.x1 - bc.x0) * (bc.y1 - bc.y0));
      return ((ix1 - ix0) * (iy1 - iy0)) / Math.min(pArea, bArea) >= 0.5;
    });
  });
  return [...baseContours, ...pastelContours];
}

// ─── PIXEL BACKDROP SAMPLING & DIVIDER GUARD ────────────────────────────────

function sampleBackdropAtBox(imgData, imgW, imgH, x0, y0, x1, y1) {
  const data = imgData.data;
  const rx0 = Math.max(0, Math.floor(x0 - 4));
  const ry0 = Math.max(0, Math.floor(y0 - 4));
  const rx1 = Math.min(imgW - 1, Math.ceil(x1 + 4));
  const ry1 = Math.min(imgH - 1, Math.ceil(y1 + 4));

  const samples = [];
  const samplePx = (px, py) => {
    const idx = (py * imgW + px) * 4;
    const r = data[idx], g = data[idx + 1], b = data[idx + 2];
    samples.push({ r, g, b, l: 0.299 * r + 0.587 * g + 0.114 * b });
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
  if (!samples.length) {
    return { avgLum: 255, stdDev: 0, chroma: 0, bgHex: '#ffffff', textColor: '#111111' };
  }
  samples.sort((a, b) => a.l - b.l);
  const paper = samples[samples.length >> 1];
  let chosen;
  if (paper.l >= 220 || paper.l <= 45) {
    const matching = samples.filter((s) => Math.abs(s.l - paper.l) <= 28);
    if (matching.length >= samples.length * 0.5) {
      chosen = matching;
    }
  }
  if (!chosen) {
    const lo = Math.floor(samples.length * 0.25);
    const hi = Math.max(lo + 1, Math.ceil(samples.length * 0.75));
    chosen = samples.slice(lo, hi);
  }
  let rSum = 0, gSum = 0, bSum = 0;
  for (const s of chosen) {
    rSum += s.r; gSum += s.g; bSum += s.b;
  }
  const cnt = chosen.length;
  const r = Math.round(rSum / cnt);
  const g = Math.round(gSum / cnt);
  const b = Math.round(bSum / cnt);
  const avgLum = 0.299 * r + 0.587 * g + 0.114 * b;
  let varSum = 0;
  for (const s of chosen) varSum += (s.l - avgLum) ** 2;
  const stdDev = Math.sqrt(varSum / cnt);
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

function hasVerticalDivider(imgData, imgW, imgH, x1A, x0B, y0, y1, bgLum) {
  if (!imgData || x0B - x1A <= 3) return false;
  const data = imgData.data;
  const sx0 = Math.max(0, Math.floor(x1A + 1));
  const sx1 = Math.min(imgW - 1, Math.floor(x0B - 1));
  const sy0 = Math.max(0, Math.floor(y0));
  const sy1 = Math.min(imgH - 1, Math.ceil(y1));
  if (sy1 - sy0 < 8 || sx1 < sx0) return false;
  const totalRows = Math.floor((sy1 - sy0) / 2) + 1;
  for (let x = sx0; x <= sx1; x++) {
    let wallCount = 0;
    for (let y = sy0; y <= sy1; y += 2) {
      const idx = (y * imgW + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (Math.abs(lum - bgLum) >= 62) wallCount++;
    }
    if (wallCount / totalRows > 0.70) return true;
  }
  return false;
}

/**
 * Pre-merge horizontally split text-detector boxes on the same baseline BEFORE recognition,
 * preventing single English words like "- CHAPTER 343 -" from being cut into "- CHAPT" / "ER 343 -".
 */
export function mergeSplitDetBoxes(boxes, options = {}) {
  if (!Array.isArray(boxes) || boxes.length < 2) return Array.isArray(boxes) ? boxes : [];
  const {
    imgW = 720,
    imgH = 2500,
    contours = [],
    imgData = null
  } = options;

  const sliceArea = Math.max(1, imgW * imgH);
  const findContourIdx = (box) => {
    const cx = (box.x0 + box.x1) / 2;
    const cy = (box.y0 + box.y1) / 2;
    let bestIdx = -1;
    let bestArea = Infinity;
    for (let idx = 0; idx < contours.length; idx++) {
      const c = contours[idx];
      if ((c.area ?? ((c.x1 - c.x0) * (c.y1 - c.y0))) >= sliceArea * 0.42) continue;
      if (cx >= c.x0 && cx <= c.x1 && cy >= c.y0 && cy <= c.y1) {
        const area = c.area ?? ((c.x1 - c.x0) * (c.y1 - c.y0));
        if (area < bestArea) {
          bestArea = area;
          bestIdx = idx;
        }
      }
    }
    return bestIdx;
  };

  const tilted = [];
  const axis = [];
  for (const b of boxes) {
    if (!b) continue;
    if (Math.abs(b.angle || 0) >= 0.075) {
      tilted.push(b);
    } else {
      const bd = imgData ? sampleBackdropAtBox(imgData, imgW, imgH, b.x0, b.y0, b.x1, b.y1) : null;
      axis.push({
        ...b,
        contourIdx: findContourIdx(b),
        bgLum: bd ? bd.avgLum : null
      });
    }
  }

  axis.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const merged = [];

  for (const next of axis) {
    const hB = Math.max(1, next.y1 - next.y0);
    const wB = Math.max(1, next.x1 - next.x0);
    const cyB = (next.y0 + next.y1) / 2;
    let mergedInto = false;

    for (let i = merged.length - 1; i >= 0; i--) {
      const cur = merged[i];
      if (cur.contourIdx !== next.contourIdx) continue;
      const hA = Math.max(1, cur.y1 - cur.y0);
      const wA = Math.max(1, cur.x1 - cur.x0);
      if (hA > wA * 1.45 || hB > wB * 1.45) continue;
      if (Math.max(hA, hB) / Math.max(1, Math.min(hA, hB)) > 1.38) continue;

      const vertOverlap = Math.min(cur.y1, next.y1) - Math.max(cur.y0, next.y0);
      if (vertOverlap < 0.62 * Math.min(hA, hB)) continue;
      const cyA = (cur.y0 + cur.y1) / 2;
      if (Math.abs(cyA - cyB) > 0.28 * Math.max(hA, hB)) continue;

      const horizGap = Math.max(next.x0 - cur.x1, cur.x0 - next.x1);
      if (horizGap < -0.35 * Math.min(wA, wB) || horizGap > Math.max(hA, hB) * 0.65) continue;

      const newX0 = Math.min(cur.x0, next.x0);
      const newY0 = Math.min(cur.y0, next.y0);
      const newX1 = Math.max(cur.x1, next.x1);
      const newY1 = Math.max(cur.y1, next.y1);
      if (newX1 - newX0 > imgW * 0.94 || newY1 - newY0 > Math.max(hA, hB) * 1.45) continue;

      if (imgData && cur.bgLum !== null && next.bgLum !== null) {
        if (Math.abs(cur.bgLum - next.bgLum) >= 42) continue;
        if (horizGap > 2) {
          const gapX0 = Math.min(cur.x1, next.x1);
          const gapX1 = Math.max(cur.x0, next.x0);
          const ovY0 = Math.max(cur.y0, next.y0);
          const ovY1 = Math.min(cur.y1, next.y1);
          if (hasVerticalDivider(imgData, imgW, imgH, gapX0, gapX1, ovY0, ovY1, (cur.bgLum + next.bgLum) / 2)) {
            continue;
          }
        }
      }

      cur.x0 = newX0;
      cur.y0 = newY0;
      cur.x1 = newX1;
      cur.y1 = newY1;
      cur.score = Math.max(cur.score || 0, next.score || 0);
      if (cur.bgLum !== null && next.bgLum !== null) {
        cur.bgLum = (cur.bgLum + next.bgLum) / 2;
      }
      mergedInto = true;
      break;
    }

    if (!mergedInto) {
      merged.push({ ...next });
    }
  }

  const cleanMerged = merged.map(({ contourIdx, bgLum, ...rest }) => rest);
  return [...cleanMerged, ...tilted].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
}

// ─── LINE-TO-BUBBLE GROUPING & COLLISION RESOLUTION (PURE) ───────────────────

function sampleOrientedFgColor(imgData, imgW, imgH, cx, cy, obbW, obbH, angle, bgAvgLum = 20) {
  const defaultColor = bgAvgLum > 135 ? '#111111' : '#ffffff';
  if (!imgData || !imgW || !imgH) return defaultColor;
  const data = imgData.data;
  const ca = Math.cos(angle || 0);
  const sa = Math.sin(angle || 0);
  const hw = Math.max(4, obbW * 0.40);
  const hh = Math.max(3, obbH * 0.34);
  const stepX = Math.max(1, Math.floor((hw * 2) / 20));
  const stepY = Math.max(1, Math.floor((hh * 2) / 8));
  const fgSamples = [];

  for (let v = -hh; v <= hh; v += stepY) {
    for (let u = -hw; u <= hw; u += stepX) {
      const px = Math.round(cx + u * ca - v * sa);
      const py = Math.round(cy + u * sa + v * ca);
      if (px < 0 || px >= imgW || py < 0 || py >= imgH) continue;
      const idx = (py * imgW + px) * 4;
      const r = data[idx], g = data[idx + 1], b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const isFg = bgAvgLum < 128
        ? (lum >= bgAvgLum + 52 || chroma >= 72)
        : (lum <= bgAvgLum - 52 || chroma >= 85);
      if (isFg) {
        fgSamples.push({ r, g, b, score: chroma * 0.6 + (bgAvgLum < 128 ? lum : (255 - lum)) });
      }
    }
  }
  if (fgSamples.length < 3) return defaultColor;
  fgSamples.sort((a, b) => b.score - a.score);
  const top = fgSamples.slice(0, Math.max(3, Math.ceil(fgSamples.length * 0.35)));
  const med = (arr) => arr.slice().sort((a, b) => a - b)[Math.floor(arr.length / 2)];
  const r = med(top.map((p) => p.r));
  const g = med(top.map((p) => p.g));
  const b = med(top.map((p) => p.b));
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  if (chroma < 48) return bgAvgLum > 135 ? '#111111' : '#ffffff';
  return '#' + [r, g, b].map((val) => Math.max(0, Math.min(255, val)).toString(16).padStart(2, '0')).join('');
}

function rayCastLobeInterior(imgData, imgW, imgH, uX0, uY0, uX1, uY1, contour, limit) {
  const tw = Math.max(16, uX1 - uX0);
  const th = Math.max(14, uY1 - uY0);
  const minX = Math.max(0, limit.minX, uX0 - Math.max(44, Math.round(tw * 0.55)));
  const maxX = Math.min(imgW, limit.maxX, uX1 + Math.max(44, Math.round(tw * 0.55)));
  const minY = Math.max(0, limit.minY, uY0 - Math.max(26, Math.round(th * 0.55)));
  const maxY = Math.min(imgH, limit.maxY, uY1 + Math.max(26, Math.round(th * 0.55)));

  if (!imgData) {
    return {
      x0: Math.max(minX, uX0 - 16),
      y0: Math.max(minY, uY0 - 12),
      x1: Math.min(maxX, uX1 + 16),
      y1: Math.min(maxY, uY1 + 12)
    };
  }
  const data = imgData.data;
  const isInsideColor = (px, py) => {
    const cx = Math.min(imgW - 1, Math.max(0, Math.round(px)));
    const cy = Math.min(imgH - 1, Math.max(0, Math.round(py)));
    const idx = (cy * imgW + cx) * 4;
    const r = data[idx], g = data[idx + 1], b = data[idx + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return contour.isDark ? (lum <= 68 && chroma <= 58) : (lum >= 208 && chroma <= 42);
  };
  const scanDir = (sx, sy, dx, dy, bound) => {
    let miss = 0;
    let lastValid = dx !== 0 ? sx : sy;
    let cx = sx, cy = sy;
    while (true) {
      cx += dx;
      cy += dy;
      if (dx < 0 && cx < bound) break;
      if (dx > 0 && cx > bound) break;
      if (dy < 0 && cy < bound) break;
      if (dy > 0 && cy > bound) break;
      if (isInsideColor(cx, cy)) {
        miss = 0;
        lastValid = dx !== 0 ? cx : cy;
      } else if (++miss >= 3) {
        break;
      }
    }
    return lastValid;
  };
  const ys = [0.28, 0.50, 0.72].map((f) => Math.round(uY0 + th * f));
  const xs = [0.28, 0.50, 0.72].map((f) => Math.round(uX0 + tw * f));
  const med = (arr) => arr.slice().sort((a, b) => a - b)[Math.floor(arr.length / 2)];
  const x0 = Math.max(minX, Math.min(uX0 - 6, med(ys.map((py) => scanDir(uX0, py, -1, 0, minX))) + 3));
  const x1 = Math.min(maxX, Math.max(uX1 + 6, med(ys.map((py) => scanDir(uX1, py, 1, 0, maxX))) - 3));
  const y0 = Math.max(minY, Math.min(uY0 - 6, med(xs.map((px) => scanDir(px, uY0, 0, -1, minY))) + 3));
  const y1 = Math.min(maxY, Math.max(uY1 + 6, med(xs.map((px) => scanDir(px, uY1, 0, 1, maxY))) - 3));
  return {
    x0: Math.round(x0),
    y0: Math.round(y0),
    x1: Math.round(x1),
    y1: Math.round(y1)
  };
}

export function joinBubbleLineTexts(lines, langKey = '') {
  const parts = (Array.isArray(lines) ? lines : [])
    .map((l) => String(typeof l === 'string' ? l : (l?.text || '')).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (!parts.length) return '';
  const isCjkLang = ['jp', 'ja', 'cn', 'zh'].includes(langKey);
  let out = parts[0];
  for (let i = 1; i < parts.length; i++) {
    const next = parts[i];
    if (/[A-Za-z\u00C0-\u024F]-$/u.test(out) && /^[a-z\u00DF-\u00FF]/u.test(next)) {
      out = out.slice(0, -1) + next;
    } else if (
      (isCjkLang && !/[A-Za-z0-9\u00C0-\u024F]$/u.test(out) && !/^[A-Za-z0-9\u00C0-\u024F]/u.test(next)) ||
      (/[\u3040-\u30FF\u4E00-\u9FFF]$/u.test(out) && /^[\u3040-\u30FF\u4E00-\u9FFF]/u.test(next))
    ) {
      out += next;
    } else {
      out += ' ' + next;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Group detected OCR lines into complete speech/narration bubbles:
 *  Stage 0: Preserve tilted oriented lines individually with rotated coords & sampled ink color
 *  Stage 1: Enclosed bubble contour ownership with compound multi-lobe splitting & tight eraseLines
 *  Stage 2: Spatial + backdrop grouping for borderless narration & open-tail bubbles
 */
export function groupOcrLinesIntoBubbles(lines, options = {}) {
  const {
    imgW = 720,
    imgH = 2500,
    contours = [],
    imgData = null,
    langKey = '',
    rtl = false
  } = options;

  if (!Array.isArray(lines) || !lines.length) return [];

  const isCjkLang = ['jp', 'ja', 'cn', 'zh'].includes(langKey);
  const useRtlFor = (arr) => {
    if (rtl) return true;
    if (!isCjkLang || !arr || arr.length < 2) return false;
    const vertCount = arr.filter((l) => (l.y1 - l.y0) > Math.max(1, l.x1 - l.x0) * 1.35).length;
    return vertCount * 2 >= arr.length;
  };
  const sortLinesFor = (arr) => {
    const rightToLeft = useRtlFor(arr);
    return (a, b) => {
      if (rightToLeft) {
        const horizGap = Math.abs((a.x0 + a.x1) / 2 - (b.x0 + b.x1) / 2);
        const minW = Math.min(a.x1 - a.x0, b.x1 - b.x0);
        if (horizGap > minW * 0.45) return b.x1 - a.x1;
        return a.y0 - b.y0;
      }
      const dy = a.y0 - b.y0;
      const minH = Math.min(a.y1 - a.y0, b.y1 - b.y0);
      if (Math.abs(dy) < minH * 0.45) return a.x0 - b.x0;
      return dy;
    };
  };

  // Enrich backdrop lum when imgData is available
  const enriched = lines.map((l) => {
    if (typeof l.bgLum === 'number') return l;
    if (imgData) {
      const bd = sampleBackdropAtBox(imgData, imgW, imgH, l.x0, l.y0, l.x1, l.y1);
      return { ...l, bgLum: bd.avgLum, _bd: bd };
    }
    return { ...l, bgLum: 255 };
  });

  const results = [];
  const axisLines = [];
  for (const line of enriched) {
    if (line.koreanSfx) {
      const { x0, y0, x1, y1, text, conf } = line;
      const dark = line.bgLum < 128;
      results.push({ x0, y0, x1, y1, text, confidence: conf, role: 'sfx', shape: 'seamless',
        bgColor: line._bd?.bgHex || (dark ? '#111111' : '#ffffff'),
        textColor: dark ? '#ffffff' : '#111111', isDark: dark,
        eraseLines: (line.glyphs || [line]).map(({x0,y0,x1,y1}) => ({x0,y0,x1,y1})) });
      continue;
    }
    if (Math.abs(line.angle || 0) >= 0.08 && line.obbW > 0 && line.obbH > 0) {
      const absAngle = Math.abs(line.angle || 0);
      const isStackedWithAxis = absAngle < 0.17 && enriched.some((other) => {
        if (other === line || other.koreanSfx || Math.abs(other.angle || 0) >= 0.08) return false;
        const wA = Math.max(1, line.x1 - line.x0);
        const wB = Math.max(1, other.x1 - other.x0);
        const hA = Math.max(1, line.y1 - line.y0);
        const hB = Math.max(1, other.y1 - other.y0);
        const minH = Math.min(hA, hB);
        const refH = Math.max(hA, hB);
        if (refH / minH > 1.7) return false;
        const horizOv = Math.max(0, Math.min(line.x1, other.x1) - Math.max(line.x0, other.x0));
        if (horizOv < 0.35 * Math.min(wA, wB)) return false;
        const top = line.y0 <= other.y0 ? line : other;
        const bot = line.y0 <= other.y0 ? other : line;
        const gapY = bot.y0 - top.y1;
        if (gapY < -0.45 * minH || gapY > 1.35 * refH) return false;
        if (Math.abs((line.bgLum ?? 255) - (other.bgLum ?? 255)) >= 55) return false;
        if (hasHorizontalDivider(imgData, imgW, imgH, Math.min(top.x0, bot.x0), top.y1, bot.y0, Math.max(top.x1, bot.x1), (line.bgLum + other.bgLum) / 2)) {
          return false;
        }
        return true;
      });
      if (isStackedWithAxis) {
        const { angle, obbW, obbH, cx, cy, ...axisLine } = line;
        axisLines.push(axisLine);
        continue;
      }
      const bd = line._bd || (imgData
        ? sampleBackdropAtBox(imgData, imgW, imgH, line.x0, line.y0, line.x1, line.y1)
        : { avgLum: line.bgLum ?? 20, bgHex: '#111111' });
      const textColor = sampleOrientedFgColor(
        imgData, imgW, imgH, line.cx, line.cy, line.obbW, line.obbH, line.angle, bd.avgLum
      );
      results.push({
        x0: line.x0,
        y0: line.y0,
        x1: line.x1,
        y1: line.y1,
        text: line.text,
        shape: 'seamless',
        bgColor: bd.bgHex || (bd.avgLum < 128 ? '#111111' : '#ffffff'),
        textColor,
        isDark: bd.avgLum < 128,
        angleDeg: Math.round(((line.angle * 180) / Math.PI) * 10) / 10,
        cx: line.cx,
        cy: line.cy,
        obbW: line.obbW,
        obbH: line.obbH,
        eraseLines: [{ x0: line.x0, y0: line.y0, x1: line.x1, y1: line.y1 }]
      });
    } else {
      axisLines.push(line);
    }
  }

  const sliceArea = Math.max(1, imgW * imgH);
  const bubbleBuckets = new Map();
  const unassigned = [];

  for (const line of axisLines) {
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

  // Emit Stage 1 enclosed bubble groups (splitting compound multi-lobe speech bubbles)
  for (const [cIdx, group] of bubbleBuckets.entries()) {
    const c = contours[cIdx];
    const sorted = [...group].sort(sortLinesFor(group));

    const isSameLobe = (a, b) => {
      const hA = Math.max(1, a.y1 - a.y0);
      const hB = Math.max(1, b.y1 - b.y0);
      const wA = Math.max(1, a.x1 - a.x0);
      const wB = Math.max(1, b.x1 - b.x0);
      const vertOv = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      const horizGap = Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1));
      if (vertOv >= 0.45 * Math.min(hA, hB) && horizGap <= Math.max(hA, hB) * 1.5) {
        return true;
      }
      const top = a.y0 <= b.y0 ? a : b;
      const bot = a.y0 <= b.y0 ? b : a;
      const gapY = bot.y0 - top.y1;
      if (gapY < -0.35 * Math.min(hA, hB) || gapY > Math.max(hA, hB) * 1.38) return false;
      const horizOv = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
      const cxA = (a.x0 + a.x1) / 2;
      const cxB = (b.x0 + b.x1) / 2;
      return horizOv >= 0.15 * Math.min(wA, wB) || Math.abs(cxA - cxB) <= Math.max(wA, wB) * 0.60;
    };

    const lobeVisited = new Uint8Array(sorted.length);
    const rawLobes = [];
    for (let i = 0; i < sorted.length; i++) {
      if (lobeVisited[i]) continue;
      const q = [i];
      lobeVisited[i] = 1;
      const members = [];
      for (let qh = 0; qh < q.length; qh++) {
        const cur = q[qh];
        members.push(sorted[cur]);
        for (let j = 0; j < sorted.length; j++) {
          if (!lobeVisited[j] && isSameLobe(sorted[cur], sorted[j])) {
            lobeVisited[j] = 1;
            q.push(j);
          }
        }
      }
      members.sort(sortLinesFor(members));
      rawLobes.push(members);
    }

    const lobeMeta = rawLobes.map((members) => ({
      members,
      uX0: Math.min(...members.map((g) => g.x0)),
      uY0: Math.min(...members.map((g) => g.y0)),
      uX1: Math.max(...members.map((g) => g.x1)),
      uY1: Math.max(...members.map((g) => g.y1)),
      text: joinBubbleLineTexts(members, langKey),
      avgH: members.reduce((s, g) => s + (g.y1 - g.y0), 0) / members.length
    })).sort((a, b) => a.uY0 - b.uY0 || a.uX0 - b.uX0);

    for (let li = 0; li < lobeMeta.length; li++) {
      const m = lobeMeta[li];
      const padX = Math.max(10, Math.round(m.avgH * 0.30));
      const padY = Math.max(8, Math.round(m.avgH * 0.25));
      const tArea = Math.max(1, (m.uX1 - m.uX0) * (m.uY1 - m.uY0));
      const eraseLines = m.members.map((g) => ({ x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 }));

      let bx0, by0, bx1, by1, shape;
      if (lobeMeta.length > 1) {
        const limit = { minX: c.x0, maxX: c.x1, minY: c.y0, maxY: c.y1 };
        for (let oi = 0; oi < lobeMeta.length; oi++) {
          if (oi === li) continue;
          const o = lobeMeta[oi];
          if (o.uY0 >= m.uY1) limit.maxY = Math.min(limit.maxY, Math.round((m.uY1 + o.uY0) / 2));
          else if (o.uY1 <= m.uY0) limit.minY = Math.max(limit.minY, Math.round((o.uY1 + m.uY0) / 2));
          else if (o.uX0 >= m.uX1) limit.maxX = Math.min(limit.maxX, Math.round((m.uX1 + o.uX0) / 2));
          else if (o.uX1 <= m.uX0) limit.minX = Math.max(limit.minX, Math.round((o.uX1 + m.uX0) / 2));
        }
        const ray = rayCastLobeInterior(imgData, imgW, imgH, m.uX0, m.uY0, m.uX1, m.uY1, c, limit);
        bx0 = ray.x0;
        by0 = ray.y0;
        bx1 = ray.x1;
        by1 = ray.y1;
        shape = 'ellipse';
      } else if (c.area > tArea * 4.2 || ((c.x1 - c.x0) > imgW * 0.72 && (c.y1 - c.y0) > imgW * 0.65 && c.area > tArea * 2.2)) {
        bx0 = Math.max(0, m.uX0 - Math.max(14, padX * 1.4));
        by0 = Math.max(0, m.uY0 - Math.max(12, padY * 1.4));
        bx1 = Math.min(imgW, m.uX1 + Math.max(14, padX * 1.4));
        by1 = Math.min(imgH, m.uY1 + Math.max(12, padY * 1.4));
        shape = 'rounded';
      } else {
        bx0 = Math.max(0, Math.min(c.x0, m.uX0 - padX));
        by0 = Math.max(0, Math.min(c.y0, m.uY0 - padY));
        bx1 = Math.min(imgW, Math.max(c.x1, m.uX1 + padX));
        by1 = Math.min(imgH, Math.max(c.y1, m.uY1 + padY));
        shape = c.shape || 'ellipse';
      }

      results.push({
        x0: bx0,
        y0: by0,
        x1: bx1,
        y1: by1,
        text: m.text,
        shape,
        bgColor: c.bgColor || '#ffffff',
        textColor: c.textColor || '#111111',
        isDark: Boolean(c.isDark),
        eraseLines
      });
    }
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
      if (g.lines.some(l => l.isSmallSfx) || line.isSmallSfx) continue;
      const midLum = (g.bgLum + line.bgLum) / 2;
      if (
        vertOverlap >= 0.50 * Math.min(hA, hB) &&
        horizGap >= -Math.min(g.x1 - g.x0, line.x1 - line.x0) * 0.25 &&
        horizGap <= Math.max(hA, hB) * 1.4 &&
        Math.abs(g.bgLum - line.bgLum) < 45 &&
        !(imgData && horizGap > 2 && hasVerticalDivider(imgData, imgW, imgH, g.x1, line.x0, Math.max(g.y0, line.y0), Math.min(g.y1, line.y1), midLum))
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
  const isAllCapsLatin = (s) => {
    const l = String(s || '').match(/\p{L}/gu) || [];
    const u = String(s || '').match(/\p{Lu}/gu) || [];
    return l.length >= 2 && u.length / l.length >= 0.75;
  };
  hGroups.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const vGroups = [];
  for (const item of hGroups) {
    let bestTarget = null;
    let bestGap = Infinity;
    for (let i = vGroups.length - 1; i >= 0; i--) {
      const g = vGroups[i];
      if (g.lines.some(l => l.isSmallSfx) || item.lines.some(l => l.isSmallSfx)) continue;
      const gapY = item.y0 - g.y1;
      // Slightly wider spacing for wrapped dialogue on matching plain white or
      // dark backdrops only. The normal divider test still applies.
      const tail = g.lines.at(-1)?.text || '';
      const head = item.lines[0]?.text || '';
      const matchingPlain = Math.min(g.bgLum, item.bgLum) > 218 || Math.max(g.bgLum, item.bgLum) < 42;
      const continuesCase = /^\p{Ll}/u.test(head) || (isAllCapsLatin(tail) && isAllCapsLatin(head));
      const wrapped = matchingPlain &&
        !/[.!?。！？…]$/u.test(tail) && continuesCase &&
        Math.abs(g.x0+g.x1-item.x0-item.x1)<2*Math.max(g.lineH,item.lineH);
      const refH = Math.max(g.lineH, item.lineH);
      const minH = Math.max(1, Math.min(g.lineH, item.lineH));
      const stackedOverlap = gapY >= -0.45 * minH && item.y0 > g.y0 + 0.35 * minH && item.y1 > g.y1 + 0.20 * minH;
      if ((gapY < -0.25 * minH && !stackedOverlap) || gapY > (wrapped ? 1.75 : 1.35) * refH) continue;
      if (refH / minH > 1.7) continue;

      const wA = g.x1 - g.x0;
      const wB = item.x1 - item.x0;
      const horizOverlap = Math.max(0, Math.min(g.x1, item.x1) - Math.max(g.x0, item.x0));
      const cxA = (g.x0 + g.x1) / 2;
      const cxB = (item.x0 + item.x1) / 2;
      const xAligned = horizOverlap >= 0.4 * Math.min(wA, wB) || Math.abs(cxA - cxB) <= refH * 0.75;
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
    g.lines.sort(sortLinesFor(g.lines));
    const text = joinBubbleLineTexts(g.lines, langKey);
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
    const padX = Math.min(32, isUniformGutter
      ? Math.max(14, Math.round(avgLineH * 0.50))
      : Math.max(10, Math.round(avgLineH * 0.34)));
    const padY = Math.min(20, Math.max(8, Math.round(avgLineH * 0.28)));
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
      isDark: bd.avgLum < 128,
      eraseLines: g.lines.map((l) => ({ x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1 }))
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
  // Normalized rows on long strips can be much shorter than minH.
  // Trim only the overlap. Never enlarge a box or round away a thin row.
  function separate(first, second, start, end, minimum) {
    const size = Math.min(first[end]-first[start], second[end]-second[start]);
    const keep = Math.min(minimum, size*.4);
    const gap = Math.min(4, size*.1);
    const low = Math.max(first[start]+keep, second[start]);
    const high = Math.min(second[end]-keep, first[end]);
    if (high < low) return;
    const pad = Math.min(gap, high-low);
    const cut = Math.max(low, Math.min(high-pad, (first[end]+second[start]-pad)/2));
    first[end] = cut;
    second[start] = cut+pad;
  }

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i];
        const b = out[j];
        if (Math.abs(a.angleDeg || 0) >= 4 && Math.abs(b.angleDeg || 0) >= 4) continue;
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
          separate(top, bot, 'ymin', 'ymax', minH);
        } else {
          const leftFirst = (a.xmin + a.xmax) / 2 <= (b.xmin + b.xmax) / 2;
          const left = leftFirst ? a : b;
          const right = leftFirst ? b : a;
          separate(left, right, 'xmin', 'xmax', minW);
        }
      }
    }
  }
  return out;
}

// ─── ONNX DETECTOR & RECOGNIZER EXECUTION ────────────────────────────────────

const DET_MEAN = [0.485, 0.456, 0.406];
const DET_STD = [0.229, 0.224, 0.225];

async function detectTextLinesOnSlice(sliceCanvas, detSession, detailedScan = false) {
  const ort = globalThis.ort;
  const srcW = sliceCanvas.width;
  const srcH = sliceCanvas.height;
  const isIos = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const maxSide = isIos ? 960 : (Math.max(srcW, srcH) > 1050 ? 1280 : 960);
  const ratio = Math.min(detailedScan ? 2 : 1, maxSide / Math.max(srcW, srcH));
  const nw = Math.max(32, Math.round((srcW * ratio) / 32) * 32);
  const nh = Math.max(32, Math.round((srcH * ratio) / 32) * 32);

  const c = makeCanvas();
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

  const inputTensor = new ort.Tensor('float32', input, [1, 3, nh, nw]);
  let outMap = null;
  const boxes = [];
  try {
    outMap = await detSession.run({
      [detSession.inputNames[0]]: inputTensor
    });
    const prob = outMap[detSession.outputNames[0]].data;

    const visited = new Uint8Array(plane);
    const queue = new Int32Array(plane);

    for (let start = 0; start < plane; start++) {
      if (prob[start] < 0.28 || visited[start]) continue;
      let qh = 0, qt = 0;
      visited[start] = 1;
      queue[qt++] = start;
      let minX = nw, maxX = 0, minY = nh, maxY = 0, cnt = 0, scoreSum = 0;
      let sumX = 0, sumY = 0, sumXX = 0, sumYY = 0, sumXY = 0;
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
        sumX += x;
        sumY += y;
        sumXX += x * x;
        sumYY += y * y;
        sumXY += x * y;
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

      // DBNet unclip expansion (capped on large square blobs so logo graphics do not bloat)
      const area = bw * bh;
      const perim = 2 * (bw + bh);
      const dist = (area * 1.65) / Math.max(1, perim);
      const cappedDist = Math.min(dist, Math.max(18, Math.min(bw, bh) * 0.35), 26);
      const ux0 = Math.max(0, minX - cappedDist * 0.95);
      const uy0 = Math.max(0, minY - cappedDist * 0.90);
      const ux1 = Math.min(nw, maxX + 1 + cappedDist * 0.95);
      const uy1 = Math.min(nh, maxY + 1 + cappedDist * 0.90);

      let boxX0 = Math.round((ux0 * srcW) / nw);
      let boxY0 = Math.round((uy0 * srcH) / nh);
      let boxX1 = Math.round((ux1 * srcW) / nw);
      let boxY1 = Math.round((uy1 * srcH) / nh);
      let obbMeta = null;

      if (qt >= 10) {
        const sx = srcW / nw;
        const sy = srcH / nh;
        const meanX = (sumX / cnt) * sx;
        const meanY = (sumY / cnt) * sy;
        const varX = Math.max(0, (sumXX / cnt) * sx * sx - meanX * meanX);
        const varY = Math.max(0, (sumYY / cnt) * sy * sy - meanY * meanY);
        const covXY = (sumXY / cnt) * sx * sy - meanX * meanY;
        const trace = varX + varY;
        const diff = varX - varY;
        const disc = Math.sqrt(diff * diff + 4 * covXY * covXY);
        const l1 = (trace + disc) * 0.5;
        const l2 = Math.max(0, (trace - disc) * 0.5);
        const angle = 0.5 * Math.atan2(2 * covXY, diff);

        if (l1 / Math.max(1e-3, l2) >= 3.0 && Math.abs(angle) >= 0.075 && Math.abs(angle) <= 0.72) {
          const ca = Math.cos(angle);
          const sa = Math.sin(angle);
          let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
          for (let k = 0; k < qt; k++) {
            const idx = queue[k];
            const px = (idx % nw) * sx;
            const py = ((idx - (idx % nw)) / nw) * sy;
            const u = px * ca + py * sa;
            const v = -px * sa + py * ca;
            if (u < minU) minU = u;
            if (u > maxU) maxU = u;
            if (v < minV) minV = v;
            if (v > maxV) maxV = v;
          }
          const uSpan = Math.max(4, maxU - minU);
          const vSpan = Math.max(3, maxV - minV);
          const obbDist = (uSpan * vSpan * 1.65) / Math.max(1, 2 * (uSpan + vSpan));
          const uMin = minU - obbDist * 0.95;
          const uMax = maxU + obbDist * 0.95 + sx;
          const vMin = minV - obbDist * 0.72;
          const vMax = maxV + obbDist * 0.72 + sy;
          const obbW = Math.max(8, uMax - uMin);
          const obbH = Math.max(6, vMax - vMin);
          if (obbW >= obbH * 1.15) {
            const cu = (uMin + uMax) * 0.5;
            const cv = (vMin + vMax) * 0.5;
            const cx = cu * ca - cv * sa;
            const cy = cu * sa + cv * ca;
            const ax = obbW * 0.5 * Math.abs(ca) + obbH * 0.5 * Math.abs(sa);
            const ay = obbW * 0.5 * Math.abs(sa) + obbH * 0.5 * Math.abs(ca);
            boxX0 = Math.max(0, Math.min(srcW - 1, Math.round(cx - ax)));
            boxY0 = Math.max(0, Math.min(srcH - 1, Math.round(cy - ay)));
            boxX1 = Math.max(boxX0 + 1, Math.min(srcW, Math.round(cx + ax)));
            boxY1 = Math.max(boxY0 + 1, Math.min(srcH, Math.round(cy + ay)));
            obbMeta = { angle, cx, cy, obbW, obbH };
          }
        }
      }

      boxes.push({
        x0: boxX0,
        y0: boxY0,
        x1: boxX1,
        y1: boxY1,
        score: meanScore,
        ...(obbMeta || {})
      });
    }
    return boxes;
  } finally {
    try { inputTensor?.dispose?.(); } catch {}
    disposeTensorMap(outMap);
  }
}

export function verticalGlyphCount(w,h,lang) {
  if (!['jp','ja','cn','zh','kr','ko'].includes(lang) || w < 8 || h < 42 || h/w < 1.7) return 0;
  return Math.min(28, Math.round(h/w));
}

function findVerticalGlyphSegments(sliceCanvas, sx0, sy0, cw, ch, fallbackCount) {
  const probe = makeCanvas();
  probe.width = Math.max(1, cw);
  probe.height = Math.max(1, ch);
  try {
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    if (!pctx) return null;
    pctx.drawImage(sliceCanvas, sx0, sy0, cw, ch, 0, 0, cw, ch);
    const data = pctx.getImageData(0, 0, cw, ch).data;
    // Estimate background luminance from outer column borders
    let bgSum = 0, bgCnt = 0;
    for (let y = 0; y < ch; y += 2) {
      for (const x of [0, cw - 1]) {
        const i = (y * cw + x) * 4;
        bgSum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        bgCnt++;
      }
    }
    const bgLum = bgCnt ? bgSum / bgCnt : 255;
    const isInkRow = new Uint8Array(ch);
    for (let y = 0; y < ch; y++) {
      let ink = 0;
      const off = y * cw * 4;
      for (let x = 1; x < cw - 1; x++) {
        const i = off + x * 4;
        const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (Math.abs(l - bgLum) > 48) ink++;
      }
      if (ink >= Math.max(2, cw * 0.08)) isInkRow[y] = 1;
    }
    const rawSegs = [];
    let y = 0;
    while (y < ch) {
      while (y < ch && !isInkRow[y]) y++;
      if (y >= ch) break;
      const start = y;
      while (y < ch && isInkRow[y]) y++;
      const end = y;
      if (end - start >= 3) rawSegs.push([Math.max(0, start - 1), Math.min(ch, end + 1)]);
    }
    // Merge very thin fragments (e.g. horizontal strokes in a single kanji) when gap is tiny
    const merged = [];
    for (const seg of rawSegs) {
      const prev = merged[merged.length - 1];
      if (prev && (seg[0] - prev[1] <= Math.max(2, cw * 0.08)) && (seg[1] - prev[0] <= cw * 1.35)) {
        prev[1] = seg[1];
      } else {
        merged.push([seg[0], seg[1]]);
      }
    }
    if (merged.length >= 2 && merged.length <= Math.max(28, fallbackCount * 2)) return merged;
    return null;
  } catch {
    return null;
  } finally {
    probe.width = 0;
    probe.height = 0;
  }
}

async function recognizeBoxOnSlice(sliceCanvas, box, recBundle, langKey, straight = false, enhance = false) {
  const ort = globalThis.ort;
  const { session, meta } = recBundle;
  const srcW = sliceCanvas.width;
  const srcH = sliceCanvas.height;

  const sx0 = Math.max(0, box.x0 - 2);
  const sy0 = Math.max(0, box.y0 - 2);
  const sx1 = Math.min(srcW, box.x1 + 2);
  const sy1 = Math.min(srcH, box.y1 + 2);
  const cw = Math.max(4, sx1 - sx0);
  const ch = Math.max(4, sy1 - sy0);

  const isCjkVert = !straight && ['jp','ja','cn','zh'].includes(langKey) && ch > cw * 1.55 && ch > 48;
  const fallbackGlyphs = isCjkVert ? verticalGlyphCount(cw, ch, langKey) : 0;
  const useUprightSlice = isCjkVert && !enhance && fallbackGlyphs > 0;
  const rotateVertical = isCjkVert && enhance;
  const vertSegs = useUprightSlice ? findVerticalGlyphSegments(sliceCanvas, sx0, sy0, cw, ch, fallbackGlyphs) : null;
  const glyphs = useUprightSlice ? (vertSegs ? vertSegs.length : fallbackGlyphs) : 0;
  const isTilted = Boolean(!straight && !isCjkVert && box.angle && Math.abs(box.angle) >= 0.075 && box.obbW > 0 && box.obbH > 0);
  const effW = useUprightSlice ? glyphs * Math.max(cw, Math.round(ch / Math.max(1, glyphs))) : rotateVertical ? ch : isTilted ? Math.max(8, box.obbW + 4) : cw;
  const effH = useUprightSlice ? Math.max(cw, 12) : rotateVertical ? cw : isTilted ? Math.max(6, box.obbH + 4) : ch;
  const targetH = meta.recH;
  const targetW = Math.max(16, Math.min(1024, Math.ceil(effW * (targetH / effH))));

  const c = makeCanvas();
  c.width = targetW;
  c.height = targetH;
  let d;
  try {
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw Object.assign(new Error('Canvas context unavailable'), { code: 'OCR_RETRYABLE' });
    }

    if (useUprightSlice && glyphs > 0) {
      // Upright CJK columns read top-to-bottom. Reassemble into a horizontal
      // strip on Pass 1 using natural blank gaps when found, without turning glyphs sideways.
      const slotW = targetW / glyphs;
      if (vertSegs) {
        for (let i = 0; i < glyphs; i++) {
          const [gy0, gy1] = vertSegs[i];
          ctx.drawImage(sliceCanvas, sx0, sy0 + gy0, cw, Math.max(1, gy1 - gy0),
            Math.round(i * slotW), 0, Math.ceil(slotW), targetH);
        }
      } else {
        for (let i = 0; i < glyphs; i++) {
          ctx.drawImage(sliceCanvas, sx0, sy0 + i * ch / glyphs, cw, ch / glyphs,
            Math.round(i * slotW), 0, Math.ceil(slotW), targetH);
        }
      }
    } else if (rotateVertical) {
      ctx.translate(targetW / 2, targetH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(sliceCanvas, sx0, sy0, cw, ch, -targetH / 2, -targetW / 2, targetH, targetW);
    } else if (isTilted) {
      const sc = targetH / effH;
      const rx0 = Math.max(0, Math.floor(sx0 - 6));
      const ry0 = Math.max(0, Math.floor(sy0 - 6));
      const rx1 = Math.min(srcW, Math.ceil(sx1 + 6));
      const ry1 = Math.min(srcH, Math.ceil(sy1 + 6));
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.translate(targetW / 2, targetH / 2);
      ctx.rotate(-box.angle);
      ctx.scale(sc, sc);
      ctx.translate(-box.cx, -box.cy);
      ctx.drawImage(sliceCanvas, rx0, ry0, rx1 - rx0, ry1 - ry0, rx0, ry0, rx1 - rx0, ry1 - ry0);
    } else {
      ctx.drawImage(sliceCanvas, sx0, sy0, cw, ch, 0, 0, targetW, targetH);
    }

    d = ctx.getImageData(0, 0, targetW, targetH).data;
    if (enhance) {
      // Normalize faint lettering while keeping anti-aliased edges.
      let lo=255, hi=0;
      for (let i=0;i<d.length;i+=4) {
        const v = (d[i]*77+d[i+1]*150+d[i+2]*29) >> 8;
        d[i]=v;
        lo=Math.min(lo,v);
        hi=Math.max(hi,v);
      }
      const gain = Math.min(3, 300 / Math.max(1,hi-lo));
      for (let i=0;i<d.length;i+=4) d[i]=d[i+1]=d[i+2]=(d[i]-(lo+hi)/2)*gain+128;
    }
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

  const inputTensor = new ort.Tensor('float32', input, [1, 3, targetH, targetW]);
  let outMap = null;
  try {
    outMap = await session.run({
      [session.inputNames[0]]: inputTensor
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
  } finally {
    try { inputTensor?.dispose?.(); } catch {}
    disposeTensorMap(outMap);
  }
}

export function findCleanGutterCut(rowRange, imgH, targetY, minY, maxY) {
  const probeH = rowRange?.length || 0;
  if (!probeH || imgH <= 0) return null;
  const bandRows = Math.max(3, Math.ceil(28 * (probeH / imgH)));
  const half = Math.floor(bandRows / 2);
  const isBlankBand = (cy) => {
    const py = Math.min(probeH - 1, Math.max(0, Math.floor((cy / imgH) * probeH)));
    const start = Math.max(0, Math.min(probeH - bandRows, py - half));
    if (start < 0 || start + bandRows > probeH) return false;
    for (let r = start; r < start + bandRows; r++) {
      if (rowRange[r] > 16) return false;
    }
    return true;
  };
  for (let offset = 0; offset <= 220; offset += 2) {
    const cands = offset === 0 ? [targetY] : [targetY - offset, targetY + offset];
    for (const cy of cands) {
      if (cy < minY || cy > maxY) continue;
      if (isBlankBand(cy)) return Math.round(cy);
    }
  }
  return null;
}

function buildSmartSlices(img, detailedScan = false) {
  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  // Shorter, overlapping strips keep small lettering legible within the mobile detector limit.
  const sliceH = detailedScan ? 768 : 1350;
  if (imgH <= (detailedScan ? sliceH : 1650)) return [{ y: 0, h: imgH }];

  // Probe low-res vertical profile to cut cleanly along blank gutters whenever possible
  const probeW = 160;
  const probeH = Math.max(1, Math.min(4000, Math.round(imgH * (probeW / imgW))));
  const probeCanvas = makeCanvas();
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

  const slices = [];
  let y = 0;
  while (y < imgH) {
    if (y + sliceH >= imgH) {
      slices.push({ y, h: imgH - y });
      break;
    }
    const targetY = y + sliceH;
    const cutY = findCleanGutterCut(rowRange, imgH, targetY, Math.max(y + 360, targetY - 220), Math.min(imgH - 1, targetY + 220));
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

const yieldToMain = () => new Promise((r) => setTimeout(r, 0));

export function normalizePageGroups(pageGroups, imgW, imgH) {
  return pageGroups
    // Measure noise in pixels. A 30px line is only 1.5 normalized units on a 20,000px strip.
    .filter(g => g.y1 - g.y0 >= 4)
    .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
    .map((g, idx) => ({
      id: `px_${idx}`,
      xmin: Math.max(0, Math.min(995, Math.round((g.x0 / imgW) * 1000))),
      ymin: Math.max(0, Math.min(1000, g.y0 * 1000 / imgH)),
      xmax: Math.max(5, Math.min(1000, Math.round((g.x1 / imgW) * 1000))),
      ymax: Math.max(0, Math.min(1000, g.y1 * 1000 / imgH)),
      original: g.text,
      confidence: g.confidence,
      ...(g.role ? { role: g.role } : {}),
      kind: g.role || (g.shape === 'rounded' ? 'narration' : g.shape === 'transparent' && g.text.length <= 8 ? 'sfx' : 'dialogue'),
      shape: g.shape,
      bgColor: g.bgColor,
      textColor: g.textColor,
      ...(Array.isArray(g.eraseLines) && g.eraseLines.length ? {
        eraseLines: g.eraseLines.map((el) => ({
          xmin: Math.max(0, Math.min(998, Math.round(((el.x0 / imgW) * 1000) * 10) / 10)),
          ymin: Math.max(0, Math.min(998, Math.round(((el.y0 / imgH) * 1000) * 10) / 10)),
          xmax: Math.max(2, Math.min(1000, Math.round(((el.x1 / imgW) * 1000) * 10) / 10)),
          ymax: Math.max(2, Math.min(1000, Math.round(((el.y1 / imgH) * 1000) * 10) / 10))
        }))
      } : {}),
      ...(Math.abs(g.angleDeg || 0) >= 4 && g.obbW > 0 && g.obbH > 0 ? {
        angleDeg: g.angleDeg,
        cx: Math.round(((g.cx / imgW) * 1000) * 10) / 10,
        cy: Math.round(((g.cy / imgH) * 1000) * 10) / 10,
        obbW: Math.round(((g.obbW / imgW) * 1000) * 10) / 10,
        obbH: Math.round(((g.obbH / imgH) * 1000) * 10) / 10
      } : {})
    }))
    .filter((b) => b.ymax > b.ymin && b.xmax > b.xmin + 3);
}

/**
 * Full-page on-device PaddleOCR recognition + MangaX line-to-bubble grouping.
 * Returns normalized 0..1000 regions ready for contextual page-batch translation.
 */
function isConstrainedOcrDevice() {
  const nav = globalThis.navigator;
  if (!nav) return false;
  if (nav.deviceMemory <= 2 || nav.connection?.saveData) return true;
  const ua = String(nav.userAgent || '');
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return nav.deviceMemory == null && /Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua);
}

export async function preparePaddleModels({langKey = 'en', workerUrl = '', onProgress = null} = {}) {
  const detector = getDetSession(onProgress, workerUrl);
  if (isConstrainedOcrDevice()) await detector;
  return Promise.all([detector, getRecSession(langKey, onProgress, workerUrl, detector)]);
}
export async function recognizePageWithPaddle(img, options = {}) {
  const { langKey = 'en', onProgress = null } = options;
  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  const [detSession, recBundle] = await preparePaddleModels(options);

  const slices = buildSmartSlices(img, options.detailedScan);
  const pageGroups = [];
  let retryBudget = options.mode === 'quality' ? 24 : options.mode === 'fast' ? 0 : 8;
  const pageWatermarks = [];
  let detectedText = false;
  let hasVerticalBoxes = false;
  let confSum = 0;
  let confCount = 0;

  for (let sIdx = 0; sIdx < slices.length; sIdx++) {
    if (sIdx > 0) await yieldToMain();
    const { y, h } = slices[sIdx];
    onProgress?.(slices.length > 1
      ? `อ่านข้อความ Neural OCR ช่วงที่ ${sIdx + 1}/${slices.length}...`
      : 'อ่านข้อความ Neural OCR...');

    const sc = makeCanvas();
    sc.width = imgW;
    sc.height = h;
    let sliceImgData, contours, rawLines;
    try {
      const sctx = sc.getContext('2d', { willReadFrequently: true });
      if (!sctx) {
        throw Object.assign(new Error('Canvas context unavailable'), { code: 'OCR_RETRYABLE' });
      }
      sctx.drawImage(img, 0, y, imgW, h, 0, 0, imgW, h);

      const rawDetBoxes = await detectTextLinesOnSlice(sc, detSession, options.detailedScan);
      if (!rawDetBoxes.length) continue;
      detectedText = true;
      await yieldToMain();

      sliceImgData = sctx.getImageData(0, 0, imgW, h);
      contours = findEnclosedBubbleContours(sc);
      await yieldToMain();
      const detBoxes = mergeSplitDetBoxes(rawDetBoxes, {
        imgW,
        imgH: h,
        contours,
        imgData: sliceImgData
      });

      rawLines = [];
      for (let boxIdx = 0; boxIdx < detBoxes.length; boxIdx++) {
        if (boxIdx > 0 && boxIdx % 2 === 0) await yieldToMain();
        const box = detBoxes[boxIdx];
        if ((box.y1 - box.y0) > Math.max(1, box.x1 - box.x0) * 1.55 && (box.y1 - box.y0) > 48) {
          hasVerticalBoxes = true;
        }
        let rec = await recognizeBoxOnSlice(sc, box, recBundle, langKey);
        const cx = (box.x0 + box.x1) / 2;
        const cy = (box.y0 + box.y1) / 2;
        const inBubble = contours.some(
          (c) => c.area < imgW * h * 0.42 && cx >= c.x0 && cx <= c.x1 && cy >= c.y0 && cy <= c.y1
        );
        const vertical = verticalGlyphCount(box.x1-box.x0,box.y1-box.y0,langKey);
        const tilted = Math.abs(box.angle || 0) >= 0.075;
        if (retryBudget && rec.conf < (options.mode === 'quality' ? .86 : .72) &&
            (tilted || vertical || !inBubble || options.mode === 'quality')) {
          retryBudget--;
          const alternative = await recognizeBoxOnSlice(sc,box,recBundle,langKey,tilted,true);
          if (alternative.text && alternative.conf > rec.conf &&
              (!vertical || alternative.text.length >= Math.min(2,rec.text.length))) rec = alternative;
        }
        if (!rec.text) continue;
        confSum += rec.conf || 0;
        confCount++;
        rawLines.push({
          x0: box.x0,
          y0: box.y0,
          x1: box.x1,
          y1: box.y1,
          ...(box.angle ? {
            angle: box.angle,
            cx: box.cx,
            cy: box.cy,
            obbW: box.obbW,
            obbH: box.obbH
          } : {}),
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
      imgData: sliceImgData,
      langKey,
      rtl: Boolean(options.rtl)
    });

    const sliceWms = extractWatermarkRegions(rawLines, imgW, h, grouped);
    for (const wm of sliceWms) {
      const fy0 = y + wm.y0;
      const fy1 = y + wm.y1;
      const area = Math.max(1, (wm.x1 - wm.x0) * (fy1 - fy0));
      const candWm = { sliceIdx: sIdx, x0: wm.x0, y0: fy0, x1: wm.x1, y1: fy1, text: wm.text, area };
      const dupIdx = pageWatermarks.findIndex((prev) => {
        if (prev.sliceIdx === sIdx) return false;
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
      const shiftedCy = Number.isFinite(g.cy) ? y + g.cy : undefined;
      const shiftedEraseLines = Array.isArray(g.eraseLines)
        ? g.eraseLines.map((el) => ({ x0: el.x0, y0: y + el.y0, x1: el.x1, y1: y + el.y1 }))
        : undefined;
      const contained = filteredLines.filter(l => (l.x0+l.x1)/2 >= g.x0 && (l.x0+l.x1)/2 <= g.x1
        && (l.y0+l.y1)/2 >= g.y0 && (l.y0+l.y1)/2 <= g.y1);
      const cand = {
        ...g,
        confidence: contained.length ? Math.min(...contained.map(l=>l.conf)) : undefined,
        sliceIdx: sIdx,
        y0: fy0,
        y1: fy1,
        ...(shiftedCy !== undefined ? { cy: shiftedCy } : {}),
        ...(shiftedEraseLines ? { eraseLines: shiftedEraseLines } : {}),
        area,
        clippedEdge
      };

      // Deduplicate ONLY across overlapping slices (never drop distinct overlapping-AABB lines inside same slice)
      const matchIndices = [];
      for (let i = 0; i < pageGroups.length; i++) {
        const prev = pageGroups[i];
        if (prev.sliceIdx === sIdx) continue;
        if (Math.abs(cand.angleDeg || 0) >= 4 && Math.abs(prev.angleDeg || 0) >= 4) {
          if (Math.hypot((cand.cx || 0) - (prev.cx || 0), (cand.cy || 0) - (prev.cy || 0)) > Math.max(24, Math.min(cand.obbH || 24, prev.obbH || 24) * 1.1)) {
            continue;
          }
        }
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

  const normalized = normalizePageGroups(pageGroups, imgW, imgH);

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
  const avgConf = confCount ? confSum / confCount : 0;
  if (detectedText && !regions.length && !watermarks.length) {
    throw Object.assign(new Error('พบข้อความแต่ยังอ่านไม่ออก'), { code: 'OCR_RETRYABLE', detectedText: true, hasVerticalBoxes });
  }
  return { regions, watermarks, width: imgW, height: imgH, detectedText, avgConf, hasVerticalBoxes };
}

/**
 * Region OCR for the interactive "ลากกรอบแปลเฉพาะจุด" marquee tool.
 */
export async function recognizeRegionWithPaddle(sliceCanvas, options = {}) {
  const { langKey = 'en', workerUrl = '', onProgress = null } = options;
  const detector = getDetSession(onProgress, workerUrl);
  if (isConstrainedOcrDevice()) await detector;
  const [detSession, recBundle] = await Promise.all([detector, getRecSession(langKey, onProgress, workerUrl, detector)]);

  const cw = sliceCanvas.width;
  const ch = sliceCanvas.height;
  let detBoxes = await detectTextLinesOnSlice(sliceCanvas, detSession);
  if (!detBoxes.length) {
    // Fallback: recognize the user-drawn crop as a single line
    detBoxes = [{ x0: 0, y0: 0, x1: cw, y1: ch, score: 0.9 }];
  }

  const lines = [];
  for (const box of detBoxes) {
    let rec = await recognizeBoxOnSlice(sliceCanvas, box, recBundle, langKey);
    if (rec.conf < .75) {
      const other = await recognizeBoxOnSlice(sliceCanvas,box,recBundle,langKey,Boolean(box.angle),true);
      if (other.text && other.conf>rec.conf) rec = other;
    }
    if (rec.text && rec.conf >= 0.45) {
      lines.push({ ...box, text: rec.text, conf: rec.conf, inBubble: true });
    }
  }
  lines.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  return lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();
}
