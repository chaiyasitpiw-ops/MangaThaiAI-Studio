/**
 * Hanru — Universal Zero-Host Link Fetcher (v2.1)
 * Tries multiple import routes for public chapter pages:
 *  Layer 1: Direct single or multi-line image URLs
 *  Layer 2: User's own Free Cloudflare Worker (site and CDN support varies)
 *  Layer 3: Built-in Zero-Config Engine:
 *           - MangaDex public API
 *           - Jina Reader HTML fetcher (r.jina.ai, CORS-enabled, 24/7 free, zero setup!)
 *           - Automatic smart chapter-container HTML parser (#_imageList, .reading-content, data-src, JSON)
 *           - Automatic wsrv.nl global CORS image proxy fallback for Canvas/AI pixel access
 *  Layer 4: Honest Cloudflare / anti-bot detection -> guides user to 1-tap Safari Bookmarklet
 */

import { uniqueChapterImageUrls } from './translation-reliability.js';

const MANGADEX_CHAPTER_RE = /mangadex\.org\/chapter\/([0-9a-f-]{36})/i;
const DIRECT_IMG_RE = /\.(jpg|jpeg|png|webp|gif|avif)(\?.*)?$/i;

const BLOCKED_KEYWORDS = [
  'avatar', 'icon', 'logo', 'banner', '/ad_', '/ads/', '/ads/general/', 'advert',
  'pixel', 'tracker', 'facebook', 'twitter', '/covers/', 'thumb',
  'casino', 'slot', 'bet', 'gamble', 'ufabet', 'pgslot', 'bk8',
  '1xbet', 'sponsor', 'promo', 'affiliate', 'popup', 'donate',
  'patreon', 'discord', 'watermark', 'credit_page', 'favicon',
  '.svg', 'placeholder', 'loading', 'emoji', 'bg_transparency',
  'gravatar', 'blank.gif', 'spacer',
  'whos.amung.us', '/widget/', 'histats', 'statcounter', 'analytics',
  'doubleclick', 'googlesyndication', 'mc.yandex'
];

const COVER_BLOCKED_KEYWORDS = [
  'avatar', 'icon', 'logo', 'banner', '/ad_', '/ads/', '/ads/general/', 'advert',
  'pixel', 'tracker', 'facebook', 'twitter', 'favicon', '.svg', 'placeholder',
  'loading', 'emoji', 'whos.amung.us', '/widget/', 'histats', 'statcounter',
  'analytics', 'doubleclick', 'googlesyndication', 'mc.yandex', 'gravatar',
  'blank.gif', 'spacer'
];

function isValidMangaImage(url) {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  const lower = url.toLowerCase();
  if (BLOCKED_KEYWORDS.some((kw) => lower.includes(kw))) return false;
  return (
    /\.(jpg|jpeg|png|webp|avif)(\?.*)?$/i.test(lower) ||
    /[?&](format|type)=(webp|jpg|jpeg|png|q90)/i.test(lower)
  );
}

function isValidCoverImage(url) {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  const lower = url.toLowerCase();
  return !COVER_BLOCKED_KEYWORDS.some((kw) => lower.includes(kw));
}

function resolveUrl(raw, baseUrl) {
  try {
    return new URL(String(raw || '').trim(), baseUrl).toString();
  } catch {
    return '';
  }
}

function filterDominantHost(images) {
  if (images.length < 5) return images;
  const counts = new Map();
  for (const url of images) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      counts.set(host, (counts.get(host) || 0) + 1);
    } catch {}
  }
  if (counts.size <= 1) return images;
  let topHost = '';
  let topCount = 0;
  for (const [host, count] of counts.entries()) {
    if (count > topCount) {
      topHost = host;
      topCount = count;
    }
  }
  if (topCount >= 5 && topCount / images.length >= 0.6) {
    return images.filter((url) => {
      try { return new URL(url).hostname.toLowerCase() === topHost; }
      catch { return false; }
    });
  }
  return images;
}

function parseChapterTitles(rawTitle, pageUrl) {
  let clean = String(rawTitle || '')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) {
    const host = new URL(pageUrl).hostname.replace(/^www\./, '');
    return { seriesTitle: host, title: host };
  }
  clean = clean.replace(/\s+(?:—|\|)\s+[^—|]+$/, '').trim();
  clean = clean.replace(/\s*[-–—]\s*(?:Read\b.*|Asura\s*(?:Scans?|Comic).*|Reaper\s*Scans?.*|Flame\s*(?:Scans?|Comics?).*|MangaDex.*|Comick.*|MangaFire.*|Webtoons?.*|Newtoki.*|뉴엑스툰.*)$/i, '').trim();
  const koEpMatch = clean.match(/^(제\s*\d+(?:\.\d+)?\s*화)\s*[·:\-–—]\s*(.+)$/);
  if (koEpMatch) {
    const series = koEpMatch[2].trim();
    return { seriesTitle: series, title: `${koEpMatch[1].trim()} · ${series}` };
  }
  const chMatch = clean.match(/^(.+?)\s*[-–—:]\s*(?:chapter|ch\.?|ep\.?|episode|ตอนที่)\s*(\d+(?:\.\d+)?(?:\s*[-–—]\s*.*)?)$/i);
  if (chMatch) {
    return { seriesTitle: chMatch[1].trim(), title: clean };
  }
  const spaceChMatch = clean.match(/^(.+?)\s+((?:Chapter|Ch\.|Episode|Ep\.|ตอนที่)\s*\d+(?:\.\d+)?(?:\s*[-–—:].*)?)$/);
  if (spaceChMatch) {
    return { seriesTitle: spaceChMatch[1].trim(), title: clean };
  }
  return { seriesTitle: clean, title: clean };
}

/**
 * Parse raw HTML from any manga/webtoon website and extract clean chapter page images in reading order.
 */
export function extractImagesFromHtml(html, pageUrl) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const { seriesTitle, title } = parseChapterTitles(titleMatch ? titleMatch[1] : '', pageUrl);

  // Check if the HTML is actually a Cloudflare / anti-bot verification page
  const lowerHead = html.slice(0, 6000).toLowerCase();
  if (
    lowerHead.includes('cf-browser-verification') ||
    lowerHead.includes('just a moment...') ||
    lowerHead.includes('challenges.cloudflare.com') ||
    lowerHead.includes('browser verification') ||
    lowerHead.includes('attention required! | cloudflare')
  ) {
    const cfErr = new Error(
      'เว็บนี้เปิดระบบตรวจสอบ Cloudflare (กันบอท) จึงไม่สามารถดึงหน้าเว็บอัตโนมัติได้\n\nวิธีเปิดอ่านบน iPhone: เปิดลิงก์นี้ใน Safari ตามปกติก่อนให้เห็นรูปการ์ตูน แล้วกดบุ๊กมาร์ก "ส่งเข้า Hanru" (คัดลอกได้ในแท็บ ตั้งค่า) เพื่อส่งทุกหน้าเข้ามาแปลได้ไม่จำกัดหน้าครับ'
    );
    cfErr.isCorsOrCloudflare = true;
    throw cfErr;
  }

  // Real reader markup often wraps each lazy image in its own nested div.
  const doc = new DOMParser().parseFromString(html, 'text/html');

  // Extract cover from og:image
  let coverUrl = '';
  const ogMeta = doc.querySelector('meta[property="og:image"], meta[name="og:image"]');
  if (ogMeta) {
    const absCover = resolveUrl(ogMeta.getAttribute('content'), pageUrl);
    if (absCover && isValidCoverImage(absCover)) coverUrl = absCover;
  }

  // Extract next / prev chapter links
  let nextChapterUrl = '';
  let prevChapterUrl = '';
  const pageNorm = (() => {
    try { const u = new URL(pageUrl); u.hash = ''; return u.href; } catch { return pageUrl; }
  })();
  for (const a of doc.querySelectorAll('a[href]')) {
    const rawHref = (a.getAttribute('href') || '').trim();
    if (!rawHref || rawHref.startsWith('#') || /^javascript:/i.test(rawHref)) continue;
    const abs = resolveUrl(rawHref, pageUrl);
    if (!abs) continue;
    let absNorm = abs;
    try { const u = new URL(abs); u.hash = ''; absNorm = u.href; } catch {}
    if (absNorm === pageNorm) continue;
    const label = `${a.textContent || ''} ${a.getAttribute('title') || ''} ${a.getAttribute('aria-label') || ''}`.replace(/\s+/g, ' ').trim();
    const rel = (a.getAttribute('rel') || '').toLowerCase();
    if (!nextChapterUrl && (/\bnext\b/.test(rel) || /(?:다음화|다음\s*화|next\s*(?:chapter|ep|episode)|^\s*next\s*$)/i.test(label))) {
      nextChapterUrl = absNorm;
    } else if (!prevChapterUrl && (/\bprev(?:ious)?\b/.test(rel) || /(?:이전화|이전\s*화|prev(?:ious)?\s*(?:chapter|ep|episode)|^\s*prev(?:ious)?\s*$)/i.test(label))) {
      prevChapterUrl = absNorm;
    }
  }

  const readerFrames = doc.querySelectorAll('[data-reader-page], .reader-page-frame');
  const container = doc.querySelector('#_imageList, .reading-content, #readerarea, .chapter-content, .container-chapter-reader');

  const found = [];
  const seen = new Set();
  const add = (raw) => {
    if (!raw || raw.startsWith('data:')) return;
    const cleaned = raw.replace(/\\\//g, '/').replace(/&amp;/g, '&').trim();
    const abs = resolveUrl(cleaned, pageUrl);
    if (abs && isValidMangaImage(abs) && !seen.has(abs)) {
      seen.add(abs);
      found.push(abs);
    }
  };

  function scanImages(scope) {
    for (const image of scope.querySelectorAll('img')) {
      for (const attr of ['data-url', 'data-src', 'data-lazy-src', 'data-original', 'data-cfsrc', 'src']) {
        const before = found.length;
        const value = image.getAttribute(attr);
        if (value) add(value);
        if (found.length > before) break;
        // A repeated primary image must not add its lower-resolution placeholder.
        if (value && seen.has(resolveUrl(value, pageUrl))) break;
      }
    }
  }

  if (readerFrames.length) {
    for (const frame of readerFrames) scanImages(frame);
  } else {
    scanImages(container || doc);
  }

  // Only fall back when the reader itself supplied no pages.
  if ((readerFrames.length || container) && !found.length) scanImages(doc);
  if (!found.length) {
    const attrRe = /(?:data-url|data-src|data-lazy-src|data-original|src)\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = attrRe.exec(html)) !== null) add(m[1]);

    const jsonUrlRe = /https?:\\?\/\\?\/[^\s"'<>\\]+\.(?:jpg|jpeg|png|webp|avif)(?:\?[^\s"'<>\\]*)?/gi;
    while ((m = jsonUrlRe.exec(html)) !== null) add(m[0]);
  }

  return {
    seriesTitle,
    title,
    coverUrl,
    nextChapterUrl,
    prevChapterUrl,
    images: filterDominantHost(uniqueChapterImageUrls(found))
  };
}

/**
 * Import a public chapter link or a list of image links, with fallbacks.
 */
export async function fetchMangaFromUrl(rawInput, workerUrl = '') {
  const input = (rawInput || '').trim();
  if (!input) throw new Error('กรุณาวางลิงก์ตอนมังงะก่อนครับ');

  // Layer 1: Multi-line or direct image URLs pasted directly
  const lines = input.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean);
  const directImgs = lines.filter((l) => /^https?:\/\//i.test(l) && DIRECT_IMG_RE.test(l));
  if (directImgs.length > 0 && directImgs.length === lines.length) {
    return {
      seriesTitle: 'มังงะจากลิงก์ภาพ',
      title: directImgs.length > 1 ? `ตอนจากลิงก์ (${directImgs.length} หน้า)` : 'ภาพมังงะจากลิงก์',
      sourceUrl: directImgs[0],
      importSource: directImgs.join('\n'),
      images: uniqueChapterImageUrls(directImgs),
      referer: new URL(directImgs[0]).origin + '/'
    };
  }

  let url = lines[0];
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;

  let source;
  try { source = new URL(url); } catch { throw new Error('ลิงก์ตอนมังงะไม่ถูกต้อง'); }
  if (source.username || source.password) throw new Error('ไม่รองรับลิงก์ที่ฝังรหัสผ่าน');
  const importResult = (data) => ({
    seriesTitle: data.seriesTitle || data.title || source.hostname,
    title: data.title || source.hostname,
    coverUrl: data.coverUrl || '',
    nextChapterUrl: data.nextChapterUrl || '',
    prevChapterUrl: data.prevChapterUrl || '',
    sourceUrl: url,
    images: data.images,
    referer: url
  });
  const cleanWorker = (workerUrl || '').trim().replace(/\/+$/, '');
  let workerUnavailable = false;
  if (cleanWorker) {
    try {
      const data = await fetchWithTimeout(`${cleanWorker}/extract?url=${encodeURIComponent(url)}`, {}, 12000, async res => {
        const payload = await res.json().catch(() => ({}));
        if (res.status === 401 || res.status === 403 || /HTTP (401|403)|cloudflare|challenge/i.test(payload?.error || '')) {
          const err = new Error('เว็บต้นทางไม่อนุญาตให้นำเข้าลิงก์อัตโนมัติ เปิดตอนใน Safari ตามปกติแล้วลองใช้ “ส่งเข้า Hanru” จากแท็บตั้งค่า');
          err.isCorsOrCloudflare = true;
          throw err;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return payload;
      });
      const images = uniqueChapterImageUrls(Array.isArray(data.images) ? data.images : []);
      if (images.length) return importResult({ ...data, images });
    } catch (error) {
      if (error?.isCorsOrCloudflare) throw error;
      workerUnavailable = true;
    }
  }

  // Try the public source directly before sending the link to any fallback service.
  try {
    const extracted = await fetchWithTimeout(url, {}, 8500, async res => {
      if (res.status === 401 || res.status === 403) {
        const error = new Error('เว็บต้นทางปฏิเสธการเข้าถึง เปิดตอนใน Safari ตามปกติก่อน แล้วใช้ “ส่งเข้า Hanru” จากแท็บตั้งค่า');
        error.isCorsOrCloudflare = true;
        throw error;
      }
      return res.ok ? extractImagesFromHtml(await res.text(), url) : null;
    });
    if (extracted?.images.length) return importResult(extracted);
  } catch (err) {
    if (err?.isCorsOrCloudflare) throw err;
  }

  // Layer 3A: Direct MangaDex Public API
  const mdMatch = url.match(MANGADEX_CHAPTER_RE);
  if (mdMatch) {
    try {
      const chapterId = mdMatch[1];
      const [metaRes, atHomeRes] = await Promise.all([
        fetch(`https://api.mangadex.org/chapter/${chapterId}?includes[]=manga`),
        fetch(`https://api.mangadex.org/at-home/server/${chapterId}`)
      ]);
      if (!atHomeRes.ok) throw new Error(`HTTP ${atHomeRes.status}`);
      const atHome = await atHomeRes.json();
      const meta = metaRes.ok ? await metaRes.json() : null;
      const useSaver = Boolean(atHome.chapter?.dataSaver?.length);
      const files = useSaver ? atHome.chapter.dataSaver : (atHome.chapter?.data || []);
      if (!files.length) throw new Error('ไม่พบหน้าภาพในตอน MangaDex นี้');

      const qualityFolder = useSaver ? 'data-saver' : 'data';
      const images = files.map((f) => `${atHome.baseUrl}/${qualityFolder}/${atHome.chapter.hash}/${f}`);
      const attrs = meta?.data?.attributes || {};
      const mangaRel = (meta?.data?.relationships || []).find((r) => r.type === 'manga');
      const mangaTitles = mangaRel?.attributes?.title || {};
      const seriesTitle =
        mangaTitles.th || mangaTitles.en || Object.values(mangaTitles)[0] || 'MangaDex';
      const chapterNum = attrs.chapter ? `ตอนที่ ${attrs.chapter}` : 'ตอนเดี่ยว';
      const chapterTitle = attrs.title ? `${chapterNum} — ${attrs.title}` : chapterNum;

      return {
        seriesTitle,
        title: chapterTitle,
        sourceUrl: url,
        images,
        referer: 'https://mangadex.org/'
      };
    } catch {
      const corsErr = new Error(
        'MangaDex จำกัด CORS บนโดเมนเว็บออนไลน์\n\nวิธีเปิดอ่านได้ทุกเว็บแบบไร้โฮส 24 ชม.:\n1. เปิดตอนใน Safari ตามปกติแล้วกดบุ๊กมาร์ก "ส่งเข้า Hanru" (ในแท็บ ตั้งค่า) หรือ\n2. ดีพลอย Cloudflare Worker ฟรี 1 นาทีแล้ววาง URL ในแท็บ ตั้งค่า'
      );
      corsErr.isCorsOrCloudflare = true;
      throw corsErr;
    }
  }

  // Layer 3B: Zero-Config Universal Webpage Fetch via Jina Reader HTML (CORS-enabled 24/7 free!)
  try {
    const html = await fetchWithTimeout(`https://r.jina.ai/${url}`, {
      headers: { 'X-Return-Format': 'html' }
    }, 12000, res => res.ok ? res.text() : null);
    if (html) {
      const extracted = extractImagesFromHtml(html, url);
      if (extracted.images.length > 0) {
        return {
          seriesTitle: extracted.seriesTitle,
          title: extracted.title,
          sourceUrl: url,
          images: extracted.images,
          referer: url
        };
      }
    }
  } catch (err) {
    if (err?.isCorsOrCloudflare) throw err;
  }

  // Layer 4: Clear guidance for protected/JS-only sites
  const fallbackErr = new Error(
    (workerUnavailable ? 'เซิร์ฟเวอร์นำเข้าไม่ตอบ และวิธีสำรองยังโหลดภาพไม่ได้' : 'ยังดึงภาพจากลิงก์นี้ไม่ได้') +
    '\nลองเปิดตอนใน Safari จนเห็นรูป แล้วใช้ “ส่งเข้า Hanru” จากแท็บตั้งค่า เว็บที่จำกัดการเข้าถึงบางแห่งอาจยังนำเข้าไม่ได้'
  );
  fallbackErr.isCorsOrCloudflare = true;
  throw fallbackErr;
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 12000, readBody = null) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...opts, signal: ctrl.signal });
    return readBody ? await readBody(response) : response;
  } finally {
    clearTimeout(timer);
  }
}

export const IMAGE_CACHE_NAME = 'mangathai-images-v1';
const MAX_CACHED_IMAGES = 140;

const directBlockedHosts = new Set();
const hostRouteHealth = new Map();
const inFlightImageFetches = new Map();

function extractHost(urlOrHost) {
  try {
    const raw = String(urlOrHost || '').trim();
    if (!raw) return '';
    return raw.includes('://') ? new URL(raw).hostname.toLowerCase() : raw.toLowerCase();
  } catch {
    return '';
  }
}

export function isHostDirectBlocked(urlOrHost) {
  const h = extractHost(urlOrHost);
  return Boolean(h && (directBlockedHosts.has(h) || hostRouteHealth.get(h)?.directFailed));
}

export function markImageHostRouteFailed(urlOrHost, route) {
  const h = extractHost(urlOrHost);
  if (!h) return;
  const cur = hostRouteHealth.get(h) || { directFailed: false, workerFailed: false, preferred: '', updatedAt: 0 };
  if (route === 'direct') {
    if (directBlockedHosts.size >= 200) directBlockedHosts.clear();
    directBlockedHosts.add(h);
    cur.directFailed = true;
    if (cur.preferred === 'direct') cur.preferred = '';
  } else if (route === 'worker') {
    cur.workerFailed = true;
    if (cur.preferred === 'worker') cur.preferred = '';
  }
  cur.updatedAt = Date.now();
  if (hostRouteHealth.size >= 200 && !hostRouteHealth.has(h)) hostRouteHealth.clear();
  hostRouteHealth.set(h, cur);
}

export function markImageHostRouteSuccess(urlOrHost, route) {
  const h = extractHost(urlOrHost);
  if (!h) return;
  const cur = hostRouteHealth.get(h) || { directFailed: false, workerFailed: false, preferred: '', updatedAt: 0 };
  cur.preferred = route || cur.preferred;
  if (route === 'worker') cur.workerFailed = false;
  if (route === 'direct') {
    cur.directFailed = false;
    directBlockedHosts.delete(h);
  }
  cur.updatedAt = Date.now();
  if (hostRouteHealth.size >= 200 && !hostRouteHealth.has(h)) hostRouteHealth.clear();
  hostRouteHealth.set(h, cur);
}

export function resetImageHostRoutes() {
  directBlockedHosts.clear();
  hostRouteHealth.clear();
  inFlightImageFetches.clear();
}

export function getImageFetchCandidates(imageUrl, referer = '', workerUrl = '') {
  const cleanWorker = (workerUrl || '').trim().replace(/\/+$/, '');
  const enc = encodeURIComponent(imageUrl);
  const host = extractHost(imageUrl);
  const health = host ? hostRouteHealth.get(host) : null;

  const directCand = { route: 'direct', url: imageUrl, opts: { mode: 'cors' }, timeout: 3500, isDirect: true };
  const workerCand = cleanWorker ? {
    route: 'worker',
    url: `${cleanWorker}/image?url=${enc}&referer=${encodeURIComponent(referer || '')}`,
    opts: { mode: 'cors' },
    timeout: 7500,
    isDirect: false
  } : null;
  const wsrvCand = {
    route: 'wsrv',
    url: `https://wsrv.nl/?url=${enc}&w=1400&we&output=jpg&q=85`,
    opts: { mode: 'cors' },
    timeout: 8000,
    isDirect: false
  };
  const weservCand = {
    route: 'weserv',
    url: `https://images.weserv.nl/?url=${enc}&w=1100&we&output=jpg&q=80`,
    opts: { mode: 'cors' },
    timeout: 7500,
    isDirect: false
  };

  if (health?.preferred === 'wsrv') {
    return [wsrvCand, ...(workerCand ? [workerCand] : []), weservCand];
  }
  if (health?.preferred === 'worker' && workerCand) {
    return [workerCand, wsrvCand, weservCand];
  }
  if ((health?.directFailed || (host && directBlockedHosts.has(host)))) {
    if (workerCand && !health?.workerFailed) {
      return [workerCand, wsrvCand, weservCand];
    }
    return [wsrvCand, weservCand, ...(workerCand ? [workerCand] : [])];
  }

  return [directCand, ...(workerCand ? [workerCand] : []), wsrvCand, weservCand];
}

async function readCachedImageBlob(imageUrl) {
  if (!/^https?:\/\//i.test(imageUrl || '') || typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(IMAGE_CACHE_NAME);
    const hit = await cache.match(imageUrl);
    if (!hit || !hit.ok) return null;
    const blob = await hit.blob();
    return (blob && blob.size > 500) ? blob : null;
  } catch {
    return null;
  }
}

async function writeCachedImageBlob(imageUrl, blob) {
  if (!/^https?:\/\//i.test(imageUrl || '') || !blob || blob.size <= 500 || typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(IMAGE_CACHE_NAME);
    await cache.put(imageUrl, new Response(blob, {
      status: 200,
      headers: { 'Content-Type': blob.type || 'image/jpeg' }
    }));
    const keys = await cache.keys();
    if (keys.length > MAX_CACHED_IMAGES) {
      const toDelete = Math.max(1, keys.length - MAX_CACHED_IMAGES + 25);
      await Promise.all(keys.slice(0, toDelete).map((k) => cache.delete(k)));
    }
  } catch {}
}

export async function clearImageCache() {
  if (typeof caches === 'undefined') return false;
  try {
    return await caches.delete(IMAGE_CACHE_NAME);
  } catch {
    return false;
  }
}

async function tryFetchImageCandidate(cand, host, externalSignal = null) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cand.timeout);
  const onExternalAbort = () => ctrl.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  try {
    const res = await fetch(cand.url, { ...cand.opts, signal: ctrl.signal });
    if (!res.ok) {
      if ((cand.isDirect || cand.route === 'worker') && host && (res.status === 401 || res.status === 403 || (cand.route === 'worker' && res.status >= 500))) {
        markImageHostRouteFailed(host, cand.route);
      }
      return { ok: false, status: res.status };
    }
    const blob = await res.blob();
    if (blob && blob.size > 500 && (!blob.type || blob.type.startsWith('image/'))) {
      return { ok: true, blob, route: cand.route };
    }
    return { ok: false, status: res.status };
  } catch {
    if (!externalSignal?.aborted && (cand.isDirect || cand.route === 'worker') && host) {
      markImageHostRouteFailed(host, cand.route);
    }
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function fetchWorkerAndWsrvHedged(workerCand, wsrvCand, host) {
  const workerCtrl = new AbortController();
  const wsrvCtrl = new AbortController();
  let hedgeTimer = null;

  const pWorker = tryFetchImageCandidate(workerCand, host, workerCtrl.signal).finally(() => {
    if (hedgeTimer) { clearTimeout(hedgeTimer); hedgeTimer = null; }
  });

  const pHedge = new Promise((resolve) => {
    let started = false;
    const startWsrv = () => {
      if (started) return;
      started = true;
      resolve(tryFetchImageCandidate(wsrvCand, host, wsrvCtrl.signal));
    };
    hedgeTimer = setTimeout(startWsrv, 2800);
    pWorker.then((res) => {
      if (!res?.ok) startWsrv();
    });
  });

  const winner = await new Promise((resolve) => {
    let pending = 2;
    let settled = false;
    const handle = (res, source) => {
      if (settled) return;
      if (res?.ok) {
        settled = true;
        resolve({ ...res, source });
        return;
      }
      pending--;
      if (pending === 0) {
        settled = true;
        resolve(null);
      }
    };
    pWorker.then((res) => handle(res, 'worker'));
    pHedge.then((res) => handle(res, 'wsrv'));
  });

  if (hedgeTimer) { clearTimeout(hedgeTimer); hedgeTimer = null; }
  if (winner?.ok) {
    if (winner.source === 'worker') wsrvCtrl.abort();
    else workerCtrl.abort();
    return winner;
  }
  return null;
}

/**
 * Fetch a remote image URL as a clean Blob so Canvas & AI can read pixels without CORS taint.
 * Uses persistent CacheStorage, in-flight deduplication, per-host route memory, and hedged fallback.
 */
export async function fetchImageAsBlob(imageUrl, referer = '', workerUrl = '') {
  const cachedBlob = await readCachedImageBlob(imageUrl);
  if (cachedBlob) return cachedBlob;

  if (inFlightImageFetches.has(imageUrl)) {
    return inFlightImageFetches.get(imageUrl);
  }

  const job = (async () => {
    const host = extractHost(imageUrl);
    const candidates = getImageFetchCandidates(imageUrl, referer, workerUrl);

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const next = candidates[i + 1];
      let out = null;

      if (c.route === 'worker' && next?.route === 'wsrv') {
        out = await fetchWorkerAndWsrvHedged(c, next, host);
        i++; // consumed next
      } else {
        out = await tryFetchImageCandidate(c, host);
      }

      if (out?.ok && out.blob) {
        markImageHostRouteSuccess(host, out.route);
        writeCachedImageBlob(imageUrl, out.blob);
        return out.blob;
      }
    }

    throw Object.assign(new Error('โหลดภาพต้นทางไม่สำเร็จ'), { code: 'IMAGE_UNAVAILABLE' });
  })();

  inFlightImageFetches.set(imageUrl, job);
  try {
    return await job;
  } finally {
    if (inFlightImageFetches.get(imageUrl) === job) {
      inFlightImageFetches.delete(imageUrl);
    }
  }
}
