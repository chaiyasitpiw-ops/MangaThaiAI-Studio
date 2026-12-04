/**
 * MangaThai X — Zero-Host Web Manga URL Fetcher (Link-Only Mode)
 * Supports:
 * 1. Direct MangaDex chapter URLs (api.mangadex.org — works directly from iPhone Safari & GitHub Pages, zero host!)
 * 2. Any un-gated manga website via optional Free Cloudflare Worker (100k req/day, 0ms cold start)
 * 3. Direct image URLs (.jpg, .png, .webp)
 * 4. Honest Cloudflare 403 detection (guides user to Safari Bookmarklet without attempting to bypass anti-bot gates)
 */

const MANGADEX_CHAPTER_RE = /mangadex\.org\/chapter\/([0-9a-f-]{36})/i;
const DIRECT_IMG_RE = /\.(jpg|jpeg|png|webp|gif|avif)(\?.*)?$/i;

/**
 * Fetch chapter image list from a URL without needing a backend server.
 */
export async function fetchMangaFromUrl(rawUrl, workerUrl = '') {
  let url = (rawUrl || '').trim();
  if (!url) throw new Error('กรุณาวางลิงก์ตอนมังงะก่อนครับ');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;

  // 1. Direct single image URL
  if (DIRECT_IMG_RE.test(url)) {
    return {
      seriesTitle: 'มังงะจากลิงก์',
      title: 'หน้าจากลิงก์โดยตรง',
      sourceUrl: url,
      images: [url],
      referer: new URL(url).origin + '/'
    };
  }

  // 2. MangaDex Chapter URL (use Worker if configured for GitHub Pages CORS, else direct API)
  const mdMatch = url.match(MANGADEX_CHAPTER_RE);
  const cleanWorker = (workerUrl || '').trim().replace(/\/+$/, '');
  if (mdMatch && !cleanWorker) {
    try {
      const chapterId = mdMatch[1];
      const [metaRes, atHomeRes] = await Promise.all([
        fetch(`https://api.mangadex.org/chapter/${chapterId}?includes[]=manga`),
        fetch(`https://api.mangadex.org/at-home/server/${chapterId}`)
      ]);
      if (!atHomeRes.ok) {
        throw new Error(`HTTP ${atHomeRes.status}`);
      }
      const atHome = await atHomeRes.json();
      const meta = metaRes.ok ? await metaRes.json() : null;
      const baseUrl = atHome.baseUrl;
      const hash = atHome.chapter?.hash;
      const useSaver = Boolean(atHome.chapter?.dataSaver?.length);
      const files = useSaver ? atHome.chapter.dataSaver : (atHome.chapter?.data || []);
      if (!files.length) throw new Error('ไม่พบหน้าภาพในตอน MangaDex นี้');

      const qualityFolder = useSaver ? 'data-saver' : 'data';
      const images = files.map((f) => `${baseUrl}/${qualityFolder}/${hash}/${f}`);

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
        'MangaDex จำกัด CORS เมื่อเรียกตรงจากหน้าเว็บออนไลน์\n\nวิธีเปิดอ่านได้ทุกเว็บแบบไร้โฮส 24 ชม.:\n1. ดีพลอย Cloudflare Worker ฟรี (cloudflare_worker/worker.js) แล้ววาง URL ในแท็บ ตั้งค่า หรือ\n2. เปิดตอนใน Safari ตามปกติแล้วกดบุ๊กมาร์ก "ส่งเข้า MangaThai X" (คัดลอกได้ในแท็บ ตั้งค่า)'
      );
      corsErr.isCorsOrCloudflare = true;
      throw corsErr;
    }
  }

  // 3. Optional Free Cloudflare Worker (for MangaDex on GitHub Pages & other un-gated websites)
  if (!cleanWorker) {
    const err = new Error(
      'เว็บนี้ไม่อนุญาตให้เบราว์เซอร์ดึงหน้าเว็บข้ามโดเมนโดยตรง (ติด CORS หรือระบบป้องกัน Cloudflare)\n\nวิธีเปิดอ่านจากเว็บนี้บน iPhone:\n1. ถ้าเป็นเว็บที่ติด Cloudflare (เช่น AsuraScans): เปิดตอนใน Safari ตามปกติก่อน แล้วกดบุ๊กมาร์ก "ส่งเข้า MangaThai X" (คัดลอกได้ในแท็บ ตั้งค่า)\n2. ถ้าเป็นเว็บทั่วไป: ตั้งค่า Cloudflare Worker ฟรีในแท็บ ตั้งค่า\n3. หรือวางลิงก์จาก MangaDex เพื่อเปิดอ่านได้ทันทีโดยไม่ต้องตั้งค่าเพิ่ม'
    );
    err.isCorsOrCloudflare = true;
    throw err;
  }

  const res = await fetch(`${cleanWorker}/extract?url=${encodeURIComponent(url)}`);
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const msg = data?.error || `HTTP ${res.status}`;
    if (res.status === 403 || res.status === 502 || /403|cloudflare|challenge/i.test(msg)) {
      const cfErr = new Error(
        'เว็บนี้เปิดระบบป้องกัน Cloudflare (HTTP 403) จึงไม่อนุญาตให้ดึงหน้าเว็บอัตโนมัติ\n\nวิธีเปิดอ่านบน iPhone: เปิดลิงก์นี้ใน Safari ตามปกติเพื่อให้ผ่านหน้าตรวจสอบก่อน แล้วแตะบุ๊กมาร์ก "ส่งเข้า MangaThai X" ในแท็บ ตั้งค่า เพื่อส่งทุกหน้าเข้ามาแปลต่อได้ไม่จำกัดหน้าครับ'
      );
      cfErr.isCorsOrCloudflare = true;
      throw cfErr;
    }
    throw new Error(`ดึงหน้าเว็บไม่สำเร็จ (${msg})`);
  }

  if (!data.images || !data.images.length) {
    throw new Error(data.error || 'ไม่พบรูปภาพมังงะในลิงก์นี้');
  }

  const host = new URL(url).hostname.replace(/^www\./, '');
  return {
    seriesTitle: data.title || host,
    title: data.title || host,
    sourceUrl: url,
    images: data.images,
    referer: url
  };
}

/**
 * Fetch a remote image URL as a clean Blob so Canvas & Gemini Vision can read pixels cleanly.
 */
export async function fetchImageAsBlob(imageUrl, referer = '', workerUrl = '') {
  const cleanWorker = (workerUrl || '').trim().replace(/\/+$/, '');

  // Try direct CORS fetch first (works for MangaDex uploads & CORS-enabled CDNs)
  try {
    const direct = await fetch(imageUrl, { mode: 'cors' });
    if (direct.ok) {
      const blob = await direct.blob();
      if (blob.size > 500) return blob;
    }
  } catch {}

  // Fallback to user's Cloudflare Worker image proxy
  if (cleanWorker) {
    const proxyUrl = `${cleanWorker}/image?url=${encodeURIComponent(imageUrl)}&referer=${encodeURIComponent(referer || '')}`;
    const res = await fetch(proxyUrl);
    if (res.ok) {
      return await res.blob();
    }
  }

  throw new Error('ไม่สามารถโหลดภาพจากเว็บนี้ได้ (ติด CORS — กรุณาตั้งค่า Cloudflare Worker URL ในหน้าตั้งค่า)');
}
