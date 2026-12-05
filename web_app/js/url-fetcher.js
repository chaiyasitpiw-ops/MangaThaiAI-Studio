/**
 * MangaThai X — Universal Zero-Host Link Fetcher (v2.1)
 * Automatically tries multiple zero-config layers so almost any pasted link works immediately:
 *  Layer 1: Direct single or multi-line image URLs
 *  Layer 2: User's own Free Cloudflare Worker (best for ALL sites including MangaDex & Referer-locked CDNs)
 *  Layer 3: Built-in Zero-Config Engine:
 *           - MangaDex public API
 *           - Jina Reader HTML fetcher (r.jina.ai, CORS-enabled, 24/7 free, zero setup!)
 *           - Automatic smart chapter-container HTML parser (#_imageList, .reading-content, data-src, JSON)
 *           - Automatic wsrv.nl global CORS image proxy fallback for Canvas/AI pixel access
 *  Layer 4: Honest Cloudflare / anti-bot detection -> guides user to 1-tap Safari Bookmarklet
 */

const MANGADEX_CHAPTER_RE = /mangadex\.org\/chapter\/([0-9a-f-]{36})/i;
const DIRECT_IMG_RE = /\.(jpg|jpeg|png|webp|gif|avif)(\?.*)?$/i;

const BLOCKED_KEYWORDS = [
  'avatar', 'icon', 'logo', 'banner', '/ad_', '/ads/', 'advert',
  'pixel', 'tracker', 'facebook', 'twitter', '/covers/', 'thumb',
  'casino', 'slot', 'bet', 'gamble', 'ufabet', 'pgslot', 'bk8',
  '1xbet', 'sponsor', 'promo', 'affiliate', 'popup', 'donate',
  'patreon', 'discord', 'watermark', 'credit_page', 'favicon',
  '.svg', 'placeholder', 'loading', 'emoji', 'bg_transparency',
  'gravatar', 'blank.gif', 'spacer'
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

function resolveUrl(raw, baseUrl) {
  try {
    return new URL(String(raw || '').trim(), baseUrl).toString();
  } catch {
    return '';
  }
}

/**
 * Parse raw HTML from any manga/webtoon website and extract clean chapter page images in reading order.
 */
export function extractImagesFromHtml(html, pageUrl) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? titleMatch[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim()
    : new URL(pageUrl).hostname.replace(/^www\./, '');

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
      'เว็บนี้เปิดระบบตรวจสอบ Cloudflare (กันบอท) จึงไม่สามารถดึงหน้าเว็บอัตโนมัติได้\n\nวิธีเปิดอ่านบน iPhone: เปิดลิงก์นี้ใน Safari ตามปกติก่อนให้เห็นรูปการ์ตูน แล้วกดบุ๊กมาร์ก "ส่งเข้า MangaThai X" (คัดลอกได้ในแท็บ ตั้งค่า) เพื่อส่งทุกหน้าเข้ามาแปลได้ไม่จำกัดหน้าครับ'
    );
    cfErr.isCorsOrCloudflare = true;
    throw cfErr;
  }

  // Prefer dedicated manga reader container when present (avoids sidebar covers & recommendations!)
  let scopeHtml = html;
  const containerPatterns = [
    /id=["']_imageList["'][^>]*>([\s\S]*?)<\/div>/i,                    // Webtoons
    /class=["'][^"']*reading-content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i, // Madara WordPress
    /id=["']readerarea["'][^>]*>([\s\S]*?)<\/div>/i,                    // MangaStream / Themesia
    /class=["'][^"']*chapter-content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /class=["'][^"']*container-chapter-reader[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
  ];
  for (const pat of containerPatterns) {
    const m = html.match(pat);
    if (m && m[1] && m[1].length > 200) {
      scopeHtml = m[1];
      break;
    }
  }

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

  // 1. Extract img attributes in DOM order (prioritizing lazy attributes first)
  const imgTagRe = /<img\b[^>]*>/gi;
  let tagMatch;
  while ((tagMatch = imgTagRe.exec(scopeHtml)) !== null) {
    const tag = tagMatch[0];
    const lazyMatch = tag.match(/(?:data-url|data-src|data-lazy-src|data-original|data-cfsrc)\s*=\s*["']([^"']+)["']/i);
    if (lazyMatch) {
      add(lazyMatch[1]);
    } else {
      const srcMatch = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
      if (srcMatch) add(srcMatch[1]);
    }
  }

  // 2. If container yielded < 2 images, scan full document attributes + JSON-embedded image arrays
  if (found.length < 2) {
    const attrRe = /(?:data-url|data-src|data-lazy-src|data-original|src)\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = attrRe.exec(html)) !== null) add(m[1]);

    const jsonUrlRe = /https?:\\?\/\\?\/[^\s"'<>\\]+\.(?:jpg|jpeg|png|webp|avif)(?:\?[^\s"'<>\\]*)?/gi;
    while ((m = jsonUrlRe.exec(html)) !== null) add(m[0]);
  }

  return {
    seriesTitle: title,
    title,
    images: found
  };
}

/**
 * Fetch chapter image list from ANY pasted link (or multi-line image links) with automatic fallbacks.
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
      images: directImgs,
      referer: new URL(directImgs[0]).origin + '/'
    };
  }

  let url = lines[0];
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;

  const cleanWorker = (workerUrl || '').trim().replace(/\/+$/, '');

  // Layer 2: User's own Free Cloudflare Worker (works cleanly for MangaDex & arbitrary sites)
  if (cleanWorker) {
    const res = await fetch(`${cleanWorker}/extract?url=${encodeURIComponent(url)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error || `HTTP ${res.status}`;
      if (res.status === 403 || res.status === 502 || /403|cloudflare|challenge/i.test(msg)) {
        const cfErr = new Error(
          'เว็บนี้เปิดระบบตรวจสอบ Cloudflare (HTTP 403) จึงไม่อนุญาตให้ดึงหน้าเว็บอัตโนมัติ\n\nวิธีเปิดอ่านบน iPhone: เปิดลิงก์นี้ใน Safari ตามปกติก่อน แล้วแตะบุ๊กมาร์ก "ส่งเข้า MangaThai X" ในแท็บ ตั้งค่า เพื่อส่งทุกหน้าเข้ามาแปลได้ไม่จำกัดหน้าครับ'
        );
        cfErr.isCorsOrCloudflare = true;
        throw cfErr;
      }
      throw new Error(`ดึงหน้าเว็บผ่าน Worker ไม่สำเร็จ (${msg})`);
    }
    if (!data.images || !data.images.length) {
      throw new Error(data.error || 'ไม่พบรูปภาพมังงะในลิงก์นี้');
    }
    const host = new URL(url).hostname.replace(/^www\./, '');
    return {
      seriesTitle: data.seriesTitle || data.title || host,
      title: data.title || host,
      sourceUrl: url,
      images: data.images,
      referer: url
    };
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
        'MangaDex จำกัด CORS บนโดเมนเว็บออนไลน์\n\nวิธีเปิดอ่านได้ทุกเว็บแบบไร้โฮส 24 ชม.:\n1. เปิดตอนใน Safari ตามปกติแล้วกดบุ๊กมาร์ก "ส่งเข้า MangaThai X" (ในแท็บ ตั้งค่า) หรือ\n2. ดีพลอย Cloudflare Worker ฟรี 1 นาทีแล้ววาง URL ในแท็บ ตั้งค่า'
      );
      corsErr.isCorsOrCloudflare = true;
      throw corsErr;
    }
  }

  // Layer 3B: Zero-Config Universal Webpage Fetch via Jina Reader HTML (CORS-enabled 24/7 free!)
  try {
    const jinaRes = await fetch(`https://r.jina.ai/${url}`, {
      headers: { 'X-Return-Format': 'html' }
    });
    if (jinaRes.ok) {
      const html = await jinaRes.text();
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

  // Layer 3C: Direct browser fetch (succeeds on CORS-open sites)
  try {
    const directRes = await fetch(url);
    if (directRes.ok) {
      const html = await directRes.text();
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
    'ไม่สามารถดึงภาพจากลิงก์นี้ได้โดยตรง (อาจติดระบบป้องกัน Cloudflare หรือต้องเปิดผ่านเบราว์เซอร์)\n\nวิธีเปิดอ่านจากเว็บนี้บน iPhone ได้ 100%:\n1. เปิดลิงก์นี้ใน Safari ตามปกติจนเห็นรูปการ์ตูน\n2. แตะบุ๊กมาร์ก "ส่งเข้า MangaThai X" (คัดลอกได้ในแท็บ ตั้งค่า) เพื่อดึงทุกหน้าเข้ามาแปลไม่จำกัดหน้าทันที'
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

/**
 * Fetch a remote image URL as a clean Blob so Canvas & AI can read pixels without CORS taint.
 * Resilient fallback chain with width-safe sizing & retry for tall webtoon strips.
 */
export async function fetchImageAsBlob(imageUrl, referer = '', workerUrl = '') {
  const cleanWorker = (workerUrl || '').trim().replace(/\/+$/, '');
  const enc = encodeURIComponent(imageUrl);

  const candidates = [];
  // 1. Direct CORS fetch (fastest when CDN allows CORS)
  candidates.push({ url: imageUrl, opts: { mode: 'cors' }, timeout: 9000 });
  // 2. User's Cloudflare Worker proxy (best for Referer-locked CDNs)
  if (cleanWorker) {
    candidates.push({
      url: `${cleanWorker}/image?url=${enc}&referer=${encodeURIComponent(referer || '')}`,
      opts: { mode: 'cors' },
      timeout: 14000
    });
  }
  // 3. wsrv.nl global CDN (width-capped cleanly so huge 10000px webtoon strips never fail!)
  candidates.push({
    url: `https://wsrv.nl/?url=${enc}&w=1400&we&output=jpg&q=85`,
    opts: { mode: 'cors' },
    timeout: 14000
  });
  // 4. Secondary images.weserv.nl mirror with lighter compression
  candidates.push({
    url: `https://images.weserv.nl/?url=${enc}&w=1100&we&output=jpg&q=80`,
    opts: { mode: 'cors' },
    timeout: 14000
  });

  for (const c of candidates) {
    try {
      const blob = await fetchWithTimeout(c.url, c.opts, c.timeout, res => res.ok ? res.blob() : null);
      if (blob && blob.size > 500 && (!blob.type || blob.type.startsWith('image/'))) return blob;
    } catch {}
  }

  throw new Error('โหลดภาพผ่าน CORS ไม่สำเร็จ');
}
