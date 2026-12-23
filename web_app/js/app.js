import { installLibraryTools } from './library-tools.js';
/**
 * Hanru — Link-Only Serverless PWA Controller (Unlimited Pages & Chapters)
 * Designed for iPhone Add-to-Home-Screen, Android, and Desktop (Zero Backend Host)
 */

import {
  getAllSeries,
  getChapter,
  getSeries,
  findSavedChapter,
  importChapter,
  getChaptersBySeries,
  saveSeries,
  deleteSeries,
  saveChapter,
  deleteChapter,
  savePage,
  getGlossary,
  saveGlossaryEntry,
  deleteGlossaryEntry,
  getSettings,
  saveSettings,
  getStorageEstimate,
  clearAllData
} from './db.js';
import { createThumbnailDataUrl, loadImageElement } from './canvas-renderer.js';
import { testGeminiApiKey } from './translator-gemini.js';
import { parseChapterTitles, fetchMangaFromUrl, fetchImageAsBlob, clearImageCache } from './url-fetcher.js';
import { collectBackground } from './background-jobs.js';
import { createReaderEditor } from './reader-editor.js';
import { classifyOmniboxInput, createBrowserTabs } from './browser-tabs.js';
import { loadedTesseractLanguage } from './translator-offline.js';
import { releaseOcrWorker, workerLanguage } from './ocr-dispatch.js';
import { loadedPaddleLanguage, getCachedModelInfo, clearOcrModelCache } from './ocr-paddle.js';
import {
  getChapterTranslationStatus,
  getSeriesTranslationSummary,
  buildLibraryArchiveSnapshot,
  filterArchiveItems
} from './translation-reliability.js';
import { adultLabel, allowedTone, changeShelf, globalScope, inShelf, privateSeries, privateSpace, separateHistory } from './private-space.js';
import { TONE_PRESETS } from './slang.js';

const SAMPLE_MANGADEX_URL = 'https://mangadex.org/chapter/680a62dc-3dab-494c-8dea-dfa07e3a1d42';

let deferredInstallPrompt = null;
let activeModalSeries = null;
let heroTarget = null;
let libraryViewMode = 'chapters'; // 'chapters' | 'series'
let libraryStatusFilter = 'all';  // 'all' | 'done' | 'partial' | 'untranslated'
let librarySearchQuery = '';
let latestLibrarySnapshot = null;
let libraryRefreshTimer = null;
let libraryDirtyWhileReading = false;

let chapterLoadPending = false;
let pendingSwReload = false;

function syncOverlayBodyLock() {
  const readerOpen = Boolean(document.getElementById('readerOverlay')?.classList.contains('open'));
  const browserOpen = Boolean(document.getElementById('browserOverlay')?.classList.contains('open'));
  document.body.classList.toggle('overlay-active', readerOpen || browserOpen);
  if (pendingSwReload && !chapterLoadPending && !readerOpen && !browserOpen && !privateSpace) {
    pendingSwReload = false;
    window.location.reload();
  }
}

// ─── TOAST & PROGRESS ────────────────────────────────────────────────────────

const toastEl = document.getElementById('toast');
function showToast(msg, duration = 2800) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => toastEl.classList.remove('show'), duration);
}

function setGlobalProgress(show, text = '', pct = 0) {
  const el = document.getElementById('globalProgress');
  el.classList.toggle('show', show);
  if (show) {
    document.getElementById('globalProgressText').textContent = text;
    document.getElementById('globalProgressPct').textContent = `${Math.round(pct)}%`;
    document.getElementById('globalProgressFill').style.width = `${Math.min(100, Math.max(0, pct))}%`;
  }
}

function showUrlNotice(message = '') {
  const box = document.getElementById('urlErrorNotice');
  if (!message) {
    box.style.display = 'none';
    box.innerHTML = '';
    return;
  }
  box.innerHTML = `
    <div>${escapeHtml(message)}</div>
    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
      <button type="button" id="btnNoticeCopyBm" class="btn btn-primary btn-sm">📋 คัดลอกบุ๊กมาร์ก Safari</button>
      <button type="button" id="btnNoticeGoSettings" class="btn btn-secondary btn-sm">⚙️ ตั้งค่า Worker ฟรี</button>
    </div>
  `;
  box.style.display = 'block';
  box.querySelector('#btnNoticeCopyBm')?.addEventListener('click', () => {
    document.getElementById('btnCopyBookmarklet')?.click();
  });
  box.querySelector('#btnNoticeGoSettings')?.addEventListener('click', () => {
    switchTab('settings');
  });
}

let browserTabs = null;

function flushLibraryRefreshNow() {
  syncHeaderEngineStatus();
  clearTimeout(libraryRefreshTimer);
  libraryRefreshTimer = null;
  libraryDirtyWhileReading = false;
  refreshHomeAndLibrary();
  refreshGlossary();
  refreshStorageInfo();
}

const readerEditor = createReaderEditor({
  showToast,
  onLibraryChanged: () => {
    const readerOpen = Boolean(document.getElementById('readerOverlay')?.classList.contains('open'));
    if (readerOpen) {
      libraryDirtyWhileReading = true;
      return;
    }
    flushLibraryRefreshNow();
  },
  onOpenNextUrl: (nextUrl, existingSeriesId) => {
    return handleFetchUrl({ url: nextUrl, appendToSeriesId: existingSeriesId });
  },
  onSettingsChanged: () => {
    syncGlobalControlsFromSettings();
  },
  onFixTranslationKey: () => {
    document.getElementById('engineStatusChip').click();
    document.getElementById('setGeminiKey').focus();
  },
  onOpenGlossary: () => {
    switchTab('glossary');
  },
  onOpenLibrary: () => {
    resetLibraryFilters();
    switchTab('library');
  },
  onOpenBrowserUrl: (url) => {
    browserTabs?.openUrl(url);
  },
  onOpenTabsSwitcher: () => {
    browserTabs?.openTabsSwitcher();
  },
  onStepBrowserNextImage: (tabId, dir, seen) => browserTabs?.stepTabNextImage(tabId, dir, seen),
  onOverlayVisibilityChanged: syncOverlayBodyLock
});

function initBrowserTabs() {
  browserTabs = createBrowserTabs({
    showToast,
    onBrowserPageSaved: (newChapter) => {
      if (newChapter) resetLibraryFilters();
      clearTimeout(libraryRefreshTimer);
      libraryRefreshTimer = setTimeout(refreshHomeAndLibrary, 150);
    },
    onOpenChapterUrl: (url, detected) => handleFetchUrl({ url, detected, autoTranslateMissing: true }),
    onOverlayVisibilityChanged: syncOverlayBodyLock
  });
}

// ─── BUILT-IN DEMO CHAPTER SEEDER ────────────────────────────────────────────

async function ensureDemoChapter() {
  const existing = await getAllSeries();
  const demo = existing.find((s) => s.isDemo && inShelf(s));
  if (demo) {
    const chs = await getChaptersBySeries(demo.id);
    if (chs.length) return { series: demo, chapter: chs[0] };
  }

  const demoUrl = new URL('./assets/demo_page_1.jpg', location.href).href;
  const res = await fetch('./assets/demo_page_1.jpg');
  const blob = await res.blob();
  const coverDataUrl = await createThumbnailDataUrl(blob, 380);
  const img = await loadImageElement(blob);

  const series = await saveSeries({
    title: 'ดวลเดือดบนดาดฟ้า (ตัวอย่าง)',
    coverDataUrl, privateShelf: privateSpace,
    sourceLang: 'jp',
    tone: 'shonen',
    isDemo: true
  });

  const chapter = await saveChapter({
    seriesId: series.id,
    title: 'ตอนที่ 1 • ทดลองแปล & แก้บับเบิล',
    pageCount: 1,
    translatedCount: 1
  });

  await savePage({
    chapterId: chapter.id,
    index: 0,
    width: img.naturalWidth,
    height: img.naturalHeight,
    imageBlob: null,
    imageUrl: demoUrl,
    translated: true,
    engineUsed: 'demo',
    bubbles: [
      {
        id: 'demo_b1',
        xmin: 170,
        ymin: 95,
        xmax: 332,
        ymax: 268,
        original: 'おい、待てよ！',
        thai: 'เฮ้ย! รอก่อนสิฟะ!',
        shape: 'ellipse',
        bgColor: '#ffffff',
        textColor: '#111111',
        fontFamily: 'kanit'
      },
      {
        id: 'demo_b2',
        xmin: 530,
        ymin: 562,
        xmax: 772,
        ymax: 616,
        original: 'もう遅いぞ…',
        thai: 'สายไปแล้วล่ะ...',
        shape: 'ellipse',
        bgColor: '#ffffff',
        textColor: '#111111',
        fontFamily: 'kanit'
      },
      {
        id: 'demo_b3',
        xmin: 644,
        ymin: 642,
        xmax: 716,
        ymax: 736,
        original: '行くぞ！',
        thai: 'ลุยกันเลย!',
        shape: 'ellipse',
        bgColor: '#ffffff',
        textColor: '#111111',
        fontFamily: 'kanit'
      }
    ]
  });

  await saveSeries({ ...series, lastChapterId: chapter.id });
  return { series, chapter };
}

// ─── IPHONE SAFARI BOOKMARKLET GENERATOR & RECEIVER ──────────────────────────

function buildSafariBookmarkletCode() {
  const appBase = `${window.location.origin}${window.location.pathname}`;
  const snippet = `javascript:(function(){var imgs=[];var seen={};document.querySelectorAll('img').forEach(function(im){var s=im.currentSrc||im.src||im.getAttribute('data-src')||'';if(!s||s.indexOf('data:')===0||seen[s])return;if(im.naturalWidth>=280&&im.naturalHeight>=280){seen[s]=1;imgs.push(s);}});if(!imgs.length){alert('ไม่พบภาพมังงะในหน้านี้ ลองเลื่อนลงให้รูปโหลดก่อนครับ');return;}var payload={t:document.title||'ตอนมังงะ',u:location.href,i:imgs};window.open('${appBase}#bm='+encodeURIComponent(JSON.stringify(payload)),'_blank');})();`;
  return snippet;
}

async function checkIncomingBookmarklet() {
  if (!window.location.hash.startsWith('#bm=')) return;
  try {
    const raw = decodeURIComponent(window.location.hash.slice(4));
    const payload = JSON.parse(raw);
    history.replaceState(null, '', window.location.pathname);
    if (!payload?.i?.length) return;

    await openChapterFromImageList({
      seriesTitle: payload.t || 'มังงะจาก Safari',
      title: payload.t || 'ตอนจาก Safari',
      sourceUrl: payload.u || '',
      images: payload.i,
      referer: payload.u || ''
    });
  } catch (err) {
    showToast('อ่านข้อมูลจากบุ๊กมาร์กไม่สำเร็จ', 3000);
  }
}

// ─── NAVIGATION & THEME ──────────────────────────────────────────────────────

function switchTab(tabName) {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-view').forEach((view) => {
    view.classList.toggle('active', view.id === `view${tabName[0].toUpperCase()}${tabName.slice(1)}`);
  });
  if (libraryDirtyWhileReading && (tabName === 'home' || tabName === 'library' || tabName === 'glossary')) {
    flushLibraryRefreshNow();
  } else if (tabName === 'library') {
    refreshHomeAndLibrary();
  }
  if (tabName === 'settings') {
    refreshStorageInfo();
    refreshOcrCacheInfo();
    refreshWorkerHealth();
  }
  if (tabName === 'glossary') refreshGlossary();
  window.scrollTo(0,0);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme || 'dark');
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'paper' ? '#fff8ed' : theme === 'oled' ? '#000000' : '#190545');
  }
}

function getSafeToneKey(tone) {
  return TONE_PRESETS[tone] && allowedTone(tone) ? tone : 'natural';
}

function renderSettingsTonePicker(activeTone = getSettings().tone) {
  const host = document.getElementById('settingsTonePicker');
  if (!host) return;
  const current = getSafeToneKey(activeTone);
  host.innerHTML = '';
  for (const [key, preset] of Object.entries(TONE_PRESETS)) {
    if (!allowedTone(key)) continue;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `tone-card${key === current ? ' active' : ''}`;
    card.dataset.tone = key;
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-checked', String(key === current));
    card.innerHTML = `
      <div class="tone-card-head">
        <span class="tone-card-title">${escapeHtml(preset.label)}</span>
        ${preset.badge ? `<span class="tone-badge">${escapeHtml(preset.badge)}</span>` : ''}
      </div>
      <div class="tone-card-desc">${escapeHtml(preset.desc)}</div>
      <div class="tone-card-sample">“${escapeHtml(preset.sample)}”</div>
    `;
    card.addEventListener('click', () => {
      saveSettings({ tone: key });
      const homeToneEl = document.getElementById('homeToneSelect');
      if (homeToneEl) homeToneEl.value = key;
      renderSettingsTonePicker(key);
      readerEditor.syncFromSettings?.();
      showToast(`เปลี่ยนแนวคำแปลเป็น "${preset.label}" แล้ว`);
    });
    host.appendChild(card);
  }
}

function syncGlobalControlsFromSettings() {
  const s = getSettings();
  applyTheme(s.theme);
  const safeTone = getSafeToneKey(s.tone);
  const langEl = document.getElementById('homeLangSelect');
  if (langEl) langEl.value = s.sourceLang;
  const setLangEl = document.getElementById('setSourceLang');
  if (setLangEl) setLangEl.value = s.sourceLang;
  const toneEl = document.getElementById('homeToneSelect');
  if (toneEl) toneEl.value = safeTone;
  const genderEl = document.getElementById('setSpeakerGender');
  if (genderEl) genderEl.value = s.speakerGender || 'auto';
  renderSettingsTonePicker(safeTone);
  const fontEl = document.getElementById('setFontSelect');
  if (fontEl) fontEl.value = s.fontFamily;
  const modeEl = document.getElementById('setReadingMode');
  if (modeEl) modeEl.value = s.readingMode;
  const aheadEl = document.getElementById('setAutoAhead');
  if (aheadEl) aheadEl.checked = Boolean(s.autoTranslateAhead);
  const geminiBox = document.getElementById('geminiConfigBox');
  if (geminiBox) geminiBox.style.display = s.engine === 'gemini' ? 'block' : 'none';
  document.querySelectorAll('#engineSegmented button').forEach((b) => {
    b.classList.toggle('active', b.dataset.engine === s.engine);
  });
  document.querySelectorAll('#ocrEngineSegmented button').forEach((b) => {
    b.classList.toggle('active', b.dataset.ocr === (s.ocrEngine || 'paddle'));
  });
  syncHeaderEngineStatus();
}

function syncHeaderEngineStatus() {
  const s = getSettings();
  const gemini = s.engine === 'gemini';
  const classic = s.ocrEngine === 'tesseract';
  const loaded = classic ? loadedTesseractLanguage() : (workerLanguage() || loadedPaddleLanguage());
  const ocrName = classic ? 'Tesseract' : 'PaddleOCR';
  const ocr = document.getElementById('homeOcrStatus');
  const translation = document.getElementById('homeTranslationStatus');
  if (gemini && s.geminiApiKey) {
    ocr.textContent = 'อ่านข้อความจากภาพด้วย Gemini';
    translation.textContent = 'แปลด้วย Gemini ออนไลน์ · ตั้งค่า API Key แล้ว';
  } else {
    ocr.textContent = loaded
      ? `อ่านข้อความบนเครื่องได้แล้ว (${ocrName} · ${loaded})`
      : `อ่านข้อความบนเครื่องด้วย ${ocrName} · เตรียมโมเดลเมื่อใช้ครั้งแรก`;
    translation.textContent = gemini
      ? 'ยังไม่มี API Key ของ Gemini · ใช้โหมดแปลอัตโนมัติแทน'
      : 'แปลไทยออนไลน์อัตโนมัติ · ไม่ต้องใส่ API Key';
  }
}

// ─── HOME & LIBRARY RENDERING ────────────────────────────────────────────────

function getStatusBadgeInfo(st) {
  if (!st || st.status === 'untranslated') {
    return { cls: 'is-untranslated', label: '📄 ยังไม่แปล' };
  }
  if (st.status === 'done') {
    return { cls: 'is-done', label: '✅ แปลครบแล้ว' };
  }
  return { cls: 'is-partial', label: `⏳ เหลือ ${st.remaining} หน้า (${st.pct}%)` };
}

function resetLibraryFilters() {
  libraryStatusFilter = 'all';
  librarySearchQuery = '';
  const searchEl = document.getElementById('librarySearchInput');
  if (searchEl) searchEl.value = '';
}

function renderLibraryView(snapshot) {
  const summaryCard = document.getElementById('librarySummaryCard');
  const controls = document.getElementById('libraryControls');
  const chapterListEl = document.getElementById('libraryChapterList');
  const grid = document.getElementById('libraryGrid');
  if (!chapterListEl || !grid) return;

  if (!snapshot || !snapshot.seriesItems.length) {
    if (summaryCard) summaryCard.style.display = 'none';
    if (controls) controls.style.display = 'none';
    grid.style.display = 'none';
    grid.innerHTML = '';
    chapterListEl.style.display = 'block';
    chapterListEl.innerHTML = `
      <div class="empty-state" style="width:100%;">
        <h3>ชั้นหนังสือยังว่างอยู่</h3>
        <p>เรื่องที่คุณเปิดอ่านจะเก็บไว้ที่นี่</p>
      </div>`;
    return;
  }

  const { totals, seriesItems, chapterItems } = snapshot;
  if (summaryCard) summaryCard.style.display = 'block';
  if (controls) controls.style.display = 'flex';

  const statDone = document.getElementById('libStatDone');
  const statPartial = document.getElementById('libStatPartial');
  const statPages = document.getElementById('libStatPages');
  const overallFill = document.getElementById('libOverallFill');
  if (statDone) statDone.textContent = `${totals.doneChapters} ตอน`;
  if (statPartial) statPartial.textContent = `${totals.partialChapters} ตอน`;
  if (statPages) statPages.textContent = `${totals.translatedPages}/${totals.totalPages} (${totals.pct}%)`;
  if (overallFill) overallFill.style.width = `${totals.pct}%`;

  document.querySelectorAll('#libraryViewSegmented button').forEach((b) => {
    b.classList.toggle('active', b.dataset.libView === libraryViewMode);
  });
  document.querySelectorAll('#libraryFilterPills button').forEach((b) => {
    b.classList.toggle('active', b.dataset.libFilter === libraryStatusFilter);
  });

  const isChapters = libraryViewMode === 'chapters';
  const countMap = isChapters
    ? {
        all: chapterItems.length,
        done: totals.doneChapters,
        partial: totals.partialChapters,
        untranslated: totals.untranslatedChapters
      }
    : {
        all: seriesItems.length,
        done: seriesItems.filter((it) => it.summary.status === 'done').length,
        partial: seriesItems.filter((it) => it.summary.status === 'partial').length,
        untranslated: seriesItems.filter((it) => it.summary.status === 'untranslated').length
      };
  for (const [key, val] of Object.entries(countMap)) {
    const cntEl = document.querySelector(`#libraryFilterPills [data-cnt="${key}"]`);
    if (cntEl) cntEl.textContent = String(val);
  }

  if (isChapters) {
    grid.style.display = 'none';
    chapterListEl.style.display = 'flex';
    chapterListEl.innerHTML = '';

    const filtered = filterArchiveItems(chapterItems, libraryStatusFilter, librarySearchQuery)
      .filter(({ series }) => !document.getElementById('favoritesOnly').checked || series.favorite);
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.style.width = '100%';
      empty.innerHTML = `
        <h3>ไม่พบตอนที่ตรงกับเงื่อนไข</h3>
        <p>ลองเปลี่ยนตัวกรองสถานะ หรือล้างคำค้นหาดูครับ</p>
        <button type="button" class="btn btn-secondary btn-sm">ดูทั้งหมด</button>`;
      empty.querySelector('button')?.addEventListener('click', () => {
        resetLibraryFilters();
        renderLibraryView(latestLibrarySnapshot);
      });
      chapterListEl.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const { series, chapter, statusInfo: st } = item;
      const coverSrc = series.coverDataUrl || './assets/demo_page_1.jpg';
      const badge = getStatusBadgeInfo(st);
      const curPageNum = st.total > 0 ? Math.min(st.total, (chapter.lastPageIndex || 0) + 1) : 1;

      const card = document.createElement('div');
      card.className = 'archive-chapter-card';
      card.innerHTML = `
        <img class="archive-thumb" src="${escapeHtml(coverSrc)}" alt="${escapeHtml(series.title)}">
        <div class="archive-body">
          <div class="archive-top-row">
            <span class="archive-series">${series.favorite?'★ ':''}${escapeHtml(series.title)}</span>
            <span class="status-badge ${badge.cls}">${badge.label}</span>
          </div>
          <div class="archive-title">${escapeHtml(chapter.title)}</div>
          <div class="archive-progress-bar">
            <div class="archive-progress-fill is-${st.status}" style="width:${st.pct}%;"></div>
          </div>
          <div class="archive-meta">แปลแล้ว ${st.translated}/${st.total} หน้า (${st.pct}%) • อ่านถึงหน้า ${curPageNum}/${st.total || 1}</div>
          <div class="archive-actions">
            <button type="button" class="btn btn-primary btn-sm" data-act="read">เปิดอ่าน</button>
            ${!st.isComplete && st.total > 0 ? '<button type="button" class="btn btn-secondary btn-sm" data-act="translate">⚡ แปลต่อ</button>' : ''}
            <button type="button" class="btn btn-ghost btn-sm" data-act="series" title="ดูทุกตอนของเรื่องนี้">⋯</button>
          </div>
        </div>`;

      card.querySelector('[data-act="read"]')?.addEventListener('click', () => {
        readerEditor.openChapter(series, chapter);
      });
      card.querySelector('[data-act="translate"]')?.addEventListener('click', () => {
        readerEditor.openChapter(series, chapter, { autoTranslateMissing: true });
      });
      card.querySelector('[data-act="series"]')?.addEventListener('click', () => {
        openSeriesModal(series);
      });
      chapterListEl.appendChild(card);
    }
  } else {
    chapterListEl.style.display = 'none';
    grid.style.display = 'grid';
    grid.innerHTML = '';

    const filtered = filterArchiveItems(seriesItems, libraryStatusFilter, librarySearchQuery)
      .filter(({ series }) => !document.getElementById('favoritesOnly').checked || series.favorite);
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.style.gridColumn = '1 / -1';
      empty.innerHTML = `
        <h3>ไม่พบเรื่องที่ตรงกับเงื่อนไข</h3>
        <p>ลองเปลี่ยนตัวกรองสถานะ หรือล้างคำค้นหาดูครับ</p>
        <button type="button" class="btn btn-secondary btn-sm">ดูทั้งหมด</button>`;
      empty.querySelector('button')?.addEventListener('click', () => {
        resetLibraryFilters();
        renderLibraryView(latestLibrarySnapshot);
      });
      grid.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const { series, activeChapter, summary } = item;
      const coverSrc = series.coverDataUrl || './assets/demo_page_1.jpg';
      const badgeLabel = summary.status === 'done'
        ? '✅ แปลครบ'
        : summary.status === 'partial'
          ? `⏳ ${summary.pct}%`
          : 'ยังไม่แปล';
      const libCard = document.createElement('div');
      libCard.className = 'bookshelf-card';
      libCard.innerHTML = `
        <div class="cover-thumb-wrap" style="cursor:pointer;">
          <img class="cover-thumb" src="${escapeHtml(coverSrc)}" alt="${escapeHtml(series.title)}">
          <span class="cover-badge status-${summary.status}">${badgeLabel}</span>
          <button class="bookshelf-menu-btn" title="จัดการเรื่อง">⋯</button>
          <div class="cover-progress-strip"><div class="cover-progress-fill is-${summary.status}" style="width:${summary.pct}%;"></div></div>
        </div>
        <div class="cover-title" style="cursor:pointer;">${series.favorite?'★ ':''}${escapeHtml(series.title)}</div>
        <div class="cover-meta">แปลครบ ${summary.doneChapters}/${summary.totalChapters} ตอน • ${summary.translatedPages}/${summary.totalPages} หน้า</div>`;

      libCard.querySelector('.cover-thumb-wrap').addEventListener('click', (e) => {
        if (e.target.closest('.bookshelf-menu-btn')) {
          openSeriesModal(series);
        } else if (activeChapter) {
          readerEditor.openChapter(series, activeChapter);
        } else {
          openSeriesModal(series);
        }
      });
      libCard.querySelector('.cover-title').addEventListener('click', () => openSeriesModal(series));
      grid.appendChild(libCard);
    }
  }
}

async function refreshHomeAndLibrary() {
  const allSeries = (await getAllSeries()).filter(inShelf);
  // Older versions seeded a demo with lastReadAt equal to createdAt.
  const seriesList = allSeries.filter(s => !s.isDemo || s.lastReadAt > s.createdAt);
  const rail = document.getElementById('recentCoverRail');
  const gloSelect = document.getElementById('gloSeriesSelect');
  const heroSec = document.getElementById('heroContinueSection');
  const offlineCard = document.getElementById('offlineLibraryCard');

  const prevGloVal = gloSelect.value;
  gloSelect.replaceChildren(new Option('ทุกเรื่องในชั้นนี้',globalScope));
  for (const s of seriesList) {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.title;
    gloSelect.appendChild(opt);
  }
  if (prevGloVal) gloSelect.value = prevGloVal;

  const chaptersEntries = await Promise.all(
    seriesList.map(async (ser) => [ser.id, await getChaptersBySeries(ser.id)])
  );
  const chaptersBySeriesId = new Map(chaptersEntries);
  const snapshot = buildLibraryArchiveSnapshot(seriesList, chaptersBySeriesId);
  latestLibrarySnapshot = snapshot;

  const quickLinksEl = document.getElementById('homeQuickLinks');
  if (quickLinksEl) {
    quickLinksEl.style.display = seriesList.length ? 'none' : 'flex';
  }

  if (!seriesList.length) {
    heroTarget = null;
    if (heroSec) heroSec.style.display = 'none';
    if (offlineCard) offlineCard.style.display = 'none';
    rail.innerHTML = `
      <div class="empty-state" style="width:100%;">
        <h3>ชั้นหนังสือยังว่างอยู่</h3>
        <p>เรื่องที่คุณเปิดอ่านจะเก็บไว้ที่นี่</p>
      </div>`;
    renderLibraryView(snapshot);
    return;
  }

  rail.innerHTML = '';
  heroTarget = null;
  heroSec.style.display = 'none';

  for (const item of snapshot.seriesItems) {
    const { series: ser, activeChapter: activeCh, summary } = item;
    const chStatus = activeCh ? getChapterTranslationStatus(activeCh) : null;
    const badgeStatus = chStatus ? chStatus.status : summary.status;
    const badgeText = chStatus
      ? (chStatus.status === 'done'
          ? `✅ ครบ ${chStatus.total} หน้า`
          : `${chStatus.translated}/${chStatus.total} หน้า`)
      : '0 ตอน';
    const coverSrc = ser.coverDataUrl || './assets/demo_page_1.jpg';

    if (!heroTarget && ser.lastReadAt && activeCh && activeCh.id === ser.lastChapterId) {
      heroTarget = { series: ser, chapter: activeCh };
      if (heroSec) {
        heroSec.style.display = 'block';
        const ambient = document.getElementById('heroAmbientBg');
        if (ambient) ambient.style.backgroundImage = `url('${coverSrc}')`;
        const heroImg = document.getElementById('heroCoverImg');
        if (heroImg) heroImg.src = coverSrc;
        const heroTitle = document.getElementById('heroTitle');
        if (heroTitle) heroTitle.textContent = ser.title;
        const heroMeta = document.getElementById('heroMeta');
        if (heroMeta) {
          if (chStatus.isComplete) {
            heroMeta.textContent = `${activeCh.title} • ✅ แปลครบ ${chStatus.total} หน้าแล้ว`;
          } else if (chStatus.translated > 0) {
            heroMeta.textContent = `${activeCh.title} • ⏳ แปลแล้ว ${chStatus.translated}/${chStatus.total} หน้า (เหลือ ${chStatus.remaining} หน้า)`;
          } else {
            heroMeta.textContent = `${activeCh.title} • 📄 ยังไม่แปล (0/${chStatus.total} หน้า)`;
          }
        }
      }
    }
    if (item === snapshot.seriesItems[0] && offlineCard) {
      offlineCard.style.display = 'flex';
      const thumb = document.getElementById('offlineCardThumb');
      if (thumb) thumb.src = coverSrc;
      const cnt = document.getElementById('offlineCardCount');
      if (cnt) {
        cnt.textContent = `แปลครบ ${snapshot.totals.doneChapters}/${snapshot.totals.totalChapters} ตอน · ${seriesList.length} เรื่อง`;
      }
      const sub = document.getElementById('offlineCardSub');
      if (sub) sub.textContent = 'เปิดคลังแปล';
    }

    const card = document.createElement('button');
    card.className = 'cover-card';
    card.innerHTML = `
      <div class="cover-thumb-wrap">
        <img class="cover-thumb" src="${escapeHtml(coverSrc)}" alt="${escapeHtml(ser.title)}">
        <span class="cover-badge status-${badgeStatus}">${badgeText}</span>
        <div class="cover-progress-strip"><div class="cover-progress-fill is-${badgeStatus}" style="width:${chStatus ? chStatus.pct : summary.pct}%;"></div></div>
      </div>
      <div class="cover-title">${escapeHtml(ser.title)}</div>
      <div class="cover-meta">แปลครบ ${summary.doneChapters}/${summary.totalChapters} ตอน</div>
    `;
    card.addEventListener('click', () => {
      if (activeCh) readerEditor.openChapter(ser, activeCh);
      else openSeriesModal(ser);
    });
    rail.appendChild(card);
  }

  renderLibraryView(snapshot);
}

async function openSeriesModal(series) {
  activeModalSeries = series;
  document.getElementById('seriesModalTitle').textContent = series.title;
  document.getElementById('seriesRenameInput').value = series.title;

  const chapters = await getChaptersBySeries(series.id);
  showProfile(series, chapters);
  const summaryEl = document.getElementById('seriesModalSummary');
  const listEl = document.getElementById('seriesChaptersList');
  listEl.innerHTML = '';

  const summary = getSeriesTranslationSummary(chapters);
  if (summaryEl) {
    if (!chapters.length) {
      summaryEl.innerHTML = '';
    } else {
      const badge = summary.isComplete
        ? { cls: 'is-done', label: '✅ แปลครบทุกตอน' }
        : (summary.status === 'partial'
            ? { cls: 'is-partial', label: `⏳ แปลแล้ว ${summary.pct}%` }
            : { cls: 'is-untranslated', label: '📄 ยังไม่แปล' });
      summaryEl.innerHTML = `
        <div class="series-summary-top">
          <span class="status-badge ${badge.cls}">${badge.label}</span>
          <span>แปลครบ ${summary.doneChapters}/${summary.totalChapters} ตอน • ${summary.translatedPages}/${summary.totalPages} หน้า</span>
        </div>
        <div class="archive-progress-bar"><div class="archive-progress-fill is-${summary.status}" style="width:${summary.pct}%;"></div></div>`;
    }
  }

  if (!chapters.length) {
    listEl.innerHTML = '<p style="font-size:13px; color:var(--text-muted);">ยังไม่มีตอนในเรื่องนี้</p>';
  } else {
    for (const ch of chapters) {
      const st = getChapterTranslationStatus(ch);
      const badge = getStatusBadgeInfo(st);
      const row = document.createElement('div');
      row.className = 'chapter-row';
      row.innerHTML = `
        <div style="min-width:0; flex:1;">
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:4px;">
            <strong style="font-size:13px;">${escapeHtml(ch.title)}</strong>
            <span class="status-badge ${badge.cls}">${badge.label}</span>
          </div>
          <div class="archive-progress-bar" style="margin-bottom:4px;">
            <div class="archive-progress-fill is-${st.status}" style="width:${st.pct}%;"></div>
          </div>
          <span style="font-size:11px; color:var(--text-muted);">${st.translated}/${st.total} หน้า (${st.pct}%)</span>
        </div>
        <div class="chapter-row-actions">
          <button type="button" class="btn btn-primary btn-sm" data-ch-act="read">เปิดอ่าน</button>
          ${!st.isComplete && st.total > 0 ? '<button type="button" class="btn btn-secondary btn-sm" data-ch-act="translate" title="แปลเฉพาะหน้าที่เหลือ">⚡ แปลต่อ</button>' : ''}
          <button type="button" class="btn btn-ghost btn-sm" data-ch-act="delete" title="ลบตอนนี้">🗑️</button>
        </div>
      `;
      const pick = document.createElement('input');
      pick.type = 'checkbox';
      pick.value = ch.id;
      pick.setAttribute('aria-label', 'เลือก ' + ch.title);
      row.prepend(pick);
      row.querySelector('[data-ch-act="read"]')?.addEventListener('click', () => {
        document.getElementById('seriesModal').classList.remove('open');
        readerEditor.openChapter(series, ch);
      });
      row.querySelector('[data-ch-act="translate"]')?.addEventListener('click', () => {
        document.getElementById('seriesModal').classList.remove('open');
        readerEditor.openChapter(series, ch, { autoTranslateMissing: true });
      });
      row.querySelector('[data-ch-act="delete"]')?.addEventListener('click', async () => {
        if (!confirm(`ต้องการลบตอน "${ch.title}" ออกจากคลังใช่ไหม?`)) return;
        await deleteChapter(ch.id);
        await openSeriesModal(series);
        await refreshHomeAndLibrary();
        showToast('ลบตอนออกจากคลังแล้ว');
      });
      listEl.appendChild(row);
    }
  }

  document.getElementById('seriesModal').classList.add('open');
}

// ─── GLOSSARY ────────────────────────────────────────────────────────────────

async function refreshGlossary() {
  const seriesList = (await getAllSeries()).filter(inShelf);
  const entries = (await getGlossary(null)).filter(g => g.seriesId === globalScope || seriesList.some(s => s.id === g.seriesId));
  const seriesMap = Object.fromEntries(seriesList.map((s) => [s.id, s.title]));
  const listEl = document.getElementById('glossaryList');

  if (!entries.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        <h3>ยังไม่มีคำศัพท์ในคลังคำแปล</h3>
        <p>ตั้งชื่อตัวละครหรือคำเฉพาะไว้ที่นี่ เพื่อให้ AI แปลชื่อตรงกันทุกตอน</p>
      </div>`;
    return;
  }

  listEl.innerHTML = '';
  for (const item of entries) {
    const scopeName = item.seriesId === globalScope ? '🌐 ทุกเรื่อง' : `📖 ${seriesMap[item.seriesId] || 'เรื่องที่ถูกลบ'}`;
    const row = document.createElement('div');
    row.className = 'glossary-item';
    row.innerHTML = `
      <div>
        <div class="glossary-pair">
          <span class="glossary-src">${escapeHtml(item.source)}</span>
          <span class="glossary-arrow">→</span>
          <span class="glossary-tgt">${escapeHtml(item.target)}</span>
        </div>
        <span class="glossary-scope">${escapeHtml(scopeName)}</span>
      </div>
      <button class="btn btn-ghost btn-sm" style="color:var(--accent);">ลบ</button>
    `;
    row.querySelector('button').addEventListener('click', async () => {
      await deleteGlossaryEntry(item.id);
      refreshGlossary();
      showToast('ลบคำแปลแล้ว');
    });
    listEl.appendChild(row);
  }
}

// ─── LINK-ONLY CHAPTER LOADER (UNLIMITED PAGES & CHAPTERS) ───────────────────

async function openChapterFromImageList(data, appendToSeriesId = null, readerOptions = {}) {
  const settings = getSettings();
  if (!privateSpace && [data.seriesTitle, data.title, data.contentRating].some(adultLabel)) {
    setGlobalProgress(false);
    showToast('เปิดลิงก์นี้จากชั้นส่วนตัวในหน้าตั้งค่า');
    return false;
  }
  const total = data.images.length;
  setGlobalProgress(true, `พบทั้งหมด ${total} หน้า • กำลังเตรียมปก...`, 40);

  let coverDataUrl = '';
  for (const coverCand of [data.coverUrl, data.images[0]].filter(Boolean)) {
    try {
      const coverBlob = await fetchImageAsBlob(coverCand, data.referer, settings.workerUrl);
      coverDataUrl = await createThumbnailDataUrl(coverBlob, 380);
      if (coverDataUrl) break;
    } catch {}
  }

  const streamMode = Boolean(
    data.streamMode ||
    (total === 1 && (data.nextPageUrl || data.nextChapterUrl || data.hasJsNextControl))
  );
  const chapterPayload = {
    ...data,
    streamMode,
    nextPageUrl: streamMode ? (data.nextPageUrl || data.nextChapterUrl || '') : (data.nextPageUrl || ''),
    prevPageUrl: data.prevPageUrl || data.prevChapterUrl || ''
  };

  try {
    const { series, chapter, reused } = await importChapter(chapterPayload, {
      title: data.seriesTitle || data.title || 'จากลิงก์',
      coverDataUrl, privateShelf: privateSpace,
      sourceLang: document.getElementById('homeLangSelect').value,
      tone: document.getElementById('homeToneSelect').value
    }, appendToSeriesId);
    setGlobalProgress(false);
    if (!reused) resetLibraryFilters();
    await refreshHomeAndLibrary();
    showToast(reused ? 'เปิดตอนที่บันทึกไว้แล้ว' : `โหลด "${chapter.title}" (${total} หน้า) เรียบร้อย!`);
    await readerEditor.openChapter(series, chapter, readerOptions);
    return true;
  } catch (err) {
    setGlobalProgress(false);
    const msg = err?.message === 'บันทึกตอนไม่สำเร็จ'
      ? 'ตอนนี้อยู่ในอีกชั้นหนึ่ง (สลับชั้นทั่วไป/ชั้นส่วนตัวในตั้งค่า)'
      : (err?.message || 'เปิดตอนไม่สำเร็จ');
    showToast(msg, 4000);
    return false;
  }
}

async function handleFetchUrl({ url, detected, appendToSeriesId = null, autoTranslateMissing = false } = {}) {
  const urlInput = document.getElementById('homeUrlInput');
  const raw = url ?? urlInput.value.trim();
  const readerOptions = { autoTranslateMissing };
  if (detected) {
    const { startPageIndex, sourceTabId, hasJsNextControl, singleImagePick } = detected;
    Object.assign(readerOptions, { startPageIndex, sourceTabId, hasJsNextControl, singleImagePick });
  }
  const rawUrl = classifyOmniboxInput(raw).url || raw;
  const settings = getSettings();
  if (chapterLoadPending) return false;

  showUrlNotice('');
  chapterLoadPending = true;
  syncHomeAction();
  setGlobalProgress(true, 'กำลังดึงรายการหน้ามังงะจากลิงก์...', 18);

  try {
    // Check the raw title before removing site branding or reopening an existing chapter.
    if (detected && !privateSpace && adultLabel(detected.title)) {
      throw Error('เปิดลิงก์นี้จากชั้นส่วนตัวในหน้าตั้งค่า');
    }
    const saved = await findSavedChapter(rawUrl);
    if (saved && !inShelf(saved.series)) throw Error('ตอนนี้อยู่ในชั้นอื่น');
    if (saved) {
      setGlobalProgress(false);
      await readerEditor.openChapter(saved.series, saved.chapter, readerOptions);
      if (!url) urlInput.value = '';
      showToast('เปิดตอนเดิมจากคลังแล้ว');
      return true;
    }
    const data = detected
      ? { ...detected, ...parseChapterTitles(detected.title, rawUrl) }
      : await fetchMangaFromUrl(rawUrl, settings.workerUrl);
    const opened = await openChapterFromImageList(data, appendToSeriesId, readerOptions);
    if (opened && rawUrl) {
      // A full history store must not reopen the browser over an imported chapter.
      try {
        const { searchHistory } = getSettings();
        const prevHist = Array.isArray(searchHistory) ? searchHistory : [];
        saveSettings({ searchHistory: [rawUrl, ...prevHist.filter(u => u !== rawUrl)].slice(0, 30) });
      } catch { showToast('บันทึกตอนแล้ว แต่บันทึกประวัติลิงก์ไม่สำเร็จ'); }
    }
    if (opened && !url) urlInput.value = '';
    return opened;
  } catch (err) {
    setGlobalProgress(false);
    if (err?.isCorsOrCloudflare) {
      showUrlNotice(err.message);
    } else {
      showToast(err.message || 'ดึงลิงก์ไม่สำเร็จ', 4200);
    }
    return false;
  } finally {
    chapterLoadPending = false;
    syncHomeAction();
    if (pendingSwReload) syncOverlayBodyLock();
  }
}

// ─── SETTINGS SYNC ───────────────────────────────────────────────────────────

function initSettingsUI() {
  const s = getSettings();
  applyTheme(s.theme);
  const safeTone = getSafeToneKey(s.tone);

  document.getElementById('homeLangSelect').value = s.sourceLang;
  document.getElementById('homeToneSelect').value = safeTone;
  const setLangEl = document.getElementById('setSourceLang');
  if (setLangEl) setLangEl.value = s.sourceLang || 'auto';
  const setGenderEl = document.getElementById('setSpeakerGender');
  if (setGenderEl) setGenderEl.value = s.speakerGender || 'auto';
  renderSettingsTonePicker(safeTone);

  document.getElementById('setGeminiKey').value = s.geminiApiKey;
  document.getElementById('setGeminiModel').value = s.geminiModel;
  document.getElementById('setWorkerUrl').value = s.workerUrl;
  document.getElementById('setFontSelect').value = s.fontFamily;
  document.getElementById('setReadingMode').value = s.readingMode;
  document.getElementById('setAutoAhead').checked = s.autoTranslateAhead;
  document.getElementById('bookmarkletCodeBox').value = buildSafariBookmarkletCode();

  const updateEngineSeg = (engine) => {
    document.querySelectorAll('#engineSegmented button').forEach((b) => {
      b.classList.toggle('active', b.dataset.engine === engine);
    });
    const geminiBox = document.getElementById('geminiConfigBox');
    if (geminiBox) geminiBox.style.display = engine === 'gemini' ? 'block' : 'none';
    syncHeaderEngineStatus();
  };
  updateEngineSeg(s.engine);

  document.querySelectorAll('#engineSegmented button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const eng = btn.dataset.engine;
      saveSettings({ engine: eng });
      updateEngineSeg(eng);
      showToast(eng === 'gemini' ? 'เปลี่ยนเป็นโหมด Gemini AI' : 'เปลี่ยนเป็นโหมด Hanru Auto');
    });
  });

  const updateOcrSeg = (ocr) => {
    document.querySelectorAll('#ocrEngineSegmented button').forEach((b) => {
      b.classList.toggle('active', b.dataset.ocr === ocr);
    });
    syncHeaderEngineStatus();
  };
  updateOcrSeg(s.ocrEngine || 'paddle');

  document.querySelectorAll('#ocrEngineSegmented button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ocr = btn.dataset.ocr;
      saveSettings({ ocrEngine: ocr });
      updateOcrSeg(ocr);
      showToast(ocr === 'paddle' ? 'เปลี่ยนเป็น Neural ONNX OCR (แม่นที่สุด)' : 'เปลี่ยนเป็น Classic Tesseract OCR');
    });
  });

  document.getElementById('btnClearOcrCache')?.addEventListener('click', async () => {
    releaseOcrWorker();
    await clearOcrModelCache();
    syncHeaderEngineStatus();
    await refreshOcrCacheInfo();
    showToast('ล้างแคชโมเดล OCR แล้ว (จะโหลดใหม่เมื่อแปลครั้งถัดไป)');
  });

  document.getElementById('setGeminiKey').addEventListener('change', (e) => {
    { const k = e.target.value.trim(); saveSettings({ geminiApiKey: k, engine: k ? 'gemini' : 'offline' }); }
    updateEngineSeg(getSettings().engine);
    showToast('บันทึก Gemini API Key ลงเครื่องแล้ว');
  });

  document.getElementById('setGeminiModel').addEventListener('change', (e) => {
    saveSettings({ geminiModel: e.target.value });
  });

  document.getElementById('btnTestGemini').addEventListener('click', async () => {
    const key = document.getElementById('setGeminiKey').value.trim();
    const model = document.getElementById('setGeminiModel').value;
    if (!key) {
      showToast('กรุณาวาง Gemini API Key ก่อนทดสอบครับ');
      return;
    }
    saveSettings({ geminiApiKey: key, geminiModel: model, engine: key ? 'gemini' : 'offline' });
    updateEngineSeg('gemini');
    showToast('กำลังทดสอบการเชื่อมต่อ Gemini...');
    try {
      await testGeminiApiKey(key, model);
      showToast('✅ เชื่อมต่อ Gemini API สำเร็จ! พร้อมแปลไม่จำกัดหน้า');
    } catch (err) {
      showToast(`❌ คีย์ใช้งานไม่ได้: ${err.message}`, 4000);
    }
  });

  const translationMode = document.getElementById('translationMode');
  translationMode.value = s.translationMode || 'balanced';
  const explainMode = () => {
    document.getElementById('modeNotice').textContent = ({
      fast: 'ลดการตรวจซ้ำและย่อภาพที่ส่งให้ Gemini ยังตรวจซ้ำหน้าว่าง',
      balanced: 'ตรวจภาพซ้ำเมื่ออ่านไม่ชัดหรือไม่พบข้อความ',
      quality: 'ตรวจ OCR เพิ่ม ส่งจุดเสี่ยงพร้อมบริบทให้บริการแปลที่เลือกตรวจอีกครั้ง ใช้โควตาเพิ่ม ดูคำแนะนำในตัวแก้ไข'
    })[translationMode.value];
  };
  explainMode();
  translationMode.onchange = () => { saveSettings({translationMode:translationMode.value}); explainMode(); };
  const autoBackground = document.getElementById('autoBackground');
  const modeKey = privateSpace ? 'privateAutoBackground' : 'autoBackground';
  autoBackground.checked = Boolean(s[modeKey]);
  autoBackground.onchange = () => saveSettings({[modeKey]:autoBackground.checked});
  const notify = document.getElementById('backgroundNotify');
  notify.checked = Boolean(s.backgroundNotify);
  notify.onchange = async () => {
    saveSettings({backgroundNotify:false});
    if (!notify.checked) return;
    notify.checked = false;
    if (!('Notification' in window)) return showToast('อุปกรณ์นี้ยังรับการแจ้งเตือนไม่ได้ บน iPhone ให้เพิ่มแอปไปที่หน้าจอโฮม');
    try {
      if (await Notification.requestPermission() === 'granted') {
        notify.checked = true;
        saveSettings({backgroundNotify:true});
      } else showToast('เปิดสิทธิ์แจ้งเตือนในตั้งค่าของอุปกรณ์เพื่อรับผลเมื่อปิดแอป');
    } catch { showToast('เปิดสิทธิ์แจ้งเตือนไม่สำเร็จ'); }
  };
  document.getElementById('setGhToken').value = s.ghToken || '';
  document.getElementById('setGhToken').addEventListener('change', (e) => {
    saveSettings({ ghToken: e.target.value.trim() });
    showToast('บันทึก GitHub Token แล้ว');
  });

  document.getElementById('setWorkerUrl').addEventListener('change', (e) => {
    saveSettings({ workerUrl: e.target.value.trim() });
    refreshWorkerHealth();
    showToast('บันทึก Cloudflare Worker URL แล้ว');
  });

  document.getElementById('btnCopyBookmarklet').addEventListener('click', async () => {
    const code = document.getElementById('bookmarkletCodeBox').value;
    try {
      await navigator.clipboard.writeText(code);
      showToast('คัดลอกโค้ดบุ๊กมาร์กแล้ว! นำไปวางใน URL บุ๊กมาร์ก Safari ได้เลย');
    } catch {
      document.getElementById('bookmarkletCodeBox').select();
      document.execCommand('copy');
      showToast('คัดลอกโค้ดบุ๊กมาร์กแล้ว');
    }
  });

  setLangEl?.addEventListener('change', (e) => {
    saveSettings({ sourceLang: e.target.value });
    document.getElementById('homeLangSelect').value = e.target.value;
    readerEditor.syncFromSettings?.();
  });

  setGenderEl?.addEventListener('change', (e) => {
    saveSettings({ speakerGender: e.target.value || 'auto' });
    readerEditor.syncFromSettings?.();
  });

  document.getElementById('setFontSelect').addEventListener('change', (e) => {
    saveSettings({ fontFamily: e.target.value });
    readerEditor.syncFromSettings?.();
  });

  document.getElementById('setReadingMode').addEventListener('change', (e) => {
    saveSettings({ readingMode: e.target.value });
    readerEditor.syncFromSettings?.();
  });

  document.getElementById('setAutoAhead').addEventListener('change', (e) => {
    saveSettings({ autoTranslateAhead: e.target.checked });
    readerEditor.syncFromSettings?.();
  });

  document.getElementById('homeLangSelect').addEventListener('change', (e) => {
    saveSettings({ sourceLang: e.target.value });
    if (setLangEl) setLangEl.value = e.target.value;
    readerEditor.syncFromSettings?.();
  });

  document.getElementById('homeToneSelect').addEventListener('change', (e) => {
    const nextTone = getSafeToneKey(e.target.value);
    saveSettings({ tone: nextTone });
    renderSettingsTonePicker(nextTone);
    readerEditor.syncFromSettings?.();
  });
}

async function refreshOcrCacheInfo() {
  const el = document.getElementById('ocrModelCacheStatus');
  if (!el) return;
  const info = await getCachedModelInfo();
  if (!info.supported) {
    el.textContent = 'เบราว์เซอร์ไม่รองรับ CacheStorage (โหลดเมื่อใช้งาน)';
  } else if (info.count > 0) {
    el.textContent = `พร้อมใช้งานออฟไลน์ (${info.count} ไฟล์โมเดลแคชในเครื่องแล้ว)`;
  } else {
    el.textContent = 'ยังไม่ได้ดาวน์โหลดโมเดล (โหลดอัตโนมัติครั้งแรกเมื่อกดแปล)';
  }
}

async function refreshStorageInfo() {
  const el = document.getElementById('storageEstimateText');
  const est = await getStorageEstimate();
  el.textContent = est ? `ใช้งานไป ${est.usageMB} MB (พื้นที่ว่างในเบราว์เซอร์ ~${est.quotaMB} MB)` : 'เก็บข้อมูลคำแปลในเครื่อง';
}

let lastQuota = null;
async function fetchQuota(base) {
  try {
    const r = await fetch(`${base}/quota`);
    if (!r.ok) return null;
    lastQuota = await r.json();
    return lastQuota;
  } catch { return null; }
}

function quotaDetailText(q) {
  const mins = Math.max(1, Math.round((new Date(q.resetAt) - Date.now()) / 60000));
  const models = (q.byModel || []).map((m) => `• ${String(m.model).split('/').pop()}: ${m.neurons.toLocaleString()}`).join('\n');
  return `ใช้ไป ${q.used.toLocaleString()} / ${q.limit.toLocaleString()} neurons (${q.percentUsed}%)\nเหลือ ${q.remaining.toLocaleString()} (${(100 - q.percentUsed).toFixed(1)}%)\n\n${models}\n\nรีเซ็ตอีก ${Math.floor(mins / 60)} ชม. ${mins % 60} นาที (07:00 น.)`;
}

function showQuotaDialog(q) {
  document.getElementById('quotaDialog')?.remove();
  const wrap = document.createElement('div');
  wrap.id = 'quotaDialog';
  wrap.className = 'modal-backdrop open';
  const body = q?.available ? quotaDetailText(q) : 'ยังอ่านโควตาไม่ได้ (ตรวจ Worker URL ในตั้งค่า)';
  wrap.innerHTML = `<div class="effects-sheet" role="dialog" aria-label="โควตา AI" style="padding:18px;max-width:420px;margin:auto;"><h3 style="margin:0 0 10px;">โควตา Cloudflare AI วันนี้</h3><pre style="white-space:pre-wrap;font:inherit;margin:0 0 14px;"></pre><button type="button" class="btn btn-primary" data-close>ปิด</button></div>`;
  wrap.querySelector('pre').textContent = body;
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.dataset.close !== undefined) wrap.remove(); });
  document.body.appendChild(wrap);
}

async function refreshQuotaChip() {
  const chip = document.getElementById('quotaChip');
  if (!chip) return;
  const base = (getSettings().workerUrl || '').trim().replace(/\/+$/, '');
  if (!base) { chip.textContent = 'AI ?'; return; }
  const q = await fetchQuota(base);
  if (q?.available) {
    chip.textContent = q.exhaustedByWorker || q.percentUsed >= 100 ? 'AI หมด' : `AI เหลือ ${(100 - q.percentUsed).toFixed(0)}%`;
    const day = new Date().toISOString().slice(0, 10);
    const warnKey = `hanru_quota_warn_${day}`;
    if (q.percentUsed >= 80 && !localStorage.getItem(warnKey)) {
      localStorage.setItem(warnKey, '1');
      showToast(`⚠️ โควตา AI ใช้ไป ${q.percentUsed}% แล้ว เหลือ ${q.remaining.toLocaleString()} neurons — หมดแล้วจะใช้ Google Translate แทน (คุณภาพต่ำกว่า)`, 6000);
    }
  } else {
    chip.textContent = q?.exhaustedByWorker ? 'AI หมด' : 'AI ?';
  }
}
document.getElementById('quotaChip')?.addEventListener('click', async () => {
  const base = (getSettings().workerUrl || '').trim().replace(/\/+$/, '');
  const q = base ? await fetchQuota(base) : null;
  await refreshQuotaChip();
  showQuotaDialog(q);
});
setTimeout(refreshQuotaChip, 1500);
setInterval(refreshQuotaChip, 5 * 60 * 1000);

async function refreshWorkerHealth() {
  const el = document.getElementById('workerHealthStatus');
  if (!el) return;
  const workerBase = (getSettings().workerUrl || '').trim().replace(/\/+$/, '');
  if (!workerBase) {
    el.className = 'health-status-pill warn';
    el.textContent = '⚠️ ยังไม่ได้ระบุ Cloudflare Worker URL';
    return;
  }
  el.className = 'health-status-pill';
  el.textContent = '⏳ กำลังตรวจสอบ Edge Worker...';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`${workerBase}/health`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const ver = data?.version ? `v${data.version}` : 'Online';
    const quotaOk = data?.aiQuotaAvailable !== false;
    el.className = quotaOk ? 'health-status-pill ok' : 'health-status-pill warn';
    const now = new Date();
    const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
    const mins = Math.max(1, Math.round((reset - now) / 60000));
    const left = `${Math.floor(mins / 60)} ชม. ${mins % 60} นาที`;
    const resetTxt = `รีเซ็ต 00:00 UTC (07:00 น. เวลาไทย) อีก ${left}`;
    const est = await getStorageEstimate().catch(() => null);
    const q = await fetchQuota(workerBase);
    const pctLine = q?.available
      ? `  ใช้ไป ${q.used.toLocaleString('th-TH')} / ${q.limit.toLocaleString('th-TH')} neurons (${q.percentUsed}%) • เหลือ ${q.remaining.toLocaleString('th-TH')} (${(100 - q.percentUsed).toFixed(1)}%)\n  ${'█'.repeat(Math.round(q.percentUsed / 10))}${'░'.repeat(10 - Math.round(q.percentUsed / 10))}`
      : '  (ยังไม่เชื่อมสถิติ Cloudflare จึงไม่ทราบเปอร์เซ็นต์ — ต้องตั้ง CF_API_TOKEN ใน Worker)';
    el.style.whiteSpace = 'pre-line';
    el.textContent = [
      `${quotaOk ? '🟢' : '🟡'} Edge Worker ${ver} ออนไลน์`,
      `• Cloudflare AI (${(data?.models || []).length || 4} โมเดล): โควตาฟรี 10,000 neurons/วัน — ${quotaOk ? 'ยังใช้ได้ (Cloudflare ไม่เปิดเผยจำนวนที่เหลือ)' : 'หมดแล้ววันนี้ ❌'}`,
      pctLine,
      `  ${resetTxt}`,
      `• Google Translate สำรอง: ไม่มีโควตากำหนด (ไม่ควบคุมเพศ/น้ำเสียง)${quotaOk ? '' : ' ← กำลังใช้อยู่'}`,
      '• OCR ในเครื่อง (PaddleOCR): ไม่จำกัด',
      est ? `• พื้นที่เก็บในเบราว์เซอร์: ใช้ ${est.usageMB} / ~${est.quotaMB} MB` : null
    ].filter(Boolean).join('\n');
  } catch (err) {
    el.className = 'health-status-pill err';
    el.textContent = `🔴 เชื่อมต่อ Worker ชั่วคราวไม่ได้ (${err?.name === 'AbortError' ? 'หมดเวลา' : 'ออฟไลน์'})`;
  } finally {
    clearTimeout(timer);
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── WIRE GLOBAL EVENTS & BOOTSTRAP ──────────────────────────────────────────

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.tab === 'browser') {
      browserTabs?.openBrowser();
      return;
    }
    switchTab(btn.dataset.tab);
  });
});

document.getElementById('engineStatusChip').addEventListener('click', () => {
  switchTab('settings');
  const settings = document.querySelector('details.advanced-settings');
  settings.open = true;
  settings.scrollIntoView({ block: 'start' });
});
document.getElementById('btnGoSettingsFromTip')?.addEventListener('click', () => switchTab('settings'));
document.getElementById('btnHomeSeeAll').addEventListener('click', () => switchTab('library'));
document.getElementById('offlineLibraryCard')?.addEventListener('click', () => switchTab('library'));

const openHeroTarget = () => {
  if (!heroTarget) return;
  if (heroTarget.chapter) readerEditor.openChapter(heroTarget.series, heroTarget.chapter);
  else openSeriesModal(heroTarget.series);
};
document.getElementById('btnHeroResume')?.addEventListener('click', openHeroTarget);
document.getElementById('heroCoverImg')?.addEventListener('click', openHeroTarget);

document.getElementById('btnToggleTheme').addEventListener('click', () => {
  const order = ['dark', 'oled', 'paper'];
  const cur = getSettings().theme || 'dark';
  const next = order[(order.indexOf(cur) + 1) % order.length];
  saveSettings({ theme: next });
  applyTheme(next);
  readerEditor.syncFromSettings?.();
});

function syncHomeAction() {
  const kind = classifyOmniboxInput(document.getElementById('homeUrlInput').value).kind;
  const btn = document.getElementById('btnFetchUrl');
  btn.disabled = chapterLoadPending || kind === 'empty';
  btn.textContent = { empty: 'ค้นหา', search: 'ค้นหา', browse: 'เปิดเว็บไซต์', chapter: 'แปลตอนนี้' }[kind];
  document.getElementById('btnOpenInBrowser').hidden = kind !== 'chapter';
}

document.getElementById('homeUrlInput').addEventListener('input', syncHomeAction);

function handleHomeOmniboxSubmit() {
  const input = document.getElementById('homeUrlInput');
  const raw = input?.value || '';
  const cls = classifyOmniboxInput(raw);
  if (chapterLoadPending || cls.kind === 'empty') return;
  if (cls.kind === 'search') {
    browserTabs?.openSearch(cls.query);
    return;
  }
  if (cls.kind === 'browse') {
    browserTabs?.openUrl(cls.url);
    return;
  }
  handleFetchUrl({ autoTranslateMissing: true });
}

document.getElementById('btnFetchUrl').addEventListener('click', handleHomeOmniboxSubmit);
document.getElementById('btnOpenInBrowser')?.addEventListener('click', () => {
  const raw = document.getElementById('homeUrlInput')?.value || '';
  browserTabs?.openOmnibox(raw, { forceBrowse: true });
});
document.getElementById('homeUrlInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleHomeOmniboxSubmit();
});

document.getElementById('btnPasteUrl').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text) {
      document.getElementById('homeUrlInput').value = text.trim();
      syncHomeAction();
      showToast('วางลิงก์จากคลิปบอร์ดแล้ว');
    } else {
      showToast('ไม่มีข้อความในคลิปบอร์ด');
    }
  } catch {
    document.getElementById('homeUrlInput').focus();
    showToast('แตะค้างที่ช่องลิงก์แล้วกด "วาง" ได้เลยครับ');
  }
});

document.getElementById('btnTryMangaDex').addEventListener('click', () => {
  document.getElementById('homeUrlInput').value = SAMPLE_MANGADEX_URL;
  document.getElementById('homeLangSelect').value = 'en';
  saveSettings({ sourceLang: 'en' });
  handleFetchUrl();
});

document.getElementById('btnLibNewLink').addEventListener('click', () => {
  switchTab('home');
  document.getElementById('homeUrlInput').focus();
});

document.getElementById('libraryViewSegmented')?.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-lib-view]');
  if (!btn) return;
  libraryViewMode = btn.dataset.libView === 'series' ? 'series' : 'chapters';
  renderLibraryView(latestLibrarySnapshot);
});

document.getElementById('libraryFilterPills')?.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-lib-filter]');
  if (!btn) return;
  libraryStatusFilter = btn.dataset.libFilter || 'all';
  renderLibraryView(latestLibrarySnapshot);
});

document.getElementById('librarySearchInput')?.addEventListener('input', (e) => {
  librarySearchQuery = e.target.value || '';
  renderLibraryView(latestLibrarySnapshot);
});

document.getElementById('btnSeriesAddLink').addEventListener('click', () => {
  document.getElementById('seriesModal').classList.remove('open');
  switchTab('home');
  document.getElementById('homeUrlInput').focus();
});

document.getElementById('btnOpenDemo').addEventListener('click', async (event) => {
  const btn = event.currentTarget;
  btn.disabled = true;
  try {
    const { series, chapter } = await ensureDemoChapter();
    await readerEditor.openChapter(series, chapter);
  } catch {
    showToast('เปิดตัวอย่างไม่สำเร็จ กรุณาลองอีกครั้ง');
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('btnAddGlossary').addEventListener('click', async () => {
  const source = document.getElementById('gloSourceInput').value.trim();
  const target = document.getElementById('gloTargetInput').value.trim();
  const seriesId = document.getElementById('gloSeriesSelect').value;
  if (!source || !target) {
    showToast('กรุณากรอกทั้งคำต้นฉบับและคำแปลภาษาไทย');
    return;
  }
  await saveGlossaryEntry({ seriesId, source, target });
  document.getElementById('gloSourceInput').value = '';
  document.getElementById('gloTargetInput').value = '';
  refreshGlossary();
  showToast(`เพิ่มคำแปล "${source} → ${target}" แล้ว`);
});

document.getElementById('btnCloseSeriesModal').addEventListener('click', () => {
  document.getElementById('seriesModal').classList.remove('open');
});
document.getElementById('seriesModal').addEventListener('click', (e) => {
  if (e.target.id === 'seriesModal') e.currentTarget.classList.remove('open');
});
document.getElementById('btnSaveSeriesRename').addEventListener('click', async () => {
  if (!activeModalSeries) return;
  const newTitle = document.getElementById('seriesRenameInput').value.trim();
  if (!newTitle) return;
  Object.assign(activeModalSeries, await saveSeries({ ...activeModalSeries, title: newTitle }));
  document.getElementById('seriesModalTitle').textContent = newTitle;
  refreshHomeAndLibrary();
  showToast('เปลี่ยนชื่อเรื่องเรียบร้อย');
});
document.getElementById('btnDeleteSeries').addEventListener('click', async () => {
  if (!activeModalSeries) return;
  if (!confirm(`ต้องการลบเรื่อง "${activeModalSeries.title}" และทุกตอนออกจากเครื่องใช่ไหม?`)) return;
  await deleteSeries(activeModalSeries.id);
  document.getElementById('seriesModal').classList.remove('open');
  refreshHomeAndLibrary();
  refreshGlossary();
  showToast('ลบเรื่องออกจากคลังแล้ว');
});

document.getElementById('btnClearStorage').addEventListener('click', async () => {
  if (!confirm('ล้างมังงะและคลังคำแปลทั้งหมดในเครื่องนี้ใช่ไหม? (API Key ในตั้งค่าจะยังคงอยู่)')) return;
  await clearAllData();
  document.getElementById('dialogResults').replaceChildren();
  document.getElementById('updateResults').replaceChildren();
  document.getElementById('dialogQuery').value = '';
  await clearImageCache().catch(() => {});
  await refreshHomeAndLibrary();
  await refreshGlossary();
  await refreshStorageInfo();
  showToast('ล้างคลังข้อมูลเรียบร้อย');
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  document.getElementById('btnInstallPwa').style.display = 'inline-flex';
});

document.getElementById('btnInstallPwa').addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  document.getElementById('btnInstallPwa').style.display = 'none';
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let swReloading = false;
    if (hadController) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (swReloading) return;
        const readerOpen = Boolean(document.getElementById('readerOverlay')?.classList.contains('open'));
        const browserOpen = Boolean(document.getElementById('browserOverlay')?.classList.contains('open'));
        if (chapterLoadPending || readerOpen || browserOpen || privateSpace) {
          pendingSwReload = true;
          return;
        }
        swReloading = true;
        window.location.reload();
      });
    }
    // Controlled navigations already trigger a browser update check. Starting
    // another fetch during a shelf switch can race WebKit's document teardown.
    if (!hadController) navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

const showProfile=installLibraryTools({
  reader: readerEditor, notify: showToast, progress: setGlobalProgress,
  refresh: () => Promise.all([refreshHomeAndLibrary(),refreshGlossary(),refreshStorageInfo()]),
  openNext: (url, id) => handleFetchUrl({ url, appendToSeriesId: id })
});

async function prepareHistory() {
  if (privateSpace) return;
  const series = (await getAllSeries()).filter(privateSeries);
  const chapters = (await Promise.all(series.map(s=>getChaptersBySeries(s.id)))).flat();
  const terms = ['newxtoon', ...series.map(s=>s.title), ...chapters.flatMap(c=>[c.sourceUrl, c.coverUrl])].filter(Boolean);
  const sensitive = separateHistory(terms);
  const settings = getSettings();
  const moved = settings.searchHistory.filter(sensitive);
  if (moved.length) saveSettings({searchHistory:settings.searchHistory.filter(s=>!sensitive(s)), privateHistory:[...new Set([...(settings.privateHistory || []),...moved])]});
}

document.getElementById('enterPrivate').onclick = () => changeShelf(true);
document.getElementById('leavePrivate').onclick = () => changeShelf(false);
document.getElementById('moveShelf').onclick = async () => {
  if (!activeModalSeries) return;
  const s = activeModalSeries;
  if (privateSpace && !confirm('ย้ายเรื่องนี้ไปแสดงในคลังทั่วไป รวมถึงปกและประวัติอ่านต่อหรือไม่?')) return;
  await saveSeries({...s,privateShelf:!privateSpace,tone:privateSpace && s.tone==='adult_18' ? 'natural' : s.tone});
  localStorage.setItem('hanru.shelfRevision',String(Date.now()));
  changeShelf(false);
};
window.addEventListener('storage', e=>{ if(e.key==='hanru.shelfRevision') changeShelf(false); });
document.getElementById('libraryGlossary').onclick = () => switchTab('glossary');
document.getElementById('backFromGlossary').onclick = () => switchTab('library');
async function boot() {
  if (privateSpace) {
    for (const id of ['homeToneSelect','modalToneSelect']) document.getElementById(id).add(new Option('18+ · สำหรับผู้ใหญ่','adult_18'));
    document.getElementById('roomTitle').textContent = 'ชั้นส่วนตัว';
    document.getElementById('moveShelf').textContent = 'ย้ายไปคลังทั่วไป';
  }
  await prepareHistory();
  initBrowserTabs();
  initSettingsUI();
  navigator.storage?.persist?.().catch(() => {});
  await refreshHomeAndLibrary();
  await refreshGlossary();
  await refreshStorageInfo();
  await refreshOcrCacheInfo();
  refreshWorkerHealth();
  await checkIncomingBookmarklet();
}

boot();

// Global safety net: never let a stray error freeze the UI
window.addEventListener('unhandledrejection', (e) => { console.warn('unhandled', e.reason); e.preventDefault(); });
window.addEventListener('error', (e) => console.warn('error', e.message));

let pendingBackup = null;
const backupFile = document.getElementById('backupFile');
const backupStatus = document.getElementById('restorePreview');
const confirmRestore = document.getElementById('restoreConfirm');
document.getElementById('exportLibrary').onclick = async () => {
  try {
    const { exportLibrary } = await import('./library-backup.js');
    const url = URL.createObjectURL(await exportLibrary());
    const a = document.createElement('a');
    a.href = url; a.download = 'Hanru-' + new Date().toISOString().slice(0,10) + '.hanru';
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) { backupStatus.textContent = err.message; }
};
document.getElementById('importLibrary').onclick = () => backupFile.click();
backupFile.onchange = async () => {
  const file = backupFile.files[0];
  if (!file) return;
  pendingBackup = null; confirmRestore.hidden = true;
  try {
    const { readLibraryBackup, restoreLibrary } = await import('./library-backup.js');
    const data = await readLibraryBackup(file);
    const count = await restoreLibrary(data, true);
    pendingBackup = data;
    backupStatus.textContent = `เพิ่ม ${count} ตอน · ซ้ำ ${data.chapters.length - count} ตอน · เก็บตอนเดิมไว้`;
    confirmRestore.hidden = false;
  } catch (err) { backupStatus.textContent = err.message; }
  backupFile.value = '';
};
confirmRestore.onclick = async () => {
  if (!pendingBackup || confirmRestore.disabled) return;
  confirmRestore.disabled = true;
  try {
    const { restoreLibrary } = await import('./library-backup.js');
    const count = await restoreLibrary(pendingBackup);
    pendingBackup = null; confirmRestore.hidden = true;
    backupStatus.textContent = `กู้คืนแล้ว ${count} ตอน`;
    await refreshHomeAndLibrary();
  } catch (err) { backupStatus.textContent = err.message; }
  finally { confirmRestore.disabled = false; }
};

async function openNotificationChapter(id) {
  const chapter = id && await getChapter(id);
  if (chapter) {
    const series = await getSeries(chapter.seriesId);
    if (inShelf(series)) await readerEditor.openChapter(series,chapter);
  }
}
const pollJobs = () => collectBackground().catch(() => {});
pollJobs();
setInterval(pollJobs,20000);
window.addEventListener('online',pollJobs);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollJobs(); });
window.addEventListener('hanru-job-ended', async e => {
  const notice = document.getElementById('backgroundNotice');
  notice.hidden = false;
  notice.textContent = e.detail.expired ? 'ยังไม่ได้ผลแปลจากคลาวด์ เปิดตอนเพื่อลองใหม่' : e.detail.remaining ? `รับผลแล้ว เหลือ ${e.detail.remaining} หน้า เปิดตอนเพื่อแปลต่อ` : 'แปลเบื้องหลังครบแล้ว';
  await refreshHomeAndLibrary();
});
navigator.serviceWorker?.addEventListener('message', async e => {
  if (e.data?.type === 'hanru-open') {
    await pollJobs();
    await openNotificationChapter(e.data.chapter);
  }
});
const fromNotification = new URL(location.href).searchParams.get('hanruChapter');
if (fromNotification) pollJobs().then(() => openNotificationChapter(fromNotification));
