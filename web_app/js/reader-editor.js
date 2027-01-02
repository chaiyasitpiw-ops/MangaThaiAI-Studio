import { resetChapterTranslations } from './vault.js';
import { wireChapterDownload } from './chapter-download.js';
import { suggestionFor, ruleSuggestion } from './local-review.js';
import { stamp, scopedSeries, chapterNo, setCharacter, characterHistory } from './chronology.js';
import { checkPages, readingStats, downloadBudget, artAction, soundLabel } from './reader-extras.js';
import { renderChapterPicker, carryChapterLinks } from './chapter-picker.js';
import { toneIdeas } from './scene-effects.js';
import {earlierRecaps,qualityCounts,installRecap,analyzeChapter,storeRecap,extractAutoStoryNotes} from './story.js';
import { installPagePicker } from './page-picker.js';
import {installComfort} from './comfort.js';
import {recordReading} from './reading-library.js';
import {enhanceArt, moodFont, trimCanvas} from './reading-art.js';
import {rememberPhrasing,phrasing} from './reading-study.js';
import { recordTranslatedPages } from './daily-usage.js';
import {logIssue} from './usage.js';
import { STYLE_OPTIONS, styleOptions, cloudStyle } from './translation-style.js';
import { guideFor, suggestGenres } from './genre-guides.js';
import { termInText, targetInThai } from './glossary-match.js';
import { translateWithReview, restylePage } from './chapter-queue.js';
import {createHistory,regionMatches,layoutWarnings,dialogueContext,priorDialogue,storyMemory,learnCorrections,matchingCorrection,wireReaderTools} from './reader-tools.js';
import { downloadBlob } from './dom-utils.js';
import { releaseOcrWorker } from './ocr-dispatch.js';
/**
 * Hanru — Fullscreen MangaX Reader & Interactive Bubble Editor
 * Unlimited pages & unlimited chapters:
 * - Webtoon Vertical Scroll + Manga Page-by-Page (RTL / LTR)
 * - Auto-translating queue with automatic 429 rate-limit backoff & Pause/Resume (never capped!)
 * - End-of-Chapter "Next Chapter Link" bar for seamless binge-reading
 * - Touch/Mouse Interactive Bubble Editor (Drag, Resize, Edit Text, Shape, Font, Area Re-translate, Glossary)
 */

import {
  allowPrefetch,
  getChapter,
  getPagesByChapter,
  getChapterQueue,
  setChapterQueue,
  pinPageImage,
  repairChapterImages,
  savePage,
  saveChapter,
  saveSeries,
  getGlossary,
  getVoicePairs,
  saveVoicePair,
  rememberSpokenExamples,
  applyNameToSeries,
  saveGlossaryEntry,
  getCachedTranslationCount,
  clearTranslationCaches,
  getSettings,
  saveSettings
} from './db.js';
import {
  drawBubbleOnCanvas, drawingRevision, layoutBubbles, stripSlices, tileBubble,
  loadPageFonts,
  eraseWatermarksOnCanvas,
  loadImageElement,
  renderPageToBlob
} from './canvas-renderer.js';
import { startBackground, pendingJob, collectBackground, backgroundStatus } from './background-jobs.js';
import {
  translationOnline, checkTranslationConnection,
  CURRENT_OCR_VERSION,
  retryableTranslationError,
  summarizeTranslation,
  isValidTranslatedBubble,
  isCorruptedLegacyFallbackBubble,
  summarizeChapterPages,
  formatMissingPagesTh,
  requiresPageTranslation,
  nextReadingTarget
} from './translation-reliability.js';
import * as offlineTranslator from './translator-offline.js';
const { translatePageOffline, inferLangFromUrl, warmReaderOcr } = offlineTranslator;
import { fetchReaderImage, fetchImageAsBlob, fetchMangaFromUrl, computeNextSequentialImageUrl, resetImageHostRoutes } from './url-fetcher.js';
import { alternatives } from './language-review.js';
import { chapterReport, assessLine, speakerVoice, applySpeakerVoice, applySavedName, meaningChecks, nearbyContext, preservePreviousReadings, restoreDialogueSpeakers, roles, sceneLine } from './scene-language.js';
import { allowedTone, inShelf, privateSpace } from './private-space.js';
import { TONE_PRESETS } from './slang.js';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function formatClock(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const rem = String(s % 60).padStart(2, '0');
  return `${m}:${rem}`;
}

export function createReaderEditor({
  showToast,
  onLibraryChanged,
  onOpenNextUrl,
  onSettingsChanged,
  onOpenGlossary,
  onOpenLibrary,
  onOpenBrowserUrl,
  onOpenTabsSwitcher,
  onClearBrowsingHistory,
  onStepBrowserNextImage,
  onOverlayVisibilityChanged
}) {
  const IS_MOBILE_READER = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  const MAX_IMAGE_CACHE = IS_MOBILE_READER ? 2 : 5;
  const MAX_PAINTED_CANVASES = IS_MOBILE_READER ? 3 : 5;
  const MAX_CANVAS_PIXELS = IS_MOBILE_READER ? 3600000 : 6000000;
  const MAX_CANVAS_DIM = IS_MOBILE_READER ? 4096 : 8192;
  let queueTicket = null;
  let queueStartRequested = false;
  let lockRequestGeneration = null;
  let retryTimer;
  let realtimeResumeTimer = null;
  let pinningGeneration = null;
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
    restarting: false,

    // Live ETA & stopwatch state
    queueStartedAt: 0,
    queueDoneThisRun: 0,
    queueTotalThisRun: 0,
    etaTimerId: null,
    realtimeScanActive: false,
    realtimeBusy: false,
    realtimeRetryCounts: new Map(),
    realtimeRetryAfter: new Map(),
    realtimeRecoveryRound: 0,
    realtimeBlockedUntil: 0,
    realtimeWatchdogId: null,
    pageErrors: new Map(),

    // Auto-scroll state
    autoScrollActive: false,
    autoScrollPaused: false,
    autoScrollTimerId: null,
    autoScrollRafId: null,
    autoScrollPauseUntil: 0,
    autoScrollLastTs: 0,

    // Unlimited single-image stream state
    sourceTabId: null,
    hasJsNextControl: false,
    loadingNextImage: false,
    autoStreamNext: false,
    prefetchedNext: null,
    streamExhausted: false,

    // Editor state
    editingPageIndex: -1,
    editingBubbles: [],
    voices: [],
    selectedBubbleId: null,
    regionScanMode: false,
    activeTranslatingPageIndex: -1,
    activeTranslatingStage: ''
  };

  // DOM refs
  const overlay = document.getElementById('readerOverlay');
  const stageEl = document.getElementById('readerStage');
  const pagesEl = document.getElementById('readerPages');
  const titleEl = document.getElementById('readerTitle');
  const subEl = document.getElementById('readerSubtitle');
  const progressStripEl = document.getElementById('readerProgressStrip');
  const progressSummaryEl = document.getElementById('readerProgressSummary');
  const miniProgressEl = document.getElementById('readerMiniProgress');
  const streamBarEl = document.getElementById('readerStreamBar');
  const btnStreamPrev = document.getElementById('btnStreamPrev');
  const streamCounterText = document.getElementById('streamCounterText');
  const btnStreamAutoNext = document.getElementById('btnStreamAutoNext');
  const btnStreamBackWeb = document.getElementById('btnStreamBackWeb');
  const btnStreamNext = document.getElementById('btnStreamNext');
  const pagedNavEl = document.getElementById('readerPagedNav');
  const etaEl = document.getElementById('readerEtaLine');
  const warmthLayer = document.getElementById('readerWarmthLayer');
  const drawer = document.getElementById('readerSettingsDrawer');
  const queueBar = document.getElementById('readerQueueBar');
  const queueFill = document.getElementById('readerQueueFill');

  const btnClose = document.getElementById('btnReaderClose');
  const btnTranslateAll = document.getElementById('btnReaderTranslateAll');
  const btnToggleOrig = document.getElementById('btnReaderToggleOriginal');
  const btnRealtimeScan = document.getElementById('btnReaderRealtimeScan');
  const btnDrawerToggle = document.getElementById('btnReaderDrawerToggle');
  const btnPrev = document.getElementById('btnReaderPrevPage');
  const btnNext = document.getElementById('btnReaderNextPage');

  const brightnessInput = document.getElementById('readerBrightness');
  const brightnessVal = document.getElementById('readerBrightnessVal');
  const warmthInput = document.getElementById('readerWarmth');
  const warmthVal = document.getElementById('readerWarmthVal');
  const modeSelect = document.getElementById('readerModeSelect');
  const fontSelect = document.getElementById('readerFontSelect');

  // MangaX v5.0 Reader DOM refs
  const autoScrollPill = document.getElementById('readerAutoScrollPill');
  const btnAutoScrollPause = document.getElementById('btnAutoScrollPause');
  const autoScrollPillLabel = document.getElementById('autoScrollPillLabel');
  const btnAutoScrollSlower = document.getElementById('btnAutoScrollSlower');
  const btnAutoScrollFaster = document.getElementById('btnAutoScrollFaster');
  const btnAutoScrollStop = document.getElementById('btnAutoScrollStop');

  const readerSource = document.getElementById('btnReaderSource');
  const readerMore = document.getElementById('readerMore');
  const readerDomainText = document.getElementById('readerDomainText');
  const effectsDomainLabel = document.getElementById('effectsDomainLabel');
  const btnReaderDomainRecheck = document.getElementById('btnReaderDomainRecheck');
  const btnReaderAutoScroll = document.getElementById('btnReaderAutoScroll');
  const btnReaderTabs = document.getElementById('btnReaderTabs');
  const btnReaderEffectsBtn = document.getElementById('btnReaderEffectsBtn');
  const btnReaderStylePicker = document.getElementById('btnReaderStylePicker');
  const readerStyleChipLabel = document.getElementById('readerStyleChipLabel');
  const btnReaderEditPage = document.getElementById('btnReaderEditPage');

  const effectsSheet = document.getElementById('readerEffectsSheet');
  const effectsBackdrop = document.getElementById('readerEffectsBackdrop');
  const btnCloseEffectsSheet = document.getElementById('btnCloseReaderEffectsSheet');
  const btnEffectsTabSite = document.getElementById('btnEffectsTabSite');
  const btnEffectsTabAll = document.getElementById('btnEffectsTabAll');
  const effectsListSite = document.getElementById('effectsListSite');
  const effectsListAll = document.getElementById('effectsListAll');
  const effHideBarsToggle = document.getElementById('effHideBarsToggle');
  const effAutoScrollConfigBtn = document.getElementById('effAutoScrollConfigBtn');
  const effAutoScrollConfigRow = document.getElementById('effAutoScrollConfigRow');
  const effAutoScrollToggle = document.getElementById('effAutoScrollToggle');
  const btnScrollModeStep = document.getElementById('btnScrollModeStep');
  const btnScrollModeSmooth = document.getElementById('btnScrollModeSmooth');
  const effAutoScrollSpeedRange = document.getElementById('effAutoScrollSpeedRange');
  const effAutoScrollSpeedLabel = document.getElementById('effAutoScrollSpeedLabel');
  const effAutoScrollSpeedHint = document.getElementById('effAutoScrollSpeedHint');
  const effTapScrollToggle = document.getElementById('effTapScrollToggle');
  const effEraseWatermarksToggle = document.getElementById('effEraseWatermarksToggle');
  const btnPresetComfort = document.getElementById('btnPresetComfort');
  const btnPresetOledSeamless = document.getElementById('btnPresetOledSeamless');
  const btnPresetShowEditBars = document.getElementById('btnPresetShowEditBars');

  const settingsModal = document.getElementById('readerSettingsModal');
  const settingsModalBackdrop = document.getElementById('readerSettingsModalBackdrop');
  const btnCloseSettingsModal = document.getElementById('btnCloseReaderSettingsModal');
  const modalLangFromSelect = document.getElementById('modalLangFromSelect');
  const btnModalLangSwap = document.getElementById('btnModalLangSwap');
  const modalEngineSelect = document.getElementById('modalEngineSelect');
  const modalToneSelect = document.getElementById('modalToneSelect');
  const modalToneChips = document.getElementById('modalToneChips');
  const modalToneSample = document.getElementById('modalToneSample');
  const btnModalRetranslatePage = document.getElementById('btnModalRetranslatePage');
  const modalGenderSelect = document.getElementById('modalGenderSelect');
  const btnModalOpenGlossary = document.getElementById('btnModalOpenGlossary');
  const modalGlossaryMeta = document.getElementById('modalGlossaryMeta');
  const btnModalThemeCycle = document.getElementById('btnModalThemeCycle');
  const modalThemeLabel = document.getElementById('modalThemeLabel');
  const modalFontMeta = document.getElementById('modalFontMeta');
  const modalFontSelect = document.getElementById('modalFontSelect');
  const modalFontSizeRange = document.getElementById('modalFontSizeRange');
  const modalHideBarsToggle = document.getElementById('modalHideBarsToggle');
  const modalHideBarsSub = document.getElementById('modalHideBarsSub');
  const btnModalClearHistory = document.getElementById('btnModalClearHistory');
  const modalHistoryMeta = document.getElementById('modalHistoryMeta');
  const btnModalClearTxCache = document.getElementById('btnModalClearTxCache');
  const modalTxCacheCount = document.getElementById('modalTxCacheCount');

  // Chapter Translation Status Sheet DOM refs (v7.3.0)
  const statusSheet = document.getElementById('readerStatusSheet');
  const statusBackdrop = document.getElementById('readerStatusBackdrop');
  const btnCloseStatusSheet = document.getElementById('btnCloseReaderStatusSheet');
  const statusChapterLabel = document.getElementById('readerStatusChapterLabel');
  const statusBanner = document.getElementById('readerStatusBanner');
  const statusVerdictText = document.getElementById('readerStatusVerdictText');
  const statusVerdictSub = document.getElementById('readerStatusVerdictSub');
  const statusBarFill = document.getElementById('readerStatusBarFill');
  const btnStatusTranslateMissing = document.getElementById('btnStatusTranslateMissing');
  const btnNextMissing = document.getElementById('btnStatusNextMissing');
  const btnStatusRecheckZero = document.getElementById('btnStatusRecheckZero');
  const btnStatusOpenLibrary = document.getElementById('btnStatusOpenLibrary');
  const refreshRecap=installRecap(state,showToast);
  const statusPageGrid = document.getElementById('readerStatusPageGrid');

  // Editor DOM refs
  const edOverlay = document.getElementById('editorOverlay');
  const edTitle = document.getElementById('editorTitle');
  const edStageBox = document.getElementById('editorStageBox');
  const edCanvas = document.getElementById('editorCanvas');
  const edBubblesLayer = document.getElementById('editorBubblesLayer');
  const edMarquee = document.getElementById('editorRegionMarquee');
  const edEmpty = document.getElementById('editorInspectorEmpty');
  const edForm = document.getElementById('editorInspectorForm');
  const edOriginalText = document.getElementById('edOriginalText');
  const edText = document.getElementById('edBubbleText');
  const edShape = document.getElementById('edBubbleShape');
  const cleanInkBtn = document.getElementById('btnEdCleanInk');
  const edFont = document.getElementById('edBubbleFont');
  const edBg = document.getElementById('edBubbleBg');

  const history = createHistory();
  wireReaderTools({state,history,repaintEditor,ensurePageImage,showToast,getVisiblePageIndex});
  const closeDownload = wireChapterDownload({
    state, ensurePageImage, stopAutoScroll,
    reviewOptions:async()=>({
      lang:state.series.sourceLang || getSettings().sourceLang, tone:getActiveTone(),
      rtl:modeSelect.value==='manga_rtl',glossary:await getGlossary(state.series.id)
    }),
    saveOffline:()=>{
      openStatusSheet();
      if (!pinButton.disabled && !pinButton.hidden) pinChapter();
    },
    busy:()=>state.restarting || state.queueRunning || state.realtimeBusy || state.translatingSet.size || cloudBusy(),
    onSaved:async pages=>{
      for (const page of pages) {
        const current=state.pages.find(p=>p.id===page.id);
        if (!current) continue;
        Object.assign(current,page);
        const canvas=document.getElementById('readerCanvas_'+current.index);
        if (canvas) canvas.dataset.bubblesSig='';
      }
      updateSubtitle();
      onLibraryChanged?.();
      for (const page of pages) {
        const canvas=document.getElementById('readerCanvas_'+page.index);
        if (canvas?.dataset.painted==='1' && state.pages[page.index]?.id===page.id)
          await paintPageCanvas(canvas,state.pages[page.index],null,true);
      }
    }
  });
  const economy = () => getSettings().economy || navigator.connection?.saveData;
  const smallDevice = () => (navigator.deviceMemory || 4) <= 4 || (navigator.hardwareConcurrency || 4) <= 4;
  const quality = document.getElementById('seriesQuality');
  const artMode = document.getElementById('artMode');
  const oled = document.getElementById('seriesOled');
  function savePrefs(patch) {
    if (!state.series) return;
    state.series.readerPrefs={...state.series.readerPrefs,...patch};
    saveSeries(state.series).catch(()=>showToast('บันทึกการตั้งค่าเรื่องนี้ไม่ได้'));
  }
  quality.onchange=()=>savePrefs({translationMode:quality.value});
  oled.onchange=()=>{
    overlay.classList.toggle('oled',oled.checked);
    savePrefs({oled:oled.checked});
  };
  artMode.onchange=()=>{
    savePrefs({artMode:artMode.value});
    repaintAllPaintedCanvases();
  };
  let offsetTimer;
  let alignment = null;
  const stillAligned = () => alignment && stageEl.scrollTop === alignment.top;

  function readingPosition() {
    const index = getVisiblePageIndex();
    const card = pagesEl.querySelector(`[data-page-index="${index}"]`);
    if (stillAligned() && alignment.card === card) return { index, offset: alignment.offset };
    const rect = card?.getBoundingClientRect();
    const offset = rect?.height ? (stageEl.getBoundingClientRect().top - rect.top) / rect.height : 0;
    return { index, offset: Math.max(0, Math.min(1, offset)) };
  }

  function captureOffset() {
    if (!state.chapter || !overlay.classList.contains('open')) return;
    const { index, offset } = readingPosition();
    state.currentPageIndex = index;
    state.chapter.pageOffset = offset;
  }

  // Align in the scroll container, reserving the same space as the first page for the toolbar.
  function alignPage(offset = 0) {
    const card = pagesEl.querySelector(`[data-page-index="${state.currentPageIndex}"]`);
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const start = stageEl.scrollTop + rect.top - stageEl.getBoundingClientRect().top;
    const padding = parseFloat(getComputedStyle(pagesEl).paddingTop);
    stageEl.scrollTop = offset > 0 ? start + rect.height * offset
      : pagesEl.classList.contains('mode-paged') ? 0 : start - padding;
    alignment = { card, top: stageEl.scrollTop, offset };
  }

  const comfort=installComfort({
    state,stage:stageEl,notify:showToast,getVisiblePageIndex,stepViewportPage,setReaderBarsVisible,
    openChapter,openBubbleEditor,jumpToPage,ensurePageImage,paintPageCanvas,stopScroll:stopAutoScroll,startScroll:startAutoScroll,
    repaint:repaintAllPaintedCanvases,applyVisualFilters,refresh:onLibraryChanged,
    adaptiveChanged(enabled){
      if(state.queueRunning || cloudBusy() || pendingJob(state.chapter.id) || queueTicket) return;
      state.realtimeScanActive=enabled || !!getSettings().autoTranslateAhead;
      if(state.realtimeScanActive){state.cancelQueue=false;startRealtimeScanWatchdog();enqueueRealtimeWindow(state.currentPageIndex);}
      else stopRealtimeScanWatchdog();
      syncRealtimeButton();
    }
  });
  const aheadCount = () => comfort.prefs.adaptive ? comfort.flow.ahead() : economy() ? 1 : smallDevice() ? 6 : 10;
  let remainingChapters = [];
  let priorContext = [];

  async function advanceQueue() {
    const generation = state.readerGeneration;
    while (remainingChapters.length) {
      const ch = await getChapter(remainingChapters.shift());
      if (generation !== state.readerGeneration) return;
      if (!ch || ch.seriesId !== state.series.id) continue;
      showToast('กำลังแปล ' + ch.title + ' · เหลืออีก ' + remainingChapters.length + ' ตอน');
      const queuedDialogue=chapterNo(ch)==null && !ch.prevChapterUrl ? dialogueContext(state.pages.slice(-3)) : null;
      return openChapter(state.series, ch, { queuedDialogue, autoTranslateMissing: true, remaining: [...remainingChapters] });
    }
  }
  const pagePicker = installPagePicker({
    state, mode: modeSelect, position: readingPosition, jump: jumpToPage,
    step: stepViewportPage, stopScroll: stopAutoScroll,
    blocked: () => comfort.blocked() || [drawer, statusSheet, effectsSheet, settingsModal, edOverlay]
      .some(panel => panel?.classList.contains('open'))
  });

  function getVisiblePageIndex() {
    // During a mode change the select already has its new value, but the cards still have the old layout.
    if (pagesEl.classList.contains('mode-paged') || !stageEl) return state.currentPageIndex || 0;
    // Keep explicit jumps to short pages until the reader actually scrolls.
    if (stillAligned() || stageEl.scrollHeight <= stageEl.clientHeight + 24) {
      return state.currentPageIndex || 0;
    }
    alignment = null;
    const stageRect = stageEl.getBoundingClientRect();
    if (!stageRect.height) return state.currentPageIndex || 0;
    const focusY = stageRect.top + Math.min(stageRect.height * 0.35, 220);
    const cards = pagesEl.querySelectorAll('.reader-page-card');
    let bestIdx = state.currentPageIndex || 0;
    let bestDist = Infinity;
    for (const card of cards) {
      const r = card.getBoundingClientRect();
      if (r.bottom < stageRect.top || r.top > stageRect.bottom) continue;
      const idx = Number(card.dataset.pageIndex);
      if (Number.isNaN(idx)) continue;
      if (r.top <= focusY && r.bottom >= focusY) {
        bestIdx = idx;
        break;
      }
      const dist = Math.abs((r.top + r.bottom) / 2 - focusY);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    }
    if (stageEl.scrollTop + stageEl.clientHeight >= stageEl.scrollHeight - 24 && bestIdx < (state.currentPageIndex || 0)) {
      const activeCard = pagesEl?.querySelector(`.reader-page-card[data-page-index="${state.currentPageIndex}"]`);
      if (activeCard) {
        const ar = activeCard.getBoundingClientRect();
        if (ar.bottom > stageRect.top && ar.top < stageRect.bottom) {
          return state.currentPageIndex;
        }
      }
    }
    return bestIdx;
  }

  function needsTranslation(p) { return requiresPageTranslation(p); }

  function setDockButton(btn, label, active) {
    btn.querySelector('.rd-lbl').textContent = label;
    btn.classList.toggle('accent', active);
    btn.setAttribute('aria-pressed', String(active));
  }

  function syncRealtimeButton() {
    if (!btnRealtimeScan) return;
    const isWorking = Boolean(state.realtimeBusy || state.translatingSet.size > 0);
    const allDone = state.pages.length > 0 && !state.pages.some(needsTranslation);
    const active = state.realtimeScanActive;
    btnRealtimeScan.classList.toggle('done', active && !isWorking && allDone);
    const label = !active ? 'เลื่อนแปล' : isWorking ? 'กำลังแปล' : allDone ? 'แปลครบ' : 'รอเลื่อน';
    setDockButton(btnRealtimeScan, label, active);
  }

  function stopRealtimeScanWatchdog() {
    if (state.realtimeWatchdogId) {
      clearInterval(state.realtimeWatchdogId);
      state.realtimeWatchdogId = null;
    }
    if (realtimeResumeTimer) {
      clearTimeout(realtimeResumeTimer);
      realtimeResumeTimer = null;
    }
  }

  function startRealtimeScanWatchdog() {
    stopRealtimeScanWatchdog();
    const generation = state.readerGeneration;
    state.realtimeWatchdogId = setInterval(() => {
      if (!state.realtimeScanActive || generation !== state.readerGeneration || !overlay.classList.contains('open')) {
        stopRealtimeScanWatchdog();
        return;
      }
      repaintVisibleTranslatedPages();
      if (state.realtimeBusy || state.queueRunning || cloudBusy() || state.restarting) return;
      const cur = getVisiblePageIndex();
      const now = Date.now();
      const hasPending = state.pages.some(
        (p) => needsTranslation(p) && !state.translatingSet.has(p.id)
          && (state.realtimeRetryCounts.get(p.id) || 0) < 4
          && (state.realtimeRetryAfter.get(p.id) || 0) <= now
      );
      if (hasPending) {
        enqueueRealtimeWindow(cur);
        return;
      }
      if (state.realtimeRecoveryRound < 2) {
        const exhausted = state.pages.filter(
          (p) => needsTranslation(p) && !p.reviewEmpty && !state.translatingSet.has(p.id)
            && (state.realtimeRetryCounts.get(p.id) || 0) >= 4
        );
        const readyToRecover = exhausted.length > 0 && exhausted.every((p) => {
          const after = state.realtimeRetryAfter.get(p.id) || 0;
          return after <= now - 12000 || after === 0;
        });
        if (readyToRecover) {
          state.realtimeRecoveryRound += 1;
          for (const p of exhausted) {
            state.realtimeRetryCounts.delete(p.id);
            state.realtimeRetryAfter.delete(p.id);
          }
          resetImageHostRoutes();
          enqueueRealtimeWindow(cur);
        }
      }
    }, 2500);
  }

  async function enqueueRealtimeWindow(centerIdx) {
    if (!state.realtimeScanActive || state.realtimeBusy || state.queueRunning || cloudBusy() || state.restarting
        || !translationOnline() || Date.now()<state.realtimeBlockedUntil) {
      return;
    }
    const generation = state.readerGeneration;
    let translatedAny = false;
    state.realtimeBusy = true;
    syncRealtimeButton();
    updateSubtitle();
    try {
      while (!document.hidden && translationOnline() && state.realtimeScanActive && generation === state.readerGeneration && !state.queueRunning && !cloudBusy() && !state.restarting) {
        const cur = Math.max(0, Math.min(state.pages.length - 1, getVisiblePageIndex()));
        state.currentPageIndex = cur;
        const curPage = state.pages[cur];
        if (curPage && needsTranslation(curPage) && !curPage.reviewEmpty
            && ((state.realtimeRetryCounts.get(curPage.id) || 0) >= 4 || (state.realtimeRetryAfter.get(curPage.id) || 0) > Date.now())) {
          state.realtimeRetryCounts.delete(curPage.id);
          state.realtimeRetryAfter.delete(curPage.id);
        }
        const now = Date.now();
        const canTry = (i) => {
          const p = state.pages[i];
          return Boolean(
            needsTranslation(p) && !state.translatingSet.has(p.id)
            && (state.realtimeRetryCounts.get(p.id) || 0) < 4
            && (state.realtimeRetryAfter.get(p.id) || 0) <= now
          );
        };
        const indices = Array.from({ length: state.pages.length }, (_, i) => i);
        const nextIdx = nextReadingTarget(indices, cur, aheadCount(), canTry)
          ?? (economy() ? undefined : nextReadingTarget(indices, cur, state.pages.length, canTry, true));
        if (nextIdx === undefined) break;
        const targetPage = state.pages[nextIdx];
        const aheadIdx = nextReadingTarget(indices, cur, aheadCount(), i => i !== nextIdx && canTry(i))
          ?? (economy() ? undefined : nextReadingTarget(indices, cur, state.pages.length, i => i !== nextIdx && canTry(i), true));
        prefetchNextPages(nextIdx, economy() ? 1 : 4);
        try {
          const done = await translateSinglePage(nextIdx,false,state.realtimeRetryCounts.has(targetPage.id),aheadIdx ?? -1);
          if (done) {
            translatedAny=true;
            state.realtimeRetryCounts.delete(targetPage.id);
            state.realtimeRetryAfter.delete(targetPage.id);
          } else if (generation === state.readerGeneration && needsTranslation(targetPage)) {
            const tries = (state.realtimeRetryCounts.get(targetPage.id) || 0) + 1;
            state.realtimeRetryCounts.set(targetPage.id, tries);
            state.realtimeRetryAfter.set(targetPage.id, Date.now() + 2500 * tries);
          }
        } catch (err) {
          if (!translationOnline() || err?.code==='NETWORK_UNAVAILABLE') break;
          if (err?.status===429) {
            const waitMs = Math.min(30000, 1000 * (err.retryAfter || 10));
            state.realtimeBlockedUntil = Date.now() + waitMs;
            showToast('พักจังหวะสั้นๆ แล้วจะแปลต่ออัตโนมัติ', 3000);
            if (realtimeResumeTimer) clearTimeout(realtimeResumeTimer);
            realtimeResumeTimer = setTimeout(() => {
              realtimeResumeTimer = null;
              if (generation === state.readerGeneration && state.realtimeScanActive && !document.hidden) {
                enqueueRealtimeWindow(getVisiblePageIndex());
              }
            }, waitMs + 100);
            break;
          }
          if (err?.code === 'IMAGE_UNAVAILABLE') resetImageHostRoutes();
          const tries = (state.realtimeRetryCounts.get(targetPage.id) || 0) + 1;
          state.realtimeRetryCounts.set(targetPage.id, tries);
          state.realtimeRetryAfter.set(targetPage.id, Date.now() + 2500 * tries);
          await sleep(400);
        }
      }
      repaintVisibleTranslatedPages();
    } finally {
      if (generation === state.readerGeneration) {
        state.realtimeBusy = false;
        syncRealtimeButton();
        updateSubtitle();
        if (translatedAny && state.pages.length > 0 && !state.pages.some(needsTranslation)) {
          showToast(`✅ แปลครบทั้ง ${state.pages.length} หน้าแล้ว!`);
        }
      }
    }
  }

  function startEtaTicker(totalRemaining) {
    stopEtaTicker();
    state.queueStartedAt = Date.now();
    state.queueDoneThisRun = 0;
    state.queueTotalThisRun = totalRemaining;
    if (etaEl) {
      etaEl.style.display = 'inline-block';
      etaEl.textContent = '0:00';
      etaEl.title = 'เวลาที่ใช้';
    }
    state.etaTimerId = setInterval(updateEtaDisplay, 1000);
  }

  function updateEtaDisplay() {
    if (!etaEl || (!state.queueRunning && !state.restarting)) return;
    const elapsedSec = (Date.now() - state.queueStartedAt) / 1000;
    const remaining = Math.max(0, state.queueTotalThisRun - state.queueDoneThisRun);
    if (state.queueDoneThisRun === 0) {
      etaEl.textContent = formatClock(elapsedSec);
    } else {
      const avgSec = elapsedSec / state.queueDoneThisRun;
      const estLeft = avgSec * remaining;
      etaEl.title = `ใช้เวลาไปแล้ว ${formatClock(elapsedSec)}`;
      etaEl.textContent = `เหลือ ~${formatClock(estLeft)}`;
    }
  }

  function stopEtaTicker(doneText = '') {
    if (state.etaTimerId) {
      clearInterval(state.etaTimerId);
      state.etaTimerId = null;
    }
    if (!etaEl) return;
    if (doneText) {
      etaEl.style.display = 'inline-block';
      etaEl.textContent = doneText;
      etaEl.title = doneText;
      setTimeout(() => {
        if (!state.queueRunning && !state.restarting && etaEl) etaEl.style.display = 'none';
      }, 4500);
    } else {
      etaEl.style.display = 'none';
    }
  }

  // ─── MANGAX UI HELPERS (HOST, FAB, MASCOT, SHEETS, AUTO-SCROLL) ─────────

  function getChapterHost() {
    let host = 'Hanru';
    const raw = state.chapter?.sourceUrl || '';
    if (raw) {
      try {
        host = new URL(raw).hostname || host;
      } catch { /* ignore */ }
    }
    readerDomainText.textContent = host;
    readerSource.disabled = !/^https?:\/\//i.test(raw || '');
    if (effectsDomainLabel) effectsDomainLabel.textContent = host;
    return host;
  }

  function getActiveTone() {
    const raw = state.series?.tone || getSettings().tone || 'natural';
    return TONE_PRESETS[raw] && allowedTone(raw) ? raw : 'natural';
  }

  const styleControls = document.getElementById('styleOptions');
  const scope = document.getElementById('styleScope');
  const styleNames = {
    strength:'ความเข้มของแนว',
    blend:'แนวรอง (ผสมแนว)',
    scene:'การปรับตามฉาก',
    era:'ยุคภาษา',
    register:'คำแรง',
    relation:'คู่สนทนา',
    jpHonorific:'คำต่อท้ายชื่อญี่ปุ่น',
    jpNameOrder:'ลำดับชื่อญี่ปุ่น',
    cnRomanize:'การถอดชื่อจีน',
    krRomanize:'การถอดชื่อเกาหลี'
  };
  const styleKey = () => cloudStyle(state.series, getActiveTone());
  const cloudBusy = () => Boolean(submitting || pendingJob(state.chapter?.id));
  const styleLocked = () => cloudBusy() || state.restarting;
  for (const [key, values] of Object.entries(STYLE_OPTIONS)) {
    const label = document.createElement('label');
    label.textContent = styleNames[key];
    const select = document.createElement('select');
    select.className = 'select-input';
    select.dataset.setting = key;
    for (const [value,name] of Object.entries(values)) select.add(new Option(name,value));
    select.addEventListener('change', () => applyReaderTone(getActiveTone(), {...styleOptions(state.series?.style),[key]:select.value}));
    label.append(select);
    styleControls?.append(label);
  }

  function syncReaderStyleUi(tone = getActiveTone()) {
    const safe = TONE_PRESETS[tone] ? tone : 'natural';
    const preset = TONE_PRESETS[safe];
    const options = styleOptions(state.series?.style);
    for (const el of styleControls?.querySelectorAll('select') || []) el.value = options[el.dataset.setting];
    if (readerStyleChipLabel) {
      readerStyleChipLabel.textContent = preset.shortLabel || preset.label;
    }
    if (modalToneSelect) {
      modalToneSelect.value = safe;
    }
    if (modalToneSample) {
      modalToneSample.textContent = preset.desc + '\n' + `ตัวอย่าง: "${preset.sample}"`;
    }
    if (modalToneChips) {
      modalToneChips.innerHTML = '';
      for (const [key, item] of Object.entries(TONE_PRESETS)) {
        if (!allowedTone(key)) continue;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `modal-tone-chip${key === safe ? ' active' : ''}`;
        chip.dataset.tone = key;
        chip.setAttribute('role', 'radio');
        chip.setAttribute('aria-checked', String(key === safe));
        chip.textContent = item.shortLabel || item.label;
        chip.addEventListener('click', () => {
          applyReaderTone(key);
        });
        modalToneChips.appendChild(chip);
        if (key === safe) requestAnimationFrame(()=>{
          if (chip.isConnected) modalToneChips.scrollTop = chip.offsetTop - modalToneChips.offsetTop - 36;
        });
      }
    }
  }

  async function applyReaderTone(nextTone, style = state.series?.style) {
    if (styleLocked()) {
      syncReaderStyleUi();
      return showToast('รอให้งานแปลทั้งตอนหรือคลาวด์จบก่อนเปลี่ยนแนว');
    }
    const safe = TONE_PRESETS[nextTone] ? nextTone : 'natural';
    saveSettings({ tone: safe });
    if (state.series) {
      const changed = state.series = {...state.series, tone:safe, style};
      syncReaderStyleUi(safe);
      const saved = await saveSeries(changed);
      if (state.series !== changed) return;
      state.series = saved;
    }
    syncReaderStyleUi(safe);
    onSettingsChanged?.();
    const label = TONE_PRESETS[safe]?.label || safe;
    showToast(`เปลี่ยนแนวคำแปลเป็น ${label} แล้ว (กดแปลหน้านี้ใหม่เพื่อดูผลทันที)`);
  }

  const genreSuggestionBar = document.getElementById('genreSuggestionBar');
  const genreSuggestionText = document.getElementById('genreSuggestionText');
  const btnAcceptGenreSuggestion = document.getElementById('btnAcceptGenreSuggestion');
  const btnDismissGenreSuggestion = document.getElementById('btnDismissGenreSuggestion');
  let pendingGenreSuggestion = null;
  function showGenreSuggestion(picks) {
    if (!genreSuggestionBar || !genreSuggestionText || !picks?.length) return;
    const primary = picks[0];
    const secondary = picks[1] && STYLE_OPTIONS.blend?.[picks[1].tone] ? picks[1] : null;
    if (!TONE_PRESETS[primary.tone] || !allowedTone(primary.tone)) return;
    pendingGenreSuggestion = { tone: primary.tone, blend: secondary?.tone || 'auto' };
    const pLabel = TONE_PRESETS[primary.tone].shortLabel || TONE_PRESETS[primary.tone].label;
    const sLabel = secondary && TONE_PRESETS[secondary.tone] ? ' + แนวรอง ' + (TONE_PRESETS[secondary.tone].shortLabel || secondary.tone) : '';
    genreSuggestionText.textContent = `พบศัพท์แนว ${pLabel}${sLabel} — ใช้แนวนี้ไหม?`;
    genreSuggestionBar.style.display = 'flex';
  }
  btnAcceptGenreSuggestion?.addEventListener('click', async () => {
    if (!pendingGenreSuggestion || !state.series) return;
    const { tone, blend } = pendingGenreSuggestion;
    pendingGenreSuggestion = null;
    genreSuggestionBar.style.display = 'none';
    const nextStyle = { ...styleOptions(state.series.style), blend };
    state.series = { ...state.series, genreSuggested: true };
    await applyReaderTone(tone, nextStyle);
  });
  btnDismissGenreSuggestion?.addEventListener('click', async () => {
    pendingGenreSuggestion = null;
    genreSuggestionBar.style.display = 'none';
    if (state.series) {
      const saved = await saveSeries({ ...state.series, genreSuggested: true });
      state.series = saved;
    }
  });

  function syncSeamlessClass() {
    if (!pagesEl) return;
    const isPaged = (modeSelect?.value || 'webtoon') !== 'webtoon';
    const hideBars = Boolean(getSettings().hidePageBars && !isPaged);
    pagesEl.classList.toggle('seamless-pages', hideBars);
  }

  function stepViewportPage(dir = 1) {
    const mode = modeSelect?.value || 'webtoon';
    if (mode !== 'webtoon') {
      stepPage(dir);
      return true;
    }
    if (!stageEl) return false;
    const covered = overlay.classList.contains('chrome-hidden') ? 0 : bars[0].offsetHeight + bars[1].offsetHeight;
    const stepPx = Math.max(1, Math.round((stageEl.clientHeight - covered) * 0.86));
    const maxTop = Math.max(0, stageEl.scrollHeight - stageEl.clientHeight);
    const curTop = stageEl.scrollTop;
    if (dir > 0 && curTop >= maxTop - 4) return false;
    if (dir < 0 && curTop <= 2) return false;
    const target = Math.max(0, Math.min(maxTop, curTop + dir * stepPx));
    stageEl.scrollTo({ top: target, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    return true;
  }

  function clearAutoScrollLoops() {
    if (state.autoScrollTimerId) {
      clearInterval(state.autoScrollTimerId);
      state.autoScrollTimerId = null;
    }
    if (state.autoScrollRafId) {
      cancelAnimationFrame(state.autoScrollRafId);
      state.autoScrollRafId = null;
    }
  }

  function syncAutoScrollUi() {
    const s = getSettings();
    const scrollMode = s.autoScrollMode === 'smooth' ? 'smooth' : 'step';
    const speed = Math.max(2, Math.min(12, Number(s.autoScrollSpeed) || 4));
    if (autoScrollPill) {
      autoScrollPill.style.display = state.autoScrollActive ? 'flex' : 'none';
    }
    if (btnAutoScrollPause) {
      btnAutoScrollPause.textContent = state.autoScrollPaused ? '▶' : '⏸';
    }
    if (autoScrollPillLabel) {
      autoScrollPillLabel.textContent = scrollMode === 'smooth'
        ? `ไหลต่อเนื่อง (ระดับ ${speed})`
        : `เลื่อนทีละหน้า (${speed} วิ)`;
    }
    if (btnReaderAutoScroll) {
      setDockButton(
        btnReaderAutoScroll,
        state.autoScrollActive ? 'หยุดเลื่อน' : (scrollMode === 'smooth' ? 'ไหลต่อ' : 'เลื่อนหน้า'),
        state.autoScrollActive
      );
    }
    if (effAutoScrollToggle) effAutoScrollToggle.checked = state.autoScrollActive;
    if (btnScrollModeStep) btnScrollModeStep.classList.toggle('active', scrollMode !== 'smooth');
    if (btnScrollModeSmooth) btnScrollModeSmooth.classList.toggle('active', scrollMode === 'smooth');
    if (effAutoScrollSpeedRange) effAutoScrollSpeedRange.value = String(speed);
    if (effAutoScrollSpeedHint) {
      effAutoScrollSpeedHint.textContent = scrollMode === 'smooth' ? 'ความเร็วไหล' : 'หน่วงต่อหน้า';
    }
    if (effAutoScrollSpeedLabel) {
      effAutoScrollSpeedLabel.textContent = scrollMode === 'smooth' ? `ระดับ ${speed}` : `${speed} วิ`;
    }
  }

  function stopAutoScroll() {
    clearAutoScrollLoops();
    state.autoScrollActive = false;
    state.autoScrollPaused = false;
    state.autoScrollPauseUntil = 0;
    syncAutoScrollUi();
  }

  function startAutoScroll() {
    clearAutoScrollLoops();
    const s = getSettings();
    const scrollMode = s.autoScrollMode === 'smooth' ? 'smooth' : 'step';
    const speed = Math.max(2, Math.min(12, Number(s.autoScrollSpeed) || 4));
    const gen = state.readerGeneration;
    state.autoScrollActive = true;
    state.autoScrollPaused = false;
    state.autoScrollPauseUntil = 0;
    syncAutoScrollUi();

    if (scrollMode === 'step') {
      const intervalMs = speed * 1000;
      state.autoScrollTimerId = setInterval(() => {
        if (gen !== state.readerGeneration || !state.autoScrollActive || !overlay.classList.contains('open')) {
          stopAutoScroll();
          return;
        }
        if (comfort.blocked() || state.autoScrollPaused || Date.now() < state.autoScrollPauseUntil) return;
        if (!stepViewportPage(1)) {
          if(comfort.flow.reachedEnd()){stopAutoScroll();return;}
          stopAutoScroll();
          showToast('เลื่อนถึงท้ายตอนแล้ว!');
        }
      }, intervalMs);
    } else {
      let accum = 0, endSince = 0;
      state.autoScrollLastTs = performance.now();
      const tick = (now) => {
        if (gen !== state.readerGeneration || !state.autoScrollActive || !overlay.classList.contains('open')) {
          stopAutoScroll();
          return;
        }
        const dt = Math.min(0.1, Math.max(0, (now - state.autoScrollLastTs) / 1000));
        state.autoScrollLastTs = now;
        if (!comfort.blocked() && !state.autoScrollPaused && Date.now() >= state.autoScrollPauseUntil && stageEl) {
          const pxPerSec = (36 + speed * 18)*comfort.pace();
          const maxTop = Math.max(0, stageEl.scrollHeight - stageEl.clientHeight);
          if (stageEl.scrollTop >= maxTop - 2) {
            if (modeSelect.value !== 'webtoon') {
              const canvas = document.getElementById('readerCanvas_' + state.currentPageIndex);
              if (canvas?.dataset.painted === '1') endSince ||= now;
              if (!endSince || now - endSince < 4000 / comfort.pace()) {
                state.autoScrollRafId = requestAnimationFrame(tick);
                return;
              }
              if (state.currentPageIndex + 1 < state.pages.length) {
                endSince = 0;
                stepPage(1);
                state.autoScrollRafId = requestAnimationFrame(tick);
                return;
              }
            }
            if (!comfort.flow.reachedEnd()) showToast('เลื่อนถึงท้ายตอนแล้ว!');
            stopAutoScroll();
            return;
          }
          endSince = 0;
          accum += pxPerSec * dt;
          const stepPx = Math.floor(accum);
          if (stepPx >= 1) {
            stageEl.scrollTop = Math.min(maxTop, stageEl.scrollTop + stepPx);
            accum -= stepPx;
          }
        }
        state.autoScrollRafId = requestAnimationFrame(tick);
      };
      state.autoScrollRafId = requestAnimationFrame(tick);
    }
  }

  function toggleAutoScroll() {
    if (state.autoScrollActive) stopAutoScroll();
    else startAutoScroll();
  }

  function syncEffectsFromSettings() {
    const s = getSettings();
    if (effHideBarsToggle) effHideBarsToggle.checked = Boolean(s.hidePageBars);
    if (effTapScrollToggle) effTapScrollToggle.checked = Boolean(s.tapToScroll);
    if (effEraseWatermarksToggle) effEraseWatermarksToggle.checked = s.eraseWatermarks !== false;
    syncSeamlessClass();
    syncAutoScrollUi();
  }

  function openEffectsSheet() {
    document.getElementById('toast')?.classList.remove('show');
    drawer?.classList.remove('open');
    closeSettingsModal();
    closeStatusSheet();
    syncEffectsFromSettings();
    getChapterHost();
    if (effectsSheet) {
      effectsSheet.classList.add('open');
      effectsSheet.setAttribute('aria-hidden', 'false');
    }
  }

  function closeEffectsSheet() {
    if (!effectsSheet) return;
    effectsSheet.classList.remove('open');
    effectsSheet.setAttribute('aria-hidden', 'true');
  }

  const FONT_LABELS = {
    mali: 'Mali',
    kanit: 'Kanit',
    chakrapetch: 'Chakra Petch',
    sriracha: 'Sriracha',
    itim: 'Itim'
  };

  const THEME_LABELS = {
    dark: 'สตูดิโอราตรี (Ink)',
    oled: 'มืดสนิท (OLED)',
    paper: 'กระดาษวาชิ (Paper)'
  };

  async function syncModalFromSettings() {
    const s = getSettings();
    if (modalLangFromSelect) modalLangFromSelect.value = state.series?.sourceLang || s.sourceLang || 'auto';
    if (modalEngineSelect) {
      if (s.ocrEngine === 'tesseract') modalEngineSelect.value = 'tesseract';
      else modalEngineSelect.value = 'paddle';
    }
    syncReaderStyleUi();
    if (modalGenderSelect) modalGenderSelect.value = state.series?.speakerGender || s.speakerGender || 'auto';
    if (modalThemeLabel) modalThemeLabel.textContent = THEME_LABELS[s.theme] || 'สตูดิโอราตรี (Ink)';
    const ff = fontSelect.value || s.fontFamily || 'mali';
    const fz = Number(s.fontSize) || 16;
    if (modalFontSelect) modalFontSelect.value = ff;
    if (modalFontSizeRange) modalFontSizeRange.value = String(fz);
    if (modalFontMeta) modalFontMeta.textContent = `${fz} · ${FONT_LABELS[ff] || ff}`;
    const hideBars = Boolean(s.hidePageBars);
    if (modalHideBarsToggle) modalHideBarsToggle.checked = hideBars;
    if (modalHideBarsSub) {
      modalHideBarsSub.textContent = hideBars
        ? 'เปิดใช้งาน — อ่านต่อเนื่อง'
        : 'ปิดอยู่ — แสดงแถบคั่นหน้าทุกหน้า';
    }
    if (modalHistoryMeta) {
      modalHistoryMeta.textContent = 'ลบประวัติ URL และคำค้นหา โดยเก็บแท็บปัจจุบันและคลังไว้';
    }
    try {
      const gl = await getGlossary(state.series?.id);
      if (modalGlossaryMeta) {
        modalGlossaryMeta.textContent = gl.length ? `มีคำศัพท์เฉพาะ ${gl.length} คำ` : 'ยังไม่มีคำในคลัง';
      }
    } catch { /* ignore */ }
    try {
      const txCount = await getCachedTranslationCount();
      if (modalTxCacheCount) {
        modalTxCacheCount.textContent = `${txCount} คำแปลที่เก็บไว้ — อ่านซ้ำแล้วไม่ต้องส่งแปลใหม่`;
      }
    } catch { /* ignore */ }
  }

  function openSettingsModal() {
    document.getElementById('toast')?.classList.remove('show');
    if (scope) {
      scope.value = 'page';
      scope.dispatchEvent(new Event('change'));
    }
    drawer?.classList.remove('open');
    closeEffectsSheet();
    closeStatusSheet();
    syncModalFromSettings();
    if (settingsModal) {
      settingsModal.classList.add('open');
      settingsModal.setAttribute('aria-hidden', 'false');
    }
  }

  function closeSettingsModal() {
    if (!settingsModal) return;
    settingsModal.classList.remove('open');
    settingsModal.setAttribute('aria-hidden', 'true');
  }

  async function selectChapter(url) {
    if (state.queueRunning || state.restarting) return showToast('พักการแปลก่อนเปลี่ยนตอน');
    const generation = state.readerGeneration;
    readerMore.open = false;
    stopAutoScroll();
    const opened = await onOpenNextUrl?.(url, state.series.id);
    if (!opened && generation === state.readerGeneration) showToast('เปิดตอนนี้ไม่ได้ ลองตรวจเลขตอนหรือเปิดเว็บต้นฉบับ');
  }

  function jumpToPage(idx, offset = 0) {
    if (!state.pages.length) return;
    const target = Math.max(0, Math.min(state.pages.length - 1, Math.trunc(Number(idx) || 0)));
    state.currentPageIndex = target;
    state.chapter.pageOffset = offset;
    if (modeSelect.value !== 'webtoon') renderReaderView();
    alignPage(offset);
    if (modeSelect.value === 'webtoon') {
      updateSubtitle();
      repaintVisibleTranslatedPages();
    }
    prefetchNextPages(Math.max(-1, target - 1), economy() ? 1 : 4);
    if (state.realtimeScanActive) enqueueRealtimeWindow(target);
    saveReadingProgress().catch(() => {});
  }

  // Prefer failed or partial pages, then pages waiting for their first pass.
  // Wrap at the end and only return the current page if it is the last one left.
  function nextMissing(items) {
    const current = getVisiblePageIndex();
    const ordered = [...items.slice(current + 1), ...items.slice(0, current + 1)]
      .filter(item => !item.translated && item.status !== 'translating');
    return ordered.find(item => item.index !== current && ['error', 'draft'].includes(item.status))
      || ordered[0];
  }

  function renderReaderStatusSheet() {
    if (!statusSheet) return;
    const info = summarizeChapterPages(state.pages, {
      translatingIds: state.translatingSet,
      activeIndex: state.activeTranslatingPageIndex,
      errorMap: state.pageErrors
    });
    const isBusy = Boolean(state.queueRunning || state.restarting || state.realtimeBusy || state.translatingSet.size > 0 || cloudBusy());

    if (statusChapterLabel) {
      statusChapterLabel.textContent = `${state.series?.title || ''} • ${state.chapter?.title || ''}`.trim();
    }
    if (statusBanner) {
      statusBanner.classList.toggle('is-complete', !isBusy && info.isComplete);
      statusBanner.classList.toggle('is-busy', isBusy);
      statusBanner.classList.toggle('is-partial', !isBusy && !info.isComplete && info.total > 0);
    }
    if (statusBarFill) {
      statusBarFill.style.width = `${info.pct}%`;
    }
    if (statusVerdictText && statusVerdictSub) {
      if (info.total === 0) {
        statusVerdictText.textContent = '📄 ยังไม่มีหน้าในตอนนี้';
        statusVerdictSub.textContent = 'ไม่พบภาพในตอนนี้';
      } else if (isBusy) {
        statusVerdictText.textContent = `⏳ กำลังแปลอยู่ (${info.translatedCount}/${info.total} หน้า • ${info.pct}%)`;
        const stageText = state.activeTranslatingStage ? ` • ${state.activeTranslatingStage}` : '';
        statusVerdictSub.textContent = info.activePageNumber
          ? `กำลังแปลหน้า ${info.activePageNumber}/${info.total}${stageText}`
          : (formatMissingPagesTh(info.missingPageNumbers, 6) || 'กำลังดำเนินการ...');
      } else if (info.isComplete) {
        statusVerdictText.textContent = '✅ แปลเสร็จครบทุกหน้าแล้ว!';
        const blankCount = info.items.filter(item => item.isEmptyChecked).length;
        statusVerdictSub.textContent = `แปลครบ ${info.total}/${info.total} หน้า (100%)` +
          (blankCount ? ` · รวมหน้าที่ไม่มีบทพูด ${blankCount} หน้า` : '');
      } else if (info.translatedCount > 0) {
        statusVerdictText.textContent = `⚠️ ยังแปลไม่ครบ (เสร็จ ${info.translatedCount}/${info.total} หน้า • ${info.pct}%)`;
        statusVerdictSub.textContent = `${formatMissingPagesTh(info.missingPageNumbers, 6)} — กดปุ่มด้านล่างเพื่อแปลเฉพาะหน้าที่เหลือ`;
      } else {
        statusVerdictText.textContent = `📄 ตอนนี้ยังไม่ได้แปล (0/${info.total} หน้า)`;
        statusVerdictSub.textContent = 'กดปุ่มด้านล่างเพื่อแปลทั้งตอนอัตโนมัติ';
      }
    }

    const emptyCount = state.pages.filter(p => !p.translated && p.reviewEmpty && !p.translationDraft).length;
    if (!isBusy && emptyCount && statusVerdictSub) {
      statusVerdictSub.textContent = formatMissingPagesTh(info.missingPageNumbers, 6) +
        ` · อ่านไม่พบข้อความ ${emptyCount} หน้า ลองสแกนละเอียด หรือแตะ “ลากกรอบแปล” ในหน้าที่มีบทพูด`;
    }
    const target = nextMissing(info.items);
    btnNextMissing.hidden = !target;
    if (target) {
      const label = target.status === 'pending' ? 'รอแปล' : 'แปลไม่ครบ';
      btnNextMissing.textContent = `ไปหน้า ${target.pageNumber} · ${label}`;
    }
    const waitingRetry = !state.queueRunning && !state.restarting && queueTicket?.reason === 'retry';
    document.getElementById('btnStatusPauseRetry').hidden = !waitingRetry;
    if (btnStatusTranslateMissing) {
      if (emptyCount && !state.queueRunning && !state.restarting && !['quota', 'offline'].includes(queueTicket?.reason)) {
        btnStatusTranslateMissing.style.display = '';
        btnStatusTranslateMissing.textContent = `สแกนละเอียดและแปลต่อ (${info.remainingCount} หน้า)`;
      } else if (waitingRetry) {
        btnStatusTranslateMissing.style.display = '';
        btnStatusTranslateMissing.textContent = `แปลต่อจากหน้า ${info.missingPageNumbers[0]} ตอนนี้`;
      } else if (state.queueRunning || state.restarting || ['quota', 'offline', 'retry'].includes(queueTicket?.reason)) {
        btnStatusTranslateMissing.style.display = '';
        btnStatusTranslateMissing.textContent = 'หยุดแปลชั่วคราว';
      } else if (info.isComplete || info.total === 0) {
        btnStatusTranslateMissing.style.display = 'none';
      } else {
        btnStatusTranslateMissing.style.display = '';
        btnStatusTranslateMissing.textContent = info.translatedCount > 0
          ? `⚡ แปลหน้าที่เหลือ (${info.remainingCount} หน้า)`
          : 'แปลทั้งตอน';
      }
    }

    const round = document.getElementById('translationRound');
    const latest = state.pages.reduce((t,p)=>Math.max(t,p.translationRunAt || 0),0);
    round.hidden = !latest;
    if (latest) {
      const when = new Date(latest).toLocaleString('th-TH',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'});
      const completed = state.pages.filter(p=>p.translationRunAt===latest && !needsTranslation(p)).length;
      round.textContent = 'เริ่มรอบใหม่ '+when+' · เสร็จ '+completed+'/'+info.total+' หน้า';
    }
    const stored = state.pages.filter(p => p.imageBlob?.size > 0).length;
    const missing = state.pages.length - stored;
    document.getElementById('offlineImageStatus').textContent = info.isComplete && !missing
      ? `อ่านฉบับแปลออฟไลน์ได้ · เก็บภาพครบ ${stored} หน้า`
      : `เก็บภาพลงเครื่องแล้ว ${stored}/${info.total} หน้า`;
    showImageRecovery();
    pinButton.hidden = !missing;
    pinButton.disabled = pinningGeneration === state.readerGeneration || repairGeneration === state.readerGeneration;
    pinButton.textContent = pinButton.disabled ? 'กำลังบันทึกภาพ…' : `เก็บภาพที่เหลือ ${missing} หน้า`;
    if (!statusPageGrid) return;
    const report = chapterReport(state.pages,scopedSeries(state.series,state.chapter));
    const unavailable = state.pages.filter(p=>p.reviewUnavailable).length;
    const affected = report.numbers.slice(0,8).join(', ') + (report.numbers.length>8 ? '…' : '');
    document.getElementById('qualityReport').textContent =
      'รายงานการแปล · ค้าง ' + report.pending + ' หน้า · ' +
      (report.count ? 'ควรตรวจ ' + report.count + ' กล่อง ในหน้า ' + affected : 'ยังไม่พบจุดเสี่ยงในคำแปล') +
      ' · ประเมินจาก OCR และกฎภาษา · ' + qualityCounts(state.pages) +
      (unavailable ? ' · ตรวจซ้ำไม่ครบ ' + unavailable + ' หน้า เก็บคำแปลรอบแรกไว้แล้ว' : '');
    statusPageGrid.innerHTML = '';
    for (const item of info.items) {
      const tile = document.createElement('div');
      tile.className = `status-page-tile is-${item.status}${item.index === state.currentPageIndex ? ' is-current' : ''}`;
      const candidate = state.pages[item.index];
      if (item.errorMessage) tile.title = item.errorMessage;

      const head = document.createElement('div');
      head.className = 'status-tile-num';
      head.textContent = `หน้า ${item.pageNumber}`;
      tile.appendChild(head);

      const lbl = document.createElement('div');
      lbl.className = 'status-tile-lbl';
      if (item.status === 'translating') lbl.textContent = '⏳ กำลังแปล';
      else if (!item.translated && candidate.reviewEmpty && !candidate.translationDraft) lbl.textContent = 'ไม่พบข้อความ';
      else if (item.translated && state.pages[item.index].bubbles.some(b=>b.confidence<.72)) lbl.textContent='⚠ OCR ไม่ชัด';
      else if (item.status === 'done') lbl.textContent = item.isEmptyChecked ? '✅ ไม่มีบทพูด' : `✅ ${item.bubbleCount} บับเบิล`;
      else if (item.status === 'draft') lbl.textContent = `⚠️ เหลือ ${item.draftMissing} กล่อง`;
      else if (item.status === 'error') lbl.textContent = '⚠️ ' + item.errorMessage.slice(0, 80);
      else lbl.textContent = '📄 รอแปล';
      if (latest && item.translated) {
        const inRound = candidate.translationRunAt === latest;
        lbl.textContent = (inRound ? 'รอบใหม่' : 'คนละรอบ') + ' · ' + lbl.textContent;
      }
      tile.appendChild(lbl);
      const flagged = report.flagged[item.index];
      if (flagged.length) {
        const check = document.createElement('button');
        check.className = 'mini-btn';
        check.textContent = `ตรวจความหมาย ${flagged.length} จุด`;
        check.onclick = e => {
          e.stopPropagation();
          closeStatusSheet();
          openBubbleEditor(item.index, flagged[0].id);
        };
        tile.appendChild(check);
      }

      tile.addEventListener('click', () => {
        closeStatusSheet();
        jumpToPage(item.index);
      });

      if (item.status !== 'translating') {
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'status-tile-retry';
        retryBtn.textContent = item.draftMissing ? 'แปลกล่องที่เหลือ' : item.translated ? 'แปลหน้านี้ใหม่' : candidate.reviewEmpty ? 'สแกนละเอียด' : '⚡ แปลหน้านี้';
        retryBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.queueRunning || state.restarting || cloudBusy()) return;
          translateSinglePage(item.index, item.translated)
            .catch((err) => showToast(String(err?.message || err), 3500))
            .finally(() => {
              if (statusSheet?.classList.contains('open')) renderReaderStatusSheet();
            });
          renderReaderStatusSheet();
        });
        tile.appendChild(retryBtn);
      }

      if (!isBusy && !candidate.translated && (candidate.reviewEmpty || item.status === 'error' || item.draftMissing)) {
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'status-tile-retry';
        edit.textContent = item.draftMissing ? 'แก้กล่องที่เหลือ' : 'ลากกรอบแปล';
        edit.onclick = async e => {
          e.stopPropagation();
          closeStatusSheet();
          try {
            await openBubbleEditor(item.index, candidate.translationDraft?.missing?.[0]?.id);
          } catch (err) {
            return showToast(err.message || 'เปิดภาพไม่สำเร็จ');
          }
          if (!item.draftMissing && edOverlay.classList.contains('open') && state.pages[state.editingPageIndex] === candidate) {
            document.getElementById('btnEdRegionScan').click();
          }
        };
        tile.append(edit);
      }
      if (!item.translated && candidate.reviewEmpty && !candidate.translationDraft && !candidate.bubbles?.length && !isBusy) {
        const verify = document.createElement('button');
        verify.className='status-tile-retry';
        verify.textContent='ยืนยันไม่มีบทพูด';
        verify.onclick=async e=>{
          e.stopPropagation();
          if (!confirm('ตรวจหน้า '+item.pageNumber+' แล้ว ไม่มีบทพูดใช่ไหม?')) return;
          const generation=state.readerGeneration;
          verify.disabled=true;
          const updated={...candidate,reviewEmpty:false,translated:true,engineUsed:'manual',ocrVersion:CURRENT_OCR_VERSION};
          try { await savePage(updated); }
          catch (err) { verify.disabled=false; return showToast(err.message); }
          if (generation!==state.readerGeneration) return;
          Object.assign(candidate,updated);
          const label=document.getElementById('pgStatus_'+item.index);
          if(label) label.textContent='✅ ยืนยันแล้ว (ไม่มีบทพูด)';
          state.pageErrors.delete(candidate.id);
          await saveReadingProgress();
          if (generation!==state.readerGeneration) return;
          updateSubtitle();
          onLibraryChanged?.();
          renderReaderStatusSheet();
          if (!state.pages.some(needsTranslation)) {
            rememberQueue(null);
            await advanceQueue();
          }
        };
        tile.append(verify);
      }
      statusPageGrid.appendChild(tile);
    }
  }

  const recovery = document.getElementById('imageRecovery');
  const recoveryText = document.getElementById('imageRecoveryText');
  const refreshLinks = document.getElementById('refreshImageLinks');
  const attachFiles = document.getElementById('attachChapterImages');
  const imageInput = document.getElementById('chapterImages');
  let repairGeneration = null;
  let pickerGeneration = null;
  const canRepair = page => page.imageUrl && !page.imageBlob &&
    !page.translated && !page.translationDraft && !page.bubbles?.length;

  function showImageRecovery() {
    const failures = state.pages.filter(p => p._imageFailed && !p._runtimeBlob && canRepair(p));
    recovery.hidden = !failures.length;
    if (recovery.hidden) return;
    const busy = repairGeneration === state.readerGeneration;
    refreshLinks.hidden = state.chapter.streamMode || !/^https?:\/\//i.test(state.chapter.sourceUrl || '');
    refreshLinks.disabled = attachFiles.disabled = busy || cloudBusy() || pinningGeneration === state.readerGeneration;
    if (!busy) recoveryText.textContent = 'โหลดภาพเพื่อแปลไม่ได้ ' + failures.length + ' หน้า · ' +
      (refreshLinks.hidden ? '' : 'ลองดึงลิงก์ใหม่ หรือ') +
      'เลือกภาพทั้งตอน ' + state.pages.length + ' หน้า เรียงตามชื่อไฟล์ ระบบจะเติมเฉพาะหน้าที่ขาดแล้วแปลต่อ';
  }

  async function repairImages(files) {
    const {readerGeneration:generation, chapter, series, pages} = state;
    const current = () => generation === state.readerGeneration;
    if (repairGeneration === generation || pinningGeneration === generation || cloudBusy()) return;
    if (queueTicket?.reason === 'quota' && queueTicket.until > Date.now())
      return showToast('รอให้ครบเวลาที่บริการกำหนดก่อนลองอีกครั้ง');
    repairGeneration = generation;
    clearTimeout(retryTimer);
    queueStartRequested = false;
    state.realtimeScanActive = false;
    stopRealtimeScanWatchdog();
    state.cancelQueue = true;
    state.queueGeneration++;
    state.queueRunning = false;
    state.restarting = false;
    cancelPageRequests();
    stopEtaTicker();
    rememberQueue('paused');
    renderReaderStatusSheet();
    try {
      const total = pages.length;
      if (pages.some((p,i) => p.index !== i) || chapter.pageCount !== total)
        throw Error('เลขหน้าในคลังไม่ต่อกัน กรุณานำเข้าเป็นตอนใหม่');
      let images;
      if (files) {
        const {readBookImages} = await import('./books.js');
        images = await readBookImages(files, (i,n) => {
          if (!current()) throw Error('เปลี่ยนตอนแล้ว');
          recoveryText.textContent = 'กำลังตรวจภาพ ' + i + '/' + n;
        });
      } else {
        recoveryText.textContent = 'กำลังดึงรายการภาพจากเว็บต้นฉบับ…';
        const fresh = await fetchMangaFromUrl(chapter.sourceUrl, getSettings().workerUrl);
        images = fresh.images;
      }
      if (!current()) return;
      if (images.length !== total) throw Error('พบ ' + images.length + ' หน้า ต้องมี ' + total + ' หน้า จึงยังไม่ได้เปลี่ยนภาพ');
      if (!files) {
        // Only refresh unique page paths at their original positions. CDN
        // hosts and signed query parameters can change between visits.
        const paths = images.map(url => new URL(url).pathname);
        if (new Set(paths).size !== total || pages.some((p,i) => !p.imageUrl || new URL(p.imageUrl).pathname !== paths[i]))
          throw Error('ลำดับหรือลิงก์ภาพเปลี่ยนไป กรุณาเลือกไฟล์ภาพทั้งตอนเพื่อป้องกันหน้าสลับ');
      }
      const changes = pages.filter(canRepair).map(p => ({
        id:p.id, index:p.index, originalUrl:p.imageUrl,
        ...(p._runtimeBlob ? {imageBlob:p._runtimeBlob} : files ? {imageBlob:images[p.index]} : {imageUrl:images[p.index]})
      }));
      if (!changes.length) throw Error('ไม่มีหน้าที่ต้องเติมภาพแล้ว');
      if (files && !confirm('ใช้ภาพเรียงตามชื่อไฟล์สำหรับ ' + changes.length + ' หน้าที่ขาดในตอนนี้ แล้วแปลต่อหรือไม่?')) return;
      if (!files && changes.every(c => c.imageBlob || c.imageUrl === c.originalUrl))
        throw Error('เว็บส่งลิงก์เดิมกลับมา ลองเลือกภาพทั้งตอนจากเครื่อง');
      if (!current() || state.queueRunning || state.translatingSet.size || cloudBusy())
        throw Error('กำลังประมวลผลหน้าอื่น โปรดลองอีกครั้ง');
      await repairChapterImages(chapter.id, changes);
      if (!current()) return;
      resetImageHostRoutes();
      await openChapter(series, chapter, {startPageIndex:getVisiblePageIndex(), autoTranslateMissing:true,
        remaining:[...remainingChapters], sourceTabId:state.sourceTabId, hasJsNextControl:state.hasJsNextControl});
    } catch (err) {
      if (current()) showToast(err.name === 'QuotaExceededError' ? 'พื้นที่ไม่พอสำหรับเก็บภาพ' : err.message, 5500);
    } finally {
      if (repairGeneration === generation) repairGeneration = null;
      if (current()) updateSubtitle();
    }
  }

  refreshLinks.onclick = () => repairImages(null);
  attachFiles.onclick = () => {
    pickerGeneration = state.readerGeneration;
    imageInput.value = '';
    imageInput.click();
  };
  imageInput.onchange = () => {
    if (imageInput.files.length && pickerGeneration === state.readerGeneration) repairImages([...imageInput.files]);
    imageInput.value = '';
  };

  const pinButton = document.getElementById('btnPinChapter');
  pinButton.addEventListener('click', pinChapter);
  async function pinChapter() {
    const generation = state.readerGeneration;
    if (pinningGeneration === generation) return;
    pinningGeneration = generation;
    renderReaderStatusSheet();
    const failed = [];
    try {
      let budget=await downloadBudget(Infinity);
      for (const page of state.pages) {
        if (generation !== state.readerGeneration) return;
        if (page.imageBlob?.size) continue;
        let blob;
        try {
          blob = page._runtimeBlob || (await fetchReaderImage(page.imageUrl, page.referer, getSettings().workerUrl, loadImageElement)).blob;
        } catch (error) {
          if (generation !== state.readerGeneration) return;
          if (error.code !== 'IMAGE_UNAVAILABLE') throw error;
          page._imageFailed = true;
          failed.push(page.index + 1);
          renderReaderStatusSheet();
          continue;
        }
        if (generation !== state.readerGeneration) return;
        if (blob.size>budget) throw new DOMException('พื้นที่ไม่พอ','QuotaExceededError');
        budget-=blob.size;
        await pinPageImage(page.id, blob);
        page.imageBlob = blob;
        if (generation === state.readerGeneration) renderReaderStatusSheet();
      }
      if (failed.length && generation === state.readerGeneration)
        showToast('เก็บภาพไม่ครบ · ' + formatMissingPagesTh(failed, 6), 4500);
    } catch (err) {
      showToast(err.name === 'QuotaExceededError' ? 'พื้นที่ไม่พอสำหรับภาพที่เหลือ' : 'เก็บภาพไม่ครบ กดเก็บภาพที่เหลือเพื่อลองใหม่');
    } finally {
      if (pinningGeneration === generation) pinningGeneration = null;
      if (generation === state.readerGeneration) renderReaderStatusSheet();
    }
  }

  function openStatusSheet() {
    document.getElementById('toast')?.classList.remove('show');
    refreshRecap();
    drawer?.classList.remove('open');
    closeEffectsSheet();
    closeSettingsModal();
    renderReaderStatusSheet();
    if (statusSheet) {
      statusSheet.classList.add('open');
      statusSheet.setAttribute('aria-hidden', 'false');
    }
  }

  function closeStatusSheet() {
    if (!statusSheet) return;
    statusSheet.classList.remove('open');
    statusSheet.setAttribute('aria-hidden', 'true');
  }

  // Keep layout for the entire strip, but allocate pixels only for the
  // viewport and its nearest neighbours. No separate downscaled OCR preview.
  const stripWindows = new Map();
  let stripFrame = 0;
  function scheduleStripRefresh() {
    if (!stripWindows.size || stripFrame) return;
    stripFrame = requestAnimationFrame(() => {
      stripFrame = 0;
      for (const [card, refresh] of stripWindows) {
        if (card.isConnected) refresh();
        else stripWindows.delete(card);
      }
    });
  }
  stageEl.addEventListener('scroll',scheduleStripRefresh,{passive:true});
  window.addEventListener('resize',scheduleStripRefresh);
  function stripWindow(canvas, tiles, renderW, paint) {
    return () => {
      const viewport = stageEl.getBoundingClientRect();
      const bounds = canvas.getBoundingClientRect();
      const ratio = bounds.width / renderW || 1;
      const top = (viewport.top - bounds.top) / ratio;
      const bottom = (viewport.bottom - bounds.top) / ratio;
      const distance = t => Math.max(0,top-t.tileTop-t.dh,t.tileTop-bottom);
      const nearest = tiles.slice().sort((a,b)=>distance(a)-distance(b));
      const wanted = new Set();
      let pixels = 0;
      for (const tile of nearest) {
        const cost = renderW * tile.dh;
        // Never discard a visible row, including at a panel boundary.
        if (distance(tile)>0 && pixels+cost>MAX_CANVAS_PIXELS) break;
        wanted.add(tile);
        pixels += cost;
      }
      for (const tile of tiles) {
        if (tile.target.width && !wanted.has(tile)) tile.target.width = tile.target.height = 0;
      }
      for (const tile of wanted) if (!tile.target.width) paint(tile);
    };
  }

  function clearCanvasTiles(card) {
    if (!card) return;
    stripWindows.delete(card);
    card.classList.remove('ease-cropped');
    const primary = card.querySelector('.reader-canvas:not(.reader-canvas-tile)');
    if (primary) {
      primary.style.width = '';
      primary.style.margin = '';
    }
    card.querySelectorAll('.reader-canvas-tile').forEach((tile) => {
      tile.width = 0;
      tile.height = 0;
      tile.remove();
    });
  }

  function repaintAllPaintedCanvases() {
    if (!pagesEl) return;
    pagesEl.querySelectorAll('.reader-page-card').forEach((card) => {
      const idx = Number(card.dataset.pageIndex);
      const canvas = card.querySelector('canvas');
      if (canvas && canvas.dataset.painted === '1' && state.pages[idx]) {
        paintPageCanvas(canvas, state.pages[idx], null, true);
      }
    });
  }

  let fontRepaintTimer = null;
  const scheduleFontRepaint = () => {
    if (!overlay?.classList.contains('open')) return;
    clearTimeout(fontRepaintTimer);
    fontRepaintTimer = setTimeout(() => {
      if (overlay?.classList.contains('open')) repaintAllPaintedCanvases();
    }, 80);
  };
  if (typeof document !== 'undefined' && document.fonts) {
    document.fonts.ready?.then(scheduleFontRepaint).catch(() => {});
    document.fonts.addEventListener?.('loadingdone', scheduleFontRepaint);
  }

  // ─── OPEN / CLOSE READER ─────────────────────────────────────────────────

  const pageRequests = new Set();
  function cancelPageRequests() {
    for (const controller of pageRequests) controller.abort();
    pageRequests.clear();
  }

  async function openChapter(series, chapter, options = {}) {
    if (!inShelf(series)) return showToast('ตอนนี้อยู่ในชั้นอื่น');
    closeDownload();
    pagePicker.reset();
    if (overlay.classList.contains('open') && state.chapter?.id !== chapter.id) {
      captureOffset();
      saveReadingProgress().catch(() => {});
    }
    cancelPageRequests();
    window.speechSynthesis?.cancel();
    const generation = ++state.readerGeneration;
    queueStartRequested = false;
    stopRealtimeScanWatchdog();
    stopAutoScroll();
    closeEffectsSheet();
    closeSettingsModal();
    closeStatusSheet();
    state.restarting = false;
    state.realtimeBusy = false;
    state.realtimeRetryCounts = new Map();
    state.realtimeRetryAfter = new Map();
    state.realtimeRecoveryRound = 0;
    state.realtimeBlockedUntil=0;
    state.pageErrors = new Map();
    stopEtaTicker();
    const pages = await getPagesByChapter(chapter.id);
    if (generation !== state.readerGeneration) return;

    const historyLines = options.queuedDialogue ?? await priorDialogue(chapter);
    if (generation !== state.readerGeneration) return;
    priorContext = historyLines;
    for (const page of pages) {
      const corrupted = b => isCorruptedLegacyFallbackBubble(b, page.width, page.height);
      const draft = page.translationDraft;
      if (page.bubbles?.some(corrupted) || draft?.ready?.some(corrupted) || draft?.missing?.some(corrupted)) {
        page.bubbles = (page.bubbles || []).filter(b => !corrupted(b));
        // A resumed draft must not restore a discarded artwork crop.
        if (draft) {
          draft.ready = (draft.ready || []).filter(b => !corrupted(b));
          draft.missing = (draft.missing || []).filter(b => !corrupted(b));
          if (!draft.missing.length && !draft.nextSlice) page.translationDraft = null;
        }
        page.translated = false;
        page.reviewEmpty = false;
        await savePage(page);
      } else if (page.translated && (needsTranslation(page) || page.translationDraft?.missing?.length || (page.bubbles || []).some(b => !isValidTranslatedBubble(b)))) {
        if (!page.bubbles?.length && !page.translationDraft) page.reviewEmpty = true;
        page.translated = false;
        await savePage(page);
      }
    }
    if (generation !== state.readerGeneration) return;
    const actualTranslated = pages.filter((p) => p.translated).length;
    if (actualTranslated !== (chapter.translatedCount || 0) || pages.length !== (chapter.pageCount || 0)) {
      chapter = await saveChapter({ ...chapter, pageCount: Math.max(chapter.pageCount||0,pages.length), translatedCount: actualTranslated });
      if (generation !== state.readerGeneration) return;
    }

    clearTimeout(retryTimer);
    queueTicket = getChapterQueue(chapter.id);
    remainingChapters = options.remaining?.map(c => typeof c === 'string' ? c : c.id) || queueTicket?.remaining || [];
    state.chapterLinks = options.chapterLinks || (state.series?.id === series.id
      ? carryChapterLinks(state.chapter?.sourceUrl,chapter.sourceUrl,state.chapterLinks) : []);
    state.series = series;
    state.chapter = chapter;
    state.pages = pages;
    state.imgCache.clear();
    state.imageLoads = new Map();
    state.showOriginal = false;
    state.cancelQueue = false;
    state.queueRunning = false;
    state.translatingSet = new Set();
    state.activeTranslatingPageIndex = -1;
    const requestedIdx = Number.isInteger(options?.startPageIndex) ? options.startPageIndex : null;
    const savedIdx = Number.isInteger(chapter.lastPageIndex) ? chapter.lastPageIndex : 0;
    state.currentPageIndex = Math.max(0, Math.min(requestedIdx ?? savedIdx, pages.length - 1));
    if (requestedIdx !== null || savedIdx !== state.currentPageIndex) chapter.pageOffset = 0;
    state.sourceTabId = options?.sourceTabId || null;
    state.hasJsNextControl = Boolean(options?.hasJsNextControl);
    state.loadingNextImage = false;
    state.autoStreamNext = false;
    state.prefetchedNext = null;
    state.streamExhausted = Boolean(chapter.streamEnded && !state.hasJsNextControl);

    const settings = getSettings();
    state.realtimeScanActive = !pendingJob(chapter.id) && !queueTicket && Boolean(options?.autoTranslateAheadOnOpen || settings.autoTranslateAhead || comfort.prefs.adaptive || (options?.continuation && (settings.autoTranslateAhead || comfort.prefs.adaptive)));
    syncRealtimeButton();
    syncBackground();
    brightnessInput.value = settings.brightness;
    brightnessVal.textContent = `${settings.brightness}%`;
    warmthInput.value = settings.warmth;
    warmthVal.textContent = `${settings.warmth}%`;
    const prefs=series.readerPrefs || {};
    modeSelect.value = prefs.readingMode || settings.readingMode;
    fontSelect.value = prefs.fontFamily || settings.fontFamily;
    quality.value=prefs.translationMode || '';
    artMode.value=prefs.artMode || 'all';
    oled.checked=!!prefs.oled;
    overlay.classList.toggle('oled',oled.checked);
    document.getElementById('pageIssues').textContent=checkPages(pages,chapter);
    clearTimeout(offsetTimer);
    applyVisualFilters();
    getChapterHost();
    syncEffectsFromSettings();
    syncReaderStyleUi();

    titleEl.textContent = series.title;
    readerMore.open = false;
    renderChapterPicker(document.getElementById('readerChapterPicker'), chapter.sourceUrl, state.chapterLinks, selectChapter);
    syncReaderAddress();
    document.getElementById('readerMoreTitle').textContent = [...new Set([series.title, chapter.title].filter(Boolean))].join(' · ');
    btnTranslateAll.textContent = 'แปลทั้งตอน';
    queueBar.style.display = 'none';
    updateSubtitle();
    setDockButton(btnToggleOrig, 'ต้นฉบับ', false);
    drawer.classList.remove('open');
    overlay.classList.add('open');
    syncVisibleViewport();
    syncAutoHide();
    setReaderBarsVisible(true);
    const prevReadAt = series.lastReadAt || 0;
    comfort.reset(options.continuation, prevReadAt);
    document.body.classList.add('overlay-active');
    onOverlayVisibilityChanged?.();

    // Replace the old cards in the same turn as the chapter title. A reader
    // scrolling during the library write must already be on the new chapter.
    renderReaderView();
    alignPage(chapter.pageOffset);
    recordReading(chapter,state.currentPageIndex);
    const openedSeries = await saveSeries({ ...series, readingStatus:series.readingStatus || 'reading', lastReadAt: Date.now(), lastChapterId: chapter.id });
    if (generation !== state.readerGeneration) return;
    state.series = openedSeries;
    onLibraryChanged?.();

    prefetchNextStreamPage();
    if (!localStorage.getItem('hanru.peek.intro') && pages.some(p=>p.bubbles?.length)) {
      showToast('แตะคำแปลค้างไว้เพื่อดูต้นฉบับ ปล่อยนิ้วแล้วเลือก “แก้ตรงนี้” ได้', 4500);
      localStorage.setItem('hanru.peek.intro','1');
    }
    if (generation === state.readerGeneration && state.pages.length) {
      prefetchNextPages(Math.max(-1, state.currentPageIndex - 1), economy() ? 1 : 4);
    }

    if (pendingJob(chapter.id)) { syncBackground(); return; }
    if (generation === state.readerGeneration && options?.singleImagePick) {
      const targetPg = state.pages[state.currentPageIndex];
      if (targetPg && needsTranslation(targetPg)) {
        translateSinglePage(state.currentPageIndex, false).catch(() => {});
      }
    } else if (generation === state.readerGeneration && options?.autoTranslateMissing && !options.adaptiveOpen) {
      const firstMissingIdx = state.pages.findIndex(needsTranslation);
      if (firstMissingIdx >= 0) {
        if (state.realtimeScanActive) {
          state.realtimeScanActive = false;
          syncRealtimeButton();
          stopRealtimeScanWatchdog();
        }
        if (options.remaining) translateAllPages(); else startRequestedTranslation();
      } else {
        rememberQueue(null);
        await advanceQueue();
      }
    } else if (generation === state.readerGeneration && queueTicket) {
      if (queueTicket.reason === 'running' && !translationOnline()) {
        rememberQueue('offline', 0, queueTicket.retryRound, queueTicket.retryIds);
        updateSubtitle();
      }
      scheduleQueueResume();
    } else if (generation === state.readerGeneration && state.realtimeScanActive) {
      startRealtimeScanWatchdog();
      if (state.pages.some(needsTranslation)) {
        enqueueRealtimeWindow(state.currentPageIndex);
      }
    }
  }

  function closeReader() {
    pagePicker.reset();
    captureOffset();
    alignment = null;
    clearTimeout(offsetTimer);
    cancelPageRequests();
    closeDownload();
    comfort.close();
    readerMore.open = false;
    window.speechSynthesis?.cancel();
    overlay.querySelector('.peek-edit')?.remove();
    clearTimeout(retryTimer);
    ++state.readerGeneration;
    queueStartRequested = false;
    stopRealtimeScanWatchdog();
    stopAutoScroll();
    closeEffectsSheet();
    closeSettingsModal();
    closeStatusSheet();
    state.cancelQueue = true;
    state.queueRunning = false;
    state.realtimeScanActive = false;
    state.realtimeBusy = false;
    state.loadingNextImage = false;
    state.autoStreamNext = false;
    state.prefetchedNext = null;
    state.activeTranslatingPageIndex = -1;
    syncRealtimeButton();
    stopEtaTicker();
    queueBar.style.display = 'none';
    if (streamBarEl) streamBarEl.style.display = 'none';
    if (miniProgressEl) {
      miniProgressEl.style.display = 'none';
      miniProgressEl.classList.remove('active');
    }
    overlay.classList.remove('open');
    setReaderBarsVisible(true);
    document.body.classList.remove('overlay-active');
    onOverlayVisibilityChanged?.();
    if (lazyIO) { lazyIO.disconnect(); lazyIO = null; }
    pagesEl?.querySelectorAll('.reader-page-card').forEach((card) => clearCanvasTiles(card));
    pagesEl?.querySelectorAll('canvas').forEach((c) => {
      c._paintToken = (c._paintToken || 0) + 1;
      c.width = 0;
      c.height = 0;
      c.dataset.painted = '0';
      c.dataset.bubblesSig = '';
    });
    state.imgCache.clear();
    for (const p of state.pages) {
      if (p) delete p._runtimeBlob;
    }
    releaseOcrWorker();
    offlineTranslator.releaseTesseractWorker?.();
    saveReadingProgress().catch(() => {});
    onLibraryChanged?.();
  }

  async function saveReadingProgress() {
    if (!state.chapter) return;
    recordReading(state.chapter,state.currentPageIndex);
    const translatedCount = state.pages.filter((p) => p.translated).length;
    const generation = state.readerGeneration;
    const updatedChapter = await saveChapter({
      ...state.chapter,
      readAt: Date.now(),
      lastPageIndex: state.currentPageIndex,
      translatedCount
    });
    if (generation === state.readerGeneration) state.chapter = updatedChapter;
  }

  function normalizeVisitedUrl(rawUrl) {
    if (!rawUrl) return '';
    try {
      const u = new URL(String(rawUrl).trim());
      u.hash = '';
      return u.href;
    } catch {
      return String(rawUrl || '').trim();
    }
  }

  function getVisitedUrlSet() {
    const set = new Set();
    if (state.chapter?.sourceUrl) {
      const n = normalizeVisitedUrl(state.chapter.sourceUrl);
      if (n) set.add(n);
    }
    for (const u of (state.chapter?.visitedPageUrls || [])) {
      const n = normalizeVisitedUrl(u);
      if (n) set.add(n);
    }
    return set;
  }

  function getNextStreamUrl() {
    const cand = state.chapter?.streamMode
      ? (state.chapter?.nextPageUrl || state.chapter?.nextChapterUrl || '')
      : (state.chapter?.nextPageUrl || '');
    if (!cand) return '';
    const norm = normalizeVisitedUrl(cand);
    if (!norm || getVisitedUrlSet().has(norm)) return '';
    return cand;
  }

  function hasMoreStreamImages() {
    if (!state.chapter || state.streamExhausted) return false;
    if (getNextStreamUrl()) return true;
    if (state.hasJsNextControl && state.sourceTabId && typeof onStepBrowserNextImage === 'function') return true;
    if (state.chapter.streamMode) {
      const lastPage = state.pages[state.pages.length - 1];
      const seq = computeNextSequentialImageUrl(lastPage?.imageUrl);
      if (seq && !state.pages.some((p) => p.imageUrl === seq)) return true;
    }
    return false;
  }

  function isStreamBarVisible() {
    return Boolean(
      state.chapter &&
      (state.chapter.streamMode ||
        state.chapter.nextPageUrl ||
        state.hasJsNextControl ||
        (state.pages.length === 1 && state.chapter.sourceUrl))
    );
  }

  function syncStreamBar() {
    if (!streamBarEl) return;
    const visible = isStreamBarVisible();
    streamBarEl.style.display = visible ? 'flex' : 'none';
    const cur = Math.max(0, Math.min(state.pages.length - 1, state.currentPageIndex || 0));
    const total = state.pages.length;
    const hasMore = hasMoreStreamImages();
    const canAdvanceLoaded = cur < total - 1;

    if (streamCounterText) {
      streamCounterText.textContent = `${cur + 1} / ${total}`;
      streamCounterText.setAttribute('aria-label', `รูปที่ ${cur+1} จาก ${total} รูปที่โหลดแล้ว`);
    }
    if (btnStreamPrev) btnStreamPrev.disabled = cur <= 0;
    if (btnStreamNext) {
      btnStreamNext.disabled = state.loadingNextImage || (!canAdvanceLoaded && !hasMore);
      btnStreamNext.textContent = state.loadingNextImage ? 'รอ…' : 'ต่อไป ▶';
    }
    if (btnStreamAutoNext) {
      btnStreamAutoNext.classList.toggle('accent', Boolean(state.autoStreamNext));
      btnStreamAutoNext.disabled = !hasMore && !state.autoStreamNext;
    }
    if (btnStreamBackWeb) {
      btnStreamBackWeb.style.display = state.chapter?.sourceUrl ? '' : 'none';
    }
    if (btnNext) {
      const isPaged = (modeSelect?.value || 'webtoon') !== 'webtoon';
      const rtl = modeSelect.value === 'manga_rtl';
      pagedNavEl.style.flexDirection = rtl ? 'row-reverse' : 'row';
      btnPrev.textContent = rtl ? 'หน้าก่อน ▶' : '◀ หน้าก่อน';
      if (isPaged && !canAdvanceLoaded && hasMore) {
        btnNext.textContent = state.loadingNextImage ? 'รอ…' : rtl ? '◀ ต่อไป' : 'ต่อไป ▶';
        btnNext.classList.add('accent');
        btnNext.disabled = state.loadingNextImage;
      } else {
        btnNext.textContent = rtl ? '◀ หน้าถัดไป' : 'หน้าถัดไป ▶';
        btnNext.classList.remove('accent');
        btnNext.disabled = false;
      }
    }
  }

  function prefetchNextStreamPage() {
    const nextUrl = getNextStreamUrl();
    if (!nextUrl || state.streamExhausted) return;
    if (state.prefetchedNext?.url === nextUrl) return;
    const workerUrl = getSettings().workerUrl;
    state.prefetchedNext = {
      url: nextUrl,
      promise: fetchMangaFromUrl(nextUrl, workerUrl).catch(() => null)
    };
  }

  async function loadNextStreamImage({ autoTranslate = true, jumpToNew = true } = {}) {
    if (state.loadingNextImage || !state.chapter || state.streamExhausted) return false;
    const generation = state.readerGeneration;
    state.loadingNextImage = true;
    syncStreamBar();

    try {
      const existingImageUrls = new Set(state.pages.map((p) => p.imageUrl).filter(Boolean));
      const visitedSet = getVisitedUrlSet();
      const workerUrl = getSettings().workerUrl;

      let newImages = [];
      let nextPageUrl = '';
      let prevPageUrl = '';
      let nextReferer = state.chapter.sourceUrl || '';
      let visitedToAdd = '';
      let loopDetected = false;

      const nextUrl = getNextStreamUrl();
      if (nextUrl) {
        visitedToAdd = normalizeVisitedUrl(nextUrl);
        let data = null;
        if (state.prefetchedNext?.url === nextUrl) {
          data = await state.prefetchedNext.promise;
          if(!data && generation===state.readerGeneration) data=await fetchMangaFromUrl(nextUrl,workerUrl);
        } else {
          data = await fetchMangaFromUrl(nextUrl, workerUrl);
        }
        state.prefetchedNext = null;
        if (generation !== state.readerGeneration) return false;

        if(!data?.images?.length) throw Error('โหลดภาพไม่ได้ กดดูรูปต่อไปเพื่อลองอีกครั้ง');
        if (data?.images?.length) {
          newImages = data.images.filter((u) => u && !existingImageUrls.has(u));
          nextReferer = data.referer || nextUrl;
          const candNext = data.nextPageUrl || data.nextChapterUrl || '';
          const candNorm = normalizeVisitedUrl(candNext);
          if (candNext && candNorm && candNorm !== visitedToAdd && !visitedSet.has(candNorm)) {
            nextPageUrl = candNext;
          } else if (candNext && candNorm && (candNorm === visitedToAdd || visitedSet.has(candNorm))) {
            loopDetected = true;
          }
          prevPageUrl = data.prevPageUrl || data.prevChapterUrl || '';
        }
      } else if (state.hasJsNextControl && state.sourceTabId && typeof onStepBrowserNextImage === 'function') {
        const stepRes = await onStepBrowserNextImage(state.sourceTabId, 1, existingImageUrls);
        if (generation !== state.readerGeneration) return false;
        if (stepRes) {
          const candImgs = [
            ...(Array.isArray(stepRes.newImages) ? stepRes.newImages : []),
            ...(Array.isArray(stepRes.images) ? stepRes.images : [])
          ];
          newImages = [...new Set(candImgs)].filter((u) => u && !existingImageUrls.has(u));
          const candNext = stepRes.nextPageUrl || '';
          const candNorm = normalizeVisitedUrl(candNext);
          nextPageUrl = candNext && candNorm && !visitedSet.has(candNorm) ? candNext : '';
          prevPageUrl = stepRes.prevPageUrl || '';
          if (typeof stepRes.hasJsNextControl === 'boolean') {
            state.hasJsNextControl = stepRes.hasJsNextControl;
          }
          if (stepRes.url) nextReferer = stepRes.url;
        }
      } else if (state.chapter.streamMode) {
        const lastPage = state.pages[state.pages.length - 1];
        const seqUrl = computeNextSequentialImageUrl(lastPage?.imageUrl);
        if (seqUrl && !existingImageUrls.has(seqUrl)) {
          try {
            await fetchImageAsBlob(seqUrl, lastPage?.referer || state.chapter.sourceUrl || '', workerUrl);
            if (generation !== state.readerGeneration) return false;
            newImages = [seqUrl];
            nextReferer = lastPage?.referer || state.chapter.sourceUrl || '';
          } catch {}
        }
      }

      if (visitedToAdd) {
        state.chapter.visitedPageUrls = [...new Set([...(state.chapter.visitedPageUrls || []), visitedToAdd])];
      }

      if (!newImages.length) {
        state.streamExhausted = true;
        state.autoStreamNext = false;
        state.chapter.nextPageUrl = '';
        state.chapter.nextChapterUrl = '';
        state.chapter = await saveChapter(state.chapter);
        if (generation === state.readerGeneration) {
          syncStreamBar();
          renderEndNextCard((modeSelect.value || 'webtoon') !== 'webtoon');
          showToast('ดูครบทุกรูปในชุดนี้แล้ว (กด 🌐 เว็บ เพื่อเลือกรูปอื่นต่อได้)');
        }
        return false;
      }

      const startIdx = state.pages.length;
      for (let k = 0; k < newImages.length; k++) {
        const savedPg = await savePage({
          chapterId: state.chapter.id,
          index: startIdx + k,
          imageUrl: newImages[k],
          referer: nextReferer
        });
        if (generation !== state.readerGeneration) return false;
        state.pages.push(savedPg);
      }

      state.chapter.pageCount = state.pages.length;
      state.chapter.nextPageUrl = nextPageUrl;
      state.chapter.nextChapterUrl = nextPageUrl;
      if (prevPageUrl) state.chapter.prevPageUrl = prevPageUrl;
      state.chapter.streamMode = true;
      // A paginated site with no next link has ended. Only infer numbered image
      // URLs for streams that never relied on explicit page links.
      state.chapter.streamEnded = Boolean(nextUrl && !nextPageUrl && (loopDetected || !state.hasJsNextControl));
      if (state.chapter.streamEnded) {
        state.streamExhausted = true;
        state.autoStreamNext = false;
      }
      if (jumpToNew) {
        state.currentPageIndex = startIdx;
        state.chapter.pageOffset = 0;
      }
      state.chapter = await saveChapter({
        ...state.chapter,
        lastPageIndex: state.currentPageIndex,
        translatedCount: state.pages.filter((p) => p.translated).length
      });
      if (generation !== state.readerGeneration) return false;

      const isPaged = (modeSelect.value || 'webtoon') !== 'webtoon';
      if (isPaged) {
        renderReaderView();
      } else {
        appendStreamPageCards(startIdx);
      }
      if (jumpToNew) alignPage();

      updateSubtitle();
      syncStreamBar();
      onLibraryChanged?.();
      prefetchNextStreamPage();

      if (autoTranslate && !state.queueRunning && !cloudBusy() && !state.restarting) {
        const endIdx = state.pages.length;
        (async () => {
          for (let i = startIdx; i < endIdx; i++) {
            if (generation !== state.readerGeneration || state.queueRunning || cloudBusy() || state.restarting) break;
            if (needsTranslation(state.pages[i])) {
              let useFallbackOcr = false;
              for (let attempt = 0; attempt < 3; attempt++) {
                if (generation !== state.readerGeneration || state.queueRunning || cloudBusy() || state.restarting) break;
                try {
                  const done = await translateSinglePage(i, false, useFallbackOcr);
                  if (done || !needsTranslation(state.pages[i])) break;
                  useFallbackOcr = true;
                } catch (err) {
                  if (err?.code === 'IMAGE_UNAVAILABLE') resetImageHostRoutes();
                  if (err?.code === 'OCR_RETRYABLE' || err?.code === 'TIMEOUT') useFallbackOcr = true;
                  if (err?.status === 429) {
                    const delay = Math.min(10000, Math.max(1000, (Number(err.retryAfter) || 3) * 1000));
                    await sleep(delay);
                  } else if (attempt < 2) {
                    await sleep(500 * (attempt + 1));
                  }
                }
              }
            }
          }
        })();
      }
      return true;
    } catch (err) {
      if (generation === state.readerGeneration) {
        state.autoStreamNext=false;
        state.prefetchedNext=null;
        logIssue(err,'stream');
        showToast((err?.message || 'โหลดรูปต่อไปไม่สำเร็จ')+' · แตะดูรูปต่อไปเพื่อลองใหม่', 4200);
      }
      return false;
    } finally {
      if (generation === state.readerGeneration) {
        state.loadingNextImage = false;
        syncStreamBar();
      }
    }
  }

  function updateSubtitle() {
    comfort.progress();
    document.getElementById('readingEstimate').textContent=readingStats(state.pages,state.currentPageIndex,comfort.flow.pace(),needsTranslation);
    const info = summarizeChapterPages(state.pages, {
      translatingIds: state.translatingSet,
      activeIndex: state.activeTranslatingPageIndex,
      errorMap: state.pageErrors
    });
    const total = info.total;
    const translatedCount = info.translatedCount;
    const pct = info.pct;
    const curPage = total > 0 ? Math.min(total, (state.currentPageIndex || 0) + 1) : 1;
    const isBusy = Boolean(state.queueRunning || state.restarting || state.realtimeBusy || state.translatingSet.size > 0 || cloudBusy());

    const runAt = state.pages[curPage-1]?.translationRunAt;
    const newRound = runAt && state.pages.every(p=>p.translationRunAt===runAt);
    subEl.textContent = total > 0
      ? `หน้า ${curPage}/${total} · ${newRound ? 'รอบใหม่' : 'แปลแล้ว'} ${translatedCount}/${total}`
      : `${state.chapter?.title || ''} • 0/0 หน้า`;

    subEl.parentElement.disabled = !total;
    subEl.parentElement.setAttribute('aria-label', `${state.series?.title} · ${subEl.textContent} · เลือกหน้า`);
    progressStripEl?.classList.toggle('is-busy', isBusy);
    progressStripEl?.classList.toggle('is-complete', !isBusy && info.isComplete);
    progressStripEl?.classList.toggle('is-partial', !isBusy && !info.isComplete && translatedCount > 0);

    if (progressSummaryEl) {
      if (total === 0) {
        progressSummaryEl.textContent = '📄 ยังไม่มีหน้าในตอนนี้';
      } else if (isBusy && info.activePageNumber) {
        progressSummaryEl.textContent = state.activeTranslatingStage
          ? `แปลหน้า ${info.activePageNumber}/${total} • ${state.activeTranslatingStage}`
          : `แปลหน้า ${info.activePageNumber}/${total}...`;
      } else if (isBusy) {
        progressSummaryEl.textContent = `กำลังแปล · เสร็จ ${translatedCount}/${total} หน้า (${pct}%)`;
      } else if (info.isComplete) {
        progressSummaryEl.textContent = `แปลครบ ${total}/${total} หน้า (100%)`;
      } else if (translatedCount > 0 || queueTicket?.reason === 'paused') {
        progressSummaryEl.textContent = `${formatMissingPagesTh(info.missingPageNumbers)} · แตะเพื่อตรวจ`;
      } else {
        progressSummaryEl.textContent = `ยังไม่ได้แปล (0/${total} หน้า)`;
      }
    }

    if (btnTranslateAll && !state.queueRunning && !cloudBusy() && !state.restarting) {
      if (total > 0 && info.isComplete) {
        btnTranslateAll.textContent = 'แปลครบ';
        btnTranslateAll.classList.remove('accent');
        btnTranslateAll.classList.add('done');
      } else if ((queueTicket || translatedCount > 0) && info.remainingCount > 0) {
        btnTranslateAll.textContent = `แปลต่อ ${info.remainingCount} หน้า`;
        btnTranslateAll.classList.add('accent');
        btnTranslateAll.classList.remove('done');
      } else {
        btnTranslateAll.textContent = 'แปลทั้งตอน';
        btnTranslateAll.classList.add('accent');
        btnTranslateAll.classList.remove('done');
      }
    }

    const cloudJob = pendingJob(state.chapter?.id);
    if (cloudJob && progressSummaryEl) {
      progressSummaryEl.textContent = `${backgroundStatus(cloudJob)} · แปลแล้ว ${translatedCount}/${total} หน้า` + (cloudJob.notice ? ' · '+cloudJob.notice : '');
      btnTranslateAll.textContent = cloudJob.phase === 'submitted' ? 'ปิดแอปได้' : 'ดูสถานะงาน';
    }
    if (!cloudJob && !isBusy && queueTicket && progressSummaryEl && !info.isComplete) {
      if (queueTicket.reason === 'offline') progressSummaryEl.textContent = translationOnline()
        ? 'ติดต่อบริการแปลไม่ได้ · จะลองใหม่อัตโนมัติ'
        : 'รออินเทอร์เน็ต · แตะแปลต่อเพื่อลองใหม่';
      if (queueTicket.reason === 'quota') progressSummaryEl.textContent = `พักจังหวะสั้นๆ · แปลต่อเวลา ${new Date(queueTicket.until).toLocaleTimeString('th-TH')} · เหลือ ${info.remainingCount} หน้า`;
      if (queueTicket.reason === 'retry') {
        const targets = queueTicket.retryIds && new Set(queueTicket.retryIds);
        const retry = targets
          ? info.missingPageNumbers.filter(n => targets.has(state.pages[n-1].id)).length
          : info.remainingCount;
        const review = info.remainingCount - retry;
        const at = new Date(queueTicket.until).toLocaleTimeString('th-TH');
        progressSummaryEl.textContent = retry
          ? `ลองใหม่อัตโนมัติ ${retry} หน้า เวลา ${at}` + (review ? ` · รอตรวจ ${review} หน้า` : '')
          : `รอตรวจ ${review} หน้า · แตะเพื่อตรวจ`;
      }
    }
    if (queueBar) {
      queueBar.style.display = total > 0 && (isBusy || translatedCount > 0) ? 'block' : 'none';
      queueFill.style.width = `${pct}%`;
    }

    if (miniProgressEl) {
      if (isBusy && total > 0) {
        miniProgressEl.style.display = 'block';
        miniProgressEl.classList.add('active');
        miniProgressEl.textContent = info.activePageNumber
          ? `⏳ หน้า ${info.activePageNumber}/${total} • เสร็จ ${translatedCount}/${total} (${pct}%)`
          : `⏳ แปลแล้ว ${translatedCount}/${total} หน้า (${pct}%)`;
      } else {
        miniProgressEl.style.display = 'none';
        miniProgressEl.classList.remove('active');
      }
    }

    syncRealtimeButton();
    syncStreamBar();
    if (statusSheet?.classList.contains('open')) renderReaderStatusSheet();
  }

  function applyVisualFilters() {
    const dim=comfort.night();
    const b = Math.min(dim?74:115,Number(brightnessInput.value) || 100);
    const w = Math.max(dim?26:0,Number(warmthInput.value) || 0);
    pagesEl.style.filter = `brightness(${b}%)` + (comfort.prefs.colorArt && !state.showOriginal ? ' saturate(1.22) contrast(1.06)' : '');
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
      const blob = page.imageBlob || page._runtimeBlob;
      let img;
      if (blob) {
        try { img = await loadImageElement(blob); }
        catch (error) {
          if (!page.imageUrl) throw error;
          delete page._runtimeBlob;
        }
      }
      if (!img) {
        if (!page.imageUrl) throw Object.assign(new Error('ไม่มีภาพต้นฉบับ'), {code:'IMAGE_UNAVAILABLE'});
        const remote = await fetchReaderImage(page.imageUrl, page.referer, getSettings().workerUrl, loadImageElement);
        img = remote.decodedImage;
        if (generation === state.readerGeneration) {
          page._runtimeBlob = remote.blob;
          if (page.imageBlob) {
            await pinPageImage(page.id,remote.blob).then(()=>{ page.imageBlob=remote.blob; }).catch(()=>{});
          }
        }
      }
      if (generation !== state.readerGeneration) return img;
      delete page._imageFailed;
      cache.set(page.id, img);
      while (cache.size > (economy() ? Math.min(3,MAX_IMAGE_CACHE) : MAX_IMAGE_CACHE)) {
        // Reserve the visible image and the latest decode. Evicting a new
        // offscreen image immediately also discarded its speculative OCR.
        const visibleId = state.pages[state.currentPageIndex]?.id;
        const evictKey = [...cache.keys()].find(id => id !== page.id && id !== visibleId);
        cache.delete(evictKey);
        const evicted = state.pages.find((p) => p.id === evictKey);
        if (evicted) delete evicted._runtimeBlob;
      }
      return img;
    })();
    pending.set(page.id, load);
    try { return await load; }
    catch (error) {
      if (generation === state.readerGeneration && error.code === 'IMAGE_UNAVAILABLE') {
        page._imageFailed = true;
        if (statusSheet.classList.contains('open')) showImageRecovery();
      }
      throw error;
    } finally { pending.delete(page.id); }
  }

  function prefetchNextPages(fromIdx, count = 4) {
    if (economy() || !allowPrefetch()) return;
    if (IS_MOBILE_READER && [...state.imgCache.values()].some(img => img.naturalWidth*img.naturalHeight > MAX_CANVAS_PIXELS)) return;
    count = Math.min(count, smallDevice() ? 2 : 4);
    for (let k = 1; k <= count; k++) {
      const p = state.pages[fromIdx + k];
      if (p && !state.imgCache.has(p.id) && p.imageUrl) {
        ensurePageImage(p).catch(() => {});
      }
    }
  }

  function isCardNearViewport(card, marginPx = 1100) {
    if (!card || !stageEl || !overlay.classList.contains('open')) return false;
    const stageRect = stageEl.getBoundingClientRect();
    if (!stageRect.height) return false;
    const r = card.getBoundingClientRect();
    return r.bottom >= stageRect.top - marginPx && r.top <= stageRect.bottom + marginPx;
  }

  function releasePageCanvas(canvas) {
    // Keep the entire strip in the scroll layout, not just the first tile.
    if (canvas.dataset.stripRatio) canvas.style.aspectRatio = canvas.dataset.stripRatio;
    const card = canvas.closest('.reader-page-card');
    clearCanvasTiles(card);
    card?.classList.remove('is-loading');
    canvas._paintToken = (canvas._paintToken || 0) + 1;
    canvas.dataset.painted = '0';
    canvas.dataset.bubblesSig = '';
    canvas.width = canvas.height = 0;
  }

  function pruneOffscreenCanvases(keepCard = null, maxPainted = 10) {
    if (!pagesEl) return;
    const cards = Array.from(pagesEl.querySelectorAll('.reader-page-card'));
    const painted = [];
    const stageRect = stageEl ? stageEl.getBoundingClientRect() : { top: 0, height: 844 };
    let visible = 0;
    for (const card of cards) {
      if (card === keepCard) continue;
      const c = card.querySelector('canvas');
      if (c && (c.width > 1 || c.height > 1 || stripWindows.has(card)) && c.dataset.painted === '1') {
        const ra = card.getBoundingClientRect();
        // A tall webtoon can fill the screen with its midpoint far off screen.
        if (ra.bottom > stageRect.top && ra.top < stageRect.bottom) {
          visible++;
          continue;
        }
        painted.push({canvas: c, dist: Math.max(stageRect.top - ra.bottom, ra.top - stageRect.bottom)});
      }
    }
    const limit = Math.max(0, maxPainted - visible - (keepCard ? 1 : 0));
    if (painted.length <= limit) return;
    painted.sort((a, b) => b.dist - a.dist);
    const toDrop = painted.length - limit;
    for (let i = 0; i < toDrop; i++) {
      releasePageCanvas(painted[i].canvas);
    }
  }

  function buildPageRenderSig(page, useOrig, settings, defaultFont, fontScale) {
    const revision = (page.updatedAt || 0) + '-' + (useOrig ? '' : drawingRevision(page.bubbles));
    const wmCount = (!useOrig && settings.eraseWatermarks !== false) ? (page.watermarks?.length || 0) : 0;
    return `${artMode.value}:${useOrig ? 'orig' : 'th'}:${page.translated ? 1 : 0}:${page.bubbles?.length || 0}:${revision}:wm:${wmCount}:${defaultFont}:${fontScale.toFixed(2)}:${!!comfort.prefs.trim}:${!!comfort.prefs.restoreArt}:${!!comfort.prefs.cleanArt}:${!!comfort.prefs.expressive}`;
  }

  async function paintPageCanvas(canvas, page, showOriginalOverride = null, forceRepaint = false) {
    const useOrig = showOriginalOverride !== null ? showOriginalOverride : state.showOriginal;
    const s = getSettings();
    const defaultFont = fontSelect.value || s.fontFamily || 'mali';
    const fontScale = (Number(s.fontSize) || 16) / 16;
    const expectedSig = buildPageRenderSig(page, useOrig, s, defaultFont, fontScale);
    if (
      !forceRepaint &&
      showOriginalOverride === null &&
      canvas.dataset.painted === '1' &&
      canvas.dataset.bubblesSig === expectedSig &&
      canvas.style.display !== 'none'
    ) {
      return;
    }

    const paintToken = (canvas._paintToken = (canvas._paintToken || 0) + 1);
    const card = canvas.closest('.reader-page-card');
    const oldFallback = card?.querySelector('.reader-fallback-img');
    if (oldFallback) oldFallback.remove();
    canvas.style.display = 'block';
    if (canvas.dataset.painted !== '1') card?.classList.add('is-loading');

    try {
      const [img] = await Promise.all([
        ensurePageImage(page),
        useOrig ? null : loadPageFonts(page.bubbles || [], defaultFont, comfort.prefs.expressive ? moodFont : null)
      ]);
      // Compare mode builds its two canvases before attaching them.
      if ((card && !canvas.isConnected) || canvas._paintToken !== paintToken) return;
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        page.width = img.naturalWidth;
        page.height = img.naturalHeight;
      }

      if (card) pruneOffscreenCanvases(card, MAX_PAINTED_CANVASES);
      if (canvas._paintToken !== paintToken) return;

      const anchorCard=modeSelect.value==='webtoon' && pagesEl.querySelector('[data-page-index="'+state.currentPageIndex+'"]');
      const anchorTop=anchorCard && anchorCard.getBoundingClientRect().top;
      const aligned = stillAligned();
      clearCanvasTiles(card);
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const viewW = pagesEl.clientWidth || stageEl.clientWidth || 420;
      const preferredWidth = Math.max(IS_MOBILE_READER ? 1200 : 1400, Math.round(viewW * dpr));
      const maxRenderW = IS_MOBILE_READER ? 1600 : 2400;
      const renderW = Math.min(img.naturalWidth, maxRenderW, preferredWidth);
      const tScale = renderW / img.naturalWidth;
      const fullRenderH = Math.max(1, Math.round(img.naturalHeight * tScale));
      const windowed = card && renderW * fullRenderH > MAX_CANVAS_PIXELS;
      const isUltraTall = img.naturalHeight > img.naturalWidth * 1.4 &&
        (fullRenderH > MAX_CANVAS_DIM || windowed);
      const eraseWm = !useOrig && s.eraseWatermarks !== false;

      const drawList = useOrig ? [] : layoutBubbles(page.bubbles || [], b=>artAction(b,artMode.value)==='draw', img);
      if (isUltraTall) {
        // Aim for three full-resolution segments in the existing pixel budget.
        const segmentH = windowed
          ? Math.max(1, Math.min(2400,Math.floor(MAX_CANVAS_PIXELS/(3*renderW*tScale))))
          : 2400;
        const slices = stripSlices(img.naturalHeight, [...drawList, ...(eraseWm ? (page.watermarks || []) : [])],segmentH);
        const tiles = [];
        canvas.dataset.stripRatio = renderW + ' / ' + fullRenderH;
        let anchor = canvas;
        for (const [t,{top:sy,height:sh}] of slices.entries()) {
          const tileTop = Math.round(sy * tScale);
          const dh = Math.max(1, Math.round((sy+sh) * tScale)-tileTop);
          const target = t === 0 ? canvas : document.createElement('canvas');
          if (t > 0) {
            target.className = 'reader-canvas reader-canvas-tile';
            target.style.display = 'block';
            target.style.width = '100%';
            anchor.insertAdjacentElement('afterend', target);
            anchor = target;
          }
          target.dataset.tileTop=String(sy/img.naturalHeight);
          target.dataset.tileHeight=String(sh/img.naturalHeight);
          if(t>0) target.addEventListener('click',event=>comfort.click(event,target,page,page.index,
            ()=>setReaderBarsVisible(overlay.classList.contains('chrome-hidden'))));
          target.dataset.ratio = (renderW / dh).toFixed(5);
          target.style.aspectRatio = `${renderW} / ${dh}`;
          target.style.minHeight = '';
          target.width = target.height = 0;
          tiles.push({target,sy,sh,tileTop,dh});
        }
        const paintTile = ({target,sy,sh,tileTop,dh}) => {
          target.width = renderW;
          target.height = dh;
          let tctx = target.getContext('2d', { willReadFrequently: true });
          if (!tctx) throw new Error('Canvas context unavailable');
          tctx.imageSmoothingQuality = 'high';
          tctx.drawImage(img, 0, sy, img.naturalWidth, sh, 0, 0, renderW, dh);
          if (!useOrig && comfort.prefs.cleanArt) enhanceArt(tctx);
          const tileBot = tileTop + dh;
          const localWms = eraseWm
            ? (page.watermarks || [])
                .filter(wm => wm && wm.ymax * fullRenderH / 1000 > tileTop && wm.ymin * fullRenderH / 1000 < tileBot)
                .map(wm => {
                  const localWm = tileBubble(wm, fullRenderH, tileTop, dh);
                  return {
                    ...localWm,
                    ymin: Math.max(0, localWm.ymin),
                    ymax: Math.min(1000, localWm.ymax)
                  };
                })
            : [];
          if (eraseWm && (localWms.length || ((tileTop === 0 || tileBot >= fullRenderH) && (page.bubbles?.length || page.watermarks?.length)))) {
            eraseWatermarksOnCanvas(tctx, localWms, renderW, dh, {
              cleanTopMargin: tileTop === 0,
              cleanBottomMargin: tileBot >= fullRenderH,
              fullImgH: fullRenderH,
              tileTop
            });
          }
          if (!useOrig && page.bubbles?.length) {
            for (const b of drawList) {
              const action=artAction(b,artMode.value);
              if (action==='label') {
                tctx.save();
                tctx.translate(0,-tileTop);
                soundLabel(tctx,b,renderW,fullRenderH,page.bubbles,tileTop);
                tctx.restore();
              }
              if (action!=='draw' || b.ymax*fullRenderH/1000<=tileTop || b.ymin*fullRenderH/1000>=tileBot) continue;
              const local=tileBubble(b,fullRenderH,tileTop,dh);
              drawBubbleOnCanvas(tctx,local,renderW,dh,comfort.prefs.expressive ? moodFont(b,defaultFont) : defaultFont,
                fontScale,comfort.prefs.restoreArt,fullRenderH);
              if (local._overflow!==undefined) Object.defineProperty(b,'_overflow',{value:local._overflow,configurable:true});
            }
          }
        };
        if (windowed) {
          const refresh = stripWindow(canvas,tiles,renderW,paintTile);
          stripWindows.set(card,refresh);
          refresh();
          scheduleStripRefresh();
        } else tiles.forEach(paintTile);
        canvas.dataset.painted = '1';
        canvas.dataset.bubblesSig = expectedSig;
      } else {
        delete canvas.dataset.stripRatio;
        delete canvas.dataset.tileTop;
        delete canvas.dataset.tileHeight;
        // HiDPI-aware render capped safely by MAX_CANVAS_DIM and MAX_CANVAS_PIXELS.
        let scale = tScale;
        const longest = Math.max(img.naturalWidth, img.naturalHeight);
        if (longest * scale > MAX_CANVAS_DIM) scale = MAX_CANVAS_DIM / longest;
        const px = img.naturalWidth * scale * img.naturalHeight * scale;
        if (px > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / px);
        const outW = Math.max(1, Math.round(img.naturalWidth * scale));
        const outH = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.dataset.ratio = (img.naturalWidth / img.naturalHeight).toFixed(5);
        canvas.style.aspectRatio = `${outW} / ${outH}`;
        canvas.style.minHeight = '';

        canvas.width = outW;
        canvas.height = outH;

        let ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          pruneOffscreenCanvases(card, 0);
          ctx = canvas.getContext('2d', { willReadFrequently: true });
        }
        if (!ctx) {
          throw new Error('Canvas context unavailable');
        }
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        if (!useOrig && comfort.prefs.cleanArt) enhanceArt(ctx);
        if (eraseWm && (page.bubbles?.length || page.watermarks?.length)) {
          eraseWatermarksOnCanvas(ctx, page.watermarks, canvas.width, canvas.height);
        }
        if (!useOrig && page.bubbles && page.bubbles.length) {
          for (const b of drawList) {
            const action=artAction(b,artMode.value);
            if(action==='label') soundLabel(ctx,b,canvas.width,canvas.height,page.bubbles);
            if (action==='draw') {
              drawBubbleOnCanvas(ctx, b, canvas.width, canvas.height, comfort.prefs.expressive ? moodFont(b,defaultFont) : defaultFont, fontScale,comfort.prefs.restoreArt);
            }
          }
        }
        trimCanvas(canvas,comfort.prefs.trim && !useOrig);
        canvas.dataset.painted = '1';
        canvas.dataset.bubblesSig = expectedSig;
      }
      // A placeholder may not know the image dimensions. Reapply the requested
      // fraction after painting, unless the reader has already scrolled away.
      if (aligned && alignment.card === card && card.isConnected) {
        alignPage(alignment.offset);
      } else if (anchorCard && anchorCard.isConnected) {
        const delta=anchorCard.getBoundingClientRect().top-anchorTop;
        if (Math.abs(delta) > 1) {
          stageEl.scrollTop += delta;
          if (aligned) alignment.top = stageEl.scrollTop;
        }
      }
    } catch {
      if (canvas._paintToken !== paintToken) return;
      releasePageCanvas(canvas);
      // Visual Fallback: render native <img> with no-referrer so the user ALWAYS sees the artwork even if CORS blocked canvas!
      if (page.imageUrl && card) {
        const status = card.querySelector('.reader-page-bar b');
        if (status) status.textContent = `โหลดภาพหน้า ${page.index + 1} สำหรับแปลไม่ได้`;
        const retry = card.querySelector('[data-action="translate"]');
        if (retry) retry.textContent = `ลองหน้า ${page.index + 1} อีกครั้ง`;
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
        if (ctx) {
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
    } finally {
      if (canvas._paintToken === paintToken) {
        card?.classList.remove('is-loading');
      }
    }
  }

  function repaintVisibleTranslatedPages() {
    if (!stageEl || !overlay.classList.contains('open')) return;
    const stageRect = stageEl.getBoundingClientRect();
    const s = getSettings();
    const defaultFont = fontSelect.value || s.fontFamily || 'mali';
    const fontScale = (Number(s.fontSize) || 16) / 16;
    const cards = pagesEl.querySelectorAll('.reader-page-card');
    for (const card of cards) {
      const r = card.getBoundingClientRect();
      if (r.bottom < stageRect.top - 500 || r.top > stageRect.bottom + 500) continue;
      const idx = Number(card.dataset.pageIndex);
      const page = state.pages[idx];
      if (!page || card.classList.contains('is-loading')) continue;
      const canvas = card.querySelector('canvas');
      if (!canvas || card.querySelector('.reader-fallback-img')) continue;
      if (!page.translated && (canvas.dataset.painted === '1' || r.bottom <= stageRect.top || r.top >= stageRect.bottom)) continue;
      const expectedSig = buildPageRenderSig(page, state.showOriginal, s, defaultFont, fontScale);
      if (canvas.dataset.painted !== '1' || canvas.dataset.bubblesSig !== expectedSig || canvas.style.display === 'none') {
        paintPageCanvas(canvas, page);
      }
    }
  }

  // ─── RENDER READER (WEBTOON vs MANGA PAGED + END-OF-CHAPTER NEXT LINK) ────

  let lazyIO = null;
  function lazyObserve(canvas, page) {
    canvas._page = page;
    if (!lazyIO) {
      lazyIO = new IntersectionObserver((entries) => {
        for (const e of entries) {
          const c = e.target.querySelector('.reader-canvas');
          if (e.isIntersecting && c?.isConnected && !e.target.classList.contains('is-loading')) {
            if (c.dataset.painted !== '1' && c._page) paintPageCanvas(c, c._page);
          }
        }
        pruneOffscreenCanvases(null, MAX_PAINTED_CANVASES);
      }, { root: stageEl || null, rootMargin: '850px 0px' });
    }
    lazyIO.observe(canvas.closest('.reader-page-card'));
  }

  function translatedLabel(page) {
    if (!page.bubbles?.length) return '✅ ตรวจแล้ว (ไม่มีบทพูด)';
    return (page.translationRunAt ? '✅ แปลรอบใหม่แล้ว (' : '✅ แปลแล้ว (') + page.bubbles.length + ' บับเบิล)';
  }

  function buildReaderPageCard(idx, page, isPaged, mode) {
    const card = document.createElement('div');
    card.className = 'reader-page-card';
    card.dataset.pageIndex = idx;

    const statusText = state.translatingSet.has(page.id)
      ? '⏳ กำลังแปล...'
      : page.translated
        ? (page.bubbles?.length ? translatedLabel(page) : '✅ ตรวจแล้ว (ไม่มีบทพูด)')
        : page.translationDraft ? `⚠️ เหลือ ${page.translationDraft.missing.length} กล่องคำพูด` : 'ยังไม่แปล';

    card.innerHTML = `
      <div class="reader-page-bar">
        <span>หน้า <em class="pg-num-label" style="font-style:normal;">${idx + 1} / ${state.pages.length}</em> • <b id="pgStatus_${idx}">${statusText}</b></span>
        <div class="reader-page-actions">
          <button class="mini-btn" data-action="translate" data-idx="${idx}">⚡ แปลหน้านี้</button>
          <button class="mini-btn" data-action="edit" data-idx="${idx}">✏️ แก้บับเบิล</button>
        </div>
      </div>
      <div class="reader-page-loader"><span class="reader-spinner"></span><span>กำลังโหลดภาพหน้า ${idx + 1}...</span></div>
      <canvas id="readerCanvas_${idx}" class="reader-canvas"></canvas>
    `;

    const canvas = card.querySelector('canvas');
    canvas.width = 0;
    canvas.height = 0;
    canvas.dataset.painted = '0';
    if (page.width > 0 && page.height > 0) {
      const ratioStr = (page.width / page.height).toFixed(5);
      canvas.dataset.ratio = ratioStr;
      canvas.style.aspectRatio = ratioStr;
      canvas.style.minHeight = '';
    } else {
      canvas.style.minHeight = '320px';
    }
    if (isPaged) paintPageCanvas(canvas, page);
    else lazyObserve(canvas, page);

    card.querySelector('[data-action="translate"]').addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.restarting || cloudBusy()) return;
      translateSinglePage(idx, Boolean(state.pages[idx]?.translated)).catch(err => showToast(String(err.message || err), 4000));
    });
    card.querySelector('[data-action="edit"]').addEventListener('click', (e) => {
      e.stopPropagation();
      openBubbleEditor(idx, e.currentTarget.dataset.bubble || null);
    });

    let holdTimer, startPoint, peek, blockClick = false;
    const release = () => {
      clearTimeout(holdTimer);
      startPoint = null;
      if (peek) { peek.width = 0; peek.height = 0; peek.remove(); peek = null; }
    };
    canvas.addEventListener('pointerdown', e => {
      release();
      blockClick = false;
      if (e.button !== 0 || state.showOriginal) return;
      const rect = canvas.getBoundingClientRect();
      const x = 1000 * (e.clientX - rect.left) / rect.width;
      const y = 1000 * (Number(canvas.dataset.tileTop || 0) + Number(canvas.dataset.tileHeight || 1)*(e.clientY - rect.top) / rect.height);
      const b = page.bubbles?.find(b => !b.hidden && x >= b.xmin && x <= b.xmax && y >= b.ymin && y <= b.ymax);
      if (!b) return;
      startPoint = {x:e.clientX,y:e.clientY};
      const pointerId = e.pointerId;
      holdTimer = setTimeout(async () => {
        const held = startPoint;
        let img;
        try { img = await ensurePageImage(page); } catch { return; }
        if (!held || held !== startPoint || !canvas.isConnected) return;
        blockClick = true;
        if (canvas.hasPointerCapture(pointerId) === false) { try { canvas.setPointerCapture(pointerId); } catch {} }
        peek = document.createElement('canvas');
        peek.className = 'reader-peek';
        const sx = img.naturalWidth*b.xmin/1000, sy = img.naturalHeight*b.ymin/1000;
        const w = img.naturalWidth*(b.xmax-b.xmin)/1000, h = img.naturalHeight*(b.ymax-b.ymin)/1000;
        peek.width = Math.max(1, Math.min(900, Math.round(rect.width*(b.xmax-b.xmin)/1000*2)));
        peek.height = Math.max(1, Math.min(1600, Math.round(peek.width*h/w)));
        peek.getContext('2d').drawImage(img,sx,sy,w,h,0,0,peek.width,peek.height);
        Object.assign(peek.style, {left:canvas.offsetLeft+rect.width*b.xmin/1000+'px',top:canvas.offsetTop+rect.height*b.ymin/1000+'px',
          width:rect.width*(b.xmax-b.xmin)/1000+'px',height:rect.height*(b.ymax-b.ymin)/1000+'px'});
        card.appendChild(peek);
        overlay.querySelector('.peek-edit')?.remove();
        const edit = document.createElement('button');
        edit.type = 'button'; edit.className = 'mini-btn peek-edit'; edit.textContent = 'แก้ตรงนี้';
        edit.style.left = Math.max(8,Math.min(innerWidth-105,e.clientX-30))+'px';
        edit.style.top = Math.max(80,Math.min(innerHeight-120,e.clientY+22))+'px';
        edit.onclick = () => { edit.remove(); openBubbleEditor(idx,b.id); };
        overlay.appendChild(edit);
        setTimeout(() => edit.remove(), 8000);
      }, 450);
    });
    canvas.addEventListener('pointermove', e => { if(startPoint && Math.hypot(e.clientX-startPoint.x,e.clientY-startPoint.y)>8) release(); });
    for (const type of ['pointerup','pointercancel','pointerleave','lostpointercapture']) canvas.addEventListener(type,release);
    canvas.addEventListener('contextmenu', e => { if (startPoint || blockClick) e.preventDefault(); });
    canvas.addEventListener('click', (e) => {
      if (blockClick) { blockClick = false; e.preventDefault(); return; }
      if (readerMore.open) return;
      comfort.click(e, canvas, page, idx, () => {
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
        } else if (getSettings().tapToScroll && stageEl) {
          const sr = stageEl.getBoundingClientRect();
          const relY = sr.height > 0 ? (e.clientY - sr.top) / sr.height : 0.5;
          if (relY > 0.66) {
            stepViewportPage(1);
            return;
          }
          if (relY < 0.22) {
            stepViewportPage(-1);
            return;
          }
        }
        setReaderBarsVisible(overlay.classList.contains('chrome-hidden'));
        drawer.classList.remove('open');
      });
    });

    return card;
  }

  function renderEndNextCard(isPaged) {
    pagesEl.querySelectorAll('.next-chapter-card').forEach((el) => el.remove());
    if (isPaged && state.currentPageIndex !== state.pages.length - 1) return;

    const streamMore = hasMoreStreamImages();
    const nextUrl = state.chapter?.nextChapterUrl || '';
    const nextBox = document.createElement('div');
    nextBox.className = 'next-chapter-card';
    nextBox.innerHTML = `
      <strong>${streamMore ? 'พร้อมโหลดและแปลรูปถัดไปไม่จำกัด' : 'อ่านจบตอนแล้ว • เปิดตอนถัดไปได้ไม่จำกัด'}</strong>
      ${streamMore ? '<button id="btnReaderStreamNextCard" type="button" class="next-chapter-auto-btn">🖼️ ดูรูปต่อไป (โหลดเพิ่มไม่จำกัด) →</button>' : (nextUrl ? '<button id="btnReaderAutoNext" class="next-chapter-auto-btn">📖 อ่านตอนถัดไปทันที →</button>' : '')}
      <div class="input-row" style="margin-top:8px;">
        <input id="readerNextChapterUrl" type="url" class="text-input" placeholder="วางลิงก์ตอนถัดไปที่นี่...">
        <button id="btnReaderOpenNext" class="btn btn-primary btn-sm">อ่านต่อ →</button>
      </div>
    `;
    const picker = document.createElement('div');
    picker.className = 'chapter-picker';
    renderChapterPicker(picker,state.chapter?.sourceUrl,state.chapterLinks,selectChapter);
    nextBox.querySelector('.input-row').before(picker);
    pagesEl.appendChild(nextBox);
    if (streamMore) {
      nextBox.querySelector('#btnReaderStreamNextCard')?.addEventListener('click', () => {
        loadNextStreamImage({ autoTranslate: true, jumpToNew: true });
      });
    } else if (nextUrl) {
      nextBox.querySelector('#btnReaderAutoNext')?.addEventListener('click', () => {
        closeReader();
        onOpenNextUrl?.(nextUrl, state.series?.id);
      });
    }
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

  function appendStreamPageCards(startIdx) {
    const mode = modeSelect.value || 'webtoon';
    const isPaged = mode !== 'webtoon';
    if (isPaged) return;
    pagesEl.querySelectorAll('.reader-page-card').forEach((card) => {
      const idx = Number(card.dataset.pageIndex);
      const lbl = card.querySelector('.pg-num-label');
      if (lbl && !Number.isNaN(idx)) lbl.textContent = `${idx + 1} / ${state.pages.length}`;
    });
    const endCard = pagesEl.querySelector('.next-chapter-card');
    for (let idx = startIdx; idx < state.pages.length; idx++) {
      const page = state.pages[idx];
      if (!page) continue;
      const card = buildReaderPageCard(idx, page, false, mode);
      if (endCard) pagesEl.insertBefore(card, endCard);
      else pagesEl.appendChild(card);
    }
    renderEndNextCard(false);
  }

  function renderReaderView() {
    alignment = null;
    if (lazyIO) { lazyIO.disconnect(); lazyIO = null; }
    pagesEl.querySelectorAll('canvas').forEach((c) => {
      c._paintToken = (c._paintToken || 0) + 1;
      c.width = 0;
      c.height = 0;
    });
    const mode = modeSelect.value || 'webtoon';
    stripWindows.clear();
    pagesEl.innerHTML = '';

    const isPaged = mode !== 'webtoon';
    pagesEl.classList.toggle('mode-paged', isPaged);
    syncSeamlessClass();
    if (pagedNavEl) pagedNavEl.style.display = isPaged ? 'flex' : 'none';
    btnPrev.style.display = isPaged ? 'inline-flex' : 'none';
    btnNext.style.display = isPaged ? 'inline-flex' : 'none';

    const indices = isPaged
      ? [state.currentPageIndex]
      : state.pages.map((_, idx) => idx);

    const frag = document.createDocumentFragment();
    for (const idx of indices) {
      const page = state.pages[idx];
      if (!page) continue;
      frag.appendChild(buildReaderPageCard(idx, page, isPaged, mode));
    }
    pagesEl.appendChild(frag);

    renderEndNextCard(isPaged);
    updateSubtitle();
  }

  function stepPage(delta) {
    const next = state.currentPageIndex + delta;
    if (next < 0) {
      showToast('อยู่หน้าแรกแล้ว');
      return;
    }
    if (next >= state.pages.length) {
      if (hasMoreStreamImages()) {
        loadNextStreamImage({ autoTranslate: true, jumpToNew: true });
        return;
      }
      if (comfort.prefs.continuous && !state.chapter?.streamMode) {
        comfort.flow.go(1, true);
        if (state.autoScrollActive) stopAutoScroll();
        return;
      }
      if (state.autoScrollActive) stopAutoScroll();
      showToast('อ่านจบตอนแล้ว! วางลิงก์ตอนถัดไปด้านล่างได้เลย');
      return;
    }
    state.currentPageIndex = next;
    state.chapter.pageOffset = 0;
    if (modeSelect.value !== 'webtoon') stageEl.scrollTop = 0;
    renderReaderView();
    saveReadingProgress().catch(() => {});
    if (state.realtimeScanActive) enqueueRealtimeWindow(next);
    if (state.pages[next] && needsTranslation(state.pages[next]) && state.chapter?.streamMode && !state.queueRunning && !state.translatingSet.has(state.pages[next].id)) {
      translateSinglePage(next, false).catch(() => {});
    }
    if (state.autoStreamNext && next >= state.pages.length - 1 && hasMoreStreamImages()) {
      prefetchNextStreamPage();
    }
  }

  // ─── UNLIMITED TRANSLATION QUEUE (With Smart Rate-Limit Backoff) ─────────

  async function translateSinglePage(idx, force = false, allowFallbackOcr = false, nextIdx = -1, restyle = false) {
    const page = state.pages[idx];
    if (!page) return false;
    const generation = state.readerGeneration;
    const requestedStyle = styleKey();
    const samePage = () => generation === state.readerGeneration && state.pages[idx]?.id === page.id && state.translatingSet === translatingSet;
    const isCurrent = () => samePage() && requestedStyle === styleKey() && series.sourceLang === state.series?.sourceLang;
    const chapter=state.chapter, series=scopedSeries(state.series,chapter);
    const translatingSet = state.translatingSet;
    if (translatingSet.has(page.id)) return false;
    if (!needsTranslation(page) && !force) return true;
    const fresh = state.restarting && force && !restyle;
    // A paused reset must still bypass old OCR and phrase caches on resume.
    const newPass = !restyle && (fresh || (page.translationRunAt && !page.translated));
    if (newPass) force = true;
    const rescuingLegacyZero = page.translated && needsTranslation(page);

    const settings = {...getSettings()};
    if (quality.value) settings.translationMode=quality.value;
    const statusEl = document.getElementById(`pgStatus_${idx}`);
    translatingSet.add(page.id);
    state.activeTranslatingPageIndex = idx;
    state.activeTranslatingStage = 'กำลังโหลดภาพ...';
    updateSubtitle();
    if (statusEl) statusEl.textContent = '⏳ กำลังโหลดภาพ...';

    let idleTimer, rejectStall, accepting = true;
    const attemptController = new AbortController();
    pageRequests.add(attemptController);
    const stalled = new Promise((_, reject) => { rejectStall = reject; });
    attemptController.signal.addEventListener('abort', () => {
      if (accepting) rejectStall(new DOMException('หยุดการแปล', 'AbortError'));
    }, {once:true});
    const heartbeat = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        accepting = false;
        attemptController.abort();
        rejectStall(Object.assign(new Error('ตัวอ่านภาพไม่ตอบสนอง จะลองแปลหน้านี้ใหม่'), {code:'TIMEOUT'}));
      }, 120000);
    };
    const onProgress = msg => {
      if (!accepting || !isCurrent()) return;
      heartbeat();
      state.activeTranslatingStage = msg;
      if (statusEl) statusEl.textContent = `⏳ ${msg}`;
      // Slice progress changes only the current stage. Rebuilding every page
      // tile and recalculating language reports here stalls long chapters.
      const stage = `แปลหน้า ${idx+1}/${state.pages.length} • ${msg}`;
      if (progressSummaryEl) progressSummaryEl.textContent = stage;
      if (statusVerdictSub && statusSheet?.classList.contains('open')) statusVerdictSub.textContent = 'กำลัง'+stage;
    };
    try {
      heartbeat();
      const reuse = restyle && !page.translationDraft && page.bubbles?.length &&
        page.bubbles.every(b=>b.original?.trim() || b.manual);
      const liveRead = (state.realtimeScanActive || state.queueRunning || fresh) && Math.abs(idx-getVisiblePageIndex())<=aheadCount();
      // Warm the same OCR worker while the page image and local context load.
      // Do not wake it for already translated, partial, or economy-mode pages.
      if ((liveRead || !state.queueRunning) && !reuse && (!force || newPass) && !allowFallbackOcr && !page.translationDraft
        && !economy() && translationOnline() && (settings.ocrEngine || 'paddle') === 'paddle') {
        warmReaderOcr?.({sourceLang:series.sourceLang || settings.sourceLang, sourceUrl:chapter.sourceUrl || '',
          titleHint:[series.title,chapter.title].join(' '),workerUrl:settings.workerUrl,
          signal:attemptController.signal,onProgress});
      }
      const [decodedImage, glossary, voices] = await Promise.race([
        Promise.all([reuse ? null : ensurePageImage(page), getGlossary(series.id), getVoicePairs(series.id,chapter)]), stalled
      ]);
      if (!isCurrent()) return false;
      const src = page.imageBlob || page._runtimeBlob || page.imageUrl;

      let pendingWrite = Promise.resolve();
      const onCheckpoint = draft => {
        // The final result follows immediately, with the language pass applied.
        // Avoid writing and painting a complete unpolished copy first.
        if (!accepting || !isCurrent() || (!draft.missing?.length && !draft.nextSlice)) return Promise.resolve();
        heartbeat();
        pendingWrite = pendingWrite.then(async () => {
          if (!accepting || !isCurrent() || page.translated) return;
          const partial = { ...page, translated: false, reviewEmpty: false, bubbles: draft.ready, translationDraft: draft, watermarks: draft.watermarks };
          const stored=await savePage({ ...partial, imageBlob: page.imageUrl ? null : page.imageBlob });
          if (isCurrent()) {
            Object.assign(page,partial,{updatedAt:stored.updatedAt});
            const canvas=document.getElementById(`readerCanvas_${idx}`);
            if (draft.ready?.length && canvas && (modeSelect.value!=='webtoon' || isCardNearViewport(canvas.closest('.reader-page-card'),200))) {
              // Render the validated lines immediately. The unreadable regions
              // stay in the draft and the page is NOT counted as complete.
              paintPageCanvas(canvas,page).catch(()=>{});
            }
          }
        });
        return pendingWrite;
      };
      const prevContext = [...priorContext, ...dialogueContext(state.pages.slice(Math.max(0,idx-3),idx))].slice(-8);
      const queueGeneration = state.queueGeneration;
      const nextImage = async () => {
        const live = () => isCurrent() && state.queueGeneration===queueGeneration && !state.cancelQueue
          && (state.queueRunning || state.restarting || state.realtimeBusy && state.realtimeScanActive);
        if (!live() || economy() || !allowPrefetch()) return null;
        if (IS_MOBILE_READER && decodedImage?.naturalWidth * decodedImage?.naturalHeight > MAX_CANVAS_PIXELS) return null;
        const eligible = i => i!==idx && needsTranslation(state.pages[i])
          && !state.pages[i].translationDraft && !state.pages[i].reviewEmpty && !state.translatingSet.has(state.pages[i].id);
        // Choose at the instant translation begins, not at enqueue time. A
        // reader who jumps ahead gets the new visible page pre-scanned first.
        // A full restart visits pages in chapter order even when the reader scrolls.
        const near=fresh ? undefined : nextReadingTarget(state.pages.map((_,i)=>i),getVisiblePageIndex(),aheadCount(),eligible);
        const chosen=near ?? (eligible(nextIdx)?nextIdx:undefined);
        if (chosen===undefined) return null;
        const img=await ensurePageImage(state.pages[chosen]);
        return live() && eligible(chosen)?img:null;
      };
      const detailedScan = Boolean(rescuingLegacyZero || page.engineUsed === 'verified_blank' || page.reviewEmpty || state.pageErrors.has(page.id)
        || page.translationDraft || queueTicket?.retryIds?.includes(page.id));
      if (detailedScan && !page.translationDraft) onProgress('กำลังสแกนข้อความแบบละเอียด...');
      const common = {
        previousTurn: state.pages[idx-1]?.translated ? [...(state.pages[idx-1].bubbles || [])].reverse().find(b => !b.hidden && !b.peekOnly && b.role !== 'sfx' && b.kind !== 'sfx') || null : null,
        decodedImage, nextImage: nextIdx >= 0 || state.realtimeScanActive || state.queueRunning ? nextImage : null,
        liveRead,
        sourceLang: series?.sourceLang || settings.sourceLang,
        sourceUrl: chapter?.sourceUrl || '',
        titleHint: [series.title, chapter.title].join(' '),
        seriesTitle: series.title, chapterTitle: chapter.title,
        memory: [earlierRecaps(series,chapter),phrasing(settings),storyMemory(series, settings.learnEdits)].filter(Boolean).join('\n').slice(0,3000), prevContext, glossary,
        economy: economy(), tone: getActiveTone(), style: state.series?.style, portraits:series.portraits, speakerVoices:series.speakerVoices,
        speakerGender: series?.speakerGender || settings.speakerGender || 'auto',
        workerUrl: settings.workerUrl,
        ocrEngine: settings.ocrEngine || 'paddle',
        detailedScan,
        force: force || detailedScan,
        freshRun: newPass && !detailedScan ? page.translationRunAt : undefined,
        // Only the explicit full restart ignores the old partial recognition.
        resume: fresh ? null : page.translationDraft,
        scenePass:!!comfort.prefs.scene,
        verifyCoverage: !page.translationDraft && (comfort.prefs.scene || (force && !fresh && Boolean(page.bubbles?.length))),
        onProgress, voices, onCheckpoint, readingMode:modeSelect.value,
        allowFallbackOcr: allowFallbackOcr || Boolean(!fresh && page.translationDraft?.missing?.length && nextIdx < 0 && !state.queueRunning),
        signal:attemptController.signal
      };
      const result = await Promise.race([stalled, reuse ? restylePage(page,common)
        : translateWithReview({src, common, settings, isCurrent})]);
      if (!isCurrent()) return false;
      const canClearLegacyFallback = force && !restyle && Boolean(page.bubbles?.length)
        && !page.bubbles.some(b => b.manual)
        && page.bubbles.every(b => String(b.id || '').startsWith('sb_'));
      const verifiedBlank = result.verifiedBlank === true && result.bubbles?.length === 0 && !result.draft
        && (!page.bubbles?.length || canClearLegacyFallback)
        && !page.translationDraft?.ready?.length && !page.translationDraft?.missing?.length;
      if (!verifiedBlank && !result.bubbles?.length && !result.draft && !page.bubbles?.length && !page.translationDraft) {
        const pending={...page,translated:false,reviewEmpty:true};
        await savePage(pending);
        if (!isCurrent()) return false;
        Object.assign(page,pending);
        await saveReadingProgress();
        onLibraryChanged?.();
        throw Error('ไม่พบข้อความ กรุณาตรวจสอบในสถานะตอน');
      }
      if (!verifiedBlank && !result.bubbles?.length && !result.draft) throw Error(page.translated ? 'ไม่พบข้อความ คงคำแปลเดิมไว้' : 'ยังอ่านคำพูดไม่ครบ กรุณาลองใหม่');
      if (!reuse) restoreDialogueSpeakers(result.bubbles || [], page.bubbles || []);
      if (settings.learnEdits && !newPass) for(const bubble of result.bubbles || []) {
        if (bubble.manual) continue;
        const learned=matchingCorrection(series, bubble, voices, common.tone);
        if (learned && !glossary.some(g => termInText(g, bubble.original) && !targetInThai(g, learned.target))
          && !meaningChecks(bubble.original, learned.target).length) bubble.thai = learned.target;
      }
      for (const bubble of result.bubbles || []) {
        if (!bubble.manual) bubble.thai = applySpeakerVoice(series, bubble, voices);
      }
      const pageWatermarks = Array.isArray(result.watermarks) ? result.watermarks : (page.watermarks || []);
      if (reuse && result.draft) throw Error('คำแปลใหม่ไม่ครบ คงคำแปลเดิมไว้');
      if (result.draft?.missing?.length) {
        const partial = {
          ...page, reviewEmpty: false, translated: false, updatedAt: Date.now(),
          bubbles: page.translated ? page.bubbles : result.bubbles,
          watermarks: pageWatermarks, width: result.width || page.width,
          height: result.height || page.height, translationDraft: result.draft
        };
        await savePage({ ...partial, imageBlob: page.imageUrl ? null : page.imageBlob });
        if (!isCurrent()) return false;
        Object.assign(page, partial);
        const canvas = document.getElementById(`readerCanvas_${idx}`);
        if (canvas?.dataset.painted === '1') await paintPageCanvas(canvas, page);
        throw Object.assign(new Error(`ยังเหลือ ${result.draft.missing.length} กล่องคำพูด`), { code: 'THAI_INCOMPLETE' });
      }
      if (!Array.isArray(result.bubbles)
          || result.bubbles.some(b => !isValidTranslatedBubble(b))) {
        throw Object.assign(new Error('ไม่พบคำแปลภาษาไทยที่ยืนยันได้'+(page.translated?' คงคำแปลเดิมไว้':'')), { code: 'THAI_INCOMPLETE' });
      }
      if (!verifiedBlank && !result.bubbles.length && page.translated && page.bubbles?.length) {
        throw Object.assign(new Error('ไม่พบคำแปลภาษาไทยที่ยืนยันได้ คงคำแปลเดิมไว้'), { code: 'THAI_INCOMPLETE' });
      }
      preservePreviousReadings(result.bubbles, page.bubbles || []);
      for (const b of result.bubbles) b.manual ??= false;
      const updated = { ...page, translatedStyle:requestedStyle, reviewEmpty:false, reviewUnavailable:Boolean(result.reviewUnavailable), updatedAt: Date.now(), bubbles: result.bubbles, panels: result.panels?.length ? result.panels : page.panels, watermarks: pageWatermarks, translationDraft: null, translated: true,
        ocrVersion: CURRENT_OCR_VERSION,
        width: result.width || page.width, height: result.height || page.height,
        engineUsed: verifiedBlank ? 'verified_blank' : 'free_auto' };
      await savePage({ ...updated, imageBlob: page.imageUrl ? null : page.imageBlob });
      if (result.bubbles.length && !reuse) recordTranslatedPages();
      await rememberSpokenExamples(series.id, result.bubbles,chapter);
      if (!isCurrent()) return false;
      state.pageErrors.delete(page.id);
      Object.assign(page, updated, { imageBlob: page.imageBlob || updated.imageBlob });
      try {
        const auto = extractAutoStoryNotes(state.pages, state.series || series, glossary);
        if (guideFor(common.tone).lockTerms && auto.locked.length) {
          for (const term of auto.locked) {
            if (!glossary.some(g => termInText(g, term.source))) {
              await saveGlossaryEntry({ seriesId: series.id, source: term.source, target: term.target, note: 'ล็อกชื่อท่า/สกิลอัตโนมัติ' });
              glossary.push(term);
            }
          }
        }
        if (auto.notes && auto.notes !== state.series?.autoNotes && state.series?.id === series.id) {
          const savedSeries = await saveSeries({ ...state.series, notesFrom:stamp(chapter), autoNotes: auto.notes });
          if (state.series?.id === series.id) state.series = savedSeries;
        }
        if (isCurrent() && !state.series?.genreSuggested && getActiveTone() === 'natural') {
          const texts = state.pages.flatMap(p => (p.bubbles || []).map(b => b.original).filter(Boolean));
          const picks = suggestGenres(texts, ['natural', 'adult_18']);
          if (picks.length && comfort.prefs.autoGenre && picks[0].score > (picks[1]?.score || 0) && allowedTone(picks[0].tone)) {
            const saved = await saveSeries({...state.series,tone:picks[0].tone,genreSuggested:true});
            if (isCurrent()) {
              state.series=saved;
              syncReaderStyleUi(saved.tone);
              showToast('ใช้แนว '+TONE_PRESETS[saved.tone].label+' สำหรับหน้าถัดไป');
            }
          } else if (picks.length) showGenreSuggestion(picks);
        }
      } catch {}

      const canvas = document.getElementById(`readerCanvas_${idx}`);
      if (canvas) {
        const isPaged = (modeSelect.value || 'webtoon') !== 'webtoon';
        if (isPaged || isCardNearViewport(canvas.closest('.reader-page-card'), 1100)) {
          await paintPageCanvas(canvas, page);
        } else {
          releasePageCanvas(canvas);
        }
      }
      if (!isCurrent()) return false;
      if (statusEl) {
        statusEl.textContent = page.bubbles.length
          ? translatedLabel(page)
          : '✅ ตรวจแล้ว (ไม่มีบทพูด)';
      }
      updateSubtitle();
      await saveReadingProgress();
      onLibraryChanged?.();
      return true;
    } catch (err) {
      if (!isCurrent()) return false;
      if (err.name === 'AbortError' && state.cancelQueue) {
        if (statusEl) statusEl.textContent = page.translated ? translatedLabel(page) : 'พักการแปล';
        return false;
      }
      state.pageErrors.set(page.id, String(err?.message || 'แปลไม่สำเร็จ'));
      if (statusEl) statusEl.textContent = page.translated ? '⚠️ คงคำแปลเดิมไว้' : `⚠️ ${err?.message || 'รอลองใหม่'}`;
      throw err;
    } finally {
      pageRequests.delete(attemptController);
      accepting = false;
      clearTimeout(idleTimer);
      translatingSet.delete(page.id);
      if (samePage()) {
        if (state.activeTranslatingPageIndex === idx) {
          state.activeTranslatingPageIndex = -1;
          state.activeTranslatingStage = '';
        }
        updateSubtitle();
        startQueuedTranslation();
      }
    }
  }

  function rememberQueue(reason, until = 0, retryRound = 0, retryIds = null, remaining = remainingChapters) {
    queueTicket = reason ? { reason, until, retryRound, retryIds, remaining: [...remaining] } : null;
    setChapterQueue(state.chapter.id, queueTicket);
  }

  function scheduleQueueResume(reconnected = false) {
    clearTimeout(retryTimer);
    if (!overlay.classList.contains('open') || !queueTicket) return;
    if (!['quota', 'offline', 'running', 'retry'].includes(queueTicket.reason)) return;
    const delay = (queueTicket.reason === 'offline' || !translationOnline()) && !reconnected
      ? 15000
      : Math.max(0, queueTicket.until - Date.now());
    retryTimer = setTimeout(() => {
      if (delay > 2147483647) return scheduleQueueResume();
      if (edOverlay.classList.contains('open') || (document.hidden && !translationOnline())) return;
      queueTicket = getChapterQueue(state.chapter.id);
      if (!queueTicket || !['running','retry','offline','quota'].includes(queueTicket.reason)) return;
      if (queueTicket.until > Date.now()) return scheduleQueueResume();
      if (!state.queueRunning && !pendingJob(state.chapter.id)) translateAllPages(true);
    }, Math.min(delay, 2147483647));
  }

  window.addEventListener('online', () => scheduleQueueResume(true));

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !state.queueRunning) scheduleQueueResume(true);
  });
  window.addEventListener('pageshow', () => { if (!state.queueRunning) scheduleQueueResume(true); });

  function startQueuedTranslation() {
    if (!queueStartRequested || state.translatingSet.size || lockRequestGeneration === state.readerGeneration) return;
    queueStartRequested = false;
    translateAllPages();
  }

  async function translateAllPages(automatic = false) {
    if (state.queueRunning) return runTranslationQueue(automatic);
    const generation = state.readerGeneration;
    if (state.translatingSet.size || lockRequestGeneration === generation) {
      // Ignore duplicate taps during startup, but keep a resume requested while a paused run drains.
      if (state.translatingSet.size || state.cancelQueue) {
        queueStartRequested = true;
        rememberQueue('running');
        btnTranslateAll.textContent = 'กำลังต่อคิว';
      }
      return;
    }
    if (!navigator.locks || !state.chapter) return runTranslationQueue(automatic);
    const chapterId = state.chapter.id;
    lockRequestGeneration = generation;
    try {
      await navigator.locks.request('hanru-translate-' + chapterId, { ifAvailable: true }, async lock => {
        if (generation !== state.readerGeneration) return;
        if (!lock) {
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            if (generation !== state.readerGeneration || state.queueRunning) return;
            queueTicket = getChapterQueue(chapterId);
            scheduleQueueResume();
          }, 5000);
          return showToast('ตอนนี้กำลังแปลอยู่ในอีกแท็บ');
        }
        const saved = await getPagesByChapter(chapterId);
        if (generation !== state.readerGeneration || state.restarting) return;
        const byId = new Map(saved.map(page => [page.id, page]));
        for (const page of state.pages) {
          if (byId.has(page.id)) Object.assign(page, byId.get(page.id));
        }
        queueTicket = getChapterQueue(chapterId);
        await runTranslationQueue(automatic);
      });
    } catch (error) {
      if (generation !== state.readerGeneration) return;
      logIssue(error, 'queue');
      state.queueRunning = false;
      stopEtaTicker();
      rememberQueue('paused');
      updateSubtitle();
      showToast('คิวแปลสะดุด ลองแตะแปลต่ออีกครั้ง');
    } finally {
      if (lockRequestGeneration === generation) lockRequestGeneration = null;
      if (generation === state.readerGeneration) startQueuedTranslation();
    }
  }

  async function runTranslationQueue(automatic) {
    if (submitting || repairGeneration === state.readerGeneration) return;
    if (pendingJob(state.chapter?.id)) return showToast('กำลังแปลตอนนี้บนคลาวด์');
    if (cloudBusy() || state.restarting || !state.pages.length) return;
    const generation = state.readerGeneration;
    const run = ++state.queueGeneration;
    const active = () => generation === state.readerGeneration && run === state.queueGeneration;
    // Allow pausing if already running
    if (state.queueRunning) {
      rememberQueue('paused');
      state.cancelQueue = true;
      state.queueRunning = false;
      stopEtaTicker('หยุดแปลชั่วคราว');
      btnTranslateAll.textContent = 'แปลต่อ';
      showToast('หยุดการแปลชั่วคราวแล้ว (กด "แปลต่อ" ได้ทุกเมื่อ)');
      return;
    }

    const order = state.pages.map((page, idx) => needsTranslation(page) ? idx : -1).filter(idx => idx >= 0);

    // Prefer the visible page, then resume chronological order for continuity.
    const focus = order.indexOf(getVisiblePageIndex());
    if (focus > 0 && !automatic) order.unshift(...order.splice(focus,1));
    if (!order.length) {
      rememberQueue(null);
      showToast('แปลครบทุกหน้าแล้วครับ!');
      return advanceQueue();
    }

    if (queueTicket?.reason !== 'retry' && queueTicket?.until > Date.now()) {
      rememberQueue('quota', queueTicket.until);
      if (!automatic) showToast('บริการจำกัดการแปลชั่วคราว จะลองอีกครั้งเวลา ' +
        new Date(queueTicket.until).toLocaleTimeString('th-TH'));
      updateSubtitle();
      scheduleQueueResume();
      return;
    }
    // Manual requests include review pages. A scheduled retry only revisits transient failures.
    const retryIds = automatic ? queueTicket?.retryIds ?? null : null;
    const targets = retryIds ? new Set(retryIds) : null;
    const retryRound = queueTicket?.retryRound || 0;
    clearTimeout(retryTimer);
    rememberQueue('running', 0, retryRound, retryIds);
    state.queueRunning = true;
    state.cancelQueue = false;
    queueBar.style.display = 'block';
    btnTranslateAll.textContent = 'หยุดแปล';
    // Finish each pass before retrying, so a bad page never blocks the next one.
    let pass = order.filter(idx => !targets || targets.has(state.pages[idx].id));
    startEtaTicker(pass.length);
    let consecutiveNetworkFailures = 0;
    const fallback = new Set();
    const initialMissing = new Map(pass.map(i => [i, state.pages[i].translationDraft?.missing?.length]));
    let sawImageUnavailable = false;
    for (let attempt = 0; attempt < 3 && pass.length; attempt++) {
      if (attempt > 0) {
        if (sawImageUnavailable) resetImageHostRoutes();
        offlineTranslator.retryReaderRoute?.(getSettings().workerUrl);
        sawImageUnavailable = false;
      }
      const retry = [];
      const remaining = [...pass];
      while (remaining.length) {
        if (!active() || state.cancelQueue) break;
        const visible = getVisiblePageIndex();
        const choose = i => needsTranslation(state.pages[i]);
        const idx=nextReadingTarget(remaining,visible,aheadCount(),choose,true);
        if (idx===undefined) break;
        remaining.splice(remaining.indexOf(idx),1);
        if (!translationOnline()) {
          btnTranslateAll.textContent = 'ตรวจเน็ต…';
          const reachable = await checkTranslationConnection(getSettings().workerUrl);
          if (!active()) return;
          btnTranslateAll.textContent = 'หยุดแปล';
          if (!reachable) {
            rememberQueue('offline', 0, retryRound, retryIds);
            if (!automatic) showToast('ติดต่อบริการแปลไม่ได้ จะลองเชื่อมต่ออีกครั้ง');
            state.cancelQueue = true;
            break;
          }
        }
        const next=nextReadingTarget(remaining,visible,aheadCount(),choose,true);
        if (next!==undefined) prefetchNextPages(next-1, economy() ? 1 : 4);
        try {
          const done = await translateSinglePage(idx, false, fallback.has(idx) || attempt === 2, next);
          if (done) consecutiveNetworkFailures = 0;
          if (!done && active() && needsTranslation(state.pages[idx])) retry.push(idx);
        } catch (err) {
          if (!active()) return;
          if (err.code === 'NETWORK_UNAVAILABLE') {
            // Retry the configured Worker if the direct fallback also failed.
            offlineTranslator.retryReaderRoute?.(getSettings().workerUrl);
            // A dropped request on one page should not consume the retry
            // budget for the rest of a chapter. Try another page first.
            if (translationOnline() && ++consecutiveNetworkFailures < 2) {
              if (remaining.length) retry.push(idx);
              else remaining.push(idx);
              continue;
            }
            rememberQueue('offline', 0, retryRound, retryIds);
          } else if (!translationOnline()) rememberQueue('offline', 0, retryRound, retryIds);
          else if (err.status === 429) rememberQueue('quota', Date.now() + 1000 * (err.retryAfter || 15), retryRound, retryIds);
          else {
            // After a scheduled pass with no OCR/draft progress, wait for manual review.
            // Network and service failures still use the normal backoff.
            const stalled = automatic && retryRound > 0 && attempt === 2 &&
              (err.code === 'OCR_RETRYABLE' || (err.code === 'THAI_INCOMPLETE' &&
                state.pages[idx].translationDraft?.missing?.length >= initialMissing.get(idx)));
            if (!stalled && retryableTranslationError(err)) retry.push(idx);
            if (err.code === 'IMAGE_UNAVAILABLE') sawImageUnavailable = true;
            if (err.code === 'TIMEOUT' || err.code === 'OCR_RETRYABLE') fallback.add(idx);
            continue;
          }
          state.cancelQueue = true;
          break;
        }
        if (!active()) return;
        state.queueDoneThisRun++;
        updateEtaDisplay();
      }
      pass = retry;
      if (!active() || state.cancelQueue) break;
    }

    if (!active()) return;
    repaintVisibleTranslatedPages();
    const summary = summarizeTranslation(state.pages);
    const wasCanceled = state.cancelQueue;
    state.queueRunning = false;
    state.activeTranslatingPageIndex = -1;
    state.activeTranslatingStage = '';
    if (wasCanceled && ['offline', 'quota'].includes(queueTicket?.reason)) {
      stopEtaTicker();
      updateSubtitle();
      scheduleQueueResume();
      return;
    }
    const canRetry = !wasCanceled && pass.length > 0 && !summary.complete;
    const moveOn = !wasCanceled && remainingChapters.length > 0;
    if (canRetry) {
      const nextRound = summary.remaining < order.length ? 1 : Math.min(retryRound + 1, 6);
      rememberQueue('retry', Date.now() + Math.min(900000, 30000 * 2 ** (nextRound - 1)), nextRound,
        pass.map(idx => state.pages[idx].id), []);
      if (!moveOn) scheduleQueueResume();
    } else if (summary.complete) rememberQueue(null);
    else rememberQueue('paused', 0, 0, null, []);
    if (!wasCanceled && summary.complete) {
      updateSubtitle();
      stopEtaTicker();
      if (document.hidden && getSettings().backgroundNotify && window.Notification?.permission === 'granted') {
        navigator.serviceWorker?.ready.then(reg => reg.showNotification('Hanru แปลเสร็จแล้ว', {
          body: privateSpace ? 'แตะเพื่อเปิด Hanru' : state.chapter.title, tag: 'hanru-local-'+state.chapter.id, data: {chapter:state.chapter.id}
        })).catch(() => {});
      }
      const report = chapterReport(state.pages,scopedSeries(state.series,state.chapter));
      const hint = report.count ? ' · ควรตรวจ ' + report.count + ' กล่อง' : '';
      showToast(`แปลครบทั้งหมด ${state.pages.length} หน้า${hint}`, 1800);
      if(getSettings().autoSummary && !privateSpace) {
        const {series,chapter,pages}=state;
        try {
          const recap=await analyzeChapter(series,chapter,pages);
          if(state.chapter?.id!==chapter.id) return;
          await storeRecap(series,chapter,recap.summary,recap.warnings);
          refreshRecap(true);
        } catch(e) {showToast('สรุปไม่ได้ · '+e.message);}
        if(state.chapter?.id!==chapter.id) return;
      }
      await advanceQueue();
    } else {
      updateSubtitle();
      // Keep the remaining count in the action button and details in the status sheet.
      stopEtaTicker();
      if (moveOn) showToast('ตอนนี้ยังแปลไม่ครบ เปิดตอนนี้อีกครั้งเพื่อแปลต่อ', 2500);
      if (moveOn) await advanceQueue();
    }
  }

  // ─── INTERACTIVE BUBBLE EDITOR ───────────────────────────────────────────

  async function openBubbleEditor(pageIdx, selectedId = null) {
    const page = state.pages[pageIdx];
    if (!page) return;
    if (state.queueRunning || cloudBusy() || state.restarting || state.translatingSet.has(page.id)) {
      return showToast('หยุดคิวแปลและรอให้หน้านี้แปลเสร็จก่อนแก้ไข');
    }
    if (state.realtimeScanActive) {
      state.realtimeScanActive = false;
      stopRealtimeScanWatchdog();
      syncRealtimeButton();
    }
    edOverlay.classList.remove('reading-comparison');
    edReview.hidden = true;
    reviewSession = null;
    state.editingPageIndex = pageIdx;
    state.editingBubbles = JSON.parse(JSON.stringify(page.bubbles || []));
    for (const b of page.translationDraft?.missing || []) {
      if (!state.editingBubbles.some(old => old.id === b.id)) state.editingBubbles.push({ ...b });
    }
    history.reset(state.editingBubbles);
    state.selectedBubbleId = selectedId || state.editingBubbles[0]?.id || null;
    [state.voices, state.editorTerms] = await Promise.all([getVoicePairs(state.series.id,state.chapter), getGlossary(state.series.id)]);
    state.regionScanMode = false;
    cleanInkBtn.classList.remove('accent');
    portraitBtn.classList.remove('accent');
    delete edSpeakerVoice.dataset.key;
    document.getElementById('btnEdRegionScan').classList.remove('accent');

    edTitle.textContent = `แก้บับเบิล • หน้า ${pageIdx + 1}`;
    edOverlay.classList.add('open');
    await repaintEditor();
  }

  async function repaintEditor(record = true) {
    if (record) history.record(state.editingBubbles);
    const page = state.pages[state.editingPageIndex];
    if (!page) return;
    const s = getSettings();
    const defaultFont = fontSelect.value || s.fontFamily || 'mali';
    const [img] = await Promise.all([ensurePageImage(page), loadPageFonts(state.editingBubbles, defaultFont)]);
    if (page !== state.pages[state.editingPageIndex]) return;

    const maxEdPixels = IS_MOBILE_READER ? 8_000_000 : 16_000_000;
    let scale = Math.min(1, 1200 / Math.max(1, img.naturalWidth), MAX_CANVAS_DIM / Math.max(1, img.naturalWidth, img.naturalHeight));
    const projectedPx = img.naturalWidth * img.naturalHeight * scale * scale;
    if (projectedPx > maxEdPixels) scale *= Math.sqrt(maxEdPixels / projectedPx);
    edCanvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    edCanvas.height = Math.max(1, Math.round(img.naturalHeight * scale));

    const ctx = edCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, edCanvas.width, edCanvas.height);

    const fontScale = (Number(s.fontSize) || 16) / 16;
    if (s.eraseWatermarks !== false && (page.bubbles?.length || page.watermarks?.length)) {
      eraseWatermarksOnCanvas(ctx, page.watermarks, edCanvas.width, edCanvas.height);
    }
    for (const b of layoutBubbles(state.editingBubbles, undefined, img)) {
      if (!b.hidden) {
        drawBubbleOnCanvas(ctx, b, edCanvas.width, edCanvas.height, defaultFont, fontScale);
      }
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
    if (state.regionScanMode) return;
    e.stopPropagation();
    const rect = edStageBox.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const init = { xmin: bubble.xmin, ymin: bubble.ymin, xmax: bubble.xmax, ymax: bubble.ymax };
    let rafId = 0;

    function scheduleRepaint() {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        repaintEditor(false);
      });
    }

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
      delete bubble.eraseLines;
      delete bubble.angleDeg;
      delete bubble.cx;
      delete bubble.cy;
      delete bubble.obbW;
      delete bubble.obbH;
      scheduleRepaint();
    }

    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      repaintEditor();
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function syncInspector() {
    const b = state.editingBubbles.find((item) => item.id === state.selectedBubbleId);
    if (!b) {
      edEmpty.style.display = 'block';
      edForm.style.display = 'none';
      if (edOriginalText) edOriginalText.style.display = 'none';
      return;
    }
    edEmpty.style.display = 'none';
    edForm.style.display = 'flex';
    edOriginalText.style.display = 'block';
    edTitle.textContent = 'แก้บับเบิล • หน้า ' + (state.editingPageIndex+1) + (Number.isFinite(b.confidence) ? ' · OCR ' + Math.round(b.confidence*100)+'%' : '');
    if (document.activeElement !== edOriginalText) edOriginalText.value = b.original || '';
    edRole.value = b.role || 'auto';
    edSpeaker.value = b.speaker || '';
    const profileKey = JSON.stringify([state.series.id,state.chapter?.id,b.id,b.speaker]);
    if (edSpeakerVoice.dataset.key !== profileKey) {
      edSpeakerVoice.dataset.key = profileKey;
      const activeProfile = scopedSeries(state.series,state.chapter);
      edSpeakerVoice.value = speakerVoice(activeProfile, b.speaker);
      const actor = activeProfile.speakerVoices?.find(v=>v.name===b.speaker);
      edPersonality.value = actor?.personality || '';
      edAge.value = actor?.age ?? '';
      renderPortraits();
    }
    edListener.value = b.listener || '';
    const savedPairs=state.voices.filter(p=>p.kind==='voice' && (p.address || p.self || p.relation));
    edPairBox.hidden=!savedPairs.length || !['speech','auto',undefined].includes(b.role);
    edPair.replaceChildren(new Option('เลือกคู่สนทนา…',''));
    for (const pair of savedPairs) {
      const words=[pair.self || 'ตามบริบท',pair.address || 'ตามบริบท'].join(' / ');
      const selected=pair.speaker===b.speaker && pair.listener===b.listener;
      edPair.add(new Option(pair.speaker+' → '+pair.listener+' · '+words,pair.id,false,selected));
    }
    edMood.value = b.mood || '';
    const pairKey = JSON.stringify([b.id, b.speaker, b.listener]);
    if (edRegister.dataset.pair !== pairKey) {
      const pair = state.voices.find(p => p.speaker === b.speaker && p.listener === b.listener);
      edRegister.value = pair?.register || '';
      edRelation.value = pair?.relation || '';
      edSelf.value = pair?.self || '';
      edAddress.value = pair?.address || '';
      edRegister.dataset.pair = pairKey;
    }
    updateMeaning(b);
    const previous = previousReading(b);
    edCompare.hidden = !previous;
    const score = b.languageReview;
    document.getElementById('edReviewHistory').textContent = score?.current === b.thai && score.original === b.original
      ? `คะแนนที่บันทึก · ความหมาย ${score.currentScores[0]}/5 · น้ำเสียง ${score.currentScores[1]}/5` : '';
    if (reviewSession && (reviewSession.b !== b || reviewSession.current !== b.thai)) {
      reviewSession = null;
      edReview.hidden = true;
    }
    if (document.activeElement !== edText) edText.value = b.thai || '';
    const overlaps=document.getElementById('edOverlaps');
    overlaps.replaceChildren();
    const neighbours=regionMatches(state.editingBubbles,b,true).filter(other=>other!==b);
    overlaps.hidden=!neighbours.length && !b.hidden;
    if (neighbours.length || b.hidden) {
      overlaps.textContent='ตรวจกล่องซ้อนก่อนบันทึก';
      for (const item of [b,...neighbours]) {
        const toggle=document.createElement('button');
        toggle.type='button';
        toggle.className='mini-btn';
        toggle.textContent=(item.hidden?'แสดง':'ซ่อน')+(item===b?'กล่องนี้ · ':'กล่องซ้อน · ')+(item.thai || item.original || '').slice(0,50);
        toggle.onclick=()=>{
          item.hidden=!item.hidden;
          repaintEditor();
        };
        overlaps.appendChild(toggle);
      }
    }
    edShape.value = b.shape || 'ellipse';
    edFont.value = b.fontFamily || fontSelect.value || 'mali';
    edBg.value = b.bgColor || 'auto';
  }

  cleanInkBtn.onclick=()=>{
    if (!selectedBubble()) return showToast('เลือกกล่องคำแปลก่อน');
    state.regionScanMode=state.regionScanMode==='cleanup' ? false : 'cleanup';
    cleanInkBtn.classList.toggle('accent',Boolean(state.regionScanMode));
    portraitBtn.classList.remove('accent');
    document.getElementById('btnEdRegionScan').classList.remove('accent');
    if (state.regionScanMode) showToast('ลากกรอบล้อมอักษรเดิมให้เหลือขอบนิดหนึ่ง แล้วตรวจภาพก่อนบันทึก');
  };

  // Region drag-to-retranslate
  edStageBox.addEventListener('pointerdown', (e) => {
    if (!state.regionScanMode) return;
    const cleanup = state.regionScanMode==='cleanup';
    const portrait = state.regionScanMode === 'portrait' ? selectedBubble()?.speaker?.trim() : null;
    const session = state.editingBubbles;
    const cleanupTarget=cleanup && selectedBubble();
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

    async function onUp(event) {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      edMarquee.style.display = 'none';
      if (session !== state.editingBubbles || !edOverlay.classList.contains('open')) return;
      cleanInkBtn.classList.remove('accent');
      portraitBtn.classList.remove('accent');
      state.regionScanMode = false;
      document.getElementById('btnEdRegionScan').classList.remove('accent');

      const w = Math.abs(ex - sx);
      const h = Math.abs(ey - sy);
      if (cleanup) {
        if (event.type==='pointercancel') return;
        const b=selectedBubble();
        if (!b || b!==cleanupTarget || w<4 || h<4) return;
        const box={xmin:Math.min(sx,ex)*1000/rect.width,xmax:Math.max(sx,ex)*1000/rect.width,
          ymin:Math.min(sy,ey)*1000/rect.height,ymax:Math.max(sy,ey)*1000/rect.height};
        if (box.xmax<b.xmin || box.xmin>b.xmax || box.ymax<b.ymin || box.ymin>b.ymax)
          return showToast('ลากกรอบให้แตะกล่องคำแปลที่เลือก');
        if (w*h>.13*rect.width**2 || h>.48*rect.width && w>.16*rect.width)
          return showToast('กรอบใหญ่เกินไป ลองลบทีละบรรทัด');
        b.cleanupRects=[...(b.cleanupRects || []),box];
        await repaintEditor();
        showToast('เก็บรอยแล้ว กดย้อนกลับได้ก่อนบันทึก');
        return;
      }
      if (w < 18 || h < 18) return;

      const normRect = {
        xmin: Math.round((Math.min(sx, ex) / rect.width) * 1000),
        ymin: Math.round((Math.min(sy, ey) / rect.height) * 1000),
        xmax: Math.round((Math.max(sx, ex) / rect.width) * 1000),
        ymax: Math.round((Math.max(sy, ey) / rect.height) * 1000)
      };

      if (portrait) {
        const series = state.series;
        if (!confirm('เก็บภาพที่เลือกของ ' + portrait + ' ในเรื่องนี้และไฟล์สำรองคลังหรือไม่?')) return;
        const canvas = document.createElement('canvas');
        try {
          const img = await ensurePageImage(state.pages[state.editingPageIndex]);
          if (session !== state.editingBubbles || state.series !== series) return;
          const sw = img.naturalWidth * w / rect.width, sh = img.naturalHeight * h / rect.height;
          const scale = Math.min(1,192/Math.max(sw,sh));
          canvas.width = Math.max(1,Math.round(sw*scale));
          canvas.height = Math.max(1,Math.round(sh*scale));
          canvas.getContext('2d').drawImage(img, img.naturalWidth*normRect.xmin/1000,
            img.naturalHeight*normRect.ymin/1000, sw,sh,0,0,canvas.width,canvas.height);
          await storePortrait(series,portrait,canvas.toDataURL('image/jpeg',.82).split(',')[1]);
        } catch { showToast('เก็บภาพไม่สำเร็จ กรุณาตรวจภาพต้นฉบับ'); }
        finally {
          canvas.width = 0;
          canvas.height = 0;
        }
        return;
      }
      const settings = getSettings();

      showToast('กำลังสแกนและแปลเฉพาะจุด...');
      try {
        const page = state.pages[state.editingPageIndex];
        const glossary = await getGlossary(state.series?.id);
        const regionContext = state.editingBubbles.map(sceneLine).slice(-6);
        const src = page.imageBlob || page._runtimeBlob || page.imageUrl;
        const { retranslateRegionOffline } = await import('./translator-offline.js');
        const found = await retranslateRegionOffline(src, normRect, {
          memory:storyMemory(scopedSeries(state.series,state.chapter), settings.learnEdits), portraits:scopedSeries(state.series,state.chapter).portraits,
          sourceLang: state.series?.sourceLang || settings.sourceLang,
          sourceUrl: state.chapter?.sourceUrl || '',
          titleHint: `${state.series?.title || ''} ${state.chapter?.title || ''}`.trim(),
          tone: getActiveTone(), style: state.series?.style,
          speakerGender: state.series?.speakerGender || settings.speakerGender || 'auto',
          glossary, prevContext: regionContext, voices: state.voices,
          workerUrl: settings.workerUrl,
          ocrEngine: settings.ocrEngine || 'paddle'
        });
        if (session!==state.editingBubbles || state.pages[state.editingPageIndex]!==page || !edOverlay.classList.contains('open')) return;
        if (!found.length) {
          showToast('ไม่พบข้อความในกรอบที่เลือก');
          return;
        }
        const next=found[0];
        const matches=regionMatches(session,next);
        if (matches.length>1) return showToast('กรอบทับหลายกล่อง ลากกรอบให้พอดีกับบทพูดเดียว');
        const prior=matches[0];
        if (prior) {
          if (!confirm('แทนคำแปลในกล่องเดิมหรือไม่?\nเดิม · '+(prior.thai || '')+'\nใหม่ · '+next.thai)) return;
          Object.assign(prior,{original:next.original,thai:next.thai,manual:true,aiSuggestion:null,ruleSuggestion:null});
          prior.thai=applySpeakerVoice(scopedSeries(state.series,state.chapter),prior,state.voices);
        } else {
          next.thai=applySpeakerVoice(scopedSeries(state.series,state.chapter),next,state.voices);
          session.push(next);
        }
        state.selectedBubbleId = (prior || next).id;
        await repaintEditor();
        showToast(prior ? 'แทนคำแปลเดิมแล้ว กดย้อนกลับได้' : 'เพิ่มคำแปลใหม่แล้ว');
      } catch (err) {
        showToast(err.message || 'แปลเฉพาะจุดไม่สำเร็จ', 3200);
      }
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });

  // ─── EVENT WIRING ────────────────────────────────────────────────────────

  const autoHideButton = document.getElementById('btnReaderAutoHide');
  const bars = overlay.querySelectorAll('.reader-top, .reader-bottom');
  let hideTimer;
  function syncAutoHide() {
    autoHideButton.setAttribute('aria-checked', String(getSettings().autoHideReaderBars));
  }
  function setReaderBarsVisible(visible) {
    overlay.classList.toggle('chrome-hidden', !visible);
    for (const bar of bars) bar.inert = !visible;
    scheduleBarHide();
  }
  function scheduleBarHide() {
    clearTimeout(hideTimer);
    if (autoHideButton.getAttribute('aria-checked') !== 'true' ||
        !overlay.classList.contains('open') || overlay.classList.contains('chrome-hidden')) return;
    hideTimer = setTimeout(() => {
      if (readerMore.open || overlay.querySelector('dialog[open]') || [drawer, statusSheet, effectsSheet, settingsModal, edOverlay]
          .some(panel => panel?.classList.contains('open')) ||
          overlay.querySelector('input:focus, textarea:focus, select:focus, button:focus-visible')) return;
      setReaderBarsVisible(false);
    }, 3000);
  }
  autoHideButton.addEventListener('click', () => {
    const enabled = autoHideButton.getAttribute('aria-checked') !== 'true';
    saveSettings({ autoHideReaderBars: enabled });
    syncAutoHide();
    if (enabled) showToast('แตะกลางภาพเพื่อแสดงแถบเครื่องมือ');
  });
  overlay.addEventListener('click', scheduleBarHide, true);
  overlay.addEventListener('focusout', scheduleBarHide);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !overlay.classList.contains('open') || document.querySelector('dialog[open]')) return;
    if (edOverlay?.classList.contains('open')) return;
    if (settingsModal?.classList.contains('open')) { closeSettingsModal(); return; }
    if (effectsSheet?.classList.contains('open')) { closeEffectsSheet(); return; }
    if (statusSheet?.classList.contains('open')) { closeStatusSheet(); return; }
    if (drawer?.classList.contains('open')) { drawer.classList.remove('open'); return; }
    if (overlay.classList.contains('chrome-hidden')) setReaderBarsVisible(true);
  });

  btnClose.addEventListener('click', closeReader);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && overlay.classList.contains('open')) {
      captureOffset();
      saveReadingProgress().catch(() => {});
    }
  });
  const dock = overlay.querySelector('.reader-bottom');
  new ResizeObserver(() => {
    if (dock.offsetHeight) overlay.style.setProperty('--reader-dock-space', (dock.offsetHeight + 12) + 'px');
  }).observe(dock);

  function syncVisibleViewport() {
    const viewport = window.visualViewport;
    if (!viewport || viewport.scale !== 1 || !viewport.height) return;
    overlay.style.setProperty('--reader-visible-top', Math.max(0, viewport.offsetTop) + 'px');
    overlay.style.setProperty('--reader-visible-height', viewport.height + 'px');
  }
  window.visualViewport?.addEventListener('scroll', syncVisibleViewport);
  window.visualViewport?.addEventListener('resize', syncVisibleViewport);
  // Recheck the visible cards after Safari resumes or the viewport rotates.
  let viewportTimer;
  function restoreViewport() {
    clearTimeout(viewportTimer);
    viewportTimer = setTimeout(() => {
      if (document.hidden || !overlay.classList.contains('open')) return;
      syncVisibleViewport();
      pruneOffscreenCanvases(null, MAX_PAINTED_CANVASES);
      repaintVisibleTranslatedPages();
    }, 120);
  }
  window.addEventListener('resize', restoreViewport);
  window.addEventListener('pageshow', restoreViewport);
  document.addEventListener('visibilitychange', restoreViewport);
  let scrollSyncTimer = null, lastScrollSync = 0;
  stageEl?.addEventListener('scroll', () => {
    if (!overlay.classList.contains('open')) return;
    if (!stillAligned()) alignment = null;
    clearTimeout(scrollSyncTimer);
    const generation = state.readerGeneration;
    clearTimeout(offsetTimer);
    offsetTimer = setTimeout(() => {
      if (generation !== state.readerGeneration) return;
      captureOffset();
      saveReadingProgress().catch(() => {});
    }, 650);
    if (modeSelect.value !== 'webtoon') return;
    const delay = Math.max(0, Math.min(140, 450 - (Date.now() - lastScrollSync)));
    scrollSyncTimer = setTimeout(() => {
      if (generation !== state.readerGeneration || !overlay.classList.contains('open') || modeSelect.value !== 'webtoon') return;
      lastScrollSync = Date.now();
      const nextIdx = getVisiblePageIndex();
      if (nextIdx !== state.currentPageIndex) {
        state.currentPageIndex = nextIdx;
        captureOffset();
        saveReadingProgress().catch(() => {});
        updateSubtitle();
      }
      syncStreamBar();
      repaintVisibleTranslatedPages();
      pruneOffscreenCanvases(null, MAX_PAINTED_CANVASES);
      prefetchNextPages(state.currentPageIndex, economy() ? 1 : 4);
      if (state.realtimeScanActive) enqueueRealtimeWindow(state.currentPageIndex);
      if (comfort.prefs.continuous && !stillAligned()) comfort.flow.reachedEnd();
      if (state.autoStreamNext && !state.loadingNextImage && hasMoreStreamImages()) {
        const distFromBottom = stageEl.scrollHeight - (stageEl.scrollTop + stageEl.clientHeight);
        if (distFromBottom < 700) {
          loadNextStreamImage({ autoTranslate: true, jumpToNew: false });
        }
      }
    }, delay);
  }, { passive: true });

  progressStripEl?.addEventListener('click', openStatusSheet);
  statusBackdrop?.addEventListener('click', closeStatusSheet);
  btnCloseStatusSheet?.addEventListener('click', closeStatusSheet);
  document.getElementById('btnStatusPauseRetry').onclick = () => {
    if (queueTicket?.reason !== 'retry' || state.queueRunning) return;
    clearTimeout(retryTimer);
    rememberQueue('paused');
    closeStatusSheet();
    updateSubtitle();
  };
  btnNextMissing.addEventListener('click', () => {
    const target = nextMissing(summarizeChapterPages(state.pages, {
      translatingIds: state.translatingSet, errorMap: state.pageErrors
    }).items);
    if (!target) return renderReaderStatusSheet();
    closeStatusSheet();
    if (state.autoScrollActive) stopAutoScroll();
    jumpToPage(target.index);
  });
  btnStatusTranslateMissing?.addEventListener('click', () => {
    closeStatusSheet();
    if (!state.queueRunning && ['quota', 'offline'].includes(queueTicket?.reason)) {
      clearTimeout(retryTimer);
      rememberQueue('paused', queueTicket.reason === 'quota' ? queueTicket.until : 0);
      updateSubtitle();
      return;
    }
    if (state.restarting) {
      state.cancelQueue = true;
      cancelPageRequests();
      showToast('กำลังหยุดการแปลใหม่...');
      return;
    }
    if (state.queueRunning) {
      translateAllPages();
      return;
    }
    if (state.realtimeScanActive) {
      state.realtimeScanActive = false;
      syncRealtimeButton();
      stopRealtimeScanWatchdog();
    }
    startRequestedTranslation();
  });
  btnStatusRecheckZero?.addEventListener('click', () => {
    closeStatusSheet();
    runRecheckMissing();
  });
  btnStatusOpenLibrary?.addEventListener('click', () => {
    closeStatusSheet();
    closeReader();
    onOpenLibrary?.();
  });

  btnTranslateAll.addEventListener('click', () => {
    if (cloudBusy()) return submitBackgroundJob();
    if (state.restarting) {
      state.cancelQueue = true;
      cancelPageRequests();
      showToast('กำลังหยุดการแปลใหม่...');
      return;
    }
    if (!state.queueRunning && state.pages.length > 0 && !state.pages.some(needsTranslation)) {
      openStatusSheet();
      return;
    }
    if (state.realtimeScanActive) {
      state.realtimeScanActive = false;
      syncRealtimeButton();
      stopRealtimeScanWatchdog();
    }
    state.currentPageIndex = getVisiblePageIndex();
    startRequestedTranslation();
  });

  btnRealtimeScan?.addEventListener('click', () => {
    if (state.queueRunning || cloudBusy() || state.restarting) {
      return showToast('รอคิวแปลทั้งตอนให้หยุดหรือเสร็จก่อนครับ');
    }
    state.realtimeScanActive = !state.realtimeScanActive;
    syncRealtimeButton();
    if (state.realtimeScanActive) {
      state.realtimeRetryCounts.clear();
      state.realtimeBlockedUntil=0;
      state.cancelQueue=false;
      state.currentPageIndex = getVisiblePageIndex();
      showToast('เปิดโหมดแปลตามการเลื่อนแล้ว (แปล + รีเช็คหน้าค้างอัตโนมัติ)');
      startRealtimeScanWatchdog();
      enqueueRealtimeWindow(state.currentPageIndex);
    } else {
      stopRealtimeScanWatchdog();
      showToast('ปิดโหมดแปลตามการเลื่อนแล้ว');
    }
  });

  const addressStrip = document.getElementById('readerAddressStrip');
  const addressToggle = document.getElementById('btnReaderAddressToggle');
  function syncReaderAddress() {
    addressStrip.hidden = getSettings().hideReaderAddress;
    addressToggle.textContent = addressStrip.hidden ? 'แสดงแถบที่อยู่เว็บ' : 'ซ่อนแถบที่อยู่เว็บ';
    addressToggle.setAttribute('aria-expanded', String(!addressStrip.hidden));
  }
  addressToggle.addEventListener('click', () => {
    saveSettings({ hideReaderAddress: !addressStrip.hidden });
    syncReaderAddress();
  });
  overlay.addEventListener('click', event => {
    if (readerMore.open && (!readerMore.contains(event.target) || event.target.closest('button'))) {
      readerMore.open = false;
    }
  });
  readerMore.addEventListener('keydown', event => {
    if (event.key === 'Escape' && readerMore.open) {
      event.stopPropagation();
      readerMore.open = false;
      readerMore.querySelector('summary').focus();
    }
  });
  readerMore.addEventListener('focusout', event => {
    if (event.relatedTarget && !readerMore.contains(event.relatedTarget)) readerMore.open = false;
  });
  const bgButton = document.getElementById('btnBackgroundJob');
  let submitting = false;
  function syncBackground() {
    bgButton.textContent = backgroundStatus(pendingJob(state.chapter?.id));
    bgButton.disabled = submitting;
  }
  function startRequestedTranslation() {
    const enabled = getSettings().autoBackground;
    const canRunInBackground = enabled && !state.queueRunning && queueTicket?.reason !== 'retry'
      && state.pages.filter(needsTranslation).every(p => p.imageUrl && !p.reviewEmpty && !p.translationDraft && !state.pageErrors.has(p.id));
    if (pendingJob(state.chapter?.id) || canRunInBackground) {
      return submitBackgroundJob();
    }
    if (!state.queueRunning && !queueTicket && state.chapter) rememberQueue('running');
    return translateAllPages();
  }

  bgButton.onclick = submitBackgroundJob;
  async function submitBackgroundJob() {
    const chapter = state.chapter;
    if (!chapter || submitting) return;
    if (pendingJob(chapter.id)) {
      showToast(backgroundStatus(pendingJob(chapter.id)));
      await collectBackground().catch(e=>showToast(e.message));
      return;
    }
    if (cloudBusy() || state.restarting) return showToast('รอให้งานปัจจุบันเสร็จก่อน');
    if (!state.pages.some(needsTranslation)) return showToast('แปลครบทุกหน้าแล้ว');
    if (state.pages.some(p => needsTranslation(p) && !p.imageUrl)) return showToast('ตอนที่นำเข้าจากไฟล์ต้องแปลบนเครื่อง');
    if (!getSettings().ghToken) {
      closeReader();
      document.querySelector('[data-tab="settings"]')?.click();
      document.getElementById('setGhToken')?.focus();
      return showToast('ใส่ GitHub Token ที่มีสิทธิ์ Actions ก่อนส่งงาน');
    }
    if (!confirm('ส่งลิงก์ภาพและลิงก์ตอนให้ GitHub Actions แปลฟรีผ่าน Google Translate หรือไม่? ผลแปลเข้ารหัสและเปิดได้จากอุปกรณ์เดิม ห้ามส่งลิงก์ส่วนตัว')) return;
    const resumeLocal = state.queueRunning || state.realtimeScanActive || ['retry','running','offline'].includes(queueTicket?.reason);
    submitting = true; bgButton.disabled = true;
    state.queueGeneration++;
    state.cancelQueue = true;
    state.queueRunning = false;
    queueStartRequested = false;
    clearTimeout(retryTimer);
    stopEtaTicker();
    // In-flight local callbacks belong to the old set and cannot write into the cloud job.
    state.translatingSet = new Set();
    state.activeTranslatingPageIndex = -1;
    rememberQueue(resumeLocal ? 'running' : null);
    const lang = inferLangFromUrl(chapter.sourceUrl || '', state.series.sourceLang || getSettings().sourceLang, chapter.title);
    try {
      state.realtimeScanActive = false;
      stopRealtimeScanWatchdog();
      syncRealtimeButton();
      await startBackground(chapter,state.pages,lang,getSettings().backgroundNotify,msg=>{
        showToast(msg,6000); if (state.chapter?.id===chapter.id) bgButton.textContent=msg;
      }, styleKey());
    } catch (err) { showToast(err.message,5000); }
    finally {
      submitting=false;
      syncBackground();
      if (state.chapter?.id === chapter.id) {
        updateSubtitle();
        if (resumeLocal && !pendingJob(chapter.id)) scheduleQueueResume();
      }
    }
  }
  window.addEventListener('hanru-job-status', e => {
    if (state.chapter?.id === e.detail.chapterId) { syncBackground(); updateSubtitle(); }
  });
  window.addEventListener('hanru-job-ended',async e=>{
    if (e.detail.chapterId !== state.chapter?.id || !overlay.classList.contains('open')) return;
    const generation = state.readerGeneration;
    const pages = await getPagesByChapter(e.detail.chapterId);
    if (generation !== state.readerGeneration) return;
    const byId = new Map(pages.map(p=>[p.id,p]));
    for (const p of state.pages) if (byId.has(p.id)) Object.assign(p,byId.get(p.id));
    if (state.pages.some(needsTranslation)) {
      rememberQueue('retry', Date.now() + 30000);
      scheduleQueueResume();
    } else rememberQueue(null);
    syncBackground(); updateSubtitle(); repaintVisibleTranslatedPages();
  });
  function runRecheckMissing() {
    drawer?.classList.remove('open');
    closeEffectsSheet();
    closeSettingsModal();
    closeStatusSheet();
    repaintVisibleTranslatedPages();
    const targets = state.pages.filter(needsTranslation);
    if (!targets.length) {
      showToast('✅ ไม่มีหน้าค้าง');
      return;
    }
    if (state.queueRunning || state.translatingSet.size || cloudBusy() || state.restarting) {
      return showToast('กำลังแปลอยู่แล้ว ระบบจะรีเช็คหน้าที่เหลือต่อให้อัตโนมัติ');
    }
    if (state.realtimeScanActive) {
      state.realtimeScanActive = false;
      syncRealtimeButton();
      stopRealtimeScanWatchdog();
    }
    showToast(`🔎 กำลังรีเช็ค ${targets.length} หน้าที่ยังไม่ได้แปล/ไม่พบบทพูด...`, 2800);
    translateAllPages();
  }

  btnReaderDomainRecheck?.addEventListener('click', (e) => {
    e.stopPropagation();
    runRecheckMissing();
  });
  readerSource.addEventListener('click', () => {
    const url = state.chapter?.sourceUrl || '';
    if (!url || !/^https?:\/\//i.test(url)) return;
    closeReader();
    onOpenBrowserUrl?.(url);
  });
  btnReaderTabs?.addEventListener('click', () => {
    closeReader();
    onOpenTabsSwitcher?.();
  });

  document.querySelectorAll('[data-restart-chapter]').forEach(button => button.addEventListener('click', () => {
    if (!state.pages.length || state.restarting || cloudBusy() || submitting) return showToast('รอให้งานปัจจุบันเสร็จก่อน');
    if (queueTicket?.reason !== 'retry' && queueTicket?.until > Date.now()) return showToast('รอให้ครบเวลาที่บริการกำหนดก่อนแปลใหม่');
    if (repairGeneration === state.readerGeneration || pinningGeneration === state.readerGeneration)
      return showToast('รอให้บันทึกภาพเสร็จก่อนเริ่มรอบใหม่');
    if (!confirm('ล้างคำแปลเดิมแล้วแปลใหม่ทั้ง ' + state.pages.length + ' หน้า?\n\nระบบจะเริ่มจาก 0 หน้า รวมถึงหน้าที่เคยแก้เอง ระหว่างรอจะแสดงภาพต้นฉบับ กู้คำแปลเดิมรายหน้าได้ในประวัติแก้ไข 30 วัน')) return;
    readerMore.open = false;
    closeStatusSheet();
    clearTimeout(retryTimer);
    queueStartRequested = false;
    state.queueGeneration++;
    state.queueRunning = false;
    state.cancelQueue = true;
    state.translatingSet = new Set();
    if (pageRequests.size) {
      cancelPageRequests();
      releaseOcrWorker();
      offlineTranslator.releaseTesseractWorker?.();
    }
    rememberQueue('paused',0,0,null,[]);
    retranslateChapter(false);
  }));
  async function beginFreshRound(pages, generation) {
    const current = () => generation === state.readerGeneration;
    const cleared = await resetChapterTranslations(state.chapter,pages,()=>current() && !state.cancelQueue);
    if (!current()) return;
    state.chapter.translatedCount = 0;
    state.pageErrors.clear();
    state.activeTranslatingPageIndex = -1;
    state.activeTranslatingStage = '';
    state.showOriginal = false;
    setDockButton(btnToggleOrig,'ต้นฉบับ',false);
    applyVisualFilters();
    // Keep the objects captured by the card, lazy observer and event handlers.
    // Invalidate pending paints and every tile, including off-screen strips.
    for (const [i,page] of pages.entries()) {
      Object.assign(page,cleared[i]);
      const label = document.getElementById('pgStatus_'+i);
      if (label) label.textContent = 'รอแปลรอบใหม่';
      const canvas = document.getElementById('readerCanvas_'+i);
      if (!canvas) continue;
      releasePageCanvas(canvas);
      if (isCardNearViewport(canvas.closest('.reader-page-card'),850))
        paintPageCanvas(canvas,page);
    }
    updateSubtitle();
    onLibraryChanged?.();
  }

  async function retranslateChapter(restyle) {
    if (state.queueRunning || state.translatingSet.size || cloudBusy() || state.restarting) {
      return showToast('รอการแปลที่กำลังทำงานให้เสร็จก่อน');
    }
    drawer.classList.remove('open');
    if (state.realtimeScanActive) {
      state.realtimeScanActive = false;
      syncRealtimeButton();
      stopRealtimeScanWatchdog();
    }
    const generation = state.readerGeneration;
    const pages = state.pages.slice();
    state.restarting = true;
    state.cancelQueue = false;
    if (btnTranslateAll) {
      btnTranslateAll.textContent = 'หยุดแปล';
      btnTranslateAll.classList.add('accent');
      btnTranslateAll.classList.remove('done');
    }
    if (queueBar) queueBar.style.display = 'block';
    startEtaTicker(pages.length);
    let checked = 0;
    let ready = restyle;
    try {
      if (!restyle) {
        state.activeTranslatingPageIndex = -1;
        state.activeTranslatingStage = '';
        if (progressSummaryEl) progressSummaryEl.textContent = 'กำลังเก็บประวัติและเริ่มรอบใหม่…';
        await beginFreshRound(pages,generation);
        if (generation !== state.readerGeneration) return;
        ready = true;
      } else updateSubtitle();
      for (let idx = 0; idx < pages.length; idx++) {
        if (generation !== state.readerGeneration || state.cancelQueue) break;
        prefetchNextPages(idx, IS_MOBILE_READER ? 1 : 2);
        try {
          if (await translateSinglePage(idx, true, false, idx + 1 < pages.length ? idx + 1 : -1, restyle)) checked++;
        } catch (err) {
          if (generation !== state.readerGeneration) break;
          if (err.status === 429) {
            rememberQueue('quota', Date.now() + 1000 * (err.retryAfter || 15));
            state.cancelQueue = true;
            break;
          }
        }
        if (generation === state.readerGeneration) {
          state.queueDoneThisRun++;
          updateEtaDisplay();
        }
      }
      if (generation === state.readerGeneration) {
        if (state.cancelQueue) {
          showToast(`หยุดแปลใหม่แล้ว (อัปเดตไป ${checked}/${pages.length} หน้า)`);
        } else if (restyle) {
          showToast(`อัปเดตคำแปล ${checked}/${pages.length} หน้า • หน้าที่แปลซ้ำไม่สำเร็จยังเก็บของเดิม`, 4500);
        } else {
          const pending = pages.length - checked;
          showToast(`แปลรอบใหม่แล้ว ${checked}/${pages.length} หน้า` +
            (pending ? ` · ค้าง ${pending} หน้า กดแปลต่อเพื่อลองอีกครั้ง` : ''), 4500);
        }
      }
    } catch (error) {
      if (generation !== state.readerGeneration) return;
      const reason = error.name === 'QuotaExceededError' ? 'พื้นที่เก็บประวัติไม่พอ' : error.message;
      showToast(reason + (ready ? '' : ' · ยังไม่ได้ล้างคำแปลเดิม'),5000);
    } finally {
      if (generation === state.readerGeneration) {
        const wasCanceled = state.cancelQueue;
        state.restarting = false;
        state.activeTranslatingPageIndex = -1;
        state.activeTranslatingStage = '';
        if (!restyle && checked===pages.length) rememberQueue(null);
        stopEtaTicker(!ready ? '' : wasCanceled ? 'หยุดแปลใหม่แล้ว' : `อัปเดตแล้ว ${checked}/${pages.length} หน้า`);
        updateSubtitle();
      }
    }
  }
  btnPrev.addEventListener('click', () => stepPage(-1));
  btnNext.addEventListener('click', () => stepPage(1));

  btnStreamPrev?.addEventListener('click', () => {
    if ((modeSelect.value || 'webtoon') !== 'webtoon') {
      stepPage(-1);
      return;
    }
    const cur = Math.max(0, Math.min(state.pages.length - 1, state.currentPageIndex || 0));
    if (cur > 0) jumpToPage(cur - 1);
  });

  btnStreamNext?.addEventListener('click', () => {
    const isPaged = (modeSelect.value || 'webtoon') !== 'webtoon';
    if (isPaged) {
      stepPage(1);
      return;
    }
    const cur = Math.max(0, Math.min(state.pages.length - 1, state.currentPageIndex || 0));
    if (cur < state.pages.length - 1) {
      jumpToPage(cur + 1);
      const targetPg = state.pages[cur + 1];
      if (targetPg && needsTranslation(targetPg) && !state.queueRunning && !state.translatingSet.has(targetPg.id)) {
        translateSinglePage(cur + 1, false).catch(() => {});
      }
    } else {
      loadNextStreamImage({ autoTranslate: true, jumpToNew: true });
    }
  });

  btnStreamAutoNext?.addEventListener('click', () => {
    state.autoStreamNext = !state.autoStreamNext;
    syncStreamBar();
    if (state.autoStreamNext) {
      showToast('เปิดโหลดรูปถัดไปอัตโนมัติไม่จำกัดแล้ว');
      if (hasMoreStreamImages() && !state.loadingNextImage) {
        const isPaged = (modeSelect.value || 'webtoon') !== 'webtoon';
        const nearBottom = isPaged
          ? state.currentPageIndex >= state.pages.length - 1
          : (!stageEl || (stageEl.scrollHeight - (stageEl.scrollTop + stageEl.clientHeight) < 700));
        if (nearBottom) {
          loadNextStreamImage({ autoTranslate: true, jumpToNew: false });
        } else {
          prefetchNextStreamPage();
        }
      }
    } else {
      showToast('ปิดโหลดรูปถัดไปอัตโนมัติแล้ว');
    }
  });

  btnStreamBackWeb?.addEventListener('click', () => {
    const url = state.chapter?.sourceUrl || '';
    if (!url || !/^https?:\/\//i.test(url)) return;
    closeReader();
    onOpenBrowserUrl?.(url);
  });

  btnToggleOrig.addEventListener('click', () => {
    state.showOriginal = !state.showOriginal;
    applyVisualFilters();
    setDockButton(btnToggleOrig, state.showOriginal ? 'ดูแปลไทย' : 'ต้นฉบับ', state.showOriginal);
    repaintAllPaintedCanvases();
  });

  btnDrawerToggle.addEventListener('click', () => drawer.classList.toggle('open'));

  let filterSaveTimer = null;
  const flushFilterSettings = () => {
    if (filterSaveTimer) {
      clearTimeout(filterSaveTimer);
      filterSaveTimer = null;
    }
    saveSettings({
      brightness: Number(brightnessInput.value),
      warmth: Number(warmthInput.value)
    });
    onSettingsChanged?.();
  };
  const scheduleFilterSettings = () => {
    if (filterSaveTimer) clearTimeout(filterSaveTimer);
    filterSaveTimer = setTimeout(flushFilterSettings, 120);
  };

  brightnessInput.addEventListener('input', () => {
    brightnessVal.textContent = `${brightnessInput.value}%`;
    applyVisualFilters();
    scheduleFilterSettings();
  });
  brightnessInput.addEventListener('change', flushFilterSettings);

  warmthInput.addEventListener('input', () => {
    warmthVal.textContent = `${warmthInput.value}%`;
    applyVisualFilters();
    scheduleFilterSettings();
  });
  warmthInput.addEventListener('change', flushFilterSettings);

  modeSelect.addEventListener('change', () => {
    captureOffset();
    savePrefs({readingMode:modeSelect.value});
    renderReaderView();
    alignPage(state.chapter.pageOffset);
    saveReadingProgress().catch(() => {});
    onSettingsChanged?.();
  });

  fontSelect.addEventListener('change', () => {
    savePrefs({fontFamily:fontSelect.value});
    repaintAllPaintedCanvases();
    syncModalFromSettings();
    onSettingsChanged?.();
  });

  // ─── MANGAX AUTO-SCROLL & TOUCH PAUSE ────────────────────────────────────

  const pauseAutoScrollOnTouch = () => {
    if (state.autoScrollActive) {
      state.autoScrollPauseUntil = Date.now() + 2500;
    }
  };
  stageEl?.addEventListener('touchstart', pauseAutoScrollOnTouch, { passive: true });
  stageEl?.addEventListener('pointerdown', pauseAutoScrollOnTouch, { passive: true });
  stageEl?.addEventListener('wheel', pauseAutoScrollOnTouch, { passive: true });

  btnReaderAutoScroll?.addEventListener('click', () => {
    toggleAutoScroll();
  });

  btnAutoScrollPause?.addEventListener('click', () => {
    if (!state.autoScrollActive) return;
    state.autoScrollPaused = !state.autoScrollPaused;
    syncAutoScrollUi();
  });

  btnAutoScrollSlower?.addEventListener('click', () => {
    const s = getSettings();
    const cur = Math.max(2, Math.min(12, Number(s.autoScrollSpeed) || 4));
    const isSmooth = s.autoScrollMode === 'smooth';
    const next = isSmooth ? Math.max(2, cur - 1) : Math.min(12, cur + 1);
    saveSettings({ autoScrollSpeed: next });
    if (state.autoScrollActive) startAutoScroll();
    else syncAutoScrollUi();
    onSettingsChanged?.();
  });

  btnAutoScrollFaster?.addEventListener('click', () => {
    const s = getSettings();
    const cur = Math.max(2, Math.min(12, Number(s.autoScrollSpeed) || 4));
    const isSmooth = s.autoScrollMode === 'smooth';
    const next = isSmooth ? Math.min(12, cur + 1) : Math.max(2, cur - 1);
    saveSettings({ autoScrollSpeed: next });
    if (state.autoScrollActive) startAutoScroll();
    else syncAutoScrollUi();
    onSettingsChanged?.();
  });

  btnAutoScrollStop?.addEventListener('click', () => {
    stopAutoScroll();
  });

  // ─── DIRECT ADDRESS-STRIP TOOLS (STYLE PICKER & EDIT BUBBLE) ───────────

  btnReaderEffectsBtn?.addEventListener('click', openEffectsSheet);
  btnReaderStylePicker?.addEventListener('click', openSettingsModal);
  btnReaderEditPage?.addEventListener('click', () => {
    openBubbleEditor(getVisiblePageIndex());
  });

  // ─── EFFECTS BOTTOM SHEET ────────────────────────────────────────────────

  effectsBackdrop?.addEventListener('click', closeEffectsSheet);
  btnCloseEffectsSheet?.addEventListener('click', closeEffectsSheet);

  function setEffectsTab(tab) {
    const isAll = tab === 'all';
    btnEffectsTabSite?.classList.toggle('active', !isAll);
    btnEffectsTabAll?.classList.toggle('active', isAll);
    if (effectsListSite) effectsListSite.style.display = isAll ? 'none' : 'flex';
    if (effectsListAll) effectsListAll.style.display = isAll ? 'flex' : 'none';
  }

  btnEffectsTabSite?.addEventListener('click', () => setEffectsTab('site'));
  btnEffectsTabAll?.addEventListener('click', () => setEffectsTab('all'));

  effHideBarsToggle?.addEventListener('change', () => {
    const checked = Boolean(effHideBarsToggle.checked);
    saveSettings({ hidePageBars: checked });
    syncSeamlessClass();
    syncModalFromSettings();
    onSettingsChanged?.();
  });

  effAutoScrollConfigBtn?.addEventListener('click', () => {
    if (!effAutoScrollConfigRow) return;
    const isOpen = effAutoScrollConfigRow.style.display !== 'none';
    effAutoScrollConfigRow.style.display = isOpen ? 'none' : 'block';
  });

  effAutoScrollToggle?.addEventListener('change', () => {
    if (effAutoScrollToggle.checked) startAutoScroll();
    else stopAutoScroll();
  });

  btnScrollModeStep?.addEventListener('click', () => {
    saveSettings({ autoScrollMode: 'step' });
    if (state.autoScrollActive) startAutoScroll();
    else syncAutoScrollUi();
    onSettingsChanged?.();
  });

  btnScrollModeSmooth?.addEventListener('click', () => {
    saveSettings({ autoScrollMode: 'smooth' });
    if (state.autoScrollActive) startAutoScroll();
    else syncAutoScrollUi();
    onSettingsChanged?.();
  });

  effAutoScrollSpeedRange?.addEventListener('input', () => {
    const val = Math.max(2, Math.min(12, Number(effAutoScrollSpeedRange.value) || 4));
    saveSettings({ autoScrollSpeed: val });
    if (state.autoScrollActive) startAutoScroll();
    else syncAutoScrollUi();
    onSettingsChanged?.();
  });

  effTapScrollToggle?.addEventListener('change', () => {
    const checked = Boolean(effTapScrollToggle.checked);
    saveSettings({ tapToScroll: checked });
    showToast(checked ? 'เปิดแตะเพื่อเลื่อนหน้าแล้ว' : 'ปิดแตะเพื่อเลื่อนหน้าแล้ว');
    onSettingsChanged?.();
  });

  effEraseWatermarksToggle?.addEventListener('change', () => {
    const checked = Boolean(effEraseWatermarksToggle.checked);
    saveSettings({ eraseWatermarks: checked });
    repaintAllPaintedCanvases();
    showToast(checked ? 'เปิดลบลายน้ำเว็บอัตโนมัติแล้ว' : 'ปิดการลบลายน้ำเว็บแล้ว');
    onSettingsChanged?.();
  });

  btnPresetComfort?.addEventListener('click', () => {
    brightnessInput.value = 85;
    brightnessVal.textContent = '85%';
    warmthInput.value = 18;
    warmthVal.textContent = '18%';
    applyVisualFilters();
    saveSettings({ brightness: 85, warmth: 18 });
    syncEffectsFromSettings();
    onSettingsChanged?.();
    closeEffectsSheet();
    showToast('เปิดโหมดถนอมสายตาแล้ว');
  });

  btnPresetOledSeamless?.addEventListener('click', () => {
    saveSettings({ theme: 'oled', hidePageBars: true, tapToScroll: true });
    syncEffectsFromSettings();
    syncModalFromSettings();
    onSettingsChanged?.();
    closeEffectsSheet();
    showToast('เปิดโหมด OLED Seamless แล้ว');
  });

  btnPresetShowEditBars?.addEventListener('click', () => {
    brightnessInput.value = 100;
    brightnessVal.textContent = '100%';
    warmthInput.value = 0;
    warmthVal.textContent = '0%';
    applyVisualFilters();
    saveSettings({ hidePageBars: false, brightness: 100, warmth: 0 });
    syncEffectsFromSettings();
    syncModalFromSettings();
    onSettingsChanged?.();
    closeEffectsSheet();
    showToast('แสดงแถบคั่นหน้าเพื่อแก้บับเบิลครบทุกหน้าแล้ว');
  });

  // ─── GRADIENT-BORDER SETTINGS MODAL ──────────────────────────────────────

  settingsModalBackdrop?.addEventListener('click', closeSettingsModal);
  btnCloseSettingsModal?.addEventListener('click', closeSettingsModal);

  async function setReaderLanguage(sourceLang) {
    saveSettings({ sourceLang });
    if (state.series) {
      const series = state.series;
      const saved = await saveSeries({ ...series, sourceLang });
      if (state.series === series) state.series = saved;
    }
    onSettingsChanged?.();
  }
  modalLangFromSelect?.addEventListener('change', () => setReaderLanguage(modalLangFromSelect.value));

  btnModalLangSwap?.addEventListener('click', () => {
    setReaderLanguage('auto');
    if (modalLangFromSelect) modalLangFromSelect.value = 'auto';
    showToast('ตั้งค่าตรวจจับภาษาต้นฉบับอัตโนมัติ → ไทย');
  });

  modalEngineSelect?.addEventListener('change', () => {
    const val = modalEngineSelect.value;
    saveSettings({ engine: 'offline', ocrEngine: val === 'tesseract' ? 'tesseract' : 'paddle' });
    onSettingsChanged?.();
  });

  modalToneSelect?.addEventListener('change', () => {
    applyReaderTone(modalToneSelect.value);
  });

  scope?.addEventListener('change', () => {
    btnModalRetranslatePage.textContent = {page:'แปลหน้านี้ใหม่ด้วยแนวนี้',remaining:'แปลหน้าที่ยังเหลือ',chapter:'แปลทั้งตอนใหม่ · เก็บคำที่แก้เอง'}[scope.value];
  });

  document.getElementById('previewStyle')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const idx = getVisiblePageIndex(), page = state.pages[idx];
    const settings = getSettings(), series = state.series, requested = styleKey();
    if (!series || !page) return;
    const current = () => state.pages[getVisiblePageIndex()] === page && requested === styleKey();
    button.disabled = true;
    modalToneSample.textContent = 'กำลังแปลตัวอย่าง…';
    try {
      const result = await restylePage(page,{
        sourceLang:series.sourceLang, titleHint:series.title, sourceUrl:state.chapter.sourceUrl,
        seriesTitle:series.title, tone:getActiveTone(), style:series.style, speakerGender:series.speakerGender,
        memory:storyMemory(scopedSeries(series,state.chapter),settings.learnEdits), glossary:await getGlossary(series.id),
        voices:state.voices, workerUrl:settings.workerUrl, readingMode:modeSelect.value,
        prevContext:dialogueContext(state.pages.slice(Math.max(0,idx-3),idx)).slice(-8)
      },true);
      if (current()) modalToneSample.textContent =
        result.bubbles.map(b=>b.original+'\n'+b.thai).join('\n\n') || 'ยังไม่มีคำแปล';
    } catch (e) { if (current()) modalToneSample.textContent = e.message; }
    finally { button.disabled = false; }
  });

  btnModalRetranslatePage?.addEventListener('click', async () => {
    if (styleLocked()) return showToast('รอให้งานปัจจุบันจบก่อน');
    if (scope.value === 'remaining') {
      closeSettingsModal();
      if (!state.queueRunning) return translateAllPages();
      return showToast('ใช้แนวนี้กับหน้าที่เหลือแล้ว');
    }
    if (state.queueRunning || state.translatingSet.size) return showToast('หยุดคิวและรอให้หน้าปัจจุบันเสร็จก่อนแปลซ้ำ');
    closeSettingsModal();
    if (scope.value === 'chapter') return retranslateChapter(true);
    const idx = getVisiblePageIndex();
    try {
      if (!await translateSinglePage(idx, true, false, -1, true)) return;
      showToast('แปลหน้า ' + (idx+1) + ' ด้วยแนว ' + TONE_PRESETS[getActiveTone()].shortLabel + ' แล้ว');
    } catch (err) { showToast(err?.message || 'แปลใหม่ไม่สำเร็จ', 3500); }
  });

  modalGenderSelect?.addEventListener('change', async () => {
    const val = modalGenderSelect.value || 'auto';
    if (state.series) {
      state.series = await saveSeries({ ...state.series, speakerGender: val });
    }
    const labels = { auto: 'อัตโนมัติ (ตามต้นฉบับ)', male: 'ชาย เฉพาะตัวเอก', female: 'หญิง เฉพาะตัวเอก' };
    showToast(`ตั้งค่าเสียงตัวเอก: ${labels[val] || val}`);
    onSettingsChanged?.();
  });

  btnModalOpenGlossary?.addEventListener('click', () => {
    closeSettingsModal();
    closeReader();
    onOpenGlossary?.();
  });

  btnModalThemeCycle?.addEventListener('click', () => {
    const order = ['dark', 'oled', 'paper'];
    const cur = getSettings().theme || 'dark';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    saveSettings({ theme: next });
    if (modalThemeLabel) modalThemeLabel.textContent = THEME_LABELS[next] || 'Midnight';
    onSettingsChanged?.();
  });

  modalFontSelect?.addEventListener('change', () => {
    const ff = modalFontSelect.value;
    fontSelect.value = ff;
    savePrefs({fontFamily:ff});
    const fz = Number(getSettings().fontSize) || 16;
    if (modalFontMeta) modalFontMeta.textContent = `${fz} · ${FONT_LABELS[ff] || ff}`;
    repaintAllPaintedCanvases();
    onSettingsChanged?.();
  });

  let fontSizeTimer = null;
  const applyFontSizeNow = () => {
    if (fontSizeTimer) {
      clearTimeout(fontSizeTimer);
      fontSizeTimer = null;
    }
    const fz = Math.max(13, Math.min(22, Number(modalFontSizeRange.value) || 16));
    const ff = getSettings().fontFamily || fontSelect.value || 'mali';
    saveSettings({ fontSize: fz });
    if (modalFontMeta) modalFontMeta.textContent = `${fz} · ${FONT_LABELS[ff] || ff}`;
    repaintAllPaintedCanvases();
    onSettingsChanged?.();
  };
  modalFontSizeRange?.addEventListener('input', () => {
    const fz = Math.max(13, Math.min(22, Number(modalFontSizeRange.value) || 16));
    const ff = getSettings().fontFamily || fontSelect.value || 'mali';
    if (modalFontMeta) modalFontMeta.textContent = `${fz} · ${FONT_LABELS[ff] || ff}`;
    if (fontSizeTimer) clearTimeout(fontSizeTimer);
    fontSizeTimer = setTimeout(applyFontSizeNow, 120);
  });
  modalFontSizeRange?.addEventListener('change', applyFontSizeNow);

  modalHideBarsToggle?.addEventListener('change', () => {
    const checked = Boolean(modalHideBarsToggle.checked);
    saveSettings({ hidePageBars: checked });
    syncSeamlessClass();
    syncEffectsFromSettings();
    syncModalFromSettings();
    onSettingsChanged?.();
  });

  btnModalClearHistory?.addEventListener('click', () => {
    if (onClearBrowsingHistory) {
      if (!onClearBrowsingHistory()) return;
    } else {
      if (!confirm('ล้างประวัติ URL ที่ค้นหาไว้ โดยไม่ลบคลังหรือไม่?')) return;
      saveSettings({searchHistory:[]});
      showToast('ล้างประวัติ URL แล้ว');
    }
    if (modalHistoryMeta) modalHistoryMeta.textContent = 'ล้างประวัติแล้ว';
    onSettingsChanged?.();
  });

  btnModalClearTxCache?.addEventListener('click', async () => {
    try {
      const removed = await clearTranslationCaches();
      const remaining = await getCachedTranslationCount();
      if (modalTxCacheCount) {
        modalTxCacheCount.textContent = `${remaining} คำแปลที่เก็บไว้ — อ่านซ้ำแล้วไม่ต้องส่งแปลใหม่`;
      }
      showToast(`ล้างคำแปลที่เก็บไว้แล้ว (${removed} รายการ)`);
      onLibraryChanged?.();
    } catch (err) {
      showToast(err?.message || 'ล้างแคชไม่สำเร็จ');
    }
  });

  // ─── INTERACTIVE BUBBLE EDITOR EVENTS ────────────────────────────────────

  let edRepaintTimer = null;
  let edRepaintRaf = 0;
  let edHistoryTimer = null;
  function clearEditorTimers() {
    if (edRepaintTimer) { clearTimeout(edRepaintTimer); edRepaintTimer = null; }
    if (edRepaintRaf) { cancelAnimationFrame(edRepaintRaf); edRepaintRaf = 0; }
    if (edHistoryTimer) { clearTimeout(edHistoryTimer); edHistoryTimer = null; }
  }
  function releaseEditorCanvas() {
    clearEditorTimers();
    edCanvas.width = 0;
    edCanvas.height = 0;
  }

  document.getElementById('btnEditorCancel').addEventListener('click', () => {
    edOverlay.classList.remove('open');
    releaseEditorCanvas();
    scheduleBarHide();
    scheduleQueueResume();
  });

  document.getElementById('btnEditorSave').addEventListener('click', async () => {
    const page = state.pages[state.editingPageIndex];
    if (!page) return;
    const issues = layoutWarnings(state.editingBubbles);
    if (state.editingBubbles.some(b=>b._overflow)) issues.push('ข้อความอาจล้นกรอบ');
    if (issues.length && !confirm(issues.join(' · ') + '\nบันทึกต่อหรือไม่?')) return;
    const oldBubbles = page.bubbles;
    const keepBlank = page.translated && !oldBubbles.length && !page.translationDraft && !state.editingBubbles.length;
    page.reviewEmpty = !keepBlank && !state.editingBubbles.length;
    const draft = page.translationDraft;
    preservePreviousReadings(state.editingBubbles, page.bubbles || []);
    for (const b of state.editingBubbles) {
      const prior = oldBubbles.find(p=>p.id === b.id);
      if (!prior || prior.thai !== b.thai || prior.original !== b.original || b.cleanupRects?.length) b.manual = true;
    }
    page.bubbles = draft ? state.editingBubbles.filter(isValidTranslatedBubble) : state.editingBubbles;
    if (draft) {
      const missing = state.editingBubbles.filter(b => !isValidTranslatedBubble(b));
      page.translationDraft = missing.length ? { ...draft, missing, ready: page.bubbles } : null;
    }
    page.updatedAt = Date.now();
    page.translated = keepBlank || (!page.translationDraft?.missing?.length && page.bubbles.length > 0 && page.bubbles.every(isValidTranslatedBubble));
    if (page.translationDraft) page.translationDraft.ready = page.bubbles.filter(isValidTranslatedBubble);
    await savePage({ ...page, imageBlob: page.imageUrl ? null : page.imageBlob },
      state.series.title+' · '+state.chapter.title+' หน้า '+(page.index+1));
    rememberPhrasing(oldBubbles,page.bubbles);
    await rememberSpokenExamples(state.series.id, page.bubbles,state.chapter);
    if (getSettings().learnEdits) {
      state.series = await saveSeries({...state.series,corrections:learnCorrections(state.series,oldBubbles,page.bubbles,state.voices,getActiveTone(),state.chapter)});
    }
    await saveReadingProgress();
    edOverlay.classList.remove('open');
    releaseEditorCanvas();
    scheduleBarHide();
    const canvas = document.getElementById(`readerCanvas_${state.editingPageIndex}`);
    if (canvas) await paintPageCanvas(canvas, page);
    const statusEl = document.getElementById(`pgStatus_${state.editingPageIndex}`);
    if (statusEl) statusEl.textContent = page.translated ? translatedLabel(page) : 'ยังแปลไม่ครบ';
    updateSubtitle();
    onLibraryChanged?.();
    showToast('บันทึกการแก้ไขบับเบิลแล้ว!');
    if (state.pages.every(p => !needsTranslation(p))) {
      rememberQueue(null);
      await advanceQueue();
    } else scheduleQueueResume();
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
      textColor: '#111111',
      manualBg: true
    };
    state.editingBubbles.push(nb);
    state.selectedBubbleId = nb.id;
    repaintEditor();
  });

  document.getElementById('btnEdRegionScan').addEventListener('click', (e) => {
    cleanInkBtn.classList.remove('accent');
    portraitBtn.classList.remove('accent');
    state.regionScanMode = state.regionScanMode !== true;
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

  document.getElementById('btnEdDownloadPng').addEventListener('click', async () => {
    const page = state.pages[state.editingPageIndex];
    if (!page) return;
    const src = page.imageBlob || page._runtimeBlob || page.imageUrl;
    const s = getSettings();
    const blob = await renderPageToBlob(src, state.editingBubbles, {
      defaultFont: fontSelect.value || s.fontFamily || 'mali',
      fontScale: (Number(s.fontSize) || 16) / 16,
      mimeType: 'image/png',
      watermarks: page.watermarks || [],
      eraseWatermarks: s.eraseWatermarks !== false
    });
    downloadBlob(blob, `mangathai_page_${state.editingPageIndex + 1}.png`);
    showToast('บันทึกรูป PNG เรียบร้อย!');
  });

  const edCompare = document.getElementById('edCompare');
  const edReview = document.getElementById('edReview');
  let reviewSession = null;
  function previousReading(b) {
    const saved = state.pages[state.editingPageIndex]?.bubbles?.find(p => p.id === b.id);
    const previous = saved?.thai !== b.thai && saved?.thai ? saved.thai : b.previousThai;
    return previous && previous !== b.thai && b.thai ? previous : '';
  }
  edCompare.onclick = async () => {
    const b = selectedBubble();
    const previous = b && previousReading(b);
    if (!previous) return;
    const firstIsNew = Math.random() < 0.5;
    reviewSession = { b, current: b.thai, firstIsNew };
    const variants = firstIsNew ? [b.thai, previous] : [previous, b.thai];
    edReview.replaceChildren();
    const pos = state.editingBubbles.indexOf(b);
    const context = document.createElement('p');
    context.textContent = state.editingBubbles.slice(Math.max(0, pos - 1), pos + 2).map(sceneLine).join(' / ');
    edReview.appendChild(context);
    const scores = [];
    for (const [i, text] of variants.entries()) {
      const line = document.createElement('p');
      line.textContent = (i ? 'B · ' : 'A · ') + text;
      edReview.appendChild(line);
      const fields = [];
      for (const axis of ['ความหมายตรงต้นฉบับ', 'ฟังเป็นเสียงของตัวละคร']) {
        const label = document.createElement('label');
        const select = document.createElement('select');
        select.add(new Option('เลือกคะแนน', ''));
        for (let n = 1; n <= 5; n++) select.add(new Option(String(n), String(n)));
        label.append(axis + ' ', select);
        edReview.appendChild(label);
        fields.push(select);
      }
      scores.push(fields);
    }
    const reveal = document.createElement('button');
    reveal.className = 'mini-btn';
    reveal.textContent = 'ดูผลเปรียบเทียบ';
    reveal.onclick = () => {
      if (scores.flat().some(s => !s.value)) return showToast('ให้คะแนนทั้งสองด้านก่อนดูผล');
      if (b !== selectedBubble() || b.thai !== reviewSession?.current) return;
      const values = scores.map(pair => pair.map(s => Number(s.value)));
      b.languageReview = { original: b.original, previous, current: b.thai, previousScores: values[firstIsNew ? 1 : 0], currentScores: values[firstIsNew ? 0 : 1] };
      reveal.textContent = `คำแปลใหม่คือ ${firstIsNew ? 'A' : 'B'} · ความหมาย ${b.languageReview.currentScores[0]}/5 · น้ำเสียง ${b.languageReview.currentScores[1]}/5`;
      reveal.disabled = true;
    };
    edReview.appendChild(reveal);
    const done = document.createElement('button');
    done.className = 'mini-btn';
    done.textContent = 'กลับไปแก้ข้อความ';
    done.onclick = () => {
      reviewSession = null;
      edReview.hidden = true;
      edOverlay.classList.remove('reading-comparison');
      repaintEditor();
    };
    edReview.appendChild(done);
    edReview.hidden = false;
    edOverlay.classList.add('reading-comparison');
    const img = await ensurePageImage(state.pages[state.editingPageIndex]);
    if (reviewSession?.b === b) edCanvas.getContext('2d').drawImage(img, 0, 0, edCanvas.width, edCanvas.height);
  };
  const edRole = document.getElementById('edRole');
  const edSpeaker = document.getElementById('edSpeaker');
  const edAge = document.getElementById('edAge');
  const edRelation = document.getElementById('edRelation');
  const edSelf = document.getElementById('edSelf');
  const edAddress = document.getElementById('edAddress');
  const edPersonality = document.getElementById('edPersonality');
  const portraitBtn = document.getElementById('edPortrait');
  const portraitList = document.getElementById('edPortraitList');
  portraitBtn.onclick = () => {
    if (!selectedBubble()?.speaker?.trim()) return showToast('กรอกชื่อผู้พูดก่อน');
    cleanInkBtn.classList.remove('accent');
    state.regionScanMode = state.regionScanMode === 'portrait' ? false : 'portrait';
    document.getElementById('btnEdRegionScan').classList.remove('accent');
    portraitBtn.classList.toggle('accent',Boolean(state.regionScanMode));
    if (state.regionScanMode) showToast('ลากกรอบรอบใบหน้าของ ' + selectedBubble().speaker + ' ในภาพด้านบน');
  };
  async function storePortrait(series, name, jpeg) {
    const portraits = setCharacter(series.portraits,state.chapter,name,jpeg ? {jpeg} : null);
    if (jpeg) {
      if (characterHistory(portraits,state.chapter).length > 6) return showToast('เก็บได้ 6 ตัวละครต่อช่วงเรื่อง เลิกใช้ภาพเดิมก่อน');
    }
    const saved = await saveSeries({...series, portraits});
    if (state.series?.id !== series.id) return;
    state.series = saved;
    renderPortraits();
    showToast(jpeg ? 'เก็บภาพอ้างอิงแล้ว' : 'เลิกใช้ภาพอ้างอิงตั้งแต่ตอนนี้แล้ว');
  }
  function renderPortraits() {
    portraitList.replaceChildren();
    for (const ref of characterHistory(state.series.portraits,state.chapter)) {
      const photo = document.createElement('img');
      photo.width = 48;
      photo.alt = ref.name;
      photo.src = 'data:image/jpeg;base64,' + ref.jpeg;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'mini-btn';
      remove.textContent = 'เลิกใช้ภาพ ' + ref.name + ' ตั้งแต่ตอนนี้';
      remove.onclick = () => storePortrait(state.series,ref.name,null).catch(()=>showToast('เลิกใช้ภาพไม่สำเร็จ'));
      portraitList.append(photo,remove);
    }
  }
  const edSpeakerVoice = document.getElementById('edSpeakerVoice');
  document.getElementById('edSaveSpeakerVoice').onclick = async event => {
    const button = event.currentTarget;
    const b = selectedBubble();
    const name = b?.speaker?.trim();
    if (!name || /^(?:unknown|null|speaker|auto|ไม่ทราบ)$/i.test(name)) return showToast('กรอกชื่อผู้พูดก่อน');
    const series = state.series;
    const voice = edSpeakerVoice.value;
    const personality = edPersonality.value.trim();
    if (!edAge.reportValidity()) return;
    const age = edAge.value === '' ? null : edAge.valueAsNumber;
    const speakerVoices = setCharacter(series.speakerVoices,state.chapter,name,voice !== 'auto' || personality || age != null ? {voice,personality,age} : null);
    button.disabled = true;
    try {
      const saved = await saveSeries({...series, speakerVoices});
      if (state.series?.id !== series.id) return;
      state.series = saved;
      if (selectedBubble() === b && name === b.speaker) {
        b.thai = applySpeakerVoice(scopedSeries(saved,state.chapter), b, state.voices);
        await repaintEditor();
      }
      showToast(voice === 'auto' && !personality && age == null ? 'คืนค่าเป็นตามบริบทแล้ว' : 'จำเสียงสำหรับชื่อนี้แล้ว กดบันทึกเพื่อเก็บคำแปล');
    } catch { showToast('บันทึกเสียงผู้พูดไม่สำเร็จ'); }
    finally { button.disabled = false; }
  };
  const edMood = document.getElementById('edMood');
  const edListener = document.getElementById('edListener');
  const edPairBox = document.getElementById('edPairBox');
  const edPair = document.getElementById('edPair');
  // Reuse the unstyled reading when previewing a different pair in this edit.
  const voicePreviews = new WeakMap();
  function previewVoice(b) {
    const prior=voicePreviews.get(b);
    const thai=prior && b.thai===prior.result ? prior.thai : b.thai;
    b.thai=applySpeakerVoice(scopedSeries(state.series,state.chapter),{...b,thai},state.voices);
    edText.value=b.thai || '';
    voicePreviews.set(b,{thai,result:b.thai});
  }
  edPair.onchange=async ()=>{
    const b=selectedBubble();
    const pair=state.voices.find(p=>p.id===edPair.value && p.kind==='voice');
    if (!b || !pair) return syncInspector();
    b.speaker=pair.speaker;
    b.listener=pair.listener;
    if (!b.manual) previewVoice(b);
    await repaintEditor();
  };
  const edRegister = document.getElementById('edRegister');
  for (const [value, label] of Object.entries(roles)) edRole.add(new Option(label, value));
  const selectedBubble = () => state.editingBubbles.find(b => b.id === state.selectedBubbleId);
  function hasSuggestion(b) {
    return Boolean(suggestionFor(b));
  }
  function needsReview(b) {
    return !b.hidden && (hasSuggestion(b) || assessLine(b,scopedSeries(state.series,state.chapter),state.editorTerms).notes.length);
  }
  document.getElementById('edNextRisk').onclick = () => {
    const list = state.editingBubbles;
    const start = list.indexOf(selectedBubble());
    const next = [...list.slice(start+1),...list.slice(0,start)].find(needsReview);
    if (next) {
      state.selectedBubbleId = next.id;
      renderEditorBubbleHandles();
      syncInspector();
      edBubblesLayer.querySelector('.selected')?.scrollIntoView({block:'center'});
    }
  };
  document.getElementById('toggleTones').onclick = event => {
    const options = document.getElementById('toneOptions');
    options.hidden = !options.hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!options.hidden));
  };
  function updateMeaning(b) {
    const activeSeries=scopedSeries(state.series,state.chapter);
    const {level,notes:hints} = assessLine(b,activeSeries,state.editorTerms);
    document.getElementById('edConfidence').textContent = 'ความมั่นใจโดยประมาณ · ' + level + ' (จาก OCR และกฎภาษา)';
    const advice = document.getElementById('edAiAdvice');
    advice.replaceChildren();
    const proposal = suggestionFor(b) || (hints.length && ruleSuggestion(b,activeSeries,state.editorTerms));
    advice.hidden = !proposal;
    if (!advice.hidden) {
      const accept = document.createElement('button');
      accept.type = 'button';
      accept.className = 'mini-btn';
      accept.textContent = (proposal.provider==='rules' ? 'ใช้คำแนะนำจากกฎภาษา · ' : 'ใช้คำแนะนำ AI · ') + proposal.thai;
      accept.onclick = () => {
        if (selectedBubble() !== b || proposal.before!==b.thai || proposal.source!==b.original) return;
        b.thai = proposal.thai;
        delete b.aiSuggestion;
        delete b.ruleSuggestion;
        repaintEditor();
      };
      advice.appendChild(accept);
    }
    document.getElementById('edNextRisk').hidden = !state.editingBubbles.some(other=>other!==b && needsReview(other));
    const tones = document.getElementById('toneOptions');
    tones.replaceChildren();
    const samePair = line => line.preferredTone && line.speaker === b.speaker && line.listener === b.listener;
    const remembered = getSettings().learnEdits && b.speaker && b.listener &&
      (state.editingBubbles.findLast(samePair) || activeSeries.corrections?.find(samePair))?.preferredTone;
    for (const [tone, text] of toneIdeas(b, edRegister.value, remembered)) {
      const button = document.createElement('button');
      button.className = 'mini-btn';
      button.type = 'button';
      button.textContent = tone + ' · ' + text;
      button.onclick = () => {
        if (selectedBubble() !== b) return;
        if (getSettings().learnEdits) b.preferredTone = tone;
        edText.value = text;
        edText.dispatchEvent(new Event('input'));
      };
      tones.append(button);
    }
    document.getElementById('edTones').hidden = !tones.childElementCount;
    const choices = document.getElementById('edAlternatives');
    choices.replaceChildren();
    for (const text of alternatives(b, state.editorTerms)) {
      const button = document.createElement('button');
      button.className = 'mini-btn';
      button.type = 'button';
      button.textContent = 'ลองใช้ “' + text + '”';
      button.onclick = () => {
        if (selectedBubble() !== b) return;
        edText.value = text;
        edText.dispatchEvent(new Event('input'));
      };
      choices.append(button);
    }
    document.getElementById('edMeaning').textContent = hints.length ? 'ลองเทียบต้นฉบับอีกครั้ง · ' + hints.join(' · ') : '';
  }
  edRegister.oninput = () => { if (selectedBubble()) updateMeaning(selectedBubble()); };
  edOriginalText.oninput = () => {
    const b = selectedBubble();
    if (b) { b.original = edOriginalText.value; updateMeaning(b); }
  };
  edRole.onchange = () => { const b = selectedBubble(); if (b) { b.role = edRole.value; syncInspector(); } };
  for (const [field, key] of [[edSpeaker, 'speaker'], [edListener, 'listener'], [edMood, 'mood']]) {
    field.onchange = () => {
      if (selectedBubble()) { selectedBubble()[key] = field.value.trim(); syncInspector(); }
    };
  }
  document.getElementById('edRememberVoice').onclick = async () => {
    const b = selectedBubble();
    if (!b?.speaker || !b.listener) return showToast('กรอกชื่อผู้พูดและผู้ฟังก่อน');
    const seriesId = state.series.id;
    try {
      const profile = {relation:edRelation.value, self:edSelf.value.trim(), address:edAddress.value.trim()};
      await saveVoicePair(seriesId, b.speaker, b.listener, edRegister.value.trim(),state.chapter,profile);
      if (state.series?.id === seriesId) state.voices = await getVoicePairs(seriesId,state.chapter);
      if (selectedBubble() === b && state.series?.id === seriesId) {
        if (!b.manual) previewVoice(b);
        await repaintEditor();
      }
      showToast(edRegister.value.trim() || Object.values(profile).some(Boolean) ? 'จำวิธีพูดของคู่นี้ตั้งแต่ตอนนี้แล้ว' : 'คืนค่าวิธีพูดของคู่นี้ตั้งแต่ตอนนี้แล้ว');
    } catch { showToast('บันทึกวิธีพูดไม่สำเร็จ'); }
  };
  document.getElementById('edTranslateSource').onclick = async event => {
    const button = event.currentTarget;
    const b = selectedBubble();
    if (!b?.original?.trim()) return showToast('กรอกต้นฉบับที่ต้องการแปลก่อน');
    const page = state.pages[state.editingPageIndex];
    const settings = getSettings();
    const source = b.original, previousThai = b.thai;
    const pos = state.editingBubbles.indexOf(b);
    const pair = state.voices.filter(v => v.speaker === b.speaker && v.listener === b.listener);
    const context = nearbyContext(state.editingBubbles, pos, pos, [], pair);
    context.push(sceneLine(b));
    const options = { sourceLang: inferLangFromUrl(state.chapter.sourceUrl || '', state.series.sourceLang || settings.sourceLang, state.series.title),
      tone: getActiveTone(), style: state.series?.style, speakerGender: state.series.speakerGender || settings.speakerGender, prevContext: context,
      voices: pair, portraits:scopedSeries(state.series,state.chapter).portraits, memory: storyMemory(scopedSeries(state.series,state.chapter), settings.learnEdits), corrected: source };
    button.disabled = true;
    try {
      options.glossary = await getGlossary(state.series.id);
      const { translateSingleClient } = await import('./translator-offline.js');
      const thai = await translateSingleClient(source, options.sourceLang, options.tone, options.glossary,
        settings.workerUrl, context, { force: true, speakerGender: options.speakerGender, style:options.style, memory: options.memory });
      if (selectedBubble() !== b || source !== b.original || previousThai !== b.thai || !edOverlay.classList.contains('open')) return;
      if (!isValidTranslatedBubble({ original: source, thai })) return showToast('ยังแปลข้อความนี้ไม่ได้ ลองอีกครั้งหรือพิมพ์คำแปลเอง');
      b.thai = applySpeakerVoice(scopedSeries(state.series,state.chapter), { ...b, thai }, pair);
      await repaintEditor();
    } catch { showToast('แปลข้อความนี้ไม่สำเร็จ ลองอีกครั้งได้'); }
    finally { button.disabled = false; }
  };
  edText.addEventListener('input', (event) => {
    const b = state.editingBubbles.find((x) => x.id === state.selectedBubbleId);
    if (!b) return;
    if (event.isTrusted) delete b.preferredTone;
    b.thai = edText.value;
    updateMeaning(b);
    if (edRepaintTimer) clearTimeout(edRepaintTimer);
    if (edRepaintRaf) { cancelAnimationFrame(edRepaintRaf); edRepaintRaf = 0; }
    edRepaintTimer = setTimeout(() => {
      edRepaintTimer = null;
      edRepaintRaf = requestAnimationFrame(() => {
        edRepaintRaf = 0;
        if (edOverlay.classList.contains('open')) repaintEditor(false);
      });
    }, 100);
    if (edHistoryTimer) clearTimeout(edHistoryTimer);
    edHistoryTimer = setTimeout(() => {
      edHistoryTimer = null;
      if (edOverlay.classList.contains('open')) history.record(state.editingBubbles);
    }, 450);
  });
  edText.addEventListener('blur', () => {
    if (edHistoryTimer) {
      clearTimeout(edHistoryTimer);
      edHistoryTimer = null;
      history.record(state.editingBubbles);
    }
  });

  edShape.addEventListener('change', () => {
    const b = state.editingBubbles.find((x) => x.id === state.selectedBubbleId);
    if (!b) return;
    b.shape = edShape.value;
    b.manualShape = true;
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
    b.manualBg = (edBg.value !== 'auto');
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
    const src = prompt('ชื่อตัวละครในภาษาต้นฉบับ', b.original || '')?.trim();
    if (!src) return;
    const tgt = prompt('สะกดชื่อนี้เป็นภาษาไทยอย่างไร', b.thai || '')?.trim();
    if (!tgt) return;
    const seriesId = state.series.id;
    try {
      await saveGlossaryEntry({ seriesId, source: src, target: tgt });
      const count = await applyNameToSeries(seriesId, src, tgt);
      const terms = await getGlossary(seriesId);
      if (state.series?.id !== seriesId) return;
      for (const page of state.pages) {
        for (const bubble of [...(page.bubbles || []), ...(page.translationDraft?.ready || [])]) {
          if (applySavedName(bubble, src, tgt)) page.updatedAt = Date.now();
        }
      }
      state.editorTerms = terms;
      for (const bubble of state.editingBubbles) applySavedName(bubble, src, tgt);
      await repaintEditor();
      repaintVisibleTranslatedPages();
      showToast(`จำชื่อ “${tgt}” สำหรับเรื่องนี้แล้ว · อัปเดต ${count} หน้า`);
    } catch { showToast('อัปเดตชื่อไม่สำเร็จ ลองอีกครั้งได้'); }
    onLibraryChanged?.();
  });

  return {
    openChapter,
    syncFromSettings: () => {
      syncEffectsFromSettings();
      syncReaderStyleUi();
      syncModalFromSettings();
      applyVisualFilters();
    }
  };
}
