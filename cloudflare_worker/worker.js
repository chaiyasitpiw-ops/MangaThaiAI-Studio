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
  // Strip trailing site brand after " — " or " | "
  clean = clean.replace(/\s+(?:—|\|)\s+[^—|]+$/, '').trim();
  const koEpMatch = clean.match(/^(제\s*\d+(?:\.\d+)?\s*화)\s*[·:\-–—]\s*(.+)$/);
  if (koEpMatch) {
    const series = koEpMatch[2].trim();
    return { seriesTitle: series, title: `${koEpMatch[1].trim()} · ${series}` };
  }
  const chMatch = clean.match(/^(.+?)\s*[-–—:]\s*(?:chapter|ch\.?|ep\.?|episode|ตอนที่)\s*(\d+(?:\.\d+)?(?:\s*[-–—]\s*.*)?)$/i);
  if (chMatch) {
    return { seriesTitle: chMatch[1].trim(), title: clean };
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

let aiQuotaExhaustedUntil = 0;

function isAiQuotaAvailable() {
  return Date.now() >= aiQuotaExhaustedUntil;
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

function translationContext(body) {
  const tones = {
    shonen: 'energetic action', adult_18: 'intimate adult dialogue', comedy: 'playful comic timing',
    shojo: 'gentle romantic', seinen: 'grounded mature', fantasy: 'fantasy adventure'
  };
  const terms = (Array.isArray(body.glossary) ? body.glossary : [])
    .filter(term => typeof term?.source === 'string' && typeof term.target === 'string')
    .filter(term => term.source && term.target && (!body.q || body.q.includes(term.source) || body.q.includes(term.target)))
    .map(term => [term.source.slice(0,120), term.target.slice(0,120)]);
  let ctx = ' Maintain consistent pronouns and a ' + (tones[body.tone] || 'natural conversational') +
    ' tone. Use these source/Thai name pairs exactly: ' + JSON.stringify(terms).slice(0,6000);
  const prevLines = (Array.isArray(body.prevContext) ? body.prevContext : [])
    .map(line => String(line || '').replace(/\s+/g, ' ').trim().slice(0, 120))
    .filter(Boolean)
    .slice(-4);
  if (prevLines.length) {
    ctx += ' Recent previous-page dialogue (context only, do not re-translate): ' + JSON.stringify(prevLines);
  }
  return ctx;
}

function extractAiText(out) {
  const raw = out?.choices?.[0]?.message?.content ?? out?.response ?? '';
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
  return Array.isArray(json?.[0])
    ? json[0].map((seg) => seg?.[0] || '').join('').trim()
    : '';
}

function hasSourceScriptLeak(text, sl = 'auto') {
  const s = String(text || '');
  if (!s) return false;
  if (/[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF]/.test(s)) return true;
  if (String(sl || '').toLowerCase() === 'ru' && /[\u0400-\u04FF]/.test(s)) return true;
  return false;
}

const CJK_OR_AUTO_SL = new Set(['ko', 'kr', 'ja', 'jp', 'zh', 'cn', 'auto']);

async function handleTranslateItems(body, env) {
  const items = body.items.map((s) => String(s ?? '').trim());
  if (!items.length || items.every((s) => !s)) {
    return jsonResponse({ translations: items.map(() => '') });
  }
  const sl = String(body.sl || 'auto').trim() || 'auto';
  const tl = String(body.tl || 'th').trim() || 'th';
  const joinedForCtx = items.join('\n');
  const systemPrompt =
    'You are a professional Thai manga/manhwa translator (MangaX style). ' +
    'Given a JSON array of dialogue/narration strings in reading order from one comic page, ' +
    'translate EVERY item into natural, colloquial spoken Thai manga dialogue. ' +
    'Silently fix minor OCR character typos from context (e.g. 내해->대해, 색스해->섹스해, 결지도->걸지도, 지진->지친). ' +
    'Return ONLY a valid JSON array of Thai strings with the EXACT same length and order as the input array. No markdown, no explanations.' +
    translationContext({ ...body, q: joinedForCtx });

  let quotaHit = !isAiQuotaAvailable();
  const hasThai = (s) => /[\u0E00-\u0E7F]/.test(s);
  const validResult = (arr) =>
    Array.isArray(arr) &&
    arr.length === items.length &&
    arr.every((t, idx) => !items[idx] || (typeof t === 'string' && hasThai(t) && !hasSourceScriptLeak(t, sl)));

  if (env.AI && isAiQuotaAvailable()) {
    const models = [
      {
        id: '@cf/qwen/qwen3-30b-a3b-fp8',
        extra: { temperature: 0.25, chat_template_kwargs: { enable_thinking: false } }
      }
    ];
    if (!CJK_OR_AUTO_SL.has(sl.toLowerCase())) {
      models.push({
        id: '@cf/meta/llama-3.1-8b-instruct-fast',
        extra: { temperature: 0.25 }
      });
    }
    for (const model of models) {
      if (quotaHit) break;
      try {
        const out = await env.AI.run(model.id, {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: JSON.stringify(items) }
          ],
          max_tokens: 1800,
          ...model.extra
        });
        const parsed = parseJsonStringArray(extractAiText(out), items.length);
        if (validResult(parsed)) {
          return jsonResponse({ translations: parsed, model: model.id });
        }
      } catch (e) {
        if (isQuotaError(e)) {
          quotaHit = true;
          markAiQuotaExhausted();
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
        const parts = batchOut.split(/\[\[\[\s*B\s*\]\]\]/i).map((p) => p.trim());
        if (parts.length === nonEmptyTexts.length && parts.every(hasThai)) {
          nonEmptyIdx.forEach((origIdx, k) => { outArr[origIdx] = parts[k]; });
          return jsonResponse({ translations: outArr, quotaFallback: quotaHit, model: 'gtx' });
        }
      } catch {}
    }
    await Promise.all(nonEmptyIdx.map(async (origIdx) => {
      try {
        outArr[origIdx] = await translateGtxSingle(items[origIdx], sl, tl);
      } catch {}
    }));
    if (nonEmptyIdx.some((i) => hasThai(outArr[i]))) {
      return jsonResponse({ translations: outArr, quotaFallback: quotaHit, model: 'gtx' });
    }
    if (quotaHit) return quotaExceededResponse();
    return jsonResponse({ error: 'translation failed' }, 502);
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

  // 1. Prefer Cloudflare Workers AI only for non-CJK (Llama-8B corrupts CJK scripts)
  if (env.AI && isAiQuotaAvailable() && !CJK_OR_AUTO_SL.has(sl.toLowerCase())) {
    try {
      const out = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
        messages: [
          {
            role: 'system',
            content: 'You are a Thai manga/webtoon translator. Translate the user text into natural, concise Thai manga dialogue. Keep any [[[B]]] separator lines intact and in the exact same count. Output ONLY the Thai translation, no explanations or notes.' + translationContext({...body, q})
          },
          { role: 'user', content: q }
        ],
        max_tokens: 600
      });
      const translated = String(out?.response || '').trim();
      if (translated && hasThai(translated) && !hasSourceScriptLeak(translated, sl)) {
        return jsonResponse({ translated });
      }
    } catch (e) {
      if (isQuotaError(e)) {
        quotaHit = true;
        markAiQuotaExhausted();
      }
    }
  }

  // 2. Fallback to Google GTX
  try {
    const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(q)}`;
    const res = await fetch(gtxUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!res.ok) {
      if (quotaHit) return quotaExceededResponse();
      return jsonResponse({ error: `gtx ${res.status}` }, 502);
    }
    const json = await res.json();
    const translated = Array.isArray(json?.[0])
      ? json[0].map((seg) => seg?.[0] || '').join('').trim()
      : '';
    return jsonResponse({ translated, quotaFallback: quotaHit });
  } catch (e) {
    if (quotaHit) return quotaExceededResponse();
    return jsonResponse({ error: String(e && e.message || e) }, 500);
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const reqUrl = new URL(request.url);

    if (reqUrl.pathname === '/health' || reqUrl.pathname === '/') {
      return jsonResponse({ status: 'online', service: 'MangaThai X Edge Worker' });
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
            'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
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

      try {
        const headers = {
          'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
          'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
        };
        if (referer) headers['Referer'] = referer;

        let imgRes = null;
        let lastErr = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            imgRes = await fetch(imgUrl, { headers, redirect: 'follow' });
            if (imgRes.ok || imgRes.status < 500) break;
          } catch (e) {
            lastErr = e;
          }
          if (attempt === 0) await new Promise((r) => setTimeout(r, 250));
        }
        if (!imgRes) throw lastErr || new Error('Upstream fetch failed');
        if (!imgRes.ok) {
          return new Response(`Upstream HTTP ${imgRes.status}`, { status: 502, headers: CORS_HEADERS });
        }

        return new Response(imgRes.body, {
          status: 200,
          headers: {
            'Content-Type': imgRes.headers.get('Content-Type') || 'image/jpeg',
            'Cache-Control': 'public, max-age=86400',
            ...CORS_HEADERS
          }
        });
      } catch (err) {
        return new Response(String(err), { status: 500, headers: CORS_HEADERS });
      }
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }
};
