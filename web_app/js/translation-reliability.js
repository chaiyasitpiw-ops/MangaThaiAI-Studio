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
    const valid = result?.ok === true && Array.isArray(result.bubbles)
      && result.bubbles.length > 0
      && result.bubbles.every(b => typeof b?.thai === 'string' && /[\u0E00-\u0E7F]/.test(b.thai));
    return {
      page,
      bubbles: valid ? result.bubbles : null,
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
  if (/[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/.test(thai)) return false;
  if (/[\u0E00-\u0E7F]/.test(thai)) return true;

  const orig = String(bubble?.original || '').trim();
  if (!orig || /[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/.test(orig)) return false;
  const origLetters = orig.match(/[a-zA-Z]/g) || [];
  if (origLetters.length < 3) return true;
  if (/^[A-Z0-9._\-+:%/]+$/.test(orig)) return true;
  return false;
}

export async function fetchJsonWithTimeout(url, init = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      const delay = Number(response.headers.get('Retry-After'));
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
    if (controller.signal.aborted) throw Object.assign(new Error('เซิร์ฟเวอร์ไม่ตอบภายในเวลาที่กำหนด'), { code: 'TIMEOUT' });
    throw err;
  } finally {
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

export function splitTranslationBatches(texts, maxItems = 6, maxChars = 950) {
  const batches = [];
  let current = [];
  let chars = 0;
  for (const [index, text] of texts.entries()) {
    if (current.length && (current.length >= maxItems || chars + text.length > maxChars)) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    current.push({ index, text });
    chars += text.length;
  }
  if (current.length) batches.push(current);
  return batches;
}


export function retryableTranslationError(error) {
  return [408, 425, 429, 500, 502, 503, 504].includes(error?.status)
    || ['TIMEOUT', 'IMAGE_UNAVAILABLE', 'THAI_INCOMPLETE', 'OCR_RETRYABLE'].includes(error?.code)
    || (error instanceof TypeError && /failed to fetch|network/i.test(error.message));
}
