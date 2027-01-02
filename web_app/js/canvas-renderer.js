import {restoreInk} from './reading-art.js';
/**
 * MangaThai X — On-Device Canvas Cleaner & Thai Manga Typesetter
 * Uses native Intl.Segmenter('th') for authentic Thai word wrapping (zero Python server needed!)
 */

import { isCorruptedLegacyFallbackBubble } from './translation-reliability.js';
import { FONT_PRESETS } from './slang.js';

const thaiSegmenter =
  typeof Intl !== 'undefined' && Intl.Segmenter
    ? new Intl.Segmenter('th', { granularity: 'word' })
    : null;

const graphemeSegmenter =
  typeof Intl !== 'undefined' && Intl.Segmenter
    ? new Intl.Segmenter('th', { granularity: 'grapheme' })
    : null;

const TRAILING_STICKY_RE = /^[!?.,…ๆฯ)"'”’»\]}%]+$/;
const OPENING_STICKY_RE = /^[(["'“‘«]+$/;

/**
 * Segment Thai + mixed text into wrappable tokens using native browser Thai word segmentation,
 * keeping Thai marks/punctuation like !, ?, ๆ, ... attached cleanly so lines never start with orphaned marks.
 */
export function segmentThaiWords(text) {
  if (!text) return [];
  const rawTokens = thaiSegmenter
    ? Array.from(thaiSegmenter.segment(text), (s) => s.segment)
    : text.match(/\s+|[\u0E40-\u0E44]?[\u0E01-\u0E2E][\u0E30-\u0E3A\u0E45-\u0E4E]*|[^\s\u0E00-\u0E7F]+|./gu) || [];

  const out = [];
  let pendingPrefix = '';

  for (const tok of rawTokens) {
    if (!tok) continue;
    if (OPENING_STICKY_RE.test(tok)) {
      pendingPrefix += tok;
      continue;
    }
    if (TRAILING_STICKY_RE.test(tok) && out.length > 0) {
      if (out.length >= 2 && /^\s+$/.test(out[out.length - 1])) {
        const ws = out.pop();
        out[out.length - 1] += ws + tok;
      } else {
        out[out.length - 1] += tok;
      }
      continue;
    }
    if (pendingPrefix && !/^\s+$/.test(tok)) {
      out.push(pendingPrefix + tok);
      pendingPrefix = '';
    } else if (pendingPrefix) {
      out.push(pendingPrefix);
      pendingPrefix = '';
      out.push(tok);
    } else {
      out.push(tok);
    }
  }
  if (pendingPrefix) {
    if (out.length > 0) out[out.length - 1] += pendingPrefix;
    else out.push(pendingPrefix);
  }
  // Some ICU dictionaries split เหรอ and วันนี้ at awkward line breaks.
  for (let i = out.length - 1; i > 0; i--) {
    if ((out[i-1] === 'เห' && /^รอ[!?….]*$/u.test(out[i])) ||
        (out[i-1] === 'วัน' && /^นี้[!?….]*$/u.test(out[i])))
      out.splice(i-1, 2, out[i-1] + out[i]);
  }
  // Keep short negations and polite endings with the word they modify.
  for (let i = out.length - 1; i > 0; i--) {
    if ((/^(?:ไม่|อย่า|ยัง|นะ)$/.test(out[i-1]) || /^(?:ครับ|ค่ะ|คะ|นะคะ|นะครับ|น่ะค่ะ|น่ะครับ)[!?….]*$/.test(out[i]))
        && !/\s/.test(out[i-1] + out[i]) && out[i-1].length + out[i].length <= 14) {
      out.splice(i-1, 2, out[i-1] + out[i]);
    }
  }
  // A pause may be followed by a space before the final polite particle.
  for (let i=out.length-1;i>=2;i--) {
    if (/^(?:น่ะ|นะ)?(?:ค่ะ|ครับ|คะ)[!?….]*$/u.test(out[i]) && /^\s+$/u.test(out[i-1])
        && out[i-2].length <= 12 && !/[.!?…]$/u.test(out[i-2])) {
      out.splice(i-2,3,out[i-2]+out[i-1]+out[i]);
    }
  }
  return out;
}

/**
 * Split an overlong token cleanly by Thai visual syllable units so leading vowels (เ แ โ ไ ใ),
 * following spacing vowels/marks (ะ า ำ ๆ ฯ ฯลฯ), tone marks, and sticky punctuation never orphan.
 */
const THAI_LEAD_VOWEL_RE = /^[\u0E40-\u0E44(["'“‘«]+$/;
const THAI_FOLLOW_ATTACH_RE = /^[\u0E2F\u0E30-\u0E3A\u0E45-\u0E4E!?.,…)"'”’»\]}%]+$/;

export function splitLongToken(ctx, token, maxWidth) {
  const rawGraphemes = graphemeSegmenter
    ? Array.from(graphemeSegmenter.segment(token), (s) => s.segment)
    : Array.from(token);
  const units = [];
  let pendingLead = '';
  for (const g of rawGraphemes) {
    if (!g) continue;
    if (THAI_LEAD_VOWEL_RE.test(g)) {
      pendingLead += g;
      continue;
    }
    if (THAI_FOLLOW_ATTACH_RE.test(g) && units.length > 0 && !pendingLead) {
      units[units.length - 1] += g;
      continue;
    }
    units.push(pendingLead + g);
    pendingLead = '';
  }
  if (pendingLead) {
    if (units.length > 0) units[units.length - 1] += pendingLead;
    else units.push(pendingLead);
  }

  const parts = [];
  let cur = '';
  for (const u of units) {
    const cand = cur + u;
    if (ctx.measureText(cand).width <= maxWidth || !cur) {
      cur = cand;
    } else {
      parts.push(cur);
      cur = u;
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

/**
 * Wrap text into lines that fit maxWidth on a Canvas 2D context, reporting whether any token had to be mid-split.
 */
export function wrapTextLinesWithInfo(ctx, text, maxWidth) {
  const paragraphs = String(text || '').split(/\r?\n/);
  const lines = [];
  let hadForcedSplit = false;

  for (const para of paragraphs) {
    const tokens = segmentThaiWords(para.trim());
    if (!tokens.length) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const tok of tokens) {
      const candidate = current + tok;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else if (!current) {
        const parts = splitLongToken(ctx, tok.trimStart(), maxWidth);
        if (parts.length > 1) hadForcedSplit = true;
        for (let p = 0; p < parts.length - 1; p++) {
          if (parts[p].trim()) lines.push(parts[p].trim());
        }
        current = parts[parts.length - 1] || '';
      } else {
        if (current.trim()) lines.push(current.trim());
        const tokTrim = tok.trimStart();
        if (ctx.measureText(tokTrim).width > maxWidth) {
          const parts = splitLongToken(ctx, tokTrim, maxWidth);
          if (parts.length > 1) hadForcedSplit = true;
          for (let p = 0; p < parts.length - 1; p++) {
            if (parts[p].trim()) lines.push(parts[p].trim());
          }
          current = parts[parts.length - 1] || '';
        } else {
          current = tokTrim;
        }
      }
    }
    if (current.trim()) lines.push(current.trim());
  }
  return { lines, hadForcedSplit };
}

/**
 * Wrap text into lines that fit maxWidth on a Canvas 2D context.
 */
export function wrapTextLines(ctx, text, maxWidth) {
  return wrapTextLinesWithInfo(ctx, text, maxWidth).lines;
}

/**
 * Balance multi-line text so the bottom line isn't a tiny orphan word when a slightly narrower width keeps the same line count.
 */
export function balanceWrappedLines(ctx, text, maxWidth, baseLines) {
  if (!Array.isArray(baseLines) || baseLines.length < 2) return baseLines;
  let best = baseLines;
  const score = lines => lines.reduce((sum,line,i) => {
    const width = ctx.measureText(line).width / Math.max(1,maxWidth);
    const boundary = i && /^(?:ค่ะ|ครับ|คะ|น่ะ|นะ|ๆ|[!?….,])/u.test(line.trimStart());
    const dangling = i < lines.length - 1 && /(?:เพราะ|แต่|และ|จะ|จะต้อง|ถ้า|หรือ|โดน|ถูก|แค่|โดนทำ)$/.test(line.trimEnd());
    const connector = i<lines.length-1 && /ว่า$/u.test(line) && !/^จะ/u.test(lines[i+1]);
    const pause = i<lines.length-1 && /(?:…|\.{3}|[!?])$/u.test(line.trimEnd());
    return sum + (1-width)**2 - (pause ? .18 : 0) + (boundary ? 3 : 0) + (dangling || connector ? 1 : 0);
  },0);
  for (const factor of [0.94, 0.88, 0.78]) {
    const candInfo = wrapTextLinesWithInfo(ctx, text, maxWidth * factor);
    const cand = candInfo.lines;
    if (
      !candInfo.hadForcedSplit &&
      cand.length === baseLines.length &&
      cand.every((l) => ctx.measureText(l).width <= maxWidth)
    ) {
      if (score(cand) < score(best)) best = cand;
    }
  }
  // For two short lines, consider every legal break. Shrinking the
  // wrap width alone misses a longer second line after a pause.
  if (baseLines.length===2 && text.length<=140 && !/[\r\n]/.test(text) && /[ก-๙]/u.test(text)) {
    const tokens=segmentThaiWords(text);
    let bestScore=score(best);
    for (let i=1;i<tokens.length;i++) {
      if (!tokens[i-1].trim()) continue;
      const before=tokens.slice(0,i).join('').trim(), after=tokens.slice(i).join('').trim();
      if (!after || !before || ctx.measureText(before).width>maxWidth || ctx.measureText(after).width>maxWidth) continue;
      const candidate=[before,after];
      const cost=score(candidate);
      if (cost<bestScore) { best=candidate; bestScore=cost; }
    }
  }
  return best;
}

/**
 * Sample perimeter pixels of a bounding box to automatically guess bubble background & text colors.
 */
export function sampleBubbleColors(ctx, x, y, w, h, canvasW, canvasH) {
  try {
    const sx = Math.max(0, Math.floor(x));
    const sy = Math.max(0, Math.floor(y));
    const sw = Math.min(canvasW - sx, Math.max(4, Math.floor(w)));
    const sh = Math.min(canvasH - sy, Math.max(4, Math.floor(h)));
    const data = ctx.getImageData(sx, sy, sw, sh).data;

    let rSum = 0, gSum = 0, bSum = 0, count = 0;
    const stepX = Math.max(1, Math.floor(sw / 16));
    const stepY = Math.max(1, Math.floor(sh / 16));

    // Sample pixels near the inside perimeter of the bubble
    for (let px = 0; px < sw; px += stepX) {
      for (const py of [1, Math.max(0, sh - 2)]) {
        const idx = (py * sw + px) * 4;
        rSum += data[idx];
        gSum += data[idx + 1];
        bSum += data[idx + 2];
        count++;
      }
    }
    for (let py = 0; py < sh; py += stepY) {
      for (const px of [1, Math.max(0, sw - 2)]) {
        const idx = (py * sw + px) * 4;
        rSum += data[idx];
        gSum += data[idx + 1];
        bSum += data[idx + 2];
        count++;
      }
    }
    if (!count) return { bgColor: '#ffffff', textColor: '#111111' };

    const r = Math.round(rSum / count);
    const g = Math.round(gSum / count);
    const b = Math.round(bSum / count);
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;

    // Measure color uniformity & chroma around perimeter to distinguish speech bubbles from colorful artwork
    let varSum = 0;
    for (let px = 0; px < sw; px += stepX) {
      for (const py of [1, Math.max(0, sh - 2)]) {
        const idx = (py * sw + px) * 4;
        varSum += ((data[idx] - r) ** 2 + (data[idx + 1] - g) ** 2 + (data[idx + 2] - b) ** 2) / 3;
      }
    }
    const stdDev = Math.sqrt(varSum / Math.max(1, count / 2));
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    const isUniform = stdDev < 28 && chroma < 34;

    if (luminance > 210) {
      return { bgColor: '#ffffff', textColor: '#111111', isUniform };
    }
    if (luminance < 50) {
      return { bgColor: '#111111', textColor: '#ffffff', isUniform };
    }
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    return {
      bgColor: hex,
      textColor: luminance > 135 ? '#111111' : '#ffffff',
      isUniform
    };
  } catch {
    return { bgColor: '#ffffff', textColor: '#111111', isUniform: true };
  }
}

function parseHexColorInfo(hex) {
  const m = String(hex || '').trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return null;
  const v = parseInt(m[1], 16);
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  return {
    lum,
    chroma,
    isNeutralBubble: (lum >= 220 && chroma <= 26) || (lum <= 52 && chroma <= 34)
  };
}

function medianChannel(arr) {
  if (!arr.length) return 255;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function medianSmoothEdge(samples) {
  const n = samples.length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const rs = [], gs = [], bs = [];
    const lo = Math.max(0, i - 3);
    const hi = Math.min(n - 1, i + 3);
    for (let k = lo; k <= hi; k++) {
      rs.push(samples[k][0]);
      gs.push(samples[k][1]);
      bs.push(samples[k][2]);
    }
    out[i] = [medianChannel(rs), medianChannel(gs), medianChannel(bs)];
  }
  return out;
}

/**
 * Seamlessly erase original foreign text by reconstructing the surrounding panel/bubble background:
 * - 'ellipse': inset elliptical ring trimmed-median sampling (stays cleanly inside dark bubble strokes)
 * - 'seamless': 4-edge median-smoothed bilinear interpolation with smoothstep feathering
 *               and contrast-masked ink removal on detailed artwork
 */
export function eraseRegionSeamlessly(ctx, x, y, w, h, imgW, imgH, mode = 'seamless', opts = {}) {
  try {
    if (mode === 'ellipse' || mode === 'rounded') {
      const sx = Math.max(0, Math.floor(x));
      const sy = Math.max(0, Math.floor(y));
      const sw = Math.min(imgW - sx, Math.max(8, Math.floor(w)));
      const sh = Math.min(imgH - sy, Math.max(8, Math.floor(h)));
      const data = ctx.getImageData(sx, sy, sw, sh).data;
      const cx = sw / 2;
      const cy = sh / 2;
      const rx = Math.max(2, sw * 0.41);
      const ry = Math.max(2, sh * 0.41);
      const ring = [];
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        const px = Math.min(sw - 1, Math.max(0, Math.round(cx + rx * Math.cos(a))));
        const py = Math.min(sh - 1, Math.max(0, Math.round(cy + ry * Math.sin(a))));
        const idx = (py * sw + px) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        ring.push({ l: 0.299 * r + 0.587 * g + 0.114 * b, r, g, b });
      }
      ring.sort((a, b) => a.l - b.l);
      const lo = Math.floor(ring.length * 0.2);
      const hi = Math.max(lo + 1, Math.ceil(ring.length * 0.8));
      const mid = ring.slice(lo, hi);
      const r = medianChannel(mid.map((p) => p.r));
      const g = medianChannel(mid.map((p) => p.g));
      const b = medianChannel(mid.map((p) => p.b));
      const avgLum = 0.299 * r + 0.587 * g + 0.114 * b;
      const bgHex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

      ctx.save();
      ctx.fillStyle = bgHex;
      ctx.shadowColor = bgHex;
      ctx.shadowBlur = Math.min(4, Math.max(1.5, Math.min(w, h) * 0.025));
      if (mode === 'ellipse') {
        ctx.beginPath();
        ctx.ellipse(x + w / 2, y + h / 2, Math.max(4, w * 0.475), Math.max(4, h * 0.475), 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const padIn = Math.min(3, Math.min(w, h) * 0.04);
        const rad = Math.min(w, h) * 0.18;
        roundRect(ctx, x + padIn, y + padIn, Math.max(6, w - padIn * 2), Math.max(6, h - padIn * 2), rad);
        ctx.fill();
      }
      ctx.restore();
      return { avgLum, bgHex };
    }

    const pad = 6;
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(imgW, Math.ceil(x + w));
    const y1 = Math.min(imgH, Math.ceil(y + h));
    const px0 = Math.max(0, x0 - pad);
    const py0 = Math.max(0, y0 - pad);
    const px1 = Math.min(imgW, x1 + pad);
    const py1 = Math.min(imgH, y1 + pad);
    const pw = px1 - px0;
    const ph = py1 - py0;
    if (pw < 8 || ph < 8) return null;

    const imgData = ctx.getImageData(px0, py0, pw, ph);
    const data = imgData.data;
    const bx0 = x0 - px0;
    const by0 = y0 - py0;
    const bx1 = x1 - px0;
    const by1 = y1 - py0;
    const bw = Math.max(1, bx1 - bx0);
    const bh = Math.max(1, by1 - by0);

    const getPx = (px, py) => {
      const cx = Math.min(pw - 1, Math.max(0, px));
      const cy = Math.min(ph - 1, Math.max(0, py));
      const idx = (cy * pw + cx) * 4;
      return [data[idx], data[idx + 1], data[idx + 2]];
    };

    const topRow = Math.max(0, by0 - 3);
    const botRow = Math.min(ph - 1, by1 + 2);
    const leftCol = Math.max(0, bx0 - 3);
    const rightCol = Math.min(pw - 1, bx1 + 2);

    const rawTop = [];
    const rawBot = [];
    for (let ix = 0; ix < bw; ix++) {
      rawTop.push(getPx(bx0 + ix, topRow));
      rawBot.push(getPx(bx0 + ix, botRow));
    }
    const rawLeft = [];
    const rawRight = [];
    for (let iy = 0; iy < bh; iy++) {
      rawLeft.push(getPx(leftCol, by0 + iy));
      rawRight.push(getPx(rightCol, by0 + iy));
    }

    const rawPerim = [...rawTop, ...rawBot, ...rawLeft, ...rawRight];
    const perimSorted = rawPerim
      .map((rgb) => ({ rgb, l: 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] }))
      .sort((a, b) => a.l - b.l);
    const pLo = Math.floor(perimSorted.length * 0.25);
    const pHi = Math.max(pLo + 1, Math.ceil(perimSorted.length * 0.75));
    const pMid = perimSorted.slice(pLo, pHi);
    const medRgb = [
      medianChannel(pMid.map((p) => p.rgb[0])),
      medianChannel(pMid.map((p) => p.rgb[1])),
      medianChannel(pMid.map((p) => p.rgb[2]))
    ];
    const pMeanLum = pMid.reduce((s, p) => s + p.l, 0) / Math.max(1, pMid.length);
    const pStd = Math.sqrt(pMid.reduce((s, p) => s + (p.l - pMeanLum) ** 2, 0) / Math.max(1, pMid.length));

    const sanitizeEdge = (samples) => {
      if (pStd >= 45) return samples;
      return samples.map((rgb) => {
        const diff = Math.abs(rgb[0] - medRgb[0]) + Math.abs(rgb[1] - medRgb[1]) + Math.abs(rgb[2] - medRgb[2]);
        return diff > 65 ? medRgb : rgb;
      });
    };

    const topEdge = medianSmoothEdge(sanitizeEdge(rawTop));
    const botEdge = medianSmoothEdge(sanitizeEdge(rawBot));
    const leftEdge = medianSmoothEdge(sanitizeEdge(rawLeft));
    const rightEdge = medianSmoothEdge(sanitizeEdge(rawRight));

    const allEdges = [...topEdge, ...botEdge, ...leftEdge, ...rightEdge];
    let lumSum = 0, rSum = 0, gSum = 0, bSum = 0;
    const lums = new Float32Array(allEdges.length);
    for (let i = 0; i < allEdges.length; i++) {
      const [er, eg, eb] = allEdges[i];
      rSum += er; gSum += eg; bSum += eb;
      const l = 0.299 * er + 0.587 * eg + 0.114 * eb;
      lums[i] = l;
      lumSum += l;
    }
    const cnt = Math.max(1, allEdges.length);
    const avgLum = lumSum / cnt;
    const meanR = rSum / cnt;
    const meanG = gSum / cnt;
    const meanB = bSum / cnt;
    let varSum = 0;
    let colorVarSum = 0;
    for (let i = 0; i < allEdges.length; i++) {
      varSum += (lums[i] - avgLum) ** 2;
      const [er, eg, eb] = allEdges[i];
      colorVarSum += ((er - meanR) ** 2 + (eg - meanG) ** 2 + (eb - meanB) ** 2) / 3;
    }
    const edgeStdDev = Math.sqrt(varSum / cnt);
    const edgeColorStd = Math.sqrt(colorVarSum / cnt);

    const bgHex = `#${[
      Math.round(meanR),
      Math.round(meanG),
      Math.round(meanB)
    ].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

    const interpR = new Float32Array(bw * bh);
    const interpG = new Float32Array(bw * bh);
    const interpB = new Float32Array(bw * bh);
    const forceFullBox = Boolean(opts?.fullBox);
    let isBusyArt = !forceFullBox && (edgeStdDev > 24 || edgeColorStd > 14);
    if (!forceFullBox && !isBusyArt) {
      const meanChroma = Math.max(meanR, meanG, meanB) - Math.min(meanR, meanG, meanB);
      if (meanChroma < 22) {
        const stride = Math.max(2, Math.min(3, Math.floor(Math.min(bw, bh) / 12) || 2));
        let totalSamp = 0;
        let vibrantSamp = 0;
        for (let iy = 1; iy < bh - 1; iy += stride) {
          for (let ix = 1; ix < bw - 1; ix += stride) {
            const idx = ((by0 + iy) * pw + (bx0 + ix)) * 4;
            const r = data[idx], g = data[idx + 1], b = data[idx + 2];
            if (Math.max(r, g, b) - Math.min(r, g, b) > 52) vibrantSamp++;
            totalSamp++;
          }
        }
        if (totalSamp > 0 && vibrantSamp / totalSamp > 0.08) {
          isBusyArt = true;
        }
      }
    }
    const inkMask = isBusyArt ? new Uint8Array(bw * bh) : null;

    for (let iy = 0; iy < bh; iy++) {
      const v = bh > 1 ? iy / (bh - 1) : 0.5;
      const [lr, lg, lb] = leftEdge[iy];
      const [rr, rg, rb] = rightEdge[iy];
      const dy = Math.min(iy, bh - 1 - iy) + 1;
      for (let ix = 0; ix < bw; ix++) {
        const u = bw > 1 ? ix / (bw - 1) : 0.5;
        const [tr, tg, tb] = topEdge[ix];
        const [br, bg, bb] = botEdge[ix];
        const dx = Math.min(ix, bw - 1 - ix) + 1;

        const hr = lr * (1 - u) + rr * u;
        const hg = lg * (1 - u) + rg * u;
        const hb = lb * (1 - u) + rb * u;

        const vr = tr * (1 - v) + br * v;
        const vg = tg * (1 - v) + bg * v;
        const vb = tb * (1 - v) + bb * v;

        const wx = 1 / dx;
        const wy = 1 / dy;
        const wSum = wx + wy;
        const ir = (hr * wx + vr * wy) / wSum;
        const ig = (hg * wx + vg * wy) / wSum;
        const ib = (hb * wx + vb * wy) / wSum;

        const k = iy * bw + ix;
        interpR[k] = ir;
        interpG[k] = ig;
        interpB[k] = ib;

        if (isBusyArt) {
          const idx = ((by0 + iy) * pw + (bx0 + ix)) * 4;
          const dist = Math.hypot(data[idx] - ir, data[idx + 1] - ig, data[idx + 2] - ib);
          // Keep saturated artwork when removing neutral black/white lettering.
          const chroma = Math.max(data[idx],data[idx+1],data[idx+2])-Math.min(data[idx],data[idx+1],data[idx+2]);
          if (dist > 44 && chroma < 60) inkMask[k] = 1;
        }
      }
    }

    let dilatedMask = inkMask;
    if (isBusyArt && inkMask) {
      dilatedMask = new Uint8Array(bw * bh);
      for (let iy = 0; iy < bh; iy++) {
        for (let ix = 0; ix < bw; ix++) {
          if (!inkMask[iy * bw + ix]) continue;
          for (let oy = Math.max(0, iy - 1); oy <= Math.min(bh - 1, iy + 1); oy++) {
            for (let ox = Math.max(0, ix - 1); ox <= Math.min(bw - 1, ix + 1); ox++) {
              dilatedMask[oy * bw + ox] = 1;
            }
          }
        }
      }
    }

    const featherMax = Number(opts?.featherPx) > 0 ? Number(opts.featherPx) : 6;
    const feather = Math.min(featherMax, Math.max(2, Math.min(bw, bh) * (forceFullBox ? 0.16 : 0.11)));
    for (let iy = 0; iy < bh; iy++) {
      for (let ix = 0; ix < bw; ix++) {
        const edgeDist = Math.min(ix, bw - 1 - ix, iy, bh - 1 - iy);
        const t = Math.min(1, Math.max(0, edgeDist / feather));
        const smoothAlpha = t * t * (3 - 2 * t);
        const k = iy * bw + ix;
        const blend = isBusyArt
          ? smoothAlpha * (dilatedMask[k] ? 0.96 : 0)
          : smoothAlpha;
        const idx = ((by0 + iy) * pw + (bx0 + ix)) * 4;
        data[idx] = Math.round(data[idx] * (1 - blend) + interpR[k] * blend);
        data[idx + 1] = Math.round(data[idx + 1] * (1 - blend) + interpG[k] * blend);
        data[idx + 2] = Math.round(data[idx + 2] * (1 - blend) + interpB[k] * blend);
      }
    }

    ctx.putImageData(imgData, px0, py0);
    return { avgLum, bgHex };
  } catch {
    return null;
  }
}

// A long strip spans many screens. A single automatic fill must stay
// small relative to the page width even if the model reported a white box.
function oversizedFill(w, h, pageWidth) {
  return w * h > .13 * pageWidth * pageWidth ||
    (h > .48 * pageWidth && w > .16 * pageWidth);
}

/**
 * Cleanly erase individual OCR line boxes inside a confirmed bubble without overflowing
 * across pinched waists, outer ink strokes, or surrounding black gutters.
 */
export function eraseBubbleLinesSafely(ctx, bubble, imgW, imgH) {
  const lines = bubble?.eraseLines;
  if (!ctx || !Array.isArray(lines) || !lines.length || !imgW || !imgH) return null;
  try {
    // On white paper the last italic capital, an accent or its dot may
    // sit entirely outside a tight OCR mask. Read the same guarded margin
    // used for grouping before any strokes have been removed.
    if (autoDialogue(bubble) && /\p{Script=Latin}{2}/u.test(bubble.original || '')) {
      const column=readPaperColumn(lines,imgW,imgH,(...rect)=>ctx.getImageData(...rect));
      if (column?.whitePaper) {
        // A shorter row can have much larger side bearings than the
        // others. Use the verified perimeter shared by all rows instead
        // of clipping to a fixed padding on each individual line.
        const {pixels,x,y}=column;
        pixels.data.fill(255);
        ctx.putImageData(pixels,x,y);
        return {avgLum:255,bgHex:'#ffffff'};
      }
    }
    const pxBoxes = lines
      .map((el) => {
        const x0 = Math.max(0, Math.floor((Number(el.xmin || 0) / 1000) * imgW) - 2);
        const y0 = Math.max(0, Math.floor((Number(el.ymin || 0) / 1000) * imgH) - 2);
        const x1 = Math.min(imgW, Math.ceil((Number(el.xmax || 0) / 1000) * imgW) + 2);
        const y1 = Math.min(imgH, Math.ceil((Number(el.ymax || 0) / 1000) * imgH) + 2);
        return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
      })
      .filter((b) => b.w >= 4 && b.h >= 4);
    if (!pxBoxes.length || pxBoxes.some(b => oversizedFill(b.w, b.h, imgW))) return null;

    let minX = imgW, minY = imgH, maxX = 0, maxY = 0;
    for (const b of pxBoxes) {
      if (b.x0 < minX) minX = b.x0;
      if (b.y0 < minY) minY = b.y0;
      if (b.x1 > maxX) maxX = b.x1;
      if (b.y1 > maxY) maxY = b.y1;
    }
    // OCR often stops just inside the last stroke. Search a narrow halo for
    // connected ink, but never flood through the border of a speech bubble.
    // Bold italic capitals can overhang a tight Latin OCR box by half a
    // line height. Grow the inspection area, not the area we paint.
    const latin = /\p{Script=Latin}{3}/u.test(bubble.original || '') &&
      !['sfx','sign'].includes(bubble.role) && bubble.kind !== 'sfx' && !bubble.manual;
    const overhang = latin ? pxBoxes.reduce((pad,box)=>Math.max(pad,Math.min(32,Math.ceil((box.h-4)*.65))),0) : 0;
    const halo = Math.max(overhang, Math.min(18, Math.max(6, Math.round(imgW*.014))));
    const rx0 = Math.max(0, minX - halo);
    const ry0 = Math.max(0, minY - halo);
    const rx1 = Math.min(imgW, maxX + halo);
    // A clipped Hangul syllable can leave detached strokes below the last
    // OCR row. Only inspect a small area inside a known speech balloon.
    const last = pxBoxes.find(box=>box.y1===maxY);
    const lineH = last.h-4;
    const checkTail = /[가-힣]/u.test(bubble.original || '') && lineH>=9 && lineH<=imgW*.1 &&
      ['ellipse','rounded'].includes(bubble.shape) && !bubble.manualShape && !bubble.manual &&
      !['sign','sfx'].includes(bubble.role) && bubble.kind!=='sfx' && Math.abs(bubble.angleDeg||0)<4;
    const tailBottom = checkTail ? Math.floor(Math.min(maxY+1.55*lineH,
      bubble.ymax*imgH/1000 - .25*lineH)) : maxY;
    const ry1 = Math.min(imgH, Math.max(maxY + halo,tailBottom+2));
    const rw = rx1 - rx0;
    const rh = ry1 - ry0;
    if (rw < 6 || rh < 6 || rw*rh>1_000_000) return null;

    const pixels = ctx.getImageData(rx0, ry0, rw, rh);
    const data = pixels.data;
    const insideAnyBox = (gx, gy) =>
      pxBoxes.some((b) => gx >= b.x0 && gx < b.x1 && gy >= b.y0 && gy < b.y1);

    const samples = [];
    for (const b of pxBoxes) {
      const topY = b.y0 - 2;
      const botY = b.y1 + 1;
      for (let gx = b.x0; gx < b.x1; gx += 2) {
        for (const gy of [topY, botY]) {
          if (gx < rx0 || gx >= rx1 || gy < ry0 || gy >= ry1 || insideAnyBox(gx, gy)) continue;
          const idx = ((gy - ry0) * rw + (gx - rx0)) * 4;
          const r = data[idx], g = data[idx + 1], bl = data[idx + 2];
          samples.push({ l: 0.299 * r + 0.587 * g + 0.114 * bl, r, g, b: bl });
        }
      }
      const leftX = b.x0 - 2;
      const rightX = b.x1 + 1;
      for (let gy = b.y0; gy < b.y1; gy += 2) {
        for (const gx of [leftX, rightX]) {
          if (gx < rx0 || gx >= rx1 || gy < ry0 || gy >= ry1 || insideAnyBox(gx, gy)) continue;
          const idx = ((gy - ry0) * rw + (gx - rx0)) * 4;
          const r = data[idx], g = data[idx + 1], bl = data[idx + 2];
          samples.push({ l: 0.299 * r + 0.587 * g + 0.114 * bl, r, g, b: bl });
        }
      }
    }
    if (samples.length < 8) return null;

    samples.sort((a, b) => a.l - b.l);
    const lo = Math.floor(samples.length * 0.20);
    const hi = Math.max(lo + 1, Math.ceil(samples.length * 0.80));
    // Heavy capitals can cross both sampling rows. If two thirds still
    // agree on the paper colour, exclude those strokes from the estimate.
    const paper = samples[Math.floor(samples.length/2)];
    const plain = latin && (paper.l>238 || paper.l<22) ? samples.filter(s =>
      Math.max(Math.abs(s.r-paper.r),Math.abs(s.g-paper.g),Math.abs(s.b-paper.b))<=8) : [];
    let mid = plain.length>=samples.length*2/3 ? plain : samples.slice(lo, hi);
    if (latin && plain.length < samples.length*2/3) {
      const outerSamples = [];
      const pushOuter = (gx, gy) => {
        if (gx < rx0 || gx >= rx1 || gy < ry0 || gy >= ry1) return;
        const idx = ((gy - ry0) * rw + (gx - rx0)) * 4;
        if (data[idx + 3] < 128) return;
        const red = data[idx], green = data[idx + 1], blue = data[idx + 2];
        outerSamples.push({ l: 0.299 * red + 0.587 * green + 0.114 * blue, r: red, g: green, b: blue });
      };
      for (let gx = rx0 + 1; gx <= rx1 - 2; gx += 2) {
        pushOuter(gx, ry0 + 1);
        pushOuter(gx, ry1 - 2);
      }
      for (let gy = ry0 + 1; gy <= ry1 - 2; gy += 2) {
        pushOuter(rx0 + 1, gy);
        pushOuter(rx1 - 2, gy);
      }
      if (outerSamples.length >= 12) {
        outerSamples.sort((a, b) => a.l - b.l);
        const outerPaper = outerSamples[outerSamples.length >> 1];
        if (outerPaper.l > 235 || outerPaper.l < 25) {
          const matchesPaper = (s) =>
            Math.max(Math.abs(s.r - outerPaper.r), Math.abs(s.g - outerPaper.g), Math.abs(s.b - outerPaper.b)) <= 12;
          const outerMatch = outerSamples.filter(matchesPaper);
          const innerMatch = samples.filter(matchesPaper);
          if (outerMatch.length >= outerSamples.length * 0.82 && innerMatch.length >= samples.length * 0.35) {
            mid = [...innerMatch, ...outerMatch];
          }
        }
      }
    }
    const mCnt = mid.length;
    let lSum = 0, rSum = 0, gSum = 0, bSum = 0;
    for (const s of mid) {
      lSum += s.l; rSum += s.r; gSum += s.g; bSum += s.b;
    }
    const meanL = lSum / mCnt;
    const meanR = rSum / mCnt;
    const meanG = gSum / mCnt;
    const meanB = bSum / mCnt;
    let varL = 0, varC = 0;
    for (const s of mid) {
      varL += (s.l - meanL) ** 2;
      varC += ((s.r - meanR) ** 2 + (s.g - meanG) ** 2 + (s.b - meanB) ** 2) / 3;
    }
    const stdL = Math.sqrt(varL / mCnt);
    const stdC = Math.sqrt(varC / mCnt);
    // A dark caption can span a gradient. Only select bright lettering
    // when the surrounding samples agree on the polarity of the text.
    const darkCaption = latin && samples[hi-1].l < 95 && stdC <= 24 && stdL <= 24;
    if (!darkCaption && (bubble.shape === 'seamless' ? stdL > 12 || stdC > 10 : stdL > 22 || stdC > 18)) return null;

    const r = medianChannel(mid.map((s) => s.r));
    const g = medianChannel(mid.map((s) => s.g));
    const b = medianChannel(mid.map((s) => s.b));
    const avgLum = 0.299 * r + 0.587 * g + 0.114 * b;
    const bgHex = '#'+[r,g,b].map(v=>v.toString(16).padStart(2,'0')).join('');
    const flat=stdC<=9 && (avgLum>=185 || avgLum<=65) && Math.max(r,g,b)-Math.min(r,g,b)<60;
    if (flat || darkCaption) {
      const count=rw*rh, ink=new Uint8Array(count), queue=new Int32Array(count);
      // On plain paper the antialiased fringe can be only a few shades
      // darker than the background. Keep the higher cutoff on textured art.
      const threshold=darkCaption && !flat ? 85 : Math.max(stdC<2 && (avgLum>245 || avgLum<20) ? 2 : 10,stdC*3);
      for(let k=0;k<count;k++) {
        const i=k*4, red=data[i], green=data[i+1], blue=data[i+2];
        if (!data[i+3] || Math.max(red,green,blue)-Math.min(red,green,blue)>60) continue;
        const delta=avgLum-(.299*red+.587*green+.114*blue);
        if ((avgLum>128?delta:-delta)>threshold) ink[k]=1;
      }
      // Visit each connected component once, including antialiased edges.
      // A component reaching the sample border may be part of the artwork.
      const collect = seed => {
        let end=1,x0=rw,x1=0,y0=rh,y1=0;
        queue[0]=seed;
        ink[seed]=2;
        for(let pos=0;pos<end;pos++) {
          const k=queue[pos], col=k%rw,row=Math.floor(k/rw);
          x0=Math.min(x0,col); x1=Math.max(x1,col);
          y0=Math.min(y0,row); y1=Math.max(y1,row);
          if (!col || !row || col===rw-1 || row===rh-1) continue;
          for(let ny=row-1;ny<=row+1;ny++) for(let nx=col-1;nx<=col+1;nx++) {
            const n=ny*rw+nx;
            if (ink[n]===1) { ink[n]=2; queue[end++]=n; }
          }
        }
        return {x0,x1,y0,y1,w:x1-x0+1,h:y1-y0+1,end};
      };
      const clearInk = (indices,end) => {
        for (let k=0;k<end;k++) {
          const i=indices[k]*4;
          data[i]=r; data[i+1]=g; data[i+2]=b;
        }
      };
      // JPEG ringing can connect several bold rows (or the balloon
      // border) into one rejected component. Retry only its high-contrast
      // cores, with exactly the same outline and size guards.
      const plainLatin = overhang > 0 && flat && (avgLum > 235 || avgLum < 25) && stdC < 4;
      for (let retry=0;retry<2;retry++) {
        let pending=false;
        for (const box of pxBoxes) {
          const extra=Math.min(halo-2,Math.max(1,Math.round(Math.min(box.w,box.h)*.08)));
          const tExtra=plainLatin ? Math.min(halo-2,Math.max(extra,Math.round(box.h*.24))) : extra;
          const xExtra=plainLatin ? Math.min(halo-2,Math.max(extra,Math.round(box.h*.16))) : extra;
          const l=Math.max(0,box.x0-rx0-xExtra), t=Math.max(0,box.y0-ry0-tExtra);
          const right=Math.min(rw,box.x1-rx0+xExtra), bottom=Math.min(rh,box.y1-ry0+extra);
          for(let y=t;y<bottom;y++) for(let x=l;x<right;x++) {
            const seed=y*rw+x;
            if(ink[seed]!==1) continue;
            const {x0,y0,x1,y1,end}=collect(seed);
            const maxArea = (latin && flat && (y1-y0+1 <= box.h*1.65) && (x1-x0+1 <= box.w+overhang*1.5))
              ? box.w*box.h*.85
              : box.w*box.h*.65;
            if (!x0 || !y0 || x1===rw-1 || y1===rh-1 || end>maxArea ||
                (overhang && y1-y0+1 > box.h*1.8)) {
              if (latin && !retry && threshold<50) {
                for (let i=0;i<end;i++) {
                  const k=queue[i], p=k*4;
                  if (Math.abs(lum(data[p],data[p+1],data[p+2])-avgLum)>50) {
                    ink[k]=3;
                    pending=true;
                  } else ink[k]=4; // weak fringe, excluded from connectivity
                }
              }
              continue;
            }
            if (retry) {
              // Clear immediate JPEG-ringed fringe via bounded 3-step BFS strictly inside sample margins.
              const fringe = [];
              for (let i=0;i<end;i++) fringe.push(queue[i], 0);
              for (let fi=0;fi<fringe.length;fi+=2) {
                const k=fringe[fi], depth=fringe[fi+1];
                if (depth>=3) continue;
                const col=k%rw, row=(k-col)/rw;
                for (let ny=row-1;ny<=row+1;ny++) {
                  if (ny<1 || ny>=rh-1) continue;
                  for (let nx=col-1;nx<=col+1;nx++) {
                    if (nx<1 || nx>=rw-1) continue;
                    const n=ny*rw+nx;
                    if (ink[n]!==4) continue;
                    data[n*4]=r; data[n*4+1]=g; data[n*4+2]=b;
                    ink[n]=0;
                    fringe.push(n, depth+1);
                  }
                }
              }
            }
            clearInk(queue,end);
          }
        }
        if (!pending) break;
        for (let k=0;k<count;k++) if (ink[k]===3) ink[k]=1;
      }
      // OCR sometimes skips an entire bold middle line between two
      // recognized rows. Only remove an aligned run of isolated glyphs
      // on plain paper, never a continuous contour or a single drawing.
      if (latin && !bubble.manualShape && ['ellipse','rounded','seamless'].includes(bubble.shape) &&
          Math.abs(bubble.angleDeg||0)<4 && (avgLum>235 || avgLum<25) && stdC<4) {
        const rows = [...pxBoxes].sort((a,b)=>a.y0-b.y0);
        for (let i=1; i<rows.length; i++) {
          const a=rows[i-1], b=rows[i];
          const height=(a.h+b.h)/2-4, gap=b.y0-a.y1;
          if (height<8 || gap<height*.65 || gap>height*2.5 ||
              Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0)<Math.min(a.w,b.w)*.5) continue;
          const left=Math.min(a.x0,b.x0)-rx0, right=Math.max(a.x1,b.x1)-rx0;
          const top=a.y1-ry0, bottom=b.y0-ry0;
          const glyphs=[];
          for (let y=top; y<bottom; y++) for (let x=left; x<right; x++) {
            const seed=y*rw+x;
            if (ink[seed]!==1) continue;
            const part=collect(seed);
            const {x0,x1,y0,y1,w,h,end}=part;
            if (!x0 || x1===rw-1 || y0<top || y1>=bottom || h>height*1.6 ||
                w>height*2.5 || end<2 || glyphs.length>=80) continue;
            glyphs.push({...part,indices:queue.slice(0,end)});
          }
          const middle=(top+bottom)/2;
          const letters=glyphs.filter(g=>g.h>=height*.45 && Math.abs((g.y0+g.y1)/2-middle)<height*.45);
          if (letters.length<3) continue;
          const start=Math.min(...letters.map(g=>g.x0)), end=Math.max(...letters.map(g=>g.x1));
          if (end-start<height*1.5 || Math.abs(start+end-left-right)>(right-left)*.45) continue;
          for (const g of glyphs) {
            if (g.x0>=start-height && g.x1<=end+height && Math.abs((g.y0+g.y1)/2-middle)<height*.7)
              clearInk(g.indices,g.end);
          }
        }
      }
      if (tailBottom > maxY + lineH*.45) {
        const center=(bubble.xmin+bubble.xmax)*imgW/2000;
        const half=Math.min(lineH*1.6,(bubble.xmax-bubble.xmin)*imgW/4000);
        const left=Math.max(0,Math.floor(center-half)-rx0);
        const right=Math.min(rw,Math.ceil(center+half)-rx0);
        const top=maxY-ry0, bottom=tailBottom-ry0;
        // A detached vowel and a shorter stroke share a baseline. Require
        // sparse, isolated ink rather than clearing a whole unrecognised row.
        const parts=[];
        let safe=true;
        scan: for (let y=top;y<bottom;y++) for (let x=left;x<right;x++) {
          const seed=y*rw+x;
          if (ink[seed]!==1) continue;
          const part=collect(seed);
          const {x0,x1,y0,y1,w,h,end}=part;
          if (end<3) continue;
          if (x0<=left || x1>=right-1 || y0<=top || y1>=bottom-1 ||
              w>lineH*.95 || h>lineH*1.2 || end>lineH*lineH*.23 || parts.length>=4) {
            safe=false;
            break scan;
          }
          parts.push({...part,indices:queue.slice(0,end)});
        }
        if (safe && parts.length>=2) {
          const stem=parts.find(p=>p.h>=lineH*.48 && p.w<=p.h*.32);
          const base=stem && parts.find(p=>p.x1<stem.x0 && p.w>=lineH*.25 && p.h<p.w*.92 &&
            Math.abs(stem.y1-p.y1)<lineH*.35 && stem.x0-p.x1<lineH*1.25);
          if (base) for (const part of [base,stem]) clearInk(part.indices,part.end);
        }
      }
      ctx.putImageData(pixels,rx0,ry0);
    } else {
      if (bubble.shape==='transparent') return null;
      ctx.save();
      ctx.fillStyle=bgHex;
      for(const box of pxBoxes) ctx.fillRect(box.x0,box.y0,box.w,box.h);
      ctx.restore();
    }
    return { avgLum, bgHex };
  } catch {
    return null;
  }
}

// A manual size is the preferred maximum. Bound layout passes even for very long lines.
export function fitThaiText(ctx, text, weight, font, width, height, upper, noSplit, ratio) {
  const measure = size => {
    ctx.font = weight + ' ' + size + 'px ' + font;
    const {lines, hadForcedSplit} = wrapTextLinesWithInfo(ctx, text, width);
    // Leave room for stacked Thai tone marks and below-base vowels in the selected font.
    let lineHeight = size * ratio;
    let ascent=0,descent=0;
    const withinWidth = lines.every(line => {
      const m = ctx.measureText(line);
      ascent=Math.max(ascent,m.actualBoundingBoxAscent || 0);
      descent=Math.max(descent,m.actualBoundingBoxDescent || 0);
      lineHeight=Math.max(lineHeight,ascent+descent+size*.06);
      return Math.max(m.width,(m.actualBoundingBoxLeft+m.actualBoundingBoxRight)||0)<=width;
    });
    const fits = withinWidth && lines.length * lineHeight <= height && (!hadForcedSplit || size <= noSplit);
    return {size, lines, lineHeight, fits};
  };
  let high = Math.max(1, Math.min(Number.isFinite(upper) ? upper : 12, height / ratio));
  const first = measure(high);
  if (first.fits) return first;
  const floor = Math.max(1, Math.min(high, height >= 18 ? 8 : 6));
  let best = measure(floor);
  if (!best.fits && floor > 1) {
    let low = 1;
    let hi = floor;
    let fallbackBest = measure(1);
    for (let pass = 0; pass < 5 && hi - low > 0.25; pass++) {
      const mid = (low + hi) / 2;
      const cand = measure(mid);
      if (cand.fits) { fallbackBest = cand; low = mid; }
      else hi = mid;
    }
    return fallbackBest;
  }
  for (let pass = 0; pass < 8 && high - best.size > .15; pass++) {
    const next = measure((best.size + high) / 2);
    if (next.fits) best = next;
    else high = next.size;
  }
  return best;
}

// Fit whole words to the chords of an ellipse. A fixed-width rectangle wastes
// the centre of the balloon, especially for three or four lines of dialogue.
function fitOvalDialogue(ctx, text, weight, font, w, h, upper, ratio, fallback) {
  if (text.length > 140 || /[\r\n]/.test(text) || !/[ก-๙]/.test(text)) return null;
  const words = segmentThaiWords(text).filter(Boolean);
  if (words.length < 3 || words.length > 36) return null;
  let best = null;
  const minSize = fallback.size*.93;
  // Reuse measurements across all break points and line counts at this size.
  function trySize(size) {
    ctx.font = weight + ' ' + size + 'px ' + font;
    const metrics = ctx.measureText(text);
    const ink = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
    if (!(ink > 0)) return null;
    const step = Math.max(size * ratio, ink + size * .09);
    const cache = new Map();
    const span = (from, to) => {
      const key = from * (words.length + 1) + to;
      if (!cache.has(key)) {
        const line = words.slice(from, to).join('').trim();
        const m = ctx.measureText(line);
        cache.set(key, {line, width: Math.max(m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight)});
      }
      return cache.get(key);
    };
    let winner = null;
    for (let count = 2; count <= Math.min(7, words.length); count++) {
      if ((count - 1) * step + ink > h * .9) break;
      let states = new Map([[0, {lines: [], cost: 0}]]);
      for (let row = 0; row < count && states.size; row++) {
        const dy = (Math.abs(2 * row - count + 1) * step + ink) / h;
        const limit = w * Math.sqrt(.90 ** 2 - dy ** 2);
        const next = new Map();
        for (const [start, state] of states) {
          const last = row === count - 1;
          for (let end = last ? words.length : start + 1; end <= words.length - (count - row - 1); end++) {
            if (!words[end - 1].trim()) continue;
            const {line, width} = span(start, end);
            if (!(limit > 0) || width > limit) break;
            if (!line || (row && /^(?:ๆ|[!?….,]|ครับ|ค่ะ|คะ|น่ะ)/u.test(line))) continue;
            const hanging = !last && /(?:เพราะ|แต่|และ|จะ|ถ้า|หรือ|แค่|ไม่|ที่)$/u.test(line);
            const pause = !last && /(?:…|\.{3}|[!?])$/u.test(line);
            const splitVerb = row && /^(?:ไป|มา)ว่า/u.test(line);
            const cost = state.cost + (1 - width / limit) ** 2 + (hanging || splitVerb ? .85 : 0) - (pause ? .3 : 0);
            if (!next.has(end) || next.get(end).cost > cost)
              next.set(end, {cost, lines: [...state.lines, line]});
          }
        }
        states = next;
      }
      const result = states.get(words.length);
      if (!result || (winner && winner.cost <= result.cost)) continue;
      // Optical centring shifts the baselines when tone marks differ. Verify
      // the actual ink corners again after this shift, including descenders.
      const {firstY} = inkOrigin(ctx, result.lines, step, 0);
      if (result.lines.every((line, i) => {
        const m = ctx.measureText(line), y = firstY + i * step;
        const edge = Math.max(Math.abs(y - m.actualBoundingBoxAscent), Math.abs(y + m.actualBoundingBoxDescent));
        return ((m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / w) ** 2 + (2 * edge / h) ** 2 <= .95 ** 2;
      })) {
        winner = {...result, size, lineHeight: step, fits: true};
        if (winner.cost < .3) break;
      }
    }
    return winner;
  }
  let low = minSize, high = Math.max(low, Math.min(upper, h / ratio));
  for (let pass = 0; pass < 6; pass++) {
    const size = pass === 0 ? low : (low + high) / 2;
    const candidate = trySize(size);
    if (!candidate && pass === 0) return null;
    if (candidate) {
      // Allow a slightly smaller size for an intact phrase or a natural pause.
      if (!best || size > best.size * 1.08 || candidate.cost <= best.cost + .12) best = candidate;
      low = size;
    }
    else high = size;
    if (high - low < .3) break;
  }
  return best;
}

function bubbleFontCss(key, weight) {
  // The two bundled bold faces also work on a cold, offline first paint.
  if (weight === '700' && key === 'mali') return "'HanruMali', 'Mali', sans-serif";
  if (weight === '700' && key === 'kanit') return "'HanruDisplay', 'Kanit', sans-serif";
  return (FONT_PRESETS[key] || FONT_PRESETS.mali).css;
}

export async function loadPageFonts(bubbles, defaultFont, resolveFont) {
  const fonts = new Map();
  for (const b of bubbles) {
    if (b.hidden || !(b.thai || b.text)) continue;
    const key = b.fontFamily || resolveFont?.(b, defaultFont) || defaultFont;
    const weight = b.bold === false ? '600' : '700';
    const id = key + ':' + weight;
    if (!fonts.has(id)) fonts.set(id, ensureBubbleFontLoaded(key, weight, 500));
  }
  await Promise.all(fonts.values());
}

export async function ensureBubbleFontLoaded(fontKey = 'mali', weight = '700', timeoutMs = 800) {
  if (typeof document === 'undefined' || !document.fonts?.load) return false;
  const effWeight = (fontKey === 'itim' || fontKey === 'sriracha') ? '400' : String(weight || '700');
  try {
    await Promise.race([
      document.fonts.load(`${effWeight} 20px ${bubbleFontCss(fontKey, effWeight).split(',')[0]}`, 'กขคง'),
      new Promise((resolve) => setTimeout(resolve, timeoutMs))
    ]);
    return true;
  } catch {
    return false;
  }
}

// Font em-box centres vary between Thai fonts. Centre the visible ink instead,
// using a common baseline step so vowels and tone marks do not shift each line.
function inkOrigin(ctx, lines, step, centerY) {
  const metrics=lines.map(line=>ctx.measureText(line));
  let top=Infinity, bottom=-Infinity;
  for (const [i,m] of metrics.entries()) {
    top=Math.min(top,i*step-m.actualBoundingBoxAscent);
    bottom=Math.max(bottom,i*step+m.actualBoundingBoxDescent);
  }
  const firstY=Number.isFinite(top+bottom) ? centerY-(top+bottom)/2 : centerY-(lines.length-1)*step/2;
  const offset=metrics.map(m=>((m.actualBoundingBoxLeft-m.actualBoundingBoxRight)/2)||0);
  return {firstY,offset};
}

// Canvas pixel reads ignore translate(). Keep the text, OCR masks and rotation
// centre in the same local coordinate system on every slice of a long strip.
export function tileBubble(b, fullHeight, tileTop, tileHeight) {
  const y=value=>(value*fullHeight-1000*tileTop)/tileHeight;
  const project=box=>({...box,ymin:y(box.ymin),ymax:y(box.ymax)});
  const local=project(b);
  if (b.eraseLines) local.eraseLines=b.eraseLines.map(project);
  if (b.cleanupRects) local.cleanupRects=b.cleanupRects.map(project);
  if (Number.isFinite(b.cy)) local.cy=y(b.cy);
  if (b.obbH) local.obbH=b.obbH*fullHeight/tileHeight;
  return local;
}

// Keep both edges of a line available for local background sampling.
export function stripSlices(height, boxes, size=2400) {
  const slices=[];
  const spans=boxes.filter(b=>!b.hidden).map(b=>[
    Math.floor(b.ymin*height/1000)-16, Math.ceil(b.ymax*height/1000)+16
  ]).sort((a,b)=>b[0]-a[0]);
  for (let top=0;top<height;) {
    const end=Math.min(height,top+size);
    let cut=end;
    if (end<height) for (const [a,b] of spans) {
      if (a<cut && b>cut) cut=a;
    }
    if (cut-top<size/2) cut=end;
    slices.push({top,height:cut-top});
    top=cut;
  }
  return slices;
}

// Timestamp and bubble count can stay unchanged during draft edits or a retry.
// Keep dialogue out of the DOM and hash only fields affecting the artwork.
export function drawingRevision(bubbles=[]) {
  let hash=2166136261;
  for (const b of bubbles || []) {
    const fields=JSON.stringify([b.xmin,b.ymin,b.xmax,b.ymax,b.thai,b.text,b.original,b.shape,b.bgColor,b.textColor,
      b.fontSize,b.fontFamily,b.bold,b.manualBg,b.outline,b.hidden,b.peekOnly,b.eraseLines,b.angleDeg,b.cx,b.cy,b.obbW,b.obbH,
      b.role,b.kind,b.mood,b.id,b.manual,b.confidence,b.manualShape,b.cleanupRects]);
    for (let i=0;i<fields.length;i++) hash=Math.imul(hash^fields.charCodeAt(i),16777619);
  }
  return (hash>>>0).toString(36);
}

// Look for a compact column of Latin lettering inside an unbroken white
// margin. The padded crop must not cross outlines, coloured art or dividers.
// Use original pixels both before translation and when reopening saved rows.
function readPaperColumn(lines, width, height, read) {
  if (lines.length < 2 || lines.length > 9) return null;
  const rows = lines.map(l => ({
    x:l.xmin*width/1000, right:l.xmax*width/1000,
    y:l.ymin*height/1000, bottom:l.ymax*height/1000
  })).sort((a,b)=>a.y-b.y);
  const left = Math.min(...rows.map(r=>r.x)), right = Math.max(...rows.map(r=>r.right));
  const rowH = rows.reduce((sum,r)=>sum+r.bottom-r.y,0)/rows.length;
  if (!(rowH >= 5 && rowH <= width*.11 && right-left < width*.76)) return null;
  for (const [i,r] of rows.entries()) {
    const h = r.bottom-r.y, gap = i ? r.y-rows[i-1].bottom : 0;
    if (!(h >= rowH*.55 && h <= rowH*1.55 && r.right-r.x >= rowH*1.2 &&
        Math.abs(r.x+r.right-left-right) <= Math.max(rowH*1.6,(right-left)*.28) &&
        gap >= -rowH*.25 && gap <= rowH*.85)) return null;
  }
  const pad = Math.max(4, Math.ceil(rowH*.48));
  const x = Math.floor(left)-pad, y = Math.floor(rows[0].y)-pad;
  const w = Math.ceil(right)+pad-x, h = Math.ceil(rows.at(-1).bottom)+pad-y;
  if (x<0 || y<0 || x+w>width || y+h>height || w*h>600000 || h>width*.58) return null;
  const pixels = read(x,y,w,h);
  if (!pixels) return null;
  const d = pixels.data;
  let white = 0, pureWhite = 0;
  const ink = new Uint32Array(h);
  for (let j=0;j<h;j++) {
    let run=0;
    for (let i=0;i<w;i++) {
      const k=(j*w+i)*4;
      const lo=Math.min(d[k],d[k+1],d[k+2]), hi=Math.max(d[k],d[k+1],d[k+2]);
      if (d[k+3]<250 || hi-lo>20) return null;
      if (lo>=245) white++;
      if (lo===255) pureWhite++;
      if (lo<170) ink[j]++;
      if (lo<237 && (i<2 || j<2 || i>=w-2 || j>=h-2)) return null;
      run=lo<170 ? run+1 : 0;
      if (run>Math.max(2.5*rowH,w*.48)) return null;
    }
  }
  if (white<w*h*.45) return null;
  // Every row must contain ink with a clear break from its neighbours.
  // This also rejects clipped scans and vertical lines crossing a row.
  for (const [i,row] of rows.entries()) {
    const top=Math.floor(row.y-y), bottom=Math.ceil(row.bottom-y);
    if (!ink.subarray(top,bottom).some(n=>n>(row.right-row.x)*.06)) return null;
    if (i) {
      const prior=rows[i-1].bottom-y;
      if (!ink.subarray(Math.floor(prior-rowH*.2),Math.ceil(top+rowH*.2)).some(n=>n===0)) return null;
      // A dashed balloon edge can have clear scanlines on both sides.
      if (ink.subarray(Math.ceil(prior+rowH*.1),Math.floor(top-rowH*.1)).some(n=>n>w*.22)) return null;
    }
  }
  return {pixels,x,y,whitePaper:pureWhite>=w*h*.45};
}

function autoDialogue(b) {
  return !b.manual && !b.manualBg && !b.manualShape && !b.cleanupRects?.length &&
    !String(b.id).startsWith('manual_') && !b.peekOnly && b.eraseLines?.length &&
    !['sfx','sign'].includes(b.role) && !['sfx','sign'].includes(b.kind) && Math.abs(b.angleDeg||0)<4;
}

function sameParticipants(a,b) {
  return (a.speaker || '')===(b.speaker || '') && (a.listener || '')===(b.listener || '');
}

// Collision resolution can split one sentence into adjacent, non-overlapping
// frames. Only reunite adjacent rows confirmed on the source image.
export function joinDialogueRows(bubbles, image, visible = b=>!b.hidden) {
  if (!image || bubbles.length<2 || typeof document==='undefined') return bubbles;
  const width=image.naturalWidth||image.width, height=image.naturalHeight||image.height;
  if (!width || !height) return bubbles;
  // OCR assigns kind=narration to rounded frames by shape alone. An explicit
  // role overrides that guess. Legacy edits may have history but no manual flag.
  const eligible = b=>visible(b) && autoDialogue(b) && !b.fontSize && !b.fontFamily && !(b.manual==null && b.previousThai) &&
    !['narration','thought'].includes(b.role) && b.kind!=='thought' &&
    (b.kind!=='narration' || b.shape==='rounded' || b.role==='speech') &&
    /(?:\p{Script=Latin}{2}|[\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]{2})/u.test(b.original || '');
  const ordered=bubbles.filter(eligible).sort((a,b)=>a.ymin-b.ymin || a.eraseLines[0].ymin-b.eraseLines[0].ymin);
  if (ordered.length<2) return bubbles;
  const replacements=new Map();
  let canvas;
  function read(x,y,w,h) {
    canvas ||= document.createElement('canvas');
    canvas.width=w; canvas.height=h;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    try {
      ctx.drawImage(image,x,y,w,h,0,0,w,h);
      return ctx.getImageData(0,0,w,h);
    } catch { return null; }
  }
  const joinOriginalText=(left,right)=>{
    const a=String(left || '').trim();
    const b=String(right || '').trim();
    if (!a) return b;
    if (!b) return a;
    if (/[A-Za-z\u00C0-\u024F]-$/u.test(a) && /^[a-z\u00DF-\u00FF]/u.test(b)) {
      return a.slice(0,-1)+b;
    }
    if (/[\u3040-\u30FF\u4E00-\u9FFF]$/u.test(a) && /^[\u3040-\u30FF\u4E00-\u9FFF]/u.test(b)) {
      return a+b;
    }
    return a+' '+b;
  };
  let first=ordered[0];
  for (const b of ordered.slice(1)) {
    const a=replacements.get(first)||first;
    const overlap=Math.min(a.xmax,b.xmax)-Math.max(a.xmin,b.xmin);
    const lines=[...a.eraseLines,...b.eraseLines];
    if (!sameParticipants(a,b) || Boolean(a.thai)!==Boolean(b.thai) || /[.!?…。！？]["'”»」』]?$/u.test(a.original.trim()) ||
        overlap < Math.min(a.xmax-a.xmin,b.xmax-b.xmin)*.65 ||
        Math.abs(a.xmin+a.xmax-b.xmin-b.xmax)>100 ||
        b.ymin-a.ymax>Math.min(a.ymax-a.ymin,b.ymax-b.ymin)*.55 ||
        !readPaperColumn(lines,width,height,read)) {
      first=b;
      continue;
    }
    const merged={...a, xmin:Math.min(a.xmin,b.xmin),xmax:Math.max(a.xmax,b.xmax),
      ymin:Math.min(a.ymin,b.ymin),ymax:Math.max(a.ymax,b.ymax),
      original:joinOriginalText(a.original,b.original),eraseLines:lines};
    if (a.thai) merged.thai=a.thai.trim()+(/[ก-๙]$/u.test(a.thai.trim())?'':' ')+b.thai.trim();
    replacements.set(first,merged);
    replacements.set(b,null);
  }
  if (canvas) canvas.width=canvas.height=0;
  return bubbles.map(b=>replacements.has(b)?replacements.get(b):b).filter(Boolean);
}

// A saved page can contain both a cropped recognition and a second pass
// over the same lettering. Lay them out once, without editing the saved OCR.
export function layoutBubbles(bubbles, visible = b => !b.hidden, image = null) {
  const output = [];
  const automatic = b => autoDialogue(b) && b.thai?.trim();
  const covers = (a,b) => {
    const w = Math.min(a.xmax,b.xmax)-Math.max(a.xmin,b.xmin);
    const h = Math.min(a.ymax,b.ymax)-Math.max(a.ymin,b.ymin);
    return w>0 && h>0 && w*h >= .7*(b.xmax-b.xmin)*(b.ymax-b.ymin);
  };
  const includesLines = (a,b) => b.eraseLines.every(line => a.eraseLines.some(other => covers(other,line)));
  const compact = text => (text || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,'');
  const firstRow = b => Math.min(...b.eraseLines.map(line=>line.ymin));
  function combine(a,b) {
    const first = compact(a.original), second = compact(b.original);
    const same = compact(a.thai) === compact(b.thai) ||
      (first && second && (first.includes(second) || second.includes(first)));
    const best = second.length>first.length || (second.length===first.length && b.confidence>a.confidence) ? b : a;
    const ordered = firstRow(a)<=firstRow(b) ? [a,b] : [b,a];
    return {
      ...best, thai: same ? best.thai : ordered.map(item=>item.thai).join('\n'),
      xmin: Math.min(a.xmin,b.xmin), xmax: Math.max(a.xmax,b.xmax),
      ymin: Math.min(a.ymin,b.ymin), ymax: Math.max(a.ymax,b.ymax),
      eraseLines: [...a.eraseLines,...b.eraseLines]
    };
  }
  for (const item of bubbles) {
    let merged = item, position = output.length;
    // A full crop may arrive after several individually recognized lines.
    if (visible(item) && automatic(item)) {
      for (let i=output.length-1; i>=0; i--) {
        const a = output[i];
        if (!sameParticipants(a,item) || !(covers(a,item) || covers(item,a)) || !visible(a) || !automatic(a)) continue;
        // Separate OCR rows can share the same balloon. A second draw
        // at the same centre would cover the Thai from the first row.
        const sameFrame = covers(a,item) && covers(item,a);
        if (!sameFrame && !includesLines(a,item) && !includesLines(item,a)) continue;
        merged = combine(a,merged);
        output.splice(i,1);
        position = i;
      }
    }
    output.splice(position,0,merged);
  }
  return joinDialogueRows(output, image, visible);
}

/**
 * Draw a single cleaned bubble + auto-fitted Thai typography onto ctx.
 * Bubble coordinates are normalized 0..1000 (ymin, xmin, ymax, xmax).
 */
export function drawBubbleOnCanvas(ctx, bubble, imgW, imgH, defaultFont = 'mali', fontScale = 1, restoreArt = false, pageHeight = imgH) {
  // User-drawn touch-ups are kept separate from OCR and never modify the source.
  for (const rect of bubble?.cleanupRects || []) {
    const x0=Math.max(0,Math.floor(rect.xmin*imgW/1000)), y0=Math.max(0,Math.floor(rect.ymin*imgH/1000));
    const width=Math.min(imgW,Math.ceil(rect.xmax*imgW/1000))-x0;
    const height=Math.min(imgH,Math.ceil(rect.ymax*imgH/1000))-y0;
    if (width>=4 && height>=4 && !oversizedFill(width,height,imgW))
      eraseRegionSeamlessly(ctx,x0,y0,width,height,imgW,imgH,'seamless',{fullBox:true,featherPx:1});
  }
  // A legacy or incomplete box can have no geometry. NaN would never finish font fitting.
  if (![bubble?.xmin, bubble?.ymin, bubble?.xmax, bubble?.ymax].every(v => v != null && Number.isFinite(Number(v)))) return;
  const x = (bubble.xmin / 1000) * imgW;
  const y = (bubble.ymin / 1000) * imgH;
  const w = Math.max(16, ((bubble.xmax - bubble.xmin) / 1000) * imgW);
  const h = Math.max(16, ((bubble.ymax - bubble.ymin) / 1000) * imgH);

  let shape = bubble.shape || 'ellipse';
  let bgColor = bubble.bgColor;
  let textColor = bubble.textColor;
  const isManual = String(bubble.id || '').startsWith('manual_') || Boolean(bubble.manualBg);
  // Also protect direct exports and browser previews that bypass openChapter.
  if (isCorruptedLegacyFallbackBubble(bubble, imgW, imgH) &&
      (bubble.confidence < .75 || /\d/.test(bubble.original || ''))) return;
  const protectArt = !isManual && (oversizedFill(w, h, imgW) ||
    oversizedFill(bubble.obbW * imgW / 1000, bubble.obbH * imgH / 1000, imgW) ||
    w * h > .22 * imgW * pageHeight);
  // The fallback OCR used transparent rectangles even for ordinary dialogue.
  // Only clean these when the underlying pixels confirm a plain background.
  if (shape==='transparent' && !isManual && !bubble.manualShape && (!bubble.manual || bubble.cleanupRects?.length) &&
      bubble.eraseLines?.length &&
      !['sfx','sign'].includes(bubble.role) && !['sfx','sign'].includes(bubble.kind)) {
    const erased=eraseBubbleLinesSafely(ctx,bubble,imgW,imgH);
    if (erased) textColor=erased.avgLum>142?'#111111':'#ffffff';
  }
  if (protectArt) {
    const erased = shape !== 'transparent' && eraseBubbleLinesSafely(ctx, bubble, imgW, imgH);
    if (erased) textColor = erased.avgLum > 142 ? '#111111' : '#ffffff';
    shape = 'transparent';
  } else {
    const autoColor = !bgColor || bgColor === 'auto';
    const sampled = autoColor ? sampleBubbleColors(ctx, x, y, w, h, imgW, imgH) : null;
    if (sampled) {
      bgColor = sampled.bgColor;
      if (!textColor || textColor === 'auto') textColor = sampled.textColor;
    }
    const confirmed = parseHexColorInfo(bgColor)?.isNeutralBubble && (!sampled || sampled.isUniform);
    if (!isManual && shape !== 'transparent' && !confirmed && !bubble.eraseLines?.length &&
        (shape === 'rounded' || shape === 'ellipse' || autoColor)) {
      shape = 'seamless';
    }
  }
  if (!textColor || textColor === 'auto') textColor = '#111111';

  const fontKey = bubble.fontFamily || defaultFont || 'mali';
  const fontWeight = (fontKey === 'itim' || fontKey === 'sriracha') ? '400' : (bubble.bold === false ? '600' : '700');
  const fontCss = bubbleFontCss(fontKey, fontWeight);
  const scaleFactor = Math.max(0.75, Math.min(1.45, Number(fontScale) || 1));
  const text = (bubble.thai || bubble.text || '').trim();

  // Oriented / Tilted text path (e.g., tilted smartphone screen UI lines)
  const isTilted = Boolean(
    !isManual &&
    !bubble.manualBg &&
    shape !== 'transparent' &&
    Math.abs(Number(bubble.angleDeg || 0)) >= 4 &&
    Number(bubble.obbW || 0) > 0 &&
    Number(bubble.obbH || 0) > 0 &&
    typeof document !== 'undefined'
  );
  if (isTilted) {
    const rad = (Number(bubble.angleDeg) * Math.PI) / 180;
    const cx = Number.isFinite(bubble.cx) ? (bubble.cx / 1000) * imgW : x + w / 2;
    const cy = Number.isFinite(bubble.cy) ? (bubble.cy / 1000) * imgH : y + h / 2;
    const ow = Math.max(20, (bubble.obbW / 1000) * imgW);
    const oh = Math.max(14, (bubble.obbH / 1000) * imgH);
    const tw = Math.max(24, Math.min(imgW, Math.round(ow) + 16));
    const th = Math.max(20, Math.min(imgH, Math.round(oh) + 14));
    const tc = document.createElement('canvas');
    tc.width = tw;
    tc.height = th;
    let erased = null;
    try {
      const tctx = tc.getContext('2d', { willReadFrequently: true });
      if (tctx && ctx.canvas) {
        const halfSpan = Math.ceil(Math.hypot(tw, th) * 0.5 + 4);
        const sx = Math.max(0, Math.floor(cx - halfSpan));
        const sy = Math.max(0, Math.floor(cy - halfSpan));
        const sx1 = Math.min(imgW, Math.ceil(cx + halfSpan));
        const sy1 = Math.min(imgH, Math.ceil(cy + halfSpan));
        tctx.save();
        tctx.fillStyle = bgColor || '#111111';
        tctx.fillRect(0, 0, tw, th);
        tctx.translate(tw / 2, th / 2);
        tctx.rotate(-rad);
        tctx.translate(-cx, -cy);
        tctx.drawImage(ctx.canvas, sx, sy, sx1 - sx, sy1 - sy, sx, sy, sx1 - sx, sy1 - sy);
        tctx.restore();

        erased = eraseRegionSeamlessly(tctx, 6, 6, tw - 12, th - 12, tw, th, 'seamless');

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rad);
        ctx.beginPath();
        roundRect(ctx, -tw / 2 + 6, -th / 2 + 6, tw - 12, th - 12, 3);
        ctx.clip();
        ctx.drawImage(tc, 6, 6, tw - 12, th - 12, -tw / 2 + 6, -th / 2 + 6, tw - 12, th - 12);
        ctx.restore();
      }
    } finally {
      tc.width = 0;
      tc.height = 0;
    }

    if (!text) return;
    let rotTextColor = bubble.textColor && bubble.textColor !== 'auto'
      ? bubble.textColor
      : (erased && erased.avgLum > 142 ? '#111111' : '#ffffff');
    const hexMatch = String(rotTextColor || '').match(/^#([0-9a-f]{6})$/i);
    let textLum = 255;
    if (hexMatch) {
      const v = parseInt(hexMatch[1], 16);
      textLum = 0.299 * ((v >> 16) & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255);
    } else if (rotTextColor.toLowerCase() === '#111111') {
      textLum = 17;
    }
    const bgIsDark = erased ? erased.avgLum <= 142 : textLum >= 90;
    const rotStrokeColor = bgIsDark ? 'rgba(10, 10, 16, 0.86)' : 'rgba(255, 255, 255, 0.88)';

    const fitW = Math.max(16, ow * 1.04);
    const fitH = Math.max(12, oh * 1.06);
    const rotMinNoSplit = Math.max(7, Math.min(10, imgW * 0.012));
    const rotMax = bubble.fontSize
      ? Math.max(8, (bubble.fontSize / 1000) * imgW * scaleFactor)
      : Math.max(9, Math.min(oh * 0.78 * scaleFactor, imgW * 0.048 * scaleFactor));
    const rotated = fitThaiText(ctx, text, fontWeight, fontCss, fitW, fitH, rotMax, rotMinNoSplit, 1.16);
    const {size:rotFontSize, lines:rotLines, lineHeight:rotLH} = rotated;
    Object.defineProperty(bubble,'_overflow',{value:!rotated.fits || rotFontSize < imgW * .009, configurable:true});

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rad);
    ctx.font = `${fontWeight} ${rotFontSize}px ${fontCss}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const {firstY,offset}=inkOrigin(ctx,rotLines,rotLH,0);
    let curY=firstY;
    for (const [i,line] of rotLines.entries()) {
      ctx.strokeStyle = rotStrokeColor;
      ctx.lineWidth = Math.max(2.0, rotFontSize * 0.16);
      ctx.strokeText(line, offset[i], curY);
      ctx.fillStyle = rotTextColor;
      ctx.fillText(line, offset[i], curY);
      curY += rotLH;
    }
    ctx.restore();
    return;
  }

  // 1. Clean original foreign text seamlessly (keep solid fill only when user manually chooses a solid bg)
  let realAvgLum = null;
  if (shape !== 'transparent') {
    if (bubble.manualBg) {
      ctx.save();
      ctx.fillStyle = bgColor;
      ctx.shadowColor = bgColor;
      ctx.shadowBlur = Math.min(4, Math.max(1.5, Math.min(w, h) * 0.025));
      if (shape === 'ellipse') {
        ctx.beginPath();
        ctx.ellipse(x + w / 2, y + h / 2, w * 0.5 + 2, h * 0.5 + 2, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (shape === 'rounded' || shape === 'seamless' || shape === 'soft') {
        const r = Math.min(w, h) * 0.18;
        roundRect(ctx, x - 2, y - 2, w + 4, h + 4, r);
        ctx.fill();
      } else {
        ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
      }
      ctx.restore();
    } else {
      const canLineErase = shape === 'ellipse' || shape === 'rounded' || shape === 'rect' || shape === 'seamless' || shape==='soft';
      const lineErased = (canLineErase && !isManual && !bubble.manualBg && bubble.eraseLines?.length)
        ? eraseBubbleLinesSafely(ctx, bubble, imgW, imgH)
        : null;
      if (lineErased) {
        realAvgLum=lineErased.avgLum;
      } else if (!isManual && bubble.eraseLines?.length) {
        // A successful restoration of one line must not suppress the others.
        let lumSum=0, sampledLines=0, restored=false;
        for (const el of bubble.eraseLines) {
          const lx=Math.max(0,Math.floor(el.xmin*imgW/1000)-4);
          const ly=Math.max(0,Math.floor(el.ymin*imgH/1000)-4);
          const lw=Math.min(imgW,Math.ceil(el.xmax*imgW/1000)+4)-lx;
          const lh=Math.min(imgH,Math.ceil(el.ymax*imgH/1000)+4)-ly;
          if (!(lw>=6 && lh>=6) || oversizedFill(lw,lh,imgW)) continue;
          if (restoreArt && restoreInk(ctx,lx,ly,lw,lh)) { restored=true; continue; }
          const res=eraseRegionSeamlessly(ctx,lx,ly,lw,lh,imgW,imgH,'seamless',{featherPx:2});
          if (res) { lumSum+=res.avgLum; sampledLines++; }
        }
        if (sampledLines) realAvgLum=lumSum/sampledLines;
        shape=restored || sampledLines ? 'seamless' : 'transparent';
      } else if (restoreArt && !isManual && restoreInk(ctx,x,y,w,h)) {
        shape='seamless';
      } else {
        const eraseMode = shape === 'ellipse' ? 'ellipse' : shape === 'rounded' ? 'rounded' : 'seamless';
        const erased = eraseRegionSeamlessly(ctx, x, y, w, h, imgW, imgH, eraseMode);
        if (erased) {
          realAvgLum = erased.avgLum;
        } else {
          ctx.save();
          ctx.fillStyle = bgColor;
          ctx.shadowColor = bgColor;
          ctx.shadowBlur = 4;
          if (shape === 'ellipse') {
            ctx.beginPath();
            ctx.ellipse(x + w / 2, y + h / 2, w * 0.48, h * 0.48, 0, 0, Math.PI * 2);
            ctx.fill();
          } else {
            const r = Math.min(w, h) * 0.18;
            roundRect(ctx, x, y, w, h, r);
            ctx.fill();
          }
          ctx.restore();
        }
      }
    }
  }

  if (realAvgLum !== null) {
    textColor = realAvgLum > 142 ? '#111111' : '#ffffff';
  }

  // 2. Render auto-fitted Thai text
  if (!text) return;

  const ellipse = shape === 'ellipse' || (protectArt && bubble.shape === 'ellipse' && bubble.eraseLines?.length);
  const isSmallBox = w < 90 || h < 55;
  const padX = ellipse
    ? (isSmallBox ? w * 0.08 : w * 0.13)
    : (isSmallBox ? w * 0.04 : w * 0.07);
  const padY = ellipse
    ? (isSmallBox ? h * 0.08 : h * 0.12)
    : (isSmallBox ? h * 0.05 : h * 0.07);
  const innerW = Math.max(12, w - padX * 2);
  const innerH = Math.max(12, h - padY * 2);

  // Auto-size font from max down to min so Thai text never overflows bubble or splits words unnecessarily
  const preferredSize = protectArt ? Math.max(10, imgW * (ellipse ? .042 : .034) * scaleFactor) : bubble.fontSize
    ? Math.max(10, (bubble.fontSize / 1000) * imgW * scaleFactor)
    : Math.max(11, Math.min(imgW * 0.055 * scaleFactor, Math.sqrt((innerW * innerH) / Math.max(3, text.length * 0.72)) * scaleFactor));

  const LINE_HEIGHT_RATIO = isSmallBox ? 1.24 : 1.30;
  let fitW = ellipse ? Math.min(innerW, w / Math.SQRT2) : innerW;
  let fitH = ellipse ? Math.min(innerH, h / Math.SQRT2) : innerH;
  const minNoSplitFont = Math.max(9, Math.min(12, imgW * 0.015));
  let fitted = fitThaiText(ctx, text, fontWeight, fontCss, fitW, fitH, preferredSize, minNoSplitFont, LINE_HEIGHT_RATIO);
  // The widest safe rectangle for a short caption differs from that for a
  // stack of lines. Keep all four corners inside the balloon's ellipse.
  if (ellipse && !bubble.fontSize && fitted.size<preferredSize*.95) {
    for (const fraction of [.84,.57]) {
      const width=w*fraction, height=h*Math.sqrt(1-fraction*fraction);
      if (height<fitted.size*LINE_HEIGHT_RATIO) continue;
      const alt=fitThaiText(ctx,text,fontWeight,fontCss,width,height,preferredSize,minNoSplitFont,LINE_HEIGHT_RATIO);
      if (alt.fits && (!fitted.fits || alt.size>fitted.size*1.04)) {
        fitted=alt; fitW=width; fitH=height;
      }
    }
  }
  const oval = ellipse && !bubble.fontSize && !isManual && !bubble.manual && !bubble.manualShape &&
    fitted.lines.length >= 2 && !['sfx','sign'].includes(bubble.role) && !['sfx','sign'].includes(bubble.kind) &&
    fitOvalDialogue(ctx, text, fontWeight, fontCss, w, h, preferredSize, LINE_HEIGHT_RATIO, fitted);
  if (oval) fitted = oval;
  const {size:fontSize, lineHeight} = fitted;
  let lines = fitted.lines;
  Object.defineProperty(bubble,'_overflow',{value:!fitted.fits || fontSize < imgW * .009, configurable:true});
  if (!oval && !bubble.fontSize && lines.length >= 2) {
    ctx.font = `${fontWeight} ${fontSize}px ${fontCss}`;
    const balanced = balanceWrappedLines(ctx, text, fitW, lines);
    const balWidest = Math.max(...balanced.map(line => ctx.measureText(line).width), 1);
    if (balanced.length * lineHeight <= fitH && balWidest <= fitW) {
      lines = balanced;
    }
  }

  ctx.save();
  ctx.font = `${fontWeight} ${fontSize}px ${fontCss}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  const {firstY,offset}=inkOrigin(ctx,lines,lineHeight,y+h/2);
  let curY=firstY;

  const isSeamlessBorderless = shape === 'transparent' || shape === 'soft' || shape === 'seamless' || bubble.outline;
  const isLightText = textColor.toLowerCase() === '#ffffff';
  const strokeColor = shape === 'seamless' || shape === 'soft'
    ? (isLightText ? 'rgba(10, 10, 16, 0.82)' : 'rgba(255, 255, 255, 0.88)')
    : (isLightText ? '#111111' : '#ffffff');

  for (const [i,line] of lines.entries()) {
    if (isSeamlessBorderless) {
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = (shape === 'soft' || shape === 'seamless') ? Math.max(2.2, fontSize * 0.14) : Math.max(3, fontSize * 0.18);
      ctx.strokeText(line, x + w / 2 + offset[i], curY);
    }
    ctx.fillStyle = textColor;
    ctx.fillText(line, x + w / 2 + offset[i], curY);
    curY += lineHeight;
  }
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Load a Blob or URL into an HTMLImageElement.
 */
export function loadImageElement(srcOrBlob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const revoke = srcOrBlob instanceof Blob ? URL.createObjectURL(srcOrBlob) : null;
    function cleanup() {
      clearTimeout(timer);
      img.onload = img.onerror = null;
      if (revoke) URL.revokeObjectURL(revoke);
    }
    const timer = setTimeout(() => {
      cleanup();
      img.removeAttribute('src');
      reject(Object.assign(new Error('โหลดภาพไม่ทันเวลา'), {code:'IMAGE_UNAVAILABLE'}));
    }, 60000);
    img.onload = () => {
      // An image that has fired load is already available to drawImage.
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      cleanup();
      reject(Object.assign(new Error('เปิดภาพไม่สำเร็จ'), {code:'IMAGE_UNAVAILABLE'}));
    };
    if (!revoke) img.crossOrigin = 'anonymous';
    img.src = revoke || srcOrBlob;
  });
}

/**
 * Visually erase detected site watermarks/logos on a page canvas before drawing Thai dialogue.
 */
function lum(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }

/**
 * Median colour of the ring around a box. Returns { r, g, b, flat } where flat=true when the ring is uniform.
 */
function sampleRing(ctx, x, y, w, h, imgW, imgH, pad = 6, innerPad = 0) {
  const x0 = Math.max(0, Math.floor(x - pad)), y0 = Math.max(0, Math.floor(y - pad));
  const x1 = Math.min(imgW, Math.ceil(x + w + pad)), y1 = Math.min(imgH, Math.ceil(y + h + pad));
  if (x1 <= x0 || y1 <= y0) return null;
  let data;
  try { data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data; } catch { return null; }
  const rs = [], gs = [], bs = [];
  const W = x1 - x0;
  for (let j = 0; j < y1 - y0; j++) {
    for (let i = 0; i < W; i++) {
      const gx = x0 + i, gy = y0 + j;
      if (gx >= x - innerPad && gx < x + w + innerPad && gy >= y - innerPad && gy < y + h + innerPad) continue;
      const k = (j * W + i) * 4;
      if (data[k + 3] < 128) continue;
      rs.push(data[k]); gs.push(data[k + 1]); bs.push(data[k + 2]);
    }
  }
  if (rs.length < 8) return null;
  const med = (a) => a.slice().sort((m, n) => m - n)[a.length >> 1];
  const r = med(rs), g = med(gs), b = med(bs);
  const ml = lum(r, g, b);
  let near = 0;
  for (let i = 0; i < rs.length; i++) if (Math.abs(lum(rs[i], gs[i], bs[i]) - ml) <= 18) near++;
  const nearRatio = near / rs.length;
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  return { r, g, b, lum: ml, chroma, nearRatio, flat: nearRatio >= 0.8 };
}

/**
 * Conservative cleaner for faint, speckled site watermarks sitting in the flat bottom/top margin of a page.
 * Only touches pixels slightly different from the dominant background, and only if the strip is mostly flat.
 */
export function cleanEdgeMarginWatermark(ctx, imgW, imgH, opts = {}) {
  if (!ctx || imgW < 200 || imgH < 400) return 0;
  const cleanTopMargin = opts?.cleanTopMargin !== false;
  const cleanBottomMargin = opts?.cleanBottomMargin !== false;
  const bands = [
    ...(cleanBottomMargin ? [imgH - Math.max(24, Math.round(imgH * 0.06))] : []),
    ...(cleanTopMargin ? [0] : [])
  ];
  const bandH = Math.max(24, Math.round(imgH * 0.06));
  let cleaned = 0;
  for (const y0 of bands) {
    let img;
    try { img = ctx.getImageData(0, y0, imgW, bandH); } catch { return cleaned; }
    const d = img.data;
    const n = imgW * bandH;
    const hist = new Map();
    for (let i = 0; i < n; i++) {
      const k = i * 4;
      const key = ((d[k] >> 4) << 8) | ((d[k + 1] >> 4) << 4) | (d[k + 2] >> 4);
      hist.set(key, (hist.get(key) || 0) + 1);
    }
    let bestKey = 0, bestN = 0;
    for (const [key, c] of hist) if (c > bestN) { bestN = c; bestKey = key; }
    if (bestN / n < 0.5) continue;
    // average colour of dominant bucket
    let sr = 0, sg = 0, sb = 0, sc = 0;
    for (let i = 0; i < n; i++) {
      const k = i * 4;
      const key = ((d[k] >> 4) << 8) | ((d[k + 1] >> 4) << 4) | (d[k + 2] >> 4);
      if (key === bestKey) { sr += d[k]; sg += d[k + 1]; sb += d[k + 2]; sc++; }
    }
    const br = sr / sc, bg = sg / sc, bb = sb / sc;
    const bl = lum(br, bg, bb);
    let faint = 0, strong = 0;
    for (let i = 0; i < n; i++) {
      const k = i * 4;
      const diff = Math.abs(lum(d[k], d[k + 1], d[k + 2]) - bl);
      if (diff > 50) strong++;
      else if (diff >= 3) faint++;
    }
    // Real art/text in the strip => leave it alone.
    if (strong / n > 0.04 || faint / n < 0.003 || faint / n > 0.4) continue;
    for (let i = 0; i < n; i++) {
      const k = i * 4;
      const diff = Math.abs(lum(d[k], d[k + 1], d[k + 2]) - bl);
      if (diff >= 3 && diff <= 50) {
        d[k] = br; d[k + 1] = bg; d[k + 2] = bb;
        cleaned++;
      }
    }
    ctx.putImageData(img, 0, y0);
  }
  return cleaned;
}

/**
 * Visually erase detected site watermarks/logos on a page canvas before drawing Thai dialogue.
 */
export function eraseWatermarksOnCanvas(ctx, watermarks = [], imgW, imgH, opts = {}) {
  if (!ctx || !imgW || !imgH) return 0;
  const fullH = Number(opts?.fullImgH) > 0 ? Number(opts.fullImgH) : imgH;
  const tileTop = Number(opts?.tileTop) || 0;
  let erased = 0;
  for (const wm of Array.isArray(watermarks) ? watermarks : []) {
    if (!wm) continue;
    const x = Math.max(0, Math.floor((Number(wm.xmin || 0) / 1000) * imgW));
    const y = Math.max(0, Math.floor((Number(wm.ymin || 0) / 1000) * imgH));
    const w = Math.min(imgW - x, Math.ceil(((Number(wm.xmax || 0) - Number(wm.xmin || 0)) / 1000) * imgW));
    const h = Math.min(imgH - y, Math.ceil(((Number(wm.ymax || 0) - Number(wm.ymin || 0)) / 1000) * imgH));
    if (w < 4 || h < 4) continue;
    if ((w > imgW * 0.65 && h > imgH * 0.35) || (w * h > imgW * imgH * 0.18)) continue;
    const ring = sampleRing(ctx, x, y, w, h, imgW, imgH, 6);
    const outerPad = Math.min(36, Math.max(18, Math.round(h * 1.1)));
    const outerRing = !ring?.flat
      ? sampleRing(ctx, x, y, w, h, imgW, imgH, outerPad, Math.max(0, outerPad - 4))
      : null;
    const isNeutralPaper = (r) => Boolean(r && r.chroma <= 24 && (r.lum >= 225 || r.lum <= 35));
    const bg = ring?.flat
      ? ring
      : (outerRing?.flat && isNeutralPaper(outerRing) ? outerRing : null);
    const nearEdge = (tileTop + y) < fullH * 0.08 || (tileTop + y + h) > fullH * 0.92;
    if (bg) {
      let fx = x, fy = y, fw = w, fh = h;
      if (isNeutralPaper(bg)) {
        const maxGrowY = Math.min(48, Math.max(18, Math.round(h * 1.15)));
        const maxGrowX = Math.min(36, Math.max(14, Math.round(h * 0.85)));
        const wx0 = Math.max(0, x - maxGrowX - 3);
        const wy0 = Math.max(0, y - maxGrowY - 3);
        const wx1 = Math.min(imgW, x + w + maxGrowX + 3);
        const wy1 = Math.min(imgH, y + h + maxGrowY + 3);
        const winW = wx1 - wx0;
        const winH = wy1 - wy0;
        if (winW > 4 && winH > 4) {
          let wData = null;
          try { wData = ctx.getImageData(wx0, wy0, winW, winH).data; } catch {}
          if (wData) {
            const isBg = (px, py) => {
              const cx = Math.min(wx1 - 1, Math.max(wx0, px)) - wx0;
              const cy = Math.min(wy1 - 1, Math.max(wy0, py)) - wy0;
              const k = (cy * winW + cx) * 4;
              return wData[k + 3] >= 128
                && Math.abs(wData[k] - bg.r) <= 18
                && Math.abs(wData[k + 1] - bg.g) <= 18
                && Math.abs(wData[k + 2] - bg.b) <= 18;
            };
            let ex0 = x, ey0 = y, ex1 = x + w - 1, ey1 = y + h - 1;
            const scanL = Math.max(wx0, x - maxGrowX);
            const scanR = Math.min(wx1 - 1, x + w - 1 + maxGrowX);
            const maxGapY = Math.min(8, Math.max(3, Math.round(h * 0.25)));
            const scanVerticalRow = (ny) => {
              if (!isBg(scanL, ny) || !isBg(scanR, ny)) return null;
              let hasInk = false;
              for (let px = ex0; px <= ex1; px++) {
                if (!isBg(px, ny)) { hasInk = true; break; }
              }
              if (!hasInk) return false;
              let rowMinX = ex0;
              while (rowMinX > scanL && !isBg(rowMinX - 1, ny)) rowMinX--;
              if (rowMinX === scanL && !isBg(rowMinX, ny)) return null;
              let rowMaxX = ex1;
              while (rowMaxX < scanR && !isBg(rowMaxX + 1, ny)) rowMaxX++;
              if (rowMaxX === scanR && !isBg(rowMaxX, ny)) return null;
              return { rowMinX, rowMaxX };
            };
            let gap = 0, ny = ey1 + 1;
            for (let step = 0; step < maxGrowY && ny < imgH; step++, ny++) {
              const res = scanVerticalRow(ny);
              if (res === null) break;
              if (res) {
                ey1 = ny;
                ex0 = Math.min(ex0, res.rowMinX);
                ex1 = Math.max(ex1, res.rowMaxX);
                gap = 0;
              } else if (++gap > maxGapY) break;
            }
            gap = 0; ny = ey0 - 1;
            for (let step = 0; step < maxGrowY && ny >= 0; step++, ny--) {
              const res = scanVerticalRow(ny);
              if (res === null) break;
              if (res) {
                ey0 = ny;
                ex0 = Math.min(ex0, res.rowMinX);
                ex1 = Math.max(ex1, res.rowMaxX);
                gap = 0;
              } else if (++gap > maxGapY) break;
            }
            let colSteps = 0;
            while (colSteps < maxGrowX && ex0 - 1 >= 0) {
              const nx = ex0 - 1;
              if (!isBg(nx, ey0 - 2) || !isBg(nx, ey1 + 2)) break;
              let hasInk = false;
              for (let py = ey0; py <= ey1; py++) {
                if (!isBg(nx, py)) { hasInk = true; break; }
              }
              if (!hasInk) break;
              ex0 = nx;
              colSteps++;
            }
            colSteps = 0;
            while (colSteps < maxGrowX && ex1 + 1 < imgW) {
              const nx = ex1 + 1;
              if (!isBg(nx, ey0 - 2) || !isBg(nx, ey1 + 2)) break;
              let hasInk = false;
              for (let py = ey0; py <= ey1; py++) {
                if (!isBg(nx, py)) { hasInk = true; break; }
              }
              if (!hasInk) break;
              ex1 = nx;
              colSteps++;
            }
            const ew = ex1 - ex0 + 1;
            const eh = ey1 - ey0 + 1;
            if ((ew !== w || eh !== h) &&
                !(ew > imgW * 0.65 && eh > imgH * 0.35) &&
                ew * eh <= imgW * imgH * 0.18) {
              const checkRing = sampleRing(ctx, ex0, ey0, ew, eh, imgW, imgH, 4);
              if (checkRing && checkRing.nearRatio >= 0.85 && Math.abs(checkRing.lum - bg.lum) <= 18) {
                fx = ex0; fy = ey0; fw = ew; fh = eh;
              } else if (!ring?.flat) {
                continue;
              }
            } else if (!ring?.flat) {
              continue;
            }
          }
        }
      }
      // Flat background: solid fill with the ring colour avoids pale smears.
      ctx.fillStyle = `rgb(${bg.r},${bg.g},${bg.b})`;
      ctx.fillRect(fx - 1, fy - 1, fw + 2, fh + 2);
    } else if (nearEdge) {
      const safeFullBox = Boolean(ring && ring.nearRatio >= 0.65 && ring.chroma <= 28);
      eraseRegionSeamlessly(ctx, x, y, w, h, imgW, imgH, 'seamless', {
        fullBox: safeFullBox,
        featherPx: safeFullBox ? 10 : 6
      });
    } else {
      continue; // busy artwork in the middle of a page: never smear it
    }
    erased++;
  }
  erased += cleanEdgeMarginWatermark(ctx, imgW, imgH, {
    cleanTopMargin: opts?.cleanTopMargin !== false,
    cleanBottomMargin: opts?.cleanBottomMargin !== false
  }) ? 1 : 0;
  return erased;
}

/**
 * Render an entire manga page with all bubbles baked into a PNG/JPEG Blob (for sharing or CBZ export).
 */
export async function renderPageToBlob(srcOrBlob, bubbles = [], options = {}) {
  const isMobile = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  const {
    defaultFont = 'mali',
    fontScale = 1,
    mimeType = 'image/jpeg',
    quality = 0.95,
    watermarks = [],
    eraseWatermarks = true,
    maxPixels = isMobile ? 12_000_000 : 24_000_000,
    maxDim = isMobile ? 4096 : 16384
  } = options;
  const [img] = await Promise.all([
    options.decodedImage || loadImageElement(srcOrBlob), loadPageFonts(bubbles, defaultFont)
  ]);
  const srcW = Math.max(1, img.naturalWidth);
  const srcH = Math.max(1, img.naturalHeight);
  const totalPx = srcW * srcH;
  let scale = (maxPixels > 0 && totalPx > maxPixels) ? Math.sqrt(maxPixels / totalPx) : 1;
  const longest = Math.max(srcW, srcH);
  if (maxDim > 0 && longest * scale > maxDim) scale = Math.min(scale, maxDim / longest);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(srcW * scale));
  canvas.height = Math.max(1, Math.round(srcH * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  if (eraseWatermarks) {
    eraseWatermarksOnCanvas(ctx, watermarks, canvas.width, canvas.height);
  }

  for (const b of layoutBubbles(bubbles, undefined, img)) {
    if (!b.hidden) {
      drawBubbleOnCanvas(ctx, b, canvas.width, canvas.height, defaultFont, fontScale);
    }
  }

  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      resolve(blob);
    }, mimeType, quality);
  });
}

/**
 * Render a manga/webtoon page at full horizontal sharpness by splitting ultra-tall
 * strips into bubble-aware segments so browsers never downscale the strip to fit canvas limits.
 */
export async function renderPageSegmentsToBlobs(srcOrBlob, bubbles = [], options = {}) {
  const isMobile = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  const {
    defaultFont = 'mali',
    fontScale = 1,
    mimeType = 'image/jpeg',
    quality = 0.95,
    watermarks = [],
    eraseWatermarks = true,
    maxDim = isMobile ? 4096 : 8192,
    maxPixels = isMobile ? 10_000_000 : 20_000_000
  } = options;
  const [img] = await Promise.all([
    options.decodedImage || loadImageElement(srcOrBlob),
    loadPageFonts(bubbles, defaultFont)
  ]);
  const srcW = Math.max(1, img.naturalWidth);
  const srcH = Math.max(1, img.naturalHeight);
  const visibleBubbles = (Array.isArray(bubbles) ? bubbles : []).filter((b) => b && !b.hidden && !b.peekOnly);
  const marks = eraseWatermarks && Array.isArray(watermarks) ? watermarks : [];
  const drawList = layoutBubbles(visibleBubbles, (b) => !b.hidden && !b.peekOnly, img);

  if (srcW <= maxDim && srcH <= maxDim && srcW * srcH <= maxPixels) {
    const canvas = document.createElement('canvas');
    canvas.width = srcW;
    canvas.height = srcH;
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, srcW, srcH);
      if (eraseWatermarks) eraseWatermarksOnCanvas(ctx, marks, srcW, srcH);
      for (const b of drawList) {
        if (!b.hidden) drawBubbleOnCanvas(ctx, b, srcW, srcH, defaultFont, fontScale);
      }
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
      return { width: srcW, height: srcH, segments: [{ blob, width: srcW, height: srcH }] };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  const renderW = Math.max(1, Math.min(srcW, maxDim));
  const tScale = renderW / srcW;
  const fullRenderH = Math.max(1, Math.round(srcH * tScale));
  const segmentH = Math.max(400, Math.min(maxDim, Math.floor(maxPixels / renderW)));
  const slices = stripSlices(srcH, [...drawList, ...marks], segmentH);
  const segments = [];

  for (const { top: sy, height: sh } of slices) {
    const tileTop = Math.round(sy * tScale);
    const dh = Math.max(1, Math.round((sy + sh) * tScale) - tileTop);
    const tileBot = tileTop + dh;
    const canvas = document.createElement('canvas');
    canvas.width = renderW;
    canvas.height = dh;
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, sy, srcW, sh, 0, 0, renderW, dh);
      if (eraseWatermarks) {
        const localWms = marks
          .filter((wm) => wm && wm.ymax * fullRenderH / 1000 > tileTop && wm.ymin * fullRenderH / 1000 < tileBot)
          .map((wm) => {
            const localWm = tileBubble(wm, fullRenderH, tileTop, dh);
            return { ...localWm, ymin: Math.max(0, localWm.ymin), ymax: Math.min(1000, localWm.ymax) };
          });
        if (localWms.length || tileTop === 0 || tileBot >= fullRenderH) {
          eraseWatermarksOnCanvas(ctx, localWms, renderW, dh, {
            cleanTopMargin: tileTop === 0,
            cleanBottomMargin: tileBot >= fullRenderH,
            fullImgH: fullRenderH,
            tileTop
          });
        }
      }
      for (const b of drawList) {
        if (b.hidden || b.ymax * fullRenderH / 1000 <= tileTop || b.ymin * fullRenderH / 1000 >= tileBot) continue;
        drawBubbleOnCanvas(ctx, tileBubble(b, fullRenderH, tileTop, dh), renderW, dh, defaultFont, fontScale, false, fullRenderH);
      }
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
      segments.push({ blob, width: renderW, height: dh });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  return { width: srcW, height: srcH, segments };
}

/**
 * Create a lightweight cover thumbnail DataURL from an image Blob.
 */
export async function createThumbnailDataUrl(srcOrBlob, maxW = 360) {
  const img = await loadImageElement(srcOrBlob);
  const ratio = Math.min(1, maxW / img.naturalWidth);
  const w = Math.max(1, Math.round(img.naturalWidth * ratio));
  const h = Math.max(1, Math.round(img.naturalHeight * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  try {
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
