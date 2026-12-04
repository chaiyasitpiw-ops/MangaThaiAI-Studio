/**
 * MangaThai X — Fullscreen MangaX Reader & Interactive Bubble Editor
 * Features:
 * - Webtoon Vertical Scroll + Manga Page-by-Page (RTL / LTR)
 * - Auto-translating queue ahead of current reading page
 * - Brightness & Warmth filters + Toggle Original vs Translated
 * - Touch/Mouse Interactive Bubble Editor (Drag, Resize, Edit Text, Shape, Font, Area Re-translate, Glossary)
 * - PNG page download & .CBZ chapter export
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
import { translatePageOffline } from './translator-offline.js';
import { fetchImageAsBlob } from './url-fetcher.js';
import { exportChapterAsCBZ, triggerDownload } from './importer.js';

export function createReaderEditor({ showToast, onLibraryChanged }) {
  const state = {
    series: null,
    chapter: null,
    pages: [],
    imgCache: new Map(), // pageId -> HTMLImageElement
    showOriginal: false,
    currentPageIndex: 0,
    translatingSet: new Set(),
    queueRunning: false,
    cancelQueue: false,

    // Editor state
    editingPageIndex: -1,
    editingBubbles: [],
    selectedBubbleId: null,
    regionScanMode: false
  };

  // DOM refs
  const overlay = document.getElementById('readerOverlay');
  const stage = document.getElementById('readerStage');
  const pagesEl = document.getElementById('readerPages');
  const titleEl = document.getElementById('readerTitle');
  const subEl = document.getElementById('readerSubtitle');
  const warmthLayer = document.getElementById('readerWarmthLayer');
  const drawer = document.getElementById('readerSettingsDrawer');

  const btnClose = document.getElementById('btnReaderClose');
  const btnTranslateAll = document.getElementById('btnReaderTranslateAll');
  const btnToggleOrig = document.getElementById('btnReaderToggleOriginal');
  const btnExportCBZ = document.getElementById('btnReaderExportCBZ');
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

  // ─── OPEN / CLOSE READER ─────────────────────────────────────────────────

  async function openChapter(series, chapter) {
    state.series = series;
    state.chapter = chapter;
    state.pages = await getPagesByChapter(chapter.id);
    state.imgCache.clear();
    state.showOriginal = false;
    state.cancelQueue = false;
    state.translatingSet.clear();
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
    updateSubtitle();
    btnToggleOrig.textContent = '👁 ต้นฉบับ';
    drawer.classList.remove('open');
    overlay.classList.remove('chrome-hidden');
    overlay.classList.add('open');

    // Update lastReadAt on series
    await saveSeries({ ...series, lastReadAt: Date.now(), lastChapterId: chapter.id });
    onLibraryChanged?.();

    await renderReaderView();

    // Auto-translate ahead if enabled and chapter has untranslated pages and engine is ready
    if (settings.autoTranslateAhead && state.pages.some((p) => !p.translated)) {
      if (settings.engine === 'offline' || settings.geminiApiKey) {
        translateAllPages(state.currentPageIndex);
      }
    }
  }

  function closeReader() {
    state.cancelQueue = true;
    state.queueRunning = false;
    overlay.classList.remove('open');
    saveReadingProgress();
    onLibraryChanged?.();
  }

  async function saveReadingProgress() {
    if (!state.chapter) return;
    const translatedCount = state.pages.filter((p) => p.translated).length;
    state.chapter = await saveChapter({
      ...state.chapter,
      lastPageIndex: state.currentPageIndex,
      translatedCount
    });
  }

  function updateSubtitle() {
    const translatedCount = state.pages.filter((p) => p.translated).length;
    subEl.textContent = `${state.chapter?.title || ''} • หน้า ${state.currentPageIndex + 1}/${state.pages.length} (แปลแล้ว ${translatedCount})`;
  }

  function applyVisualFilters() {
    const b = Number(brightnessInput.value) || 100;
    const w = Number(warmthInput.value) || 0;
    pagesEl.style.filter = `brightness(${b}%)`;
    warmthLayer.style.background = `rgba(255, 165, 60, ${(w / 100).toFixed(2)})`;
  }

  // ─── IMAGE LOADING & CANVAS DRAWING ──────────────────────────────────────

  async function ensurePageImage(page) {
    if (state.imgCache.has(page.id)) return state.imgCache.get(page.id);

    let blob = page.imageBlob;
    if (!blob && page.imageUrl) {
      const settings = getSettings();
      blob = await fetchImageAsBlob(page.imageUrl, page.referer, settings.workerUrl);
      page.imageBlob = blob;
      await savePage(page);
    }

    const img = await loadImageElement(blob || page.imageUrl);
    state.imgCache.set(page.id, img);
    return img;
  }

  async function paintPageCanvas(canvas, page, showOriginalOverride = null) {
    try {
      const img = await ensurePageImage(page);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const maxRenderW = Math.min(img.naturalWidth, 1280 * dpr);
      const scale = maxRenderW / img.naturalWidth;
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
    } catch (err) {
      const ctx = canvas.getContext('2d');
      canvas.width = 640;
      canvas.height = 240;
      ctx.fillStyle = '#16191f';
      ctx.fillRect(0, 0, 640, 240);
      ctx.fillStyle = '#f87171';
      ctx.font = '600 18px Prompt, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('โหลดภาพไม่สำเร็จ (แตะแปลใหม่หรือตรวจ Worker URL)', 320, 125);
    }
  }

  // ─── RENDER READER (WEBTOON vs MANGA PAGED) ──────────────────────────────

  async function renderReaderView() {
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
        : page.translated
          ? `✅ แปลแล้ว (${page.bubbles?.length || 0} บับเบิล)`
          : 'ยังไม่แปล';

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
      paintPageCanvas(canvas, page);

      card.querySelector('[data-action="translate"]').addEventListener('click', (e) => {
        e.stopPropagation();
        translateSinglePage(idx, true);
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

    updateSubtitle();
  }

  function stepPage(delta) {
    const next = state.currentPageIndex + delta;
    if (next < 0 || next >= state.pages.length) {
      showToast(next < 0 ? 'อยู่หน้าแรกแล้ว' : 'อ่านจบตอนแล้ว!');
      return;
    }
    state.currentPageIndex = next;
    renderReaderView();
    saveReadingProgress();
  }

  // ─── TRANSLATION ENGINE DISPATCHER (GEMINI / OFFLINE) ────────────────────

  async function translateSinglePage(idx, force = false) {
    const page = state.pages[idx];
    if (!page) return;
    if (state.translatingSet.has(page.id)) return;
    if (page.translated && !force) return;

    const settings = getSettings();
    const statusEl = document.getElementById(`pgStatus_${idx}`);
    state.translatingSet.add(page.id);
    if (statusEl) statusEl.textContent = '⏳ กำลังเตรียมภาพ...';

    try {
      await ensurePageImage(page);
      const glossary = await getGlossary(state.series?.id);
      const src = page.imageBlob || page.imageUrl;

      let result;
      if (settings.engine === 'gemini') {
        if (!settings.geminiApiKey) {
          throw new Error('ยังไม่ได้ใส่ Gemini API Key — ไปที่ "ตั้งค่า" หรือสลับเป็นโหมด OCR ออฟไลน์');
        }
        result = await translatePageWithGemini(src, {
          apiKey: settings.geminiApiKey,
          model: settings.geminiModel || 'gemini-2.5-flash',
          sourceLang: state.series?.sourceLang || settings.sourceLang,
          tone: state.series?.tone || settings.tone,
          glossary,
          onProgress: (msg) => {
            if (statusEl) statusEl.textContent = `⏳ ${msg}`;
          }
        });
      } else {
        result = await translatePageOffline(src, {
          sourceLang: state.series?.sourceLang || settings.sourceLang,
          tone: state.series?.tone || settings.tone,
          glossary,
          onProgress: (msg) => {
            if (statusEl) statusEl.textContent = `⏳ ${msg}`;
          }
        });
      }

      page.bubbles = result.bubbles || [];
      page.width = result.width || page.width;
      page.height = result.height || page.height;
      page.translated = true;
      page.engineUsed = settings.engine;
      await savePage(page);

      const canvas = document.getElementById(`readerCanvas_${idx}`);
      if (canvas) await paintPageCanvas(canvas, page);
      if (statusEl) statusEl.textContent = `✅ แปลแล้ว (${page.bubbles.length} บับเบิล)`;
      updateSubtitle();
      await saveReadingProgress();
    } catch (err) {
      if (statusEl) statusEl.textContent = '⚠️ แปลไม่สำเร็จ';
      showToast(err.message || 'เกิดข้อผิดพลาดในการแปล', 3600);
      throw err;
    } finally {
      state.translatingSet.delete(page.id);
    }
  }

  async function translateAllPages(startIdx = 0) {
    if (state.queueRunning) {
      showToast('กำลังแปลอยู่ในคิวแล้วครับ...');
      return;
    }
    const settings = getSettings();
    if (settings.engine === 'gemini' && !settings.geminiApiKey) {
      showToast('กรุณาใส่ Gemini API Key ในแท็บ "ตั้งค่า" หรือสลับเป็นโหมดออฟไลน์ก่อนครับ', 3800);
      return;
    }

    state.queueRunning = true;
    state.cancelQueue = false;
    btnTranslateAll.textContent = '⏳ กำลังแปล...';

    // Order pages starting from current reading position first!
    const order = [];
    for (let i = startIdx; i < state.pages.length; i++) order.push(i);
    for (let i = 0; i < startIdx; i++) order.push(i);

    let failed = 0;
    for (const idx of order) {
      if (state.cancelQueue) break;
      if (state.pages[idx]?.translated) continue;
      try {
        await translateSinglePage(idx, false);
      } catch {
        failed++;
        if (failed >= 2) break; // Stop spamming API on bad key/quota error
      }
    }

    state.queueRunning = false;
    btnTranslateAll.textContent = '⚡ แปลทั้งตอน';
    if (!state.cancelQueue && failed === 0) {
      showToast('แปลครบทั้งตอนเรียบร้อย!');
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

  // Region drag-to-retranslate (like MangaX "ลากกรอบแปลใหม่เฉพาะจุด")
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
        const found = await retranslateRegionWithGemini(page.imageBlob || page.imageUrl, normRect, {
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

  btnExportCBZ.addEventListener('click', async () => {
    if (!state.chapter) return;
    try {
      showToast('กำลังสร้างไฟล์ .CBZ สำหรับอ่านออฟไลน์...');
      await exportChapterAsCBZ(
        state.series?.title || 'MangaThaiX',
        state.chapter,
        fontSelect.value || 'mali',
        (msg) => showToast(msg)
      );
      showToast('ดาวน์โหลดไฟล์ .CBZ สำเร็จ!');
    } catch (err) {
      showToast(err.message || 'ส่งออก .CBZ ไม่สำเร็จ');
    }
  });

  // Editor toolbar buttons
  document.getElementById('btnEditorCancel').addEventListener('click', () => {
    edOverlay.classList.remove('open');
  });

  document.getElementById('btnEditorSave').addEventListener('click', async () => {
    const page = state.pages[state.editingPageIndex];
    if (!page) return;
    page.bubbles = state.editingBubbles;
    page.translated = page.bubbles.length > 0;
    await savePage(page);
    await saveReadingProgress();
    edOverlay.classList.remove('open');
    const canvas = document.getElementById(`readerCanvas_${state.editingPageIndex}`);
    if (canvas) await paintPageCanvas(canvas, page);
    const statusEl = document.getElementById(`pgStatus_${state.editingPageIndex}`);
    if (statusEl) statusEl.textContent = `✅ แปลแล้ว (${page.bubbles.length} บับเบิล)`;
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
    } catch {}
  });

  document.getElementById('btnEdDownloadPng').addEventListener('click', async () => {
    const page = state.pages[state.editingPageIndex];
    if (!page) return;
    const blob = await renderPageToBlob(page.imageBlob || page.imageUrl, state.editingBubbles, {
      defaultFont: fontSelect.value || 'mali',
      mimeType: 'image/png'
    });
    triggerDownload(blob, `mangathai_page_${state.editingPageIndex + 1}.png`);
    showToast('บันทึกรูป PNG เรียบร้อย!');
  });

  // Inspector field bindings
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
