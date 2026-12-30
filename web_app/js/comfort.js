import { installUniverse } from './universe.js';
import { getSettings, saveSettings } from './db.js';
import { privateSpace } from './private-space.js';
import { installStudy } from './reading-study.js';
import { createFlow, readingPace } from './reading-flow.js';
import { installGuidedSpotlight, installRecapCard } from './reading-fun.js';
const el = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export function installComfort(api) {
  const {
    state,
    stage,
    notify,
    getVisiblePageIndex,
    stepViewportPage,
    setReaderBarsVisible,
    applyVisualFilters,
    repaint,
    stopScroll,
    startScroll,
    adaptiveChanged
  } = api;
  const panel = el('ease'),
    zoom = el('pageZoom'),
    overlay = el('readerOverlay'),
    rail = el('easeRail');
  const prefs = { side: '', railY: 60, dubRate: 1, dubMood: true, dubSkipSfx: false, ...getSettings().comfort };
  const flow = createFlow({ ...api, prefs });
  const study = installStudy({ ...api, prefs });
  const guided = installGuidedSpotlight({ ...api, prefs, stopDub: study.stopDub });
  const recap = installRecapCard({ state, notify });
  let timer,
    nightTicker,
    deadline = 0,
    smart = false,
    blocked = 0,
    tap,
    touch,
    scrollTempo = 1;
  const save = () => saveSettings({ comfort: { ...prefs } });
  const world = installUniverse(api, prefs, guided, study, save);
  const night = () => prefs.night && (new Date().getHours() >= 20 || new Date().getHours() < 6);
  function progress() {
    if (!state.chapter || !overlay.classList.contains('open')) return;
    const idx = state.currentPageIndex,
      total = state.pages.length;
    flow.progress();
    world.progress();
    scrollTempo = readingPace(state.pages[idx]);
    const pct = total ? Math.round((100 * (idx + 1)) / total) : 0;
    const text = state.chapter.title + ' · ' + (idx + 1) + '/' + total + ' · ' + pct + '%';
    el('easePosition').textContent = text;
    el('easeCaption').textContent = text;
    el('easeHud').querySelector('progress').value = pct;
    el('easeLive').textContent =
      (prefs.adaptive ? 'แปลล่วงหน้า ' + flow.ahead() + ' หน้า' : 'ปรับจังหวะตามปริมาณบทพูด') +
      (deadline
        ? ' · หยุดเวลา ' +
          new Date(deadline).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
        : '');
  }
  function apply() {
    rail.hidden = !prefs.side;
    rail.style.left = prefs.side === 'left' ? '8px' : 'auto';
    rail.style.right = prefs.side === 'right' ? '8px' : 'auto';
    rail.style.top = prefs.railY + '%';
    overlay.classList.toggle('ease-minimal', !!prefs.minimal);
    el('easeHud').hidden = !prefs.minimal;
    el('dubRateText').textContent = prefs.dubRate + '×';
    syncFontDragListener();
    applyVisualFilters();
    progress();
  }
  function tab(key, idx, b) {
    for (const section of panel.querySelectorAll('[data-ease]'))
      section.hidden = section.dataset.ease !== key;
    for (const btn of panel.querySelectorAll('[data-ease-tab]'))
      btn.setAttribute('aria-pressed', String(btn.dataset.easeTab === key));
    el('easeMessage').textContent = '';
    panel.querySelector('.ease-body').scrollTop = 0;
    if (key === 'marks') study.marks();
    if (key === 'study') study.line(idx ?? getVisiblePageIndex(), b);
    if (key === 'audio') study.voiceControls();
  }
  function show(key = 'read', idx, b) {
    el('readerMore').open = false;
    if (state.autoScrollActive && !state.autoScrollPaused) el('btnAutoScrollPause').click();
    study.stopDub();
    el('easeStart').textContent = state.autoScrollActive ? 'เริ่มเลื่อนใหม่' : 'เริ่มเลื่อนอัจฉริยะ';
    el('easeSpeed').value = getSettings().autoScrollSpeed;
    progress();
    tab(key, idx, b);
    if (!panel.open) panel.showModal();
  }
  for (const btn of panel.querySelectorAll('[data-ease-tab]')) btn.onclick = () => tab(btn.dataset.easeTab);
  el('openEase').onclick = el('easeMenu').onclick = () => show();
  el('easeClose').onclick = () => panel.close();
  el('easePanels').onclick = () => {
    panel.close();
    guided.open(getVisiblePageIndex(),null,false,true);
  };
  el('easeGuided').onclick = () => {
    panel.close();
    guided.open(getVisiblePageIndex());
  };
  el('btnGuidedMode').onclick = () => {
    el('readerMore').open = false;
    guided.open(getVisiblePageIndex());
  };
  el('btnOpenRecap').onclick = () => {
    el('readerMore').open = false;
    recap.openManual();
  };
  el('easePrev').onclick = () => stepViewportPage(-1);
  el('easeNext').onclick = () => {
    if (!stepViewportPage(1) && prefs.continuous) flow.go(1, true);
  };
  el('personalStyle').hidden = privateSpace;
  el('forgetStyle').onclick = () => {
    saveSettings({ phrasing: [] });
    el('easeMessage').textContent = 'ล้างตัวอย่างแล้ว';
  };
  el('easeFull').onclick = async () => {
    panel.close();
    setReaderBarsVisible(false);
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await overlay.requestFullscreen?.({ navigationUI: 'hide' });
    } catch {} // iOS also supports the in-app chrome-free layout.
  };
  el('easeSpeed').onchange = (e) => saveSettings({ autoScrollSpeed: Number(e.target.value) });
  el('easeStart').onclick = () => {
    panel.close();
    saveSettings({ autoScrollMode: 'smooth', autoScrollSpeed: Number(el('easeSpeed').value) });
    smart = true;
    startScroll();
    if (prefs.minimal) setReaderBarsVisible(false);
  };
  function endTimer() {
    clearTimeout(timer);
    deadline = 0;
    el('easeTimer').value = '0';
  }
  function expire() {
    endTimer();
    guided.close();
    world.reset();
    study.stopDub();
    stopScroll();
    smart = false;
    progress();
    setReaderBarsVisible(true);
    notify('ครบเวลาพักแล้ว หยุดการเลื่อนและเสียงอ่าน');
  }
  el('easeTimer').onchange = (e) => {
    const delay = Number(e.target.value) * 60000;
    clearTimeout(timer);
    deadline = delay ? Date.now() + delay : 0;
    if (delay) timer = setTimeout(expire, delay);
    progress();
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && overlay.classList.contains('open')) {
      if (deadline && Date.now() >= deadline) expire();
      applyVisualFilters();
    }
  });
  for (const [id, dir] of [
    ['easeBackChapter', -1],
    ['easeNextChapter', 1]
  ])
    el(id).onclick = () => {
      panel.close();
      flow.go(dir);
    };
  for (const field of panel.querySelectorAll('[data-pref]')) {
    const key = field.dataset.pref;
    if (field.type === 'checkbox') field.checked = !!prefs[key];
    else field.value = prefs[key] ?? '';
    field.onchange = () => {
      prefs[key] =
        field.type === 'checkbox'
          ? field.checked
          : field.type === 'range'
            ? Number(field.value)
            : field.value;
      save();
      if (key === 'continuous') flow.cancel();
      if (key === 'adaptive') adaptiveChanged(prefs.adaptive);
      if (['restoreArt','trim','cleanArt','expressive'].includes(key)) repaint();
      if (key === 'minimal') setReaderBarsVisible(!prefs.minimal);
      apply();
    };
  }
  function closeZoom() {
    zoom.close();
  }
  el('zoomClose').onclick = closeZoom;
  zoom.onclose = () => {
    zoom.querySelector('canvas').width = 0;
  };
  function enlarge(canvas, x, y) {
    const target = zoom.querySelector('canvas');
    target.width = canvas.width;
    target.height = canvas.height;
    target.getContext('2d').drawImage(canvas, 0, 0);
    zoom.showModal();
    const wrap = target.parentElement;
    wrap.scrollLeft = target.clientWidth * x - wrap.clientWidth / 2;
    wrap.scrollTop = target.clientHeight * y - wrap.clientHeight / 2;
  }
  function click(e, canvas, page, index, normal) {
    if (Date.now() < blocked) return;
    const rect = canvas.getBoundingClientRect(),
      x = (e.clientX - rect.left) / rect.width,
      y = (e.clientY - rect.top) / rect.height;
    const pageY=Number(canvas.dataset.tileTop || 0) + Number(canvas.dataset.tileHeight || 1)*y;
    const b = page.bubbles?.find(
      (b) => !b.hidden && b.xmin <= x * 1000 && b.xmax >= x * 1000 && b.ymin <= pageY * 1000 && b.ymax >= pageY * 1000
    );
    const single = () => {
      tap = null;
      if (!canvas.isConnected || !overlay.classList.contains('open')) return;
      if (b && (prefs.bubbleTap || b.peekOnly || el('artMode').value!=='all') && !state.showOriginal) return show('study', index, b);
      if (prefs.zones) {
        if (prefs.zones !== 'off' && (x < 0.31 || x > 0.69))
          return stepViewportPage((x < 0.31 ? -1 : 1) * (prefs.zones === 'right' ? -1 : 1));
        return setReaderBarsVisible(overlay.classList.contains('chrome-hidden'));
      }
      normal();
    };
    if (!prefs.doubleTap) return single();
    if (tap) {
      clearTimeout(tap.timer);
      if (tap.canvas === canvas && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 48) {
        tap = null;
        return enlarge(canvas, x, y);
      }
    }
    tap = { canvas, x: e.clientX, y: e.clientY, timer: setTimeout(single, 280) };
  }
  stage.addEventListener(
    'touchstart',
    (e) => {
      const points = e.touches;
      if (points.length === 2 && prefs.fontDrag) {
        touch = {
          font: getSettings().fontSize,
          y: (points[0].clientY + points[1].clientY) / 2,
          gap: Math.hypot(points[0].clientX - points[1].clientX, points[0].clientY - points[1].clientY)
        };
      } else if (points.length === 1 && prefs.swipe) touch = { x: points[0].clientX, y: points[0].clientY };
      else touch = null;
    },
    { passive: true }
  );
  let fontDragBound = false;
  function onFontDragMove(e) {
    if (!touch?.font || e.touches.length !== 2) return;
    const [a, b] = e.touches;
    if (Math.abs(Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) - touch.gap) > 35) {
      touch = null;
      return;
    }
    if (e.cancelable) e.preventDefault();
    touch.size = clamp(Math.round(touch.font + (touch.y - (a.clientY + b.clientY) / 2) / 18), 13, 22);
  }
  function syncFontDragListener() {
    if (prefs.fontDrag && !fontDragBound) {
      stage.addEventListener('touchmove', onFontDragMove, { passive: false });
      fontDragBound = true;
    } else if (!prefs.fontDrag && fontDragBound) {
      stage.removeEventListener('touchmove', onFontDragMove);
      fontDragBound = false;
    }
  }
  syncFontDragListener();
  stage.addEventListener('touchend', (e) => {
    const t = touch;
    touch = null;
    if (!t) return;
    if (t.size && t.font !== t.size) {
      blocked = Date.now() + 450;
      saveSettings({ fontSize: t.size });
      repaint();
      notify('ขนาดอักษร ' + t.size);
    } else if (!t.font && !e.touches.length) {
      const dx = e.changedTouches[0].clientX - t.x,
        dy = e.changedTouches[0].clientY - t.y;
      if (
        Math.abs(dx) > 85 &&
        Math.abs(dy) < Math.abs(dx) * 0.35 &&
        (window.visualViewport?.scale || 1) <= 1
      ) {
        blocked = Date.now() + 450;
        flow.go(dx < 0 ? 1 : -1);
      }
    }
  });
  stage.addEventListener('touchcancel', () => {
    touch = null;
  });
  function reset(continuation, prevReadAt = 0) {
    world.reset();
    study.stopDub();
    guided.close();
    if (el('quoteCardModal')?.open) el('quoteCardModal').close();
    if (tap) clearTimeout(tap.timer);
    tap = null;
    touch = null;
    el('easeNote').value = '';
    if (!continuation) {
      endTimer();
      smart = false;
    }
    if (panel.open) panel.close();
    if (zoom.open) closeZoom();
    clearInterval(nightTicker);
    nightTicker = setInterval(applyVisualFilters, 60000);
    flow.reset(continuation);
    apply();
    if (prefs.minimal) setReaderBarsVisible(false);
    recap.onChapterOpen(prevReadAt, continuation);
  }
  function close() {
    clearInterval(nightTicker);
    clearTimeout(tap?.timer);
    tap = null;
    world.reset();
    study.stopDub();
    guided.close();
    recap.close();
    if (el('quoteCardModal')?.open) el('quoteCardModal').close();
    endTimer();
    flow.cancel();
    panel.close();
    zoom.close();
    if (document.fullscreenElement === overlay) document.exitFullscreen().catch(() => {});
  }
  return {
    prefs,
    flow,
    progress,
    night,
    click,
    reset,
    close,
    pace: () => (smart ? scrollTempo : 1),
    blocked: () => world.blocked() || el('pagePicker').open || panel.open || zoom.open || guided.isOpen() || Boolean(el('quoteCardModal')?.open) || document.hidden
  };
}
