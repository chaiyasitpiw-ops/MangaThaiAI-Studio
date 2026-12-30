import { downloadBudget } from './reader-extras.js';
import {
  allowPrefetch, chapterSourceKey,
  findSavedChapter,
  getChaptersBySeries,
  getPagesByChapter,
  importChapter,
  pinPageImage,
  getSeries,
  getSettings
} from './db.js';
import { fetchMangaFromUrl, fetchImageAsBlob } from './url-fetcher.js';
import { privateSpace, adultLabel, inShelf } from './private-space.js';

export function suggestGenre(text, fallback) {
  if (privateSpace || fallback !== 'natural') return fallback;
  const genres = [
    ['wuxia', /murim|wuxia|ยุทธภพ|武林|무림/i],
    ['school', /academy|high.school|โรงเรียน|学園|학교/i],
    ['game', /level.up|rpg|player|system|เลเวล|ระบบเกม|เกมออนไลน์|레벨/i],
    ['hunter', /hunter|ฮันเตอร์|헌터/i],
    ['horror', /ghost|horror|ผีสาง|สยอง|幽霊|공포/i],
    ['seinen', /surviv|zombie|apocalyp|วันสิ้นโลก|ซอมบี้|เอาชีวิตรอด|생존/i],
    ['drama', /drama|betrayal|ดราม่า|ทรยศ/i],
    ['court', /palace|empress|วังหลวง|จักรพรรดินี/i],
    ['xianxia', /cultivat|immortal|เซียน|บำเพ็ญ|修仙|仙尊/i],
    ['shojo', /romance|first.love|wedding|girlfriend|รักแรก|วิวาห์|เจ้าสาว|恋愛|로맨스/i],
    ['comedy', /comedy|parody|ตลก|กาว|ギャグ/i],
    ['fantasy', /isekai|wizard|magic|dungeon|fantasy|dragon|เวทมนตร์|ต่างโลก|มังกร|異世界|마법/i],
    ['shonen', /battle|fighter|hero|boxing|warrior|ต่อสู้|นักรบ|ฮีโร่|格闘/i]
  ];
  return genres.find(([, pattern]) => pattern.test(text))?.[0] || fallback;
}
export function aheadLimit({ connection, override, low, fast, economy }) {
  if (economy || connection?.saveData) return 1;
  if (low) return fast ? 2 : 1;
  const wifi = ['wifi', 'ethernet'].includes(override || connection?.type);
  return wifi ? (fast ? 20 : 10) : fast ? 5 : 3;
}
export function readingPace(page) {
  const letters = (page?.bubbles || []).reduce(
    (n, b) => n + (b.hidden ? 0 : (b.thai || b.original || '').length),
    0
  );
  return letters ? Math.max(0.28, 1.15 / (1 + letters / 155)) : page?.translated ? 1.5 : 1;
}
export function createFlow({ state, prefs, openChapter, notify, refresh, stage, stopScroll, startScroll }) {
  let activeChapter,
    lastAt = 0,
    lastPage = -1,
    average = 9500,
    battery,
    prepared,
    busy = false,
    attempted = false,
    seen = new Set(),
    lastError = '';
  navigator
    .getBattery?.()
    .then((b) => {
      battery = b;
    })
    .catch(() => {});
  const low = () => battery && !battery.charging && battery.level <= 0.2;
  const ahead = () =>
    aheadLimit({
      connection: navigator.connection,
      override: prefs.network,
      low: low(),
      fast: average < 6500,
      economy: getSettings().economy
    });
  function reset(continuation) {
    if (!continuation) seen.clear();
    activeChapter = state.chapter?.id;
    seen.add(activeChapter);
    prepared = null;
    busy = false;
    attempted = false;
    lastError = '';
    lastPage = state.currentPageIndex;
    lastAt = Date.now();
  }
  async function find(direction, generation, prepare) {
    const { series, chapter } = state;
    const active = () => generation === state.readerGeneration && (!prepare || prefs.continuous);
    if (!series || !chapter || chapter.streamMode) return;
    const url = direction > 0 ? chapter.nextChapterUrl : chapter.prevChapterUrl;
    let target;
    if (url) {
      if (!/^https?:\/\//i.test(url) || chapterSourceKey(url) === chapterSourceKey(chapter.sourceUrl)) return;
      target = (await findSavedChapter(url))?.chapter;
      if (!target && active()) {
        const data = await fetchMangaFromUrl(url, getSettings().workerUrl);
        if (!active()) return;
        if (
          !data?.images?.length ||
          data.images.length > 500 ||
          (!privateSpace && [data.title, data.seriesTitle, data.contentRating].some(adultLabel))
        )
          throw Error('เปิดลิงก์ตอนถัดไปจากคลังเพื่อตรวจสอบก่อน');
        const owner = await getSeries(series.id);
        if (!active() || !inShelf(owner)) return;
        target = (await importChapter({ ...data, sourceUrl: url }, owner, owner.id)).chapter;
        refresh?.();
      }
    } else {
      const all = (await getChaptersBySeries(series.id)).sort((a, b) => a.createdAt - b.createdAt);
      const index = all.findIndex((c) => c.id === chapter.id);
      if (index >= 0) target = all[index + direction];
    }
    if (!active() || !target || target.seriesId !== series.id || target.id === chapter.id) return;
    if (prepare && !seen.has(target.id)) {
      const firstPages = await getPagesByChapter(target.id);
      let remainingBudget = await downloadBudget(16 * 1048576);
      for (const page of firstPages.slice(0, 2)) {
        if (!active() || remainingBudget <= 0) break;
        if (page?.imageUrl && !page.imageBlob) {
          try {
            const blob = await fetchImageAsBlob(
              page.imageUrl,
              page.referer || target.sourceUrl,
              getSettings().workerUrl
            );
            if (blob?.size && blob.size < remainingBudget && active()) {
              await pinPageImage(page.id, blob);
              remainingBudget -= blob.size;
            }
          } catch {} // Opening the chapter can still load this image on demand.
        }
      }
    }
    return target;
  }
  function progress() {
    if (activeChapter !== state.chapter?.id) return;
    const current = state.currentPageIndex;
    if (current !== lastPage) {
      const now = Date.now(),
        delta = now - lastAt;
      if (current === lastPage + 1 && delta > 250 && delta < 60000) average = 0.35 * average + 0.65 * delta;
      lastAt = now;
      lastPage = current;
    }
    if (
      !prefs.continuous || !allowPrefetch() ||
      prepared ||
      state.chapter?.streamMode ||
      state.pages.length - current > Math.min(8,Math.max(2,Math.ceil(26000/average))) ||
      low() ||
      getSettings().economy ||
      navigator.connection?.saveData ||
      document.hidden
    )
      return;
    const generation = state.readerGeneration;
    prepared = find(1, generation, true).catch((e) => {
      if (generation === state.readerGeneration) lastError = e.message;
    });
  }
  async function go(direction, automatic = false) {
    if (busy || !state.chapter || (automatic && attempted)) return false;
    if (state.queueRunning || state.restarting) {
      if (!automatic) notify('รอให้งานแปลจบหรือกดพักก่อนเปลี่ยนตอน');
      return false;
    }
    if (automatic) attempted = true;
    const generation = state.readerGeneration;
    const scrolling = state.autoScrollActive && !state.autoScrollPaused;
    busy = true;
    try {
      const chapter = direction > 0 && prepared ? await prepared : await find(direction, generation, false);
      if (generation !== state.readerGeneration || (automatic && !prefs.continuous)) return false;
      if (!chapter || (automatic && seen.has(chapter.id))) {
        notify(lastError || 'ไม่พบตอนที่เชื่อมต่อในเรื่องนี้');
        prepared = null;
        return false;
      }
      const owner = await getSeries(chapter.seriesId);
      if (!inShelf(owner) || generation !== state.readerGeneration) return false;
      stopScroll();
      const keepTranslating = Boolean(automatic && (prefs.continuous || getSettings().autoTranslateAhead));
      await openChapter(owner, chapter, {
        startPageIndex: 0,
        continuation: automatic,
        ...(keepTranslating ? { autoTranslateAheadOnOpen: true } : {})
      });
      if (scrolling && state.chapter?.id === chapter.id) startScroll();
      return true;
    } catch (error) {
      notify(error.message || 'เปิดตอนไม่สำเร็จ');
      return false;
    } finally {
      if (generation === state.readerGeneration) busy = false;
    }
  }
  function reachedEnd() {
    if (
      !prefs.continuous ||
      !document.getElementById('stopDub').hidden ||
      document.hidden ||
      state.chapter?.streamMode ||
      !state.pages.length ||
      document.querySelector('#ease[open],#pagePicker[open],#pageZoom[open],#editorOverlay.open')
    )
      return false;
    if (stage.scrollHeight - stage.scrollTop - stage.clientHeight > 5) {
      attempted = false;
      return false;
    }
    if (stage.scrollTop <= 0 && !state.autoScrollActive) return false;
    if (document.getElementById('readerCanvas_' + (state.pages.length - 1))?.dataset.painted !== '1')
      return false;
    go(1, true);
    return true;
  }
  return {
    reset,
    go,
    progress,
    ahead,
    pace: () => average,
    reachedEnd,
    cancel: () => {
      prepared = null;
      attempted = false;
    }
  };
}
