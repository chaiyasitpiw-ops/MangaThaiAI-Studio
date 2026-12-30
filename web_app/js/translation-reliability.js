import { hasForeignSentence } from './thai-dialogue.js';
export const CURRENT_OCR_VERSION = 3;

// A saved flag is not sufficient when an older result is empty or has invalid
// bubbles. Verified blank pages remain complete; ordinary illustrations require review.
export function requiresPageTranslation(page) {
  if (!page) return false;
  if (!page.translated || page.translationDraft?.missing?.length) return true;
  if (page.bubbles?.some(b => !isValidTranslatedBubble(b))) return true;
  return !page.bubbles?.length && ((page.ocrVersion || 0) < CURRENT_OCR_VERSION
    || page.engineUsed === 'smart_auto' || page.engineUsed === 'gemini');
}

// Cloud results and manual edits are merged only within the same page. A
// duplicate/conflicting OCR region is never allowed to overwrite a manual edit.
export function mergeCloudPageResult(page, raw, localize = b => b) {
  if (!raw || typeof raw.ok !== 'boolean' || !Array.isArray(raw.bubbles)) return null;
  const validBox = b => [b?.xmin,b?.ymin,b?.xmax,b?.ymax].every(Number.isFinite)
    && b.xmin>=0 && b.ymin>=0 && b.xmax<=1000 && b.ymax<=1000 && b.xmax>b.xmin && b.ymax>b.ymin;
  const same = (a,b) => {
    if (a?.id && a.id === b?.id) return true;
    if (!a || !b || !validBox(a) || !validBox(b)) return false;
    const w=Math.max(0,Math.min(a.xmax,b.xmax)-Math.max(a.xmin,b.xmin));
    const h=Math.max(0,Math.min(a.ymax,b.ymax)-Math.max(a.ymin,b.ymin));
    const small=Math.min((a.xmax-a.xmin)*(a.ymax-a.ymin),(b.xmax-b.xmin)*(b.ymax-b.ymin));
    return w*h/small>=0.65 && (a.original===b.original || a.manual || b.manual);
  };
  if (raw.error && !raw.bubbles.length && !raw.missing?.length) return null;
  const rawValid = raw.bubbles.filter(b => validBox(b) && isValidTranslatedBubble(b));
  const bubbles = rawValid.map(b=>localize({...b}));
  const badMissing = Array.isArray(raw.missing) && raw.missing.some(b=>!validBox(b));
  const missing = [...(Array.isArray(raw.missing)?raw.missing.filter(validBox):[]), ...raw.bubbles.filter(b=>!isValidTranslatedBubble(b)&&validBox(b))];
  for (const prior of page.translationDraft?.missing || []) {
    if (![...bubbles,...missing].some(b=>same(b,prior))) missing.push(prior);
  }
  for (const saved of [...(page.bubbles || []), ...(page.translationDraft?.ready || [])].filter(isValidTranslatedBubble)) {
    const i=bubbles.findIndex(b=>same(b,saved));
    if (i>=0) bubbles[i]=saved;
    else bubbles.push(saved);
  }
  const remaining = missing.filter((b,i)=>!bubbles.some(prev=>same(prev,b))
    && missing.findIndex(prev=>same(prev,b))===i);
  const watermarks = Array.isArray(raw.watermarks)?raw.watermarks:(page.watermarks||[]);
  const blank = raw.verifiedBlank === true && !bubbles.length && !remaining.length;
  const uncertain = Boolean(raw.coverageUncertain || badMissing || raw.verifiedBlank && bubbles.length || rawValid.length !== raw.bubbles.length
    || (!raw.ok && !raw.missing?.length && !remaining.length));
  const done = !uncertain && !remaining.length && (blank || (raw.ok && bubbles.length>0)
    || (!raw.ok && raw.missing?.length>0 && bubbles.length>0));
  if (!done && !bubbles.length && !remaining.length && !uncertain) return null;
  // If only OCR coverage is uncertain, save readable bubbles but leave the page
  // incomplete; a later full rescan is needed, not a zero-region draft retry.
  const draft = remaining.length ? {version:'github_cloud',ready:bubbles,missing:remaining,watermarks} : null;
  return {translated:Boolean(done),reviewEmpty:!done&&!bubbles.length&&!draft,
    reviewUnavailable:uncertain,bubbles,watermarks,translationDraft:draft,
    ocrVersion:CURRENT_OCR_VERSION,engineUsed:blank?'verified_blank':'github_cloud'};
}

export function isShareableCloudUrl(value) {
  try {
    const u=new URL(value);
    if (!['http:','https:'].includes(u.protocol) || u.username || u.password) return false;
    // Signed or credential-bearing links must not be sent even in an encrypted
    // GitHub job: the runner and download origin necessarily see plaintext.
    return ![...u.searchParams.keys(),...new URLSearchParams(u.hash.slice(1)).keys()].some(k=>/^(?:.*(?:token|secret|signature|password|credential)|auth|authorization|sig|key|api[_-]?key|x-amz-.*|x-goog-.*)$/i.test(k));
  } catch { return false; }
}


/** Keep a backend reply bound to the exact pages sent in its request. */
export function createCloudPagePlan(requestPages, reply) {
  if (!Array.isArray(reply?.pages)) throw new Error('ผลแปลจากคลาวด์ไม่สมบูรณ์');
  const byIndex = new Map();
  for (const result of reply.pages) {
    if (!Number.isInteger(result?.index) || result.index < 0 || result.index >= requestPages.length) continue;
    // Duplicate records are ambiguous. Never pick one arbitrarily.
    byIndex.set(result.index, byIndex.has(result.index) ? null : result);
  }
  return requestPages.map((page, index) => {
    const result = byIndex.get(index);
    const valid = result?.ok === true && isCompleteImageTranslation(result)
      && (result.bubbles.length || (!page.bubbles?.length && !page.translationDraft));
    return {
      page,
      bubbles: valid ? result.bubbles : null,
      watermarks: valid && Array.isArray(result.watermarks) ? result.watermarks : null,
      reason: valid ? '' : (result?.ok ? 'ไม่พบคำแปลภาษาไทย' : 'คลาวด์ไม่ส่งผลที่ใช้ได้')
    };
  });
}

export function summarizeTranslation(pages) {
  const translated = pages.filter(page => page.translated).length;
  const remaining = pages.length - translated;
  return { translated, remaining, total: pages.length, complete: pages.length > 0 && remaining === 0 };
}

export function isValidTranslatedBubble(bubble) {
  const thai = bubble?.thai;
  if (typeof thai !== 'string' || !thai.trim()) return false;
  if (!bubble.manual && hasForeignSentence(thai)) return false;
  if (/[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/.test(thai)) return false;
  if (/[\u0E00-\u0E7F]/.test(thai)) return true;

  const orig = String(bubble?.original || '').trim();
  if (!orig || /[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/.test(orig)) return false;
  if (thai.trim() !== orig) return false;
  return !/[a-zA-Z\u00C0-\u024F\u1E00-\u1EFF]/.test(orig) || /^(?:HP|MP|EXP|[A-Z]+[.\s-]*\d+)$/.test(orig);
}

// A successful OCR call can still be empty or contain only a partial draft.
export function isCompleteImageTranslation(result) {
  return Array.isArray(result?.bubbles) && !result.draft && !result.missing?.length && !result.coverageUncertain
    && (result.bubbles.length > 0 || result.verifiedBlank === true)
    && result.bubbles.every(isValidTranslatedBubble);
}

/** Detect giant solid/artwork-covering legacy Tesseract fallback boxes (`sb_*`) saved without tight eraseLines. */
export function isCorruptedLegacyFallbackBubble(bubble, pageW = 0, pageH = 0) {
  if (!bubble || bubble.manual || bubble.manualBg) return false;
  if (!String(bubble.id || '').startsWith('sb_')) return false;
  if (Array.isArray(bubble.eraseLines) && bubble.eraseLines.length > 0) return false;

  const normW = (Number(bubble.xmax) - Number(bubble.xmin)) / 1000;
  const normH = (Number(bubble.ymax) - Number(bubble.ymin)) / 1000;
  if (!(normW > 0 && normH > 0)) return false;

  const aspect = (pageW > 0 && pageH > 0) ? (pageH / pageW) : 1;
  const hInW = normH * aspect;
  const viewportArea = normW * hInW;

  const bg = String(bubble.bgColor || '').toLowerCase();
  let isColoredBg = false;
  const hexMatch = bg.match(/^#([0-9a-f]{6})$/);
  if (hexMatch && bg !== '#ffffff' && bg !== '#111111') {
    const v = parseInt(hexMatch[1], 16);
    const r = (v >> 16) & 255;
    const g = (v >> 8) & 255;
    const b = v & 255;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    isColoredBg = chroma >= 26 || (lum > 55 && lum < 215);
  }

  if (bubble.shape === 'rounded' && isColoredBg && ((normW > 0.45 && hInW > 0.38) || viewportArea > 0.22)) {
    return true;
  }
  if ((bubble.shape === 'rounded' || bubble.shape === 'ellipse') && ((normW > 0.72 && hInW > 0.65) || viewportArea > 0.50)) {
    return true;
  }
  return false;
}

export function retryAfterSeconds(value) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  return Math.max(0, (Date.parse(value) - Date.now()) / 1000) || 0;
}

import {logIssue} from './usage.js';
// iOS can keep navigator.onLine false after switching between Wi-Fi and cellular.
// Only a fresh response from the configured translation service overrides that hint.
let reachableUntil = 0;
export function translationOnline() {
  return navigator.onLine || Date.now() < reachableUntil;
}
globalThis.addEventListener?.('offline', () => { reachableUntil = 0; });

export async function checkTranslationConnection(workerUrl) {
  if (translationOnline()) return true;
  const base = (workerUrl || '').trim().replace(/\/+$/, '');
  if (!base) return false;
  try {
    const data = await fetchJsonWithTimeout(base + '/health', {cache:'no-store', credentials:'omit'}, 4000);
    if (data?.status === 'online') reachableUntil = Date.now() + 60000;
  } catch { /* The normal offline queue remains available. */ }
  return translationOnline();
}

export async function fetchJsonWithTimeout(url, init = {}, timeoutMs = 15000) {
  const upstream = init.signal;
  const checkCancelled = () => {
    if (upstream?.aborted) throw new DOMException('หยุดแปลแล้ว', 'AbortError');
  };
  checkCancelled();

  checkCancelled();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  upstream?.addEventListener('abort', cancel, {once:true});
  const timer = setTimeout(cancel, timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      const delay = retryAfterSeconds(response.headers.get('Retry-After'));
      const errBody = await response.json().catch(() => null);
      throw Object.assign(new Error('HTTP ' + response.status), {
        status: response.status,
        retryAfter: delay || 0,
        apiError: errBody?.error || '',
        apiCode: errBody?.code || 0
      });
    }
    return await response.json();
  } catch (err) {
    checkCancelled();
    logIssue(err,'request');
    if (err instanceof TypeError) err.code = 'NETWORK_UNAVAILABLE';
    if (controller.signal.aborted) throw Object.assign(new Error('เซิร์ฟเวอร์ไม่ตอบภายในเวลาที่กำหนด'), { code: 'TIMEOUT' });
    throw err;
  } finally {
    upstream?.removeEventListener('abort', cancel);
    clearTimeout(timer);
  }
}

/** Workers can accidentally capture HTML-escaped embedded state after a real image URL. */
export function uniqueChapterImageUrls(rawUrls) {
  const keys = new Set();
  const result = [];
  for (const raw of rawUrls || []) {
    if (typeof raw !== 'string') continue;
    const value = raw.split(/&(?:quot|#34|#x22);|["<>]/i, 1)[0].replace(/&amp;/gi, '&').trim();
    let url;
    try { url = new URL(value); } catch { continue; }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) continue;
    url.hash = '';
    const key = url.href;
    if (keys.has(key)) continue;
    keys.add(key);
    result.push(key);
  }
  return result;
}

/** Backpressure without holding every task behind the slowest item of a fixed batch. */
export async function mapLimited(items, limit, mapper) {
  let next = 0;
  let firstError;
  const results = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!firstError && next < items.length) {
      const index = next++;
      try { results[index] = await mapper(items[index], index); }
      catch (error) { firstError = error || new Error('Task failed'); }
    }
  }));
  if (firstError) throw firstError;
  return results;
}

export function splitTranslationBatches(texts, maxItems = 6, maxChars = 950, maxEncodedBytes = 0) {
  const batches = [];
  let current = [];
  let chars = 0;
  let encBytes = 0;
  const encCap = maxEncodedBytes > 0 ? maxEncodedBytes : Math.max(2400, Math.round(maxChars * 2.5));
  for (const [index, text] of texts.entries()) {
    const str = String(text || '');
    const enc = encodeURIComponent(str).length + 36;
    if (current.length && (current.length >= maxItems || chars + str.length > maxChars || encBytes + enc > encCap)) {
      batches.push(current);
      current = [];
      chars = 0;
      encBytes = 0;
    }
    current.push({ index, text });
    chars += str.length;
    encBytes += enc;
  }
  if (current.length) batches.push(current);
  return batches;
}


export function retryableTranslationError(error) {
  return [408, 425, 429, 500, 502, 503, 504].includes(error?.status)
    || ['TIMEOUT', 'IMAGE_UNAVAILABLE', 'THAI_INCOMPLETE', 'OCR_RETRYABLE'].includes(error?.code)
    || (error instanceof TypeError && /failed to fetch|network/i.test(error.message));
}

export function getChapterTranslationStatus(chapter) {
  const total = Math.max(0, Number(chapter?.pageCount || 0));
  const rawTranslated = Math.max(0, Number(chapter?.translatedCount || 0));
  const translated = total > 0 ? Math.min(total, rawTranslated) : rawTranslated;
  const remaining = Math.max(0, total - translated);
  const pct = total > 0 ? Math.round((translated / total) * 100) : 0;
  const status = (total > 0 && remaining === 0) ? 'done' : (translated > 0 ? 'partial' : 'untranslated');
  return { status, translated, total, remaining, pct, isComplete: status === 'done' };
}

export function getSeriesTranslationSummary(chapters) {
  const list = Array.isArray(chapters) ? chapters : [];
  let totalChapters = 0;
  let doneChapters = 0;
  let partialChapters = 0;
  let untranslatedChapters = 0;
  let totalPages = 0;
  let translatedPages = 0;
  let remainingPages = 0;

  for (const ch of list) {
    totalChapters++;
    const st = getChapterTranslationStatus(ch);
    if (st.status === 'done') doneChapters++;
    else if (st.status === 'partial') partialChapters++;
    else untranslatedChapters++;
    totalPages += st.total;
    translatedPages += st.translated;
    remainingPages += st.remaining;
  }

  const pct = totalPages > 0 ? Math.round((translatedPages / totalPages) * 100) : 0;
  const status = (totalChapters > 0 && doneChapters === totalChapters)
    ? 'done'
    : ((translatedPages > 0 || doneChapters > 0 || partialChapters > 0) ? 'partial' : 'untranslated');

  return {
    status,
    totalChapters,
    doneChapters,
    partialChapters,
    untranslatedChapters,
    totalPages,
    translatedPages,
    remainingPages,
    pct,
    isComplete: status === 'done'
  };
}

export function buildLibraryArchiveSnapshot(seriesList, chaptersBySeriesId) {
  const list = Array.isArray(seriesList) ? seriesList : [];
  const getChapters = (seriesId) => {
    if (chaptersBySeriesId instanceof Map) return chaptersBySeriesId.get(seriesId) || [];
    return chaptersBySeriesId?.[seriesId] || [];
  };

  const seriesItems = [];
  const chapterItems = [];
  let totalChapters = 0;
  let doneChapters = 0;
  let partialChapters = 0;
  let untranslatedChapters = 0;
  let totalPages = 0;
  let translatedPages = 0;
  let remainingPages = 0;

  for (const series of list) {
    const chapters = Array.isArray(getChapters(series?.id)) ? getChapters(series.id) : [];
    const activeChapter = chapters.find((c) => c.id === series.lastChapterId) || chapters[0] || null;
    const summary = getSeriesTranslationSummary(chapters);
    const updatedAt = Number(series?.lastReadAt || series?.updatedAt || activeChapter?.updatedAt || 0);

    seriesItems.push({ series, chapters, activeChapter, summary, updatedAt });

    totalChapters += summary.totalChapters;
    doneChapters += summary.doneChapters;
    partialChapters += summary.partialChapters;
    untranslatedChapters += summary.untranslatedChapters;
    totalPages += summary.totalPages;
    translatedPages += summary.translatedPages;
    remainingPages += summary.remainingPages;

    for (const chapter of chapters) {
      const statusInfo = getChapterTranslationStatus(chapter);
      const chUpdatedAt = Number(chapter?.updatedAt || chapter?.createdAt || series?.lastReadAt || 0);
      chapterItems.push({ series, chapter, statusInfo, updatedAt: chUpdatedAt });
    }
  }

  chapterItems.sort((a, b) => b.updatedAt - a.updatedAt);

  const pct = totalPages > 0 ? Math.round((translatedPages / totalPages) * 100) : 0;
  return {
    totals: {
      totalSeries: seriesItems.length,
      totalChapters,
      doneChapters,
      partialChapters,
      untranslatedChapters,
      totalPages,
      translatedPages,
      remainingPages,
      pct
    },
    seriesItems,
    chapterItems
  };
}

export function filterArchiveItems(items, filter = 'all', query = '') {
  const list = Array.isArray(items) ? items : [];
  const f = filter || 'all';
  const q = String(query || '').trim().toLowerCase();

  return list.filter((item) => {
    const status = item?.statusInfo?.status || item?.summary?.status || 'untranslated';
    if (f !== 'all' && status !== f) return false;
    if (!q) return true;
    const seriesTitle = String(item?.series?.title || '').toLowerCase();
    const chapterTitle = String(item?.chapter?.title || '').toLowerCase();
    if (String(item?.series?.category || '').toLowerCase().includes(q) || seriesTitle.includes(q) || chapterTitle.includes(q)) return true;
    if (Array.isArray(item?.chapters)) {
      return item.chapters.some((c) => String(c?.title || '').toLowerCase().includes(q));
    }
    return false;
  });
}

export function summarizeChapterPages(pages, { translatingIds = null, activeIndex = -1, errorMap = null } = {}) {
  const list = Array.isArray(pages) ? pages : [];
  const hasTranslating = (id) => (
    translatingIds instanceof Set
      ? translatingIds.has(id)
      : (Array.isArray(translatingIds) ? translatingIds.includes(id) : false)
  );
  const getError = (id) => (
    errorMap instanceof Map
      ? (errorMap.get(id) || '')
      : (errorMap?.[id] || '')
  );

  const items = list.map((page, index) => {
    const pageNumber = index + 1;
    const translated = Boolean(page?.translated);
    const isTranslating = hasTranslating(page?.id);
    const bubbleCount = Array.isArray(page?.bubbles) ? page.bubbles.length : 0;
    const draftMissing = Array.isArray(page?.translationDraft?.missing) ? page.translationDraft.missing.length : 0;
    const errorMessage = String(getError(page?.id) || '');
    const status = isTranslating
      ? 'translating'
      : (translated ? 'done' : (draftMissing > 0 ? 'draft' : (errorMessage ? 'error' : 'pending')));
    const isEmptyChecked = Boolean(translated && bubbleCount === 0);

    return {
      index,
      pageNumber,
      pageId: page?.id || '',
      status,
      translated,
      bubbleCount,
      draftMissing,
      errorMessage,
      isEmptyChecked
    };
  });

  const translatedCount = items.filter((it) => it.translated).length;
  const total = items.length;
  const remainingCount = Math.max(0, total - translatedCount);
  const pct = total > 0 ? Math.round((translatedCount / total) * 100) : 0;
  const missingPageNumbers = items.filter((it) => !it.translated).map((it) => it.pageNumber);
  const activePageNumber = (activeIndex >= 0 && activeIndex < total) ? activeIndex + 1 : null;

  return {
    total,
    translatedCount,
    remainingCount,
    pct,
    isComplete: total > 0 && remainingCount === 0,
    missingPageNumbers,
    activePageNumber,
    items
  };
}

export function formatMissingPagesTh(missingPageNumbers, maxShow = 3) {
  const nums = Array.isArray(missingPageNumbers) ? missingPageNumbers : [];
  if (!nums.length) return '';
  if (nums.length <= maxShow) return 'เหลือหน้า ' + nums.join(', ');
  return `เหลือ ${nums.length} หน้า (หน้า ${nums.slice(0, maxShow).join(', ')}...)`;
}



/** Prefer the visible page and nearby forward pages; use chronological fallback
 * only for a full-chapter queue. Never enqueue the same in-flight page twice. */
export function nextReadingTarget(indices, focus, ahead, eligible, fallback = false) {
  const available = new Set(indices.filter(eligible));
  const center = Math.max(0, Number.isFinite(focus) ? Math.trunc(focus) : 0);
  for (let i=center; i<=center+Math.max(0,ahead); i++) if (available.has(i)) return i;
  if (fallback) return indices.find(i=>available.has(i));
  return undefined;
}

export function createLiveRoutePolicy({ deadline = 12000, cooldown = 60000, now = Date.now } = {}) {
  const until = new Map();
  return {
    timeout: live => live ? deadline : 35000,
    available: (base, live) => !live || (until.get(base)||0) <= now(),
    failed(base,error,live) {
      if (live && (error?.code==='TIMEOUT' || error?.code==='NETWORK_UNAVAILABLE' || error?.status>=500 || error?.status===403 || error?.status===404))
        until.set(base,now()+cooldown);
    },
    succeeded(base) { until.delete(base); }
  };
}


// Natural-language separators such as [[[B]]] can be translated to [[[ข]]]
// by Google. Use a numeric marker not present in the input and validate
// every separated line. Any altered marker/count falls back safely.
export function stableBatchMarker(texts) {
  let token=987654321;
  while(texts.some(t=>String(t).includes(String(token))))token++;
  return '[[['+token+']]]';
}
export function parseStableBatch(value,marker,sources) {
  if(typeof value!=='string')return null;
  const parts=value.split(marker).map(s=>s.trim());
  return parts.length===sources.length && parts.every((thai,i)=>
    isValidTranslatedBubble({original:sources[i],thai})) ? parts : null;
}
