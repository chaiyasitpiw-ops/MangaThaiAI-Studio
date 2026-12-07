/** Reject unchanged numbers with a lost explicit English numeric contrast. */
export function hasFaithfulQuantities(source, target) {
  const normalize = text => String(text ?? '').replace(/[๐-๙]/g, c => String(c.charCodeAt(0) - 0x0e50))
    .replace(/[−–]/g, '-').replace(/(?<=\d),(?=\d{3}\b)/g, '');
  const original = normalize(source), thai = normalize(target);
  const digits = text => (text.match(/-?\d+(?:\.\d+)?/g) || []).sort().join('|');
  if (digits(original) !== digits(thai)) return false;
  const negatives = [...thai.matchAll(/ไม่(?:ใช่|เอา|ต้อง(?:เอา|นำ|หยิบ|ใช้)?|ถึง|เกิน)?\s*(?:จำนวน\s*)?(-?\d+(?:\.\d+)?)(?![\d.])/g)]
    .map(match => match[1]);
  return [...original.matchAll(/\bnot\s+(-?\d+(?:\.\d+)?)/gi)].every(match => negatives.includes(match[1]));
}

/** Place independently discovered letters on the page, not the OCR slice.
 * Merge only matching text at the same position; repeated lines stay separate.
 */
export function mergeStoryBlocks(localized, scanRows, imageHeight) {
  const out = [...localized];
  const normalized = text => String(text ?? '').normalize('NFKC').toLowerCase()
    .replace(/[\p{P}\p{Z}\s]+/gu, '');
  const matches = (a,b) => {
    const dx = Math.max(0, Math.min(a.xmax,b.xmax)-Math.max(a.xmin,b.xmin));
    const dy = Math.max(0, Math.min(a.ymax,b.ymax)-Math.max(a.ymin,b.ymin));
    const area = r => (r.xmax-r.xmin)*(r.ymax-r.ymin);
    const x = normalized(a.original), y = normalized(b.original);
    return dx * dy >= 0.45 * Math.min(area(a),area(b)) && x && x === y;
  };
  for (const {blocks, y, h} of scanRows) {
    for (const {text, bbox} of blocks) {
      const [xmin,lo,xmax,hi] = bbox;
      const ymin = Math.round((y + lo*h/1000) / imageHeight * 1000);
      const ymax = Math.max(ymin+1, Math.round((y + hi*h/1000) / imageHeight * 1000));
      const entry = {id:'story_'+out.length, xmin,ymin,xmax,ymax, original:text,
        shape:'rect', bgColor:'#ffffff', textColor:'#111111'};
      if (ymax > 1000 || out.some(old => matches(old,entry))) continue;
      out.push(entry);
    }
  }
  return out;
}

function sameBubbleRegion(a, b) {
  if (!a.original || a.original !== b.original) return false;
  const w = Math.max(0, Math.min(a.xmax, b.xmax) - Math.max(a.xmin, b.xmin));
  const h = Math.max(0, Math.min(a.ymax, b.ymax) - Math.max(a.ymin, b.ymin));
  const area = r => (r.xmax - r.xmin) * (r.ymax - r.ymin);
  const smaller = Math.min(area(a), area(b));
  return smaller > 0 && w * h >= 0.45 * smaller;
}

/** Uncertain rescans can supplement a draft, but cannot remove existing Thai or user edits. */
export function preservePageBubbles(incoming, previous, { keepPartial = false, legacyManual = false, deleted = [] } = {}) {
  const merged = incoming.filter(item => !deleted.some(removed => sameBubbleRegion(item,removed)));
  const matched = new Set();
  for (const bubble of previous || []) {
    const manual = legacyManual || bubble.userEdited === true || bubble.id?.startsWith('manual_');
    if (!manual && !keepPartial) continue;
    const index = merged.findIndex((item, ix) => !matched.has(ix) && sameBubbleRegion(item,
      bubble.editedFrom ? {...bubble, ...bubble.editedFrom} : bubble));
    if (index >= 0) {
      matched.add(index);
      if (manual) merged[index] = {...bubble, id:merged[index].id};
    } else {
      const ids = new Set(merged.map(item => item.id));
      let id = bubble.id;
      while (ids.has(id)) id = 'retained_' + id;
      matched.add(merged.length);
      merged.push({...bubble, id});
    }
  }
  return merged.sort((a, b) => a.ymin - b.ymin || a.xmin - b.xmin);
}

export function verifiedPageOutcome(result) {
  if (result?.coverageUncertain || !Array.isArray(result?.bubbles) || result.draft?.missing?.length) return null;
  if (result.outcome === 'no_dialogue') return result.bubbles.length === 0 ? 'no_dialogue' : null;
  return result.bubbles.length > 0
    && result.bubbles.every(b => typeof b?.thai === 'string' && /[\u0E00-\u0E7F]/.test(b.thai))
    ? 'translated' : null;
}

export function pageTranslationLabel(page) {
  if (!page.translated) {
    if (page.translationDraft?.coverageUncertain) {
      return page.bubbles?.length ? `⚠️ บันทึกคำแปลแล้ว ${page.bubbles.length} ข้อความ • รอตรวจทั้งหน้า` : '⚠️ รอตรวจข้อความทั้งหน้า';
    }
    return page.translationDraft?.missing?.length ? `⚠️ เหลือ ${page.translationDraft.missing.length} กล่องคำพูด` : 'ยังไม่แปล';
  }
  return page.translationOutcome === 'no_dialogue'
    ? '✅ ตรวจแล้ว (ไม่มีบทพูด)'
    : `✅ แปลแล้ว (${page.bubbles?.length || 0} บับเบิล)`;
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
    const outcome = result?.ok === true ? verifiedPageOutcome(result) : null;
    return {
      page,
      outcome,
      bubbles: outcome ? result.bubbles : null,
      reason: outcome ? '' : (result?.ok ? 'ไม่พบคำแปลภาษาไทย' : 'คลาวด์ไม่ส่งผลที่ใช้ได้')
    };
  });
}

export function summarizeTranslation(pages) {
  const completed = pages.filter(page => page.translated);
  const noDialogue = completed.filter(page => page.translationOutcome === 'no_dialogue').length;
  const remaining = pages.length - completed.length;
  return { translated: completed.length - noDialogue, noDialogue, checked: completed.length,
    remaining, total: pages.length, complete: pages.length > 0 && remaining === 0 };
}

const aiQuotaByOrigin = new Map();

export function dailyAiQuotaError(error) {
  return error?.status === 429 && error?.code === 'AI_DAILY_QUOTA';
}

function quotaError(retryAt) {
  const time = new Intl.DateTimeFormat('th-TH', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
  }).format(retryAt);
  return Object.assign(new Error(`โควตาแปลฟรีหมด ลองแปลต่อหลัง ${time}`),
    { status: 429, code: 'AI_DAILY_QUOTA', retryAt });
}

export async function fetchJsonWithTimeout(url, init = {}, timeoutMs = 15000) {
  const target = new URL(url, globalThis.location?.href);
  const quotaKey = ['ocr', 'translate'].includes(target.pathname.split('/').at(-1)) ? target.origin : null;
  const blockedUntil = aiQuotaByOrigin.get(quotaKey);
  if (blockedUntil > Date.now()) throw quotaError(blockedUntil);
  if (blockedUntil) aiQuotaByOrigin.delete(quotaKey);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      const delay = Number(response.headers.get('Retry-After'));
      if (response.status === 429 && quotaKey) {
        const detail = await response.json().catch(() => null);
        if (detail?.code === 'AI_DAILY_QUOTA') {
          const now = Date.now();
          const fallbackReset = (Math.floor(now / 86400000) + 1) * 86400000;
          const retryAt = Number.isFinite(detail.retryAt) &&
            detail.retryAt > now && detail.retryAt - now <= 86400000 ? detail.retryAt : fallbackReset;
          aiQuotaByOrigin.set(quotaKey, retryAt);
          throw quotaError(retryAt);
        }
      }
      throw Object.assign(new Error('HTTP ' + response.status), { status: response.status, retryAfter: delay || 0 });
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
      catch (error) {
        if (!firstError || dailyAiQuotaError(error)) firstError = error || new Error('Task failed');
      }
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
  return !dailyAiQuotaError(error) && ([408, 425, 429, 500, 502, 503, 504].includes(error?.status)
    || ['TIMEOUT', 'IMAGE_UNAVAILABLE', 'THAI_INCOMPLETE'].includes(error?.code)
    || (error instanceof TypeError && /failed to fetch|network/i.test(error.message)));
}
