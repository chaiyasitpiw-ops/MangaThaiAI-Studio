import { TONE_PRESETS } from '../web_app/js/translation-style.js';
import { relevantTerms } from '../web_app/js/glossary-match.js';
import { genrePolish, fallbackDialogue, genreTerms, preApplyTerms, soundEffect } from '../web_app/js/genre-guides.js';
import { applyGlossary, lookupSlang, koreanEffect, maleizeThai, smoothThaiPunctuation, stripUnbalancedOuterQuotes, harmonizeInlineSelfPronouns } from '../web_app/js/slang.js';
/**
 * MangaThai X — 100% Free 24/7 Cloudflare Edge Worker (Zero-Sleep Proxy)
 * Deploy free on Cloudflare Workers (100,000 requests/day free tier, 0ms cold start).
 *
 * Endpoints:
 *   GET  /health
 *   GET  /quota
 *   POST /translate (free multi-provider: gtx -> google-client5 -> mymemory)
 *   GET  /extract?url=<chapter_url>
 *   GET  /image?url=<image_url>&referer=<chapter_url>
 */

const BLOCKED_KEYWORDS = [
  '/ad_', '/ads/', '/ads/general/', 'advert',
  'tracker', 'facebook', 'twitter', '/covers/',
  'casino', 'gamble', 'ufabet', 'pgslot', 'bk8',
  '1xbet', 'sponsor', 'affiliate', 'popup', 'donate',
  'patreon', 'discord', 'watermark', 'credit_page', 'favicon',
  '.svg', 'placeholder', 'loading', 'emoji',
  'whos.amung.us', '/widget/', 'histats', 'statcounter', 'analytics',
  'doubleclick', 'googlesyndication', 'mc.yandex', 'gravatar',
  'blank.gif', 'spacer'
];

const BLOCKED_WORD_RE = /(?:^|[\/._?&=-])(?:avatar|icon|logo|banner|thumb|slot|bet|pixel|promo)\d*(?:[\/._?&=]|$)/i;

const COVER_BLOCKED_KEYWORDS = [
  '/ad_', '/ads/', '/ads/general/', 'advert',
  'tracker', 'facebook', 'twitter', 'favicon', '.svg', 'placeholder',
  'loading', 'emoji', 'whos.amung.us', '/widget/', 'histats', 'statcounter',
  'analytics', 'doubleclick', 'googlesyndication', 'mc.yandex', 'gravatar',
  'blank.gif', 'spacer'
];

const COVER_BLOCKED_WORD_RE = /(?:^|[\/._?&=-])(?:avatar|icon|logo|banner|pixel)\d*(?:[\/._?&=]|$)/i;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS
    }
  });
}

function isValidMangaImage(url, inReaderContainer = false) {
  const lower = url.toLowerCase();
  if (!/^https?:\/\//i.test(lower)) return false;
  if (BLOCKED_KEYWORDS.some((kw) => lower.includes(kw)) || BLOCKED_WORD_RE.test(lower)) return false;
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
  const lower = url.toLowerCase();
  if (!/^https?:\/\//i.test(lower)) return false;
  if (COVER_BLOCKED_KEYWORDS.some((kw) => lower.includes(kw)) || COVER_BLOCKED_WORD_RE.test(lower)) return false;
  return true;
}

function resolveUrl(raw, baseUrl) {
  try {
    return new URL(raw.trim(), baseUrl).toString();
  } catch {
    return '';
  }
}

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const DESKTOP_CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const APP_UA = 'HanruBrowser/1.0 (+https://github.com/chaiyasitpiw-ops/MangaThaiAI-Studio)';
const AD_POPUNDER_HOST_RE = /(?:^|\.)(?:juicyads\.com|jads\.co|massive-hall\.com|popads\.net|popcash\.net|exoclick\.com|exosrv\.com|magsrv\.com|realsrv\.com|hilltopads\.net|propellerads\.com|monetag\.com|adsterra\.com|highperformanceformat\.com|profitablegate\w*\.com|clickadu\.com|adcash\.com|trafficjunky\.net|onclkds\.com|pushame\.com|cougr\.com|doubleclick\.net|googlesyndication\.com|chaturbate\.com|stripchat\.com|jerkmate\.com|bongacams\.com|livejasmin\.com)$/i;

function isSafePublicHttpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    if (!h || h === 'localhost' || h === '0.0.0.0' || h === '::1' || h === '[::1]') return false;
    if (/\.(?:local|internal|localhost)$/i.test(h)) return false;
    if (/^(?:127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(h)) return false;
    if (/^\[?(?:fc|fd|fe80|::ffff:(?:127\.|10\.|192\.168\.))/i.test(h)) return false;
    return true;
  } catch {
    return false;
  }
}

function escapeHtmlAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function cleanGtxScriptLeaks(text) {
  return String(text || '')
    .replace(/\u0E4D([\u0E48-\u0E4B]?)\u0E32/g, '$1\u0E33')
    .replace(/([\u0E48-\u0E4B])\u0E4D\u0E32/g, '$1\u0E33')
    .replace(/(\d+)\s*반/g, 'ห้อง $1')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractBalancedTagScopes(html, openTagRe) {
  const scopes = [];
  const divTokenRe = /<\/?div\b[^>]*>/gi;
  let m;
  while ((m = openTagRe.exec(html)) !== null) {
    const startIdx = m.index;
    divTokenRe.lastIndex = startIdx;
    let depth = 0;
    let tok;
    let endIdx = html.length;
    while ((tok = divTokenRe.exec(html)) !== null) {
      if (tok[0].startsWith('</')) {
        depth--;
        if (depth <= 0) {
          endIdx = divTokenRe.lastIndex;
          break;
        }
      } else {
        depth++;
      }
    }
    scopes.push(html.slice(startIdx, endIdx));
    openTagRe.lastIndex = Math.max(openTagRe.lastIndex, endIdx);
  }
  return scopes;
}

function baseDomainForHost(host) {
  const parts = String(host || '').toLowerCase().split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const lastTwo = parts.slice(-2).join('.');
  if (/^(?:co|com|net|org|ne|ac)\.(?:uk|jp|kr|br|au|th|in|sg|tw|hk)$/.test(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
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

function parseChapterTitles(rawTitle, pageUrl) {
  let clean = decodeHtmlEntities(rawTitle || '');
  if (!clean) {
    const host = new URL(pageUrl).hostname.replace(/^www\./, '');
    return { seriesTitle: host, title: host };
  }
  // Strip trailing site brand after " — " or " | " and trailing "- Read ... / - Asura Scans"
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

function detectNextPrevUrls(html, pageUrl, primaryImageUrls = []) {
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
    const abs = resolveUrl(decodeHtmlEntities(raw), pageUrl);
    if (!abs || !isSafePublicHttpUrl(abs)) return '';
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
  const headLinkRe = /<link\b([^>]*)>/gi;
  let hlm;
  while ((hlm = headLinkRe.exec(html)) !== null) {
    const attrs = hlm[1] || '';
    const rel = ((attrs.match(/\brel\s*=\s*["']([^"']+)["']/i) || [])[1] || '').toLowerCase();
    const href = (attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const norm = normalizeHref(href);
    if (!norm) continue;
    if (!nextUrl && /\bnext\b/.test(rel)) nextUrl = norm;
    else if (!prevUrl && /\bprev(?:ious)?\b/.test(rel)) prevUrl = norm;
  }

  // Collect all <a href> candidates
  const anchors = [];
  const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let lm;
  while ((lm = linkRe.exec(html)) !== null) {
    const attrs = lm[1] || '';
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const absNorm = normalizeHref(hrefMatch[1]);
    if (!absNorm) continue;

    const innerHtml = lm[2] || '';
    const innerText = decodeHtmlEntities(innerHtml.replace(/<[^>]+>/g, ' '));
    const titleAttr = (attrs.match(/\b(?:title|aria-label)\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const classAttr = (attrs.match(/\bclass\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const idAttr = (attrs.match(/\bid\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const relAttr = ((attrs.match(/\brel\s*=\s*["']([^"']+)["']/i) || [])[1] || '').toLowerCase();
    const label = `${innerText} ${decodeHtmlEntities(titleAttr)}`.replace(/\s+/g, ' ').trim();
    const disabled = /\b(?:disabled|inactive|is-disabled)\b/i.test(classAttr) || /\baria-disabled\s*=\s*["']true["']/i.test(attrs);
    anchors.push({ absNorm, innerHtml, label, classAttr, idAttr, relAttr, disabled });
  }

  // 2. <a href> directly wrapping a primary <img> on single-image pages
  if (!nextUrl && primaryImageUrls.length === 1) {
    const primarySet = new Set(primaryImageUrls);
    for (const a of anchors) {
      if (a.disabled || !/<img\b/i.test(a.innerHtml)) continue;
      let aUrl;
      try { aUrl = new URL(a.absNorm); } catch { continue; }
      const aHost = aUrl.hostname.replace(/^www\./, '').toLowerCase();
      if (pageHost && aHost !== pageHost) continue;
      if (aUrl.pathname === '/' && !aUrl.search) continue;
      if (/\b(?:back|home|index|gallery|list|menu|return|parent)\b/i.test(`${a.label} ${aUrl.pathname}`)) continue;
      let wrapsPrimary = false;
      const imgMatch = a.innerHtml.match(/\b(?:data-url|data-src|data-lazy-src|data-original|src)\s*=\s*["']([^"']+)["']/i);
      if (imgMatch && primarySet.has(resolveUrl(decodeHtmlEntities(imgMatch[1]), pageUrl))) {
        wrapsPrimary = true;
      }
      if (wrapsPrimary) {
        nextUrl = a.absNorm;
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
    if (a.disabled) continue;
    const isRelNext = /\bnext\b/.test(a.relAttr);
    const isRelPrev = /\bprev(?:ious)?\b/.test(a.relAttr);
    const classId = `${a.classAttr} ${a.idAttr}`;
    if (!nextUrl && (isRelNext || NEXT_LABEL_RE.test(a.label) || NEXT_CLASS_RE.test(classId))) {
      nextUrl = a.absNorm;
    } else if (!prevUrl && (isRelPrev || PREV_LABEL_RE.test(a.label) || PREV_CLASS_RE.test(classId))) {
      prevUrl = a.absNorm;
    }
    if (nextUrl && prevUrl) break;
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

      const anchorSet = new Set(anchors.map((a) => a.absNorm));
      if (!nextUrl) {
        const hit = candidateNexts.find((cand) => anchorSet.has(cand));
        if (hit) nextUrl = hit;
      }
      if (!prevUrl) {
        const hit = candidatePrevs.find((cand) => anchorSet.has(cand));
        if (hit) prevUrl = hit;
      }
    } catch {}
  }

  // 5. <select> page dropdown options
  if (!nextUrl || !prevUrl) {
    const selectRe = /<select\b[^>]*>([\s\S]*?)<\/select>/gi;
    let sm;
    while ((sm = selectRe.exec(html)) !== null) {
      const opts = [];
      let selectedIdx = -1;
      const optRe = /<option\b([^>]*)>/gi;
      let om;
      while ((om = optRe.exec(sm[1])) !== null) {
        const oAttrs = om[1] || '';
        const val = (oAttrs.match(/\bvalue\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
        const isSel = /\bselected\b/i.test(oAttrs);
        const norm = /^(?:https?:\/\/|\/)/i.test(val) ? normalizeHref(val) : '';
        if (norm) {
          if (isSel) selectedIdx = opts.length;
          opts.push(norm);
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

const LAZY_IMG_ATTRS = [
  'data-url', 'data-src', 'data-lazy-src', 'data-lazy', 'data-original-src',
  'data-original', 'data-full-url', 'data-image', 'data-img', 'data-echo',
  'data-page-src', 'data-actualsrc', 'data-cfsrc', 'src'
];

function extractImagesFromHtml(html, pageUrl) {
  const found = [];
  const seen = new Set();

  const add = (raw, inReaderContainer = false) => {
    if (!raw || raw.startsWith('data:')) return;
    const cleaned = String(raw).replace(/\\\//g, '/').replace(/&amp;/gi, '&').trim();
    const abs = resolveUrl(cleaned, pageUrl);
    if (abs && isValidMangaImage(abs, inReaderContainer) && !seen.has(abs)) {
      seen.add(abs);
      found.push(abs);
    }
  };

  // 1. Extract title & seriesTitle
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const { seriesTitle, title } = parseChapterTitles(titleMatch ? titleMatch[1] : '', pageUrl);

  // 2. Extract coverUrl from og:image
  let coverUrl = '';
  const ogMatch =
    html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  if (ogMatch) {
    const absCover = resolveUrl(decodeHtmlEntities(ogMatch[1]), pageUrl);
    if (absCover && isValidCoverImage(absCover)) {
      coverUrl = absCover;
    }
  }

  // 3. Prefer dedicated manga reader containers, then JS reader arrays and gallery containers, before full-HTML fallback
  const scanImgTags = (scopeHtml, inReaderContainer = false) => {
    const mediaTagRe = /<(?:img|source)\b[^>]*>/gi;
    let im;
    while ((im = mediaTagRe.exec(scopeHtml)) !== null) {
      const tag = im[0];
      const isSource = /^<source\b/i.test(tag);
      let addedThisTag = false;
      if (!isSource) {
        for (const attr of LAZY_IMG_ATTRS) {
          const mAttr = tag.match(new RegExp(`\\b${attr}\\s*=\\s*["']([^"']+)["']`, 'i'));
          if (mAttr && mAttr[1]) {
            const before = found.length;
            add(mAttr[1], inReaderContainer);
            if (found.length > before) {
              addedThisTag = true;
              break;
            }
            const abs = resolveUrl(mAttr[1].replace(/\\\//g, '/').replace(/&amp;/gi, '&').trim(), pageUrl);
            if (abs && seen.has(abs)) {
              addedThisTag = true;
              break;
            }
          }
        }
      }
      if (!addedThisTag) {
        const srcsetMatch = tag.match(/\b(?:data-srcset|srcset)\s*=\s*["']([^"']+)["']/i);
        if (srcsetMatch && srcsetMatch[1]) {
          const best = parseSrcsetBestUrl(srcsetMatch[1]);
          if (best) add(best, inReaderContainer);
        }
      }
    }
  };

  let fromDedicatedReader = false;

  // Match per-page reader frames (e.g., newxtoon5 data-reader-page) or main reader container
  const readerPageScopes = extractBalancedTagScopes(
    html,
    /<div\b[^>]*\b(?:data-reader-page\b|class=["'][^"']*\breader-page-frame\b[^"']*["'])[^>]*>/gi
  );
  if (readerPageScopes.length) {
    for (const scope of readerPageScopes) scanImgTags(scope, true);
    if (found.length) fromDedicatedReader = true;
  }

  if (!found.length) {
    const containerScopes = extractBalancedTagScopes(
      html,
      /<div\b[^>]*\b(?:id=["'](?:_imageList|readerarea)["']|class=["'][^"']*\b(?:reading-content|chapter-content|container-chapter-reader)\b[^"']*["'])[^>]*>/gi
    );
    for (const scope of containerScopes) scanImgTags(scope, true);
    if (found.length) fromDedicatedReader = true;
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
    if (!found.length) {
      const mmrAllScopes = extractBalancedTagScopes(
        html,
        /<div\b[^>]*\bid=["']all["'][^>]*>/gi
      );
      for (const scope of mmrAllScopes) {
        let cleanedScope = scope;
        const creditBlocks = extractBalancedTagScopes(
          cleanedScope,
          /<div\b[^>]*\bclass=["'][^"']*\brd-sb\b[^"']*["'][^>]*>/gi
        );
        for (const blk of creditBlocks) cleanedScope = cleanedScope.replace(blk, '');
        scanImgTags(cleanedScope, true);
      }
      if (found.length) fromDedicatedReader = true;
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

  if (!found.length) {
    const galleryScopes = extractBalancedTagScopes(
      html,
      /<div\b[^>]*\b(?:id=["'](?:image-container|img-wrapper|main-image|toon_content_imgs)["']|class=["'][^"']*\b(?:image-container|viewer-img|view_img|comic-page|gallery-image|board-view-img)\b[^"']*["'])[^>]*>/gi
    );
    for (const scope of galleryScopes) scanImgTags(scope, true);
  }

  if (!found.length) {
    for (const tagName of ['main', 'article', 'figure']) {
      const m = html.match(new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i'));
      if (m) scanImgTags(m[1]);
      if (found.length) break;
    }
  }

  if (!found.length) {
    scanImgTags(html);
  }

  if (!found.length) {
    const attrRe = /(?:data-url|data-src|data-lazy-src|data-lazy|data-original-src|data-original|data-full-url|data-image|data-echo|data-actualsrc|src)\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = attrRe.exec(html)) !== null) {
      add(m[1]);
    }
    const jsonUrlRe = /https?:\\?\/\\?\/[^\s"'<>\\]+\.(?:jpg|jpeg|png|webp|avif)(?:\?[^\s"'<>\\]*)?/gi;
    while ((m = jsonUrlRe.exec(html)) !== null) {
      add(m[0]);
    }
  }

  const finalImages = fromDedicatedReader ? found : filterDominantHost(found);
  const { nextUrl, prevUrl } = detectNextPrevUrls(html, pageUrl, finalImages);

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

function handleQuota() {
  return jsonResponse({
    freeOnly: true,
    unlimited: true,
    aiConfigured: false,
    available: false,
    reason: 'free_only_unlimited'
  });
}

function makeWorkerBatchMarker(items) {
  let id = 987654321;
  while (items.some((text) => String(text || '').includes(String(id)))) id++;
  return `[[[${id}]]]`;
}

function splitWorkerBatch(raw, marker, expectedLen) {
  const digits = String(marker || '').match(/\d+/)?.[0];
  if (!digits) return null;
  const re = new RegExp(`\\[\\[\\[\\s*${digits}\\s*\\]\\]\\]`, 'g');
  const parts = String(raw || '').split(re).map((p) => cleanGtxScriptLeaks(p));
  if (parts.length !== expectedLen) return null;
  return parts;
}

function chunkItemsForGtx(entries, maxEncodedChars = 3400, maxItems = 20) {
  const chunks = [];
  let cur = [];
  let curEnc = 0;
  for (const entry of entries) {
    const enc = encodeURIComponent(entry.text).length + 36;
    if (cur.length > 0 && (cur.length >= maxItems || curEnc + enc > maxEncodedChars)) {
      chunks.push(cur);
      cur = [];
      curEnc = 0;
    }
    cur.push(entry);
    curEnc += enc;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

const FREE_PROVIDER_ORDER = ['gtx', 'edge', 'google-client5', 'yandex', 'mymemory'];
const FREE_BATCH_PROVIDERS = ['gtx', 'edge', 'google-client5', 'yandex'];
const DEFAULT_COOLDOWN_MS = 20000;
const MAX_COOLDOWN_MS = 45000;
const providerCooldownUntil = new Map();

function orderedFreeProviders(list) {
  const now = Date.now();
  const cooled = (name) => (providerCooldownUntil.get(name) || 0) > now;
  return [...list.filter((name) => !cooled(name)), ...list.filter(cooled)];
}

function cooldownMsForError(err) {
  const raw = String(err?.retryAfter || '').trim();
  if (raw) {
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.max(1000, Math.min(MAX_COOLDOWN_MS, Math.round(secs * 1000)));
    }
    const dateMs = Date.parse(raw);
    if (Number.isFinite(dateMs)) {
      const delta = dateMs - Date.now();
      if (delta > 0) return Math.max(1000, Math.min(MAX_COOLDOWN_MS, delta));
    }
  }
  return DEFAULT_COOLDOWN_MS;
}

function isTimeoutError(err) {
  return Boolean(err?.isTimeout || err?.name === 'TimeoutError' || err?.name === 'AbortError');
}

function recordProviderFailure(name, err) {
  if (err?.status === 429) {
    providerCooldownUntil.set(name, Date.now() + cooldownMsForError(err));
  } else if (
    isTimeoutError(err) ||
    err?.status === 401 ||
    err?.status === 403 ||
    (err?.status >= 500 && err?.status < 600)
  ) {
    providerCooldownUntil.set(name, Date.now() + DEFAULT_COOLDOWN_MS);
  }
}

async function withProviderAbort(timeoutMs, providerName, fn) {
  const ctrl = new AbortController();
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${providerName} timed out`);
      err.name = 'TimeoutError';
      err.isTimeout = true;
      ctrl.abort(err);
      reject(err);
    }, timeoutMs);
  });
  const work = Promise.resolve().then(() => fn(ctrl.signal));
  work.catch(() => {});
  try {
    return await Promise.race([work, timeoutPromise]);
  } finally {
    clearTimeout(timer);
  }
}

function makeProviderHttpError(providerName, res) {
  const err = new Error(`${providerName} ${res.status}`);
  err.status = res.status;
  err.retryAfter = res.headers?.get?.('Retry-After') || '';
  return err;
}

function mapEdgeLang(code) {
  const s = String(code || '').trim().toLowerCase();
  if (!s || s === 'auto' || s === 'autodetect') return '';
  if (s === 'zh' || s === 'zh-cn' || s === 'cn') return 'zh-Hans';
  if (s === 'zh-tw') return 'zh-Hant';
  if (s === 'jp') return 'ja';
  if (s === 'kr') return 'ko';
  return s;
}

function mapYandexLang(sl, tl) {
  const t = String(tl || 'th').trim().toLowerCase();
  const s = String(sl || '').trim().toLowerCase();
  if (!s || s === 'auto' || s === 'autodetect') return t;
  if (s === 'cn' || s.startsWith('zh')) return `zh-${t}`;
  if (s === 'jp') return `ja-${t}`;
  if (s === 'kr') return `ko-${t}`;
  return `${s}-${t}`;
}

function detectSourceLangForMyMemory(text, sl) {
  const raw = String(sl || '').trim();
  if (raw && raw.toLowerCase() !== 'auto') return raw;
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

async function translateGtxSingle(text, sl, tl) {
  const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`;
  return await withProviderAbort(4500, 'gtx', async (signal) => {
    const res = await fetch(gtxUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal });
    if (!res.ok) throw makeProviderHttpError('gtx', res);
    const json = await res.json();
    const raw = Array.isArray(json?.[0])
      ? json[0].map((seg) => seg?.[0] || '').join('').trim()
      : '';
    return cleanGtxScriptLeaks(raw);
  });
}

async function translateEdgeBatch(texts, sl, tl) {
  const from = mapEdgeLang(sl);
  const to = mapEdgeLang(tl || 'th') || 'th';
  const url = `https://edge.microsoft.com/translate/translatetext?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&isEnterpriseClient=false`;
  return await withProviderAbort(5500, 'edge', async (signal) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': DESKTOP_CHROME_UA
      },
      body: JSON.stringify(texts),
      signal
    });
    if (!res.ok) throw makeProviderHttpError('edge', res);
    const json = await res.json();
    if (!Array.isArray(json) || json.length !== texts.length) {
      const err = new Error('edge invalid_batch');
      err.status = 502;
      throw err;
    }
    const out = json.map((entry) => cleanGtxScriptLeaks(entry?.translations?.[0]?.text || ''));
    for (let i = 0; i < texts.length; i++) {
      if (String(texts[i] || '').trim() && !out[i]) {
        const err = new Error('edge empty_item');
        err.status = 502;
        throw err;
      }
    }
    return out;
  });
}

async function translateEdgeSingle(text, sl, tl) {
  const parts = await translateEdgeBatch([text], sl, tl);
  return parts[0] || '';
}

async function translateYandexBatch(texts, sl, tl) {
  const lang = mapYandexLang(sl, tl);
  const url = `https://browser.translate.yandex.net/api/v1/tr.json/translate?srv=browser_video_translation&lang=${encodeURIComponent(lang)}`;
  const params = new URLSearchParams();
  for (const t of texts) params.append('text', t);
  return await withProviderAbort(6000, 'yandex', async (signal) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': DESKTOP_CHROME_UA
      },
      body: params.toString(),
      signal
    });
    if (!res.ok) throw makeProviderHttpError('yandex', res);
    const json = await res.json();
    if (Number(json?.code) === 429) {
      const err = new Error('yandex 429');
      err.status = 429;
      err.retryAfter = res.headers?.get?.('Retry-After') || '';
      throw err;
    }
    if (Number(json?.code) !== 200 || !Array.isArray(json?.text) || json.text.length !== texts.length) {
      const err = new Error('yandex invalid_batch');
      err.status = 502;
      throw err;
    }
    const out = json.text.map((t) => cleanGtxScriptLeaks(t));
    for (let i = 0; i < texts.length; i++) {
      if (String(texts[i] || '').trim() && !out[i]) {
        const err = new Error('yandex empty_item');
        err.status = 502;
        throw err;
      }
    }
    return out;
  });
}

async function translateYandexSingle(text, sl, tl) {
  const parts = await translateYandexBatch([text], sl, tl);
  return parts[0] || '';
}

async function translateClient5Single(text, sl, tl) {
  const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(text)}`;
  return await withProviderAbort(4500, 'google-client5', async (signal) => {
    const res = await fetch(url, {
      headers: {
        'User-Agent': DESKTOP_CHROME_UA,
        'Accept': 'application/json,text/plain,*/*'
      },
      signal
    });
    if (!res.ok) throw makeProviderHttpError('google-client5', res);
    const json = await res.json();
    let raw = '';
    if (typeof json === 'string') {
      raw = json;
    } else if (Array.isArray(json)) {
      raw = json.map((item) => {
        if (typeof item === 'string') return item;
        if (Array.isArray(item) && typeof item[0] === 'string') return item[0];
        return '';
      }).join('');
    }
    return cleanGtxScriptLeaks(raw);
  });
}

async function translateMyMemorySingle(text, sl, tl) {
  const srcLang = detectSourceLangForMyMemory(text, sl);
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`${srcLang}|${tl}`)}`;
  return await withProviderAbort(5000, 'mymemory', async (signal) => {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal
    });
    if (!res.ok) throw makeProviderHttpError('mymemory', res);
    const json = await res.json();
    const respStatus = Number(json?.responseStatus || 0);
    if (respStatus === 429 || json?.quotaFinished === true) {
      const err = new Error('mymemory 429');
      err.status = 429;
      err.retryAfter = res.headers?.get?.('Retry-After') || '';
      throw err;
    }
    if (respStatus >= 400) {
      const err = new Error(`mymemory ${respStatus}`);
      err.status = respStatus;
      throw err;
    }
    const raw = String(json?.responseData?.translatedText || '').trim();
    if (/MYMEMORY WARNING/i.test(raw)) {
      const err = new Error('mymemory quota warning');
      err.status = 429;
      throw err;
    }
    if (!raw) {
      const err = new Error('mymemory empty');
      err.status = 502;
      throw err;
    }
    return cleanGtxScriptLeaks(raw);
  });
}

function runFreeProviderSingle(name, text, sl, tl) {
  if (name === 'gtx') return translateGtxSingle(text, sl, tl);
  if (name === 'edge') return translateEdgeSingle(text, sl, tl);
  if (name === 'google-client5') return translateClient5Single(text, sl, tl);
  if (name === 'yandex') return translateYandexSingle(text, sl, tl);
  if (name === 'mymemory') return translateMyMemorySingle(text, sl, tl);
  return Promise.reject(new Error(`Unknown provider: ${name}`));
}

// English is the client's default guess for unknown sites; real Spanish/Portuguese/etc. text
// sent with sl=en turns into gibberish, and auto-detect is accurate for genuine English.
function mtSourceLang(sl) {
  return /^en(?:-|$)/i.test(String(sl || '')) ? 'auto' : sl;
}

async function translateFreeSingle(text, sl, tl, opts = {}) {
  sl = mtSourceLang(sl);
  const providers = orderedFreeProviders(FREE_PROVIDER_ORDER);
  let lastErr = null;
  let saw429 = false;
  let all429 = true;
  let retryAfter = '';
  for (const provider of providers) {
    try {
      const out = await runFreeProviderSingle(provider, text, sl, tl);
      if (!out || (typeof opts.validate === 'function' && !opts.validate(out))) {
        all429 = false;
        lastErr = new Error(`${provider} empty_or_invalid`);
        lastErr.status = 502;
        continue;
      }
      providerCooldownUntil.delete(provider);
      return { text: out, provider };
    } catch (err) {
      recordProviderFailure(provider, err);
      lastErr = err;
      if (err?.status === 429) {
        saw429 = true;
        if (err.retryAfter && !retryAfter) retryAfter = String(err.retryAfter);
      } else {
        all429 = false;
      }
    }
  }
  const finalErr = lastErr || new Error('translation failed');
  if (saw429 && all429) {
    finalErr.status = 429;
    if (retryAfter && !finalErr.retryAfter) finalErr.retryAfter = retryAfter;
  }
  throw finalErr;
}

async function translateFreeBatch(texts, sl, tl, errState = null) {
  sl = mtSourceLang(sl);
  const providers = orderedFreeProviders(FREE_BATCH_PROVIDERS);
  const marker = makeWorkerBatchMarker(texts);
  const joined = texts.join(`\n${marker}\n`);
  for (const provider of providers) {
    try {
      let parts = null;
      if (provider === 'edge') {
        parts = await translateEdgeBatch(texts, sl, tl);
      } else if (provider === 'yandex') {
        parts = await translateYandexBatch(texts, sl, tl);
      } else {
        const raw = await runFreeProviderSingle(provider, joined, sl, tl);
        parts = splitWorkerBatch(raw, marker, texts.length);
      }
      if (parts) {
        providerCooldownUntil.delete(provider);
        return { parts, provider };
      }
      if (errState) errState.all429 = false;
    } catch (err) {
      recordProviderFailure(provider, err);
      if (errState) {
        errState.attempts += 1;
        if (err?.status === 429) {
          errState.saw429 = true;
          if (err.retryAfter && !errState.retryAfter) errState.retryAfter = String(err.retryAfter);
        } else {
          errState.all429 = false;
        }
      }
    }
  }
  return null;
}

function edgeCacheAvailable() {
  try {
    return typeof caches !== 'undefined' && Boolean(caches?.default);
  } catch {
    return false;
  }
}

async function hashCacheKey(raw) {
  if (globalThis.crypto?.subtle) {
    const bytes = new TextEncoder().encode(raw);
    const buf = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${raw.length}_${(h >>> 0).toString(16)}`;
}

async function buildTxCacheRequest(reqOrigin, cacheKey) {
  const origin = /^https?:\/\//i.test(String(reqOrigin || '')) ? String(reqOrigin) : 'https://edge-tx.internal';
  const digest = await hashCacheKey(String(cacheKey || ''));
  return new Request(`${origin}/__tx_cache/${digest}`, { method: 'GET' });
}

async function getEdgeTxCache(reqOrigin, cacheKey) {
  if (!edgeCacheAvailable()) return null;
  try {
    const req = await buildTxCacheRequest(reqOrigin, cacheKey);
    const hit = await caches.default.match(req);
    if (!hit) return null;
    const data = await hit.json();
    return typeof data?.text === 'string' && data.text ? data : null;
  } catch {
    return null;
  }
}

async function putEdgeTxCache(reqOrigin, cacheKey, value, ctx) {
  if (!edgeCacheAvailable() || !value || typeof value.text !== 'string' || !value.text) return;
  try {
    const req = await buildTxCacheRequest(reqOrigin, cacheKey);
    const res = new Response(JSON.stringify(value), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=86400'
      }
    });
    const putPromise = caches.default.put(req, res).catch(() => {});
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(putPromise);
    else await putPromise;
  } catch {}
}

function stableStyleSig(style) {
  if (!style || typeof style !== 'object') return '';
  const keys = Object.keys(style).sort();
  return JSON.stringify(keys.map((k) => [k, style[k]]));
}

function makeTxCacheKey(sl, tl, toneKey, styleSig, glossarySig, text) {
  return JSON.stringify(['v27', sl, tl, toneKey, styleSig, glossarySig, text]);
}

async function runPool(list, concurrency, workerFn) {
  if (!list.length) return;
  let cursor = 0;
  const count = Math.min(concurrency, list.length);
  await Promise.all(Array.from({ length: count }, async () => {
    while (cursor < list.length) {
      const item = list[cursor++];
      await workerFn(item);
    }
  }));
}

function isWatermarkSrc(s) {
  return /(?:가장\s*빠른|가장빠른|웹툰\s*미리보기|구?글\s*검색|구을검색|글검색|뉴\s*토끼|마나\s*토끼|북\s*토끼|로끼|newtoki|manatoki|booktoki|newxtoon|toonkor|blacktoon|뉴엑스툰|에툰|submanhwa(?:\.(?:com|net))?|asura\s*scans?|asuracomic|reaper\s*scans?|flame\s*(?:scans?|comics?)|void\s*scans?|hive\s*toons?|discord\.gg\/|(?:read|leer)\s+(?:only\s+|solo\s+)?(?:at|on|en)\s+[a-z0-9.-]+)/i.test(String(s || ''));
}

function hasSourceScriptLeak(text, sl = 'auto') {
  const s = String(text || '');
  if (!s) return false;
  return /[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/.test(s);
}

const THAI_ABBREV_END = /(?:^|[\s\d])(?:มก|กก|ซม|มม|มล|ชม|น|พ\.ศ|ค\.ศ|ตร\.ม|ดร|ผศ|รศ)\.\s*$/u;

function cleanThaiOutput(text) {
  const s = String(text || '').trim();
  if (THAI_ABBREV_END.test(s)) return s;
  return s.replace(/([\u0E00-\u0E7F])\.(?!\.)\s*$/u, '$1').trim();
}

function polishAdult18Output(src, text) {
  let out = String(text || '');
  const s = String(src || '');
  out = out.replace(/แตะต้องตัวฉัน/g, 'แตะตัวฉัน').replace(/หลบตาจากฉัน/g, 'หลบตาฉัน');
  if (/몸.*솔직|体.*正直|body.*honest/i.test(s)) {
    out = out.replace(/ร่างกาย(?:กลับ)?ซื่อสัตย์(?:จัง|มาก)?/g, 'ร่างกายมันฟ้อง');
  }
  if (/손\s*놔|放开|放開/u.test(s) && /[!！]/.test(s)) {
    out = out.replace(/ปล่อยมือนะ/g, 'ปล่อยมือ');
  }
  if (/싫다고|说了不要|說了不要/u.test(s)) {
    out = out.replace(/(บอก(?:แล้ว)?(?:ไง)?ว่า)ไม่ชอบ/g, '$1ไม่เอา');
  }
  if (/싫어\s*[?？]/u.test(s)) {
    out = out.replace(/(?:ว่า)?(?:คุณ)?เกลียดมันไหม/u, ' ไม่ชอบเหรอ').replace(/\s{2,}/g, ' ').trim();
  }
  if (/さっきまで強気/u.test(s)) {
    out = out.replace(/(?:แม้ว่า|ทั้งที่)(?:เมื่อกี้)?(?:ฉัน|คุณ|เธอ)?(?:จะ)?(?:ยัง)?(?:รั้น|มั่นใจ)(?:มาก)?(?:จนถึงตอนนี้|อยู่แล้ว)?(?:ก็ตาม)?/u, 'เมื่อกี้ยังทำเก่งอยู่เลยนะ');
  }
  if (/te\s+pongo\s+nervios[oa]/i.test(s)) {
    out = out.replace(/กังวล(?=หรือเปล่า|ไหม|\?|$)/u, 'ประหม่า');
  }
  if (/눈\s*감아/u.test(s)) {
    out = out.replace(/^ปิดตา(?:ของคุณ)?/u, 'หลับตา');
  }
  if (/やさしくして/u.test(s)) {
    out = out.replace(/^(?:ใจเย็น\s*ๆ\s*หน่อย|มีน้ำใจ)/u, 'อ่อนโยนหน่อย');
  }
  if (/하앗|하아|하으/u.test(s)) {
    out = out.replace(/^ฮ่าๆ?(?=[….\s!])/u, 'ฮ้า');
  }
  return out;
}

const WORKER_SFX_SLANG_RE = /^(?:¡?pum|crash|긁적|힐끔|두큰|스욕|푸쇼|꼴각|오물 ?오물|끼익|꾸욱|깨작|휘익|부스럭|주우?욱|우욱|바들(?:바들)?|흠칫|흐읏|하으응|아앗|쪽|덥석|철컥|탁|쿵|번쩍|화끈|움찔|はぁ[….\s]*はぁ|んっ|ドキドキ|ドンッ?|轰|тук-тук)[!！.…~〜]*$/iu;
function lookupWorkerSfx(src) {
  const s = String(src || '').trim().replace(/^[¡¿]+/, '');
  if (!s || s.length > 24) return '';
  const g = soundEffect(s);
  if (g) return g.split('/')[0].trim();
  const ko = koreanEffect(s);
  if (ko) return ko;
  if (WORKER_SFX_SLANG_RE.test(s)) return lookupSlang(s) || '';
  return '';
}
const BAD_MT_SFX_RE = /^(?:¡?\s*ปั่ม|ห้า|ตุก[\s-]*ตุก|รถ|ฮ่าๆ?|ฮึด|ด้านข้าง|ร้อนแรง|ร้อน|น่าตื่นเต้น|ดอน|บูม|วูช|วุช|โห่|ชน|สแครช|หัวใจ(?:ของฉันกำลัง)?เต้น(?:รัว|แรง)|เคาะ(?:\s*เคาะ)*|เฮ้อ(?:[\s.!…]*เฮ้อ)*|อืม)(?:[\s.!…~])*$/u;
function isBadMtSfx(thai) {
  return !thai || BAD_MT_SFX_RE.test(String(thai).trim());
}

function needsThaiTranslation(src) {
  const s = String(src || '').trim();
  if (!s) return false;
  if (/[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/.test(s)) return true;
  const letters = s.match(/[a-zA-Z\u00C0-\u024F]/g) || [];
  if (letters.length >= 2 && /[áéíóúüñ¡¿]/i.test(s)) return true;
  if (letters.length < 3) return false;
  if (/^[A-Z0-9._\-\s]{2,14}$/.test(s) && !/\s/.test(s)) return false;
  return true;
}

// In contrastive dialogue, English simple past is sometimes rendered as a Thai
// conjecture. Restrict the edit to an explicit past event + a present contrast.
// Leave questions, modals, conditional clauses, names and quoted speech alone.
function preservePastContrast(items, translations, sl) {
  if (!/^en(?:-|$)/i.test(sl)) return translations;
  const subject = '(?:I|you|he|she|it|we|they)';
  const event = '(?:got away|escaped|survived|won|lost|failed|succeeded|ran away|fled|made it)';
  const time = '(?:last time|yesterday|before|last night|last week)';
  const past = new RegExp('^(?:'+subject+' '+event+' '+time+'|'+time+',? '+subject+' '+event+')[,!.…]*$', 'i');
  return translations.map((text,i) => {
    if (!past.test(items[i]) || !/^but (?:this time|now|today)\b/i.test(items[i+1] || '')) return text;
    return text.replace(/^((?:คราวก่อน|ครั้งก่อน|คราวที่แล้ว|ครั้งที่แล้ว|เมื่อวาน|เมื่อคืน|สัปดาห์ก่อน|ก่อนหน้านี้)\s*(?:ข้า|เจ้า|ท่าน|นาย|เธอ|แก|เรา|ฉัน|เขา|คุณ|ผม|พวกเจ้า|พวกเขา)?\s*)อาจ(?:จะ)?(?=หนี|รอด|หลบ|ชนะ|แพ้|ทำสำเร็จ|ล้มเหลว|พลาด)/u, '$1');
  });
}

function resolveToneKey(rawTone) {
  const key = String(rawTone || 'natural').trim().toLowerCase();
  return Object.hasOwn(TONE_PRESETS, key) ? key : 'natural';
}

function rateLimitResponse(retryAfter = '') {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS };
  if (retryAfter) headers['Retry-After'] = String(retryAfter);
  return new Response(JSON.stringify({
    error: 'rate_limited',
    message: 'Free translation providers rate limited'
  }), { status: 429, headers });
}

async function handleTranslateItems(body, _env, ctx, reqOrigin = '') {
  const items = body.items.map((s) => String(s ?? '').trim());
  const defaultModel = body.webPageText ? 'gtx-web' : 'gtx';
  if (!items.length || items.every((s) => !s)) {
    return jsonResponse({ translations: items.map(() => ''), model: defaultModel, free: true, fallback: false });
  }
  const sl = String(body.sl || 'auto').trim() || 'auto';
  const tl = String(body.tl || 'th').trim() || 'th';
  const glossaryList = Array.isArray(body.glossary) ? body.glossary : [];
  const isPureWeb = body.webPageText === true && !body.tone && !glossaryList.length;
  const toneKey = resolveToneKey(body.tone);
  const speakerGender = String(body.speakerGender || 'auto').trim().toLowerCase() || 'auto';
  const cacheToneKey = isPureWeb ? '__web__' : `${toneKey}:${speakerGender}`;
  const styleSig = isPureWeb ? '' : stableStyleSig(body.style);
  const hasThai = (s) => /[\u0E00-\u0E7F]/.test(String(s || ''));
  const isLinguistic = (s) => /[A-Za-z가-힣ぁ-ヿ一-龯\u0400-\u04ff]/.test(String(s || ''));

  const isValidOut = (src, out) => {
    const clean = String(out || '').trim();
    if (!clean) return false;
    if (isPureWeb) {
      if (tl !== 'th') return true;
      return !isLinguistic(src) || hasThai(clean);
    }
    if (tl === 'th' && hasSourceScriptLeak(clean, sl)) return false;
    return (tl === 'th' && needsThaiTranslation(src)) ? hasThai(clean) : true;
  };

  const prepareText = (src) => {
    if (isPureWeb) return src;
    // User glossary (explicit names) is swapped in; generic genre terms are applied after MT.
    return preApplyTerms(preApplyTerms(src, relevantTerms(glossaryList, src), true), genreTerms(toneKey, body.style, src, glossaryList));
  };

  const finishText = (src, raw) => {
    const leakedCleaned = stripUnbalancedOuterQuotes(cleanGtxScriptLeaks(raw));
    if (isPureWeb) {
      return tl === 'th' && body.tone ? fallbackDialogue(toneKey, body.style, src, leakedCleaned) : leakedCleaned;
    }
    if (tl === 'th') {
      const sfxHit = lookupWorkerSfx(src);
      if (sfxHit && isBadMtSfx(leakedCleaned)) return applyGlossary(sfxHit, glossaryList);
    }
    const g = applyGlossary(leakedCleaned, glossaryList);
    const c = cleanThaiOutput(g);
    const f = fallbackDialogue(toneKey, body.style, src, c);
    const p = genrePolish(toneKey, body.style, src, f);
    let toned = toneKey === 'adult_18' ? polishAdult18Output(src, p) : p;
    if (/^bis\s+morgen[!.]*$/i.test(src)) toned = toned.replace(/เจอกันตอนเช้า/u, 'เจอกันพรุ่งนี้');
    const voiced = tl === 'th' && (speakerGender === 'male' || speakerGender === 'female') ? maleizeThai(toned, speakerGender) : toned;
    const unquoted = tl === 'th' && !/["“”「」『』«»]/.test(voiced);
    const harmonized = unquoted ? harmonizeInlineSelfPronouns(voiced) : voiced;
    const cleaned = unquoted ? smoothThaiPunctuation(harmonized) : harmonized;
    return String(cleaned || '').replace(/[ \t]{2,}/g, ' ').trim();
  };

  const outArr = new Array(items.length).fill('');
  const activeIndices = [];
  const itemMeta = new Array(items.length);

  items.forEach((src, i) => {
    if (!src) return;
    if (!isPureWeb && isWatermarkSrc(src)) {
      outArr[i] = '';
      return;
    }
    const glossarySig = isPureWeb
      ? ''
      : JSON.stringify(relevantTerms(glossaryList, src).map((t) => [t.source, t.target]));
    const cacheKey = makeTxCacheKey(sl, tl, cacheToneKey, styleSig, glossarySig, src);
    itemMeta[i] = { origIdx: i, src, prepared: prepareText(src), cacheKey };
    activeIndices.push(i);
  });

  if (!activeIndices.length) {
    return jsonResponse({ translations: outArr, model: defaultModel, free: true, fallback: false });
  }

  let usedProvider = '';
  const recordProvider = (name) => {
    if (!usedProvider && name) usedProvider = name;
  };

  // Check Edge cache once per unique cacheKey before hitting any upstream provider.
  const uniqueCacheKeys = [...new Set(activeIndices.map((i) => itemMeta[i].cacheKey))];
  const cacheHits = new Map();
  if (edgeCacheAvailable()) {
    await Promise.all(uniqueCacheKeys.map(async (key) => {
      const hit = await getEdgeTxCache(reqOrigin, key);
      if (hit) cacheHits.set(key, hit);
    }));
  }

  // Deduplicate uncached items by prepared text so identical lines hit upstream once.
  const dedupMap = new Map();
  for (const i of activeIndices) {
    const meta = itemMeta[i];
    const hit = cacheHits.get(meta.cacheKey);
    if (hit && isValidOut(meta.src, hit.text)) {
      outArr[i] = hit.text;
      recordProvider(hit.provider);
      continue;
    }
    let group = dedupMap.get(meta.prepared);
    if (!group) {
      group = { text: meta.prepared, members: [] };
      dedupMap.set(meta.prepared, group);
    }
    group.members.push(meta);
  }

  const cachedKeysToWrite = new Set();
  const applyGroupResult = (group, raw, provider) => {
    let anyAccepted = false;
    for (const meta of group.members) {
      const finished = finishText(meta.src, raw);
      if (isValidOut(meta.src, finished)) {
        outArr[meta.origIdx] = finished;
        recordProvider(provider);
        anyAccepted = true;
        if (!cachedKeysToWrite.has(meta.cacheKey)) {
          cachedKeysToWrite.add(meta.cacheKey);
          void putEdgeTxCache(reqOrigin, meta.cacheKey, { text: finished, provider }, ctx);
        }
      }
    }
    return anyAccepted;
  };

  const uncachedGroups = [...dedupMap.values()];
  const remaining = [];
  const batchErrState = { attempts: 0, saw429: false, all429: true, retryAfter: '' };
  const chunks = chunkItemsForGtx(uncachedGroups, 3400, 20);

  await runPool(chunks, 3, async (chunk) => {
    if (chunk.length === 1) {
      remaining.push(chunk[0]);
      return;
    }
    const batch = await translateFreeBatch(chunk.map((c) => c.text), sl, tl, batchErrState);
    if (batch) {
      chunk.forEach((group, k) => {
        if (!applyGroupResult(group, batch.parts[k], batch.provider)) {
          remaining.push(group);
        }
      });
      return;
    }
    if (chunk.length > 4 && !(batchErrState.saw429 && batchErrState.all429)) {
      const subChunks = chunkItemsForGtx(chunk, 1200, 4);
      for (const sub of subChunks) {
        if (sub.length === 1) {
          remaining.push(sub[0]);
          continue;
        }
        const subBatch = await translateFreeBatch(sub.map((c) => c.text), sl, tl, batchErrState);
        if (subBatch) {
          sub.forEach((group, k) => {
            if (!applyGroupResult(group, subBatch.parts[k], subBatch.provider)) {
              remaining.push(group);
            }
          });
        } else {
          remaining.push(...sub);
        }
      }
      return;
    }
    remaining.push(...chunk);
  });

  const singleErrState = { attempts: 0, saw429: false, all429: true, retryAfter: '' };
  let stopPerItem = false;
  if (remaining.length) {
    const capped = remaining.slice(0, 40);
    await runPool(capped, 6, async (group) => {
      if (stopPerItem) return;
      try {
        const res = await translateFreeSingle(group.text, sl, tl, {
          validate: (candidate) => group.members.some((meta) => isValidOut(meta.src, finishText(meta.src, candidate)))
        });
        applyGroupResult(group, res.text, res.provider);
      } catch (err) {
        singleErrState.attempts += 1;
        if (err?.status === 429) {
          singleErrState.saw429 = true;
          if (err.retryAfter && !singleErrState.retryAfter) singleErrState.retryAfter = String(err.retryAfter);
          stopPerItem = true;
        } else {
          singleErrState.all429 = false;
        }
      }
    });
  }

  const succeeded = activeIndices.some((i) => Boolean(outArr[i]));
  if (!succeeded) {
    const all429 = singleErrState.attempts > 0
      ? (singleErrState.saw429 && singleErrState.all429)
      : (batchErrState.attempts > 0 && batchErrState.saw429 && batchErrState.all429);
    if (all429) {
      return rateLimitResponse(singleErrState.retryAfter || batchErrState.retryAfter);
    }
    return jsonResponse({ error: 'translation failed' }, 502);
  }

  const localized = isPureWeb ? outArr : preservePastContrast(items, outArr, sl);
  return jsonResponse({
    translations: localized,
    model: body.webPageText ? 'gtx-web' : (usedProvider || 'gtx'),
    free: true,
    fallback: false
  });
}

async function handleTranslate(request, env, ctx, reqOrigin = '') {
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'bad json' }, 400); }
  if (Array.isArray(body?.items)) {
    return handleTranslateItems(body, env, ctx, reqOrigin);
  }
  const q = String(body.q || '').trim();
  if (!q) return jsonResponse({ translated: '', model: 'gtx', free: true });
  const sl = String(body.sl || 'auto').trim() || 'auto';
  const tl = String(body.tl || 'th').trim() || 'th';
  const toneKey = resolveToneKey(body.tone);
  const speakerGender = String(body.speakerGender || 'auto').trim().toLowerCase() || 'auto';
  const glossaryList = Array.isArray(body.glossary) ? body.glossary : [];
  const styleSig = stableStyleSig(body.style);
  const glossarySig = JSON.stringify(relevantTerms(glossaryList, q).map((t) => [t.source, t.target]));
  const cacheKey = makeTxCacheKey(sl, tl, `${toneKey}:${speakerGender}`, styleSig, glossarySig, q);
  const hasThai = (s) => /[\u0E00-\u0E7F]/.test(String(s || ''));

  const finishSingle = (raw) => {
    const leakedCleaned = stripUnbalancedOuterQuotes(cleanGtxScriptLeaks(raw));
    if (tl === 'th') {
      const sfxHit = lookupWorkerSfx(q);
      if (sfxHit && isBadMtSfx(leakedCleaned)) return applyGlossary(sfxHit, glossaryList);
    }
    const g = applyGlossary(leakedCleaned, glossaryList);
    const c = cleanThaiOutput(g);
    const f = fallbackDialogue(toneKey, body.style, q, c);
    const p = genrePolish(toneKey, body.style, q, f);
    let toned = toneKey === 'adult_18' ? polishAdult18Output(q, p) : p;
    if (/^bis\s+morgen[!.]*$/i.test(q)) toned = toned.replace(/เจอกันตอนเช้า/u, 'เจอกันพรุ่งนี้');
    const voiced = tl === 'th' && (speakerGender === 'male' || speakerGender === 'female') ? maleizeThai(toned, speakerGender) : toned;
    const unquoted = tl === 'th' && !/["“”「」『』«»]/.test(voiced);
    const harmonized = unquoted ? harmonizeInlineSelfPronouns(voiced) : voiced;
    const cleaned = unquoted ? smoothThaiPunctuation(harmonized) : harmonized;
    return String(cleaned || '').replace(/[ \t]{2,}/g, ' ').trim();
  };

  const isValidSingle = (out) => {
    const clean = String(out || '').trim();
    if (!clean) return false;
    if (tl === 'th' && hasSourceScriptLeak(clean, sl)) return false;
    return (tl === 'th' && needsThaiTranslation(q)) ? hasThai(clean) : true;
  };

  const cached = await getEdgeTxCache(reqOrigin, cacheKey);
  if (cached && isValidSingle(cached.text)) {
    return jsonResponse({ translated: cached.text, model: cached.provider || 'gtx', free: true });
  }

  try {
    const preparedQ = preApplyTerms(preApplyTerms(q, relevantTerms(glossaryList, q), true), genreTerms(toneKey, body.style, q, glossaryList));
    const { text: raw, provider } = await translateFreeSingle(preparedQ, sl, tl, {
      validate: (candidate) => isValidSingle(finishSingle(candidate))
    });
    const translated = finishSingle(raw);
    void putEdgeTxCache(reqOrigin, cacheKey, { text: translated, provider }, ctx);
    return jsonResponse({ translated, model: provider, free: true });
  } catch (err) {
    if (err?.status === 429) {
      return rateLimitResponse(err.retryAfter);
    }
    return jsonResponse({ error: String(err && err.message || err) }, 502);
  }
}

function unwrapSearchHref(rawHref) {
  const dec = decodeHtmlEntities(rawHref || '');
  if (!dec) return '';
  if (/^\/\/duckduckgo\.com\/l\//i.test(dec) || /^https?:\/\/(?:www\.)?duckduckgo\.com\/l\//i.test(dec)) {
    try {
      const u = new URL(dec.startsWith('//') ? 'https:' + dec : dec);
      return u.searchParams.get('uddg') || '';
    } catch {
      return '';
    }
  }
  if (dec.startsWith('//')) return 'https:' + dec;
  return dec;
}

function encodeSearchCursor(obj) {
  try {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } catch {
    return '';
  }
}

function decodeSearchCursor(raw) {
  try {
    const b64 = String(raw || '').replace(/-/g, '+').replace(/_/g, '/');
    if (!b64 || b64.length > 2048) return null;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function isSponsoredOrInternalDdg(urlStr, domain) {
  if (!domain || domain === 'duckduckgo.com' || domain.endsWith('.duckduckgo.com')) return true;
  if (/duckduckgo\.com\/y\.js/i.test(urlStr) || /[?&]ad_domain=/i.test(urlStr)) return true;
  return false;
}

function stripCdata(str) {
  return String(str || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

async function fetchWithTimeout(url, init = {}, timeoutMs = 4500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function searchDdgLitePost(q, cursorParams = null, includeAdult = false) {
  try {
    const form = new URLSearchParams();
    form.set('q', q);
    if (includeAdult) form.set('kp', '-2');
    if (cursorParams && typeof cursorParams === 'object') {
      const allowedKeys = ['s', 'dc', 'vqd', 'kl', 'nextParams', 'v', 'o', 'api'];
      for (const k of allowedKeys) {
        if (typeof cursorParams[k] === 'string' && cursorParams[k].length <= 200) {
          form.set(k, cursorParams[k]);
        }
      }
      if (!form.has('kl')) form.set('kl', 'th-th');
    } else {
      form.set('kl', 'th-th');
    }

    const res = await fetchWithTimeout('https://lite.duckduckgo.com/lite/', {
      method: 'POST',
      headers: {
        'User-Agent': DESKTOP_CHROME_UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'th-TH,th;q=0.9,en-US;q=0.8,en;q=0.7',
        'Origin': 'https://lite.duckduckgo.com',
        'Referer': 'https://lite.duckduckgo.com/lite/'
      },
      body: form.toString(),
      redirect: 'follow'
    }, 3500);
    if (res.status !== 200) return { hits: [], nextCursor: '' };

    const html = await res.text();
    const hits = [];
    const linkRe = /<a\b([^>]*class=["'][^"']*\bresult-link\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
    const matches = [];
    let m;
    while ((m = linkRe.exec(html)) !== null) {
      matches.push({
        attrs: m[1],
        title: decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' ')),
        endIdx: linkRe.lastIndex
      });
    }

    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i];
      const hrefMatch = cur.attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
      if (!hrefMatch) continue;
      const cleanUrl = unwrapSearchHref(hrefMatch[1]);
      if (!isSafePublicHttpUrl(cleanUrl)) continue;
      let domain = '';
      try {
        domain = new URL(cleanUrl).hostname.replace(/^www\./, '').toLowerCase();
      } catch {
        continue;
      }
      if (isSponsoredOrInternalDdg(cleanUrl, domain)) continue;

      const nextStart = i + 1 < matches.length ? matches[i + 1].endIdx : html.length;
      const slice = html.slice(cur.endIdx, Math.min(nextStart, cur.endIdx + 1600));
      const snipMatch = slice.match(/<td\b[^>]*class=["'][^"']*\bresult-snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/i);
      const snippet = snipMatch ? decodeHtmlEntities(snipMatch[1].replace(/<[^>]+>/g, ' ')) : '';
      hits.push({
        title: cur.title || domain,
        url: cleanUrl,
        snippet,
        domain,
        source: 'web'
      });
    }

    let nextCursor = '';
    const nextFormMatch = html.match(/<form\b[^>]*class=["'][^"']*\bnext_form\b[^"']*["'][^>]*>([\s\S]*?)<\/form>/i);
    if (nextFormMatch && hits.length > 0) {
      const fields = {};
      const inpRe = /<input\b([^>]*)>/gi;
      let im;
      while ((im = inpRe.exec(nextFormMatch[1])) !== null) {
        const attrs = im[1] || '';
        const name = (attrs.match(/\bname\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
        const val = (attrs.match(/\bvalue\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
        if (name && ['s', 'dc', 'vqd', 'kl', 'nextParams', 'v', 'o', 'api'].includes(name)) {
          fields[name] = decodeHtmlEntities(val);
        }
      }
      if (fields.s && Number(fields.s) > Number(cursorParams?.s || 0)) {
        nextCursor = encodeSearchCursor({ engine: 'ddg-lite', fields });
      }
    }

    return { hits, nextCursor };
  } catch {
    return { hits: [], nextCursor: '' };
  }
}

async function searchDdgHtmlPost(q, includeAdult = false) {
  try {
    const form = new URLSearchParams({ q, kl: 'th-th' });
    if (includeAdult) form.set('kp', '-2');
    const res = await fetchWithTimeout('https://html.duckduckgo.com/html/', {
      method: 'POST',
      headers: {
        'User-Agent': DESKTOP_CHROME_UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'th-TH,th;q=0.9,en-US;q=0.8,en;q=0.7',
        'Origin': 'https://html.duckduckgo.com',
        'Referer': 'https://html.duckduckgo.com/html/'
      },
      body: form.toString(),
      redirect: 'follow'
    }, 3500);
    if (res.status !== 200) return [];
    const html = await res.text();
    const hits = [];
    const linkRe = /<a\b([^>]*class=["'][^"']*\bresult__a\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
    const matches = [];
    let m;
    while ((m = linkRe.exec(html)) !== null) {
      matches.push({ attrs: m[1], title: decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' ')), endIdx: linkRe.lastIndex });
    }
    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i];
      const hrefMatch = cur.attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
      if (!hrefMatch) continue;
      const cleanUrl = unwrapSearchHref(hrefMatch[1]);
      if (!isSafePublicHttpUrl(cleanUrl)) continue;
      let domain = '';
      try {
        domain = new URL(cleanUrl).hostname.replace(/^www\./, '').toLowerCase();
      } catch { continue; }
      if (isSponsoredOrInternalDdg(cleanUrl, domain)) continue;

      const nextStart = i + 1 < matches.length ? matches[i + 1].endIdx : html.length;
      const slice = html.slice(cur.endIdx, Math.min(nextStart, cur.endIdx + 1400));
      const snipMatch = slice.match(/<(?:a|div)\b[^>]*class=["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div)>/i);
      const snippet = snipMatch ? decodeHtmlEntities(snipMatch[1].replace(/<[^>]+>/g, ' ')) : '';
      hits.push({
        title: cur.title || domain,
        url: cleanUrl,
        snippet,
        domain,
        source: 'web'
      });
    }
    return hits;
  } catch {
    return [];
  }
}

async function searchBingRssFallback(q, includeAdult = false) {
  const safeParam = includeAdult ? '&adlt=off' : '';
  const webRssTask = (async () => {
    try {
      const res = await fetchWithTimeout(`https://www.bing.com/search?q=${encodeURIComponent(q)}&format=rss&count=15${safeParam}`, {
        headers: { 'User-Agent': APP_UA, 'Accept': 'application/rss+xml,application/xml,text/xml' }
      }, 4500);
      if (!res.ok) return [];
      const xml = await res.text();
      const hits = [];
      const itemRe = /<item>([\s\S]*?)<\/item>/gi;
      const queryHas2And5 = /\b2\b.*\b5\b|\b5\b.*\b2\b/.test(q);
      let m;
      while ((m = itemRe.exec(xml)) !== null) {
        const block = m[1];
        const title = decodeHtmlEntities(stripCdata((block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || ''));
        const rawLink = decodeHtmlEntities(stripCdata((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || ''));
        const desc = decodeHtmlEntities(stripCdata((block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || '').replace(/<[^>]+>/g, ' '));
        if (!queryHas2And5 && /what is 2 plus 5|2 plus 5|calculator\.name|coolconversion/i.test(`${title} ${rawLink}`)) {
          continue;
        }
        if (!isSafePublicHttpUrl(rawLink)) continue;
        let domain = '';
        try { domain = new URL(rawLink).hostname.replace(/^www\./, '').toLowerCase(); } catch { continue; }
        if (!domain) continue;
        hits.push({ title: title || domain, url: rawLink, snippet: desc.slice(0, 220), domain, source: 'web' });
      }
      return hits;
    } catch {
      return [];
    }
  })();

  const newsRssTask = (async () => {
    try {
      const res = await fetchWithTimeout(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss${safeParam}`, {
        headers: { 'User-Agent': APP_UA, 'Accept': 'application/rss+xml,application/xml,text/xml' }
      }, 4500);
      if (!res.ok) return [];
      const xml = await res.text();
      const hits = [];
      const itemRe = /<item>([\s\S]*?)<\/item>/gi;
      let m;
      while ((m = itemRe.exec(xml)) !== null) {
        const block = m[1];
        const title = decodeHtmlEntities(stripCdata((block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || ''));
        let rawLink = decodeHtmlEntities(stripCdata((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || ''));
        if (/bing\.com\/news\/apiclick/i.test(rawLink)) {
          try {
            const inner = new URL(rawLink).searchParams.get('url');
            if (inner) rawLink = inner;
          } catch {}
        }
        const desc = decodeHtmlEntities(stripCdata((block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || '').replace(/<[^>]+>/g, ' '));
        if (!isSafePublicHttpUrl(rawLink)) continue;
        let domain = '';
        try { domain = new URL(rawLink).hostname.replace(/^www\./, '').toLowerCase(); } catch { continue; }
        hits.push({ title: title || domain, url: rawLink, snippet: desc.slice(0, 220), domain, source: 'news' });
      }
      return hits;
    } catch {
      return [];
    }
  })();

  const wikiTask = (async () => {
    const langs = /[\u0E00-\u0E7F]/.test(q) ? ['th', 'en'] : ['en', 'th'];
    const results = await Promise.all(langs.map(async (lang) => {
      try {
        const res = await fetchWithTimeout(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&srlimit=4`, {
          headers: { 'User-Agent': APP_UA }
        }, 4500);
        if (!res.ok) return [];
        const data = await res.json();
        return (data?.query?.search || []).map((item) => ({
          title: `${item.title} — Wikipedia`,
          url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(item.title || '').replace(/ /g, '_'))}`,
          snippet: decodeHtmlEntities(String(item.snippet || '').replace(/<[^>]+>/g, ' ')),
          domain: `${lang}.wikipedia.org`,
          source: 'wiki'
        }));
      } catch {
        return [];
      }
    }));
    return results.flat();
  })();

  const [webHits, newsHits, wikiHits] = await Promise.all([webRssTask, newsRssTask, wikiTask]);
  return [...webHits, ...wikiHits, ...newsHits];
}

async function executeWebSearch(q, rawCursor = '', includeAdult = false) {
  const decodedCursor = rawCursor ? decodeSearchCursor(rawCursor) : null;

  let hits = [];
  let nextCursor = '';
  let engine = 'ddg-lite';

  if (decodedCursor?.engine === 'ddg-lite' && decodedCursor?.fields) {
    const paged = await searchDdgLitePost(q, decodedCursor.fields, includeAdult);
    hits = paged.hits;
    nextCursor = paged.nextCursor;
  } else {
    const ddgLite = await searchDdgLitePost(q, null, includeAdult);
    hits = ddgLite.hits;
    nextCursor = ddgLite.nextCursor;

    if (!hits.length) {
      const ddgHtml = await searchDdgHtmlPost(q, includeAdult);
      if (ddgHtml.length) {
        hits = ddgHtml;
        engine = 'ddg-html';
      }
    }

    if (!hits.length) {
      const fallbackHits = await searchBingRssFallback(q, includeAdult);
      if (fallbackHits.length) {
        hits = fallbackHits;
        engine = 'multi-web';
      }
    }
  }

  const merged = [];
  const seen = new Set();
  for (const item of hits) {
    if (!item?.url || seen.has(item.url)) continue;
    seen.add(item.url);
    merged.push(item);
    if (merged.length >= 20) break;
  }

  return { query: q, results: merged, nextCursor, engine };
}

async function handleSearch(reqUrl) {
  const q = (reqUrl.searchParams.get('q') || '').trim();
  if (!q) return jsonResponse({ error: 'Missing q parameter' }, 400);
  const rawCursor = (reqUrl.searchParams.get('cursor') || '').trim();
  const data = await executeWebSearch(q, rawCursor, reqUrl.searchParams.get('safe') === 'off');
  return jsonResponse({ status: 'ok', ...data });
}

async function handleSuggest(reqUrl) {
  const q = (reqUrl.searchParams.get('q') || '').trim();
  if (!q) return jsonResponse({ query: '', suggestions: [] });

  let suggestions = [];
  try {
    const res = await fetchWithTimeout(`https://suggestqueries.google.com/complete/search?client=firefox&hl=th&q=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': APP_UA, 'Accept': 'application/json' }
    }, 2500);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.[1])) {
        suggestions = data[1].map((s) => String(s || '').trim()).filter(Boolean).slice(0, 8);
      }
    }
  } catch {}

  if (!suggestions.length) {
    try {
      const res = await fetchWithTimeout(`https://duckduckgo.com/ac/?q=${encodeURIComponent(q)}&type=list`, {
        headers: { 'User-Agent': APP_UA, 'Accept': 'application/json' }
      }, 2500);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.[1])) {
          suggestions = data[1].map((s) => String(s || '').trim()).filter(Boolean).slice(0, 8);
        }
      }
    } catch {}
  }

  return jsonResponse({ query: q, suggestions });
}

function isChallengeResponse(finalUrl, html, status) {
  const code = Number(status) || 0;
  if (code === 403 || code === 429 || code === 503) return true;
  try {
    const pathname = new URL(String(finalUrl || '')).pathname;
    if (/\/(?:edge\/challenge|cdn-cgi\/challenge|challenge-platform|ddos-guard|captcha)\b/i.test(pathname)) {
      return true;
    }
  } catch {}
  const body = String(html || '');
  const headLower = body.slice(0, 12000).toLowerCase();
  const strongMarkers = [
    'cf-browser-verification',
    'challenges.cloudflare.com',
    'cdn-cgi/challenge-platform',
    'cf-turnstile',
    'just a moment...',
    'attention required! | cloudflare',
    'checking if the site connection is secure',
    'enable javascript and cookies to continue',
    'powblock',
    'ddos-guard',
    "making sure you're not a bot",
    'anubis',
    'datadome',
    'incapsula',
    'sucuri website firewall'
  ];
  if (strongMarkers.some((m) => headLower.includes(m))) return true;
  if (body.length < 60000) {
    if (
      headLower.includes('browser verification') ||
      headLower.includes('verification failed') ||
      headLower.includes('verify you are human')
    ) {
      return true;
    }
  }
  return false;
}

function blockedBrowseHtml(targetUrl, status = 403, kind = 'challenge') {
  const code = Number(status) || 403;
  const safeUrl = escapeHtmlAttr(targetUrl);
  const safeUrlJson = JSON.stringify(String(targetUrl || '')).replace(/</g, '\\u003c');
  const safeKindJson = JSON.stringify(String(kind || 'challenge')).replace(/</g, '\\u003c');
  let titleText = 'เว็บนี้ต้องเปิดผ่านเบราว์เซอร์จริง';
  let descText = 'เว็บต้นทางมีระบบตรวจสอบกันบอทหรือยืนยันเบราว์เซอร์ จึงไม่สามารถโหลดภายในกรอบเว็บได้ กรุณาเปิดในเบราว์เซอร์จริง หรือคัดลอกลิงก์ตอนไปวางหน้าแรก/นำเข้าไฟล์รูป CBZ หรือ PDF ครับ';
  if (code === 429) {
    titleText = 'เว็บนี้จำกัดคำขอชั่วคราว (HTTP 429)';
    descText = 'เว็บต้นทางจำกัดการเรียกซ้ำชั่วคราว ลองรอสักครู่แล้วกดโหลดใหม่ หรือเปิดในเบราว์เซอร์จริงได้เลยครับ';
  } else if (kind === 'network' || code === 502 || code === 504) {
    titleText = 'เชื่อมต่อเว็บนี้ไม่สำเร็จ';
    descText = 'เซิร์ฟเวอร์ปลายทางไม่ตอบสนองหรือถูกจำกัดเครือข่าย คุณสามารถลองเปิดในเบราว์เซอร์จริง หรือนำเข้าไฟล์รูป/CBZ/PDF แทนได้ครับ';
  } else if (kind === 'http' && code >= 400 && code !== 403 && code !== 503) {
    titleText = `ไม่สามารถเปิดหน้านี้ได้ (HTTP ${code})`;
    descText = 'เว็บต้นทางส่งสถานะผิดพลาดกลับมา คุณสามารถตรวจสอบลิงก์หรือเปิดในเบราว์เซอร์จริงได้ครับ';
  }
  return new Response(
    `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<style>` +
    `*{box-sizing:border-box}` +
    `body{margin:0;background:#0d0f14;color:#f7f3eb;font-family:-apple-system,BlinkMacSystemFont,'Noto Sans Thai',Prompt,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px}` +
    `.box{max-width:400px;width:100%;background:#161a24;border:1px solid rgba(243,178,76,.28);border-radius:20px;padding:26px 22px;text-align:center;box-shadow:0 18px 46px rgba(0,0,0,.48)}` +
    `.ico{width:52px;height:52px;margin:0 auto 14px;border-radius:16px;background:rgba(243,178,76,.14);border:1px solid rgba(243,178,76,.28);color:#f3b24c;display:grid;place-items:center}` +
    `h3{margin:0 0 8px;font-size:17px;line-height:1.35;color:#f7f3eb}` +
    `p{margin:0 0 18px;font-size:13.5px;color:#aeb4c4;line-height:1.58}` +
    `.host{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-bottom:14px;padding:4px 10px;border-radius:999px;background:#0f121a;border:1px solid rgba(255,248,235,.1);font-size:12px;color:#c9cfde}` +
    `.actions{display:flex;flex-wrap:wrap;gap:8px;justify-content:center}` +
    `a.primary{display:inline-flex;align-items:center;justify-content:center;padding:10px 18px;border-radius:12px;background:linear-gradient(135deg,#f6be60,#d97706);color:#161108;text-decoration:none;font-weight:700;font-size:13.5px}` +
    `a.primary:hover{filter:brightness(1.06)}` +
    `button.secondary{display:inline-flex;align-items:center;justify-content:center;padding:10px 16px;border-radius:12px;background:#202536;border:1px solid rgba(255,248,235,.14);color:#f7f3eb;font-weight:600;font-size:13px;cursor:pointer}` +
    `button.secondary:hover{background:#2a3145}` +
    `</style></head><body><div class="box">` +
    `<div class="ico" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4 6v6c0 5 3.4 8.7 8 10 4.6-1.3 8-5 8-10V6l-8-3Z"/><path d="M12 8v4m0 4h.01"/></svg></div>` +
    `<h3>${escapeHtmlText(titleText)}</h3>` +
    `<div class="host">${safeUrl}</div>` +
    `<p>${escapeHtmlText(descText)}</p>` +
    `<div class="actions">` +
    `<a id="mxOpenExt" class="primary" href="${safeUrl}" target="_blank" rel="noopener noreferrer">เปิดเว็บนี้ในเบราว์เซอร์จริง ↗</a>` +
    `<button id="mxCopyUrl" class="secondary" type="button">คัดลอกลิงก์</button>` +
    `</div></div>` +
    `<script>(function(){` +
    `var u=${safeUrlJson};` +
    `try{window.parent.postMessage({type:'mangax:blocked',url:u,status:${code},kind:${safeKindJson}},'*');}catch(_e){}` +
    `var a=document.getElementById('mxOpenExt');if(a)a.addEventListener('click',function(e){try{if(window.parent&&window.parent!==window){e.preventDefault();window.parent.postMessage({type:'mangax:openExternal',url:u},'*');}}catch(_e){}});` +
    `var b=document.getElementById('mxCopyUrl');if(b)b.addEventListener('click',function(){try{window.parent.postMessage({type:'mangax:copyUrl',url:u},'*');b.textContent='คัดลอกแล้ว';setTimeout(function(){b.textContent='คัดลอกลิงก์';},1600);}catch(_e){}});` +
    `})();<\/script></body></html>`,
    {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...CORS_HEADERS }
    }
  );
}

const MANGADEX_API_BASE = 'https://api.mangadex.org';
const MANGADEX_API_UA = 'Hanru/11.1.2 (+https://github.com/chaiyasitpiw-ops/MangaThaiAI-Studio)';

function parseMangaDexBrowseUrl(rawUrl) {
  try {
    let u = new URL(String(rawUrl || ''));
    if (!/(?:^|\.)mangadex\.org$/i.test(u.hostname)) return null;
    if (/^\/edge\/challenge/i.test(u.pathname)) {
      const src = u.searchParams.get('src') || '';
      if (src) {
        try {
          const pad = src.replace(/-/g, '+').replace(/_/g, '/');
          const padded = pad + '='.repeat((4 - (pad.length % 4)) % 4);
          const decoded = atob(padded);
          if (/^https?:\/\//i.test(decoded)) {
            const inner = new URL(decoded);
            if (/(?:^|\.)mangadex\.org$/i.test(inner.hostname)) u = inner;
          }
        } catch {}
      }
    }
    const chMatch = u.pathname.match(/^\/chapter\/([0-9a-f-]{36})(?:\/|$)/i);
    if (chMatch) return { kind: 'chapter', id: chMatch[1] };

    const titleMatch = u.pathname.match(/^\/title\/([0-9a-f-]{36})(?:\/|$)/i);
    if (titleMatch) {
      const lang = (u.searchParams.get('lang') || '').toLowerCase().replace(/[^a-z-]/g, '');
      const offset = Math.max(0, Math.min(9000, parseInt(u.searchParams.get('offset') || '0', 10) || 0));
      return { kind: 'title', id: titleMatch[1], lang, offset };
    }

    const query = (u.searchParams.get('q') || u.searchParams.get('title') || '').trim().slice(0, 120);
    const sortParam = (u.searchParams.get('sort') || '').toLowerCase();
    const sort = (u.pathname.toLowerCase().includes('/latest') || sortParam === 'latest') ? 'latest' : 'followed';
    const offset = Math.max(0, Math.min(9000, parseInt(u.searchParams.get('offset') || '0', 10) || 0));
    return { kind: 'catalog', query, sort, offset };
  } catch {
    return null;
  }
}

function mdPickLocalized(map, fallback = '') {
  if (!map || typeof map !== 'object') return fallback;
  for (const key of ['th', 'en', 'ja-ro', 'ko-ro', 'zh-ro', 'ja', 'ko', 'zh']) {
    if (typeof map[key] === 'string' && map[key].trim()) return map[key].trim();
  }
  for (const val of Object.values(map)) {
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return fallback;
}

function mdCoverUrl(manga) {
  if (!manga || !manga.id || !Array.isArray(manga.relationships)) return '';
  const rel = manga.relationships.find((r) => r && r.type === 'cover_art' && r.attributes?.fileName);
  if (!rel) return '';
  return `https://uploads.mangadex.org/covers/${encodeURIComponent(manga.id)}/${encodeURIComponent(rel.attributes.fileName)}.256.jpg`;
}

function mdBaseStyle() {
  return `*{box-sizing:border-box}` +
    `body{margin:0;background:#0d0f14;color:#f7f3eb;font-family:-apple-system,BlinkMacSystemFont,'Noto Sans Thai',Prompt,sans-serif;line-height:1.45}` +
    `a{color:inherit;text-decoration:none}` +
    `.wrap{max-width:1040px;margin:0 auto;padding:16px 14px 48px}` +
    `.md-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}` +
    `.md-brand{display:inline-flex;align-items:center;gap:9px;font-weight:800;font-size:18px;letter-spacing:-.02em}` +
    `.md-dot{width:28px;height:28px;border-radius:9px;background:rgba(243,178,76,.16);border:1px solid rgba(243,178,76,.34);color:#f3b24c;display:grid;place-items:center;font-size:13px;font-weight:800}` +
    `.md-badge{font-size:11px;font-weight:600;padding:3px 9px;border-radius:999px;background:rgba(243,178,76,.14);border:1px solid rgba(243,178,76,.26);color:#ffcf7d}` +
    `.md-search{display:flex;gap:8px;width:100%;max-width:480px;background:#161a24;border:1px solid rgba(255,248,235,.14);border-radius:999px;padding:4px 5px 4px 16px}` +
    `.md-search:focus-within{border-color:#f3b24c;box-shadow:0 0 0 3px rgba(243,178,76,.16)}` +
    `.md-search input{flex:1;min-width:0;border:0;background:transparent;color:#f7f3eb;font-size:15px;outline:none;padding:7px 0}` +
    `.md-search button,.md-btn{border:0;border-radius:999px;padding:8px 16px;background:linear-gradient(135deg,#f6be60,#d97706);color:#161108;font-weight:700;font-size:13px;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:6px}` +
    `.md-tabs{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}` +
    `.md-pill{padding:6px 13px;border-radius:999px;background:#161a24;border:1px solid rgba(255,248,235,.12);color:#c7cddb;font-size:13px;font-weight:500}` +
    `.md-pill.active{background:rgba(243,178,76,.16);border-color:rgba(243,178,76,.5);color:#ffcf7d;font-weight:700}` +
    `.md-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(136px,1fr));gap:12px}` +
    `.md-card{display:flex;flex-direction:column;background:#161a24;border:1px solid rgba(255,248,235,.09);border-radius:14px;overflow:hidden;transition:border-color .15s,transform .15s}` +
    `.md-card:hover{border-color:#f3b24c;transform:translateY(-2px)}` +
    `.md-cover{aspect-ratio:3/4;width:100%;object-fit:cover;background:#10131b;display:block}` +
    `.md-card-body{padding:9px 10px 10px}` +
    `.md-card-title{font-size:13px;font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}` +
    `.md-card-meta{font-size:11px;color:#9ea6b8;margin-top:4px}` +
    `.md-pager{display:flex;justify-content:center;gap:10px;margin-top:20px}` +
    `.md-detail{display:flex;gap:18px;align-items:flex-start;background:#161a24;border:1px solid rgba(255,248,235,.1);border-radius:18px;padding:16px;margin-bottom:18px}` +
    `.md-detail img{width:132px;border-radius:12px;aspect-ratio:3/4;object-fit:cover;flex-shrink:0;background:#10131b}` +
    `.md-detail h1{margin:0 0 6px;font-size:20px;line-height:1.3}` +
    `.md-desc{font-size:13px;color:#c7cddb;line-height:1.55;margin:10px 0 0;white-space:pre-line;max-height:150px;overflow:auto}` +
    `.md-sub{font-size:12.5px;color:#9ea6b8}` +
    `.md-ch-list{display:flex;flex-direction:column;gap:8px}` +
    `.md-ch{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 14px;background:#161a24;border:1px solid rgba(255,248,235,.09);border-radius:12px}` +
    `.md-ch:hover{border-color:#f3b24c;background:#1c2130}` +
    `.md-ch-main{min-width:0;flex:1}` +
    `.md-ch-title{font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}` +
    `.md-ch-meta{font-size:11.5px;color:#9ea6b8;margin-top:2px}` +
    `.md-lang{font-size:11px;font-weight:700;padding:3px 8px;border-radius:7px;background:rgba(243,178,76,.14);color:#ffcf7d;text-transform:uppercase;flex-shrink:0}` +
    `.md-ch-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:#161a24;border-bottom:1px solid rgba(255,248,235,.1);position:sticky;top:0;z-index:2}` +
    `.md-ch-select{background:#0f121a;color:#f7f3eb;border:1px solid rgba(255,248,235,.16);border-radius:9px;padding:6px 10px;font-size:13px;max-width:210px}` +
    `.reading-content{max-width:900px;margin:0 auto;padding:8px 0 40px;display:flex;flex-direction:column;align-items:center;gap:4px}` +
    `.reading-content img{max-width:100%;height:auto;display:block;background:#10131b}` +
    `.md-empty{padding:36px 16px;text-align:center;color:#9ea6b8;background:#161a24;border:1px dashed rgba(255,248,235,.16);border-radius:14px}` +
    `@media(max-width:600px){.md-detail{flex-direction:column;align-items:center;text-align:center}.md-detail img{width:118px}.md-grid{grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:10px}}`;
}

function mdHtmlResponse(title, pageUrl, workerOrigin, bodyHtml) {
  const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="referrer" content="no-referrer">` +
    `<title>${escapeHtmlText(title)}</title>` +
    `<style>${mdBaseStyle()}</style>${buildBrowseBridgeScript(pageUrl, workerOrigin)}</head><body>${bodyHtml}</body></html>`;
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS
    }
  });
}

async function fetchMangaDexJson(apiPath) {
  const res = await fetch(`${MANGADEX_API_BASE}${apiPath}`, {
    headers: {
      'User-Agent': MANGADEX_API_UA,
      'Accept': 'application/json'
    }
  });
  if (!res.ok) {
    const err = new Error(`MangaDex API HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return await res.json();
}

async function renderMangaDexBrowseHtml(reqUrl, targetUrl, parsed) {
  try {
    if (parsed.kind === 'catalog') {
      const limit = 24;
      const offset = parsed.offset || 0;
      const params = new URLSearchParams();
      params.set('limit', String(limit));
      params.set('offset', String(offset));
      params.append('includes[]', 'cover_art');
      params.append('contentRating[]', 'safe');
      params.append('contentRating[]', 'suggestive');
      params.set('hasAvailableChapters', 'true');
      if (parsed.query) {
        params.set('title', parsed.query);
        params.set('order[relevance]', 'desc');
      } else if (parsed.sort === 'latest') {
        params.set('order[latestUploadedChapter]', 'desc');
      } else {
        params.set('order[followedCount]', 'desc');
      }
      const data = await fetchMangaDexJson(`/manga?${params.toString()}`);
      const items = Array.isArray(data?.data) ? data.data : [];
      const total = Number(data?.total) || 0;

      const makePageUrl = (nextOffset) => {
        const u = new URL('https://mangadex.org/search');
        if (parsed.query) u.searchParams.set('q', parsed.query);
        if (parsed.sort === 'latest' && !parsed.query) u.searchParams.set('sort', 'latest');
        if (nextOffset > 0) u.searchParams.set('offset', String(nextOffset));
        return u.href;
      };

      const cards = items.map((m) => {
        const title = mdPickLocalized(m.attributes?.title, 'ไม่ทราบชื่อเรื่อง');
        const cover = mdCoverUrl(m);
        const year = m.attributes?.year ? String(m.attributes.year) : '';
        const status = m.attributes?.status || '';
        const meta = [year, status].filter(Boolean).join(' · ');
        const href = `https://mangadex.org/title/${encodeURIComponent(m.id)}`;
        return `<a class="md-card" href="${escapeHtmlAttr(href)}">` +
          (cover ? `<img class="md-cover" src="${escapeHtmlAttr(cover)}" alt="${escapeHtmlAttr(title)}" loading="lazy" referrerpolicy="no-referrer">` : `<div class="md-cover"></div>`) +
          `<div class="md-card-body"><div class="md-card-title">${escapeHtmlText(title)}</div>` +
          (meta ? `<div class="md-card-meta">${escapeHtmlText(meta)}</div>` : '') +
          `</div></a>`;
      }).join('');

      const prevBtn = offset > 0
        ? `<a class="md-pill" href="${escapeHtmlAttr(makePageUrl(Math.max(0, offset - limit)))}">← หน้าก่อน</a>`
        : '';
      const nextBtn = offset + items.length < total
        ? `<a class="md-pill" href="${escapeHtmlAttr(makePageUrl(offset + limit))}">หน้าถัดไป →</a>`
        : '';

      const pageTitle = parsed.query ? `${parsed.query} — MangaDex` : 'MangaDex — แคตตาล็อกมังงะ (API)';
      const canonicalUrl = makePageUrl(offset);
      const body = `<div class="wrap">` +
        `<div class="md-head">` +
          `<a class="md-brand" href="https://mangadex.org/"><span class="md-dot">MD</span>MangaDex <span class="md-badge">Official API</span></a>` +
          `<form class="md-search" action="https://mangadex.org/search" method="GET">` +
            `<input type="search" name="q" value="${escapeHtmlAttr(parsed.query)}" placeholder="ค้นหาชื่อมังงะใน MangaDex..." enterkeyhint="search">` +
            `<button type="submit">ค้นหา</button>` +
          `</form>` +
        `</div>` +
        `<div class="md-tabs">` +
          `<a class="md-pill${!parsed.query && parsed.sort === 'followed' ? ' active' : ''}" href="https://mangadex.org/">ยอดนิยม</a>` +
          `<a class="md-pill${!parsed.query && parsed.sort === 'latest' ? ' active' : ''}" href="https://mangadex.org/titles/latest">อัปเดตล่าสุด</a>` +
          (parsed.query ? `<span class="md-pill active">ผลค้นหา: ${escapeHtmlText(parsed.query)} (${total})</span>` : '') +
        `</div>` +
        (cards ? `<div class="md-grid">${cards}</div>` : `<div class="md-empty">ไม่พบเรื่องที่ตรงกับคำค้นหา</div>`) +
        (prevBtn || nextBtn ? `<div class="md-pager">${prevBtn}${nextBtn}</div>` : '') +
        `</div>`;
      return mdHtmlResponse(pageTitle, canonicalUrl, reqUrl.origin, body);
    }

    if (parsed.kind === 'title') {
      const limit = 96;
      const offset = parsed.offset || 0;
      const feedParams = new URLSearchParams();
      feedParams.set('limit', String(limit));
      feedParams.set('offset', String(offset));
      feedParams.set('order[chapter]', 'desc');
      feedParams.append('includes[]', 'scanlation_group');
      feedParams.set('includeExternalUrl', '0');
      if (parsed.lang) feedParams.append('translatedLanguage[]', parsed.lang);

      const [mangaData, feedData] = await Promise.all([
        fetchMangaDexJson(`/manga/${encodeURIComponent(parsed.id)}?includes[]=cover_art&includes[]=author`),
        fetchMangaDexJson(`/manga/${encodeURIComponent(parsed.id)}/feed?${feedParams.toString()}`)
      ]);
      const manga = mangaData?.data;
      if (!manga) return blockedBrowseHtml(targetUrl, 404, 'http');
      const title = mdPickLocalized(manga.attributes?.title, 'ไม่ทราบชื่อเรื่อง');
      const desc = mdPickLocalized(manga.attributes?.description, '');
      const cover = mdCoverUrl(manga);
      const author = (manga.relationships || []).find((r) => r.type === 'author')?.attributes?.name || '';
      const year = manga.attributes?.year ? String(manga.attributes.year) : '';
      const chapters = Array.isArray(feedData?.data) ? feedData.data : [];
      const total = Number(feedData?.total) || chapters.length;

      const makeTitleUrl = (langVal, nextOffset = 0) => {
        const u = new URL(`https://mangadex.org/title/${encodeURIComponent(parsed.id)}`);
        if (langVal) u.searchParams.set('lang', langVal);
        if (nextOffset > 0) u.searchParams.set('offset', String(nextOffset));
        return u.href;
      };

      const langs = [
        ['', 'ทั้งหมด'],
        ['en', 'EN'],
        ['ja', 'JA'],
        ['ko', 'KO'],
        ['zh', 'ZH'],
        ['th', 'TH']
      ];
      const langChips = langs.map(([code, label]) =>
        `<a class="md-pill${parsed.lang === code ? ' active' : ''}" href="${escapeHtmlAttr(makeTitleUrl(code, 0))}">${escapeHtmlText(label)}</a>`
      ).join('');

      const chSelectOpts = chapters.map((ch) => {
        const a = ch.attributes || {};
        const chNum = a.chapter ? `ตอนที่ ${a.chapter}` : 'ตอนพิเศษ';
        const lbl = [chNum, a.title].filter(Boolean).join(' — ');
        const href = `https://mangadex.org/chapter/${encodeURIComponent(ch.id)}`;
        return `<option value="${escapeHtmlAttr(href)}">${escapeHtmlText(lbl)}</option>`;
      }).join('');

      const chRows = chapters.map((ch) => {
        const a = ch.attributes || {};
        const chNum = a.chapter ? `ตอนที่ ${a.chapter}` : 'ตอนพิเศษ';
        const chTitle = a.title ? ` — ${a.title}` : '';
        const grp = (ch.relationships || []).find((r) => r.type === 'scanlation_group')?.attributes?.name || '';
        const pages = a.pages ? `${a.pages} หน้า` : '';
        const meta = [grp, pages].filter(Boolean).join(' · ');
        const href = `https://mangadex.org/chapter/${encodeURIComponent(ch.id)}`;
        return `<a class="md-ch" href="${escapeHtmlAttr(href)}">` +
          `<div class="md-ch-main"><div class="md-ch-title">${escapeHtmlText(chNum + chTitle)}</div>` +
          (meta ? `<div class="md-ch-meta">${escapeHtmlText(meta)}</div>` : '') +
          `</div><span class="md-lang">${escapeHtmlText(a.translatedLanguage || '?')}</span></a>`;
      }).join('');

      const prevBtn = offset > 0 ? `<a class="md-pill" href="${escapeHtmlAttr(makeTitleUrl(parsed.lang, Math.max(0, offset - limit)))}">← ตอนใหม่กว่า</a>` : '';
      const nextBtn = offset + chapters.length < total ? `<a class="md-pill" href="${escapeHtmlAttr(makeTitleUrl(parsed.lang, offset + limit))}">ตอนเก่ากว่า →</a>` : '';

      const canonicalUrl = makeTitleUrl(parsed.lang, offset);
      const body = `<div class="wrap">` +
        `<div class="md-head">` +
          `<a class="md-pill" href="https://mangadex.org/">← แคตตาล็อก MangaDex</a>` +
          `<span class="md-badge">Official API</span>` +
        `</div>` +
        `<div class="md-detail">` +
          (cover ? `<img src="${escapeHtmlAttr(cover)}" alt="${escapeHtmlAttr(title)}" referrerpolicy="no-referrer">` : '') +
          `<div><h1>${escapeHtmlText(title)}</h1>` +
          `<div class="md-sub">${escapeHtmlText([author, year, `${total} ตอน`].filter(Boolean).join(' · '))}</div>` +
          (desc ? `<p class="md-desc">${escapeHtmlText(desc.slice(0, 1200))}</p>` : '') +
          `</div></div>` +
        `<div class="md-tabs">${langChips}</div>` +
        (chapters.length ? `<select id="chapter" hidden aria-hidden="true">${chSelectOpts}</select>` : '') +
        (chRows ? `<div class="md-ch-list">${chRows}</div>` : `<div class="md-empty">ไม่พบตอนที่อ่านได้ในภาษานี้</div>`) +
        (prevBtn || nextBtn ? `<div class="md-pager">${prevBtn}${nextBtn}</div>` : '') +
        `</div>`;
      return mdHtmlResponse(`${title} — MangaDex`, canonicalUrl, reqUrl.origin, body);
    }

    // chapter
    const [metaRes, atHome] = await Promise.all([
      fetchMangaDexJson(`/chapter/${encodeURIComponent(parsed.id)}?includes[]=manga`).catch(() => null),
      fetchMangaDexJson(`/at-home/server/${encodeURIComponent(parsed.id)}`)
    ]);
    const useSaver = Boolean(atHome?.chapter?.dataSaver?.length);
    const files = useSaver ? atHome.chapter.dataSaver : (atHome?.chapter?.data || []);
    if (!files.length) return blockedBrowseHtml(targetUrl, 404, 'http');

    const attrs = metaRes?.data?.attributes || {};
    const mangaRel = (metaRes?.data?.relationships || []).find((r) => r.type === 'manga');
    const mangaId = mangaRel?.id || '';
    const seriesTitle = mdPickLocalized(mangaRel?.attributes?.title, 'MangaDex');
    const chLabel = attrs.chapter ? `ตอนที่ ${attrs.chapter}` : 'ตอนพิเศษ';
    const chTitle = attrs.title ? ` — ${attrs.title}` : '';
    const lang = attrs.translatedLanguage || '';

    let prevUrl = '';
    let nextUrl = '';
    let selectOpts = '';
    if (mangaId) {
      try {
        const fParams = new URLSearchParams({ limit: '96', 'order[chapter]': 'asc', includeExternalUrl: '0' });
        if (lang) fParams.append('translatedLanguage[]', lang);
        const feed = await fetchMangaDexJson(`/manga/${encodeURIComponent(mangaId)}/feed?${fParams.toString()}`);
        const list = Array.isArray(feed?.data) ? feed.data : [];
        const idx = list.findIndex((c) => c.id === parsed.id);
        if (idx > 0) prevUrl = `https://mangadex.org/chapter/${encodeURIComponent(list[idx - 1].id)}`;
        if (idx >= 0 && idx < list.length - 1) nextUrl = `https://mangadex.org/chapter/${encodeURIComponent(list[idx + 1].id)}`;
        selectOpts = list.map((c) => {
          const ca = c.attributes || {};
          const lbl = [ca.chapter ? `ตอนที่ ${ca.chapter}` : 'ตอนพิเศษ', ca.title].filter(Boolean).join(' — ');
          const href = `https://mangadex.org/chapter/${encodeURIComponent(c.id)}`;
          return `<option value="${escapeHtmlAttr(href)}"${c.id === parsed.id ? ' selected' : ''}>${escapeHtmlText(lbl)}</option>`;
        }).join('');
      } catch {}
    }

    const qualityFolder = useSaver ? 'data-saver' : 'data';
    const base = String(atHome.baseUrl || '').replace(/\/+$/, '');
    const hash = atHome.chapter.hash;
    const imgsHtml = files.map((file, idx) => {
      const src = `${base}/${qualityFolder}/${hash}/${file}`;
      return `<img src="${escapeHtmlAttr(src)}" alt="หน้า ${idx + 1}" loading="${idx < 3 ? 'eager' : 'lazy'}" referrerpolicy="no-referrer">`;
    }).join('\n');

    const titleHref = mangaId ? `https://mangadex.org/title/${encodeURIComponent(mangaId)}` : 'https://mangadex.org/';
    const chapterHref = `https://mangadex.org/chapter/${encodeURIComponent(parsed.id)}`;
    const body = `<div class="md-ch-bar">` +
      `<div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">` +
        `<a class="md-pill" href="${escapeHtmlAttr(titleHref)}">← ${escapeHtmlText(seriesTitle)}</a>` +
        `<span style="font-size:13px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtmlText(chLabel + chTitle)}</span>` +
      `</div>` +
      `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">` +
        (selectOpts ? `<select id="chapter" class="md-ch-select" aria-label="เลือกตอน">${selectOpts}</select>` : '') +
        (prevUrl ? `<a class="md-pill" href="${escapeHtmlAttr(prevUrl)}">← ตอนก่อน</a>` : '') +
        (nextUrl ? `<a class="md-pill" href="${escapeHtmlAttr(nextUrl)}">ตอนถัดไป →</a>` : '') +
      `</div></div>` +
      `<div class="reading-content">${imgsHtml}</div>`;
    return mdHtmlResponse(`${seriesTitle} - ${chLabel}${chTitle} — MangaDex`, chapterHref, reqUrl.origin, body);
  } catch (err) {
    return blockedBrowseHtml(targetUrl, err?.status || 502, 'network');
  }
}

function buildBrowseBridgeScript(pageUrl, workerOrigin) {
  const pJson = JSON.stringify(String(pageUrl || ''));
  const wJson = JSON.stringify(String(workerOrigin || ''));
  const blockJson = JSON.stringify(BLOCKED_KEYWORDS);
  return `<script data-mangax-bridge="1">(function(){` +
    `if(window.__MANGAX_BRIDGE__)return;window.__MANGAX_BRIDGE__=true;window.__MANGAX_SEG_BRIDGE__=true;` +
    `function _mkStore(){var m=new Map();return{get length(){return m.size;},getItem:function(k){k=String(k);return m.has(k)?m.get(k):null;},setItem:function(k,v){m.set(String(k),String(v));},removeItem:function(k){m.delete(String(k));},clear:function(){m.clear();},key:function(i){var a=Array.from(m.keys());return i>=0&&i<a.length?a[i]:null;}};}` +
    `['localStorage','sessionStorage'].forEach(function(name){try{void window[name];}catch(_e){try{Object.defineProperty(window,name,{value:_mkStore(),configurable:true});}catch(_e2){}}});` +
    `try{void document.cookie;}catch(_e){var _ck='';try{Object.defineProperty(document,'cookie',{get:function(){return _ck;},set:function(v){var nv=String(v||'').split(';')[0];var eq=nv.indexOf('=');if(eq>0){var k=nv.slice(0,eq).trim();var parts=_ck?_ck.split(/;\\s*/).filter(function(p){return p&&p.split('=')[0]!==k;}):[];parts.push(nv.trim());_ck=parts.join('; ');}},configurable:true});}catch(_e2){}}` +
    `try{if(window.history){['pushState','replaceState'].forEach(function(fn){var orig=history[fn];if(typeof orig==='function'){history[fn]=function(){try{return orig.apply(history,arguments);}catch(_e){}};}});}}catch(_e){}` +
    `var PAGE_URL=${pJson},WORKER_ORIGIN=${wJson},BLOCK=${blockJson};` +
    `var AD_HOST_RE=/(?:^|\\.)(?:juicyads\\.com|jads\\.co|massive-hall\\.com|popads\\.net|popcash\\.net|exoclick\\.com|exosrv\\.com|magsrv\\.com|realsrv\\.com|hilltopads\\.net|propellerads\\.com|monetag\\.com|adsterra\\.com|highperformanceformat\\.com|profitablegate\\w*\\.com|clickadu\\.com|adcash\\.com|trafficjunky\\.net|onclkds\\.com|pushame\\.com|cougr\\.com|doubleclick\\.net|googlesyndication\\.com|chaturbate\\.com|stripchat\\.com|jerkmate\\.com|bongacams\\.com|livejasmin\\.com)$/i;` +
    `function hostBase(raw){try{return new URL(raw,PAGE_URL).hostname.replace(/^www\\./,'').toLowerCase();}catch(_e){return '';}}` +
    `function sameSiteHost(a,b){var ha=hostBase(a),hb=hostBase(b);if(!ha||!hb)return false;return ha===hb||ha.endsWith('.'+hb)||hb.endsWith('.'+ha);}` +
    `function isAdUrl(u){try{var pu=new URL(String(u||''),PAGE_URL);var h=pu.hostname.toLowerCase();if(AD_HOST_RE.test(h))return true;if(/\\/(?:popunder|adshow\\.php|jp\\.php)\\b/i.test(pu.pathname))return true;}catch(_e){}return false;}` +
    `var pickMode=false,applyingTx=false,showTranslated=true,txTextEntries=[],txImgMap={};` +
    `var st=document.createElement('style');` +
    `st.textContent='html.__mangax_pick_mode__ img{cursor:crosshair!important;outline:2px dashed rgba(255,79,216,.85)!important;outline-offset:2px!important;}html.__mangax_pick_mode__ img:hover{outline:3px solid #2ef2ff!important;}.mx-tx-stack{line-height:0;font-size:0;box-sizing:border-box;overflow:hidden;}.mx-tx-seg{display:block!important;width:100%!important;height:auto!important;max-width:none!important;margin:0!important;padding:0!important;border:0!important;vertical-align:top!important;}';` +
    `(document.head||document.documentElement).appendChild(st);` +
    `function unwrap(u){try{var s=String(u||'');if(s.indexOf('/image?')>=0){var pu=new URL(s,WORKER_ORIGIN);var o=pu.searchParams.get('url');if(o)return o;}return s;}catch(_e){return String(u||'');}}` +
    `function isBlockedUrl(u){var lo=String(u||'').toLowerCase();if(!/^https?:\\/\\//.test(lo))return true;for(var i=0;i<BLOCK.length;i++){if(lo.indexOf(BLOCK[i])>=0)return true;}return false;}` +
    `function validImg(u,im){if(isBlockedUrl(u))return false;var lo=String(u||'').toLowerCase();if(/\\.(jpg|jpeg|png|webp|avif)(\\?.*)?$/i.test(lo)||/[?&](format|type)=(webp|jpg|jpeg|png)/i.test(lo))return true;if(im&&im.complete&&im.naturalWidth>=180&&im.naturalHeight>=180)return true;return false;}` +
    `function bestSrcset(ss){if(!ss)return '';var best='',score=-1;String(ss).split(',').forEach(function(pt){var tk=pt.trim().split(/\\s+/);if(!tk[0])return;var sc=1,d=tk[1]||'';if(/^\\d+w$/i.test(d))sc=parseInt(d,10);else if(/^\\d+(?:\\.\\d+)?x$/i.test(d))sc=parseFloat(d)*1000;if(sc>score){score=sc;best=tk[0];}});return best;}` +
    `function getImgRaw(im){if(!im)return '';if(im.dataset&&im.dataset.mxOrigUrl)return im.dataset.mxOrigUrl;var at=['data-url','data-src','data-lazy-src','data-lazy','data-original-src','data-original','data-full-url','data-image','data-img','data-echo','data-page-src','data-actualsrc','data-cfsrc','src'];for(var i=0;i<at.length;i++){var v=im.getAttribute(at[i]);if(v&&v.indexOf('data:')!==0&&v.indexOf('blob:')!==0&&!/(?:blank\\.gif|spacer|placeholder|loading)/i.test(v))return v;}var ss=im.getAttribute('data-srcset')||im.getAttribute('srcset');if(ss){var b=bestSrcset(ss);if(b)return b;}var cs=im.currentSrc||'';return cs.indexOf('blob:')===0?'':cs;}` +
    `function imgNormOrig(im){if(!im)return '';if(im.dataset&&im.dataset.mxOrigUrl)return im.dataset.mxOrigUrl;var r=getImgRaw(im);if(!r||String(r).indexOf('data:')===0||String(r).indexOf('blob:')===0)return '';var u=unwrap(r);try{return new URL(u,PAGE_URL).href;}catch(_e){return '';}}` +
    `function getPageNorm(){try{var u=new URL(PAGE_URL);u.hash='';return u.href;}catch(_e){return PAGE_URL;}}` +
    `function normHref(rh){var r=String(rh||'').trim();if(!r||r.charAt(0)==='#'||/^(?:javascript|mailto|tel|data):/i.test(r))return '';try{var u=new URL(r,PAGE_URL);if(u.protocol!=='http:'&&u.protocol!=='https:')return '';u.hash='';if(u.href===getPageNorm())return '';return u.href;}catch(_e){return '';}}` +
    `var NEXT_LB=/(?:다음\\s*화|다음\\s*페이지|다음|다음장|next\\s*(?:chapter|ch\\.?|ep\\.?|episode|page|image|img|photo|pic|slide)|siguiente(?:\\s*(?:cap[ií]tulo|p[aá]gina|imagen|episodio))?|cap[ií]tulo\\s*siguiente|pr[oó]ximo(?:\\s*cap[ií]tulo)?|^\\s*(?:next|siguiente|ต่อไป|ถัดไป|หน้าถัดไป|รูปถัดไป|ภาพถัดไป|ตอนถัดไป|次へ|次のページ|次の画像|下一页|下一頁|下一张|下一張|›|»|>|→|▶)\\s*$|(?:หน้าถัดไป|รูปถัดไป|ภาพถัดไป|ตอนถัดไป|ถัดไป|次へ|下一页|下一頁|下一张))/i;` +
    `var PREV_LB=/(?:이전\\s*화|이전\\s*페이지|이전|prev(?:ious)?\\s*(?:chapter|ch\\.?|ep\\.?|episode|page|image|img|photo|pic|slide)|anterior(?:\\s*(?:cap[ií]tulo|p[aá]gina|imagen|episodio))?|cap[ií]tulo\\s*anterior|^\\s*(?:prev(?:ious)?|anterior|ก่อนหน้า|หน้าก่อน|รูปก่อนหน้า|ภาพก่อนหน้า|ตอนก่อนหน้า|前へ|前のページ|上一页|上一頁|上一张|上一張|‹|«|<|←|◀)\\s*$|(?:หน้าก่อน|รูปก่อนหน้า|ภาพก่อนหน้า|ตอนก่อนหน้า|ก่อนหน้า|前へ|上一页|上一頁|上一张))/i;` +
    `var NEXT_CLS=/(?:\\b(?:next|next[-_]?page|next[-_]?img|next[-_]?btn|btn[-_]?next|page[-_]?next|img[-_]?next|nav[-_]?next|go[-_]?next|arrow[-_]?right|pagination[-_]?next)\\b|(?:next)(?:page|img|image|photo|slide|btn|button|chapter)|btn[-_]?next)/i;` +
    `var PREV_CLS=/(?:\\b(?:prev|previous|prev[-_]?page|prev[-_]?img|prev[-_]?btn|btn[-_]?prev|page[-_]?prev|img[-_]?prev|nav[-_]?prev|go[-_]?prev|arrow[-_]?left|pagination[-_]?prev)\\b|(?:prev|previous)(?:page|img|image|photo|slide|btn|button|chapter)|btn[-_]?prev)/i;` +
    `function collectImages(){` +
    `var imgs=[],seen={};` +
    `function add(raw,im){if(!raw||String(raw).indexOf('data:')===0||String(raw).indexOf('blob:')===0)return false;var u=unwrap(raw);try{u=new URL(u,PAGE_URL).href;}catch(_e){return false;}if(validImg(u,im)){if(!seen[u]){seen[u]=1;imgs.push(u);}return true;}return false;}` +
    `var scopes=document.querySelectorAll('[data-reader-page],.reader-page-frame,#_imageList,.reading-content,#readerarea,.chapter-content,.container-chapter-reader,.viewer-cnt #all,.rd-main #all,.viewer-img,.view_img,#toon_content_imgs,.board-view-img,#image-container,.image-container,#main-image,.comic-page,.gallery-image');` +
    `var hasReaderScopes=scopes.length>0;` +
    `if(hasReaderScopes){scopes.forEach(function(sc){sc.querySelectorAll('img').forEach(function(im){if(im.dataset&&im.dataset.mxGenerated==='1')return;if(im.closest&&im.closest('.rd-sb,.rd-scan,.rd-sb-av,.rd-end,.rd-side'))return;if(im.complete&&im.naturalWidth>0&&im.naturalWidth<180)return;if(im.dataset&&im.dataset.mxOrigUrl&&add(im.dataset.mxOrigUrl,im))return;var at=['data-url','data-src','data-lazy-src','data-lazy','data-original-src','data-original','data-full-url','data-image','data-img','data-echo','data-page-src','data-actualsrc','data-cfsrc','src'];for(var i=0;i<at.length;i++){var v=im.getAttribute(at[i]);if(v&&add(v,im))return;}var ss=im.getAttribute('data-srcset')||im.getAttribute('srcset');if(ss)add(bestSrcset(ss),im);});});}` +
    `if(!imgs.length){document.querySelectorAll('img').forEach(function(im){if(im.dataset&&im.dataset.mxGenerated==='1')return;if(im.closest&&im.closest('header,footer,nav,aside,.sidebar,.ad,.ads,.recommend,.related,.comment,.comments'))return;if(im.complete&&im.naturalWidth>0&&(im.naturalWidth<180||im.naturalHeight<140))return;var r=getImgRaw(im);if(r)add(r,im);});}` +
    `return {imgs:imgs,hasReaderScopes:hasReaderScopes};}` +
    `function findNavLinks(imgs){` +
    `var nextU='',prevU='';` +
    `var lnkNext=document.querySelector('link[rel~="next"][href]');if(lnkNext)nextU=normHref(lnkNext.getAttribute('href'));` +
    `var lnkPrev=document.querySelector('link[rel~="prev"][href],link[rel~="previous"][href]');if(lnkPrev)prevU=normHref(lnkPrev.getAttribute('href'));` +
    `var pageHost='';try{pageHost=new URL(PAGE_URL).hostname.replace(/^www\\./,'').toLowerCase();}catch(_e){}` +
    `var anchors=[].slice.call(document.querySelectorAll('a[href]'));` +
    `if(!nextU&&imgs.length===1){` +
    `for(var i=0;i<anchors.length;i++){var a=anchors[i];if(!a.querySelector('img'))continue;var ah=normHref(a.getAttribute('href'));if(!ah)continue;try{var au=new URL(ah);if(pageHost&&au.hostname.replace(/^www\\./,'').toLowerCase()!==pageHost)continue;if(au.pathname==='/'&&!au.search)continue;var al=(a.textContent||'')+' '+(a.getAttribute('title')||'')+' '+au.pathname;if(/\\b(?:back|home|index|gallery|list|menu|return|parent)\\b/i.test(al))continue;nextU=ah;break;}catch(_e){}}}` +
    `var anchorSet={};anchors.forEach(function(a){` +
    `var ah=normHref(a.getAttribute('href'));if(!ah)return;anchorSet[ah]=1;` +
    `var cls=(a.className||'')+' '+(a.id||'');if(/\\b(?:disabled|inactive|is-disabled)\\b/i.test(cls)||a.getAttribute('aria-disabled')==='true')return;` +
    `var lb=((a.textContent||'')+' '+(a.getAttribute('title')||'')+' '+(a.getAttribute('aria-label')||'')).replace(/\\s+/g,' ').trim();` +
    `var rl=(a.getAttribute('rel')||'').toLowerCase();` +
    `if(!nextU&&(/\\bnext\\b/.test(rl)||NEXT_LB.test(lb)||NEXT_CLS.test(cls)))nextU=ah;` +
    `else if(!prevU&&(/\\bprev(?:ious)?\\b/.test(rl)||PREV_LB.test(lb)||PREV_CLS.test(cls)))prevU=ah;` +
    `});` +
    `if(!nextU||!prevU){try{var pu=new URL(getPageNorm());var pKeys=['page','p','pg','img','photo','idx','num','pic','i'];var cN=[],cP=[];` +
    `function pad(n,raw){var s=String(n);while(raw.length>s.length&&raw.charAt(0)==='0')s='0'+s;return s;}` +
    `pKeys.forEach(function(k){var v=pu.searchParams.get(k);if(v&&/^\\d{1,5}$/.test(v)){var n=parseInt(v,10);var u1=new URL(pu.href);u1.searchParams.set(k,pad(n+1,v));cN.push(u1.href);if(n>1){var u2=new URL(pu.href);u2.searchParams.set(k,pad(n-1,v));cP.push(u2.href);}}});` +
    `var pm=pu.pathname.match(/^(.*?)(\\d+)(\\/?(?:\\.html?)?)$/i);if(pm){var pr=pm[1],ns=pm[2],sf=pm[3],n=parseInt(ns,10);if(pr.slice(-1)==='/'||/[-_=]$/.test(pr)||pr===''){var u1=new URL(pu.href);u1.pathname=pr+pad(n+1,ns)+sf;cN.push(u1.href);if(n>1){var u2=new URL(pu.href);u2.pathname=pr+pad(n-1,ns)+sf;cP.push(u2.href);}}}` +
    `if(!nextU){for(var i=0;i<cN.length;i++){if(anchorSet[cN[i]]){nextU=cN[i];break;}}}` +
    `if(!prevU){for(var i=0;i<cP.length;i++){if(anchorSet[cP[i]]){prevU=cP[i];break;}}}` +
    `}catch(_e){}}` +
    `if(!nextU||!prevU){var sels=document.querySelectorAll('select');for(var si=0;si<sels.length;si++){var opts=[],selIdx=-1;var olist=sels[si].querySelectorAll('option');for(var oi=0;oi<olist.length;oi++){var ov=olist[oi].value||'';if(/^(?:https?:\\/\\/|\\/)/i.test(ov)){var on=normHref(ov);if(on){if(olist[oi].selected)selIdx=opts.length;opts.push(on);}}}if(selIdx>=0){if(!nextU&&selIdx+1<opts.length)nextU=opts[selIdx+1];if(!prevU&&selIdx-1>=0)prevU=opts[selIdx-1];break;}}}` +
    `return {nextU:nextU,prevU:prevU};}` +
    `function findJsControl(dir){` +
    `var list=document.querySelectorAll('button,[role="button"],a[href="#"],a[href^="javascript:"],a:not([href])');` +
    `var lbRe=dir>=0?NEXT_LB:PREV_LB,clRe=dir>=0?NEXT_CLS:PREV_CLS;` +
    `var docRendered=Boolean(document.body&&(document.body.getBoundingClientRect().width>0||document.body.getBoundingClientRect().height>0));` +
    `for(var i=0;i<list.length;i++){var el=list[i];if(el.disabled||el.hidden||el.getAttribute('aria-disabled')==='true'||el.getAttribute('aria-hidden')==='true')continue;` +
    `var cls=(el.className||'')+' '+(el.id||'');if(/\\b(?:disabled|inactive|is-disabled)\\b/i.test(cls))continue;` +
    `var hid=false;try{for(var cur=el;cur&&cur.nodeType===1;cur=cur.parentElement){var cs=window.getComputedStyle(cur);if(cs&&(cs.display==='none'||cs.visibility==='hidden')){hid=true;break;}}}catch(_e){}if(hid)continue;` +
    `if(docRendered){var r=el.getBoundingClientRect();if(r.width<=0&&r.height<=0)continue;}` +
    `var lb=((el.textContent||'')+' '+(el.getAttribute('title')||'')+' '+(el.getAttribute('aria-label')||'')).replace(/\\s+/g,' ').trim();` +
    `if(lbRe.test(lb)||clRe.test(cls))return el;}return null;}` +
    `function getPageLang(){return (document.documentElement.getAttribute('lang')||'').trim().toLowerCase();}` +
    `function collect(){` +
    `var col=collectImages();var imgs=col.imgs;var hasReaderScopes=col.hasReaderScopes;` +
    `var isChapterUrl=/(?:\\/(?:chapters?|ep|episode|read|viewer|view|cap[ií]tulo)\\/|\\/(?:serie|series|manga|manhwa|manhua|comic|webtoon|obra)\\/[^/]+\\/\\d+(?:\\.\\d+)?(?:\\/\\d+)?\\/?$|(?:^|[\\/?&#_-])(?:chapter|chap|cap|cap[ií]tulo|ep|episode|ch|wr_id)[-_\\.\\/=]?\\d+|episode_no=\\d+)/i.test(PAGE_URL);` +
    `var isChapterPage=Boolean((hasReaderScopes||isChapterUrl)&&imgs.length>=2);` +
    `var nav=findNavLinks(imgs);` +
    `var jsNext=Boolean(findJsControl(1)),jsPrev=Boolean(findJsControl(-1));` +
    `window.parent.postMessage({type:'mangax:pageinfo',url:PAGE_URL,title:document.title||'',pageLang:getPageLang(),isChapterPage:isChapterPage,isSingleImagePage:imgs.length===1,images:imgs,imageCount:imgs.length,nextPageUrl:nav.nextU,prevPageUrl:nav.prevU,nextChapterUrl:nav.nextU,prevChapterUrl:nav.prevU,hasJsNextControl:jsNext,hasJsPrevControl:jsPrev},'*');` +
    `}` +
    `function collectForTranslate(){` +
    `var rawImgs=collectImages().imgs;` +
    `var elMap={};document.querySelectorAll('img').forEach(function(im){if(im.dataset&&im.dataset.mxGenerated==='1')return;var u=imgNormOrig(im);if(u&&!elMap[u])elMap[u]=im;});` +
    `var ranked=[];` +
    `for(var idx=0;idx<rawImgs.length;idx++){var u=rawImgs[idx],im=elMap[u],prio=0,topV=1e9+idx;` +
    `if(im){var r=im.getBoundingClientRect();if(r.width>0&&r.height>0&&r.width<90&&r.height<90)continue;` +
    `if(r.width===0&&r.height===0&&r.top===0&&r.bottom===0){prio=0;topV=1e8+idx;}else if(r.bottom>=0){prio=0;topV=r.top;}else{prio=1;topV=r.top;}}` +
    `ranked.push({u:u,prio:prio,topV:topV,idx:idx});}` +
    `ranked.sort(function(a,b){return a.prio!==b.prio?a.prio-b.prio:(a.topV!==b.topV?a.topV-b.topV:a.idx-b.idx);});` +
    `var orderedImgs=ranked.map(function(x){return x.u;});` +
    `txTextEntries=[];var dedupTexts=[],dedupMap={};` +
    `if(document.body){var skipTag=/^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE|CODE|PRE|TEXTAREA|INPUT|SELECT|OPTION|SVG|CANVAS|IFRAME)$/i;` +
    `var walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT,null);var node;` +
    `while((node=walker.nextNode())){` +
    `var pe=node.parentElement;if(!pe||skipTag.test(pe.tagName))continue;` +
    `if(pe.closest&&(pe.closest('script,style,noscript,template,code,pre,textarea,svg,canvas,iframe,[aria-hidden="true"]')||pe.isContentEditable))continue;` +
    `var cs=null;try{cs=window.getComputedStyle(pe);}catch(_e){}` +
    `if(cs&&(cs.display==='none'||cs.visibility==='hidden'))continue;` +
    `var pr=pe.getBoundingClientRect();if(pr.width<=0&&pr.height<=0)continue;` +
    `var orig=node.nodeValue||'';if(!orig)continue;` +
    `var m=orig.match(/^([\\s\\u00A0]*)([\\s\\S]*?)([\\s\\u00A0]*)$/);` +
    `var lead=m?m[1]:'',core=m?m[2]:orig.trim(),tail=m?m[3]:'';` +
    `if(!core||core.length<2||core.length>600)continue;` +
    `if(!/[A-Za-z\\u00C0-\\u024F\\u0400-\\u04FF\\u0E00-\\u0E7F\\u3040-\\u30FF\\u4E00-\\u9FFF\\uAC00-\\uD7AF]/.test(core))continue;` +
    `var thM=core.match(/[\\u0E00-\\u0E7F]/g),nonWs=core.replace(/\\s+/g,'').length;` +
    `if(thM&&nonWs&&thM.length/nonWs>=0.5)continue;` +
    `var eid=txTextEntries.length;txTextEntries.push({node:node,orig:orig,lead:lead,tail:tail,translated:null});` +
    `if(dedupMap[core]){dedupMap[core].ids.push(eid);}else if(dedupTexts.length<600){var it={ids:[eid],text:core};dedupMap[core]=it;dedupTexts.push(it);}` +
    `}}` +
    `return {images:orderedImgs,texts:dedupTexts,lang:getPageLang(),supportsSegments:true};}` +
    `function applyTextsBatch(items){` +
    `applyingTx=true;try{var arr=Array.isArray(items)?items:[];` +
    `for(var i=0;i<arr.length;i++){var it=arr[i];if(!it||!Array.isArray(it.ids)||typeof it.translated!=='string'||!it.translated)continue;` +
    `for(var j=0;j<it.ids.length;j++){var en=txTextEntries[it.ids[j]];if(!en||!en.node)continue;en.translated=it.translated;` +
    `if(showTranslated)en.node.nodeValue=en.lead+it.translated+en.tail;}}` +
    `}finally{applyingTx=false;}}` +
    `var _mxLazyAttrs=['data-src','data-lazy-src','data-lazy','data-original-src','data-original','data-full-url','data-image','data-img','data-echo','data-actualsrc'];` +
    `function _mxClearStack(im){if(im._mxStack){if(im._mxStack.parentNode)im._mxStack.parentNode.removeChild(im._mxStack);im._mxStack=null;}}` +
    `function _mxRestoreDisplay(im){if(im.dataset.mxOrigDisplay)im.style.display=im.dataset.mxOrigDisplay;else im.style.removeProperty('display');}` +
    `function _mxSaveOrigMeta(im,targetU){if(!im.dataset.mxOrigUrl){im.dataset.mxOrigUrl=targetU;im.dataset.mxOrigSrc=im.getAttribute('src')||'';im.dataset.mxOrigDisplay=im.style.display||'';` +
    `var lm={};for(var li=0;li<_mxLazyAttrs.length;li++){var la=_mxLazyAttrs[li];if(im.hasAttribute(la))lm[la]=im.getAttribute(la)||'';}im.dataset.mxOrigLazy=JSON.stringify(lm);` +
    `if(im.hasAttribute('srcset'))im.dataset.mxOrigSrcset=im.getAttribute('srcset')||'';` +
    `if(im.hasAttribute('data-srcset'))im.dataset.mxOrigDataSrcset=im.getAttribute('data-srcset')||'';` +
    `if(im.classList&&im.classList.contains('lazy-smart'))im.dataset.mxHadLazySmart='1';}}` +
    `function setImgToTranslated(im,blobUrl){` +
    `_mxClearStack(im);_mxRestoreDisplay(im);` +
    `im.setAttribute('src',blobUrl);` +
    `for(var li=0;li<_mxLazyAttrs.length;li++){var la=_mxLazyAttrs[li];if(im.hasAttribute(la))im.setAttribute(la,blobUrl);}` +
    `if(im.hasAttribute('srcset'))im.removeAttribute('srcset');` +
    `if(im.hasAttribute('data-srcset'))im.removeAttribute('data-srcset');` +
    `if(im.classList)im.classList.remove('lazy-smart');` +
    `im.dataset.mxTranslated='1';}` +
    `function setImgToOrig(im){` +
    `if(im._mxStack)im._mxStack.style.display='none';_mxRestoreDisplay(im);` +
    `if(typeof im.dataset.mxOrigSrc==='string'){if(im.dataset.mxOrigSrc)im.setAttribute('src',im.dataset.mxOrigSrc);else im.removeAttribute('src');}` +
    `if(im.dataset.mxOrigLazy){try{var lm=JSON.parse(im.dataset.mxOrigLazy);for(var lk in lm){im.setAttribute(lk,lm[lk]);}}catch(_e){}}` +
    `if(typeof im.dataset.mxOrigSrcset==='string')im.setAttribute('srcset',im.dataset.mxOrigSrcset);` +
    `if(typeof im.dataset.mxOrigDataSrcset==='string')im.setAttribute('data-srcset',im.dataset.mxOrigDataSrcset);` +
    `if(im.dataset.mxHadLazySmart==='1'&&im.classList)im.classList.add('lazy-smart');` +
    `im.dataset.mxTranslated='0';}` +
    `function _mxRevokeEntry(entry){if(!entry)return;if(entry.blobUrl){try{URL.revokeObjectURL(entry.blobUrl);}catch(_e){}}if(entry.segUrls){entry.segUrls.forEach(function(u){try{URL.revokeObjectURL(u);}catch(_e){}});}}` +
    `function _mxMountStack(im,targetU,segments,segUrls,natW,natH){` +
    `_mxClearStack(im);var cs=null;try{cs=window.getComputedStyle(im);}catch(_e){}` +
    `var disp=(cs&&(cs.display==='inline'||cs.display==='inline-block'))?'inline-block':'block';` +
    `var stack=document.createElement('span');stack.className='mx-tx-stack';stack.dataset.mxOrigUrl=targetU;stack.dataset.mxDisplay=disp;` +
    `stack.style.width='100%';if(cs){stack.style.marginLeft=cs.marginLeft;stack.style.marginRight=cs.marginRight;}` +
    `if(cs&&cs.maxWidth&&cs.maxWidth!=='none')stack.style.maxWidth=cs.maxWidth;else if(natW)stack.style.maxWidth=natW+'px';` +
    `if(natW&&natH)stack.style.aspectRatio=natW+' / '+natH;` +
    `for(var si=0;si<segments.length;si++){var seg=segments[si];var simg=document.createElement('img');simg.className='mx-tx-seg';simg.dataset.mxGenerated='1';simg.src=segUrls[si];` +
    `if(seg.width)simg.width=seg.width;if(seg.height)simg.height=seg.height;simg.alt=im.alt||'';stack.appendChild(simg);}` +
    `if(im.parentNode)im.parentNode.insertBefore(stack,im.nextSibling);im._mxStack=stack;` +
    `if(showTranslated){im.style.setProperty('display','none','important');stack.style.display=disp;im.dataset.mxTranslated='1';}else{stack.style.display='none';im.dataset.mxTranslated='0';}}` +
    `function applyTranslatedImage(targetU,buffer,mime,segments,natW,natH){` +
    `if(!targetU||(!buffer&&(!Array.isArray(segments)||!segments.length)))return;applyingTx=true;try{` +
    `_mxRevokeEntry(txImgMap[targetU]);` +
    `if(Array.isArray(segments)&&segments.length>1){` +
    `var segUrls=segments.map(function(s){return URL.createObjectURL(new Blob([s.buffer],{type:s.mimeType||'image/jpeg'}));});` +
    `txImgMap[targetU]={segUrls:segUrls,segments:segments,natW:natW||0,natH:natH||0};` +
    `document.querySelectorAll('img').forEach(function(im){if(im.dataset&&im.dataset.mxGenerated==='1')return;if(imgNormOrig(im)!==targetU)return;` +
    `_mxSaveOrigMeta(im,targetU);_mxMountStack(im,targetU,segments,segUrls,natW,natH);});` +
    `}else{` +
    `var buf=buffer||(segments&&segments[0]&&segments[0].buffer);var mType=mime||(segments&&segments[0]&&segments[0].mimeType)||'image/jpeg';` +
    `var blobUrl=URL.createObjectURL(new Blob([buf],{type:mType}));` +
    `txImgMap[targetU]={blobUrl:blobUrl};` +
    `document.querySelectorAll('img').forEach(function(im){if(im.dataset&&im.dataset.mxGenerated==='1')return;if(imgNormOrig(im)!==targetU)return;` +
    `_mxSaveOrigMeta(im,targetU);if(showTranslated)setImgToTranslated(im,blobUrl);else{_mxClearStack(im);_mxRestoreDisplay(im);}});` +
    `}}finally{applyingTx=false;}}` +
    `function setTranslateView(nextShow){` +
    `showTranslated=Boolean(nextShow);applyingTx=true;try{` +
    `for(var i=0;i<txTextEntries.length;i++){var en=txTextEntries[i];if(!en||!en.node||en.translated===null)continue;` +
    `en.node.nodeValue=showTranslated?(en.lead+en.translated+en.tail):en.orig;}` +
    `document.querySelectorAll('img').forEach(function(im){if(im.dataset&&im.dataset.mxGenerated==='1')return;var origU=im.dataset&&im.dataset.mxOrigUrl;if(!origU)return;` +
    `var ent=txImgMap[origU];` +
    `if(showTranslated&&ent&&ent.segUrls&&im._mxStack){im.style.setProperty('display','none','important');im._mxStack.style.display=im._mxStack.dataset.mxDisplay||'block';im.dataset.mxTranslated='1';}` +
    `else if(showTranslated&&ent&&ent.blobUrl)setImgToTranslated(im,ent.blobUrl);` +
    `else setImgToOrig(im);});` +
    `}finally{applyingTx=false;}}` +
    `document.addEventListener('click',function(e){` +
    `if(pickMode){` +
    `var im=e.target&&e.target.tagName==='IMG'?e.target:(e.target&&e.target.closest?e.target.closest('img'):null);` +
    `if(!im&&document.elementsFromPoint){var els=document.elementsFromPoint(e.clientX,e.clientY);for(var k=0;k<els.length;k++){if(els[k].tagName==='IMG'){im=els[k];break;}}}` +
    `if(im&&((im.naturalWidth||im.width||0)>=100||(im.naturalHeight||im.height||0)>=100)){` +
    `e.preventDefault();e.stopPropagation();` +
    `var stackEl=im.dataset&&im.dataset.mxGenerated==='1'&&im.closest?im.closest('.mx-tx-stack'):null;` +
    `var raw=stackEl&&stackEl.dataset&&stackEl.dataset.mxOrigUrl?stackEl.dataset.mxOrigUrl:getImgRaw(im);var picked=unwrap(raw);try{picked=new URL(picked,PAGE_URL).href;}catch(_e){}` +
    `var col=collectImages();var imgs=col.imgs.slice();` +
    `if(picked&&!isBlockedUrl(picked)&&imgs.indexOf(picked)<0)imgs.unshift(picked);` +
    `var idx=Math.max(0,imgs.indexOf(picked));` +
    `var nav=findNavLinks(imgs);var wrapA=im.closest?im.closest('a[href]'):null;` +
    `var wrapNext=wrapA?normHref(wrapA.getAttribute('href')):'';` +
    `pickMode=false;document.documentElement.classList.remove('__mangax_pick_mode__');` +
    `window.parent.postMessage({type:'mangax:imagePicked',imageUrl:picked||imgs[0]||'',imageIndex:idx,images:imgs,url:PAGE_URL,title:document.title||'',nextPageUrl:nav.nextU||wrapNext,prevPageUrl:nav.prevU,hasJsNextControl:Boolean(findJsControl(1)),hasJsPrevControl:Boolean(findJsControl(-1))},'*');` +
    `return;}}` +
    `var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a)return;` +
    `var raw=(a.getAttribute('href')||'').trim();` +
    `if(!raw||raw.charAt(0)==='#'||/^(?:javascript|mailto|tel):/i.test(raw))return;` +
    `var abs='';try{abs=new URL(raw,PAGE_URL).href;}catch(_e){return;}` +
    `if(isAdUrl(abs)||(!e.isTrusted&&!sameSiteHost(abs,PAGE_URL))){e.preventDefault();e.stopPropagation();return;}` +
    `e.preventDefault();e.stopPropagation();` +
    `var nt=a.target==='_blank'||e.metaKey||e.ctrlKey||e.shiftKey;` +
    `window.parent.postMessage({type:'mangax:navigate',url:abs,newTab:Boolean(nt)},'*');` +
    `},true);` +
    `document.addEventListener('submit',function(e){` +
    `var f=e.target;if(!f||!f.tagName||f.tagName.toUpperCase()!=='FORM')return;` +
    `if((f.getAttribute('method')||'GET').toUpperCase()!=='GET')return;` +
    `e.preventDefault();e.stopPropagation();` +
    `try{var u=new URL(f.getAttribute('action')||PAGE_URL,PAGE_URL);var fd=new FormData(f);` +
    `fd.forEach(function(v,k){if(typeof v==='string')u.searchParams.set(k,v);});` +
    `window.parent.postMessage({type:'mangax:navigate',url:u.href,newTab:false},'*');}catch(_e){}` +
    `},true);` +
    `window.open=function(url){if(url){try{var abs=new URL(String(url),PAGE_URL).href;if(/^https?:\\/\\//i.test(abs)&&!isAdUrl(abs)&&sameSiteHost(abs,PAGE_URL)){window.parent.postMessage({type:'mangax:navigate',url:abs,newTab:true},'*');}}catch(_e){}}return null;};` +
    `var deb=null;function sched(){clearTimeout(deb);deb=setTimeout(collect,400);}` +
    `function startObs(){try{var obs=new MutationObserver(function(){if(applyingTx)return;sched();});obs.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src','data-src','data-url']});}catch(_e){}}` +
    `window.addEventListener('hashchange',sched);window.addEventListener('popstate',sched);` +
    `window.addEventListener('pagehide',function(){for(var k in txImgMap){_mxRevokeEntry(txImgMap[k]);}txImgMap={};});` +
    `if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',function(){collect();startObs();setTimeout(collect,900);});}else{collect();startObs();setTimeout(collect,900);}` +
    `window.addEventListener('message',function(e){` +
    `var d=e.data;if(!d||typeof d!=='object')return;` +
    `if(d.type==='mangax:extract'){collect();}` +
    `else if(d.type==='mangax:pickMode'){pickMode=Boolean(d.enabled);document.documentElement.classList.toggle('__mangax_pick_mode__',pickMode);}` +
    `else if(d.type==='mangax:collectForTranslate'){var payload=collectForTranslate();window.parent.postMessage({type:'mangax:translatePayload',reqId:d.reqId||'',url:PAGE_URL,lang:payload.lang,images:payload.images,texts:payload.texts,supportsSegments:true},'*');}` +
    `else if(d.type==='mangax:applyTexts'){applyTextsBatch(d.items);}` +
    `else if(d.type==='mangax:applyImage'){applyTranslatedImage(d.url,d.buffer,d.mimeType,d.segments,d.naturalWidth,d.naturalHeight);}` +
    `else if(d.type==='mangax:setTranslateView'){setTranslateView(d.showTranslated);}` +
    `else if(d.type==='mangax:stepImage'){` +
    `var reqId=d.reqId||'';var dir=Number(d.dir)>=0?1:-1;` +
    `var before=collectImages().imgs;var bSet={};before.forEach(function(u){bSet[u]=1;});` +
    `var btn=findJsControl(dir);if(btn){btn.click();}else{try{document.dispatchEvent(new KeyboardEvent('keydown',{key:dir>0?'ArrowRight':'ArrowLeft',bubbles:true}));}catch(_e){}}` +
    `var done=false;var startT=Date.now();` +
    `function finish(){if(done)return;done=true;clearInterval(iv);if(mObs)mObs.disconnect();` +
    `var after=collectImages().imgs;var added=after.filter(function(u){return !bSet[u];});` +
    `var nav=findNavLinks(after);` +
    `var stepUrl=location.href;if(stepUrl.indexOf(WORKER_ORIGIN+'/browse')===0)stepUrl=PAGE_URL;` +
    `window.parent.postMessage({type:'mangax:stepResult',reqId:reqId,ok:added.length>0,newImages:added,images:after,url:stepUrl,title:document.title||'',nextPageUrl:nav.nextU,prevPageUrl:nav.prevU,hasJsNextControl:Boolean(findJsControl(1)),hasJsPrevControl:Boolean(findJsControl(-1))},'*');}` +
    `var mObs=null;try{mObs=new MutationObserver(function(){var nowI=collectImages().imgs;if(nowI.some(function(u){return !bSet[u];}))setTimeout(finish,220);});mObs.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src','data-src','data-url']});}catch(_e){}` +
    `var iv=setInterval(function(){var nowI=collectImages().imgs;if(nowI.some(function(u){return !bSet[u];})||Date.now()-startT>3100)finish();},180);` +
    `}` +
    `});` +
    `})();<\/script>`;
}

function rewriteHtmlForBrowse(html, finalUrl, workerOrigin) {
  let out = String(html || '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?(?:content-security-policy|x-frame-options|refresh)\b[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/<script\b[^>]*\bsrc\s*=\s*["'][^"']*(?:juicyads\.com|jads\.co|popads\.net|popcash\.net|exoclick\.com|exosrv\.com|magsrv\.com|realsrv\.com|hilltopads|propellerads|monetag|adsterra|highperformanceformat|profitablegate|clickadu|adcash|trafficjunky|massive-hall\.com|onclkds|pushame)[^"']*["'][^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi, (full, body) => {
      if (
        /\b(?:POPUNDER_KEY|launchPopUnder|canShowPopUnder|popunder)\b/i.test(body) &&
        !/\b(?:page_image|pages\s*=\s*\[|reader|chapter)\b/i.test(body)
      ) {
        return '';
      }
      return full;
    });

  const makeProxy = (rawVal) => {
    const clean = decodeHtmlEntities(String(rawVal || '').replace(/\\\//g, '/'));
    if (!clean || /^data:/i.test(clean) || clean.includes('/image?url=')) return null;
    const abs = resolveUrl(clean, finalUrl);
    if (!abs || !isSafePublicHttpUrl(abs)) return null;
    return `${workerOrigin}/image?url=${encodeURIComponent(abs)}&referer=${encodeURIComponent(finalUrl)}`;
  };

  out = out.replace(/<img\b([^>]*)>/gi, (full, attrs) => {
    let newAttrs = attrs;
    let lazyProxied = '';
    for (const attr of ['data-url', 'data-src', 'data-lazy-src', 'data-lazy', 'data-original-src', 'data-original', 'data-full-url', 'data-image', 'data-img', 'data-echo', 'data-actualsrc']) {
      const re = new RegExp(`(\\b${attr}\\s*=\\s*)(["'])([^"']*)\\2`, 'i');
      newAttrs = newAttrs.replace(re, (m, pre, q, val) => {
        const px = makeProxy(val);
        if (px) {
          if (!lazyProxied) lazyProxied = px;
          return `${pre}${q}${escapeHtmlAttr(px)}${q}`;
        }
        return m;
      });
    }
    let hasRealSrc = false;
    newAttrs = newAttrs.replace(/((?:^|[\s<])src\s*=\s*)(["'])([^"']*)\2/i, (m, pre, q, val) => {
      const isDummy = !val || /^data:/i.test(val) || /(?:blank\.gif|spacer|placeholder|loading)/i.test(val);
      if (isDummy && lazyProxied) {
        hasRealSrc = true;
        return `${pre}${q}${escapeHtmlAttr(lazyProxied)}${q}`;
      }
      const px = makeProxy(val);
      if (px) {
        hasRealSrc = true;
        return `${pre}${q}${escapeHtmlAttr(px)}${q}`;
      }
      hasRealSrc = Boolean(val);
      return m;
    });
    if (!hasRealSrc && lazyProxied) {
      newAttrs = ` src="${escapeHtmlAttr(lazyProxied)}"${newAttrs}`;
    }
    return `<img${newAttrs}>`;
  });

  const headInject = `<base href="${escapeHtmlAttr(finalUrl)}">\n${buildBrowseBridgeScript(finalUrl, workerOrigin)}`;
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (m) => `${m}\n${headInject}`);
  } else {
    out = `${headInject}\n${out}`;
  }
  return out;
}

function parseSearchEngineUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    const p = u.pathname.toLowerCase();
    if (/^(?:www\.|m\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/.test(h)) {
      if (['/', '/webhp', '/ncr', '/search'].includes(p)) {
        return {
          engine: 'google',
          query: (u.searchParams.get('q') || '').trim(),
          cursor: (u.searchParams.get('cursor') || '').trim()
        };
      }
      return null;
    }
    if (/^(?:www\.|m\.)?bing\.com$/.test(h)) {
      if (['/', '/search'].includes(p)) {
        return {
          engine: 'bing',
          query: (u.searchParams.get('q') || '').trim(),
          cursor: (u.searchParams.get('cursor') || '').trim()
        };
      }
      return null;
    }
    if (/^(?:www\.|html\.|lite\.)?duckduckgo\.com$/.test(h)) {
      if (['/', '/html', '/html/', '/lite', '/lite/'].includes(p)) {
        return {
          engine: 'ddg',
          query: (u.searchParams.get('q') || '').trim(),
          cursor: (u.searchParams.get('cursor') || '').trim()
        };
      }
      return null;
    }
    if (h === 'search.yahoo.com') {
      if (p === '/' || p.startsWith('/search')) {
        return {
          engine: 'yahoo',
          query: (u.searchParams.get('p') || u.searchParams.get('q') || '').trim(),
          cursor: (u.searchParams.get('cursor') || '').trim()
        };
      }
      return null;
    }
  } catch {}
  return null;
}

function renderSearchPortalHtml(reqUrl, targetUrl, query = '', searchData = null) {
  const qClean = String(query || '').trim();
  const titleText = qClean ? `${qClean} - ค้นหาด้วย Google` : 'Google';
  const results = Array.isArray(searchData?.results) ? searchData.results : [];
  const nextCursor = searchData?.nextCursor || '';

  const quickLinks = [
    { name: 'Wikipedia ไทย', url: 'https://th.wikipedia.org/wiki/หน้าหลัก', badge: 'W', color: '#2563eb' },
    { name: 'Pantip', url: 'https://pantip.com/', badge: 'P', color: '#6d28d9' },
    { name: 'Reddit', url: 'https://www.reddit.com/', badge: 'R', color: '#ea580c' },
    { name: 'GitHub', url: 'https://github.com/', badge: 'G', color: '#334155' },
    { name: 'YouTube', url: 'https://www.youtube.com/', badge: 'Y', color: '#dc2626' }
  ];

  const googleLogo = `<div class="g-logo${qClean ? ' is-compact' : ''}" aria-label="Google">` +
    `<span class="gb">G</span><span class="gr">o</span><span class="gy">o</span>` +
    `<span class="gb">g</span><span class="gg">l</span><span class="gr">e</span>` +
    `</div>`;

  const bodySection = qClean
    ? (results.length
        ? `<div class="meta">ผลการค้นหาประมาณ ${results.length} รายการสำหรับ "${escapeHtmlText(qClean)}"</div>` +
          results.map((item) =>
            `<a class="res" href="${escapeHtmlAttr(item.url)}">` +
              `<div class="rd">${escapeHtmlText(item.domain || '')}${item.url ? ` · ${escapeHtmlText(item.url)}` : ''}</div>` +
              `<div class="rt">${escapeHtmlText(item.title || item.url)}</div>` +
              (item.snippet ? `<div class="rs">${escapeHtmlText(item.snippet)}</div>` : '') +
            `</a>`
          ).join('') +
          (nextCursor
            ? `<a class="more" href="https://www.google.com/search?q=${encodeURIComponent(qClean)}&cursor=${encodeURIComponent(nextCursor)}">ดูผลลัพธ์เพิ่มเติม ↻</a>`
            : '')
        : `<div class="empty">ไม่พบผลลัพธ์สำหรับ "${escapeHtmlText(qClean)}" ลองเปลี่ยนคำค้นหาดูครับ</div>`)
    : `<div class="chips">${quickLinks.map((l) => `<a class="chip" href="${escapeHtmlAttr(l.url)}"><span class="chip-dot" style="background:${l.color}">${escapeHtmlText(l.badge)}</span><span>${escapeHtmlText(l.name)}</span></a>`).join('')}</div>`;

  const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${escapeHtmlText(titleText)}</title>` +
    `<style>` +
    `*{box-sizing:border-box}` +
    `:root{--bg:#ffffff;--surface:#ffffff;--surface-2:#f8f9fa;--text:#202124;--muted:#5f6368;--link:#1a0dab;--url:#202124;--border:#dfe1e5;--shadow:0 1px 6px rgba(32,33,36,.18)}` +
    `@media(prefers-color-scheme:dark){:root{--bg:#202124;--surface:#303134;--surface-2:#303134;--text:#e8eaed;--muted:#bdc1c6;--link:#8ab4f8;--url:#bdc1c6;--border:#5f6368;--shadow:0 1px 6px rgba(0,0,0,.4)}}` +
    `body{margin:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Prompt,sans-serif;padding:${qClean ? '16px 14px 48px' : '56px 16px 48px'}}` +
    `.wrap{max-width:652px;margin:0 auto}` +
    `.g-logo{font-size:clamp(44px,14vw,64px);font-weight:700;letter-spacing:-1.5px;text-align:center;margin:0 0 22px;line-height:1;user-select:none}` +
    `.g-logo.is-compact{font-size:28px;margin:0 0 12px;text-align:left}` +
    `.gb{color:#4285F4}.gr{color:#EA4335}.gy{color:#FBBC05}.gg{color:#34A853}` +
    `form{display:flex;align-items:center;gap:8px;margin-bottom:18px;padding:4px 6px 4px 16px;border-radius:999px;background:var(--surface);border:1px solid var(--border);box-shadow:var(--shadow)}` +
    `input[type=search]{flex:1;min-width:0;border:0;background:transparent;color:var(--text);font-size:16px;padding:9px 0;outline:none}` +
    `button{padding:9px 16px;border:0;border-radius:999px;background:var(--surface-2);color:var(--text);border:1px solid var(--border);font-weight:600;font-size:13px;cursor:pointer;white-space:nowrap}` +
    `.meta,.empty{font-size:12.5px;color:var(--muted);margin-bottom:14px}` +
    `.chips{display:flex;flex-wrap:wrap;gap:12px;justify-content:center;margin-top:24px}` +
    `.chip{display:flex;flex-direction:column;align-items:center;gap:6px;width:72px;padding:6px 4px;border-radius:12px;color:var(--text);text-decoration:none;font-size:12px;text-align:center}` +
    `.chip-dot{width:40px;height:40px;border-radius:50%;color:#fff;font-weight:700;font-size:16px;display:inline-flex;align-items:center;justify-content:center}` +
    `.res{display:block;padding:12px 2px;border-bottom:1px solid var(--border);text-decoration:none;color:inherit}` +
    `.rt{color:var(--link);font-weight:500;font-size:18px;line-height:1.3;margin:2px 0 4px}` +
    `.rd{color:var(--url);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}` +
    `.rs{color:var(--muted);font-size:13.5px;line-height:1.45}` +
    `.more{display:block;text-align:center;padding:11px;border-radius:999px;background:var(--surface-2);border:1px solid var(--border);color:var(--text);text-decoration:none;font-weight:600;font-size:13px;margin-top:16px}` +
    `</style>${buildBrowseBridgeScript(targetUrl, reqUrl.origin)}</head><body>` +
    `<div class="wrap">${googleLogo}` +
    `<form id="hxSearchForm" action="https://www.google.com/search" method="GET">` +
    `<input type="search" name="q" value="${escapeHtmlAttr(qClean)}" placeholder="ค้นหาใน Google หรือพิมพ์ URL" enterkeyhint="search">` +
    `<button type="submit">ค้นหา</button></form>` +
    `${bodySection}</div>` +
    `<script>(function(){var f=document.getElementById('hxSearchForm');if(!f)return;f.addEventListener('submit',function(e){var inp=f.querySelector('input[name="q"]');var val=inp?String(inp.value||'').trim():'';if(!val){e.preventDefault();return;}try{if(window.parent&&window.parent!==window){e.preventDefault();window.parent.postMessage({type:'mangax:search',query:val},'*');}}catch(_e){}});})();<\/script>` +
    `</body></html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS
    }
  });
}

async function handleBrowse(reqUrl) {
  const targetUrl = (reqUrl.searchParams.get('url') || '').trim();
  if (!isSafePublicHttpUrl(targetUrl)) {
    return jsonResponse({ error: 'Forbidden or invalid URL' }, 403);
  }
  const se = parseSearchEngineUrl(targetUrl);
  try {
    if (se && se.engine === 'google') {
      const data = se.query ? await executeWebSearch(se.query, se.cursor) : null;
      return renderSearchPortalHtml(reqUrl, targetUrl, se.query, data);
    }

    const mdBrowse = parseMangaDexBrowseUrl(targetUrl);
    if (mdBrowse) {
      return await renderMangaDexBrowseHtml(reqUrl, targetUrl, mdBrowse);
    }

    let res = await fetch(targetUrl, {
      headers: {
        'User-Agent': IPHONE_UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/*,*/*;q=0.8',
        'Accept-Language': 'th-TH,th;q=0.9,ko-KR,ko;q=0.8,ja-JP,ja;q=0.7,es;q=0.7,en-US;q=0.6'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(20000)
    });
    if (res.status === 403 || res.status === 406 || res.status === 429 || res.status === 503) {
      try {
        const retryRes = await fetch(targetUrl, {
          headers: {
            'User-Agent': DESKTOP_CHROME_UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/*,*/*;q=0.8',
            'Accept-Language': 'th-TH,th;q=0.9,en-US;q=0.8,en;q=0.7'
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(20000)
        });
        if (retryRes.ok || (retryRes.status !== 403 && retryRes.status !== 406 && retryRes.status !== 429 && retryRes.status !== 503)) {
          res.body?.cancel?.().catch(() => {});
          res = retryRes;
        } else {
          retryRes.body?.cancel?.().catch(() => {});
        }
      } catch {}
    }

    const finalUrl = res.url || targetUrl;
    if (!isSafePublicHttpUrl(finalUrl)) {
      return blockedBrowseHtml(targetUrl, 403, 'challenge');
    }
    const ctype = (res.headers.get('Content-Type') || '').toLowerCase();
    if (ctype.startsWith('image/')) {
      const proxySrc = `${reqUrl.origin}/image?url=${encodeURIComponent(finalUrl)}&referer=${encodeURIComponent(finalUrl)}`;
      return new Response(
        `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">${buildBrowseBridgeScript(finalUrl, reqUrl.origin)}</head><body style="margin:0;background:#0a0910;display:flex;justify-content:center;align-items:center;min-height:100vh;"><img src="${escapeHtmlAttr(proxySrc)}" style="max-width:100%;height:auto;"></body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...CORS_HEADERS } }
      );
    }
    const html = await res.text();
    const challenge = isChallengeResponse(finalUrl, html, res.status);
    if (challenge || !res.ok || (se && res.status === 202)) {
      if (se) {
        const data = se.query ? await executeWebSearch(se.query, se.cursor) : null;
        return renderSearchPortalHtml(reqUrl, finalUrl, se.query, data);
      }
      return blockedBrowseHtml(targetUrl, res.status, challenge ? 'challenge' : 'http');
    }
    const rewritten = rewriteHtmlForBrowse(html, finalUrl, reqUrl.origin);
    return new Response(rewritten, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        ...CORS_HEADERS
      }
    });
  } catch (err) {
    if (se) {
      const data = se.query ? await executeWebSearch(se.query, se.cursor) : null;
      return renderSearchPortalHtml(reqUrl, targetUrl, se.query, data);
    }
    return blockedBrowseHtml(targetUrl, 502, 'network');
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const reqUrl = new URL(request.url);

    if (reqUrl.pathname === '/health' || reqUrl.pathname === '/') {
      return jsonResponse({
        status: 'online',
        service: 'MangaThai X Edge Worker',
        version: '12.5.16',
        localizationVersion: '12.5.16',
        freeOnly: true,
        aiConfigured: false,
        aiQuotaAvailable: false,
        models: [],
        engines: ['gtx', 'edge', 'google-client5', 'yandex', 'mymemory']
      });
    }

    if (reqUrl.pathname === '/quota') {
      return handleQuota();
    }

    if (reqUrl.pathname === '/search' && request.method === 'GET') {
      return handleSearch(reqUrl);
    }

    if (reqUrl.pathname === '/suggest' && request.method === 'GET') {
      return handleSuggest(reqUrl);
    }

    if (reqUrl.pathname === '/browse' && request.method === 'GET') {
      return handleBrowse(reqUrl);
    }

    if (reqUrl.pathname === '/ocr' && request.method === 'POST') {
      return jsonResponse({
        error: 'cloud_ocr_removed',
        message: 'OCR runs 100% free on-device'
      }, 410);
    }

    if (reqUrl.pathname === '/translate' && request.method === 'POST') {
      return handleTranslate(request, env, ctx, reqUrl.origin);
    }

    if (reqUrl.pathname === '/model') {
      const targetUrl = reqUrl.searchParams.get('url') || '';
      if (!/^https:\/\/huggingface\.co\/(deepghs|SWHL|monkt)\/[^?#]+\.(?:onnx|txt)$/i.test(targetUrl)) {
        return jsonResponse({ error: 'Forbidden model URL' }, 403);
      }
      const edgeCache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
      const cacheKey = new Request(`${reqUrl.origin}/model?url=${encodeURIComponent(targetUrl)}`, { method: 'GET' });
      if (edgeCache) {
        const hit = await edgeCache.match(cacheKey);
        if (hit) return hit;
      }
      try {
        const res = await fetch(targetUrl, {
          headers: { 'User-Agent': 'MangaThaiX/4.2' },
          redirect: 'follow'
        });
        if (!res.ok) {
          return jsonResponse({ error: `Model upstream HTTP ${res.status}` }, 502);
        }
        const out = new Response(res.body, {
          status: 200,
          headers: {
            'Content-Type': targetUrl.toLowerCase().endsWith('.txt') ? 'text/plain; charset=utf-8' : 'application/octet-stream',
            'Cache-Control': 'public, max-age=2592000, immutable',
            ...CORS_HEADERS
          }
        });
        if (edgeCache) {
          const putPromise = edgeCache.put(cacheKey, out.clone()).catch(() => {});
          if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(putPromise);
        }
        return out;
      } catch (err) {
        return jsonResponse({ error: String(err) }, 502);
      }
    }

    if (reqUrl.pathname === '/extract') {
      const targetUrl = reqUrl.searchParams.get('url');
      if (!targetUrl) return jsonResponse({ error: 'Missing url parameter' }, 400);
      if (!isSafePublicHttpUrl(targetUrl)) return jsonResponse({ error: 'Forbidden URL' }, 403);

      // Native MangaDex public API support (works from any production origin with CORS)
      const mdMatch = targetUrl.match(/mangadex\.org\/chapter\/([0-9a-f-]{36})/i);
      if (mdMatch) {
        try {
          const chapterId = mdMatch[1];
          const [metaRes, atHomeRes] = await Promise.all([
            fetch(`https://api.mangadex.org/chapter/${chapterId}?includes[]=manga`, {
              headers: { 'User-Agent': 'MangaThaiX/3.0' },
              signal: AbortSignal.timeout(15000)
            }),
            fetch(`https://api.mangadex.org/at-home/server/${chapterId}`, {
              headers: { 'User-Agent': 'MangaThaiX/3.0' },
              signal: AbortSignal.timeout(15000)
            })
          ]);
          if (!atHomeRes.ok) return jsonResponse({ error: `MangaDex HTTP ${atHomeRes.status}` }, 502);
          const atHome = await atHomeRes.json();
          const meta = metaRes.ok ? await metaRes.json() : null;
          const useSaver = Boolean(atHome.chapter?.dataSaver?.length);
          const files = useSaver ? atHome.chapter.dataSaver : (atHome.chapter?.data || []);
          const folder = useSaver ? 'data-saver' : 'data';
          const images = files.map((f) => `${atHome.baseUrl}/${folder}/${atHome.chapter.hash}/${f}`);
          const attrs = meta?.data?.attributes || {};
          const mangaRel = (meta?.data?.relationships || []).find((r) => r.type === 'manga');
          const titles = mangaRel?.attributes?.title || {};
          const seriesTitle = titles.th || titles.en || Object.values(titles)[0] || 'MangaDex';
          const chTitle = attrs.chapter ? `ตอนที่ ${attrs.chapter}${attrs.title ? ' — ' + attrs.title : ''}` : seriesTitle;
          return jsonResponse({ status: 'ok', seriesTitle, title: chTitle, count: images.length, images });
        } catch (err) {
          return jsonResponse({ error: String(err) }, 500);
        }
      }

      try {
        let res = await fetch(targetUrl, {
          headers: {
            'User-Agent': IPHONE_UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'ko-KR,ko;q=0.9,ja-JP,ja;q=0.8,en-US;q=0.7,es;q=0.7,th;q=0.6'
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(20000)
        });

        if (res.status === 403 || res.status === 406 || res.status === 429 || res.status === 503) {
          try {
            let originRef = '';
            try { originRef = new URL(targetUrl).origin + '/'; } catch {}
            const retryRes = await fetch(targetUrl, {
              headers: {
                'User-Agent': DESKTOP_CHROME_UA,
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'th-TH,th;q=0.9,en-US;q=0.8,en;q=0.7',
                ...(originRef ? { 'Referer': originRef } : {}),
                'Sec-Fetch-Dest': 'document',
                'Sec-Fetch-Mode': 'navigate'
              },
              redirect: 'follow',
              signal: AbortSignal.timeout(20000)
            });
            if (retryRes.ok || (retryRes.status !== 403 && retryRes.status !== 406 && retryRes.status !== 429 && retryRes.status !== 503)) {
              res.body?.cancel?.().catch(() => {});
              res = retryRes;
            } else {
              retryRes.body?.cancel?.().catch(() => {});
            }
          } catch {}
        }

        if (!res.ok) {
          return jsonResponse({ error: `Target returned HTTP ${res.status}` }, 502);
        }

        const finalUrl = res.url || targetUrl;
        const ctype = (res.headers.get('Content-Type') || '').toLowerCase();
        if (ctype.startsWith('image/')) {
          let host = '';
          let pathnameLast = '';
          try {
            const fu = new URL(finalUrl);
            host = fu.hostname.replace(/^www\./, '');
            pathnameLast = fu.pathname.split('/').filter(Boolean).pop() || '';
          } catch {}
          return jsonResponse({
            status: 'ok',
            seriesTitle: host,
            title: pathnameLast || host,
            coverUrl: finalUrl,
            nextChapterUrl: '',
            prevChapterUrl: '',
            nextPageUrl: '',
            prevPageUrl: '',
            isSingleImagePage: true,
            count: 1,
            images: [finalUrl]
          });
        }

        const html = await res.text();
        const extracted = extractImagesFromHtml(html, finalUrl);
        return jsonResponse({
          status: 'ok',
          seriesTitle: extracted.seriesTitle,
          title: extracted.title,
          coverUrl: extracted.coverUrl,
          nextChapterUrl: extracted.nextChapterUrl,
          prevChapterUrl: extracted.prevChapterUrl,
          nextPageUrl: extracted.nextPageUrl,
          prevPageUrl: extracted.prevPageUrl,
          isSingleImagePage: extracted.isSingleImagePage,
          count: extracted.images.length,
          images: extracted.images
        });
      } catch (err) {
        return jsonResponse({ error: String(err) }, 500);
      }
    }

    if (reqUrl.pathname === '/image') {
      const imgUrl = reqUrl.searchParams.get('url');
      const referer = reqUrl.searchParams.get('referer') || '';
      if (!imgUrl) return new Response('Missing url', { status: 400, headers: CORS_HEADERS });
      if (!isSafePublicHttpUrl(imgUrl)) return new Response('Forbidden url', { status: 403, headers: CORS_HEADERS });

      let refHost = '';
      try { refHost = referer ? new URL(referer).hostname : ''; } catch {}
      const edgeCache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
      const cacheKey = new Request(
        `${reqUrl.origin}/image?url=${encodeURIComponent(imgUrl)}&ref=${encodeURIComponent(refHost)}`,
        { method: 'GET' }
      );
      if (edgeCache) {
        try {
          const hit = await edgeCache.match(cacheKey);
          if (hit) return hit;
        } catch {}
      }

      const fetchImgWithTimeout = async (target, headers, timeoutMs) => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          return await fetch(target, { headers, redirect: 'follow', signal: ctrl.signal });
        } finally {
          clearTimeout(timer);
        }
      };

      try {
        const baseAccept = 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8';
        let imgOrigin = '';
        try { imgOrigin = new URL(imgUrl).origin + '/'; } catch {}

        const attemptSpecs = [
          {
            timeoutMs: 6500,
            headers: {
              'User-Agent': IPHONE_UA,
              'Accept': baseAccept,
              ...(referer ? { 'Referer': referer } : {})
            }
          },
          {
            timeoutMs: 5500,
            headers: {
              'User-Agent': DESKTOP_CHROME_UA,
              'Accept': baseAccept,
              ...(referer && imgOrigin && referer !== imgOrigin ? { 'Referer': imgOrigin } : {}),
              'Sec-Fetch-Dest': 'image',
              'Sec-Fetch-Mode': 'no-cors'
            }
          },
          {
            timeoutMs: 5500,
            headers: {
              'User-Agent': DESKTOP_CHROME_UA,
              'Accept': baseAccept
            }
          }
        ];

        const shouldRetryImg = (res, ctype) => (
          res.status === 401 ||
          res.status === 403 ||
          res.status === 429 ||
          res.status >= 500 ||
          /text\/html/i.test(ctype)
        );

        let imgRes = null;
        let lastErr = null;
        for (let attempt = 0; attempt < attemptSpecs.length; attempt++) {
          try {
            const spec = attemptSpecs[attempt];
            imgRes = await fetchImgWithTimeout(imgUrl, spec.headers, spec.timeoutMs);
            const ctype = (imgRes.headers.get('Content-Type') || '').toLowerCase();
            if (imgRes.ok && !/text\/html/i.test(ctype)) break;
            if (attempt === attemptSpecs.length - 1 || !shouldRetryImg(imgRes, ctype)) break;
            imgRes.body?.cancel?.().catch(() => {});
          } catch (e) {
            lastErr = e;
          }
          if (attempt < attemptSpecs.length - 1) await new Promise((r) => setTimeout(r, 150));
        }
        if (!imgRes) throw lastErr || new Error('Upstream fetch failed');
        const ctype = (imgRes.headers.get('Content-Type') || '').toLowerCase();
        if (!imgRes.ok || /text\/html/i.test(ctype)) {
          return new Response(`Upstream HTTP ${imgRes.ok ? 502 : imgRes.status}`, { status: 502, headers: CORS_HEADERS });
        }

        const contentLen = Number(imgRes.headers.get('Content-Length') || 0);
        const out = new Response(imgRes.body, {
          status: 200,
          headers: {
            'Content-Type': imgRes.headers.get('Content-Type') || 'image/jpeg',
            'Cache-Control': 'public, max-age=86400',
            ...CORS_HEADERS
          }
        });
        if (edgeCache && (!contentLen || contentLen <= 15 * 1024 * 1024)) {
          const putPromise = edgeCache.put(cacheKey, out.clone()).catch(() => {});
          if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(putPromise);
        }
        return out;
      } catch (err) {
        return new Response(String(err), { status: 500, headers: CORS_HEADERS });
      }
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }
};
