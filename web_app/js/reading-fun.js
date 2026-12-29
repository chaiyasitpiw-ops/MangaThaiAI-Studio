import { panelLines, detectPanels } from './panels.js';
import { prior, compareChapters, scopedSeries } from './chronology.js';
import { wrapTextLines } from './canvas-renderer.js';
import { readingOrder, roles } from './scene-language.js';
import { TONE_PRESETS } from './translation-style.js';
import { downloadBlob } from './dom-utils.js';

const el = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const SCENE_TAGS = [
  { id: 'fire', label: '🔥 เดือด' },
  { id: 'laugh', label: '😂 ฮา' },
  { id: 'cry', label: '😭 ซึ้ง' },
  { id: 'peak', label: '🤯 พีค' },
  { id: 'heart', label: '💖 ฟิน' }
];

export const sceneTagLabel = (id) => SCENE_TAGS.find((t) => t.id === id)?.label || '';

const SPEAKER_PITCHES = [1, 0.88, 1.12, 0.97];

export function dubProsody(bubble, baseRate = 1, speakerIndex = 0, prefs = {}) {
  const safeRate = clamp(Number(baseRate) || 1, 0.6, 1.6);
  const basePitch = SPEAKER_PITCHES[((Number(speakerIndex) || 0) % 4 + 4) % 4];
  const role = bubble?.role || 'auto';
  const mood = String(bubble?.mood || '');
  const thai = String(bubble?.thai || '');

  if (role === 'sfx' && prefs?.dubSkipSfx) {
    return { skip: true, rate: safeRate, pitch: basePitch, volume: 0, pauseMs: 40, moodLabel: 'SFX' };
  }
  if (prefs?.dubMood === false) {
    return { skip: false, rate: safeRate, pitch: basePitch, volume: 1, pauseMs: 80, moodLabel: '' };
  }

  let rate = safeRate;
  let pitch = basePitch;
  let volume = 1;
  let pauseMs = 80;
  let moodLabel = '';

  if (role === 'sfx') {
    rate = clamp(safeRate * 1.12, 0.6, 1.8);
    pitch = clamp(basePitch * 1.06, 0.65, 1.6);
    volume = 0.95;
    pauseMs = 55;
    moodLabel = 'เสียงประกอบ';
  } else if (role === 'thought' || /เศร้า|กระซิบ|เขิน|sad|whisper/i.test(mood)) {
    rate = clamp(safeRate * 0.9, 0.55, 1.8);
    pitch = clamp(basePitch * 0.92, 0.6, 1.6);
    volume = 0.82;
    pauseMs = 170;
    moodLabel = role === 'thought' ? 'คิดในใจ' : 'นุ่มนวล';
  } else if (/โกรธ|ตะโกน|ตกใจ|angry|shout|excited/i.test(mood) || /[!！]{2}/.test(thai)) {
    rate = clamp(safeRate * 1.12, 0.6, 1.9);
    pitch = clamp(basePitch * 1.12, 0.7, 1.7);
    volume = 1;
    pauseMs = 110;
    moodLabel = 'เข้มข้น';
  }

  if (/(?:\.{3}|…)\s*$/.test(thai)) {
    pauseMs = Math.max(pauseMs, 210);
  }

  return { skip: false, rate, pitch, volume, pauseMs, moodLabel };
}

export function captureSceneThumb(canvas, bubble) {
  if (!canvas || !canvas.width || !canvas.height) return '';
  try {
    const cw = canvas.width;
    const ch = canvas.height;
    let sx = 0;
    let sy = 0;
    let sw = cw;
    let sh = Math.min(ch, Math.round(cw * 0.72));

    if (bubble && Number.isFinite(bubble.xmin) && Number.isFinite(bubble.xmax) && Number.isFinite(bubble.ymin) && Number.isFinite(bubble.ymax)) {
      const bx = (bubble.xmin / 1000) * cw;
      const by = (bubble.ymin / 1000) * ch;
      const bw = Math.max(cw * 0.1, ((bubble.xmax - bubble.xmin) / 1000) * cw);
      const bh = Math.max(ch * 0.08, ((bubble.ymax - bubble.ymin) / 1000) * ch);
      const cx = bx + bw / 2;
      const cy = by + bh / 2;
      sw = clamp(Math.max(bw * 2.2, cw * 0.42), cw * 0.42, cw);
      sh = clamp(Math.max(bh * 2.2, sw * 0.65), sw * 0.625, sw * 0.75);
      if (sh > ch) {
        sh = ch;
        sw = clamp(sh / 0.65, cw * 0.42, cw);
      }
      sx = clamp(cx - sw / 2, 0, Math.max(0, cw - sw));
      sy = clamp(cy - sh / 2, 0, Math.max(0, ch - sh));
    } else {
      sy = Math.max(0, Math.round((ch - sh) * 0.35));
    }

    const outW = Math.min(360, Math.max(120, Math.round(sw)));
    const outH = Math.max(80, Math.round((outW * sh) / sw));
    const scratch = document.createElement('canvas');
    try {
      scratch.width = outW;
      scratch.height = outH;
      const ctx = scratch.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, outW, outH);
      return scratch.toDataURL('image/jpeg', 0.78);
    } finally {
      scratch.width = 0;
      scratch.height = 0;
    }
  } catch {
    return '';
  }
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

const QUOTE_THEMES = {
  midnight: {
    bgTop: '#160836',
    bgBottom: '#2d1459',
    cardBg: 'rgba(255, 255, 255, 0.06)',
    border: 'rgba(206, 154, 255, 0.42)',
    accent: '#d8b4fe',
    text: '#fff6e8',
    muted: '#cbbbe2',
    pillBg: 'rgba(206, 154, 255, 0.2)',
    pillText: '#f3e8ff'
  },
  paper: {
    bgTop: '#fff9ef',
    bgBottom: '#f2e6fa',
    cardBg: 'rgba(255, 255, 255, 0.78)',
    border: 'rgba(114, 52, 174, 0.28)',
    accent: '#6d28d9',
    text: '#1f103d',
    muted: '#5f4d78',
    pillBg: 'rgba(114, 52, 174, 0.12)',
    pillText: '#4c1d95'
  },
  crimson: {
    bgTop: '#2a0918',
    bgBottom: '#57122f',
    cardBg: 'rgba(255, 240, 245, 0.07)',
    border: 'rgba(253, 164, 175, 0.42)',
    accent: '#fda4af',
    text: '#fff5f7',
    muted: '#f5cbd3',
    pillBg: 'rgba(253, 164, 175, 0.2)',
    pillText: '#ffe4e6'
  }
};

export async function renderQuoteCard(canvasEl, entry, seriesTitle, options = {}) {
  if (!canvasEl) return;
  const W = 960;
  const H = 1120;
  canvasEl.width = W;
  canvasEl.height = H;
  const ctx = canvasEl.getContext('2d');
  if (!ctx) return;

  const theme = QUOTE_THEMES[options.theme] || QUOTE_THEMES.midnight;
  const bilingual = Boolean(options.bilingual);

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, theme.bgTop);
  grad.addColorStop(1, theme.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Subtle ambient glow
  const glow = ctx.createRadialGradient(W * 0.8, H * 0.15, 20, W * 0.8, H * 0.15, 420);
  glow.addColorStop(0, theme.pillBg);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Outer card frame
  drawRoundedRect(ctx, 48, 48, W - 96, H - 96, 36);
  ctx.fillStyle = theme.cardBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = theme.border;
  ctx.stroke();

  // Header pill
  const headerText = 'Hanru · ฉากโปรด';
  ctx.font = "600 24px 'Prompt', 'Kanit', sans-serif";
  const hw = ctx.measureText(headerText).width + 44;
  drawRoundedRect(ctx, 88, 88, hw, 50, 25);
  ctx.fillStyle = theme.pillBg;
  ctx.fill();
  ctx.fillStyle = theme.pillText;
  ctx.textBaseline = 'middle';
  ctx.fillText(headerText, 110, 113);

  const tagText = sceneTagLabel(entry?.tag);
  if (tagText) {
    const tw = ctx.measureText(tagText).width + 40;
    drawRoundedRect(ctx, W - 88 - tw, 88, tw, 50, 25);
    ctx.fillStyle = theme.pillBg;
    ctx.fill();
    ctx.fillStyle = theme.pillText;
    ctx.fillText(tagText, W - 68 - tw, 113);
  }

  // Scene artwork frame
  const imgX = 88;
  const imgY = 166;
  const imgW = W - 176;
  const imgH = 440;
  const img = await loadImage(entry?.thumbDataUrl || '');
  ctx.save();
  drawRoundedRect(ctx, imgX, imgY, imgW, imgH, 26);
  ctx.clip();
  if (img) {
    const scale = Math.max(imgW / img.width, imgH / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, imgX + (imgW - dw) / 2, imgY + (imgH - dh) / 2, dw, dh);
  } else {
    const fallbackGrad = ctx.createLinearGradient(imgX, imgY, imgX + imgW, imgY + imgH);
    fallbackGrad.addColorStop(0, theme.pillBg);
    fallbackGrad.addColorStop(1, 'rgba(0,0,0,0.2)');
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(imgX, imgY, imgW, imgH);
    ctx.fillStyle = theme.accent;
    ctx.font = "700 120px Georgia, serif";
    ctx.textAlign = 'center';
    ctx.fillText('“ ”', imgX + imgW / 2, imgY + imgH / 2 + 12);
    ctx.textAlign = 'left';
  }
  ctx.restore();
  drawRoundedRect(ctx, imgX, imgY, imgW, imgH, 26);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Quote body
  const quoteText = String(entry?.quote || entry?.note || 'ฉากโปรด').trim();
  const maxTextW = W - 196;
  let y = 656;

  ctx.textBaseline = 'top';
  ctx.fillStyle = theme.accent;
  ctx.font = "700 58px Georgia, serif";
  ctx.fillText('“', 88, y - 22);

  let fontSize = quoteText.length > 90 ? 34 : quoteText.length > 48 ? 40 : 46;
  ctx.font = `700 ${fontSize}px 'Kanit', 'Mali', 'Prompt', sans-serif`;
  let lines = wrapTextLines(ctx, quoteText, maxTextW).slice(0, 4);
  if (lines.length >= 4 && fontSize > 34) {
    fontSize = 34;
    ctx.font = `700 ${fontSize}px 'Kanit', 'Mali', 'Prompt', sans-serif`;
    lines = wrapTextLines(ctx, quoteText, maxTextW).slice(0, 4);
  }
  ctx.fillStyle = theme.text;
  const lineH = Math.round(fontSize * 1.42);
  for (const line of lines) {
    ctx.fillText(line, 118, y);
    y += lineH;
  }

  if (entry?.speaker) {
    y += 10;
    ctx.font = "600 26px 'Prompt', sans-serif";
    ctx.fillStyle = theme.accent;
    ctx.fillText(`— ${entry.speaker}`, 118, y);
    y += 42;
  }

  if (bilingual && entry?.original) {
    y += 10;
    ctx.font = "500 24px 'Prompt', sans-serif";
    ctx.fillStyle = theme.muted;
    const origLines = wrapTextLines(ctx, String(entry.original).trim(), maxTextW).slice(0, 2);
    for (const ol of origLines) {
      ctx.fillText(ol, 118, y);
      y += 34;
    }
  }

  if (entry?.note && entry.quote && entry.note.trim() !== entry.quote.trim() && y < 950) {
    y += 12;
    ctx.font = "400 22px 'Prompt', sans-serif";
    ctx.fillStyle = theme.muted;
    const noteLines = wrapTextLines(ctx, `โน้ต: ${entry.note.trim()}`, maxTextW).slice(0, 2);
    for (const nl of noteLines) {
      ctx.fillText(nl, 118, y);
      y += 30;
    }
  }

  // Divider + footer
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(88, H - 146);
  ctx.lineTo(W - 88, H - 146);
  ctx.stroke();

  const footer = [seriesTitle, entry?.title, Number.isInteger(entry?.index) ? `หน้า ${entry.index + 1}` : '']
    .filter(Boolean)
    .join(' · ');
  ctx.font = "600 24px 'Prompt', sans-serif";
  ctx.fillStyle = theme.text;
  ctx.textBaseline = 'middle';
  ctx.fillText(footer.slice(0, 62), 88, H - 104);

  ctx.font = "500 20px 'Prompt', sans-serif";
  ctx.fillStyle = theme.muted;
  ctx.textAlign = 'right';
  ctx.fillText('hanru', W - 88, H - 104);
  ctx.textAlign = 'left';
}

let activeQuoteState = null;

export function openQuoteCardModal(entry, seriesTitle, notify) {
  const dialog = el('quoteCardModal');
  const canvas = el('quoteCardCanvas');
  const themeSelect = el('quoteThemeSelect');
  const bilingualToggle = el('quoteBilingualToggle');
  if (!dialog || !canvas) return;

  activeQuoteState = { entry, seriesTitle };
  if (bilingualToggle) {
    bilingualToggle.disabled = !entry?.original;
    bilingualToggle.checked = Boolean(entry?.original && bilingualToggle.checked);
  }

  const draw = () => {
    if (!activeQuoteState) return;
    renderQuoteCard(canvas, activeQuoteState.entry, activeQuoteState.seriesTitle, {
      theme: themeSelect?.value || 'midnight',
      bilingual: Boolean(bilingualToggle?.checked)
    });
  };

  if (!dialog.dataset.wired) {
    dialog.dataset.wired = '1';
    dialog.addEventListener('close', () => {
      canvas.width = 0;
      canvas.height = 0;
    });
    themeSelect?.addEventListener('change', draw);
    bilingualToggle?.addEventListener('change', draw);
    el('btnQuoteClose')?.addEventListener('click', () => dialog.close());
    el('btnQuoteDownload')?.addEventListener('click', () => {
      canvas.toBlob((blob) => {
        if (!blob) return;
        downloadBlob(blob, 'hanru-quote.png');
        notify?.('บันทึกการ์ดคำคมลงเครื่องแล้ว');
      }, 'image/png');
    });
    el('btnQuoteShare')?.addEventListener('click', async () => {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return;
      const file = new File([blob], 'hanru-quote.png', { type: 'image/png' });
      try {
        if (navigator.share && navigator.canShare?.({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: activeQuoteState?.seriesTitle || 'Hanru',
            text: activeQuoteState?.entry?.quote || activeQuoteState?.entry?.note || ''
          });
          return;
        }
      } catch (e) {
        if (e?.name === 'AbortError') return;
      }
      downloadBlob(blob, 'hanru-quote.png');
      notify?.('บันทึกการ์ดคำคมลงเครื่องแล้ว');
    });
  }

  if (!dialog.open) dialog.showModal();
  draw();
}

export function installGuidedSpotlight({ state, jumpToPage, ensurePageImage, notify, stopScroll, stopDub, prefs }) {
  const root = el('guidedSpotlight');
  const stage = root?.querySelector('.guided-stage');
  const wrap = root?.querySelector('.guided-canvas-wrap');
  const canvas = el('guidedCanvas');
  const focusBox = el('guidedFocusBox');
  const metaEl = el('guidedMeta');
  const speakerEl = el('guidedSpeaker');
  const roleBadge = el('guidedRoleBadge');
  const textEl = el('guidedText');
  const origBtn = el('guidedOrigToggle');
  const prevBtn = el('guidedPrev');
  const nextBtn = el('guidedNext');
  const speakBtn = el('guidedSpeak');
  const closeBtn = el('guidedClose');
  const autoBtn = el('guidedAuto');
  let autoplay = false, timer, renderId = 0;
  function play(enabled) {
    clearTimeout(timer);
    autoplay = enabled;
    root.classList.toggle('motion-playing',enabled);
    autoBtn.textContent = enabled ? 'Ⅱ พัก' : '▶ เล่นอัตโนมัติ';
    autoBtn.setAttribute('aria-pressed',String(enabled));
    if (!enabled) return;
    const delay = clamp(1500 + textEl.textContent.length * 85, 2200, 11000);
    timer = setTimeout(() => {
      if (!isOpenFlag || document.hidden || !findNextTarget()) return play(false);
      step(1);
    }, delay);
  }
  autoBtn.onclick = () => play(!autoplay);
  document.addEventListener('visibilitychange', () => { if (document.hidden && autoplay) play(false); });

  let isOpenFlag = false;
  let pageIndex = 0;
  let bubbleIndex = 0;
  let showOrig = false;
  let renderedPageId = null;

  const isRtl = () => el('readerModeSelect')?.value === 'manga_rtl';
  let panelMode=false;
  const bubblesOf = (idx) => {
    const page=state.pages?.[idx];
    const lines=readingOrder(
      (state.pages?.[idx]?.bubbles || []).filter((b) => !b.hidden && (b.thai?.trim() || b.original?.trim())),
      isRtl()
    );
    if (!panelMode || !page) return lines;
    const panels=page.panels || [];
    if(panels.length<2) return lines;
    return panelLines(readingOrder(panels,isRtl()),lines);
  };

  async function paintGuidedPage(idx, id) {
    const page = state.pages?.[idx];
    if (!page || !canvas) return false;
    if (renderedPageId === page.id && canvas.width > 0) return true;
    const readerCanvas = el('readerCanvas_' + idx);
    if (readerCanvas && !readerCanvas.parentElement.querySelector('.reader-canvas-tile') && readerCanvas.dataset.painted === '1' && readerCanvas.width > 0 && readerCanvas.height > 0) {
      canvas.width = readerCanvas.width;
      canvas.height = readerCanvas.height;
      canvas.getContext('2d').drawImage(readerCanvas, 0, 0);
      renderedPageId = page.id;
      return true;
    }
    try {
      jumpToPage?.(idx);
      const img = await ensurePageImage?.(page);
      if (!img || id !== renderId) return false;
      const maxW = 1000;
      const ratio = Math.min(1,maxW/img.naturalWidth,8000/img.naturalHeight);
      canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      renderedPageId = page.id;
      return true;
    } catch {
      return false;
    }
  }

  async function renderCurrent() {
    if (!isOpenFlag || !root || !stage || !wrap || !canvas || !focusBox) return;
    const list = bubblesOf(pageIndex);
    if (!list.length) return;
    bubbleIndex = clamp(bubbleIndex, 0, list.length - 1);
    const b = list[bubbleIndex];

    const id = ++renderId;
    clearTimeout(timer);
    const painted = await paintGuidedPage(pageIndex, id);
    if (!isOpenFlag || id !== renderId) return;
    canvas.hidden = !painted;
    focusBox.hidden = !painted;

    const stageW = Math.max(240, stage.clientWidth || window.innerWidth);
    const stageH = Math.max(200, stage.clientHeight || window.innerHeight * 0.62);
    const fitScale = Math.min(stageW / Math.max(1, canvas.width), stageH / Math.max(1, canvas.height));
    const displayW = canvas.width * fitScale;
    const displayH = canvas.height * fitScale;

    wrap.style.width = displayW + 'px';
    wrap.style.height = displayH + 'px';
    canvas.style.width = '100%';
    canvas.style.height = '100%';

    const xMin = clamp(Number(b.xmin) || 0, 0, 990);
    const yMin = clamp(Number(b.ymin) || 0, 0, 990);
    const xMax = clamp(Number(b.xmax) || xMin + 80, xMin + 10, 1000);
    const yMax = clamp(Number(b.ymax) || yMin + 80, yMin + 10, 1000);

    const bw = Math.max(24, ((xMax - xMin) / 1000) * displayW);
    const bh = Math.max(24, ((yMax - yMin) / 1000) * displayH);
    const cx = (((xMin + xMax) / 2) / 1000) * displayW;
    const cy = (((yMin + yMax) / 2) / 1000) * displayH;

    const zoom = panelMode ? clamp(Math.min(stageW/bw,stageH/bh)*.96,1,5)
      : clamp(Math.min(stageW / (bw * 2.1), stageH / (bh * 2.3)), 1.15, 2.8);
    const tx = stageW / 2 - cx * zoom;
    const ty = stageH / 2 - cy * zoom;
    wrap.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${zoom})`;

    focusBox.style.left = xMin / 10 + '%';
    focusBox.style.top = yMin / 10 + '%';
    focusBox.style.width = (xMax - xMin) / 10 + '%';
    focusBox.style.height = (yMax - yMin) / 10 + '%';

    metaEl.textContent = `บับเบิล ${bubbleIndex + 1}/${list.length} · หน้า ${pageIndex + 1}/${state.pages.length}`;
    if(panelMode && b.panelPath!==undefined && state.pages[pageIndex].panels?.length>1) metaEl.textContent=metaEl.textContent.replace('บับเบิล','ช่องภาพ');
    speakerEl.textContent = b.speaker?.trim() || 'บทพูด';
    const roleLabel = b.role && b.role !== 'auto' ? roles[b.role] || '' : '';
    roleBadge.textContent = [roleLabel, b.mood].filter(Boolean).join(' · ');
    roleBadge.hidden = !roleBadge.textContent;
    textEl.textContent = showOrig ? b.original || '—' : b.thai || b.original || '—';
    origBtn.textContent = showOrig ? 'ดูไทย' : 'ดูต้นฉบับ';
    origBtn.disabled = !b.original;
    speakBtn.disabled = !b.thai?.trim();

    prevBtn.disabled = !findPrevTarget();
    nextBtn.disabled = !findNextTarget();
    autoBtn.disabled = nextBtn.disabled;
    play(autoplay && !nextBtn.disabled);
  }

  function findNextTarget() {
    const cur = bubblesOf(pageIndex);
    if (bubbleIndex + 1 < cur.length) return { p: pageIndex, b: bubbleIndex + 1 };
    for (let i = pageIndex + 1; i < (state.pages?.length || 0); i++) {
      if (bubblesOf(i).length) return { p: i, b: 0 };
    }
    return null;
  }

  function findPrevTarget() {
    if (bubbleIndex - 1 >= 0) return { p: pageIndex, b: bubbleIndex - 1 };
    for (let i = pageIndex - 1; i >= 0; i--) {
      const list = bubblesOf(i);
      if (list.length) return { p: i, b: list.length - 1 };
    }
    return null;
  }

  async function step(dir) {
    const target = dir > 0 ? findNextTarget() : findPrevTarget();
    if (!target) return;
    if (target.p !== pageIndex) {
      const page=state.pages[target.p];
      if(panelMode && page.panels?.[0]?.panelPath===undefined) {
        const id=++renderId;
        try {
          const img=await ensurePageImage(page);
          if(id!==renderId || !isOpenFlag) return;
          page.panels=detectPanels(img,page.bubbles || [],isRtl());
          if(dir<0) target.b=Math.max(0,bubblesOf(target.p).length-1);
        } catch { if(id!==renderId || !isOpenFlag) return; }
      }
      renderedPageId = null;
      jumpToPage?.(target.p);
    }
    pageIndex = target.p;
    bubbleIndex = target.b;
    showOrig = false;
    await renderCurrent();
  }

  async function open(startPageIdx = 0, startBubble = null, auto = false, byPanel = false) {
    if (!root) return false;
    panelMode=byPanel;
    if(panelMode) {
      const page=state.pages[startPageIdx], gen=state.readerGeneration;
      if(page && page.panels?.[0]?.panelPath===undefined) {
        try {
          const img=await ensurePageImage(page);
          if(gen!==state.readerGeneration) return false;
          page.panels=detectPanels(img,page.bubbles || [],isRtl());
        } catch { if(gen!==state.readerGeneration) return false; }
      }
      if(!(page?.panels?.length>1)) notify('ไม่พบร่องช่องภาพชัดเจน ใช้กรอบบทพูดแทน');
    }
    stopScroll?.();
    stopDub?.();

    let foundPage = -1;
    let foundIdx = 0;
    for (let i = Math.max(0, startPageIdx); i < (state.pages?.length || 0); i++) {
      const list = bubblesOf(i);
      if (list.length) {
        foundPage = i;
        if (startBubble) {
          const hit = list.findIndex((b) => b === startBubble || (b.id && b.id === startBubble.id));
          if (hit >= 0) foundIdx = hit;
        }
        break;
      }
    }
    if (foundPage < 0) {
      for (let i = 0; i < (state.pages?.length || 0); i++) {
        if (bubblesOf(i).length) {
          foundPage = i;
          break;
        }
      }
    }
    if (foundPage < 0) {
      notify?.('ยังไม่มีกรอบบทพูดที่แปลแล้วในตอนนี้');
      return false;
    }

    pageIndex = foundPage;
    bubbleIndex = foundIdx;
    showOrig = false;
    renderedPageId = null;
    if (foundPage !== startPageIdx) jumpToPage?.(foundPage);
    autoplay = auto;
    isOpenFlag = true;
    root.hidden = false;
    await renderCurrent();
    return true;
  }

  function close() {
    if (!root) return;
    renderId++;
    play(false);
    isOpenFlag = false;
    root.hidden = true;
    renderedPageId = null;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  if (root && !root.dataset.wired) {
    root.dataset.wired = '1';
    prevBtn?.addEventListener('click', () => step(-1));
    nextBtn?.addEventListener('click', () => step(1));
    closeBtn?.addEventListener('click', close);
    origBtn?.addEventListener('click', () => {
      showOrig = !showOrig;
      renderCurrent();
    });
    speakBtn?.addEventListener('click', () => {
      play(false);
      const synth = window.speechSynthesis;
      const b = bubblesOf(pageIndex)[bubbleIndex];
      if (!synth || !window.SpeechSynthesisUtterance || !b?.thai?.trim()) return;
      synth.cancel();
      const prosody = dubProsody(b, prefs?.dubRate || 1, 0, { ...prefs, dubSkipSfx: false });
      const u = new SpeechSynthesisUtterance(b.thai);
      u.lang = 'th-TH';
      u.rate = prosody.rate;
      u.pitch = prosody.pitch;
      u.volume = prosody.volume;
      const thVoices = synth.getVoices?.().filter((v) => /^th(-|_|$)/i.test(v.lang)) || [];
      if (thVoices.length) u.voice = thVoices[0];
      synth.speak(u);
    });
    stage?.addEventListener('click', (e) => {
      if (!isOpenFlag) return;
      const rect = stage.getBoundingClientRect();
      const rel = (e.clientX - rect.left) / Math.max(1, rect.width);
      if (rel < 0.35) step(-1);
      else step(1);
    });
    document.addEventListener('keydown', (e) => {
      if (!isOpenFlag) return;
      if (e.target === autoBtn && (e.key === 'Enter' || e.key === ' ')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        step(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        step(-1);
      }
    });
  }

  return { open, close, isOpen: () => isOpenFlag };
}

export function buildRecapData(series, chapter, prevReadAt = 0, now = Date.now()) {
  const daysAway = prevReadAt > 0 ? Math.max(0, Math.floor((now - prevReadAt) / 86400000)) : 0;
  series = scopedSeries(series || {}, chapter);
  const recentRecaps = (series?.recaps || [])
    .filter((r) => r && (!chapter?.title && !chapter?.createdAt ? r.id !== chapter?.id : prior(r,chapter)) && r.summary?.trim())
    .sort(compareChapters)
    .slice(-2);

  const charMap = new Map();
  for (const p of series?.portraits || []) {
    const key = String(p?.name || '').trim().toLowerCase();
    if (!key) continue;
    charMap.set(key, { name: String(p.name).trim(), jpeg: p.jpeg || '', personality: '', voice: '' });
  }
  for (const v of series?.speakerVoices || []) {
    const key = String(v?.name || '').trim().toLowerCase();
    if (!key) continue;
    const existing = charMap.get(key) || { name: String(v.name).trim(), jpeg: '', personality: '', voice: '' };
    existing.personality = String(v.personality || '').trim();
    existing.voice = v.voice || '';
    charMap.set(key, existing);
  }
  const characters = [...charMap.values()].slice(0, 6);
  const autoNotes = String(series?.autoNotes || '').trim();
  const memory = ''; // Free-form series notes can describe later events.
  const hasContent = Boolean(recentRecaps.length || characters.length || autoNotes || memory);
  const shouldAutoShow = Boolean(hasContent && daysAway >= 3);

  return { daysAway, recentRecaps, characters, autoNotes, memory, hasContent, shouldAutoShow };
}

export function installRecapCard({ state, notify }) {
  const card = el('recapCard');
  const kicker = el('recapKicker');
  const title = el('recapTitle');
  const charsEl = el('recapChars');
  const linesEl = el('recapLines');
  const startBtn = el('btnRecapStart');
  const closeBtn = el('btnRecapClose');
  const openBtn = el('btnOpenRecap');

  const dismissedSeries = new Set();
  let currentData = null;

  function close() {
    if (card) card.hidden = true;
    if (state.series?.id) dismissedSeries.add(state.series.id);
  }

  function render(data, manual = false) {
    if (!card || !data) return;
    kicker.textContent =
      data.daysAway >= 3
        ? `ไม่ได้เปิดอ่านมา ${data.daysAway} วัน · ทบทวนก่อนเริ่ม`
        : manual
          ? 'ทบทวนเนื้อเรื่องและตัวละคร'
          : 'ก่อนหน้านี้ในเรื่องนี้';
    title.textContent = state.series?.title || 'ทบทวนตอนที่แล้ว';

    charsEl.replaceChildren();
    charsEl.hidden = !data.characters.length;
    for (const c of data.characters) {
      const chip = document.createElement('div');
      chip.className = 'recap-char-chip';
      if (c.jpeg) {
        const img = document.createElement('img');
        img.src = c.jpeg;
        img.alt = c.name;
        chip.append(img);
      } else {
        const avatar = document.createElement('span');
        avatar.className = 'recap-avatar-fallback';
        avatar.textContent = c.name.slice(0, 1);
        chip.append(avatar);
      }
      const info = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = c.name;
      info.append(strong);
      if (c.personality) {
        const small = document.createElement('small');
        small.textContent = c.personality.slice(0, 60);
        info.append(small);
      }
      chip.append(info);
      charsEl.append(chip);
    }

    linesEl.replaceChildren();
    for (const r of data.recentRecaps) {
      const block = document.createElement('div');
      block.className = 'recap-block';
      const head = document.createElement('strong');
      head.textContent = r.title || 'ตอนก่อนหน้า';
      const body = document.createElement('p');
      body.textContent = r.summary;
      block.append(head, body);
      linesEl.append(block);
    }
    if (data.autoNotes) {
      const block = document.createElement('div');
      block.className = 'recap-block';
      const head = document.createElement('strong');
      head.textContent = 'บันทึกเรื่องอัตโนมัติ';
      const body = document.createElement('p');
      body.textContent = data.autoNotes;
      block.append(head, body);
      linesEl.append(block);
    }
    if (data.memory) {
      const block = document.createElement('div');
      block.className = 'recap-block';
      const head = document.createElement('strong');
      head.textContent = 'โน้ตตัวละครของคุณ';
      const body = document.createElement('p');
      body.textContent = data.memory;
      block.append(head, body);
      linesEl.append(block);
    }

    card.hidden = false;
  }

  function onChapterOpen(prevReadAt = 0, continuation = false) {
    currentData = buildRecapData(state.series, state.chapter, prevReadAt);
    if (card) card.hidden = true;
    if (openBtn) openBtn.disabled = false;
    if (!continuation && currentData.shouldAutoShow && state.series?.id && !dismissedSeries.has(state.series.id)) {
      render(currentData, false);
    }
  }

  function openManual() {
    const data = buildRecapData(state.series, state.chapter, currentData?.daysAway ? Date.now() - currentData.daysAway * 86400000 : 0);
    currentData = data;
    if (!data.hasContent) {
      notify?.('ยังไม่มีสรุปหรือตัวละครที่บันทึกไว้ ลองกดสรุปตอนในแถบสถานะด้านบน');
      return false;
    }
    render(data, true);
    return true;
  }

  if (card && !card.dataset.wired) {
    card.dataset.wired = '1';
    startBtn?.addEventListener('click', close);
    closeBtn?.addEventListener('click', close);
  }

  return { onChapterOpen, openManual, close };
}

function localDayKey(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
}

export function computeReadingInsights(dailyLog = {}, rows = [], todayDate = new Date()) {
  const days = [];
  const base = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate());
  let totalPages = 0;
  let totalChapters = 0;
  let activeDays = 0;

  for (let offset = 83; offset >= 0; offset--) {
    const d = new Date(base);
    d.setDate(base.getDate() - offset);
    const dateKey = localDayKey(d);
    const entries = dailyLog?.[dateKey];
    const ids = entries && typeof entries === 'object' ? Object.keys(entries) : [];
    const chaptersCount = ids.length;
    const pagesApprox = ids.reduce((sum, id) => {
      const idx = Number(entries[id]);
      return sum + (Number.isFinite(idx) && idx >= 0 ? idx + 1 : 1);
    }, 0);
    const level =
      pagesApprox === 0 ? 0 : pagesApprox <= 5 ? 1 : pagesApprox <= 19 ? 2 : pagesApprox <= 49 ? 3 : 4;
    if (chaptersCount > 0) {
      activeDays++;
      totalChapters += chaptersCount;
      totalPages += pagesApprox;
    }
    days.push({ dateKey, chaptersCount, pagesApprox, level });
  }

  let bestStreak = 0;
  let run = 0;
  for (const cell of days) {
    if (cell.pagesApprox > 0) {
      run++;
      if (run > bestStreak) bestStreak = run;
    } else {
      run = 0;
    }
  }

  let currentStreak = 0;
  let end = days.length - 1;
  if (days[end]?.pagesApprox === 0 && days[end - 1]?.pagesApprox > 0) {
    end -= 1;
  }
  for (let i = end; i >= 0; i--) {
    if (days[i].pagesApprox > 0) currentStreak++;
    else break;
  }

  const genreWeights = new Map();
  let totalBookmarks = 0;
  let totalWords = 0;
  let hasRating = false;
  for (const row of rows || []) {
    const s = row?.series;
    if (!s) continue;
    const chs = row?.chapters || [];
    const weight = chs.filter((c) => c.readAt || c.lastPageIndex > 0).length + (s.favorite ? 2 : 0) + (s.rating >= 4 ? 1 : 0) + 1;
    const label = s.category?.trim() || TONE_PRESETS[s.tone]?.label || 'ทั่วไป';
    genreWeights.set(label, (genreWeights.get(label) || 0) + weight);
    totalBookmarks += Array.isArray(s.bookmarks) ? s.bookmarks.length : 0;
    totalWords += Array.isArray(s.wordbook) ? s.wordbook.length : 0;
    if ((Number(s.rating) || 0) >= 1) hasRating = true;
  }

  const totalWeight = [...genreWeights.values()].reduce((a, b) => a + b, 0) || 1;
  const topGenres = [...genreWeights.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([label, weight]) => ({ label, weight, pct: Math.round((weight / totalWeight) * 100) }));

  const badges = [];
  if (bestStreak >= 3) badges.push('🔥 อ่านต่อเนื่อง 3 วัน');
  if (bestStreak >= 7) badges.push('🏆 สายลุย 7 วันติด');
  if (totalPages >= 100) badges.push('📖 อ่านทะลุ 100 หน้า');
  if (totalBookmarks >= 3) badges.push('🖼️ นักสะสมฉากโปรด');
  if (totalWords >= 5) badges.push('📝 นักสะสมคำศัพท์');
  if (hasRating) badges.push('⭐ นักรีวิว');

  return { days, currentStreak, bestStreak, activeDays, totalPages, totalChapters, topGenres, badges };
}

const ROULETTE_MOODS = {
  hype: {
    tones: new Set(['shonen', 'hunter', 'game', 'wuxia', 'xianxia', 'regression', 'military', 'sports', 'seinen']),
    cat: /แอ็กชัน|ต่อสู้|ฮันเตอร์|กำลังภายใน|เซียน|เกม|กีฬา|สงคราม/i
  },
  fun: {
    tones: new Set(['comedy', 'daily', 'school', 'cooking', 'isekai', 'fantasy']),
    cat: /ตลก|กาว|ชีวิต|โรงเรียน|อาหาร|ต่างโลก|แฟนตาซี/i
  },
  feels: {
    tones: new Set(['shojo', 'drama', 'villainess', 'court', 'bl', 'gl', 'historical', 'mystery', 'horror']),
    cat: /รัก|โรแมนซ์|ดราม่า|นางร้าย|วัง|สืบสวน|สยอง/i
  }
};

export function pickRouletteCandidates(rows = [], mood = 'all') {
  const mapped = [];
  for (const row of rows || []) {
    const series = row?.series;
    const chapters = [...(row?.chapters || [])].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    if (!series || !chapters.length) continue;

    const lastIdx = series.lastChapterId ? chapters.findIndex((c) => c.id === series.lastChapterId) : -1;
    let target = null;
    if (lastIdx >= 0) {
      target = chapters.slice(lastIdx).find((c) => !c.readAt || (c.lastPageIndex || 0) + 1 < (c.pageCount || 1)) || chapters[lastIdx];
    } else {
      target = chapters.find((c) => !c.readAt) || chapters[0];
    }
    const pageCount = Math.max(0, Number(target.pageCount) || 0);
    const readPages = target.readAt ? Math.min(pageCount, (Number(target.lastPageIndex) || 0) + 1) : 0;
    const remainingPages = Math.max(0, pageCount - readPages);
    const isLater = series.readingStatus === 'later';
    const isFinished = series.readingStatus === 'finished';

    let reason = 'พร้อมเปิดอ่านตอนแรก';
    if (isLater) reason = `อยู่ในกองดอง · ${target.title}`;
    else if (readPages > 0 && remainingPages > 0) reason = `อ่านค้างไว้ · เหลือ ${remainingPages} หน้า`;
    else if (!target.readAt) reason = `ยังไม่เคยเปิดอ่าน · ${target.title}`;
    else reason = `อ่านซ้ำตอนโปรด · ${target.title}`;

    mapped.push({ series, chapter: target, remainingPages, isLater, isFinished, reason });
  }

  if (!mapped.length) return [];

  if (mood === 'all') {
    const open = mapped.filter((x) => !x.isFinished);
    const pool = open.length ? open : mapped;
    return pool.sort((a, b) => Number(b.isLater) - Number(a.isLater) || Number(!a.chapter.readAt) - Number(!b.chapter.readAt));
  }

  if (mood === 'short') {
    const nonFin = mapped.filter((x) => !x.isFinished);
    const base = nonFin.length ? nonFin : mapped;
    const sorted = [...base].sort((a, b) => a.remainingPages - b.remainingPages);
    const quick = sorted.filter((x) => x.remainingPages > 0 && x.remainingPages <= 25);
    return quick.length ? quick : sorted;
  }

  const rule = ROULETTE_MOODS[mood];
  if (!rule) return mapped;
  return mapped
    .filter((x) => !x.isFinished && (rule.tones.has(x.series.tone) || rule.cat.test(x.series.category || '')))
    .sort((a, b) => Number(b.isLater) - Number(a.isLater));
}
