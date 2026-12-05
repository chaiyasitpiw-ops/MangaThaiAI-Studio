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

export async function fetchJsonWithTimeout(url, init = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.json();
  } catch (err) {
    if (controller.signal.aborted) throw new Error('เซิร์ฟเวอร์ไม่ตอบภายในเวลาที่กำหนด');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
