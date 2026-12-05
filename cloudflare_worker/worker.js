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
  'avatar', 'icon', 'logo', 'banner', '/ad_', '/ads/', 'advert',
  'pixel', 'tracker', 'facebook', 'twitter', '/covers/', 'thumb',
  'casino', 'slot', 'bet', 'gamble', 'ufabet', 'pgslot', 'bk8',
  '1xbet', 'sponsor', 'promo', 'affiliate', 'popup', 'donate',
  'patreon', 'discord', 'watermark', 'credit_page', 'favicon',
  '.svg', 'placeholder', 'loading', 'emoji'
];

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function aiLimitResponse(error) {
  const message = String(error?.message || error);
  const code = String(error?.code ?? error?.errors?.[0]?.code ?? '');
  if (code === '3036' || /\b3036\b|(?:daily|free).{0,48}(?:allocation|quota|neuron)/i.test(message)) {
    const now = Date.now();
    const retryAt = (Math.floor(now / 86400000) + 1) * 86400000;
    return jsonResponse({ error: 'Workers AI daily quota exhausted', code: 'AI_DAILY_QUOTA', retryAt },
      429, { 'Retry-After': String(Math.ceil((retryAt - now) / 1000)) });
  }
  if (code === '3040' || /\b3040\b|capacity temporarily exceeded/i.test(message)) {
    return jsonResponse({ error: 'Workers AI temporarily busy', code: 'AI_CAPACITY' },
      429, { 'Retry-After': '4' });
  }
  return null;
}

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      'Access-Control-Expose-Headers': 'Retry-After',
      ...headers
    }
  });
}

function isValidMangaImage(url) {
  const lower = url.toLowerCase();
  if (!/^https?:\/\//i.test(lower)) return false;
  if (BLOCKED_KEYWORDS.some((kw) => lower.includes(kw))) return false;
  return /\.(jpg|jpeg|png|webp|avif)(\?.*)?$/i.test(lower) || /format=(webp|jpg|jpeg|png)/i.test(lower);
}

function resolveUrl(raw, baseUrl) {
  try {
    return new URL(raw.trim(), baseUrl).toString();
  } catch {
    return '';
  }
}

function extractImagesFromHtml(html, pageUrl) {
  const found = [];
  const seen = new Set();

  const add = (raw) => {
    if (!raw || raw.startsWith('data:')) return;
    const abs = resolveUrl(raw.replace(/\\\//g, '/'), pageUrl);
    if (abs && isValidMangaImage(abs) && !seen.has(abs)) {
      seen.add(abs);
      found.push(abs);
    }
  };

  // 1. Extract <title>
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : new URL(pageUrl).hostname;

  // 2. Match img attributes: data-src, data-lazy-src, data-original, src
  const attrRe = /(?:data-src|data-lazy-src|data-original|data-url|src)\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = attrRe.exec(html)) !== null) {
    add(m[1]);
  }

  // 3. Match JSON-embedded image URLs inside <script> tags
  const jsonUrlRe = /https?:\\?\/\\?\/[^\s"'<>\\]+\.(?:jpg|jpeg|png|webp|avif)(?:\?[^\s"'<>\\]*)?/gi;
  while ((m = jsonUrlRe.exec(html)) !== null) {
    add(m[0]);
  }

  return { title, images: found };
}

// Normalize common non-transcriptions for both vision response modes. A model
// clarification is not dialogue and must not be passed to the translator.
function normalizeOcr(text) {
  const source = String(text || '').trim();
  const marker = source.replace(/^["'“”`]+|["'“”`]+$/g, '').trim();
  if (/^(?:empty|none|n\/a|no\s+(?:readable\s+|legible\s+)?(?:text|dialogue)(?:\s+(?:visible|detected|found))?|there\s+is\s+no\s+(?:(?:readable|legible)\s+)?(?:text|dialogue)(?:\s+in\s+(?:this|the)\s+image)?)[\s.!?]*$/i.test(marker)) return '';
  if (/^(?:i(?:'m| am) sorry[, ]+(?:but[ ,]+)?i (?:cannot|can't|can’t|am not able|am unable)\b)/i.test(marker)) return '';
  if (/^(?:(?:i(?:'m| am) not sure what you(?:'re| are) referring to|can you (?:provide more context|clarify your question)|i (?:cannot|can’t|can't|am unable to) (?:read|transcribe) (?:any |the )?text (?:in|from) (?:this|the) image)\b)/i.test(marker)) return '';
  return source;
}

async function structuredVision(env, image, prompt, limit) {
  const imageUrl = /^data:image\/(?:jpeg|png|webp);base64,/i.test(image)
    ? image : 'data:image/jpeg;base64,' + image;
  const out = await env.AI.run('@cf/google/gemma-4-26b-a4b-it', {
    messages: [{ role:'user', content:[
      {type:'image_url', image_url:{url:imageUrl}}, {type:'text', text:prompt}
    ] }],
    temperature: 0, max_completion_tokens: limit, response_format: { type:'json_object' },
    chat_template_kwargs: { enable_thinking: false }
  });
  const content = out?.choices?.[0]?.message?.content ?? out?.response;
  if (content && typeof content === 'object') return content;
  try { return JSON.parse(String(content ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/gi,'')); }
  catch { return null; }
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
  if (body.scanStoryText === true) {
    try {
      const scan = await structuredVision(env, String(body.image),
        'Inspect the ENTIRE comic image methodically, from top to bottom. Find all visible story lettering, not just speech balloons: narration, unframed captions, game UI and plot-relevant sound effects. Ignore chapter numbers, logos, watermarks and site or scanlation credits. Transcribe literally in the source script; no Thai translation, inference or invented text. Give each independent block a tight bbox as four integers [xmin,ymin,xmax,ymax] on a 0 to 1000 scale for this image, not pixels. Return only JSON with keys blocks (array of objects with text and bbox) and status (complete, no_dialogue, or uncertain). Use no_dialogue only for unmistakably silent artwork. Use uncertain when story text is clipped, illegible, or the scan is incomplete; still return any fully legible blocks. Never put descriptions of artwork in a block.', 1600);
      const rows = scan?.blocks;
      const blocks = [];
      let invalid = false;
      for (const row of (Array.isArray(rows) ? rows.slice(0, 40) : [])) {
        const text = normalizeOcr(row?.text);
        const box = row?.bbox;
        if (!text || text.length > 400 || !Array.isArray(box) || box.length !== 4 ||
            !box.every(n => Number.isInteger(n) && n >= 0 && n <= 1000) ||
            box[0] >= box[2] || box[1] >= box[3]) { invalid = true; continue; }
        blocks.push({text, bbox:box});
      }
      const valid = Array.isArray(rows) && rows.length <= 40 && !invalid;
      const status = valid && scan.status === 'complete' && blocks.length ? 'complete'
        : valid && scan.status === 'no_dialogue' && !blocks.length ? 'no_dialogue' : 'uncertain';
      return jsonResponse({storyScan:{status, blocks}});
    } catch (e) {
      return aiLimitResponse(e) || jsonResponse({storyScan:{status:'uncertain', blocks:[]}});
    }
  }
  if (body.reviewDialogue === true) {
    try {
      const definition = 'Classify the entire comic page section. Real speech balloons, story captions or sound effects are dialogue. Ignore chapter numbers, scanlation staff credits, cover titles, logos, website notices and watermarks. If there is definitely no story lettering, choose no_dialogue. If blurry or ambiguous, choose uncertain. Never invent dialogue.';
      let judgement;
      try {
        judgement = await structuredVision(env, String(body.image), definition +
          ' Return a JSON object with one key dialogueStatus: no_dialogue, dialogue, or uncertain.', 96);
      } catch (e) {
        const limited = aiLimitResponse(e);
        if (limited) return limited;
        // Older bindings may not offer the multimodal model.
      }
      const status = judgement?.dialogueStatus;
      if (['dialogue','no_dialogue','uncertain'].includes(status)) return jsonResponse({ dialogueStatus: status });
      const out = await env.AI.run('@cf/meta/llama-3.2-11b-vision-instruct', {
        image: [...bytes], max_tokens: 24, temperature: 0,
        prompt: definition + ' Reply with exactly one token: DIALOGUE, NO_DIALOGUE, or UNCERTAIN.'
      });
      const label = String(out?.response || '').trim();
      const dialogueStatus = ({ NO_DIALOGUE: 'no_dialogue', DIALOGUE: 'dialogue' })[label];
      return jsonResponse({ dialogueStatus: typeof dialogueStatus === 'string' ? dialogueStatus : 'uncertain' });
    } catch (e) {
      return aiLimitResponse(e) || jsonResponse({ error: String(e?.message || e) }, 500);
    }
  }
  if (Number.isInteger(body.cropCount) && body.cropCount >= 2 && body.cropCount <= 4) {
    const count = body.cropCount;
    try {
      const result = await structuredVision(env, String(body.image), 'This contact sheet has ' + count +
        ' numbered comic crops arranged left to right, then top to bottom. Ignore the large index labels. Do not merge crops. Return a JSON object with a crops array of ' + count +
        ' entries with keys index, status and text. Index starts at 1. For clear speech/captions transcribe exactly and use dialogue. For unmistakable plain artwork or credits only, use no_dialogue and empty text. For uncertain, partial, or blurry text, use uncertain and empty text. Never invent text. Output every index once.', 640);
      const rows = result?.crops;
      if (!Array.isArray(rows) || rows.length !== count || new Set(rows.map(row => row?.index)).size !== count
          || rows.some(row => !Number.isInteger(row?.index) || row.index < 1 || row.index > count)) {
        return jsonResponse({ crops: [] });
      }
      return jsonResponse({ crops: rows.map(row => {
        const text = normalizeOcr(row.text);
        const status = row.status === 'dialogue' && text ? 'dialogue'
          : row.status === 'no_dialogue' && !text ? 'no_dialogue' : 'uncertain';
        return { index: row.index, status, text: status === 'dialogue' ? text : '' };
      }) });
    } catch (e) {
      return aiLimitResponse(e) || jsonResponse({ error: String(e?.message || e) }, 500);
    }
  }
  const combined = body.translate === true && body.prompt !== 'agree';
  const transcriptionPrompt = 'Transcribe only clearly visible text inside the speech balloon or story caption in this comic crop. Copy spelling, punctuation, and digits without guessing or completing clipped words. Never invent dialogue in artwork. If the crop is artwork, a logo, a site credit, or does not contain legible story text, output EMPTY. Otherwise output only the exact text, without markdown or explanations.';
  const prompt = combined
    ? 'Read the clearly visible dialogue or story caption in this crop and translate it into Thai. Preserve meaning, speaker, names and numbers. Do not infer text from characters or artwork, guess clipped words, or translate logos and site credits. Return only JSON with string fields text (exact transcription) and translated (Thai). If no story text is legible return both fields empty.' + translationContext(body)
    : body.prompt === 'agree' ? 'agree' : transcriptionPrompt;
  try {
    const out = await env.AI.run('@cf/meta/llama-3.2-11b-vision-instruct', {
      prompt, image: [...bytes], max_tokens: combined ? 400 : 200, temperature: 0
    });
    let text = String(out.response || '').trim();
    if (combined) {
      let result;
      try { result = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, '')); }
      catch { /* Gracefully fall back when the model did not return JSON. */ }
      if (typeof result?.text === 'string') {
        const source = normalizeOcr(result.text);
        const thai = typeof result.translated === 'string' ? result.translated.trim() : '';
        return jsonResponse({ text: source, translated: source && verifiedTranslation(source, thai, body.glossary) ? thai : '' });
      }
      const fallback = await env.AI.run('@cf/meta/llama-3.2-11b-vision-instruct', {
        prompt: transcriptionPrompt, image: [...bytes], max_tokens: 200, temperature: 0
      });
      text = String(fallback.response || '').trim();
    }
    text = text
      .replace(/^\*\*[^*\n]+\*\*\s*/g, '')
      .replace(/^(?:the text(?: in (?:the|this) (?:image|speech bubble))?(?: reads| says| is)?|transcription|speech bubble text|dialogue)\s*:\s*/i, '')
      .replace(/^\s*[-*•]\s+/gm, '')
      .replace(/^["'“”`]+|["'“”`]+$/g, '')
      .trim();
    return jsonResponse({ text: normalizeOcr(text) });
  } catch (e) {
    return aiLimitResponse(e) || jsonResponse({ error: String(e?.message || e) }, 500);
  }
}

function translationContext(body) {
  const tones = {
    shonen: 'energetic action', adult_18: 'intimate adult dialogue', comedy: 'playful comic timing',
    shojo: 'gentle romantic', seinen: 'grounded mature', fantasy: 'fantasy adventure'
  };
  const terms = (Array.isArray(body.glossary) ? body.glossary : [])
    .filter(term => typeof term?.source === 'string' && typeof term.target === 'string')
    .filter(term => term.source && term.target && (!body.q || body.q.toLowerCase().includes(term.source.toLowerCase()) || body.q.includes(term.target)))
    .map(term => [term.source.slice(0,120), term.target.slice(0,120)]);
  return ' Keep the original speaker, listener, social rank, politeness and emotion. Use a ' + (tones[body.tone] || 'natural conversational') +
    ' style only where it fits the source. Use these source/Thai name pairs exactly: ' + JSON.stringify(terms).slice(0,6000);
}

const THAI_TRANSLATION_RULES = [
  'Translate the original comic text into concise, idiomatic modern Thai.',
  'Preserve meaning: do not omit or add details, objects, qualifiers, or negation.',
  'Preserve every digit-based number and quantity, as written; do not invent numbers.',
  'Use approved glossary spellings for names and terms; transliterate other names consistently.',
  'Use natural Thai word order and honorifics; do not force rude or gendered pronouns.',
  'ถอดเป็นภาษาไทยที่คนพูดจริง ไม่ใช้สำนวนแปลตรงตัว เลือกคำกริยาและลักษณนามให้ตรงสิ่งของ รักษาคำปฏิเสธ น้ำเสียงและความสัมพันธ์ตามต้นฉบับ',
  'Translate each bubble separately in its original order. ' +
    'Copy [[[B]]] exactly once between neighboring bubbles, never before the first or after the last.',
  'Return only the translation without Markdown or commentary.'
].join(' ');

function splitBubbles(text) {
  return String(text).split(/\[\[\[\s*B\s*\]\]\]/g).map(s => s.trim());
}

function normalizedNumbers(text) {
  return text.replace(/[๐-๙]/g, x => String(x.charCodeAt(0) - 0x0e50))
    .replace(/[−–]/g, '-').replace(/(?<=\d),(?=\d{3}\b)/g, '');
}

function digitsUsed(text) {
  return (normalizedNumbers(text).match(/-?\d+(?:\.\d+)?/g) || []).sort().join('|');
}

function hasGlossaryTerm(text, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const left = /^[a-z0-9_]/i.test(term) ? '(?:^|[^a-z0-9_])' : '';
  const right = /[a-z0-9_]$/i.test(term) ? '(?![a-z0-9_])' : '';
  return new RegExp(left + escaped + right, 'i').test(text);
}
function verifiedTranslation(source, target, glossary) {
  const terms = (Array.isArray(glossary) ? glossary : []).slice(0, 150)
    .filter(t => typeof t?.source === 'string' && typeof t.target === 'string')
    .map(t => [t.source.trim(), t.target.trim()])
    .filter(([original, desired]) => original && desired && original.length <= 120 && desired.length <= 120)
    .sort((a, b) => b[0].length - a[0].length);
  const from = splitBubbles(source);
  const to = splitBubbles(target);
  return from.length === to.length && to.every((value, i) => {
    if (!value || /^(```|(?:Here is|Translation:)\b)/i.test(value)) return false;
    if (digitsUsed(value) !== digitsUsed(from[i])) return false;
    // A contrast like "12, not 20" is not preserved just because both digits survived.
    for (const [, excluded] of normalizedNumbers(from[i]).matchAll(/\bnot\s+(-?\d+(?:\.\d+)?)/gi)) {
      const tail = normalizedNumbers(value).match(/ไม่(?:ใช่|เอา|ต้อง(?:เอา|นำ|หยิบ|ใช้)?|ถึง|เกิน)?\s*(?:จำนวน\s*)?(-?\d+(?:\.\d+)?)(?![\d.])/g) || [];
      if (!tail.some(phrase => digitsUsed(phrase) === excluded)) return false;
    }
    for (const [term, spelling] of terms) {
      if (hasGlossaryTerm(from[i], spelling) && !hasGlossaryTerm(value, spelling)) return false;
      if (!hasGlossaryTerm(from[i], term)) continue;
      // A longer matching entry can supply the spelling of a shorter nested term.
      const covered = terms.some(([longTerm, longSpelling]) => longTerm.length > term.length
        && hasGlossaryTerm(longTerm, term) && hasGlossaryTerm(from[i], longTerm)
        && hasGlossaryTerm(value, longSpelling));
      if (!covered && !hasGlossaryTerm(value, spelling)) return false;
    }
    if (/[\u0E01-\u0E2E][A-Za-z]{2,}|[A-Za-z]{2,}[\u0E01-\u0E2E]/u.test(value)) return false;
    return /[\u0E01-\u0E59]/u.test(value) || !/[\p{L}]/u.test(from[i]);
  });
}

async function handleTranslate(request, env) {
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'bad json' }, 400); }
  const q = String(body.q || '').trim();
  if (!q) return jsonResponse({ translated: '' });

  // 1. Prefer Cloudflare Workers AI (natural Thai manga dialogue, no Google 429)
  if (env.AI) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const model = attempt === 0 ? '@cf/aisingapore/gemma-sea-lion-v4-27b-it' : '@cf/meta/llama-3.1-8b-instruct-fast';
        const out = await env.AI.run(model, {
          messages: [
            { role: 'system', content: THAI_TRANSLATION_RULES + translationContext({...body, q}) +
              (attempt ? ' Double-check every glossary spelling, number and bubble separator before returning.' : '') },
            { role: 'user', content: q }
          ],
          max_tokens: 600,
          temperature: attempt ? 0 : 0.1
        });
        const translated = String(out?.response || '').trim();
        if (verifiedTranslation(q, translated, body.glossary)) return jsonResponse({ translated });
      } catch (e) {
        const limited = aiLimitResponse(e);
        if (limited) return limited;
        // Try the existing model when the preferred model is unavailable.
      }
    }
  }

  // Translate fallback bubbles separately so the provider cannot alter or merge separators.
  const sl = String(body.sl || 'auto').trim() || 'auto';
  const tl = String(body.tl || 'th').trim() || 'th';
  const pieces = splitBubbles(q);
  if (pieces.length > 12) return jsonResponse({ error: 'too many bubbles' }, 400);
  try {
    const terms = (Array.isArray(body.glossary) ? body.glossary : []).slice(0, 150)
      .filter(t => typeof t?.source === 'string' && typeof t.target === 'string')
      .map(t => [t.source.trim(), t.target.trim()])
      .filter(([original, desired]) => original && desired && original.length <= 120 && desired.length <= 120)
      .sort((a, b) => b[0].length - a[0].length);

    function withGlossary(text) {
      const output = [];
      for (let i = 0; i < text.length;) {
        const term = terms.find(([source]) => {
          const candidate = text.slice(i, i + source.length);
          if (candidate.toLowerCase() !== source.toLowerCase()) return false;
          if (/^[a-z0-9_]/i.test(source) && /[a-z0-9_]/i.test(text[i - 1] || '')) return false;
          return !/[a-z0-9_]$/i.test(source) || !/[a-z0-9_]/i.test(text[i + source.length] || '');
        });
        if (term) { output.push(term[1]); i += term[0].length; }
        else output.push(text[i++]);
      }
      return output.join('');
    }

    const translated = [];
    for (let i = 0; i < pieces.length; i += 3) {
      translated.push(...await Promise.all(pieces.slice(i, i + 3).map(async(piece) => {
        const url = new URL('https://translate.googleapis.com/translate_a/single');
        url.search = new URLSearchParams({ client: 'gtx', sl, tl, dt: 't', q: withGlossary(piece) }).toString();
        const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (!res.ok) throw new Error('gtx ' + res.status);
        const json = await res.json();
        const value = Array.isArray(json?.[0]) ? json[0].map(seg => seg?.[0] || '').join('').trim() : '';
        return withGlossary(value);
      })));
    }
    const joined = translated.join('\n[[[B]]]\n');
    if (!verifiedTranslation(q, joined, body.glossary)) {
      return jsonResponse({ error: 'translation needs retry; glossary, quantities, or bubble formatting did not match' }, 502);
    }
    return jsonResponse({ translated: joined });
  } catch (e) {
    return jsonResponse({ error: String(e?.message || e) }, 502);
  }
}

export default {
  async fetch(request, env) {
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
          title: extracted.title,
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

        const imgRes = await fetch(imgUrl, { headers, redirect: 'follow' });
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
