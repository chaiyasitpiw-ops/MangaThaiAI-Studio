import { installDailyUsage } from './daily-usage.js';
import { installScenery, installShelfSearch } from './home.js';
import {readingLibrary, clearReadingHistory} from './reading-library.js';
import {sceneTagLabel, openQuoteCardModal} from './reading-fun.js';
import {suggestGenre} from './reading-flow.js';
import {installCare} from './library-care.js';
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
  importGeneralSource,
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
  addPrivateHistory, clearShelfData, legacyPrivateTerms
} from './db.js';
import { createThumbnailDataUrl, loadImageElement } from './canvas-renderer.js';
import { GH_REPO } from './cloud-actions.js';
import { parseChapterTitles, fetchMangaFromUrl, fetchImageAsBlob, clearImageCache } from './url-fetcher.js';
import { collectBackground, devicePush } from './background-jobs.js';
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
import { offerPrivateShelf } from './portable.js';
import { pendingPrivateInput, shelfName, adultLabel, allowedTone, changeShelf, globalScope, inShelf, privateSpace, separateHistory } from './private-space.js';
import { TONE_PRESETS } from './slang.js';
import { escapeHtml } from './dom-utils.js';
import { installModalA11y } from './modal-a11y.js';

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
let wasReaderOpen = false;

function syncOverlayBodyLock() {
  const readerOpen = Boolean(document.getElementById('readerOverlay')?.classList.contains('open'));
  const browserOpen = Boolean(document.getElementById('browserOverlay')?.classList.contains('open'));
  if (wasReaderOpen && !readerOpen && toastEl) {
    clearTimeout(toastEl._t);
    toastEl.classList.remove('show');
  }
  wasReaderOpen = readerOpen;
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

function showUrlNotice(message = '', url = '') {
  const box = document.getElementById('urlErrorNotice');
  if (!message) {
    box.style.display = 'none';
    box.innerHTML = '';
    return;
  }
  box.innerHTML = `
    <div>${escapeHtml(message)}</div>
    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
      <button type="button" id="btnNoticeTranslateImage" class="btn btn-primary btn-sm">แปลจากภาพหน้าจอ</button>
      <button type="button" id="btnNoticeCopyBm" class="btn btn-primary btn-sm">📋 คัดลอกบุ๊กมาร์ก Safari</button>
      <button type="button" id="btnNoticeGoSettings" class="btn btn-secondary btn-sm">⚙️ ตั้งค่า Worker ฟรี</button>
    </div>
  `;
  box.style.display = 'block';
  const imageButton = box.querySelector('#btnNoticeTranslateImage');
  imageButton.onclick = () => document.getElementById('browserImageFile').click();
  if (/^https?:\/\//i.test(url)) {
    const link = document.createElement('a');
    link.className = 'btn btn-secondary btn-sm';
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'เปิดเว็บต้นฉบับ ↗';
    imageButton.before(link);
  }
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
  onClearBrowsingHistory: () => browserTabs?.clearBrowsingHistory() || false,
  onStepBrowserNextImage: (tabId, dir, seen) => browserTabs?.stepTabNextImage(tabId, dir, seen),
  onOverlayVisibilityChanged: syncOverlayBodyLock
});

function initBrowserTabs() {
  browserTabs = createBrowserTabs({
    offerPrivateShelf,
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
        speaker: 'เรน', listener: 'อากิ', mood: 'ตะโกน',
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
        speaker: 'อากิ', listener: 'เรน', mood: 'เยือกเย็น',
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
        speaker: 'เรน', listener: 'อากิ', mood: 'ฮึกเหิม',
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

const THEME_NAMES = {
  dark: 'สตูดิโอราตรี (Ink)',
  oled: 'มืดสนิท (OLED)',
  paper: 'กระดาษวาชิ (Paper)'
};

const FONT_STACKS = {
  mali: "'Mali', sans-serif",
  kanit: "'Kanit', sans-serif",
  chakrapetch: "'Chakra Petch', sans-serif",
  sriracha: "'Sriracha', cursive",
  itim: "'Itim', sans-serif"
};

let toneFilterQuery = '';

function applyTheme(theme) {
  const active = THEME_NAMES[theme] ? theme : 'dark';
  document.documentElement.setAttribute('data-theme', active);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', active === 'paper' ? '#f9f4ea' : active === 'oled' ? '#000000' : '#0d0f14');
  }
  document.querySelectorAll('#settingsThemePicker [data-theme-choice]').forEach((btn) => {
    const isSelected = btn.dataset.themeChoice === active;
    btn.classList.toggle('active', isSelected);
    btn.setAttribute('aria-checked', String(isSelected));
    btn.setAttribute('aria-pressed', String(isSelected));
  });
  const toggleBtn = document.getElementById('btnToggleTheme');
  if (toggleBtn) {
    const tip = `ธีม: ${THEME_NAMES[active]} — แตะเพื่อสลับ`;
    toggleBtn.title = tip;
    toggleBtn.setAttribute('aria-label', tip);
  }
}

const FONT_CHIP_LABELS = {
  mali: 'Mali',
  kanit: 'Kanit',
  chakrapetch: 'Chakra Petch',
  sriracha: 'Sriracha',
  itim: 'Itim'
};

function renderFontQuickChips(activeFont = getSettings().fontFamily) {
  const host = document.getElementById('fontQuickChips');
  if (!host) return;
  const activeKey = FONT_STACKS[activeFont] ? activeFont : 'mali';
  host.innerHTML = '';
  for (const [key, label] of Object.entries(FONT_CHIP_LABELS)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `font-quick-chip${key === activeKey ? ' active' : ''}`;
    btn.dataset.fontChoice = key;
    btn.style.fontFamily = FONT_STACKS[key];
    btn.setAttribute('aria-pressed', String(key === activeKey));
    btn.textContent = label;
    btn.addEventListener('click', () => {
      saveSettings({ fontFamily: key });
      const sel = document.getElementById('setFontSelect');
      if (sel) sel.value = key;
      syncFontPreview(key);
      readerEditor.syncFromSettings?.();
    });
    host.appendChild(btn);
  }
}

function syncFontPreview(fontKey) {
  const el = document.getElementById('fontPreviewSample');
  const key = FONT_STACKS[fontKey] ? fontKey : 'mali';
  if (el) {
    el.style.fontFamily = FONT_STACKS[key];
    el.dataset.font = key;
  }
  document.querySelectorAll('#fontQuickChips [data-font-choice]').forEach((btn) => {
    const isSelected = btn.dataset.fontChoice === key;
    btn.classList.toggle('active', isSelected);
    btn.setAttribute('aria-pressed', String(isSelected));
  });
}

function getSafeToneKey(tone) {
  return TONE_PRESETS[tone] && allowedTone(tone) ? tone : 'natural';
}

function renderSettingsTonePicker(activeTone = getSettings().tone) {
  const host = document.getElementById('settingsTonePicker');
  if (!host) return;
  const current = getSafeToneKey(activeTone);
  const spotlight = document.getElementById('activeTonePreview');
  const currentPreset = TONE_PRESETS[current];
  if (spotlight && currentPreset) {
    spotlight.innerHTML = `
      <div class="active-tone-head">
        <span class="active-tone-kicker">กำลังใช้อยู่</span>
        ${currentPreset.badge ? `<span class="tone-badge">${escapeHtml(currentPreset.badge)}</span>` : ''}
      </div>
      <div class="active-tone-title">${escapeHtml(currentPreset.label)}</div>
      <div class="active-tone-desc">${escapeHtml(currentPreset.desc)}</div>
      <div class="tone-card-sample">“${escapeHtml(currentPreset.sample)}”</div>
    `;
  }

  const q = toneFilterQuery.trim().toLowerCase();
  host.innerHTML = '';
  let shown = 0;
  for (const [key, preset] of Object.entries(TONE_PRESETS)) {
    if (!allowedTone(key)) continue;
    if (q) {
      const hay = `${key} ${preset.label} ${preset.desc} ${preset.sample}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    shown++;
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
      syncHeaderEngineStatus();
      readerEditor.syncFromSettings?.();
      showToast(`เปลี่ยนแนวคำแปลเป็น "${preset.label}" แล้ว`);
    });
    host.appendChild(card);
  }
  if (!shown) {
    const empty = document.createElement('div');
    empty.className = 'tone-empty-filter';
    empty.innerHTML = `<span>ไม่พบแนวคำแปลที่ตรงกับ “${escapeHtml(toneFilterQuery.trim())}”</span><button type="button" class="btn btn-secondary btn-sm">ล้างคำค้น</button>`;
    empty.querySelector('button')?.addEventListener('click', () => {
      toneFilterQuery = '';
      const filterEl = document.getElementById('toneFilterInput');
      if (filterEl) filterEl.value = '';
      renderSettingsTonePicker(current);
    });
    host.appendChild(empty);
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
  syncFontPreview(s.fontFamily);
  const modeEl = document.getElementById('setReadingMode');
  if (modeEl) modeEl.value = s.readingMode;
  const aheadEl = document.getElementById('setAutoAhead');
  if (aheadEl) aheadEl.checked = Boolean(s.autoTranslateAhead);
  document.querySelectorAll('#ocrEngineSegmented button').forEach((b) => {
    b.classList.toggle('active', b.dataset.ocr === (s.ocrEngine || 'paddle'));
  });
  syncHeaderEngineStatus();
}

function syncHeaderEngineStatus() {
  const s = getSettings();
  const classic = s.ocrEngine === 'tesseract';
  const loaded = classic ? loadedTesseractLanguage() : (workerLanguage() || loadedPaddleLanguage());
  const ocrName = classic ? 'Tesseract' : 'PaddleOCR';
  const ocr = document.getElementById('homeOcrStatus');
  const translation = document.getElementById('homeTranslationStatus');
  ocr.textContent = loaded
    ? `อ่านข้อความบนเครื่องได้แล้ว (${ocrName} · ${loaded})`
    : `อ่านข้อความบนเครื่องด้วย ${ocrName} · เตรียมโมเดลเมื่อใช้ครั้งแรก`;
  translation.textContent = 'Google Translate ออนไลน์ · ไม่ต้องใช้คีย์แปลภาษา';
  const chipLabel = document.getElementById('engineStatusLabel');
  if (chipLabel) {
    const safeTone = getSafeToneKey(s.tone);
    const preset = TONE_PRESETS[safeTone];
    const shortTone = String(preset?.label || 'ธรรมชาติ')
      .replace(/^[^\p{L}\p{N}]+/u, '')
      .split('/')[0]
      .trim();
    const langCode = String(s.sourceLang || 'auto').toUpperCase();
    chipLabel.textContent = `${langCode} → TH · ${shortTone}`;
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

const libraryGenre = document.getElementById('libraryGenre');
const categoryOf = series => String(series.category || '').trim();

// Use only the active shelf. A custom category can share a name with a tone.
function refreshGenreOptions(seriesList) {
  const selected = libraryGenre.value;
  libraryGenre.replaceChildren(new Option('ทุกแนว', ''));
  const categories = [...new Set(seriesList.map(categoryOf).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'th'));
  const tones = new Set(seriesList.map(series => getSafeToneKey(series.tone)));
  function addGroup(label, entries) {
    if (!entries.length) return;
    const group = document.createElement('optgroup');
    group.label = label;
    for (const [value, name] of entries) group.append(new Option(name, value));
    libraryGenre.append(group);
  }
  addGroup('หมวดหมู่ของฉัน', categories.map(name => ['category:' + name, name]));
  addGroup('แนวคำแปล', Object.entries(TONE_PRESETS)
    .filter(([key]) => tones.has(key))
    .map(([key, preset]) => ['tone:' + key, preset.label]));
  libraryGenre.value = selected;
  if (libraryGenre.selectedIndex < 0) libraryGenre.selectedIndex = 0;
}

function resetLibraryFilters() {
  libraryGenre.value = '';
  document.getElementById('favoritesOnly').checked = false;
  document.getElementById('readingFilter').value = '';
  libraryStatusFilter = 'all';
  librarySearchQuery = '';
  const searchEl = document.getElementById('librarySearchInput');
  if (searchEl) searchEl.value = '';
  const clearBtn = document.getElementById('btnClearLibrarySearch');
  if (clearBtn) clearBtn.hidden = true;
}

libraryGenre.onchange = document.getElementById('readingFilter').onchange = () => renderLibraryView(latestLibrarySnapshot);
function renderLibraryView(snapshot,limit=48) {
  document.getElementById('moreBooks')?.remove();
  function visible(items,host) {
    if(items.length>limit) {
      const more=document.createElement('button');
      more.id='moreBooks';
      more.className='btn btn-secondary btn-sm';
      more.textContent='แสดงเพิ่มเติม · เหลือ '+(items.length-limit);
      more.onclick=()=>renderLibraryView(snapshot,limit+48);
      host.after(more);
    }
    return items.slice(0,limit);
  }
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
        <div class="empty-actions">
          <button type="button" class="btn btn-primary btn-sm" data-empty-act="new-link">+ วางลิงก์ใหม่</button>
          <button type="button" class="btn btn-secondary btn-sm" data-empty-act="demo">อ่านตอนตัวอย่าง</button>
        </div>
      </div>`;
    chapterListEl.querySelector('[data-empty-act="new-link"]')?.addEventListener('click', () => {
      switchTab('home');
      document.getElementById('homeUrlInput')?.focus();
    });
    chapterListEl.querySelector('[data-empty-act="demo"]')?.addEventListener('click', () => {
      document.getElementById('btnOpenDemo')?.click();
    });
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
  const genre = libraryGenre.value;
  const favorite = document.getElementById('favoritesOnly').checked;
  const reading = document.getElementById('readingFilter').value;
  const matches = filterArchiveItems(isChapters ? chapterItems : seriesItems, 'all', librarySearchQuery)
    .filter(({ series }) =>
      (!favorite || series.favorite) && (!reading || series.readingStatus === reading) &&
      (!genre || genre === 'category:' + categoryOf(series) || genre === 'tone:' + getSafeToneKey(series.tone)));
  const statusOf = item => (item.statusInfo || item.summary).status;
  const countMap = { all: matches.length, done: 0, partial: 0, untranslated: 0 };
  for (const item of matches) countMap[statusOf(item)]++;
  const filtered = libraryStatusFilter === 'all' ? matches : matches.filter(item => statusOf(item) === libraryStatusFilter);
  for (const [key, val] of Object.entries(countMap)) {
    const cntEl = document.querySelector(`#libraryFilterPills [data-cnt="${key}"]`);
    if (cntEl) cntEl.textContent = String(val);
  }

  if (isChapters) {
    grid.style.display = 'none';
    chapterListEl.style.display = 'flex';
    chapterListEl.innerHTML = '';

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

    for (const item of visible(filtered,chapterListEl)) {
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
            <span class="archive-series">${series.favorite?'★ ':''}${escapeHtml(series.title)}${series.rating?' · '+Number(series.rating)+'/5':''}</span>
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
            <button type="button" class="btn btn-secondary btn-sm archive-more-btn" data-act="series" title="ดูทุกตอนของเรื่องนี้" aria-label="จัดการเรื่อง">⋯</button>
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

    for (const item of visible(filtered,grid)) {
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
        <div class="cover-title" style="cursor:pointer;">${series.favorite?'★ ':''}${escapeHtml(series.title)}${series.rating?' · '+Number(series.rating)+'/5':''}</div>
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
  const allSeries = await getAllSeries();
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
  refreshGenreOptions(seriesList);
  if (document.activeElement === homeInput) showShelfMatches();
  else renderShelfMatches();
  readingLibrary(seriesList,chaptersBySeriesId,readerEditor);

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
        <img src="./assets/shelf-cat.webp" width="224" height="112" alt="">
        <div>
          <h3>ชั้นหนังสือยังว่างอยู่</h3>
          <p>เรื่องที่คุณเปิดอ่านจะเก็บไว้ที่นี่</p>
          <div class="empty-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-empty-act="demo">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3v18l14-9Z"/></svg>
              อ่านตอนตัวอย่าง
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-empty-act="browser">ค้นหามังงะ</button>
          </div>
        </div>
      </div>`;
    rail.querySelector('[data-empty-act="demo"]')?.addEventListener('click', () => {
      document.getElementById('btnOpenDemo')?.click();
    });
    rail.querySelector('[data-empty-act="browser"]')?.addEventListener('click', () => {
      browserTabs?.openBrowser();
    });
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
        const readPct = Math.min(100, Math.round(((activeCh.lastPageIndex || 0) + 1) * 100 / Math.max(1, activeCh.pageCount)));
        document.querySelector('#heroContinueSection .hero-kicker').textContent =
          'อ่านค้างไว้ · ' + readPct + '%';
        const heroProgressFill = document.getElementById('heroProgressFill');
        if (heroProgressFill) heroProgressFill.style.width = `${readPct}%`;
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
    card.addEventListener('click', () => openShelfItem(item));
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

  const scenesDetails = document.getElementById('seriesScenesDetails');
  const scenesCount = document.getElementById('seriesScenesCount');
  const scenesGrid = document.getElementById('seriesScenesGrid');
  const bookmarks = Array.isArray(series.bookmarks) ? series.bookmarks : [];
  if (scenesDetails && scenesGrid) {
    scenesDetails.hidden = bookmarks.length === 0;
    scenesDetails.open = false;
    if (scenesCount) scenesCount.textContent = String(bookmarks.length);
    scenesGrid.replaceChildren();
    for (const entry of bookmarks) {
      const card = document.createElement('article');
      card.className = 'scene-card';
      if (entry.thumbDataUrl) {
        const img = document.createElement('img');
        img.className = 'scene-thumb';
        img.src = entry.thumbDataUrl;
        img.alt = entry.quote || entry.note || entry.title || 'ฉากโปรด';
        card.append(img);
      }
      const tagText = sceneTagLabel(entry.tag);
      if (tagText) {
        const pill = document.createElement('span');
        pill.className = 'scene-tag-pill';
        pill.textContent = tagText;
        card.append(pill);
      }
      if (entry.quote) {
        const q = document.createElement('p');
        q.className = 'scene-quote-text';
        q.textContent = `“${entry.quote}”`;
        card.append(q);
      }
      if (entry.note) {
        const noteEl = document.createElement('p');
        noteEl.className = 'scene-note-text';
        noteEl.textContent = entry.note;
        card.append(noteEl);
      }
      const actions = document.createElement('div');
      actions.className = 'scene-card-actions';
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'mini-btn';
      jumpBtn.textContent = `${entry.title || 'ตอน'} · หน้า ${(entry.index || 0) + 1}`;
      jumpBtn.onclick = () => {
        const target = chapters.find((c) => c.id === entry.chapterId);
        if (!target) return showToast('ไม่พบตอนนี้ในคลัง');
        document.getElementById('seriesModal').classList.remove('open');
        readerEditor.openChapter(series, target, { startPageIndex: entry.index || 0 });
      };
      const quoteBtn = document.createElement('button');
      quoteBtn.type = 'button';
      quoteBtn.className = 'mini-btn';
      quoteBtn.textContent = '🎨 การ์ดคำคม';
      quoteBtn.onclick = () => openQuoteCardModal(entry, series.title, showToast);
      actions.append(jumpBtn, quoteBtn);
      card.append(actions);
      scenesGrid.append(card);
    }
  }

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
        showToast('ย้ายตอนไปถังขยะ 30 วันแล้ว');
      });
      listEl.appendChild(row);
    }
  }

  document.getElementById('seriesModal').classList.add('open');
}

// ─── GLOSSARY ────────────────────────────────────────────────────────────────

async function refreshGlossary() {
  const seriesList = await getAllSeries();
  const entries = await getGlossary();
  const seriesMap = Object.fromEntries(seriesList.map((s) => [s.id, s.title]));
  const listEl = document.getElementById('glossaryList');

  if (!entries.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        <h3>ยังไม่มีคำศัพท์ในคลังคำแปล</h3>
        <p>ตั้งชื่อตัวละครหรือคำเฉพาะไว้ที่นี่ เพื่อแปลชื่อตรงกันทุกตอน</p>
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
    offerPrivateShelf(data.sourceUrl || homeInput.value);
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
      tone: settings.comfort?.autoGenre
        ? suggestGenre([data.seriesTitle,data.title,data.sourceUrl].join(' '),document.getElementById('homeToneSelect').value)
        : document.getElementById('homeToneSelect').value
    }, appendToSeriesId);
    setGlobalProgress(false);
    if (!reused) resetLibraryFilters();
    await refreshHomeAndLibrary();
    showToast(reused ? 'เปิดตอนที่บันทึกไว้แล้ว' : `โหลด "${chapter.title}" (${total} หน้า) เรียบร้อย!`);
    await readerEditor.openChapter(series, chapter, readerOptions);
    return true;
  } catch (err) {
    setGlobalProgress(false);
    const msg = err?.message || 'เปิดตอนไม่สำเร็จ';
    showToast(msg, 4000);
    return false;
  }
}

async function handleFetchUrl({ url, detected, appendToSeriesId = null, autoTranslateMissing = false } = {}) {
  const urlInput = document.getElementById('homeUrlInput');
  const raw = url ?? urlInput.value.trim();
  const readerOptions = { autoTranslateMissing, adaptiveOpen: autoTranslateMissing && !!getSettings().comfort?.adaptive };
  if (detected) {
    readerOptions.chapterLinks = detected.chapterLinks;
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
    if (!privateSpace && [rawUrl,detected?.title,detected?.contentRating].some(adultLabel)) {
      setGlobalProgress(false);
      offerPrivateShelf(rawUrl);
      return false;
    }
    const saved = privateSpace && !detected
      ? await importGeneralSource(rawUrl, {
          sourceLang: document.getElementById('homeLangSelect').value,
          tone: document.getElementById('homeToneSelect').value
        }, appendToSeriesId)
      : await findSavedChapter(rawUrl);
    if (saved) {
      setGlobalProgress(false);
      if (saved.reused === false) {
        resetLibraryFilters();
        await refreshHomeAndLibrary();
      }
      await readerEditor.openChapter(saved.series, saved.chapter, readerOptions);
      if (!url) urlInput.value = '';
      showToast(saved.reused === false ? 'เพิ่มภาพต้นฉบับในชั้นส่วนตัวแล้ว' : 'เปิดตอนเดิมจากคลังแล้ว');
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
      showUrlNotice(err.message, rawUrl);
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
  document.getElementById('btnSettingsClearBrowsing')?.addEventListener('click', () => browserTabs?.clearBrowsingHistory());
  document.getElementById('btnSettingsClearReading')?.addEventListener('click', () => {
    if (clearReadingHistory()) showToast('ล้างประวัติเปิดอ่านแล้ว คลังและหน้าอ่านค้างยังอยู่');
  });
  applyTheme(s.theme);
  const safeTone = getSafeToneKey(s.tone);

  document.getElementById('homeLangSelect').value = s.sourceLang;
  document.getElementById('homeToneSelect').value = safeTone;
  const setLangEl = document.getElementById('setSourceLang');
  if (setLangEl) setLangEl.value = s.sourceLang || 'auto';
  const setGenderEl = document.getElementById('setSpeakerGender');
  if (setGenderEl) setGenderEl.value = s.speakerGender || 'auto';
  renderSettingsTonePicker(safeTone);

  document.querySelectorAll('#settingsThemePicker [data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.themeChoice;
      if (!THEME_NAMES[next]) return;
      saveSettings({ theme: next });
      applyTheme(next);
      readerEditor.syncFromSettings?.();
      showToast(`เปลี่ยนธีมเป็น ${THEME_NAMES[next]} แล้ว`);
    });
  });

  document.getElementById('toneFilterInput')?.addEventListener('input', (e) => {
    toneFilterQuery = e.target.value || '';
    renderSettingsTonePicker(getSettings().tone);
  });

  document.getElementById('setWorkerUrl').value = s.workerUrl;
  document.getElementById('setFontSelect').value = s.fontFamily;
  renderFontQuickChips(s.fontFamily);
  syncFontPreview(s.fontFamily);
  document.getElementById('setReadingMode').value = s.readingMode;
  document.getElementById('setAutoAhead').checked = s.autoTranslateAhead;
  document.getElementById('bookmarkletCodeBox').value = buildSafariBookmarkletCode();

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

  const translationMode = document.getElementById('translationMode');
  translationMode.value = s.translationMode || 'balanced';
  const explainMode = () => {
    document.getElementById('modeNotice').textContent = ({
      fast: 'ลดการตรวจซ้ำ ยังตรวจซ้ำหน้าว่าง',
      balanced: 'ตรวจภาพซ้ำเมื่ออ่านไม่ชัดหรือไม่พบข้อความ',
      quality: 'ตรวจ OCR เพิ่มและขอคำแนะนำ AI เฉพาะจุดเสี่ยง สูงสุด 2 กล่องต่อหน้าเมื่อใช้ตัวแปลที่รองรับ'
    })[translationMode.value];
  };
  explainMode();
  translationMode.onchange = () => { saveSettings({translationMode:translationMode.value}); explainMode(); };
  document.getElementById('backgroundRepo').textContent = GH_REPO;
  const autoBackground = document.getElementById('autoBackground');
  autoBackground.checked = Boolean(s.autoBackground);
  autoBackground.onchange = () => saveSettings({autoBackground:autoBackground.checked});
  const notify = document.getElementById('backgroundNotify');
  notify.checked = Boolean(s.backgroundNotify);
  notify.onchange = async () => {
    saveSettings({backgroundNotify:false});
    if (!notify.checked) return;
    notify.checked = false;
    notify.disabled = true;
    try {
      await devicePush(true);
      notify.checked = true;
      saveSettings({backgroundNotify:true});
      showToast('พร้อมรับแจ้งเตือนเมื่อแปลเสร็จ');
    } catch (err) {
      showToast(err.message || 'เปิดสิทธิ์แจ้งเตือนไม่สำเร็จ');
    } finally { notify.disabled = false; }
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
    syncHeaderEngineStatus();
    readerEditor.syncFromSettings?.();
  });

  setGenderEl?.addEventListener('change', (e) => {
    saveSettings({ speakerGender: e.target.value || 'auto' });
    readerEditor.syncFromSettings?.();
  });

  document.getElementById('setFontSelect').addEventListener('change', (e) => {
    saveSettings({ fontFamily: e.target.value });
    syncFontPreview(e.target.value);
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
    syncHeaderEngineStatus();
    readerEditor.syncFromSettings?.();
  });

  document.getElementById('homeToneSelect').addEventListener('change', (e) => {
    const nextTone = getSafeToneKey(e.target.value);
    saveSettings({ tone: nextTone });
    renderSettingsTonePicker(nextTone);
    syncHeaderEngineStatus();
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
  el.textContent = est ? `ใช้งานไป ${est.usageMB} MB (พื้นที่ว่างในเบราว์เซอร์ ~${est.remainingMB} MB)${est.usageMB>=est.quotaMB*.85?" · ใกล้เต็ม ควรสำรองข้อมูล":""}` : 'เก็บข้อมูลคำแปลในเครื่อง';
}

function checkOfflineFiles() {
  const controller=navigator.serviceWorker?.controller;
  if (!controller) return Promise.resolve('ยังไม่มีไฟล์ออฟไลน์ที่ควบคุมหน้านี้ ลองเปิดใหม่เมื่อออนไลน์');
  return new Promise(resolve=>{
    const {port1,port2}=new MessageChannel();
    const finish=data=>{
      port1.close();
      clearTimeout(timer);
      resolve(data?.total ? 'ไฟล์แอปออฟไลน์ '+data.ready+'/'+data.total+' ไม่รวมภาพตอน' :
        'ตรวจไฟล์ออฟไลน์ไม่ได้ ลองตรวจหาอัปเดต');
    };
    const timer=setTimeout(()=>finish(null),8000);
    port1.onmessage=event=>finish(event.data);
    try { controller.postMessage('check-core',[port2]); }
    catch { finish(null); }
  });
}

document.getElementById('checkDevice')?.addEventListener('click',async event=>{
  const button=event.currentTarget;
  const result=document.getElementById('deviceResult');
  button.disabled=true;
  result.textContent='กำลังตรวจไฟล์แอปและคู่ภาษา…';
  try {
    const lang=getSettings().sourceLang;
    const {devicePair}=await import('./local-review.js');
    const [files,pair]=await Promise.all([checkOfflineFiles(),devicePair(lang)]);
    result.textContent=[files,'ใช้กฎตรวจภาษาได้',pair ?
      'แปลบนเครื่องได้ ('+pair.sourceLanguage+' → th)' :
      'ยังไม่พบคู่แปลบนเครื่องสำหรับภาษาที่ตั้งไว้ ('+lang+')'].join(' · ');
  } catch { result.textContent='ตรวจเครื่องไม่ได้ ลองเปิดแอปใหม่'; }
  finally { button.disabled=false; }
});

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
    el.className = 'health-status-pill ok';
    const ai=data.aiConfigured===false ? 'ไม่ได้เปิด Workers AI' :
      data.aiQuotaAvailable ? 'Workers AI พร้อม' : data.aiConfigured ? 'โควตา AI ไม่พร้อม' : 'ไม่ทราบสถานะ AI';
    el.textContent = '🟢 Edge Worker '+ver+' ออนไลน์ · Google Translate · OCR บนเครื่อง · '+ai;
  } catch (err) {
    el.className = 'health-status-pill err';
    el.textContent = `🔴 เชื่อมต่อ Worker ชั่วคราวไม่ได้ (${err?.name === 'AbortError' ? 'หมดเวลา' : 'ออฟไลน์'})`;
  } finally {
    clearTimeout(timer);
  }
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
  const toneSection = document.getElementById('setGrpTone');
  if (toneSection) toneSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
document.querySelectorAll('.settings-jump-nav [data-settings-jump]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const targetId = btn.dataset.settingsJump;
    const target = targetId && document.getElementById(targetId);
    if (!target) return;
    if (targetId === 'setGrpAdvanced' && target.tagName === 'DETAILS') target.open = true;
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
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

function openShelfItem({series, activeChapter}) {
  if (activeChapter) readerEditor.openChapter(series, activeChapter);
  else openSeriesModal(series);
}

const homeInput = document.getElementById('homeUrlInput');
const renderShelfMatches = installShelfSearch(openShelfItem);
function showShelfMatches() {
  const action = classifyOmniboxInput(homeInput.value);
  renderShelfMatches(action.kind === 'search' ? action.query : '', latestLibrarySnapshot?.seriesItems);
}
homeInput.addEventListener('focus', showShelfMatches);

function syncHomeAction() {
  showShelfMatches();
  const val = homeInput?.value || '';
  const clearBtn = document.getElementById('btnClearHomeUrl');
  if (clearBtn) clearBtn.hidden = !val;
  const kind = classifyOmniboxInput(val).kind;
  const btn = document.getElementById('btnFetchUrl');
  btn.disabled = chapterLoadPending || kind === 'empty';
  btn.textContent = { empty: 'ค้นหา', search: 'ค้นหา', browse: 'เปิดเว็บไซต์', chapter: 'แปลตอนนี้' }[kind];
  document.getElementById('btnOpenInBrowser').hidden = kind !== 'chapter';
}

document.getElementById('btnClearHomeUrl')?.addEventListener('click', () => {
  if (!homeInput) return;
  homeInput.value = '';
  syncHomeAction();
  homeInput.focus();
});

document.getElementById('homeUrlInput').addEventListener('input', event=>{
  syncHomeAction();
  if(event.inputType==='insertFromPaste' && getSettings().pasteStart &&
      classifyOmniboxInput(event.target.value).kind==='chapter') handleHomeOmniboxSubmit();
});

function handleHomeOmniboxSubmit() {
  const input = document.getElementById('homeUrlInput');
  const raw = input?.value || '';
  const cls = classifyOmniboxInput(raw);
  if (chapterLoadPending || cls.kind === 'empty') return;
  if (!privateSpace && adultLabel(raw)) return offerPrivateShelf(raw);
  renderShelfMatches();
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
  if (!e.isComposing && e.key === 'Enter') handleHomeOmniboxSubmit();
});

document.getElementById('btnPasteUrl').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text) {
      document.getElementById('homeUrlInput').value = text.trim();
      syncHomeAction();
      if (getSettings().pasteStart && classifyOmniboxInput(text.trim()).kind === 'chapter') handleHomeOmniboxSubmit();
      else showToast('วางลิงก์จากคลิปบอร์ดแล้ว');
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
  const clearBtn = document.getElementById('btnClearLibrarySearch');
  if (clearBtn) clearBtn.hidden = !librarySearchQuery;
  renderLibraryView(latestLibrarySnapshot);
});

document.getElementById('btnClearLibrarySearch')?.addEventListener('click', () => {
  const input = document.getElementById('librarySearchInput');
  librarySearchQuery = '';
  if (input) {
    input.value = '';
    input.focus();
  }
  const clearBtn = document.getElementById('btnClearLibrarySearch');
  if (clearBtn) clearBtn.hidden = true;
  renderLibraryView(latestLibrarySnapshot);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const seriesModal = document.getElementById('seriesModal');
    if (seriesModal?.classList.contains('open')) {
      seriesModal.classList.remove('open');
    }
    return;
  }
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
  if (document.body.classList.contains('overlay-active') || document.querySelector('.modal-backdrop.open')) return;
  if (document.getElementById('viewHome')?.classList.contains('active')) {
    e.preventDefault();
    document.getElementById('homeUrlInput')?.focus();
  } else if (document.getElementById('viewLibrary')?.classList.contains('active')) {
    e.preventDefault();
    document.getElementById('librarySearchInput')?.focus();
  }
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
  showToast('ย้ายเรื่องไปถังขยะ 30 วันแล้ว');
});

document.getElementById('btnClearStorage').addEventListener('click', async () => {
  if (!confirm(`ลบหนังสือ คำแปล คลังคำ ถังขยะ และสำเนาในเครื่องของ${shelfName}อย่างถาวรหรือไม่? อีกชั้นและการตั้งค่าจะยังอยู่`)) return;
  await clearShelfData();
  document.getElementById('dialogResults').replaceChildren();
  document.getElementById('updateResults').replaceChildren();
  document.getElementById('dialogQuery').value = '';
  await clearImageCache().catch(() => {});
  await refreshHomeAndLibrary();
  await refreshGlossary();
  await refreshStorageInfo();
  showToast('ล้างคลังของ' + shelfName + ' แล้ว');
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
      if (navigator.onLine && !privateSpace) {
        setTimeout(() => {
          if (!document.hidden && !privateSpace) {
            navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
          }
        }, 1500);
      }
    }
    // Controlled navigations already trigger a browser update check. Starting
    // another fetch during a shelf switch can race WebKit's document teardown.
    if (!hadController) {
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
    }
  });
}

document.getElementById('btnHomeQuickBrowser')?.addEventListener('click', () => browserTabs?.openBrowser());
document.getElementById('btnHomeQuickImport')?.addEventListener('click', () => document.getElementById('bookFile')?.click());
document.getElementById('btnHomeQuickDemo')?.addEventListener('click', () => document.getElementById('btnOpenDemo')?.click());
document.getElementById('btnHomeQuickLibrary')?.addEventListener('click', () => switchTab('library'));

document.getElementById('btnCheckAppUpdate')?.addEventListener('click', async (event) => {
  const btn = event.currentTarget;
  btn.disabled = true;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!reg) {
      showToast('ใช้งานเวอร์ชันล่าสุดแล้ว (Hanru v12.4.0)');
      return;
    }
    await reg.update();
    if (reg.installing || reg.waiting) {
      showToast('พบเวอร์ชันใหม่ กำลังอัปเดต...');
    } else {
      showToast('ใช้งานเวอร์ชันล่าสุดแล้ว (Hanru v12.4.0)');
    }
  } catch {
    showToast('ตรวจสอบอัปเดตไม่สำเร็จ กรุณาลองใหม่');
  } finally {
    btn.disabled = false;
  }
});

const showProfile=installLibraryTools({
  reader: readerEditor, notify: showToast, progress: setGlobalProgress,
  refresh: () => Promise.all([refreshHomeAndLibrary(),refreshGlossary(),refreshStorageInfo()]),
  openNext: (url, id) => handleFetchUrl({ url, appendToSeriesId: id })
});

async function prepareHistory() {
  if (privateSpace) return;
  const sensitive = separateHistory(await legacyPrivateTerms());
  const settings = getSettings();
  const moved = settings.searchHistory.filter(sensitive);
  if (moved.length) {
    addPrivateHistory(moved);
    saveSettings({searchHistory:settings.searchHistory.filter(s=>!sensitive(s))});
  }
}


document.getElementById('leavePrivate').onclick = () => changeShelf(false);
document.getElementById('moveShelf').onclick = async () => {
  if (!activeModalSeries) return;
  const s = activeModalSeries;
  if (!confirm(privateSpace
    ? 'ย้ายเรื่องนี้ไปแสดงในชั้นทั่วไป รวมถึงปก คำแปล โน้ต และประวัติอ่านต่อหรือไม่?'
    : 'ย้ายเรื่องนี้พร้อมคำแปลและโน้ตไปชั้นส่วนตัวหรือไม่? เรื่องนี้จะหายจากชั้นทั่วไป')) return;
  await saveSeries({...s,privateShelf:!privateSpace,tone:privateSpace && s.tone==='adult_18' ? 'natural' : s.tone});
  localStorage.setItem('hanru.shelfRevision',String(Date.now()));
  changeShelf(false);
};
window.addEventListener('storage', e=>{ if(e.key==='hanru.shelfRevision') changeShelf(false); });
document.getElementById('libraryGlossary').onclick = () => switchTab('glossary');
document.getElementById('backFromGlossary').onclick = () => switchTab('library');
async function boot() {
  installScenery();
  installModalA11y();
  if (privateSpace) {
    for (const id of ['homeToneSelect','modalToneSelect']) document.getElementById(id).add(new Option('18+ · สำหรับผู้ใหญ่','adult_18'));
    document.getElementById('roomTitle').textContent = shelfName;
    document.querySelector('.room-copy > p').textContent = 'ชั้นส่วนตัว · หนังสือและประวัติแยกจากชั้นทั่วไป';
    homeInput.placeholder = 'ค้นหาในชั้นส่วนตัว หรือวางลิงก์';
    document.querySelector('.browser-start-brand span').textContent = shelfName;
    if (pendingPrivateInput) homeInput.value = pendingPrivateInput;
    document.getElementById('moveShelf').textContent = 'ย้ายไปคลังทั่วไป';
  }
  await prepareHistory();
  initBrowserTabs();
  initSettingsUI();
  syncHomeAction();
  installDailyUsage(getSettings);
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
window.addEventListener('unhandledrejection', (e) => { console.warn('unhandled', e.reason); });
window.addEventListener('error', (e) => console.warn('error', e.message));

installCare({notify:showToast,refresh:()=>Promise.all([refreshHomeAndLibrary(),refreshGlossary(),refreshStorageInfo()])});

async function openNotificationChapter(id) {
  const chapter = id && await getChapter(id);
  if (chapter) {
    const series = await getSeries(chapter.seriesId);
    if (inShelf(series)) await readerEditor.openChapter(series,chapter);
  }
}
const pollJobs = () => collectBackground().catch(() => {});
pollJobs();
setInterval(() => { if (!document.hidden) pollJobs(); }, 20000);
window.addEventListener('hanru-job-message', e => showToast(e.detail.message,6000));
window.addEventListener('online',pollJobs);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollJobs(); });
window.addEventListener('hanru-job-ended', async e => {
  const notice = document.getElementById('backgroundNotice');
  notice.hidden = false;
  notice.textContent = e.detail.expired ? 'ยังไม่ได้ผลแปลจากคลาวด์ เปิดตอนเพื่อลองใหม่' : e.detail.remaining ? `รับผลแล้ว เหลือ ${e.detail.remaining} หน้า เปิดตอนเพื่อแปลต่อ` : 'แปลเบื้องหลังครบแล้ว';
  await refreshHomeAndLibrary();
});
navigator.serviceWorker?.addEventListener('message', async e => {
  if (e.data?.type === 'hanru-library') switchTab('library');
  if (e.data?.type === 'hanru-open') {
    await pollJobs();
    await openNotificationChapter(e.data.chapter);
  }
});
const fromNotification = new URL(location.href).searchParams.get('hanruChapter');
if (fromNotification) pollJobs().then(() => openNotificationChapter(fromNotification));

if (new URL(location.href).searchParams.has('hanruLibrary')) switchTab('library');
