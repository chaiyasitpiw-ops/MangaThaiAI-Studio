/**
 * MangaThai X — Fullscreen MangaX Reader & Interactive Bubble Editor
 * Unlimited pages & unlimited chapters:
 * - Webtoon Vertical Scroll + Manga Page-by-Page (RTL / LTR)
 * - Auto-translating queue with automatic 429 rate-limit backoff & Pause/Resume (never capped!)
 * - End-of-Chapter "Next Chapter Link" bar for seamless binge-reading
 * - Touch/Mouse Interactive Bubble Editor (Drag, Resize, Edit Text, Shape, Font, Area Re-translate, Glossary)
 */

import {
  getPagesByChapter,
  savePage,
  saveChapter,
  saveSeries,
  getGlossary,
  saveGlossaryEntry,
  getSettings,
  saveSettings
} from './db.js';
import {
  drawBubbleOnCanvas,
  loadImageElement,
  renderPageToBlob
} from './canvas-renderer.js';
import {
  translatePageWithGemini,
  retranslateRegionWithGemini
} from './translator-gemini.js';
import { runCloudTranslate } from './cloud-actions.js';
import { createCloudPagePlan, dailyAiQuotaError, summarizeTranslation, retryableTranslationError, verifiedPageOutcome, pageTranslationLabel, preservePageBubbles } from './translation-reliability.js';
import { translatePageOffline, inferLangFromUrl } from './translator-offline.js';
import { fetchImageAsBlob } from './url-fetcher.js';

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function formatDurationTh(totalSec) {
  const s = Math.max(0, Math.round(totalSec));
  if (s < 60) return `${s} วิ`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m} นาที ${rem} วิ` : `${m} นาที`;
}

function formatClock(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const rem = String(s % 60).padStart(2, '0');
  return `${m}:${rem}`;
}

export function createReaderEditor({ showToast, onLibraryChanged, onOpenNextUrl }) {
  const state = {
    series: null,
    chapter: null,
    pages: [],
    imgCache: new Map(),
    imageLoads: new Map(),
    showOriginal: false,
    currentPageIndex: 0,
    translatingSet: new Set(),
    queueRunning: false,
    cancelQueue: false,
    readerGeneration: 0,
    queueGeneration: 0,
    cloudController: null,
    restarting: false,

    // Live ETA & stopwatch state
    queueStartedAt: 0,
    queueDoneThisRun: 0,
    queueTotalThisRun: 0,
    etaTimerId: null,

    // Editor state
    editingPageIndex: -1,
    editingBubbles: [],
    selectedBubbleId: null,
    regionScanMode: false
  };

  // DOM refs
  const overlay = document.getElementById('readerOverlay');
  const pagesEl = document.getElementById('readerPages');
  const titleEl = document.getElementById('readerTitle');
  const subEl = document.getElementById('readerSubtitle');
  const etaEl = document.getElementById('readerEtaLine');
  const warmthLayer = document.getElementById('readerWarmthLayer');
  const drawer = document.getElementById('readerSettingsDrawer');
  const queueBar = document.getElementById('readerQueueBar');
  const queueFill = document.getElementById('readerQueueFill');

  const btnClose = document.getElementById('btnReaderClose');
  const btnTranslateAll = document.getElementById('btnReaderTranslateAll');
  const btnToggleOrig = document.getElementById('btnReaderToggleOriginal');
  const btnDrawerToggle = document.getElementById('btnReaderDrawerToggle');
  const btnPrev = document.getElementById('btnReaderPrevPage');
  const btnNext = document.getElementById('btnReaderNextPage');

  const brightnessInput = document.getElementById('readerBrightness');
  const brightnessVal = document.getElementById('readerBrightnessVal');
  const warmthInput = document.getElementById('readerWarmth');
  const warmthVal = document.getElementById('readerWarmthVal');
  const modeSelect = document.getElementById('readerModeSelect');
  const fontSelect = document.getElementById('readerFontSelect');

  // Editor DOM refs
  const edOverlay = document.getElementById('editorOverlay');
  const edTitle = document.getElementById('editorTitle');
  const edStageBox = document.getElementById('editorStageBox');
  const edCanvas = document.getElementById('editorCanvas');
  const edBubblesLayer = document.getElementById('editorBubblesLayer');
  const edMarquee = document.getElementById('editorRegionMarquee');
  const edEmpty = document.getElementById('editorInspectorEmpty');
  const edForm = document.getElementById('editorInspectorForm');
  const edText = document.getElementById('edBubbleText');
  const edShape = document.getElementById('edBubbleShape');
  const edFont = document.getElementById('edBubbleFont');
  const edBg = document.getElementById('edBubbleBg');

  function startEtaTicker(totalRemaining) {
    stopEtaTicker();
    state.queueStartedAt = Date.now();
    state.queueDoneThisRun = 0;
    state.queueTotalThisRun = totalRemaining;
    if (etaEl) {
      etaEl.style.display = 'block';
      etaEl.textContent = `⏱ 0:00 • กำลังคำนวณเวลาที่เหลือ (${totalRemaining} หน้า)...`;
    }
    state.etaTimerId = setInterval(updateEtaDisplay, 1000);
  }

  function updateEtaDisplay() {
    if (!etaEl || !state.queueRunning) return;
    const elapsedSec = (Date.now() - state.queueStartedAt) / 1000;
    const remaining = Math.max(0, state.queueTotalThisRun - state.queueDoneThisRun);
    if (state.queueDoneThisRun === 0) {
      etaEl.textContent = `⏱ ${formatClock(elapsedSec)} • กำลังแปลหน้าแรก (เหลือ ${remaining} หน้า)...`;
    } else {
      const avgSec = elapsedSec / state.queueDoneThisRun;
      const estLeft = avgSec * remaining;
      etaEl.textContent = `⏱ ${formatClock(elapsedSec)} • เหลืออีก ~${formatDurationTh(estLeft)} (${remaining} หน้า)`;
    }
  }

  function stopEtaTicker(doneText = '') {
    if (state.etaTimerId) {
      clearInterval(state.etaTimerId);
      state.etaTimerId = null;
    }
    if (!etaEl) return;
    if (doneText) {
      etaEl.style.display = 'block';
      etaEl.textContent = doneText;
      setTimeout(() => {
        if (!state.queueRunning && etaEl) etaEl.style.display = 'none';
      }, 4500);
    } else {
      etaEl.style.display = 'none';
    }
  }

  // ─── OPEN / CLOSE READER ─────────────────────────────────────────────────

  async function openChapter(series, chapter) {
    const generation = ++state.readerGeneration;
    cancelCloudPolling();
    state.restarting = false;
    stopEtaTicker();
    const pages = await getPagesByChapter(chapter.id);
    if (generation !== state.readerGeneration) return;
    state.series = series;
    state.chapter = chapter;
    state.pages = pages;
    state.imgCache.clear();
    state.imageLoads = new Map();
    state.showOriginal = false;
    state.cancelQueue = false;
    state.queueRunning = false;
    state.translatingSet = new Set();
    state.currentPageIndex = Math.min(chapter.lastPageIndex || 0, Math.max(0, state.pages.length - 1));

    const settings = getSettings();
    brightnessInput.value = settings.brightness;
    brightnessVal.textContent = `${settings.brightness}%`;
    warmthInput.value = settings.warmth;
    warmthVal.textContent = `${settings.warmth}%`;
    modeSelect.value = settings.readingMode;
    fontSelect.value = settings.fontFamily;
    applyVisualFilters();

    titleEl.textContent = series.title;
    btnTranslateAll.textContent = '⚡ แปลทั้งตอน';
    queueBar.style.display = 'none';
    updateSubtitle();
    btnToggleOrig.textContent = '👁 ต้นฉบับ';
    drawer.classList.remove('open');
    overlay.classList.remove('chrome-hidden');
    overlay.classList.add('open');

    await saveSeries({ ...series, lastReadAt: Date.now(), lastChapterId: chapter.id });
    if (generation !== state.readerGeneration) return;
    onLibraryChanged?.();

    await renderReaderView();

    if (generation === state.readerGeneration && settings.autoTranslateAhead && state.pages.some((p) => !p.translated)) {
      translateAllPages(state.currentPageIndex);
    }
  }

  function closeReader() {
    ++state.readerGeneration;
    cancelCloudPolling();
    state.cancelQueue = true;
    state.queueRunning = false;
    stopEtaTicker();
    queueBar.style.display = 'none';
    overlay.classList.remove('open');
    saveReadingProgress().catch(() => {});
    onLibraryChanged?.();
  }

  async function saveReadingProgress() {
    if (!state.chapter) return;
    const translatedCount = state.pages.filter((p) => p.translated).length;
    const generation = state.readerGeneration;
    const updatedChapter = await saveChapter({
      ...state.chapter,
      lastPageIndex: state.currentPageIndex,
      translatedCount
    });
    if (generation === state.readerGeneration) state.chapter = updatedChapter;
  }

  function updateSubtitle() {
    const { checked, total, noDialogue } = summarizeTranslation(state.pages);
    subEl.textContent = `${state.chapter?.title || ''} • เสร็จแล้ว ${checked}/${total} หน้า${noDialogue ? ` (ไม่มีบทพูด ${noDialogue})` : ''}`;
    if (queueBar && total > 0) {
      queueFill.style.width = `${Math.round((checked / total) * 100)}%`;
    }
  }

  function applyVisualFilters() {
    const b = Number(brightnessInput.value) || 100;
    const w = Number(warmthInput.value) || 0;
    pagesEl.style.filter = `brightness(${b}%)`;
    warmthLayer.style.background = `rgba(255, 165, 60, ${(w / 100).toFixed(2)})`;
  }

  // ─── IMAGE LOADING, PREFETCHING & CANVAS DRAWING ─────────────────────────

  async function ensurePageImage(page) {
    const cache = state.imgCache;
    const pending = state.imageLoads;
    const generation = state.readerGeneration;
    if (cache.has(page.id)) {
      const img = cache.get(page.id);
      cache.delete(page.id);
      cache.set(page.id, img);
      return img;
    }
    if (pending.has(page.id)) return pending.get(page.id);

    const load = (async () => {
      let blob = page.imageBlob || page._runtimeBlob;
      if (!blob && page.imageUrl) {
        blob = await fetchImageAsBlob(page.imageUrl, page.referer, getSettings().workerUrl);
        if (generation === state.readerGeneration) page._runtimeBlob = blob;
      }
      const img = await loadImageElement(blob || page.imageUrl);
      if (generation !== state.readerGeneration) return img;
      cache.set(page.id, img);
      while (cache.size > 4) {
        const oldest = cache.keys().next().value;
        cache.delete(oldest);
        const evicted = state.pages.find(p => p.id === oldest);
        if (evicted) delete evicted._runtimeBlob;
      }
      return img;
    })();
    pending.set(page.id, load);
    try { return await load; }
    finally { pending.delete(page.id); }
  }

  function prefetchNextPages(fromIdx, count = 2) {
    for (let k = 1; k <= count; k++) {
      const p = state.pages[fromIdx + k];
      if (p && !state.imgCache.has(p.id) && p.imageUrl) {
        ensurePageImage(p).catch(() => {});
      }
    }
  }

  async function paintPageCanvas(canvas, page, showOriginalOverride = null) {
    const card = canvas.closest('.reader-page-card');
    const oldFallback = card?.querySelector('.reader-fallback-img');
    if (oldFallback) oldFallback.remove();
    canvas.style.display = 'block';

    try {
      const img = await ensurePageImage(page);
      // iOS-safe: cap width 900px and total pixels ~3.5M per canvas
      const maxRenderW = Math.min(img.naturalWidth, 900);
      let scale = maxRenderW / img.naturalWidth;
      const px = img.naturalWidth * scale * img.naturalHeight * scale;
      if (px > 3500000) scale *= Math.sqrt(3500000 / px);
      canvas.dataset.ratio = (img.naturalWidth / img.naturalHeight).toFixed(5);
      canvas.style.aspectRatio = canvas.dataset.ratio;
      canvas.dataset.painted = '1';
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const useOrig = showOriginalOverride !== null ? showOriginalOverride : state.showOriginal;
      if (!useOrig && page.bubbles && page.bubbles.length) {
        const defaultFont = fontSelect.value || getSettings().fontFamily || 'mali';
        for (const b of page.bubbles) {
          if (!b.hidden) {
            drawBubbleOnCanvas(ctx, b, canvas.width, canvas.height, defaultFont);
          }
        }
      }
    } catch {
      // Visual Fallback: render native <img> with no-referrer so the user ALWAYS sees the artwork even if CORS blocked canvas!
      if (page.imageUrl && card) {
        canvas.style.display = 'none';
        const fallbackImg = document.createElement('img');
        fallbackImg.className = 'reader-fallback-img';
        fallbackImg.referrerPolicy = 'no-referrer';
        fallbackImg.loading = 'lazy';
        fallbackImg.src = page.imageUrl;
        fallbackImg.alt = `หน้า ${(page.index || 0) + 1}`;
        card.appendChild(fallbackImg);
      } else {
        const ctx = canvas.getContext('2d');
        canvas.width = 640;
        canvas.height = 200;
        ctx.fillStyle = '#16191f';
        ctx.fillRect(0, 0, 640, 200);
        ctx.fillStyle = '#f87171';
        ctx.font = '600 16px Prompt, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('โหลดภาพไม่สำเร็จ (แตะ "แปลหน้านี้" เพื่อลองใหม่)', 320, 105);
      }
    }
  }

  // ─── RENDER READER (WEBTOON vs MANGA PAGED + END-OF-CHAPTER NEXT LINK) ────

  let lazyIO = null;
  function lazyObserve(canvas, page) {
    if (lazyIO) lazyIO.disconnect();
    if (!state._lazyList) state._lazyList = [];
    canvas._page = page;
    state._lazyList.push(canvas);
    if (!lazyIO) {
      lazyIO = new IntersectionObserver((entries) => {
        for (const e of entries) {
          const c = e.target;
          if (e.isIntersecting) {
            if (c.dataset.painted !== '1' && c._page) paintPageCanvas(c, c._page);
          } else if (c.dataset.painted === '1') {
            // release backing store of far-away pages
            c.dataset.painted = '0';
            c.width = 1; c.height = 1;
          }
        }
      }, { rootMargin: '1200px 0px' });
    }
    state._lazyList.forEach((c) => lazyIO.observe(c));
  }

  async function renderReaderView() {
    if (lazyIO) { lazyIO.disconnect(); lazyIO = null; }
    state._lazyList = [];
    const mode = modeSelect.value || 'webtoon';
    pagesEl.innerHTML = '';

    const isPaged = mode !== 'webtoon';
    pagesEl.classList.toggle('mode-paged', isPaged);
    btnPrev.style.display = isPaged ? 'inline-flex' : 'none';
    btnNext.style.display = isPaged ? 'inline-flex' : 'none';

    const indices = isPaged
      ? [state.currentPageIndex]
      : state.pages.map((_, idx) => idx);

    for (const idx of indices) {
      const page = state.pages[idx];
      if (!page) continue;

      const card = document.createElement('div');
      card.className = 'reader-page-card';
      card.dataset.pageIndex = idx;

      const statusText = state.translatingSet.has(page.id)
        ? '⏳ กำลังแปล...'
        : pageTranslationLabel(page);

      card.innerHTML = `
        <div class="reader-page-bar">
          <span>หน้า ${idx + 1} / ${state.pages.length} • <b id="pgStatus_${idx}">${statusText}</b></span>
          <div class="reader-page-actions">
            <button class="mini-btn" data-action="translate" data-idx="${idx}">⚡ แปลหน้านี้</button>
            <button class="mini-btn" data-action="edit" data-idx="${idx}">✏️ แก้บับเบิล</button>
          </div>
        </div>
        <canvas id="readerCanvas_${idx}" class="reader-canvas"></canvas>
      `;

      pagesEl.appendChild(card);
      const canvas = card.querySelector('canvas');
      canvas.style.minHeight = '240px';
      if (isPaged) paintPageCanvas(canvas, page);
      else lazyObserve(canvas, page);

      card.querySelector('[data-action="translate"]').addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.restarting || state.cloudController) return;
        translateSinglePage(idx, Boolean(state.pages[idx]?.translated)).catch(err => showToast(String(err.message || err), 4000));
      });
      card.querySelector('[data-action="edit"]').addEventListener('click', (e) => {
        e.stopPropagation();
        openBubbleEditor(idx);
      });

      canvas.addEventListener('click', (e) => {
        if (isPaged) {
          const rect = canvas.getBoundingClientRect();
          const relX = (e.clientX - rect.left) / rect.width;
          if (relX < 0.26) {
            mode === 'manga_rtl' ? stepPage(1) : stepPage(-1);
            return;
          }
          if (relX > 0.74) {
            mode === 'manga_rtl' ? stepPage(-1) : stepPage(1);
            return;
          }
        }
        overlay.classList.toggle('chrome-hidden');
        drawer.classList.remove('open');
      });
    }

    // End-of-chapter unlimited next-chapter link box
    if (!isPaged || state.currentPageIndex === state.pages.length - 1) {
      const nextBox = document.createElement('div');
      nextBox.className = 'next-chapter-card';
      nextBox.innerHTML = `
        <strong>อ่านจบตอนแล้ว • เปิดตอนถัดไปได้ไม่จำกัด</strong>
        <div class="input-row" style="margin-top:8px;">
          <input id="readerNextChapterUrl" type="url" class="text-input" placeholder="วางลิงก์ตอนถัดไปที่นี่...">
          <button id="btnReaderOpenNext" class="btn btn-primary btn-sm">อ่านต่อ →</button>
        </div>
      `;
      pagesEl.appendChild(nextBox);
      const nextInput = nextBox.querySelector('#readerNextChapterUrl');
      const nextBtn = nextBox.querySelector('#btnReaderOpenNext');
      const launchNext = () => {
        const u = nextInput.value.trim();
        if (!u) {
          showToast('กรุณาวางลิงก์ตอนถัดไปก่อนครับ');
          return;
        }
        closeReader();
        onOpenNextUrl?.(u, state.series?.id);
      };
      nextBtn.addEventListener('click', launchNext);
      nextInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') launchNext();
      });
    }

    updateSubtitle();
  }

  function stepPage(delta) {
    const next = state.currentPageIndex + delta;
    if (next < 0 || next >= state.pages.length) {
      showToast(next < 0 ? 'อยู่หน้าแรกแล้ว' : 'อ่านจบตอนแล้ว! วางลิงก์ตอนถัดไปด้านล่างได้เลย');
      return;
    }
    state.currentPageIndex = next;
    renderReaderView();
    saveReadingProgress().catch(() => {});
  }

  // ─── UNLIMITED TRANSLATION QUEUE (With Smart Rate-Limit Backoff) ─────────

  async function translateSinglePage(idx, force = false) {
    const page = state.pages[idx];
    if (!page) return false;
    const generation = state.readerGeneration;
    const isCurrent = () => generation === state.readerGeneration && state.pages[idx]?.id === page.id;
    const { series, chapter } = state;
    const translatingSet = state.translatingSet;
    if (translatingSet.has(page.id)) return false;
    if (page.translated && !force) return true;

    const settings = getSettings();
    const statusEl = document.getElementById(`pgStatus_${idx}`);
    translatingSet.add(page.id);
    if (statusEl) statusEl.textContent = '⏳ กำลังโหลดภาพ...';

    try {
      await ensurePageImage(page);
      if (!isCurrent()) return false;
      const src = page.imageBlob || page._runtimeBlob || page.imageUrl;
      const glossary = await getGlossary(series?.id);
      if (!isCurrent()) return false;

      let result;
      const useGemini = Boolean(settings.geminiApiKey) && settings.engine !== 'offline';
      if (useGemini) {
        result = await translatePageWithGemini(src, {
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel || 'gemini-2.5-flash',
          sourceLang: series?.sourceLang || settings.sourceLang,
          tone: series?.tone || settings.tone,
          glossary,
          onProgress: (msg) => {
            if (isCurrent() && statusEl) statusEl.textContent = `⏳ ${msg}`;
          }
        });
      } else {
        result = await translatePageOffline(src, {
          sourceLang: series?.sourceLang || settings.sourceLang,
          sourceUrl: chapter?.sourceUrl || '',
          tone: series?.tone || settings.tone,
          glossary,
          workerUrl: settings.workerUrl,
          spaceUrl: settings.spaceUrl,
          resume: force ? null : page.translationDraft,
          reviewArtworkFirst: (page.index ?? idx) === 0,
          onProgress: (msg) => {
            if (isCurrent() && statusEl) statusEl.textContent = `⏳ ${msg}`;
          }
        });
      }

      if (!isCurrent()) return false;
      const previous = page.bubbles || [];
      const legacyManual = page.manuallyEdited && !previous.some(b => b.userEdited);
      const deleted = page.translationDraft?.deleted || [];
      if (result.coverageUncertain || result.draft?.missing?.length) {
        if (!page.translated && result.draft && (result.bubbles?.length || previous.length || result.draft.missing?.length)) {
          const bubbles = preservePageBubbles(result.bubbles || [], previous, {
            keepPartial:result.coverageUncertain, legacyManual, deleted
          });
          const partial = { ...page, bubbles, width:result.width || page.width,
            height:result.height || page.height,
            translationDraft:{...result.draft, ready:bubbles, deleted} };
          await savePage({ ...partial, imageBlob: page.imageUrl ? null : page.imageBlob });
          if (!isCurrent()) return false;
          Object.assign(page, partial);
          const canvas = document.getElementById(`readerCanvas_${idx}`);
          if (canvas?.dataset.painted) await paintPageCanvas(canvas, page);
        }
        const message = result.coverageUncertain ? 'ยังอ่านข้อความไม่ครบ • ลองตรวจหน้านี้ใหม่ได้'
          : `ยังเหลือ ${result.draft.missing.length} กล่องคำพูด`;
        throw Object.assign(new Error(message), { code: 'THAI_INCOMPLETE' });
      }
      const outcome = verifiedPageOutcome(result);
      if (!outcome) throw new Error('ไม่พบคำแปลภาษาไทยที่ยืนยันได้ คงคำแปลเดิมไว้');
      if (outcome === 'no_dialogue' && (page.manuallyEdited || page.bubbles?.some(b => b.id?.startsWith('manual_')))) {
        throw new Error('ตรวจว่าไม่มีบทพูด แต่คงบับเบิลที่คุณแก้เองไว้');
      }
      const updated = { ...page, bubbles: preservePageBubbles(result.bubbles, previous, {legacyManual,deleted}), translationDraft: null, translated: true,
        translationOutcome: outcome,
        width: result.width || page.width, height: result.height || page.height,
        engineUsed: useGemini ? 'gemini' : 'smart_auto' };
      await savePage({ ...updated, imageBlob: page.imageUrl ? null : page.imageBlob });
      if (!isCurrent()) return false;
      Object.assign(page, updated);

      const canvas = document.getElementById(`readerCanvas_${idx}`);
      if (canvas) await paintPageCanvas(canvas, page);
      if (!isCurrent()) return false;
      if (statusEl) {
        statusEl.textContent = pageTranslationLabel(page);
      }
      updateSubtitle();
      await saveReadingProgress();
      return true;
    } catch (err) {
      if (!isCurrent()) return false;
      if (statusEl) statusEl.textContent = page.translated ? '⚠️ คงคำแปลเดิมไว้'
        : page.translationDraft?.coverageUncertain ? pageTranslationLabel(page) : `⚠️ ${err?.message || 'รอลองใหม่'}`;
      throw err;
    } finally {
      translatingSet.delete(page.id);
    }
  }

  async function translateAllPages(startIdx = 0) {
    if (state.cloudController || state.restarting || !state.pages.length) return;
    if (!state.queueRunning && state.translatingSet.size) {
      return showToast('รอหน้าที่กำลังแปลให้เสร็จก่อน แล้วกดแปลต่อ');
    }
    const generation = state.readerGeneration;
    const run = ++state.queueGeneration;
    const active = () => generation === state.readerGeneration && run === state.queueGeneration;
    // Allow pausing if already running
    if (state.queueRunning) {
      state.cancelQueue = true;
      state.queueRunning = false;
      stopEtaTicker('⏸ หยุดแปลชั่วคราว');
      btnTranslateAll.textContent = '▶ แปลต่อ';
      showToast('หยุดการแปลชั่วคราวแล้ว (กด "แปลต่อ" ได้ทุกเมื่อ)');
      return;
    }

    const order = [];
    for (let i = startIdx; i < state.pages.length; i++) {
      if (!state.pages[i]?.translated) order.push(i);
    }
    for (let i = 0; i < startIdx; i++) {
      if (!state.pages[i]?.translated) order.push(i);
    }

    if (!order.length) {
      showToast('ตรวจและแปลครบทุกหน้าแล้ว');
      return;
    }

    state.queueRunning = true;
    state.cancelQueue = false;
    queueBar.style.display = 'block';
    btnTranslateAll.textContent = '⏸ หยุดแปล';
    startEtaTicker(order.length);

    const retryPages = [];
    let quotaError;
    async function runPage(idx, pass) {
      if (!active() || state.cancelQueue) return;
      if (state.pages[idx]?.translated) return;
      if (!window.matchMedia('(max-width: 768px)').matches) prefetchNextPages(idx, 1);
      try {
        await translateSinglePage(idx, false);
      } catch (err) {
        if (!active()) return;
        const message = String(err?.message || '');
        if (dailyAiQuotaError(err)) {
          quotaError = err;
          state.cancelQueue = true;
          return;
        }
        if (/API_KEY_INVALID/i.test(message)) {
          // Only an explicit invalid global credential makes every remaining page impossible.
          state.cancelQueue = true;
          showToast(message, 4200);
          return;
        }
        if (pass === 0 && retryableTranslationError(err)) {
          retryPages.push(idx);
          const el = document.getElementById(`pgStatus_${idx}`);
          if (el) el.textContent = state.pages[idx]?.translationDraft?.coverageUncertain
            ? pageTranslationLabel(state.pages[idx]) : '⏳ จะลองหน้านี้ใหม่หลังจบคิว';
          if (err.status === 429) {
            const wait = Math.min(30, Math.max(4, err.retryAfter || 0));
            await sleep(wait * 1000);
          }
        }
      }
      if (active()) {
        state.queueDoneThisRun++;
        updateEtaDisplay();
      }
    }

    for (const idx of order) {
      if (!active() || state.cancelQueue) break;
      await runPage(idx, 0);
    }
    // A single broken page must not prevent later pages from saving.
    if (active() && !state.cancelQueue && retryPages.length) {
      state.queueTotalThisRun += retryPages.length;
      for (const idx of retryPages) {
        if (!active() || state.cancelQueue) break;
        await runPage(idx, 1);
      }
    }

    if (!active()) return;
    const summary = summarizeTranslation(state.pages);
    const wasCanceled = state.cancelQueue;
    const totalElapsed = (Date.now() - state.queueStartedAt) / 1000;
    state.queueRunning = false;
    btnTranslateAll.textContent = '⚡ แปลทั้งตอน';
    if (!wasCanceled && summary.complete) {
      queueBar.style.display = 'none';
      stopEtaTicker(`✅ ตรวจและแปลครบ ${state.pages.length} หน้าใน ${formatDurationTh(totalElapsed)}`);
      showToast(`ตรวจและแปลครบ ${state.pages.length} หน้าใน ${formatDurationTh(totalElapsed)}!`);
    } else {
      btnTranslateAll.textContent = '↻ ลองหน้าที่เหลือ';
      const progress = `เสร็จแล้ว ${summary.checked}/${summary.total} หน้า`;
      if (quotaError) {
        stopEtaTicker(`${progress} • ${quotaError.message}`);
        showToast(`${progress} • ${quotaError.message}`, 6000);
      } else {
        stopEtaTicker(`${progress} • รอลองใหม่ ${summary.remaining} หน้า`);
        showToast(`${progress} กดลองหน้าที่เหลือได้`);
      }
    }
  }

  // ─── INTERACTIVE BUBBLE EDITOR ───────────────────────────────────────────

  async function openBubbleEditor(pageIdx) {
    const page = state.pages[pageIdx];
    if (!page) return;
    state.editingPageIndex = pageIdx;
    state.editingBubbles = JSON.parse(JSON.stringify(page.bubbles || []));
    state.selectedBubbleId = state.editingBubbles[0]?.id || null;
    state.regionScanMode = false;
    document.getElementById('btnEdRegionScan').classList.remove('accent');

    edTitle.textContent = `แก้บับเบิล • หน้า ${pageIdx + 1}`;
    edOverlay.classList.add('open');
    await repaintEditor();
  }

  async function repaintEditor() {
    const page = state.pages[state.editingPageIndex];
    if (!page) return;
    const img = await ensurePageImage(page);

    const maxW = Math.min(img.naturalWidth, 1200);
    const scale = maxW / img.naturalWidth;
    edCanvas.width = Math.round(img.naturalWidth * scale);
    edCanvas.height = Math.round(img.naturalHeight * scale);

    const ctx = edCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, edCanvas.width, edCanvas.height);

    const defaultFont = fontSelect.value || getSettings().fontFamily || 'mali';
    for (const b of state.editingBubbles) {
      drawBubbleOnCanvas(ctx, b, edCanvas.width, edCanvas.height, defaultFont);
    }

    renderEditorBubbleHandles();
    syncInspector();
  }

  function renderEditorBubbleHandles() {
    edBubblesLayer.innerHTML = '';
    for (const b of state.editingBubbles) {
      const box = document.createElement('div');
      box.className = `bubble-box${b.id === state.selectedBubbleId ? ' selected' : ''}`;
      box.style.left = `${b.xmin / 10}%`;
      box.style.top = `${b.ymin / 10}%`;
      box.style.width = `${(b.xmax - b.xmin) / 10}%`;
      box.style.height = `${(b.ymax - b.ymin) / 10}%`;

      if (b.id === state.selectedBubbleId) {
        const handle = document.createElement('div');
        handle.className = 'bubble-resize-handle';
        handle.addEventListener('pointerdown', (e) => startBubbleTransform(e, b, 'resize'));
        box.appendChild(handle);
      }

      box.addEventListener('pointerdown', (e) => {
        if (state.regionScanMode) return;
        if (e.target.classList.contains('bubble-resize-handle')) return;
        state.selectedBubbleId = b.id;
        syncInspector();
        renderEditorBubbleHandles();
        startBubbleTransform(e, b, 'move');
      });

      edBubblesLayer.appendChild(box);
    }
  }

  function startBubbleTransform(e, bubble, kind) {
    e.stopPropagation();
    const rect = edStageBox.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const init = { xmin: bubble.xmin, ymin: bubble.ymin, xmax: bubble.xmax, ymax: bubble.ymax };

    function onMove(ev) {
      const dx = ((ev.clientX - startX) / rect.width) * 1000;
      const dy = ((ev.clientY - startY) / rect.height) * 1000;
      if (kind === 'move') {
        const w = init.xmax - init.xmin;
        const h = init.ymax - init.ymin;
        bubble.xmin = Math.max(0, Math.min(1000 - w, Math.round(init.xmin + dx)));
        bubble.ymin = Math.max(0, Math.min(1000 - h, Math.round(init.ymin + dy)));
        bubble.xmax = bubble.xmin + w;
        bubble.ymax = bubble.ymin + h;
      } else {
        bubble.xmax = Math.max(init.xmin + 35, Math.min(1000, Math.round(init.xmax + dx)));
        bubble.ymax = Math.max(init.ymin + 30, Math.min(1000, Math.round(init.ymax + dy)));
      }
      repaintEditor();
    }

    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function syncInspector() {
    const b = state.editingBubbles.find((item) => item.id === state.selectedBubbleId);
    if (!b) {
      edEmpty.style.display = 'block';
      edForm.style.display = 'none';
      return;
    }
    edEmpty.style.display = 'none';
    edForm.style.display = 'flex';
    edText.value = b.thai || '';
    edShape.value = b.shape || 'ellipse';
    edFont.value = b.fontFamily || fontSelect.value || 'mali';
    edBg.value = b.bgColor || 'auto';
  }

  // Region drag-to-retranslate
  edStageBox.addEventListener('pointerdown', (e) => {
    if (!state.regionScanMode) return;
    e.preventDefault();
    const rect = edStageBox.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    let ex = sx, ey = sy;

    edMarquee.style.display = 'block';
    edMarquee.style.left = `${sx}px`;
    edMarquee.style.top = `${sy}px`;
    edMarquee.style.width = '0px';
    edMarquee.style.height = '0px';

    function onMove(ev) {
      ex = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
      ey = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
      edMarquee.style.left = `${Math.min(sx, ex)}px`;
      edMarquee.style.top = `${Math.min(sy, ey)}px`;
      edMarquee.style.width = `${Math.abs(ex - sx)}px`;
      edMarquee.style.height = `${Math.abs(ey - sy)}px`;
    }

    async function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      edMarquee.style.display = 'none';
      state.regionScanMode = false;
      document.getElementById('btnEdRegionScan').classList.remove('accent');

      const w = Math.abs(ex - sx);
      const h = Math.abs(ey - sy);
      if (w < 18 || h < 18) return;

      const normRect = {
        xmin: Math.round((Math.min(sx, ex) / rect.width) * 1000),
        ymin: Math.round((Math.min(sy, ey) / rect.height) * 1000),
        xmax: Math.round((Math.max(sx, ex) / rect.width) * 1000),
        ymax: Math.round((Math.max(sy, ey) / rect.height) * 1000)
      };

      const settings = getSettings();
      if (!settings.geminiApiKey) {
        showToast('โหมดลากกรอบแปลเฉพาะจุดต้องใช้ Gemini API Key ในแท็บตั้งค่าครับ');
        return;
      }

      showToast('กำลังสแกนและแปลเฉพาะจุด...');
      try {
        const page = state.pages[state.editingPageIndex];
        const glossary = await getGlossary(state.series?.id);
        const src = page.imageBlob || page._runtimeBlob || page.imageUrl;
        const found = await retranslateRegionWithGemini(src, normRect, {
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel || 'gemini-2.5-flash',
          sourceLang: state.series?.sourceLang || settings.sourceLang,
          tone: state.series?.tone || settings.tone,
          glossary
        });
        if (!found.length) {
          showToast('ไม่พบข้อความในกรอบที่เลือก');
          return;
        }
        state.editingBubbles.push(...found);
        state.selectedBubbleId = found[0].id;
        await repaintEditor();
        showToast(`เพิ่มคำแปลใหม่ ${found.length} บับเบิล!`);
      } catch (err) {
        showToast(err.message || 'แปลเฉพาะจุดไม่สำเร็จ', 3200);
      }
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });

  // ─── EVENT WIRING ────────────────────────────────────────────────────────

  btnClose.addEventListener('click', closeReader);
  btnTranslateAll.addEventListener('click', () => translateAllPages(state.currentPageIndex));

  // ☁️ Free GitHub Actions backend (no phone load)
  const btnCloud = document.createElement('button');
  btnCloud.className = btnTranslateAll.className;
  btnCloud.textContent = '☁️ แปลบนคลาวด์ฟรี';
  function cancelCloudPolling() {
    state.cloudController?.abort();
    state.cloudController = null;
    btnCloud.disabled = false;
    btnCloud.textContent = '☁️ แปลบนคลาวด์ฟรี';
  }
  btnTranslateAll.insertAdjacentElement('afterend', btnCloud);
  btnCloud.addEventListener('click', async () => {
    if (state.queueRunning || state.translatingSet.size || state.cloudController || state.restarting) {
      return showToast('รอการแปลที่กำลังทำงานให้เสร็จก่อน');
    }
    const chapter = state.chapter;
    const generation = state.readerGeneration;
    const requestPages = state.pages.filter(page => !page.translated);
    const settings = getSettings();
    if (!chapter || !requestPages.length) return showToast('ไม่มีหน้าที่รอแปล');
    if (!settings.ghToken) return showToast('ใส่ GitHub Token ในตั้งค่าก่อน (ดูวิธีใน README)');
    if (requestPages.some(page => !page.imageUrl)) return showToast('บางหน้าไม่มีลิงก์ภาพสำหรับคลาวด์');
    const controller = new AbortController();
    state.cloudController = controller;
    const active = () => generation === state.readerGeneration && !controller.signal.aborted;
    btnCloud.disabled = true;
    try {
      const res = await runCloudTranslate({
        token: settings.ghToken, images: requestPages.map(page => page.imageUrl), referer: chapter.sourceUrl || '',
        lang: inferLangFromUrl(chapter.sourceUrl || '', state.series?.sourceLang || settings.sourceLang),
        onStatus: (message) => { if (active()) btnCloud.textContent = message; },
        signal: controller.signal
      });
      if (!active()) return;
      for (const { page, bubbles, reason, outcome } of createCloudPagePlan(requestPages, res)) {
        if (!active()) return;
        const idx = state.pages.findIndex(current => current.id === page.id && current.chapterId === chapter.id);
        if (idx < 0) continue;
        const pageStatus = document.getElementById(`pgStatus_${idx}`);
        if (!outcome) {
          if (pageStatus) pageStatus.textContent = `⚠️ ${reason} • ลองใหม่ได้`;
          continue;
        }
        const updated = { ...page, bubbles, translationDraft: null, translated: true, translationOutcome: outcome, engineUsed: 'github_cloud' };
        await savePage({ ...updated, imageBlob: null });
        if (!active()) return;
        Object.assign(page, updated);
        if (pageStatus) pageStatus.textContent = pageTranslationLabel(page);
        const canvas = document.getElementById(`readerCanvas_${idx}`);
        if (canvas?.dataset.painted) paintPageCanvas(canvas, page);
        updateSubtitle();
      }
      if (!active()) return;
      const summary = summarizeTranslation(state.pages);
      await saveReadingProgress();
      if (!active()) return;
      showToast(summary.complete ? `✅ ตรวจและแปลครบ ${summary.total} หน้า`
        : `เสร็จแล้ว ${summary.checked}/${summary.total} หน้า • ลองใหม่ได้อีก ${summary.remaining} หน้า`, 4500);
    } catch (e) {
      if (active()) showToast('❌ ' + e.message, 4000);
    } finally {
      if (state.cloudController === controller) {
        cancelCloudPolling();
      }
    }
  });
  document.getElementById('btnReaderForceRetranslateAll')?.addEventListener('click', async () => {
    if (state.queueRunning || state.translatingSet.size || state.cloudController || state.restarting) {
      return showToast('รอการแปลที่กำลังทำงานให้เสร็จก่อน');
    }
    drawer.classList.remove('open');
    const generation = state.readerGeneration;
    const pages = state.pages.slice();
    state.restarting = true;
    let checked = 0;
    try {
      for (let idx = 0; idx < pages.length; idx++) {
        if (generation !== state.readerGeneration) return;
        try { if (await translateSinglePage(idx, true)) checked++; } catch { /* Keep the previous translation. */ }
      }
      if (generation === state.readerGeneration) {
        showToast(`อัปเดตคำแปล ${checked}/${pages.length} หน้า • หน้าที่แปลซ้ำไม่สำเร็จยังเก็บของเดิม`, 4500);
      }
    } finally {
      if (generation === state.readerGeneration) state.restarting = false;
    }
  });
  btnPrev.addEventListener('click', () => stepPage(-1));
  btnNext.addEventListener('click', () => stepPage(1));

  btnToggleOrig.addEventListener('click', () => {
    state.showOriginal = !state.showOriginal;
    btnToggleOrig.textContent = state.showOriginal ? '🇹🇭 ดูแปลไทย' : '👁 ต้นฉบับ';
    document.querySelectorAll('.reader-page-card').forEach((card) => {
      const idx = Number(card.dataset.pageIndex);
      const canvas = card.querySelector('canvas');
      if (canvas && state.pages[idx]) paintPageCanvas(canvas, state.pages[idx]);
    });
  });

  btnDrawerToggle.addEventListener('click', () => drawer.classList.toggle('open'));

  brightnessInput.addEventListener('input', () => {
    brightnessVal.textContent = `${brightnessInput.value}%`;
    applyVisualFilters();
    saveSettings({ brightness: Number(brightnessInput.value) });
  });

  warmthInput.addEventListener('input', () => {
    warmthVal.textContent = `${warmthInput.value}%`;
    applyVisualFilters();
    saveSettings({ warmth: Number(warmthInput.value) });
  });

  modeSelect.addEventListener('change', () => {
    saveSettings({ readingMode: modeSelect.value });
    renderReaderView();
  });

  fontSelect.addEventListener('change', () => {
    saveSettings({ fontFamily: fontSelect.value });
    document.querySelectorAll('.reader-page-card').forEach((card) => {
      const idx = Number(card.dataset.pageIndex);
      const canvas = card.querySelector('canvas');
      if (canvas && state.pages[idx]) paintPageCanvas(canvas, state.pages[idx]);
    });
  });

  document.getElementById('btnEditorCancel').addEventListener('click', () => {
    edOverlay.classList.remove('open');
  });

  document.getElementById('btnEditorSave').addEventListener('click', async () => {
    const page = state.pages[state.editingPageIndex];
    if (!page) return;
    const pendingCoverage = page.translationDraft?.coverageUncertain;
    const before = new Map((page.bubbles || []).map(b => [b.id,b]));
    page.bubbles = state.editingBubbles.map(b => {
      const old = before.get(b.id);
      if (old && JSON.stringify(old) === JSON.stringify(b)) return b;
      const editedFrom = old?.editedFrom || (old && {
        xmin:old.xmin, ymin:old.ymin, xmax:old.xmax, ymax:old.ymax
      });
      return {...b,userEdited:true,editedFrom};
    });
    if (pendingCoverage) {
      const kept = new Set(page.bubbles.map(b=>b.id));
      const deleted = [...(page.translationDraft.deleted || [])];
      for (const old of before.values()) if (!kept.has(old.id) && old.original) {
        deleted.push({original:old.original, xmin:old.xmin, ymin:old.ymin,
          xmax:old.xmax, ymax:old.ymax, ...old.editedFrom});
      }
      page.translationDraft = {...page.translationDraft, deleted, ready:page.bubbles.filter(b => !b.userEdited)};
      page.translated = false;
      page.translationOutcome = null;
    } else {
      if (page.bubbles.length) page.translationOutcome = 'translated';
      page.translated = page.bubbles.length > 0 || page.translationOutcome === 'no_dialogue';
      if (!page.translated) page.translationOutcome = null;
    }
    page.manuallyEdited = page.bubbles.some(b => b.userEdited || b.id?.startsWith('manual_'));
    await savePage({ ...page, imageBlob: page.imageUrl ? null : page.imageBlob });
    await saveReadingProgress();
    edOverlay.classList.remove('open');
    const canvas = document.getElementById(`readerCanvas_${state.editingPageIndex}`);
    if (canvas) await paintPageCanvas(canvas, page);
    const statusEl = document.getElementById(`pgStatus_${state.editingPageIndex}`);
    if (statusEl) statusEl.textContent = pageTranslationLabel(page);
    updateSubtitle();
    showToast('บันทึกการแก้ไขบับเบิลแล้ว!');
  });

  document.getElementById('btnEdAddBubble').addEventListener('click', () => {
    const nb = {
      id: `manual_${Date.now().toString(36)}`,
      xmin: 260,
      ymin: 320,
      xmax: 700,
      ymax: 460,
      original: '',
      thai: 'พิมพ์ข้อความที่นี่',
      shape: 'ellipse',
      bgColor: '#ffffff',
      textColor: '#111111'
    };
    state.editingBubbles.push(nb);
    state.selectedBubbleId = nb.id;
    repaintEditor();
  });

  document.getElementById('btnEdRegionScan').addEventListener('click', (e) => {
    state.regionScanMode = !state.regionScanMode;
    e.currentTarget.classList.toggle('accent', state.regionScanMode);
    if (state.regionScanMode) {
      showToast('ลากนิ้ว/เมาส์คลุมจุดที่ต้องการแปลใหม่บนภาพได้เลย');
    }
  });

  document.getElementById('btnEdRetranslatePage').addEventListener('click', async () => {
    try {
      await translateSinglePage(state.editingPageIndex, true);
      const page = state.pages[state.editingPageIndex];
      state.editingBubbles = JSON.parse(JSON.stringify(page.bubbles || []));
      state.selectedBubbleId = state.editingBubbles[0]?.id || null;
      await repaintEditor();
      showToast('แปลหน้านี้ใหม่เสร็จแล้ว!');
    } catch (err) {
      showToast(err?.message || 'แปลใหม่ไม่สำเร็จ', 3500);
    }
  });

  document.getElementById('btnEdMarkSilent').addEventListener('click', async () => {
    const index = state.editingPageIndex;
    const page = state.pages[index];
    const generation = state.readerGeneration;
    if (!page || state.translatingSet.has(page.id) || state.queueRunning || state.cloudController) {
      showToast('รอการแปลให้เสร็จก่อน');
      return;
    }
    if (state.editingBubbles.some(b => b.id?.startsWith('manual_')) || (page.manuallyEdited && state.editingBubbles.length)) {
      showToast('หน้านี้มีบับเบิลที่แก้เอง ลบออกในตัวแก้ไขก่อนหากต้องการยืนยัน', 4200);
      return;
    }
    if (!window.confirm('ยืนยันว่าภาพหน้านี้ไม่มีบทพูดหรือคำบรรยายในเรื่อง? ระบบจะลบบับเบิลคำแปลของหน้านี้')) return;
    const updated = { ...page, bubbles: [], translated: true, translationOutcome: 'no_dialogue',
      translationDraft: null, manuallyEdited: false, engineUsed: 'manual_review' };
    try {
      await savePage({ ...updated, imageBlob: page.imageUrl ? null : page.imageBlob });
      if (generation !== state.readerGeneration || state.pages[index]?.id !== page.id) return;
      Object.assign(page, updated);
      state.editingBubbles = [];
      state.selectedBubbleId = null;
      edOverlay.classList.remove('open');
      const canvas = document.getElementById(`readerCanvas_${index}`);
      if (canvas) await paintPageCanvas(canvas, page);
      if (generation !== state.readerGeneration) return;
      const status = document.getElementById(`pgStatus_${index}`);
      if (status) status.textContent = pageTranslationLabel(page);
      updateSubtitle();
      await saveReadingProgress();
      if (generation === state.readerGeneration) showToast('บันทึกว่าหน้านี้ไม่มีบทพูดแล้ว');
    } catch {
      showToast('บันทึกไม่สำเร็จ ลองใหม่ได้', 3600);
    }
  });

  document.getElementById('btnEdDownloadPng').addEventListener('click', async () => {
    const page = state.pages[state.editingPageIndex];
    if (!page) return;
    const src = page.imageBlob || page._runtimeBlob || page.imageUrl;
    const blob = await renderPageToBlob(src, state.editingBubbles, {
      defaultFont: fontSelect.value || 'mali',
      mimeType: 'image/png'
    });
    triggerDownload(blob, `mangathai_page_${state.editingPageIndex + 1}.png`);
    showToast('บันทึกรูป PNG เรียบร้อย!');
  });

  edText.addEventListener('input', () => {
    const b = state.editingBubbles.find((x) => x.id === state.selectedBubbleId);
    if (!b) return;
    b.thai = edText.value;
    repaintEditor();
  });

  edShape.addEventListener('change', () => {
    const b = state.editingBubbles.find((x) => x.id === state.selectedBubbleId);
    if (!b) return;
    b.shape = edShape.value;
    repaintEditor();
  });

  edFont.addEventListener('change', () => {
    const b = state.editingBubbles.find((x) => x.id === state.selectedBubbleId);
    if (!b) return;
    b.fontFamily = edFont.value;
    repaintEditor();
  });

  edBg.addEventListener('change', () => {
    const b = state.editingBubbles.find((x) => x.id === state.selectedBubbleId);
    if (!b) return;
    b.bgColor = edBg.value;
    b.textColor = b.bgColor === '#111111' ? '#ffffff' : b.bgColor === 'auto' ? 'auto' : '#111111';
    repaintEditor();
  });

  document.getElementById('btnEdDeleteBubble').addEventListener('click', () => {
    state.editingBubbles = state.editingBubbles.filter((x) => x.id !== state.selectedBubbleId);
    state.selectedBubbleId = state.editingBubbles[0]?.id || null;
    repaintEditor();
  });

  document.getElementById('btnEdAddGlossary').addEventListener('click', async () => {
    const b = state.editingBubbles.find((x) => x.id === state.selectedBubbleId);
    if (!b) return;
    const src = prompt('คำต้นฉบับ (เช่น ชื่อตัวละครในต้นฉบับ):', b.original || '');
    if (!src) return;
    const tgt = prompt('คำแปลภาษาไทยที่ต้องการ:', b.thai || '');
    if (!tgt) return;
    await saveGlossaryEntry({
      seriesId: state.series?.id || '__global__',
      source: src,
      target: tgt
    });
    showToast(`บันทึก "${src} → ${tgt}" ลงคลังคำแปลแล้ว!`);
    onLibraryChanged?.();
  });

  return { openChapter };
}
