/**
 * MangaThai X — Zero-Host Web Manga URL Fetcher
 * Supports:
 * 1. Direct MangaDex chapter URLs (api.mangadex.org — works directly from browser, no host needed!)
 * 2. Direct image URLs (.jpg, .png, .webp)
 * 3. Any manga website via optional Free Cloudflare Worker (24/7, 100k req/day, zero sleep!)
 */

const MANGADEX_CHAPTER_RE = /mangadex\.org\/chapter\/([0-9a-f-]{36})/i;
const DIRECT_IMG_RE = /\.(jpg|jpeg|png|webp|gif|avif)(\?.*)?$/i;

/**
 * Fetch chapter image list from a URL without needing a Python server.
 */
export async function fetchMangaFromUrl(rawUrl, workerUrl = '') {
  let url = (rawUrl || '').trim();
  if (!url) throw new Error('กรุณาวางลิงก์ตอนมังงะก่อนครับ');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;

  // 1. Direct single image URL
  if (DIRECT_IMG_RE.test(url)) {
    return {
      title: 'ภาพมังงะจากลิงก์',
      sourceUrl: url,
      images: [url],
      referer: new URL(url).origin + '/'
    };
  }

  // 2. MangaDex Public API (100% client-side, CORS supported!)
  const mdMatch = url.match(MANGADEX_CHAPTER_RE);
  if (mdMatch) {
    const chapterId = mdMatch[1];
    const [metaRes, atHomeRes] = await Promise.all([
      fetch(`https://api.mangadex.org/chapter/${chapterId}`),
      fetch(`https://api.mangadex.org/at-home/server/${chapterId}`)
    ]);
    if (!atHomeRes.ok) throw new Error('ไม่สามารถดึงตอนจาก MangaDex ได้');
    const atHome = await atHomeRes.json();
    const meta = metaRes.ok ? await metaRes.json() : null;
    const baseUrl = atHome.baseUrl;
    const hash = atHome.chapter?.hash;
    const files = atHome.chapter?.dataSaver?.length ? atHome.chapter.dataSaver : atHome.chapter?.data || [];
    const qualityFolder = atHome.chapter?.dataSaver?.length ? 'data-saver' : 'data';
    const images = files.map((f) => `${baseUrl}/${qualityFolder}/${hash}/${f}`);
    const attrs = meta?.data?.attributes || {};
    const title = attrs.chapter ? `MangaDex ตอนที่ ${attrs.chapter}${attrs.title ? ' - ' + attrs.title : ''}` : 'MangaDex Chapter';
    return {
      title,
      sourceUrl: url,
      images,
      referer: 'https://mangadex.org/'
    };
  }

  // 3. Optional Free Cloudflare Worker (for arbitrary manga websites)
  const cleanWorker = (workerUrl || '').trim().replace(/\/+$/, '');
  if (!cleanWorker) {
    throw new Error(
      'ลิงก์เว็บนี้ต้องใช้ Cloudflare Worker (ฟรี 24 ชม.) เพื่อดึงภาพข้ามเว็บ\n• ไปที่แท็บ "ตั้งค่า" เพื่อวาง Worker URL หรือ\n• ลองวางลิงก์จาก MangaDex / นำเข้าไฟล์รูปหรือ .cbz/.zip จากมือถือได้เลยครับ'
    );
  }

  const res = await fetch(`${cleanWorker}/extract?url=${encodeURIComponent(url)}`);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Worker ดึงหน้าเว็บไม่สำเร็จ (HTTP ${res.status}): ${errText.slice(0, 120)}`);
  }
  const data = await res.json();
  if (!data.images || !data.images.length) {
    throw new Error(data.error || 'ไม่พบรูปภาพมังงะในลิงก์นี้');
  }

  return {
    title: data.title || new URL(url).hostname,
    sourceUrl: url,
    images: data.images,
    referer: url
  };
}

/**
 * Fetch a remote image URL as a clean Blob (via direct fetch or Cloudflare Worker proxy)
 * so HTML5 Canvas and Gemini Vision can read pixels without CORS errors.
 */
export async function fetchImageAsBlob(imageUrl, referer = '', workerUrl = '') {
  const cleanWorker = (workerUrl || '').trim().replace(/\/+$/, '');

  // Try direct fetch first (works for MangaDex uploads & CORS-enabled CDNs)
  try {
    const direct = await fetch(imageUrl, { mode: 'cors' });
    if (direct.ok) {
      const blob = await direct.blob();
      if (blob.size > 500) return blob;
    }
  } catch {}

  // Fallback to Cloudflare Worker image proxy
  if (cleanWorker) {
    const proxyUrl = `${cleanWorker}/image?url=${encodeURIComponent(imageUrl)}&referer=${encodeURIComponent(referer || '')}`;
    const res = await fetch(proxyUrl);
    if (res.ok) {
      return await res.blob();
    }
  }

  throw new Error('ไม่สามารถโหลดภาพจากเว็บนี้ได้ (ติด CORS — กรุณาตั้งค่า Cloudflare Worker URL ในหน้าตั้งค่า)');
}
