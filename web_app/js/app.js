/**
 * MangaThai X — Main Serverless PWA Application Controller
 * Runs 100% client-side (24/7 GitHub Pages + Capacitor Android APK ready)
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
import { importFilesToLibrary } from './importer.js';
import { createReaderEditor } from './reader-editor.js';

let deferredInstallPrompt = null;
let activeModalSeries = null;

// ─── TOAST & PROGRESS ────────────────────────────────────────────────────────

const toastEl = document.getElementById('toast');
function showToast(msg, duration = 2600) {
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

const readerEditor = createReaderEditor({
  showToast,
  onLibraryChanged: () => {
    refreshHomeAndLibrary();
    refreshGlossary();
    refreshStorageInfo();
  }
});

// ─── BUILT-IN DEMO CHAPTER SEEDER (Works Immediately Offline, No API Key!) ───

async function ensureDemoChapter() {
  const existing = await getAllSeries();
  const demo = existing.find((s) => s.isDemo);
  if (demo) {
    const chs = await getChaptersBySeries(demo.id);
    if (chs.length) return { series: demo, chapter: chs[0] };
  }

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
    imageBlob: blob,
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

// ─── NAVIGATION & THEME ──────────────────────────────────────────────────────

function switchTab(tabName) {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-view').forEach((view) => {
    view.classList.toggle('active', view.id === `view${tabName[0].toUpperCase()}${tabName.slice(1)}`);
  });
  if (tabName === 'settings') refreshStorageInfo();
  if (tabName === 'glossary') refreshGlossary();
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', theme === 'paper' ? '#f6f3ec' : '#0e1013');
}

function syncHeaderEngineStatus() {
  const s = getSettings();
  const dot = document.getElementById('engineStatusDot');
  const label = document.getElementById('engineStatusLabel');
  const tipCard = document.getElementById('setupTipCard');

  if (s.engine === 'gemini') {
    if (s.geminiApiKey) {
      dot.className = 'engine-dot';
      label.textContent = 'Gemini AI พร้อมใช้';
      if (tipCard) tipCard.style.display = 'none';
    } else {
      dot.className = 'engine-dot warn';
      label.textContent = 'รอใส่คีย์ Gemini';
      if (tipCard) tipCard.style.display = 'block';
    }
  } else {
    dot.className = 'engine-dot';
    label.textContent = 'OCR ออฟไลน์';
    if (tipCard) tipCard.style.display = 'none';
  }
}

// ─── HOME & LIBRARY RENDERING ────────────────────────────────────────────────

async function refreshHomeAndLibrary() {
  const seriesList = await getAllSeries();
  const rail = document.getElementById('recentCoverRail');
  const grid = document.getElementById('libraryGrid');
  const gloSelect = document.getElementById('gloSeriesSelect');

  // Update glossary series selector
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
    rail.innerHTML = `
      <div class="empty-state" style="width:100%;">
        <h3>ยังไม่มีมังงะในคลัง</h3>
        <p>แตะ "ลองอ่านตัวอย่าง" หรือนำเข้ารูปภาพ / ไฟล์ .cbz จากเครื่องได้เลย</p>
      </div>`;
    grid.innerHTML = rail.innerHTML;
    return;
  }

  rail.innerHTML = '';
  grid.innerHTML = '';

  for (const ser of seriesList) {
    const chapters = await getChaptersBySeries(ser.id);
    const activeCh = chapters.find((c) => c.id === ser.lastChapterId) || chapters[0];
    const progressText = activeCh
      ? `หน้า ${(activeCh.lastPageIndex || 0) + 1}/${activeCh.pageCount || 1}`
      : '0 ตอน';

    // Home Continue Reading card
    const card = document.createElement('button');
    card.className = 'cover-card';
    card.innerHTML = `
      <div class="cover-thumb-wrap">
        <img class="cover-thumb" src="${ser.coverDataUrl || './assets/demo_page_1.jpg'}" alt="${escapeHtml(ser.title)}">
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

    // Library Bookshelf card
    const libCard = document.createElement('div');
    libCard.className = 'bookshelf-card';
    libCard.innerHTML = `
      <div class="cover-thumb-wrap" style="cursor:pointer;">
        <img class="cover-thumb" src="${ser.coverDataUrl || './assets/demo_page_1.jpg'}" alt="${escapeHtml(ser.title)}">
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
        <p>ตั้งชื่อตัวละครหรือคำเฉพาะไว้ที่นี่ เพื่อให้ AI แปลชื่อตรงกันทุกตอนเหมือน MangaX</p>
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

// ─── URL FETCH & FILE IMPORT HANDLERS ────────────────────────────────────────

async function handleFetchUrl() {
  const urlInput = document.getElementById('homeUrlInput');
  const rawUrl = urlInput.value.trim();
  const settings = getSettings();
  const btn = document.getElementById('btnFetchUrl');

  btn.disabled = true;
  setGlobalProgress(true, 'กำลังดึงรายการหน้ามังงะจากลิงก์...', 15);

  try {
    const data = await fetchMangaFromUrl(rawUrl, settings.workerUrl);
    const total = data.images.length;
    setGlobalProgress(true, `พบ ${total} หน้า • กำลังสร้างปก...`, 30);

    let coverDataUrl = '';
    let firstBlob = null;
    try {
      firstBlob = await fetchImageAsBlob(data.images[0], data.referer, settings.workerUrl);
      coverDataUrl = await createThumbnailDataUrl(firstBlob, 380);
    } catch {}

    const series = await saveSeries({
      title: data.title,
      coverDataUrl,
      sourceLang: document.getElementById('homeLangSelect').value,
      tone: document.getElementById('homeToneSelect').value
    });

    const chapter = await saveChapter({
      seriesId: series.id,
      title: data.title,
      sourceUrl: data.sourceUrl,
      pageCount: total,
      translatedCount: 0
    });

    for (let i = 0; i < total; i++) {
      await savePage({
        chapterId: chapter.id,
        index: i,
        imageBlob: i === 0 ? firstBlob : null,
        imageUrl: data.images[i],
        referer: data.referer,
        bubbles: [],
        translated: false
      });
    }

    await saveSeries({ ...series, lastChapterId: chapter.id });
    setGlobalProgress(false);
    urlInput.value = '';
    await refreshHomeAndLibrary();
    showToast(`โหลด "${data.title}" (${total} หน้า) เรียบร้อย!`);
    readerEditor.openChapter(series, chapter);
  } catch (err) {
    setGlobalProgress(false);
    showToast(err.message || 'ดึงลิงก์ไม่สำเร็จ', 4500);
  } finally {
    btn.disabled = false;
  }
}

async function handleImportFiles(fileList) {
  if (!fileList || !fileList.length) return;
  setGlobalProgress(true, 'กำลังนำเข้าไฟล์ลงคลังออฟไลน์...', 25);
  try {
    const result = await importFilesToLibrary(fileList, {
      sourceLang: document.getElementById('homeLangSelect').value,
      tone: document.getElementById('homeToneSelect').value,
      onProgress: (msg) => setGlobalProgress(true, msg, 60)
    });
    setGlobalProgress(false);
    await refreshHomeAndLibrary();
    showToast(`นำเข้า "${result.series.title}" (${result.pageCount} หน้า) สำเร็จ!`);
    readerEditor.openChapter(result.series, result.chapter);
  } catch (err) {
    setGlobalProgress(false);
    showToast(err.message || 'นำเข้าไฟล์ไม่สำเร็จ', 3600);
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

  const updateEngineSeg = (engine) => {
    document.querySelectorAll('#engineSegmented button').forEach((b) => {
      b.classList.toggle('active', b.dataset.engine === engine);
    });
    document.getElementById('geminiConfigBox').style.display = engine === 'gemini' ? 'block' : 'none';
    syncHeaderEngineStatus();
  };
  updateEngineSeg(s.engine);

  document.querySelectorAll('#engineSegmented button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const eng = btn.dataset.engine;
      saveSettings({ engine: eng });
      updateEngineSeg(eng);
      showToast(eng === 'gemini' ? 'เปลี่ยนเป็นโหมด Gemini AI' : 'เปลี่ยนเป็นโหมด OCR ออฟไลน์บนเครื่อง');
    });
  });

  document.getElementById('setGeminiKey').addEventListener('change', (e) => {
    saveSettings({ geminiApiKey: e.target.value.trim() });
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
    saveSettings({ geminiApiKey: key, geminiModel: model });
    syncHeaderEngineStatus();
    showToast('กำลังทดสอบการเชื่อมต่อ Gemini...');
    try {
      await testGeminiApiKey(key, model);
      showToast('✅ เชื่อมต่อ Gemini API สำเร็จ! พร้อมแปลแล้ว');
    } catch (err) {
      showToast(`❌ คีย์ใช้งานไม่ได้: ${err.message}`, 4000);
    }
  });

  document.getElementById('setWorkerUrl').addEventListener('change', (e) => {
    saveSettings({ workerUrl: e.target.value.trim() });
    showToast('บันทึก Cloudflare Worker URL แล้ว');
  });

  document.getElementById('setFontSelect').addEventListener('change', (e) => {
    saveSettings({ fontFamily: e.target.value });
  });

  document.getElementById('setReadingMode').addEventListener('change', (e) => {
    saveSettings({ readingMode: e.target.value });
  });

  document.getElementById('setAutoAhead').addEventListener('change', (e) => {
    saveSettings({ autoTranslateAhead: e.target.checked });
  });

  document.getElementById('homeLangSelect').addEventListener('change', (e) => {
    saveSettings({ sourceLang: e.target.value });
  });

  document.getElementById('homeToneSelect').addEventListener('change', (e) => {
    saveSettings({ tone: e.target.value });
  });
}

async function refreshStorageInfo() {
  const el = document.getElementById('storageEstimateText');
  const est = await getStorageEstimate();
  el.textContent = est ? `ใช้งานไป ${est.usageMB} MB (พื้นที่ว่างในเบราว์เซอร์ ~${est.quotaMB} MB)` : 'เก็บข้อมูลออฟไลน์ใน IndexedDB';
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
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.getElementById('engineStatusChip').addEventListener('click', () => switchTab('settings'));
document.getElementById('btnGoSettingsFromTip').addEventListener('click', () => switchTab('settings'));
document.getElementById('btnHomeSeeAll').addEventListener('click', () => switchTab('library'));

document.getElementById('btnToggleTheme').addEventListener('click', () => {
  const cur = getSettings().theme;
  const next = cur === 'dark' ? 'paper' : 'dark';
  saveSettings({ theme: next });
  applyTheme(next);
});

document.getElementById('btnFetchUrl').addEventListener('click', handleFetchUrl);
document.getElementById('homeUrlInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleFetchUrl();
});

const fileImages = document.getElementById('fileInputImages');
const fileArchive = document.getElementById('fileInputArchive');

document.getElementById('btnQuickImportImages').addEventListener('click', () => fileImages.click());
document.getElementById('btnQuickImportArchive').addEventListener('click', () => fileArchive.click());
document.getElementById('btnLibImport').addEventListener('click', () => fileArchive.click());
document.getElementById('btnSeriesAddChapter').addEventListener('click', () => {
  document.getElementById('seriesModal').classList.remove('open');
  fileArchive.click();
});

fileImages.addEventListener('change', (e) => {
  handleImportFiles(e.target.files);
  e.target.value = '';
});
fileArchive.addEventListener('change', (e) => {
  handleImportFiles(e.target.files);
  e.target.value = '';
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

// Series modal actions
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

// PWA Install prompt (Android Chrome / Desktop Edge / Chrome)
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

// Register Service Worker for offline 24/7 operation
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Initial Boot
async function boot() {
  initSettingsUI();
  await ensureDemoChapter();
  await refreshHomeAndLibrary();
  await refreshGlossary();
  await refreshStorageInfo();
}

boot();
