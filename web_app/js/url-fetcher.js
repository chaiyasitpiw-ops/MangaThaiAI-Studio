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

import { privateSpace } from './private-space.js';
import { uniqueChapterImageUrls } from './translation-reliability.js';

const MANGADEX_CHAPTER_RE = /mangadex\.org\/chapter\/([0-9a-f-]{36})/i;
const DIRECT_IMG_RE = /\.(jpg|jpeg|png|webp|gif|avif)(\?.*)?$/i;

const BLOCKED_KEYWORDS = [
  '/ad_', '/ads/', '/ads/general/', 'advert',
  'pixel', 'tracker', 'facebook', 'twitter', '/covers/',
  'casino', 'gamble', 'ufabet', 'pgslot', 'bk8',
  '1xbet', 'sponsor', 'affiliate', 'donate',
  'patreon', 'discord', 'watermark', 'credit_page', 'favicon',
  '.svg', 'placeholder', 'loading', 'bg_transparency',
  'gravatar', 'blank.gif', 'spacer',
  'whos.amung.us', '/widget/', 'histats', 'statcounter', 'analytics',
  'doubleclick', 'googlesyndication', 'mc.yandex'
];

const BLOCKED_WORD_RE = /(?:^|[\/._?&=-])(?:avatar|icon|logo|banner|thumb|slot|bet|promo|popup|emoji)\d*(?:[\/._?&=]|$)/i;

const COVER_BLOCKED_KEYWORDS = [
  '/ad_', '/ads/', '/ads/general/', 'advert',
  'pixel', 'tracker', 'facebook', 'twitter', 'favicon', '.svg', 'placeholder',
  'loading', 'whos.amung.us', '/widget/', 'histats', 'statcounter',
  'analytics', 'doubleclick', 'googlesyndication', 'mc.yandex', 'gravatar',
  'blank.gif', 'spacer'
];

const COVER_BLOCKED_WORD_RE = /(?:^|[\/._?&=-])(?:avatar|icon|logo|banner|emoji)\d*(?:[\/._?&=]|$)/i;

function isValidMangaImage(url, inReaderContainer = false) {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  const lower = url.toLowerCase();
  if (BLOCKED_KEYWORDS.some((kw) => lower.includes(kw))) return false;
  if (BLOCKED_WORD_RE.test(lower)) return false;
  if (
    /\.(jpg|jpeg|png|webp|avif)(\?.*)?$/i.test(lower) ||
    /(?:^|[?&])(?:format|fm|type|output|ext)=(?:webp|jpg|jpeg|png|avif|q\d+|auto)\b/i.test(lower) ||
    /\/(?:_next\/image|cdn-cgi\/image|image\/upload|download\/resource)\b/i.test(lower) ||
    /lh\d+\.googleusercontent\.com\//i.test(lower)
  ) {
    return true;
  }
  if (
    inReaderContainer &&
    !/\.(?:gif|svg|ico|js|mjs|css|html?|xml|json|woff2?|ttf|eot|mp4|webm|mp3|pdf)(?:\?.*)?$/i.test(lower)
  ) {
    return true;
  }
  return false;
}

function isValidCoverImage(url) {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  const lower = url.toLowerCase();
  return !COVER_BLOCKED_KEYWORDS.some((kw) => lower.includes(kw)) && !COVER_BLOCKED_WORD_RE.test(lower);
}

function resolveUrl(raw, baseUrl) {
  try {
    return new URL(String(raw || '').trim(), baseUrl).toString();
  } catch {
    return '';
  }
}

function baseDomainForHost(host) {
  const clean = String(host || '').toLowerCase().replace(/\.$/, '');
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return clean;
  const tail2 = parts.slice(-2).join('.');
  if (/^(?:co|com|net|org|gov|ac|edu)\.[a-z]{2}$/i.test(tail2) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return tail2;
}

function filterDominantHost(images) {
  if (images.length < 5) return images;
  const counts = new Map();
  for (const url of images) {
    try {
      const domain = baseDomainForHost(new URL(url).hostname);
      counts.set(domain, (counts.get(domain) || 0) + 1);
    } catch {}
  }
  if (counts.size <= 1) return images;
  let topDomain = '';
  let topCount = 0;
  for (const [domain, count] of counts.entries()) {
    if (count > topCount) {
      topDomain = domain;
      topCount = count;
    }
  }
  if (topCount >= 5 && topCount / images.length >= 0.6) {
    return images.filter((url) => {
      try { return baseDomainForHost(new URL(url).hostname) === topDomain; }
      catch { return false; }
    });
  }
  return images;
}

export function parseChapterTitles(rawTitle, pageUrl) {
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
  clean = clean.replace(/\s*[-–—]\s*(?:Read\b.*|Asura\s*(?:Scans?|Comic).*|Reaper\s*Scans?.*|Flame\s*(?:Scans?|Comics?).*|MangaDex.*|Comick.*|MangaFire.*|Webtoons?.*|SubManhwa.*|Newtoki.*|뉴엑스툰.*)$/i, '').trim();
  clean = clean.replace(/\s+en\s+espa[nñ]ol\b.*$/i, '').trim();
  const koEpMatch = clean.match(/^(제\s*\d+(?:\.\d+)?\s*화)\s*[·:\-–—]\s*(.+)$/);
  if (koEpMatch) {
    const series = koEpMatch[2].trim();
    return { seriesTitle: series, title: `${koEpMatch[1].trim()} · ${series}` };
  }
  const chMatch = clean.match(/^(.+?)\s*[-–—:]\s*(?:chapter|ch\.?|ep\.?|episode|cap[ií]tulo|cap\.?|episodio|ตอนที่)\s*(\d+(?:\.\d+)?(?:\s*[-–—]\s*.*)?)$/i);
  if (chMatch) {
    return { seriesTitle: chMatch[1].trim(), title: clean };
  }
  const spaceChMatch = clean.match(/^(.+?)\s+((?:Chapter|Ch\.|Episode|Ep\.|Cap[ií]tulo|Cap\.|Episodio|ตอนที่)\s*\d+(?:\.\d+)?(?:\s*[-–—:].*)?)$/);
  if (spaceChMatch) {
    return { seriesTitle: spaceChMatch[1].trim(), title: clean };
  }
  return { seriesTitle: clean, title: clean };
}

function parseSrcsetBestUrl(srcset) {
  if (!srcset) return '';
  let bestUrl = '';
  let bestScore = -1;
  for (const part of String(srcset).split(',')) {
    const tokens = part.trim().split(/\s+/);
    const u = tokens[0];
    if (!u) continue;
    let score = 1;
    const desc = tokens[1] || '';
    if (/^\d+w$/i.test(desc)) score = parseInt(desc, 10);
    else if (/^\d+(?:\.\d+)?x$/i.test(desc)) score = parseFloat(desc) * 1000;
    if (score > bestScore) {
      bestScore = score;
      bestUrl = u;
    }
  }
  return bestUrl;
}

export function computeNextSequentialImageUrl(imageUrl) {
  try {
    const u = new URL(String(imageUrl || '').trim());
    const m = u.pathname.match(/^(.*?\/(?:[a-z_-]*?)?)(\d{1,5})(\.(?:jpg|jpeg|png|webp|avif))$/i);
    if (!m) return '';
    const prefix = m[1];
    const numStr = m[2];
    const ext = m[3];
    const nextNum = parseInt(numStr, 10) + 1;
    let nextStr = String(nextNum);
    if (numStr.length > nextStr.length && numStr.startsWith('0')) {
      nextStr = nextStr.padStart(numStr.length, '0');
    }
    const nextUrl = new URL(u.href);
    nextUrl.pathname = `${prefix}${nextStr}${ext}`;
    return nextUrl.href;
  } catch {
    return '';
  }
}

function detectNextPrevUrls(doc, pageUrl, primaryImageUrls = []) {
  let nextUrl = '';
  let prevUrl = '';
  let pageHost = '';
  let pageNorm = pageUrl;
  try {
    const u = new URL(pageUrl);
    u.hash = '';
    pageNorm = u.href;
    pageHost = u.hostname.replace(/^www\./, '').toLowerCase();
  } catch {}

  const normalizeHref = (rawHref) => {
    const raw = String(rawHref || '').trim();
    if (!raw || raw.startsWith('#') || /^(?:javascript|mailto|tel|data):/i.test(raw)) return '';
    const abs = resolveUrl(raw, pageUrl);
    if (!abs || !/^https?:\/\//i.test(abs)) return '';
    try {
      const u = new URL(abs);
      u.hash = '';
      if (u.href === pageNorm) return '';
      return u.href;
    } catch {
      return '';
    }
  };

  // 1. <link rel="next" / "prev">
  for (const lnk of doc.querySelectorAll('link[rel][href]')) {
    const rel = (lnk.getAttribute('rel') || '').toLowerCase();
    const norm = normalizeHref(lnk.getAttribute('href'));
    if (!norm) continue;
    if (!nextUrl && /\bnext\b/.test(rel)) nextUrl = norm;
    else if (!prevUrl && /\bprev(?:ious)?\b/.test(rel)) prevUrl = norm;
  }

  const anchors = [...doc.querySelectorAll('a[href]')];
  const anchorNorms = new Set();

  // 2. <a href> directly wrapping a primary <img> on single-image pages
  if (!nextUrl && primaryImageUrls.length === 1) {
    const primarySet = new Set(primaryImageUrls);
    for (const a of anchors) {
      const cls = `${a.className || ''} ${a.id || ''}`;
      if (/\b(?:disabled|inactive|is-disabled)\b/i.test(cls) || a.getAttribute('aria-disabled') === 'true') continue;
      const im = a.querySelector('img');
      if (!im) continue;
      const absNorm = normalizeHref(a.getAttribute('href'));
      if (!absNorm) continue;
      let aUrl;
      try { aUrl = new URL(absNorm); } catch { continue; }
      const aHost = aUrl.hostname.replace(/^www\./, '').toLowerCase();
      if (pageHost && aHost !== pageHost) continue;
      if (aUrl.pathname === '/' && !aUrl.search) continue;
      const label = `${a.textContent || ''} ${a.getAttribute('title') || ''} ${aUrl.pathname}`;
      if (/\b(?:back|home|index|gallery|list|menu|return|parent)\b/i.test(label)) continue;

      let wrapsPrimary = false;
      for (const attr of ['data-url', 'data-src', 'data-lazy-src', 'data-original', 'data-cfsrc', 'src']) {
        const val = im.getAttribute(attr);
        if (val && primarySet.has(resolveUrl(val, pageUrl))) {
          wrapsPrimary = true;
          break;
        }
      }
      if (wrapsPrimary) {
        nextUrl = absNorm;
        break;
      }
    }
  }

  // 3. Multilingual Next/Prev text, rel, title, aria-label, class, id
  const NEXT_LABEL_RE = /(?:다음\s*화|다음\s*페이지|다음|다음장|next\s*(?:chapter|ch\.?|ep\.?|episode|page|image|img|photo|pic)|siguiente(?:\s*(?:cap[ií]tulo|p[aá]gina|imagen|episodio))?|cap[ií]tulo\s*siguiente|pr[oó]ximo(?:\s*cap[ií]tulo)?|^\s*(?:next|siguiente|ต่อไป|ถัดไป|หน้าถัดไป|รูปถัดไป|ภาพถัดไป|ตอนถัดไป|次へ|次のページ|次の画像|下一页|下一頁|下一张|下一張|›|»|>|→|▶)\s*$|(?:หน้าถัดไป|รูปถัดไป|ภาพถัดไป|ตอนถัดไป|ถัดไป|次へ|下一页|下一頁|下一张))/i;
  const PREV_LABEL_RE = /(?:이전\s*화|이전\s*페이지|이전|prev(?:ious)?\s*(?:chapter|ch\.?|ep\.?|episode|page|image|img|photo|pic)|anterior(?:\s*(?:cap[ií]tulo|p[aá]gina|imagen|episodio))?|cap[ií]tulo\s*anterior|^\s*(?:prev(?:ious)?|anterior|ก่อนหน้า|หน้าก่อน|รูปก่อนหน้า|ภาพก่อนหน้า|ตอนก่อนหน้า|前へ|前のページ|上一页|上一頁|上一张|上一張|‹|«|<|←|◀)\s*$|(?:หน้าก่อน|รูปก่อนหน้า|ภาพก่อนหน้า|ตอนก่อนหน้า|ก่อนหน้า|前へ|上一页|上一頁|上一张))/i;
  const NEXT_CLASS_RE = /\b(?:next|next[-_]?page|next[-_]?img|next[-_]?btn|btn[-_]?next|page[-_]?next|img[-_]?next|nav[-_]?next|go[-_]?next|arrow[-_]?right|pagination[-_]?next)\b/i;
  const PREV_CLASS_RE = /\b(?:prev|previous|prev[-_]?page|prev[-_]?img|prev[-_]?btn|btn[-_]?prev|page[-_]?prev|img[-_]?prev|nav[-_]?prev|go[-_]?prev|arrow[-_]?left|pagination[-_]?prev)\b/i;

  for (const a of anchors) {
    const absNorm = normalizeHref(a.getAttribute('href'));
    if (!absNorm) continue;
    anchorNorms.add(absNorm);
    const classId = `${a.className || ''} ${a.id || ''}`;
    if (/\b(?:disabled|inactive|is-disabled)\b/i.test(classId) || a.getAttribute('aria-disabled') === 'true') continue;
    const label = `${a.textContent || ''} ${a.getAttribute('title') || ''} ${a.getAttribute('aria-label') || ''}`.replace(/\s+/g, ' ').trim();
    const rel = (a.getAttribute('rel') || '').toLowerCase();
    if (!nextUrl && (/\bnext\b/.test(rel) || NEXT_LABEL_RE.test(label) || NEXT_CLASS_RE.test(classId))) {
      nextUrl = absNorm;
    } else if (!prevUrl && (/\bprev(?:ious)?\b/.test(rel) || PREV_LABEL_RE.test(label) || PREV_CLASS_RE.test(classId))) {
      prevUrl = absNorm;
    }
  }

  // 4. Numeric URL pagination matched against actual same-host <a href> links
  if (!nextUrl || !prevUrl) {
    try {
      const pu = new URL(pageNorm);
      const paramNames = ['page', 'p', 'pg', 'img', 'photo', 'idx', 'num', 'pic', 'i'];
      const candidateNexts = [];
      const candidatePrevs = [];

      const padMatch = (num, rawStr) => {
        const nextStr = String(num);
        return rawStr.length > nextStr.length && rawStr.startsWith('0')
          ? nextStr.padStart(rawStr.length, '0')
          : nextStr;
      };

      for (const key of paramNames) {
        const val = pu.searchParams.get(key);
        if (val && /^\d{1,5}$/.test(val)) {
          const n = parseInt(val, 10);
          const uNext = new URL(pu.href);
          uNext.searchParams.set(key, padMatch(n + 1, val));
          candidateNexts.push(uNext.href);
          if (n > 1) {
            const uPrev = new URL(pu.href);
            uPrev.searchParams.set(key, padMatch(n - 1, val));
            candidatePrevs.push(uPrev.href);
          }
        }
      }

      const pathMatch = pu.pathname.match(/^(.*?)(\d+)(\/?(?:\.html?)?)$/i);
      if (pathMatch) {
        const prefix = pathMatch[1];
        const numStr = pathMatch[2];
        const suffix = pathMatch[3];
        const n = parseInt(numStr, 10);
        if (prefix.endsWith('/') || /[-_=]$/.test(prefix) || prefix === '') {
          const uNext = new URL(pu.href);
          uNext.pathname = `${prefix}${padMatch(n + 1, numStr)}${suffix}`;
          candidateNexts.push(uNext.href);
          if (n > 1) {
            const uPrev = new URL(pu.href);
            uPrev.pathname = `${prefix}${padMatch(n - 1, numStr)}${suffix}`;
            candidatePrevs.push(uPrev.href);
          }
        }
      }

      if (!nextUrl) {
        const hit = candidateNexts.find((cand) => anchorNorms.has(cand));
        if (hit) nextUrl = hit;
      }
      if (!prevUrl) {
        const hit = candidatePrevs.find((cand) => anchorNorms.has(cand));
        if (hit) prevUrl = hit;
      }
    } catch {}
  }

  // 5. <select> page dropdown options
  if (!nextUrl || !prevUrl) {
    for (const sel of doc.querySelectorAll('select')) {
      const opts = [];
      let selectedIdx = -1;
      for (const opt of sel.querySelectorAll('option')) {
        const val = (opt.getAttribute('value') || '').trim();
        if (/^(?:https?:\/\/|\/)/i.test(val)) {
          const norm = normalizeHref(val);
          if (norm) {
            if (opt.hasAttribute('selected') || opt.selected) selectedIdx = opts.length;
            opts.push(norm);
          }
        }
      }
      if (selectedIdx >= 0) {
        if (!nextUrl && selectedIdx + 1 < opts.length) nextUrl = opts[selectedIdx + 1];
        if (!prevUrl && selectedIdx - 1 >= 0) prevUrl = opts[selectedIdx - 1];
        break;
      }
    }
  }

  return { nextUrl, prevUrl };
}

/**
 * Parse raw HTML from any website and extract clean page images in reading order.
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

  const readerFrames = doc.querySelectorAll('[data-reader-page], .reader-page-frame');
  const container = doc.querySelector('#_imageList, .reading-content, #readerarea, .chapter-content, .container-chapter-reader, .viewer-cnt #all, .rd-main #all');
  const galleryContainer = doc.querySelector(
    '#image-container, .image-container, #img-wrapper, .viewer-img, .view_img, #main-image, .comic-page, .gallery-image, #toon_content_imgs, .board-view-img'
  );

  const LAZY_IMG_ATTRS = [
    'data-url', 'data-src', 'data-lazy-src', 'data-lazy', 'data-original-src',
    'data-original', 'data-full-url', 'data-image', 'data-img', 'data-echo',
    'data-page-src', 'data-actualsrc', 'data-cfsrc', 'src'
  ];

  const found = [];
  const seen = new Set();
  const add = (raw, inReaderContainer = false) => {
    if (!raw || raw.startsWith('data:')) return;
    const cleaned = raw.replace(/\\\//g, '/').replace(/&amp;/gi, '&').trim();
    const abs = resolveUrl(cleaned, pageUrl);
    if (abs && isValidMangaImage(abs, inReaderContainer) && !seen.has(abs)) {
      seen.add(abs);
      found.push(abs);
    }
  };

  function scanImages(scope, inReaderContainer = false) {
    for (const image of scope.querySelectorAll('img')) {
      if (image.closest?.('.rd-sb, .rd-scan, .rd-sb-av, .rd-end, .rd-side')) continue;
      let addedThisImg = false;
      for (const attr of LAZY_IMG_ATTRS) {
        const before = found.length;
        const value = image.getAttribute(attr);
        if (value) add(value, inReaderContainer);
        if (found.length > before) {
          addedThisImg = true;
          break;
        }
        // A repeated primary image must not add its lower-resolution placeholder.
        if (value && seen.has(resolveUrl(value, pageUrl))) {
          addedThisImg = true;
          break;
        }
      }
      if (!addedThisImg) {
        const srcset = image.getAttribute('data-srcset') || image.getAttribute('srcset');
        if (srcset) {
          const best = parseSrcsetBestUrl(srcset);
          if (best) add(best, inReaderContainer);
        }
      }
    }
    for (const sourceEl of scope.querySelectorAll('source')) {
      if (sourceEl.closest?.('.rd-sb, .rd-scan, .rd-sb-av, .rd-end, .rd-side')) continue;
      const srcset = sourceEl.getAttribute('data-srcset') || sourceEl.getAttribute('srcset');
      if (srcset) {
        const best = parseSrcsetBestUrl(srcset);
        if (best) add(best, inReaderContainer);
      }
    }
    for (const ns of scope.querySelectorAll('noscript')) {
      if (ns.closest?.('.rd-sb, .rd-scan, .rd-sb-av, .rd-end, .rd-side')) continue;
      const raw = ns.textContent || ns.innerHTML || '';
      if (!/<img\b/i.test(raw)) continue;
      const innerDoc = new DOMParser().parseFromString(raw, 'text/html');
      for (const image of innerDoc.querySelectorAll('img')) {
        for (const attr of LAZY_IMG_ATTRS) {
          const val = image.getAttribute(attr);
          if (val) {
            const before = found.length;
            add(val, inReaderContainer);
            if (found.length > before) break;
          }
        }
      }
    }
  }

  let fromDedicatedReader = false;

  if (readerFrames.length) {
    for (const frame of readerFrames) scanImages(frame, true);
    if (found.length) fromDedicatedReader = true;
  } else if (container) {
    scanImages(container, true);
    if (found.length) fromDedicatedReader = true;
  } else if (galleryContainer) {
    scanImages(galleryContainer, true);
  } else {
    const mainScope = doc.querySelector('main, article, figure');
    if (mainScope) scanImages(mainScope);
    if (!found.length) scanImages(doc);
  }

  if (!found.length && /\b(?:viewer-cnt|rd-viewer|rd-main|scan-page|page_image)\b/i.test(html)) {
    const pagesJsonMatch = html.match(/\bvar\s+pages\s*=\s*(\[[\s\S]*?\])\s*;/i);
    if (pagesJsonMatch) {
      try {
        const parsedPages = JSON.parse(pagesJsonMatch[1]);
        if (Array.isArray(parsedPages)) {
          const ordered = parsedPages
            .filter((p) => p && typeof p.page_image === 'string')
            .sort((a, b) => (Number(a.page_slug) || 0) - (Number(b.page_slug) || 0));
          for (const p of ordered) add(p.page_image, true);
          if (found.length) fromDedicatedReader = true;
        }
      } catch {}
    }
  }

  // JS-hydrated manga reader arrays (MangaThemesia ts_reader.run & Madara WP chapter_preloaded_images)
  if (!found.length) {
    const tsReaderMatch = html.match(/ts_reader\.run\s*\(\s*(\{[\s\S]*?\})\s*\)/i);
    if (tsReaderMatch) {
      try {
        const parsed = JSON.parse(tsReaderMatch[1]);
        const imgs = parsed?.sources?.[0]?.images;
        if (Array.isArray(imgs)) {
          for (const u of imgs) add(u, true);
          if (found.length) fromDedicatedReader = true;
        }
      } catch {}
    }
  }

  if (!found.length) {
    const madaraMatch = html.match(/\bchapter_preloaded_images\s*=\s*(\[[\s\S]*?\]|\{[\s\S]*?\})\s*;/i);
    if (madaraMatch) {
      try {
        const parsed = JSON.parse(madaraMatch[1]);
        const list = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' ? Object.values(parsed) : []);
        for (const u of list) {
          if (typeof u === 'string') add(u, true);
        }
        if (found.length) fromDedicatedReader = true;
      } catch {}
    }
  }

  // Only fall back when the reader/gallery itself supplied no pages.
  if ((readerFrames.length || container || galleryContainer) && !found.length) scanImages(doc);
  if (!found.length) {
    const attrRe = /(?:data-url|data-src|data-lazy-src|data-lazy|data-original-src|data-original|data-full-url|data-image|data-echo|data-actualsrc|src)\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = attrRe.exec(html)) !== null) add(m[1]);

    const jsonUrlRe = /https?:\\?\/\\?\/[^\s"'<>\\]+\.(?:jpg|jpeg|png|webp|avif)(?:\?[^\s"'<>\\]*)?/gi;
    while ((m = jsonUrlRe.exec(html)) !== null) add(m[0]);
  }

  const uniqueFound = uniqueChapterImageUrls(found);
  const finalImages = fromDedicatedReader ? uniqueFound : filterDominantHost(uniqueFound);
  const { nextUrl, prevUrl } = detectNextPrevUrls(doc, pageUrl, finalImages);

  return {
    seriesTitle,
    title,
    coverUrl,
    nextChapterUrl: nextUrl,
    prevChapterUrl: prevUrl,
    nextPageUrl: nextUrl,
    prevPageUrl: prevUrl,
    isSingleImagePage: finalImages.length === 1,
    images: finalImages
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
    const uniqueImgs = uniqueChapterImageUrls(directImgs);
    const nextDirectImg = uniqueImgs.length === 1 ? computeNextSequentialImageUrl(uniqueImgs[0]) : '';
    return {
      seriesTitle: 'ภาพจากลิงก์',
      title: uniqueImgs.length > 1 ? `ชุดภาพจากลิงก์ (${uniqueImgs.length} หน้า)` : 'ภาพจากลิงก์',
      sourceUrl: uniqueImgs[0],
      importSource: uniqueImgs.join('\n'),
      images: uniqueImgs,
      nextPageUrl: nextDirectImg,
      nextChapterUrl: nextDirectImg,
      isSingleImagePage: uniqueImgs.length === 1,
      streamMode: uniqueImgs.length === 1,
      referer: new URL(uniqueImgs[0]).origin + '/'
    };
  }

  let url = lines[0];
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;

  let source;
  try { source = new URL(url); } catch { throw new Error('ลิงก์ตอนมังงะไม่ถูกต้อง'); }
  if (source.username || source.password) throw new Error('ไม่รองรับลิงก์ที่ฝังรหัสผ่าน');
  const importResult = (data) => {
    const nextUrl = data.nextPageUrl || data.nextChapterUrl || '';
    const prevUrl = data.prevPageUrl || data.prevChapterUrl || '';
    return {
      seriesTitle: data.seriesTitle || data.title || source.hostname,
      title: data.title || source.hostname,
      coverUrl: data.coverUrl || '',
      nextChapterUrl: nextUrl,
      prevChapterUrl: prevUrl,
      nextPageUrl: nextUrl,
      prevPageUrl: prevUrl,
      isSingleImagePage: Boolean(data.isSingleImagePage ?? (data.images?.length === 1)),
      sourceUrl: url,
      images: data.images,
      referer: url
    };
  };
  const cleanWorker = (workerUrl || '').trim().replace(/\/+$/, '');
  let workerUnavailable = false;
  let firstBlockedErr = null;
  if (cleanWorker) {
    try {
      const data = await fetchWithTimeout(`${cleanWorker}/extract?url=${encodeURIComponent(url)}`, {}, 12000, async res => {
        const payload = await res.json().catch(() => ({}));
        if (res.status === 401 || res.status === 403 || res.status === 503 || /HTTP (401|403|503)|cloudflare|challenge/i.test(payload?.error || '')) {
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
      if (error?.isCorsOrCloudflare) firstBlockedErr ||= error;
      else workerUnavailable = true;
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
      const ctype = (res.headers.get('Content-Type') || '').toLowerCase();
      if (res.ok && ctype.startsWith('image/')) {
        const nextImg = computeNextSequentialImageUrl(res.url || url);
        return {
          seriesTitle: source.hostname,
          title: source.pathname.split('/').pop() || source.hostname,
          nextPageUrl: nextImg,
          nextChapterUrl: nextImg,
          isSingleImagePage: true,
          images: [res.url || url]
        };
      }
      return res.ok ? extractImagesFromHtml(await res.text(), res.url || url) : null;
    });
    if (extracted?.images.length) return importResult(extracted);
  } catch (err) {
    if (err?.isCorsOrCloudflare) firstBlockedErr ||= err;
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
        return importResult(extracted);
      }
    }
  } catch (err) {
    if (err?.isCorsOrCloudflare) throw err;
  }

  // Layer 4: Clear guidance for protected/JS-only sites
  if (firstBlockedErr) throw firstBlockedErr;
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

export const IMAGE_CACHE_NAME = privateSpace ? 'mangathai-images-private-v2' : 'mangathai-images-general-v2';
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
    // The Worker may spend 6.5 + 5.5 + 5.5 seconds fetching the image.
    timeout: 21000,
    isDirect: false
  } : null;
  const wsrvCand = {
    route: 'wsrv',
    url: `https://wsrv.nl/?url=${enc}&w=1400&we&output=jpg&q=85`,
    opts: { mode: 'cors' },
    timeout: 10000,
    isDirect: false
  };
  const weservCand = {
    route: 'weserv',
    url: `https://images.weserv.nl/?url=${enc}&w=1100&we&output=jpg&q=80`,
    opts: { mode: 'cors' },
    timeout: 9500,
    isDirect: false
  };

  if (health?.preferred === 'wsrv') {
    return [wsrvCand, ...(workerCand ? [workerCand] : []), weservCand, ...(!health?.directFailed ? [directCand] : [])];
  }
  if (health?.preferred === 'worker' && workerCand) {
    return [workerCand, wsrvCand, weservCand, ...(!health?.directFailed ? [directCand] : [])];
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

// Some CDNs serve real page images as binary attachments. Check the
// signature rather than treating an HTML error or a download as an image.
async function asPageImage(blob) {
  if (blob.type.startsWith('image/')) return blob;
  if (blob.type && !/^application\/(?:octet-stream|binary)(?:;|$)/i.test(blob.type)) return null;
  const bytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const header = String.fromCharCode(...bytes);
  const format = header.startsWith('\xff\xd8\xff') ? 'jpeg'
    : header.startsWith('\x89PNG\r\n\x1a\n') ? 'png'
    : header.startsWith('RIFF') && header.slice(8,12) === 'WEBP' ? 'webp'
    : /^GIF8[79]a/.test(header) ? 'gif'
    : /^ftypavi[fs]/.test(header.slice(4)) ? 'avif' : '';
  return format ? blob.slice(0, blob.size, 'image/' + format) : null;
}

async function tryFetchImageCandidate(cand, host, externalSignal, decode) {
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
    const blob = await asPageImage(await res.blob());
    if (blob && blob.size > 500) {
      const decodedImage = decode && await decode(blob);
      return { ok: true, blob, decodedImage, route: cand.route };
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

// Start a second route only if the preferred one fails or stalls. Never let a
// fast HTTP 200 with a broken image cancel a slower usable result.
async function raceImageRoutes(first, second, host, decode, delay) {
  const primary = new AbortController();
  const backup = new AbortController();
  let timer;
  const one = tryFetchImageCandidate(first, host, primary.signal, decode);
  if (!second) return one;
  try {
    const early = await Promise.race([one, new Promise(resolve => {
      timer = setTimeout(()=>resolve(null),delay);
    })]);
    if (early?.ok) return early;
    const two = tryFetchImageCandidate(second, host, backup.signal, decode);
    if (early) return await two;
    const winner = await Promise.race([one,two]);
    if (winner.ok) return winner;
    const both = await Promise.all([one,two]);
    return both.find(result=>result.ok);
  } finally {
    clearTimeout(timer);
    primary.abort();
    backup.abort();
  }
}

export async function fetchReaderImage(imageUrl, referer = '', workerUrl = '', decode = null) {
  const key = JSON.stringify([imageUrl,referer,workerUrl,Boolean(decode)]);
  if (inFlightImageFetches.has(key)) return inFlightImageFetches.get(key);
  const job = (async () => {
    const cached = await readCachedImageBlob(imageUrl);
    if (cached) {
      try {
        return {blob:cached, decodedImage:decode && await decode(cached)};
      } catch {
        // A partial download may be cached as image/jpeg. Discard only this entry.
        try { await (await caches.open(IMAGE_CACHE_NAME)).delete(imageUrl); } catch {}
      }
    }
    const host = extractHost(imageUrl);
    const candidates = getImageFetchCandidates(imageUrl, referer, workerUrl);
    // A failure on another page should not permanently exclude the original
    // host. Match the reader's display request, still requiring CORS for OCR.
    if (/^https?:\/\//i.test(imageUrl)) {
      const retry = {route:'direct-no-referrer', url:imageUrl, isDirect:true, timeout:6500,
        opts:{mode:'cors', referrerPolicy:'no-referrer', cache:'reload'}};
      if (hostRouteHealth.get(host)?.preferred === retry.route) candidates.unshift(retry);
      else candidates.push(retry);
    }
    const saveData = typeof navigator !== 'undefined' && navigator.connection?.saveData;
    for (let i = 0; i < candidates.length; i++) {
      const first = candidates[i], next = candidates[i+1];
      // For a slow direct request use the configured Worker, never a public
      // proxy until the direct route has failed. Avoid parallelism on data saver.
      const hedge = !saveData && next && (!first.isDirect || next.route === 'worker');
      const out = await raceImageRoutes(first, hedge ? next : null, host, decode, first.isDirect ? 550 : 1350);
      if (hedge) i++;
      if (out?.ok) {
        markImageHostRouteSuccess(host,out.route);
        writeCachedImageBlob(imageUrl,out.blob);
        return {blob:out.blob, decodedImage:out.decodedImage};
      }
    }
    throw Object.assign(new Error('โหลดภาพต้นทางไม่สำเร็จ'), { code:'IMAGE_UNAVAILABLE' });
  })();
  inFlightImageFetches.set(key, job);
  try { return await job; }
  finally {
    if (inFlightImageFetches.get(key) === job) inFlightImageFetches.delete(key);
  }
}

export async function fetchImageAsBlob(imageUrl, referer = '', workerUrl = '') {
  return (await fetchReaderImage(imageUrl,referer,workerUrl)).blob;
}
