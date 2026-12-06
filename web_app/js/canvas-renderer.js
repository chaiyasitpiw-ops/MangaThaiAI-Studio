/**
 * MangaThai X — On-Device Canvas Cleaner & Thai Manga Typesetter
 * Uses native Intl.Segmenter('th') for authentic Thai word wrapping (zero Python server needed!)
 */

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
    : text.split(/(\s+)/).filter(Boolean);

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
  return out;
}

/**
 * Split an overlong token cleanly by Thai grapheme clusters so tone marks/vowels never detach from base consonants.
 */
export function splitLongToken(ctx, token, maxWidth) {
  const graphemes = graphemeSegmenter
    ? Array.from(graphemeSegmenter.segment(token), (s) => s.segment)
    : Array.from(token);
  const parts = [];
  let cur = '';
  for (const g of graphemes) {
    const cand = cur + g;
    if (ctx.measureText(cand).width <= maxWidth || !cur) {
      cur = cand;
    } else {
      parts.push(cur);
      cur = g;
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

/**
 * Wrap text into lines that fit maxWidth on a Canvas 2D context.
 */
export function wrapTextLines(ctx, text, maxWidth) {
  const paragraphs = String(text || '').split(/\r?\n/);
  const lines = [];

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
        for (let p = 0; p < parts.length - 1; p++) {
          if (parts[p].trim()) lines.push(parts[p].trim());
        }
        current = parts[parts.length - 1] || '';
      } else {
        if (current.trim()) lines.push(current.trim());
        const tokTrim = tok.trimStart();
        if (ctx.measureText(tokTrim).width > maxWidth) {
          const parts = splitLongToken(ctx, tokTrim, maxWidth);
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
  return lines;
}

/**
 * Balance multi-line text so the bottom line isn't a tiny orphan word when a slightly narrower width keeps the same line count.
 */
export function balanceWrappedLines(ctx, text, maxWidth, baseLines) {
  if (!Array.isArray(baseLines) || baseLines.length < 2) return baseLines;
  let best = baseLines;
  for (const factor of [0.88, 0.78]) {
    const cand = wrapTextLines(ctx, text, maxWidth * factor);
    if (
      cand.length === baseLines.length &&
      cand.every((l) => ctx.measureText(l).width <= maxWidth)
    ) {
      best = cand;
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
    const isUniform = stdDev < 36 && chroma < 52;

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

/**
 * Draw a single cleaned bubble + auto-fitted Thai typography onto ctx.
 * Bubble coordinates are normalized 0..1000 (ymin, xmin, ymax, xmax).
 */
export function drawBubbleOnCanvas(ctx, bubble, imgW, imgH, defaultFont = 'mali') {
  const x = (bubble.xmin / 1000) * imgW;
  const y = (bubble.ymin / 1000) * imgH;
  const w = Math.max(16, ((bubble.xmax - bubble.xmin) / 1000) * imgW);
  const h = Math.max(16, ((bubble.ymax - bubble.ymin) / 1000) * imgH);

  let shape = bubble.shape || 'ellipse';
  let bgColor = bubble.bgColor;
  let textColor = bubble.textColor;
  let isUniform = true;

  if (!bgColor || bgColor === 'auto') {
    const sampled = sampleBubbleColors(ctx, x, y, w, h, imgW, imgH);
    bgColor = sampled.bgColor;
    isUniform = sampled.isUniform;
    if (!textColor || textColor === 'auto') textColor = sampled.textColor;
  }
  if (!textColor || textColor === 'auto') {
    textColor = '#111111';
  }

  // Artwork protection guard: allow large confirmed shout bubbles while protecting colorful non-bubble scenes
  const isManual = String(bubble.id || '').startsWith('manual_');
  const normArea = ((bubble.xmax - bubble.xmin) / 1000) * ((bubble.ymax - bubble.ymin) / 1000);
  const isConfirmedBubble = bubble.bgColor === '#ffffff' || bubble.bgColor === '#111111' || isUniform;
  const isSuspiciouslyGiant = !isManual && (
    isConfirmedBubble
      ? ((w > imgW * 0.88 && h > imgW * 0.88) || normArea > 0.45)
      : ((w > imgW * 0.68 && h > imgW * 0.68) || normArea > 0.28)
  );
  if (isSuspiciouslyGiant) {
    shape = 'transparent';
  } else if (!isManual && (!bubble.bgColor || bubble.bgColor === 'auto') && !isUniform) {
    // Colorful artwork behind text -> preserve original art & draw crisp outlined text instead!
    shape = 'transparent';
  }

  // 1. Clean original text backdrop (only on real uniform speech bubbles or soft-feathered boxes)
  if (shape !== 'transparent') {
    ctx.save();
    ctx.fillStyle = bgColor;
    ctx.shadowColor = bgColor;

    if (shape === 'soft') {
      const padSoftX = Math.max(4, w * 0.04);
      const padSoftY = Math.max(3, h * 0.04);
      const sx = x - padSoftX;
      const sy = y - padSoftY;
      const sw = w + padSoftX * 2;
      const sh = h + padSoftY * 2;
      const r = Math.min(sw, sh) * 0.24;
      ctx.shadowBlur = Math.min(18, Math.max(8, Math.min(w, h) * 0.16));
      for (let pass = 0; pass < 2; pass++) {
        roundRect(ctx, sx, sy, sw, sh, r);
        ctx.fill();
      }
    } else if (shape === 'ellipse') {
      ctx.shadowBlur = Math.min(4, Math.max(1.5, Math.min(w, h) * 0.025));
      ctx.beginPath();
      ctx.ellipse(x + w / 2, y + h / 2, w * 0.5 + 2, h * 0.5 + 2, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (shape === 'rounded') {
      ctx.shadowBlur = Math.min(4, Math.max(1.5, Math.min(w, h) * 0.025));
      const r = Math.min(w, h) * 0.18;
      roundRect(ctx, x - 2, y - 2, w + 4, h + 4, r);
      ctx.fill();
    } else {
      ctx.shadowBlur = Math.min(4, Math.max(1.5, Math.min(w, h) * 0.025));
      ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    }
    ctx.restore();
  }

  // 2. Render auto-fitted Thai text
  const text = (bubble.thai || bubble.text || '').trim();
  if (!text) return;

  const fontKey = bubble.fontFamily || defaultFont || 'mali';
  const fontCss = (FONT_PRESETS[fontKey] || FONT_PRESETS.mali).css;
  const fontWeight = bubble.bold === false ? '600' : '700';

  const isSmallBox = w < 90 || h < 55;
  const padX = shape === 'ellipse'
    ? (isSmallBox ? w * 0.08 : w * 0.13)
    : (isSmallBox ? w * 0.04 : w * 0.07);
  const padY = shape === 'ellipse'
    ? (isSmallBox ? h * 0.08 : h * 0.12)
    : (isSmallBox ? h * 0.05 : h * 0.07);
  const innerW = Math.max(12, w - padX * 2);
  const innerH = Math.max(12, h - padY * 2);

  // Auto-size font from max down to min so Thai text never overflows bubble
  let fontSize = bubble.fontSize
    ? Math.max(10, (bubble.fontSize / 1000) * imgW)
    : Math.max(11, Math.min(imgW * 0.055, Math.sqrt((innerW * innerH) / Math.max(3, text.length * 0.72))));

  let lines, lineHeight;
  const LINE_HEIGHT_RATIO = isSmallBox ? 1.24 : 1.30;
  // Fit the largest whole-word layout inside a rectangle inscribed in the bubble.
  const fitW = shape === 'ellipse' ? Math.min(innerW, w / Math.SQRT2) : innerW;
  const fitH = shape === 'ellipse' ? Math.min(innerH, h / Math.SQRT2) : innerH;
  while (true) {
    ctx.font = `${fontWeight} ${fontSize}px ${fontCss}`;
    lines = wrapTextLines(ctx, text, fitW);
    lineHeight = fontSize * LINE_HEIGHT_RATIO;
    const widest = Math.max(...lines.map(line => ctx.measureText(line).width), 1);
    if (bubble.fontSize || (lines.length * lineHeight <= fitH && widest <= fitW) || fontSize <= 1) break;
    fontSize = Math.max(1, fontSize - Math.max(0.5, fontSize * 0.05));
  }
  if (!bubble.fontSize && lines.length >= 2) {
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

  const totalTextH = lines.length * lineHeight;
  let curY = y + h / 2 - totalTextH / 2 + lineHeight / 2;

  const useStroke = shape === 'transparent' || shape === 'soft' || bubble.outline;
  const strokeColor = textColor.toLowerCase() === '#ffffff' ? '#111111' : '#ffffff';

  for (const line of lines) {
    if (useStroke) {
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = shape === 'soft' ? Math.max(2, fontSize * 0.13) : Math.max(3, fontSize * 0.18);
      ctx.strokeText(line, x + w / 2, curY);
    }
    ctx.fillStyle = textColor;
    ctx.fillText(line, x + w / 2, curY);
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
    let revoke = null;
    if (srcOrBlob instanceof Blob) {
      revoke = URL.createObjectURL(srcOrBlob);
      img.src = revoke;
    } else {
      img.crossOrigin = 'anonymous';
      img.src = srcOrBlob;
    }
    img.onload = () => {
      if (revoke) URL.revokeObjectURL(revoke);
      resolve(img);
    };
    img.onerror = (err) => {
      if (revoke) URL.revokeObjectURL(revoke);
      reject(err);
    };
  });
}

/**
 * Render an entire manga page with all bubbles baked into a PNG/JPEG Blob (for sharing or CBZ export).
 */
export async function renderPageToBlob(srcOrBlob, bubbles = [], options = {}) {
  const { defaultFont = 'mali', mimeType = 'image/jpeg', quality = 0.92 } = options;
  const img = await loadImageElement(srcOrBlob);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);

  for (const b of bubbles) {
    if (!b.hidden) {
      drawBubbleOnCanvas(ctx, b, canvas.width, canvas.height, defaultFont);
    }
  }

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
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
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.8);
}
