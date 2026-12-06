/**
 * MangaThai X — Link-Only Serverless PWA Controller (Unlimited Pages & Chapters)
 * Designed for iPhone Add-to-Home-Screen, Android, and Desktop (Zero Backend Host)
 */

import {
  getAllSeries,
  getChaptersBySeries,
  saveSeries,
  deleteSeries,
  saveChapter,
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
import { fetchMangaFromUrl, fetchImageAsBlob } from './url-fetcher.js';
import { createReaderEditor } from './reader-editor.js';
import { classifyOmniboxInput, createBrowserTabs } from './browser-tabs.js';
import { getCachedModelInfo, clearOcrModelCache } from './ocr-paddle.js';

const SAMPLE_MANGADEX_URL = 'https://mangadex.org/chapter/680a62dc-3dab-494c-8dea-dfa07e3a1d42';

let deferredInstallPrompt = null;
let activeModalSeries = null;
let heroTarget = null;

function syncOverlayBodyLock() {
  const readerOpen = Boolean(document.getElementById('readerOverlay')?.classList.contains('open'));
  const browserOpen = Boolean(document.getElementById('browserOverlay')?.classList.contains('open'));
  document.body.classList.toggle('overlay-active', readerOpen || browserOpen);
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

const readerEditor = createReaderEditor({
  showToast,
  onLibraryChanged: () => {
    refreshHomeAndLibrary();
    refreshGlossary();
    refreshStorageInfo();
  },
  onOpenNextUrl: (nextUrl, existingSeriesId) => {
    document.getElementById('homeUrlInput').value = nextUrl;
    handleFetchUrl(existingSeriesId);
  },
  onSettingsChanged: () => {
    syncGlobalControlsFromSettings();
  },
  onOpenGlossary: () => {
    switchTab('glossary');
  },
  onOpenBrowserUrl: (url) => {
    browserTabs?.openUrl(url);
  },
  onOpenTabsSwitcher: () => {
    browserTabs?.openTabsSwitcher();
  },
  onOverlayVisibilityChanged: syncOverlayBodyLock
});

browserTabs = createBrowserTabs({
  showToast,
  onOpenChapterImages: (data) => openChapterFromImageList(data),
  onOpenChapterUrl: (url) => {
    document.getElementById('homeUrlInput').value = url;
    handleFetchUrl(null);
  },
  onOverlayVisibilityChanged: syncOverlayBodyLock
});

// ─── BUILT-IN DEMO CHAPTER SEEDER ────────────────────────────────────────────

async function ensureDemoChapter() {
  const existing = await getAllSeries();
  const demo = existing.find((s) => s.isDemo);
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
    coverDataUrl,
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
  if (tabName === 'settings') {
    refreshStorageInfo();
    refreshOcrCacheInfo();
    refreshWorkerHealth();
  }
  if (tabName === 'glossary') refreshGlossary();
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme || 'dark');
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'paper' ? '#f6f3ec' : theme === 'oled' ? '#000000' : '#0a0910');
  }
}

function syncGlobalControlsFromSettings() {
  const s = getSettings();
  applyTheme(s.theme);
  const langEl = document.getElementById('homeLangSelect');
  if (langEl) langEl.value = s.sourceLang;
  const toneEl = document.getElementById('homeToneSelect');
  if (toneEl) toneEl.value = s.tone;
  const fontEl = document.getElementById('setFontSelect');
  if (fontEl) fontEl.value = s.fontFamily;
  const modeEl = document.getElementById('setReadingMode');
  if (modeEl) modeEl.value = s.readingMode;
  const aheadEl = document.getElementById('setAutoAhead');
  if (aheadEl) aheadEl.checked = Boolean(s.autoTranslateAhead);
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
  const dot = document.getElementById('engineStatusDot');
  const label = document.getElementById('engineStatusLabel');

  if (s.geminiApiKey && s.engine !== 'offline') {
    dot.className = 'engine-dot';
    label.textContent = 'Gemini AI';
  } else if (s.ocrEngine === 'tesseract') {
    dot.className = 'engine-dot';
    label.textContent = 'Classic OCR';
  } else {
    dot.className = 'engine-dot';
    label.textContent = 'ONNX AI';
  }
}

// ─── HOME & LIBRARY RENDERING ────────────────────────────────────────────────

async function refreshHomeAndLibrary() {
  const seriesList = await getAllSeries();
  const rail = document.getElementById('recentCoverRail');
  const grid = document.getElementById('libraryGrid');
  const gloSelect = document.getElementById('gloSeriesSelect');
  const heroSec = document.getElementById('heroContinueSection');
  const offlineCard = document.getElementById('offlineLibraryCard');

  const prevGloVal = gloSelect.value;
  gloSelect.innerHTML = '<option value="__global__">🌐 ทุกเรื่อง (Global)</option>';
  for (const s of seriesList) {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.title;
    gloSelect.appendChild(opt);
  }
  if (prevGloVal) gloSelect.value = prevGloVal;

  if (!seriesList.length) {
    heroTarget = null;
    if (heroSec) heroSec.style.display = 'none';
    if (offlineCard) offlineCard.style.display = 'none';
    rail.innerHTML = `
      <div class="empty-state" style="width:100%;">
        <h3>ยังไม่มีมังงะในคลัง</h3>
        <p>วางลิงก์ตอนมังงะด้านบนเพื่อเริ่มอ่านและแปลได้ไม่จำกัดหน้า</p>
      </div>`;
    grid.innerHTML = rail.innerHTML;
    return;
  }

  rail.innerHTML = '';
  grid.innerHTML = '';
  let heroPopulated = false;

  for (const ser of seriesList) {
    const chapters = await getChaptersBySeries(ser.id);
    const activeCh = chapters.find((c) => c.id === ser.lastChapterId) || chapters[0];
    const progressText = activeCh
      ? `${activeCh.translatedCount || 0}/${activeCh.pageCount || 1} หน้า`
      : '0 ตอน';
    const coverSrc = ser.coverDataUrl || './assets/demo_page_1.jpg';

    if (!heroPopulated) {
      heroPopulated = true;
      heroTarget = activeCh ? { series: ser, chapter: activeCh } : { series: ser, chapter: null };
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
          heroMeta.textContent = activeCh
            ? `${activeCh.title} • แปลแล้ว ${activeCh.translatedCount || 0}/${activeCh.pageCount || 1} หน้า`
            : `${chapters.length} ตอน`;
        }
      }
      if (offlineCard) {
        offlineCard.style.display = 'flex';
        const thumb = document.getElementById('offlineCardThumb');
        if (thumb) thumb.src = coverSrc;
        const cnt = document.getElementById('offlineCardCount');
        if (cnt) cnt.textContent = `${seriesList.length} เรื่อง · อ่านได้แม้ไม่มีเน็ต`;
        const sub = document.getElementById('offlineCardSub');
        if (sub) sub.textContent = activeCh ? `อ่านต่อ · ${activeCh.title}` : 'เปิดคลังออฟไลน์';
      }
    }

    const card = document.createElement('button');
    card.className = 'cover-card';
    card.innerHTML = `
      <div class="cover-thumb-wrap">
        <img class="cover-thumb" src="${coverSrc}" alt="${escapeHtml(ser.title)}">
        <span class="cover-badge">${progressText}</span>
      </div>
      <div class="cover-title">${escapeHtml(ser.title)}</div>
      <div class="cover-meta">${chapters.length} ตอน</div>
    `;
    card.addEventListener('click', () => {
      if (activeCh) readerEditor.openChapter(ser, activeCh);
      else openSeriesModal(ser);
    });
    rail.appendChild(card);

    const libCard = document.createElement('div');
    libCard.className = 'bookshelf-card';
    libCard.innerHTML = `
      <div class="cover-thumb-wrap" style="cursor:pointer;">
        <img class="cover-thumb" src="${coverSrc}" alt="${escapeHtml(ser.title)}">
        <span class="cover-badge">${chapters.length} ตอน</span>
        <button class="bookshelf-menu-btn" title="จัดการเรื่อง">⋯</button>
      </div>
      <div class="cover-title" style="cursor:pointer;">${escapeHtml(ser.title)}</div>
      <div class="cover-meta">${progressText}</div>
    `;
    libCard.querySelector('.cover-thumb-wrap').addEventListener('click', (e) => {
      if (e.target.closest('.bookshelf-menu-btn')) {
        openSeriesModal(ser);
      } else if (activeCh) {
        readerEditor.openChapter(ser, activeCh);
      } else {
        openSeriesModal(ser);
      }
    });
    libCard.querySelector('.cover-title').addEventListener('click', () => openSeriesModal(ser));
    grid.appendChild(libCard);
  }
}

async function openSeriesModal(series) {
  activeModalSeries = series;
  document.getElementById('seriesModalTitle').textContent = series.title;
  document.getElementById('seriesRenameInput').value = series.title;

  const chapters = await getChaptersBySeries(series.id);
  const listEl = document.getElementById('seriesChaptersList');
  listEl.innerHTML = '';

  if (!chapters.length) {
    listEl.innerHTML = '<p style="font-size:13px; color:var(--text-muted);">ยังไม่มีตอนในเรื่องนี้</p>';
  } else {
    for (const ch of chapters) {
      const row = document.createElement('div');
      row.className = 'chapter-row';
      row.innerHTML = `
        <div style="min-width:0;">
          <strong style="font-size:13px; display:block;">${escapeHtml(ch.title)}</strong>
          <span style="font-size:11px; color:var(--text-muted);">${ch.pageCount} หน้า • แปลแล้ว ${ch.translatedCount || 0} หน้า</span>
        </div>
        <button class="btn btn-primary btn-sm">เปิดอ่าน</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        document.getElementById('seriesModal').classList.remove('open');
        readerEditor.openChapter(series, ch);
      });
      listEl.appendChild(row);
    }
  }

  document.getElementById('seriesModal').classList.add('open');
}

// ─── GLOSSARY ────────────────────────────────────────────────────────────────

async function refreshGlossary() {
  const entries = await getGlossary(null);
  const seriesList = await getAllSeries();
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
    const scopeName = item.seriesId === '__global__' ? '🌐 ทุกเรื่อง' : `📖 ${seriesMap[item.seriesId] || 'เรื่องที่ถูกลบ'}`;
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

async function openChapterFromImageList(data, appendToSeriesId = null) {
  const settings = getSettings();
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

  let series = null;
  if (appendToSeriesId) {
    const all = await getAllSeries();
    series = all.find((s) => s.id === appendToSeriesId) || null;
  }

  if (!series) {
    const all = await getAllSeries();
    series = all.find((s) => !s.isDemo && s.title === (data.seriesTitle || data.title)) || null;
  }

  if (!series) {
    series = await saveSeries({
      title: data.seriesTitle || data.title || 'มังงะจากลิงก์',
      coverDataUrl,
      sourceLang: document.getElementById('homeLangSelect').value,
      tone: document.getElementById('homeToneSelect').value
    });
  } else if (coverDataUrl && !series.coverDataUrl) {
    series = await saveSeries({ ...series, coverDataUrl });
  }

  const chapter = await saveChapter({
    seriesId: series.id,
    title: data.title || `ตอนใหม่ (${total} หน้า)`,
    sourceUrl: data.sourceUrl || '',
    coverUrl: data.coverUrl || '',
    nextChapterUrl: data.nextChapterUrl || '',
    prevChapterUrl: data.prevChapterUrl || '',
    pageCount: total,
    translatedCount: 0
  });

  setGlobalProgress(true, `กำลังบันทึก ${total} หน้าลงคิวอ่าน...`, 75);
  for (let i = 0; i < total; i++) {
    await savePage({
      chapterId: chapter.id,
      index: i,
      imageBlob: null,
      imageUrl: data.images[i],
      referer: data.referer || '',
      bubbles: [],
      translated: false
    });
  }

  await saveSeries({ ...series, lastChapterId: chapter.id, lastReadAt: Date.now() });
  setGlobalProgress(false);
  await refreshHomeAndLibrary();
  showToast(`โหลด "${chapter.title}" (${total} หน้า) เรียบร้อย!`);
  readerEditor.openChapter(series, chapter);
}

async function handleFetchUrl(appendToSeriesId = null) {
  const urlInput = document.getElementById('homeUrlInput');
  const rawUrl = urlInput.value.trim();
  const settings = getSettings();
  const btn = document.getElementById('btnFetchUrl');

  showUrlNotice('');
  btn.disabled = true;
  setGlobalProgress(true, 'กำลังดึงรายการหน้ามังงะจากลิงก์...', 18);

  try {
    const data = await fetchMangaFromUrl(rawUrl, settings.workerUrl);
    if (rawUrl) {
      const prevHist = Array.isArray(getSettings().searchHistory) ? getSettings().searchHistory : [];
      const nextHist = [rawUrl, ...prevHist.filter((u) => u !== rawUrl)].slice(0, 30);
      saveSettings({ searchHistory: nextHist });
    }
    await openChapterFromImageList(data, appendToSeriesId);
    urlInput.value = '';
  } catch (err) {
    setGlobalProgress(false);
    if (err?.isCorsOrCloudflare) {
      showUrlNotice(err.message);
    } else {
      showToast(err.message || 'ดึงลิงก์ไม่สำเร็จ', 4200);
    }
  } finally {
    btn.disabled = false;
  }
}

// ─── SETTINGS SYNC ───────────────────────────────────────────────────────────

function initSettingsUI() {
  const s = getSettings();
  applyTheme(s.theme);

  document.getElementById('homeLangSelect').value = s.sourceLang;
  document.getElementById('homeToneSelect').value = s.tone;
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
    document.getElementById('geminiConfigBox').style.display = 'block';
    syncHeaderEngineStatus();
  };
  updateEngineSeg(s.engine);

  document.querySelectorAll('#engineSegmented button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const eng = btn.dataset.engine;
      saveSettings({ engine: eng });
      updateEngineSeg(eng);
      showToast(eng === 'gemini' ? 'เปลี่ยนเป็นโหมด Gemini AI' : 'เปลี่ยนเป็นโหมด MangaX Auto');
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
    await clearOcrModelCache();
    await refreshOcrCacheInfo();
    showToast('ล้างแคชโมเดล OCR แล้ว (จะโหลดใหม่เมื่อแปลครั้งถัดไป)');
  });

  document.getElementById('setGeminiKey').addEventListener('change', (e) => {
    { const k = e.target.value.trim(); saveSettings({ geminiApiKey: k, engine: k ? 'gemini' : 'offline' }); }
    syncHeaderEngineStatus();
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
    syncHeaderEngineStatus();
    showToast('กำลังทดสอบการเชื่อมต่อ Gemini...');
    try {
      await testGeminiApiKey(key, model);
      showToast('✅ เชื่อมต่อ Gemini API สำเร็จ! พร้อมแปลไม่จำกัดหน้า');
    } catch (err) {
      showToast(`❌ คีย์ใช้งานไม่ได้: ${err.message}`, 4000);
    }
  });

  document.getElementById('setSpaceUrl').value = s.spaceUrl || '';
  document.getElementById('setSpaceUrl').addEventListener('change', (e) => {
    saveSettings({ spaceUrl: e.target.value.trim() });
    showToast('บันทึก Space URL แล้ว');
  });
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
    readerEditor.syncFromSettings?.();
  });

  document.getElementById('homeToneSelect').addEventListener('change', (e) => {
    saveSettings({ tone: e.target.value });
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
    el.textContent = quotaOk
      ? `🟢 Edge Worker ${ver} พร้อมใช้งาน 24/7 • AI Quota ปกติ (${(data?.models || []).length || 4} โมเดล)`
      : `🟡 Edge Worker ${ver} ออนไลน์ (AI Quota กำลังรีเซ็ต — ใช้ GTX สำรองอัตโนมัติ)`;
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

document.getElementById('engineStatusChip').addEventListener('click', () => switchTab('settings'));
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

function handleHomeOmniboxSubmit() {
  const input = document.getElementById('homeUrlInput');
  const raw = input?.value || '';
  const cls = classifyOmniboxInput(raw);
  if (cls.kind === 'search') {
    browserTabs?.openSearch(cls.query);
    return;
  }
  if (cls.kind === 'browse') {
    browserTabs?.openUrl(cls.url);
    return;
  }
  handleFetchUrl(null);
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
  handleFetchUrl(null);
});

document.getElementById('btnLibNewLink').addEventListener('click', () => {
  switchTab('home');
  document.getElementById('homeUrlInput').focus();
});

document.getElementById('btnSeriesAddLink').addEventListener('click', () => {
  document.getElementById('seriesModal').classList.remove('open');
  switchTab('home');
  document.getElementById('homeUrlInput').focus();
});

document.getElementById('btnOpenDemo').addEventListener('click', async () => {
  const { series, chapter } = await ensureDemoChapter();
  await refreshHomeAndLibrary();
  readerEditor.openChapter(series, chapter);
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
  activeModalSeries = await saveSeries({ ...activeModalSeries, title: newTitle });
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
  await ensureDemoChapter();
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
        swReloading = true;
        window.location.reload();
      });
    }
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      reg.update?.().catch(() => {});
    }).catch(() => {});
  });
}

async function boot() {
  initSettingsUI();
  navigator.storage?.persist?.().catch(() => {});
  await ensureDemoChapter().catch((e) => console.warn('demo seed skipped:', e));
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
