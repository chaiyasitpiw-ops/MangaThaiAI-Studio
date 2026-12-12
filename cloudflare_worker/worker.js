/**
 * MangaThai X — Free 24/7 Cloudflare Edge Worker (Zero-Sleep Proxy)
 * Deploy free on Cloudflare Workers (100,000 requests/day free tier, 0ms cold start).
 *
 * Endpoints:
 *   GET /health
 *   GET /extract?url=<chapter_url>
 *   GET /image?url=<image_url>&referer=<chapter_url>
 */

const BLOCKED_KEYWORDS = [
  'avatar', 'icon', 'logo', 'banner', '/ad_', '/ads/', '/ads/general/', 'advert',
  'pixel', 'tracker', 'facebook', 'twitter', '/covers/', 'thumb',
  'casino', 'slot', 'bet', 'gamble', 'ufabet', 'pgslot', 'bk8',
  '1xbet', 'sponsor', 'promo', 'affiliate', 'popup', 'donate',
  'patreon', 'discord', 'watermark', 'credit_page', 'favicon',
  '.svg', 'placeholder', 'loading', 'emoji',
  'whos.amung.us', '/widget/', 'histats', 'statcounter', 'analytics',
  'doubleclick', 'googlesyndication', 'mc.yandex', 'gravatar',
  'blank.gif', 'spacer'
];

const COVER_BLOCKED_KEYWORDS = [
  'avatar', 'icon', 'logo', 'banner', '/ad_', '/ads/', '/ads/general/', 'advert',
  'pixel', 'tracker', 'facebook', 'twitter', 'favicon', '.svg', 'placeholder',
  'loading', 'emoji', 'whos.amung.us', '/widget/', 'histats', 'statcounter',
  'analytics', 'doubleclick', 'googlesyndication', 'mc.yandex', 'gravatar',
  'blank.gif', 'spacer'
];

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

function isValidMangaImage(url) {
  const lower = url.toLowerCase();
  if (!/^https?:\/\//i.test(lower)) return false;
  if (BLOCKED_KEYWORDS.some((kw) => lower.includes(kw))) return false;
  return /\.(jpg|jpeg|png|webp|avif)(\?.*)?$/i.test(lower) || /format=(webp|jpg|jpeg|png)/i.test(lower);
}

function isValidCoverImage(url) {
  const lower = url.toLowerCase();
  if (!/^https?:\/\//i.test(lower)) return false;
  if (COVER_BLOCKED_KEYWORDS.some((kw) => lower.includes(kw))) return false;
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
  let clean = decodeHtmlEntities(rawTitle || '');
  if (!clean) {
    const host = new URL(pageUrl).hostname.replace(/^www\./, '');
    return { seriesTitle: host, title: host };
  }
  // Strip trailing site brand after " — " or " | " and trailing "- Read ... / - Asura Scans"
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

function extractImagesFromHtml(html, pageUrl) {
  const found = [];
  const seen = new Set();

  const add = (raw) => {
    if (!raw || raw.startsWith('data:')) return;
    const cleaned = String(raw).replace(/\\\//g, '/').replace(/&amp;/gi, '&').trim();
    const abs = resolveUrl(cleaned, pageUrl);
    if (abs && isValidMangaImage(abs) && !seen.has(abs)) {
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

  // 3. Extract nextChapterUrl & prevChapterUrl
  let nextChapterUrl = '';
  let prevChapterUrl = '';
  const pageNorm = (() => {
    try { const u = new URL(pageUrl); u.hash = ''; return u.href; } catch { return pageUrl; }
  })();
  const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let lm;
  while ((lm = linkRe.exec(html)) !== null) {
    const attrs = lm[1] || '';
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const rawHref = hrefMatch[1].trim();
    if (!rawHref || rawHref.startsWith('#') || /^javascript:/i.test(rawHref)) continue;
    const absHref = resolveUrl(decodeHtmlEntities(rawHref), pageUrl);
    if (!absHref) continue;
    let absNorm = absHref;
    try { const u = new URL(absHref); u.hash = ''; absNorm = u.href; } catch {}
    if (absNorm === pageNorm) continue;

    const innerText = decodeHtmlEntities(lm[2].replace(/<[^>]+>/g, ' '));
    const titleAttr = (attrs.match(/\b(?:title|aria-label)\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
    const label = `${innerText} ${decodeHtmlEntities(titleAttr)}`.trim();
    const isRelNext = /\brel\s*=\s*["'][^"']*\bnext\b[^"']*["']/i.test(attrs);
    const isRelPrev = /\brel\s*=\s*["'][^"']*\bprev(?:ious)?\b[^"']*["']/i.test(attrs);

    if (!nextChapterUrl && (isRelNext || /(?:다음화|다음\s*화|next\s*(?:chapter|ep|episode)|^\s*next\s*$)/i.test(label))) {
      nextChapterUrl = absNorm;
    } else if (!prevChapterUrl && (isRelPrev || /(?:이전화|이전\s*화|prev(?:ious)?\s*(?:chapter|ep|episode)|^\s*prev(?:ious)?\s*$)/i.test(label))) {
      prevChapterUrl = absNorm;
    }
  }

  // 4. Prefer dedicated manga reader containers before full-HTML fallback
  const scanImgTags = (scopeHtml) => {
    const imgTagRe = /<img\b[^>]*>/gi;
    let im;
    while ((im = imgTagRe.exec(scopeHtml)) !== null) {
      const tag = im[0];
      for (const attr of ['data-url', 'data-src', 'data-lazy-src', 'data-original', 'data-cfsrc', 'src']) {
        const mAttr = tag.match(new RegExp(`\\b${attr}\\s*=\\s*["']([^"']+)["']`, 'i'));
        if (mAttr && mAttr[1]) {
          const before = found.length;
          add(mAttr[1]);
          if (found.length > before) break;
          const abs = resolveUrl(mAttr[1].replace(/\\\//g, '/').replace(/&amp;/gi, '&').trim(), pageUrl);
          if (abs && seen.has(abs)) break;
        }
      }
    }
  };

  // Match per-page reader frames (e.g., newxtoon5 data-reader-page) or main reader container
  const readerPageScopes = extractBalancedTagScopes(
    html,
    /<div\b[^>]*\b(?:data-reader-page\b|class=["'][^"']*\breader-page-frame\b[^"']*["'])[^>]*>/gi
  );
  if (readerPageScopes.length) {
    for (const scope of readerPageScopes) scanImgTags(scope);
  }

  if (!found.length) {
    const containerScopes = extractBalancedTagScopes(
      html,
      /<div\b[^>]*\b(?:id=["'](?:_imageList|readerarea)["']|class=["'][^"']*\b(?:reading-content|chapter-content|container-chapter-reader)\b[^"']*["'])[^>]*>/gi
    );
    for (const scope of containerScopes) scanImgTags(scope);
  }

  if (!found.length) {
    scanImgTags(html);
  }

  if (!found.length) {
    const attrRe = /(?:data-url|data-src|data-lazy-src|data-original|src)\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = attrRe.exec(html)) !== null) {
      add(m[1]);
    }
    const jsonUrlRe = /https?:\\?\/\\?\/[^\s"'<>\\]+\.(?:jpg|jpeg|png|webp|avif)(?:\?[^\s"'<>\\]*)?/gi;
    while ((m = jsonUrlRe.exec(html)) !== null) {
      add(m[0]);
    }
  }

  return {
    seriesTitle,
    title,
    coverUrl,
    nextChapterUrl,
    prevChapterUrl,
    images: filterDominantHost(found)
  };
}

const AI_DAILY_NEURON_LIMIT = 10000;

async function handleQuota(env) {
  const resetAt = new Date();
  resetAt.setUTCHours(24, 0, 0, 0);
  const base = { limit: AI_DAILY_NEURON_LIMIT, resetAt: resetAt.toISOString(), exhaustedByWorker: !isAiQuotaAvailable() };
  const token = env.CF_API_TOKEN;
  const account = env.CF_ACCOUNT_ID;
  if (!token || !account) return jsonResponse({ ...base, available: false, reason: 'CF_API_TOKEN/CF_ACCOUNT_ID not configured' });
  try {
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    const query = `query{viewer{accounts(filter:{accountTag:"${account}"}){aiInferenceAdaptiveGroups(limit:100,filter:{datetime_geq:"${start.toISOString()}"}){sum{totalNeurons} dimensions{modelId}}}}}`;
    const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query })
    });
    const json = await res.json();
    const groups = json?.data?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups;
    if (!Array.isArray(groups)) return jsonResponse({ ...base, available: false, reason: 'analytics_unavailable' });
    const byModel = groups.map((g) => ({ model: g.dimensions?.modelId, neurons: Math.round(g.sum?.totalNeurons || 0) }));
    const used = byModel.reduce((a, b) => a + b.neurons, 0);
    return jsonResponse({
      ...base,
      available: true,
      used,
      remaining: Math.max(0, AI_DAILY_NEURON_LIMIT - used),
      percentUsed: Math.min(100, Math.round((used / AI_DAILY_NEURON_LIMIT) * 1000) / 10),
      byModel
    });
  } catch {
    return jsonResponse({ ...base, available: false, reason: 'analytics_error' });
  }
}

let aiQuotaExhaustedUntil = 0;

function isAiQuotaAvailable() {
  return Date.now() >= aiQuotaExhaustedUntil;
}

async function hydrateQuotaState(env) {
  try {
    if (!env?.QUOTA_KV || isAiQuotaAvailable() === false) return;
    const until = Number(await env.QUOTA_KV.get('ai_exhausted_until'));
    if (until > Date.now()) aiQuotaExhaustedUntil = until;
  } catch {}
}

function persistQuotaExhausted(env) {
  try {
    if (!env?.QUOTA_KV) return;
    const next = new Date();
    next.setUTCHours(24, 0, 0, 0);
    const until = next.getTime();
    return env.QUOTA_KV.put('ai_exhausted_until', String(until), { expiration: Math.floor(until / 1000) });
  } catch {}
}

function markAiQuotaExhausted() {
  aiQuotaExhaustedUntil = Date.now() + 15 * 60 * 1000;
}

function isQuotaError(err) {
  return /4006|daily free allocation|neurons/i.test(String(err && err.message || err));
}

function quotaExceededResponse() {
  return jsonResponse({
    error: 'quota_exceeded',
    code: 4006,
    message: 'Cloudflare AI daily free quota (10,000 neurons) reached. Resets at 00:00 UTC.'
  }, 429);
}

async function handleOcr(request, env) {
  if (!env.AI) return jsonResponse({ error: 'AI binding missing' }, 500);
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'bad json' }, 400); }
  const b64 = String(body.image || '').replace(/^data:[^,]+,/, '');
  if (!b64) return jsonResponse({ error: 'no image' }, 400);
  let bin;
  try { bin = atob(b64); } catch { return jsonResponse({ error: 'invalid image encoding' }, 400); }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const combined = body.translate === true && body.prompt !== 'agree';
  const transcriptionPrompt = 'Transcribe ONLY the exact dialogue text inside this comic speech bubble. Do not add headers, labels, markdown, bullets, translations, or explanations. Output plain text only. If there is no readable text, output EMPTY.';
  const prompt = combined
    ? 'Read this comic crop and translate its dialogue into Thai. Return only JSON with string fields text (exact transcription) and translated (Thai). If no dialogue is readable return both fields empty.' + translationContext(body)
    : body.prompt === 'agree' ? 'agree' : transcriptionPrompt;
  try {
    const out = await env.AI.run('@cf/meta/llama-3.2-11b-vision-instruct', {
      prompt, image: [...bytes], max_tokens: combined ? 400 : 200
    });
    let text = String(out.response || '').trim();
    if (combined) {
      let result;
      try { result = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, '')); }
      catch { /* Gracefully fall back when the model did not return JSON. */ }
      if (typeof result?.text === 'string') {
        const source = result.text.trim();
        const thai = typeof result.translated === 'string' ? result.translated.trim() : '';
        return jsonResponse({ text: source, translated: /[\u0E00-\u0E7F]/.test(thai) ? thai : '' });
      }
      const fallback = await env.AI.run('@cf/meta/llama-3.2-11b-vision-instruct', {
        prompt: transcriptionPrompt, image: [...bytes], max_tokens: 200
      });
      text = String(fallback.response || '').trim();
    }
    text = text
      .replace(/^\*\*[^*\n]+\*\*\s*/g, '')
      .replace(/^(?:the text(?: in (?:the|this) (?:image|speech bubble))?(?: reads| says| is)?|transcription|speech bubble text|dialogue)\s*:\s*/i, '')
      .replace(/^\s*[-*•]\s+/gm, '')
      .replace(/^["'“”`]+|["'“”`]+$/g, '')
      .trim();
    if (/^(?:empty|none|n\/a|no\s+(?:readable\s+)?text.*|there\s+is\s+no\s+(?:readable\s+)?text.*)[\s.!?]*$/i.test(text)) {
      text = '';
    }
    return jsonResponse({ text });
  } catch (e) {
    if (isQuotaError(e)) return quotaExceededResponse();
    return jsonResponse({ error: String(e && e.message || e) }, 500);
  }
}

const STYLE_DIRECTIVES = {
  natural:
    'Natural modern Thai webtoon style (Line/Kakao Webtoon Thailand official quality). Write effortless everyday spoken Thai, drop redundant subjects (ฉัน/คุณ/มัน) whenever clear, and use organic particles (นะ/สิ/ล่ะ/เหรอ/เนี่ย/จัง). Voice anchor: "ยังไม่ตื่นอีกเหรอ? รีบไปกันเถอะ เดี๋ยวสายนะ!".',
  shonen:
    'Fierce, energetic Thai shonen/action manga style. Bold punchy rhythm with fiery banter/battle voice (เฮ้ย, แก, ฉัน/ข้า, หนอยแน่, ลุยเลย!, เว้ย, บ้าเอ๊ย!). Avoid stiff polite filler ("ครับ/ค่ะ") in casual or combat lines. Voice anchor: "เฮ้ย! มัวแต่นอนอยู่นั่นแหละ รีบลุกได้แล้วเว้ย เดี๋ยวก็สายหรอก!".',
  fantasy:
    'Classical Thai fantasy / wuxia / royal period style. ACTIVELY adapt vocabulary, pronouns, and sentence endings into atmospheric period Thai (ข้า, เจ้า, ท่าน, ข้าน้อย, อันใด, เช่นไร, เถิด, รึ, มิอาจ, จง, บังอาจ, ขอรับ) EVEN when the source text is modern English/Korean/Japanese. Strictly avoid modern slang and modern "ครับ/ค่ะ". Voice anchor: "เจ้านี่ยังหลับใหลอยู่อีกหรือ?! จงรีบเร่งเถิด เดี๋ยวจะช้าเกินกาล!".',
  shojo:
    'Warm, tender, soft Thai romance/shojo style. Gentle affectionate pronouns & soft endings (นาย, เธอ, ฉัน, นะ, จัง, ล่ะ, บ้าจริง..., สิ). Keep emotional beats warm and soft. Voice anchor: "นายนี่ยังหลับอยู่ได้นะ... รีบหน่อยสิ เดี๋ยวก็สายกันพอดี".',
  comedy:
    'Witty, snappy Thai comedy/banter style with lively contemporary Thai slang & punchy comedic rhythm (เอาจริงดิ, โคตร, เรอะ?!, อะไรวะเนี่ย, บ้าไปแล้ว, ปัดโธ่เอ๊ย). Prioritize sharp comedic timing. Voice anchor: "เอาจริงดิ ยังนอนอืดอยู่อีกเรอะ?! รีบพุ่งเลย เดี๋ยวสายยับ!".',
  seinen:
    'Grounded, cool, mature Thai seinen/thriller/noir style. Concise, composed adult dialogue with restrained emotion (นาย, ฉัน, เธอ, งั้นเหรอ, ให้ตายสิ, ซะ). Avoid cutesy particles or exaggerated slang. Voice anchor: "ยังไม่ตื่นอีกงั้นเหรอ... รีบจัดการซะ เดี๋ยวจะสายเอา".',
  polite:
    'Clean, warm, polite Thai style suitable for all ages. Use courteous gentle spoken Thai (คุณ, ผม/ฉัน, soft polite endings "นะครับ/ครับ" on male/neutral lines, "นะคะ/ค่ะ" ONLY if speaker is unmistakably female, or gentle "นะ/เถอะนะ"). ZERO profanity and ZERO rough pronouns/particles (NEVER แก/กู/มึง/วะ/โว้ย/แม่ง/เชี่ย). Voice anchor: "คุณยังไม่ตื่นอีกเหรอครับ รีบเตรียมตัวกันเถอะนะครับ เดี๋ยวจะสายเอา".',
  adult_18:
    'Intimate, emotionally vivid adult romance/manhwa Thai style. Close-up affectionate pronouns (เธอ, ฉัน, พี่, นาย), soft breathy cadence, and natural emotional sighs (อ๊ะ..., อื้อ..., ฮ้า..., อย่านะ..., จังเลยนะ...). Never clinical or stiff. Voice anchor: "เธอนี่ยังนอนขี้เซาอยู่อีกเหรอ... รีบตื่นได้แล้วนะ เดี๋ยวสายหรอก".'
};

function buildStyleDirective(rawTone) {
  const key = String(rawTone || 'natural').trim().toLowerCase();
  const toneKey = STYLE_DIRECTIVES[key] ? key : 'natural';
  return ` ACTIVE TRANSLATION STYLE (HIGHEST PRIORITY — MUST CLEARLY SHAPE WORD CHOICE, PRONOUNS & ENDINGS) = ${toneKey.toUpperCase()}: ${STYLE_DIRECTIVES[toneKey]}`;
}

function translationContext(body) {
  const rawTone = String(body.tone || 'natural').trim().toLowerCase();
  const toneKey = STYLE_DIRECTIVES[rawTone] ? rawTone : 'natural';
  const terms = (Array.isArray(body.glossary) ? body.glossary : [])
    .filter(term => typeof term?.source === 'string' && typeof term.target === 'string')
    .filter(term => term.source && term.target && (!body.q || body.q.includes(term.source) || body.q.includes(term.target)))
    .map(term => [term.source.slice(0, 120), term.target.slice(0, 120)]);
  const gender = String(body.speakerGender || 'auto').toLowerCase();
  const genderRule = gender === 'male'
    ? ' LOCKED SPEAKER GENDER = MALE: The main speaker/protagonist is MALE. Use natural male/plain Thai ("ผม/ฉัน/กู/นาย/พี่", casual endings or "ครับ" ONLY if polite/formal). STRICTLY FORBIDDEN for the speaker: "ค่ะ/คะ/ขา/หนู/ดิฉัน".'
    : gender === 'female'
      ? ' LOCKED SPEAKER GENDER = FEMALE: The main speaker/protagonist is FEMALE. Use natural female/casual Thai ("หนู/ฉัน/เธอ/พี่", "ค่ะ/คะ/นะคะ" when polite/formal).'
      : ' SPEAKER GENDER = AUTO: Honor source-language gender markers strictly. When gender is neutral or ambiguous, NEVER default to female-exclusive particles ("ค่ะ/คะ/ขา/หนู/ดิฉัน") — use gender-neutral casual Thai (or "ครับ/นะครับ" when POLITE style) unless the speaker is unmistakably female.';
  let ctx = genderRule +
    ' TRANSLATION STYLE = ' + toneKey.toUpperCase() + ': ' + STYLE_DIRECTIVES[toneKey] +
    ' Maintain consistent speaker pronouns and relationships. Use these source/Thai glossary pairs verbatim: ' + JSON.stringify(terms).slice(0, 6000) + '.';
  if (body.seriesTitle || body.chapterTitle) {
    ctx += ' Series/Chapter metadata: ' + JSON.stringify({
      series: String(body.seriesTitle || '').slice(0, 120),
      chapter: String(body.chapterTitle || '').slice(0, 120)
    }) + '.';
  }
  const prevLines = (Array.isArray(body.prevContext) ? body.prevContext : [])
    .map(line => String(line || '').replace(/\s+/g, ' ').trim().slice(0, 140))
    .filter(Boolean)
    .slice(-8);
  if (prevLines.length) {
    ctx += ' Preceding dialogue history (for scene continuity and pronoun consistency ONLY; do NOT re-translate or include in output): ' + JSON.stringify(prevLines) + '.';
  }
  return ctx;
}

function extractAiText(out) {
  let raw = out?.choices?.[0]?.message?.content ?? out?.response ?? '';
  if (!raw || (typeof raw === 'string' && !raw.trim())) {
    raw = out?.choices?.[0]?.message?.reasoning_content ?? out?.choices?.[0]?.message?.reasoning ?? '';
  }
  return String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function parseJsonStringArray(rawText, expectedLen) {
  const cleaned = String(rawText || '')
    .replace(/^```(?:json)?\s*|\s*```$/gi, '')
    .trim();
  const tryParse = (s) => {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return parsed;
      if (Array.isArray(parsed?.translations)) return parsed.translations;
    } catch {}
    return null;
  };
  let arr = tryParse(cleaned);
  if (!arr) {
    const m = cleaned.match(/\[[\s\S]*\]/);
    if (m) arr = tryParse(m[0]);
  }
  if (!Array.isArray(arr) || arr.length !== expectedLen) return null;
  return arr.map((x) => String(x ?? '').trim());
}

async function translateGtxSingle(text, sl, tl) {
  const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetch(gtxUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`gtx ${res.status}`);
  const json = await res.json();
  const raw = Array.isArray(json?.[0])
    ? json[0].map((seg) => seg?.[0] || '').join('').trim()
    : '';
  return cleanGtxScriptLeaks(raw);
}

function hasSourceScriptLeak(text, sl = 'auto') {
  const s = String(text || '');
  if (!s) return false;
  return /[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/.test(s);
}

function needsThaiTranslation(src) {
  const s = String(src || '').trim();
  if (!s) return false;
  if (/[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/.test(s)) return true;
  const letters = s.match(/[a-zA-Z]/g) || [];
  if (letters.length < 3) return false;
  if (/^[A-Z0-9._\-\s]{2,14}$/.test(s) && !/\s/.test(s)) return false;
  return true;
}

const TRANSLATION_AI_MODELS = [
  { id: '@cf/google/gemma-4-26b-a4b-it', extra: { temperature: 0.32, max_completion_tokens: 1400, chat_template_kwargs: { enable_thinking: false } } },
  { id: '@cf/aisingapore/gemma-sea-lion-v4-27b-it', extra: { temperature: 0.32, max_tokens: 1400 } },
  { id: '@cf/zai-org/glm-4.7-flash', extra: { temperature: 0.32, max_completion_tokens: 1400, chat_template_kwargs: { enable_thinking: false } } },
  { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', extra: { temperature: 0.32, max_tokens: 1400 } }
];

async function handleTranslateItems(body, env) {
  const items = body.items.map((s) => String(s ?? '').trim());
  if (!items.length || items.every((s) => !s)) {
    return jsonResponse({ translations: items.map(() => '') });
  }
  const sl = String(body.sl || 'auto').trim() || 'auto';
  const tl = String(body.tl || 'th').trim() || 'th';
  const joinedForCtx = items.join('\n');
  const systemPrompt =
    'You are an expert Thai manga/manhwa/manhua/comic localization team (Line Webtoon & Kakao Webtoon Thailand quality). ' +
    buildStyleDirective(body.tone) + ' ' +
    'Given a JSON array of dialogue lines and SFX in reading order from one comic page, translate EVERY item into effortless, crystal-clear spoken Thai matching that ACTIVE TRANSLATION STYLE across Korean (KR), Japanese (JP), Chinese (CN), Russian (RU), and English (EN) comics (rewrite stiff/literal structures rather than translating word-for-word). ' +
    'CRITICAL RULES: ' +
    '0) STRICT SPEAKER GENDER FIDELITY (ALL 5 LANGUAGES — TOP PRIORITY): NEVER blindly default to female Thai ("ค่ะ/คะ/ขา/หนู/ดิฉัน") on male or gender-ambiguous lines! When casual, use plain/neutral Thai (นะ/สิ/ล่ะ/เหรอ/เนี่ย/เว้ย/ว่ะ) with ZERO "ค่ะ/คะ/หนู"; when formal/polite for a male or neutral speaker, use "ผม/ครับ" (NEVER "ค่ะ/คะ"). Detect speaker gender cues accurately: ' +
    '[KR] "누나/형/매형/형님" ALWAYS indicates a MALE speaker addressing an older sister/brother ("형"->"พี่", "형님"->"ลูกพี่/พี่ใหญ่", "선배"->"รุ่นพี่", NEVER "ค่ะ/คะ/หนู"); "오빠/언니" usually indicates a female speaker unless clearly specified. ' +
    '[JP] "俺/僕/お前/だぜ/だな/俺様/わし/〜ぞ" = MALE speaker ("ฉัน/ผม/ข้า/เว้ย/ว่ะ", ZERO "ค่ะ/คะ/หนู"); "あたし/わたくし/〜わよ/〜かしら" = female speaker. ' +
    '[CN] "老子/本少爷/在下/小生/哥们/兄弟/师兄/弟子" = MALE speaker ("ข้า/ฉัน/กู/คุณชาย/พี่ชาย/สหาย", ZERO "ค่ะ/คะ/หนู"); for historical/wuxia fantasy ("fantasy" tone or ข้า/เจ้า/ศิษย์พี่/ข้าน้อย), AVOID modern "ครับ/ค่ะ" and use "ขอรับ" or plain phrasing instead; punchy idioms ("找死"->"รนหาที่ตาย!", "滚!"->"ไสหัวไป!", "岂有此理"->"มันจะมากไปแล้ว!", "少废话"->"อย่าพูดมาก!", "师兄/师妹"->"ศิษย์พี่/ศิษย์น้อง"). ' +
    '[RU] Masculine past-tense verbs ending in "-л" (сказал/видел/пошёл/сделал/успел/понял/думал) and masculine adjectives (сам/готов/уверен/рад/должен) = MALE speaker (ZERO "ค่ะ/คะ/หนู"); feminine ("-ла"/сама/готова) = female/neutral. Translate Russian idioms vividly ("Чёрт возьми!"->"บ้าเอ๊ย!", "Да ладно!"->"เอาจริงดิ!", "Офигеть!"->"โคตรอึ้ง!/เหวอเลย!", "Ну и дела..."->"ให้ตายสิ..."). ' +
    '[EN] "bro/dude/man/buddy/pal/guys" or buddy banter = natural casual/male Thai ("เฮ้ยเพื่อน/ไอ้หมอนี่/เว้ย/ดิ/วะ", ZERO "ค่ะ/คะ/หนู"); idiomatic English ("No way!"->"ไม่มีทาง!/เอาจริงดิ!", "Watch out!"->"ระวัง!", "What the hell?!"->"บ้าอะไรกันวะเนี่ย?!", "Screw it!"->"ช่างแม่ง!/เอาวะ!"). ' +
    '1) Korean name & school particles: ALWAYS strip attached particles (은/는/이/가/을/를/야/아/이는/이가/한테/에게) before transliterating names (e.g. "도현이는" -> "โดฮยอน", NEVER "โดฮยอนนี่"; "지원아" -> "จีวอน"). Translate "3반" as "ห้อง 3", "선배" as "รุ่นพี่", "누나/형/오빠/언니" as "พี่", "선생님" as "อาจารย์/ครู". ' +
    '2) Formality & POV consistency: casual speech (반말 without 요/습니다 among friends, siblings, or lovers) MUST use natural casual Thai ("ฉัน/นาย/เธอ/แก/พี่", "นะ/สิ/ล่ะ/เหรอ/เนี่ย") with ZERO stiff "ครับ/ค่ะ" (e.g. "누나, 일어났어?" -> "พี่ ตื่นแล้วเหรอ?") (EXCEPT when ACTIVE TRANSLATION STYLE is POLITE, where gentle polite "ครับ/นะครับ" is encouraged; and for FANTASY, use period endings like "เถิด/รึ/ขอรับ" instead of modern ครับ/ค่ะ). Use "ครับ" (male/neutral) or "ค่ะ" (ONLY unmistakably female) for formal speech (-요/-습니다). Maintain consistent speaker POV across prevContext and adjacent lines (never switch 1st-person reflection into 3rd-person). ' +
    '3) Split-sentence bubbles: if consecutive array items form pieces of one sentence split across bubbles, translate them as one coherent Thai sentence divided smoothly across the exact same array positions. ' +
    '4) Expressive comic SFX (ALL 5 LANGUAGES — NEVER phonetic gibberish): [KR] "두근"->"ตึกตัก", "긁적"->"แกรกๆ...", "깨작"->"เขี่ยๆ...", "주욱/스윽"->"รูด.../ฟุ่บ...", "우욱/꿀꺽"->"อึก...", "화들짝/흠칫"->"สะดุ้ง!", "바들/덜덜"->"สั่นเทิ้ม", "쪽"->"จุ๊บ", "탁/쿵"->"ปึง!/ตุ้บ!"; [JP] "ドキドキ/ドゥクン"->"ตึกตัก", "ドン/バン"->"ปัง!/ตูม!", "ざわっ"->"ซู่...", "ギロッ"->"ขวับ!"; [CN] "轰/嘭"->"ตูม!/ปัง!", "咻"->"ฟิ้ว!", "噗"->"พรวด!"; [RU] "Бам/Бум/Тук"->"ปัง!/ตูม!/ตึก!"; [EN] "Thump/Bam/Crash/Whoosh"->"ตึกตัก/ปัง!/โครม!/ฟุ่บ!". ' +
    '5) Silently repair minor OCR typos using surrounding context (원데->뭔데, 하ot.->ฮ่า..., 스유->ฟุ่บ..., 내해->대해, 색스->섹스, 결지도->걸지도, 지진->지친, 작하->착하). Translate RPG/phone UI labels naturally when seen: "<Status>"->"<สถานะ>", "사용자:"->"ผู้ใช้:", "등급:"->"ระดับ:", "업무지시"->"คำสั่งงาน", "인턴급"->"ระดับฝึกงาน", "감봉"->"หักเงินเดือน", "체력"->"พลังกาย", "확인"->"ตกลง". ' +
    '6) Every output string MUST have ZERO Korean Hangul, Japanese Kana, Chinese Hanzi, or Russian Cyrillic left behind. Return ONLY a valid JSON array of strings matching exact input length & order. ' +
    '7) SITE WATERMARK SUPPRESSION: If any array item is a pirate/scanlation site watermark, URL, or slogan (e.g. "가장 빠른 웹툰 미리보기", "구글검색 뉴토끼", "마나토끼", "뉴엑스툰", "TOONKOR", "Asura Scans", "Read at ...", "Discord.gg/...", or partial OCR like "글검색뉴", "로끼"), output an EMPTY string "" at that exact index instead of translating promotional text. Translate clean chapter headers naturally (e.g. "- CHAPTER 343 -" -> "- บทที่ 343 -"). ' +
    '8) SMOOTH SPOKEN THAI (NO STIFF TRANSLATIONESE): Rewrite foreign grammar into natural Thai word order instead of word-for-word calques. Omit redundant subjects ("ฉัน/คุณ/เขา/มัน") when clear from context (e.g. "I can\'t believe you did that" -> "ไม่อยากเชื่อเลยว่าจะทำแบบนี้", NOT "ฉันไม่สามารถเชื่อได้ว่าคุณทำสิ่งนั้น"). Avoid wooden textbook phrases ("ไม่สามารถ...ได้" -> "...ไม่ได้/ไม่ไหว", "มันเป็น..." -> natural Thai predicate, "อย่างรวดเร็ว" -> "เร็วๆ/ทันที", "อย่างแท้จริง" -> "จริงๆ", "ในขณะนี้" -> "ตอนนี้", "ทำการ..." -> direct verb). Keep speech bubbles concise, rhythmic, and effortless to read at a glance.' +
    translationContext({ ...body, q: joinedForCtx });

  let quotaHit = !isAiQuotaAvailable();
  const hasThai = (s) => /[\u0E00-\u0E7F]/.test(s);
  const isWatermarkSrc = (s) =>
    /(?:가장\s*빠른|가장빠른|웹툰\s*미리보기|구?글\s*검색|구을검색|글검색|뉴\s*토끼|마나\s*토끼|북\s*토끼|로끼|newtoki|manatoki|booktoki|newxtoon|toonkor|blacktoon|뉴엑스툰|에툰|asura\s*scans?|asuracomic|reaper\s*scans?|flame\s*(?:scans?|comics?)|void\s*scans?|hive\s*toons?|discord\.gg\/|read\s+(?:only\s+)?(?:at|on)\s+[a-z0-9.-]+)/i.test(String(s || ''));
  const validResult = (arr) =>
    Array.isArray(arr) &&
    arr.length === items.length &&
    arr.every((t, idx) => {
      const src = items[idx];
      if (!src) return true;
      if (typeof t !== 'string') return false;
      if (!t.trim()) return isWatermarkSrc(src);
      if (hasSourceScriptLeak(t, sl)) return false;
      return needsThaiTranslation(src) ? hasThai(t) : true;
    });

  const aiErrors = [];
  if (env.AI && isAiQuotaAvailable()) {
    for (const model of TRANSLATION_AI_MODELS) {
      if (quotaHit) break;
      try {
        const out = await env.AI.run(model.id, {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: JSON.stringify(items) }
          ],
          ...model.extra
        });
        const rawText = extractAiText(out);
        const parsed = parseJsonStringArray(rawText, items.length);
        if (validResult(parsed)) {
          return jsonResponse({
            translations: parsed,
            model: model.id,
            ...(body.debug && aiErrors.length ? { aiErrors } : {})
          });
        }
        aiErrors.push(`${model.id}: invalid/leak (${String(rawText || '').slice(0, 80)})`);
      } catch (e) {
        const msg = String(e && e.message || e);
        aiErrors.push(`${model.id}: ${msg.slice(0, 120)}`);
        if (isQuotaError(e)) {
          quotaHit = true;
          markAiQuotaExhausted();
          await persistQuotaExhausted(env);
        }
      }
    }
  }

  // Google GTX batch -> per-item fallback (unlimited!)
  try {
    const SEP = '\n[[[B]]]\n';
    const nonEmptyIdx = [];
    const nonEmptyTexts = [];
    items.forEach((txt, i) => {
      if (txt) {
        nonEmptyIdx.push(i);
        nonEmptyTexts.push(txt);
      }
    });
    const outArr = new Array(items.length).fill('');
    if (nonEmptyTexts.length > 1) {
      try {
        const batchOut = await translateGtxSingle(nonEmptyTexts.join(SEP), sl, tl);
        const parts = batchOut.split(/\[\[\[\s*B\s*\]\]\]/i).map((p) => cleanGtxScriptLeaks(p));
        if (parts.length === nonEmptyTexts.length && parts.every(hasThai)) {
          nonEmptyIdx.forEach((origIdx, k) => { outArr[origIdx] = parts[k]; });
          return jsonResponse({
            translations: outArr,
            quotaFallback: quotaHit,
            model: 'gtx',
            ...(aiErrors.length ? { aiErrors } : {})
          });
        }
      } catch {}
    }
    await Promise.all(nonEmptyIdx.map(async (origIdx) => {
      try {
        outArr[origIdx] = await translateGtxSingle(items[origIdx], sl, tl);
      } catch {}
    }));
    if (nonEmptyIdx.some((i) => hasThai(outArr[i]))) {
      return jsonResponse({
        translations: outArr,
        quotaFallback: quotaHit,
        model: 'gtx',
        ...(aiErrors.length ? { aiErrors } : {})
      });
    }
    if (quotaHit) return quotaExceededResponse();
    return jsonResponse({ error: 'translation failed', ...(aiErrors.length ? { aiErrors } : {}) }, 502);
  } catch (e) {
    if (quotaHit) return quotaExceededResponse();
    return jsonResponse({ error: String(e && e.message || e) }, 500);
  }
}

async function handleTranslate(request, env) {
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'bad json' }, 400); }
  if (Array.isArray(body?.items)) {
    return handleTranslateItems(body, env);
  }
  const q = String(body.q || '').trim();
  if (!q) return jsonResponse({ translated: '' });
  const sl = String(body.sl || 'auto').trim() || 'auto';
  const tl = String(body.tl || 'th').trim() || 'th';
  const hasThai = (s) => /[\u0E00-\u0E7F]/.test(s);
  let quotaHit = !isAiQuotaAvailable();

  if (env.AI && isAiQuotaAvailable()) {
    for (const model of TRANSLATION_AI_MODELS.slice(0, 2)) {
      if (quotaHit) break;
      try {
        const out = await env.AI.run(model.id, {
          messages: [
            {
              role: 'system',
              content: 'You are an expert Thai manga/webtoon/manhwa/manhua/comic localization team (Line/Kakao Webtoon quality) handling KR/JP/CN/RU/EN comics.' + buildStyleDirective(body.tone) + ' CRITICAL GENDER RULE: NEVER default to female Thai ("ค่ะ/คะ/ขา/หนู/ดิฉัน") on male or gender-ambiguous lines; honor KR (누나/형=male), JP (俺/僕/だぜ=male), CN (老子/本少爷/兄弟/师兄=male), RU (-л/сам/готов=male), EN (bro/dude/man=male) using natural plain/male Thai (ลงท้ายธรรมดา หรือ ผม/ครับ เมื่อสุภาพ/สไตล์สุภาพ). Translate into effortless, crystal-clear spoken Thai matching the ACTIVE TRANSLATION STYLE: rewrite wooden grammar into natural Thai flow, omit redundant subjects ("ฉัน/คุณ/มัน") when clear, avoid stiff textbook phrases ("ไม่สามารถ...ได้"->"...ไม่ได้", "มันเป็น...", "อย่างแท้จริง"->"จริงๆ", "ในขณะนี้"->"ตอนนี้"), strip Korean name particles (은/는/이/가/야/아/이는 -> 도현이는->โดฮยอน), translate 3반->ห้อง 3, use casual Thai with ZERO "ครับ/ค่ะ" for casual dialogue (EXCEPT polite style -> "ครับ/นะครับ"; fantasy style -> "เถิด/รึ/ขอรับ"), translate SFX by meaning (두근/ドキドキ->ตึกตัก, 긁적->แกรกๆ..., 깨작->เขี่ยๆ..., 轰/Бам->ตูม!/ปัง!), keep any [[[B]]] separator lines intact and in exact count, and output ONLY pure Thai with ZERO Hangul/Kana/Hanzi/Cyrillic.' + translationContext({ ...body, q })
            },
            { role: 'user', content: q }
          ],
          ...model.extra
        });
        const translated = extractAiText(out);
        if (translated && !hasSourceScriptLeak(translated, sl) && (!needsThaiTranslation(q) || hasThai(translated))) {
          return jsonResponse({ translated, model: model.id });
        }
      } catch (e) {
        if (isQuotaError(e)) {
          quotaHit = true;
          markAiQuotaExhausted();
          await persistQuotaExhausted(env);
        }
      }
    }
  }

  // 2. Fallback to Google GTX
  try {
    const translated = await translateGtxSingle(q, sl, tl);
    return jsonResponse({ translated, quotaFallback: quotaHit, model: 'gtx' });
  } catch (e) {
    if (quotaHit) return quotaExceededResponse();
    return jsonResponse({ error: String(e && e.message || e) }, 500);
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

async function handleSearch(reqUrl) {
  const q = (reqUrl.searchParams.get('q') || '').trim();
  if (!q) return jsonResponse({ error: 'Missing q parameter' }, 400);

  const ddgTask = (async () => {
    try {
      const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
        headers: {
          'User-Agent': IPHONE_UA,
          'Accept': 'text/html,application/xhtml+xml',
          'Accept-Language': 'th,en;q=0.9'
        },
        redirect: 'follow'
      });
      if (!res.ok) return [];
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
        if (!domain || domain === 'duckduckgo.com') continue;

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
  })();

  const mdTask = (async () => {
    try {
      const res = await fetch(`https://api.mangadex.org/manga?title=${encodeURIComponent(q)}&limit=3`, {
        headers: { 'User-Agent': 'MangaThaiX/6.0' }
      });
      if (!res.ok) return [];
      const data = await res.json();
      return (Array.isArray(data?.data) ? data.data : []).map((m) => {
        const titles = m?.attributes?.title || {};
        const title = titles.th || titles.en || Object.values(titles)[0] || 'MangaDex';
        const descMap = m?.attributes?.description || {};
        const rawDesc = descMap.th || descMap.en || '';
        return {
          title: `${title} — MangaDex`,
          url: `https://mangadex.org/title/${m.id}`,
          snippet: String(rawDesc).replace(/\s+/g, ' ').trim().slice(0, 140),
          domain: 'mangadex.org',
          source: 'mangadex'
        };
      });
    } catch {
      return [];
    }
  })();

  const [ddgRes, mdRes] = await Promise.all([ddgTask, mdTask]);
  const merged = [];
  const seen = new Set();
  for (const item of [...ddgRes, ...mdRes]) {
    if (!item?.url || seen.has(item.url)) continue;
    seen.add(item.url);
    merged.push(item);
    if (merged.length >= 15) break;
  }

  return jsonResponse({ status: 'ok', query: q, results: merged });
}

function blockedBrowseHtml(targetUrl, status = 403) {
  const safeUrl = escapeHtmlAttr(targetUrl);
  const safeUrlJson = JSON.stringify(String(targetUrl || ''));
  return new Response(
    `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<style>body{margin:0;background:#0a0910;color:#f1f5f9;font-family:-apple-system,Prompt,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;box-sizing:border-box}` +
    `.box{max-width:360px;background:#15141f;border:1px solid rgba(168,85,247,.35);border-radius:18px;padding:22px;text-align:center;box-shadow:0 14px 36px rgba(0,0,0,.5)}` +
    `h3{margin:0 0 8px;font-size:16px}p{margin:0 0 16px;font-size:13px;color:#94a3b8;line-height:1.5}` +
    `a{display:inline-block;padding:10px 16px;border-radius:12px;background:linear-gradient(135deg,#b86eff,#7c3aed);color:#fff;text-decoration:none;font-weight:700;font-size:13px}</style>` +
    `</head><body><div class="box"><h3>🔒 เว็บนี้ติดระบบป้องกัน (HTTP ${Number(status) || 403})</h3>` +
    `<p>เว็บต้นทางมีระบบตรวจสอบ Cloudflare/กันบอท จึงไม่สามารถเปิดภายในกรอบเว็บโดยตรงได้</p>` +
    `<a href="${safeUrl}" target="_blank" rel="noopener">เปิดเว็บนี้ใน Safari โดยตรง ↗</a></div>` +
    `<script>try{window.parent.postMessage({type:'mangax:blocked',url:${safeUrlJson}},'*');}catch(_e){}<\/script></body></html>`,
    {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8', ...CORS_HEADERS }
    }
  );
}

function buildBrowseBridgeScript(pageUrl, workerOrigin) {
  const pJson = JSON.stringify(String(pageUrl || ''));
  const wJson = JSON.stringify(String(workerOrigin || ''));
  const blockJson = JSON.stringify(BLOCKED_KEYWORDS);
  return `<script data-mangax-bridge="1">(function(){` +
    `if(window.__MANGAX_BRIDGE__)return;window.__MANGAX_BRIDGE__=true;` +
    `var PAGE_URL=${pJson},WORKER_ORIGIN=${wJson},BLOCK=${blockJson};` +
    `function unwrap(u){try{var s=String(u||'');if(s.indexOf('/image?')>=0){var pu=new URL(s,WORKER_ORIGIN);var o=pu.searchParams.get('url');if(o)return o;}return s;}catch(_e){return String(u||'');}}` +
    `function validImg(u){var lo=String(u||'').toLowerCase();if(!/^https?:\\/\\//.test(lo))return false;for(var i=0;i<BLOCK.length;i++){if(lo.indexOf(BLOCK[i])>=0)return false;}return /\\.(jpg|jpeg|png|webp|avif)(\\?.*)?$/i.test(lo)||/[?&](format|type)=(webp|jpg|jpeg|png)/i.test(lo);}` +
    `document.addEventListener('click',function(e){` +
    `var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a)return;` +
    `var raw=(a.getAttribute('href')||'').trim();` +
    `if(!raw||raw.charAt(0)==='#'||/^(?:javascript|mailto|tel):/i.test(raw))return;` +
    `var abs='';try{abs=new URL(raw,PAGE_URL).href;}catch(_e){return;}` +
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
    `window.open=function(url){if(url){try{window.parent.postMessage({type:'mangax:navigate',url:new URL(String(url),PAGE_URL).href,newTab:true},'*');}catch(_e){}}return null;};` +
    `function collect(){` +
    `var imgs=[],seen={};` +
    `function add(raw){if(!raw||String(raw).indexOf('data:')===0)return;var u=unwrap(raw);try{u=new URL(u,PAGE_URL).href;}catch(_e){return;}if(validImg(u)&&!seen[u]){seen[u]=1;imgs.push(u);}}` +
    `var scopes=document.querySelectorAll('[data-reader-page],.reader-page-frame,#_imageList,.reading-content,#readerarea,.chapter-content,.container-chapter-reader,.viewer-img,.view_img,#toon_content_imgs,.board-view-img');` +
    `var hasReaderScopes=scopes.length>0;` +
    `var isChapterUrl=/(?:\\/(?:chapters?|ep|episode|read|viewer|view)\\/|(?:^|[\\/?&#_-])(?:chapter|chap|ep|episode|ch|wr_id)[-_\\.\\/=]?\\d+|episode_no=\\d+)/i.test(PAGE_URL);` +
    `if(hasReaderScopes){scopes.forEach(function(sc){sc.querySelectorAll('img').forEach(function(im){if(im.complete&&im.naturalWidth>0&&im.naturalWidth<220)return;var at=['data-url','data-src','data-lazy-src','data-original','data-cfsrc','src'];for(var i=0;i<at.length;i++){var v=im.getAttribute(at[i]);if(v){var b=imgs.length;add(v);if(imgs.length>b)break;}}});});}` +
    `else if(isChapterUrl){document.querySelectorAll('img').forEach(function(im){if(im.closest&&im.closest('header,footer,nav,.sidebar,.recommend,.related,.comment,.comments'))return;if(im.complete&&im.naturalWidth>0&&im.naturalWidth<340)return;var at=['data-url','data-src','data-lazy-src','data-original','data-cfsrc','src'];for(var i=0;i<at.length;i++){var v=im.getAttribute(at[i]);if(v){var b=imgs.length;add(v);if(imgs.length>b)break;}}});}` +
    `var isChapterPage=Boolean((hasReaderScopes||isChapterUrl)&&imgs.length>=2);` +
    `var nextU='',prevU='';` +
    `document.querySelectorAll('a[href]').forEach(function(a){` +
    `var rh=(a.getAttribute('href')||'').trim();if(!rh||rh.charAt(0)==='#'||/^javascript:/i.test(rh))return;` +
    `var ah='';try{ah=new URL(rh,PAGE_URL).href;}catch(_e){return;}if(ah===PAGE_URL)return;` +
    `var lb=((a.textContent||'')+' '+(a.getAttribute('title')||'')+' '+(a.getAttribute('aria-label')||'')).replace(/\\s+/g,' ').trim();` +
    `var rl=(a.getAttribute('rel')||'').toLowerCase();` +
    `if(!nextU&&(/\\bnext\\b/.test(rl)||/(?:다음화|다음\\s*화|next\\s*(?:chapter|ep|episode)|^\\s*next\\s*$)/i.test(lb)))nextU=ah;` +
    `else if(!prevU&&(/\\bprev(?:ious)?\\b/.test(rl)||/(?:이전화|이전\\s*화|prev(?:ious)?\\s*(?:chapter|ep|episode)|^\\s*prev(?:ious)?\\s*$)/i.test(lb)))prevU=ah;` +
    `});` +
    `window.parent.postMessage({type:'mangax:pageinfo',url:PAGE_URL,title:document.title||'',isChapterPage:isChapterPage,images:isChapterPage?imgs:[],imageCount:isChapterPage?imgs.length:0,nextChapterUrl:nextU,prevChapterUrl:prevU},'*');` +
    `}` +
    `if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',function(){collect();setTimeout(collect,900);});}else{collect();setTimeout(collect,900);}` +
    `window.addEventListener('message',function(e){if(e.data&&e.data.type==='mangax:extract')collect();});` +
    `})();<\/script>`;
}

function rewriteHtmlForBrowse(html, finalUrl, workerOrigin) {
  let out = String(html || '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?(?:content-security-policy|x-frame-options)\b[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '');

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
    for (const attr of ['data-url', 'data-src', 'data-lazy-src', 'data-original']) {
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
    newAttrs = newAttrs.replace(/(\bsrc\s*=\s*)(["'])([^"']*)\2/i, (m, pre, q, val) => {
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

async function handleBrowse(reqUrl) {
  const targetUrl = (reqUrl.searchParams.get('url') || '').trim();
  if (!isSafePublicHttpUrl(targetUrl)) {
    return jsonResponse({ error: 'Forbidden or invalid URL' }, 403);
  }
  try {
    const res = await fetch(targetUrl, {
      headers: {
        'User-Agent': IPHONE_UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/*,*/*;q=0.8',
        'Accept-Language': 'ko-KR,ko;q=0.9,ja-JP,ja;q=0.8,en-US;q=0.7,th;q=0.6'
      },
      redirect: 'follow'
    });
    const finalUrl = res.url || targetUrl;
    if (!isSafePublicHttpUrl(finalUrl)) {
      return jsonResponse({ error: 'Forbidden redirect target' }, 403);
    }
    const ctype = (res.headers.get('Content-Type') || '').toLowerCase();
    if (ctype.startsWith('image/')) {
      const proxySrc = `${reqUrl.origin}/image?url=${encodeURIComponent(finalUrl)}&referer=${encodeURIComponent(finalUrl)}`;
      return new Response(
        `<!doctype html><html><body style="margin:0;background:#0a0910;display:flex;justify-content:center;"><img src="${escapeHtmlAttr(proxySrc)}" style="max-width:100%;height:auto;"></body></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...CORS_HEADERS } }
      );
    }
    const html = await res.text();
    const headLower = html.slice(0, 6000).toLowerCase();
    const isCf = res.status === 403 || res.status === 503 ||
      headLower.includes('cf-browser-verification') ||
      headLower.includes('challenges.cloudflare.com') ||
      headLower.includes('just a moment...');
    if (isCf) {
      return blockedBrowseHtml(finalUrl, res.status);
    }
    if (!res.ok) {
      return blockedBrowseHtml(finalUrl, res.status);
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
    return jsonResponse({ error: String(err && err.message || err) }, 502);
  }
}

export default {
  async fetch(request, env, ctx) {
    await hydrateQuotaState(env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const reqUrl = new URL(request.url);

    if (reqUrl.pathname === '/health' || reqUrl.pathname === '/') {
      return jsonResponse({
        status: 'online',
        service: 'MangaThai X Edge Worker',
        version: '8.0.0',
        aiQuotaAvailable: isAiQuotaAvailable(),
        models: TRANSLATION_AI_MODELS.map((m) => m.id)
      });
    }

    if (reqUrl.pathname === '/quota') {
      return handleQuota(env);
    }

    if (reqUrl.pathname === '/search' && request.method === 'GET') {
      return handleSearch(reqUrl);
    }

    if (reqUrl.pathname === '/browse' && request.method === 'GET') {
      return handleBrowse(reqUrl);
    }

    if (reqUrl.pathname === '/ocr' && request.method === 'POST') {
      return handleOcr(request, env);
    }

    if (reqUrl.pathname === '/translate' && request.method === 'POST') {
      return handleTranslate(request, env);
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
              headers: { 'User-Agent': 'MangaThaiX/3.0' }
            }),
            fetch(`https://api.mangadex.org/at-home/server/${chapterId}`, {
              headers: { 'User-Agent': 'MangaThaiX/3.0' }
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
        const res = await fetch(targetUrl, {
          headers: {
            'User-Agent': IPHONE_UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'ko-KR,ko;q=0.9,ja-JP,ja;q=0.8,en-US;q=0.7,th;q=0.6'
          },
          redirect: 'follow'
        });

        if (!res.ok) {
          return jsonResponse({ error: `Target returned HTTP ${res.status}` }, 502);
        }

        const html = await res.text();
        const extracted = extractImagesFromHtml(html, res.url || targetUrl);
        return jsonResponse({
          status: 'ok',
          seriesTitle: extracted.seriesTitle,
          title: extracted.title,
          coverUrl: extracted.coverUrl,
          nextChapterUrl: extracted.nextChapterUrl,
          prevChapterUrl: extracted.prevChapterUrl,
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
        const headers = {
          'User-Agent': IPHONE_UA,
          'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
        };
        if (referer) headers['Referer'] = referer;

        let imgRes = null;
        let lastErr = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const reqHeaders = { ...headers };
            if (attempt === 1) {
              let imgOrigin = '';
              try { imgOrigin = new URL(imgUrl).origin + '/'; } catch {}
              if (referer && imgOrigin && referer !== imgOrigin) {
                reqHeaders['Referer'] = imgOrigin;
              } else {
                delete reqHeaders['Referer'];
              }
            }
            imgRes = await fetchImgWithTimeout(imgUrl, reqHeaders, attempt === 0 ? 6500 : 5500);
            const ctype = (imgRes.headers.get('Content-Type') || '').toLowerCase();
            if (imgRes.ok && !/text\/html/i.test(ctype)) break;
            if (imgRes.status < 500 && imgRes.status !== 401 && imgRes.status !== 403 && imgRes.ok) break;
            if (attempt === 0 && !(imgRes.status >= 500 || ((imgRes.status === 401 || imgRes.status === 403) && referer) || /text\/html/i.test(ctype))) {
              break;
            }
          } catch (e) {
            lastErr = e;
          }
          if (attempt === 0) await new Promise((r) => setTimeout(r, 150));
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
