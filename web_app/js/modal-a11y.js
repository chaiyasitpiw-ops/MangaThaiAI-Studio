/**
 * Hanru — Modal & Fullscreen Overlay Accessibility Manager
 * Handles focus trapping, Escape dismissal, focus restoration, aria-hidden sync,
 * and background `inert` state without interfering with native <dialog> or inputs.
 */

const FULLSCREEN_IDS = ['readerOverlay', 'browserOverlay', 'editorOverlay'];

// Priority order from topmost modal/sheet down to base modal.
const MODAL_STACK = [
  { id: 'editorOverlay', closeSelector: '#btnEditorCancel' },
  { id: 'readerSettingsModal', closeSelector: '#btnCloseReaderSettingsModal' },
  { id: 'readerStatusSheet', closeSelector: '#btnCloseReaderStatusSheet' },
  { id: 'readerEffectsSheet', closeSelector: '#btnCloseReaderEffectsSheet, #readerEffectsBackdrop' },
  { id: 'browserTabsModal', closeSelector: '#btnCloseBrowserTabsModal' },
  { id: 'seriesModal', closeSelector: '#btnCloseSeriesModal' }
];

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])'
].join(',');

let installed = false;

export function installModalA11y() {
  if (installed || typeof document === 'undefined') return;
  installed = true;

  const byId = (id) => document.getElementById(id);
  const appShell = document.querySelector('.app-shell');
  const prevFocusMap = new WeakMap();
  const prevOpenMap = new WeakMap();

  const observedIds = [...new Set([...FULLSCREEN_IDS, ...MODAL_STACK.map((m) => m.id)])];
  const modalIds = new Set(MODAL_STACK.map((m) => m.id));

  function getFocusable(container) {
    return [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter((node) => {
      if (node.closest('[hidden]') || node.closest('[inert]')) return false;
      return node.offsetParent !== null || node === document.activeElement;
    });
  }

  function syncFullscreenInert() {
    if (!appShell) return;
    const anyFullscreen = FULLSCREEN_IDS.some((id) => byId(id)?.classList.contains('open'));
    appShell.inert = anyFullscreen;
  }

  function handleContainerChange(node) {
    const isOpen = node.classList.contains('open');
    const wasOpen = Boolean(prevOpenMap.get(node));
    if (node.hasAttribute('aria-hidden')) {
      node.setAttribute('aria-hidden', String(!isOpen));
    }
    if (isOpen === wasOpen) return;
    prevOpenMap.set(node, isOpen);

    if (isOpen) {
      const active = document.activeElement;
      if (active && active !== document.body && !node.contains(active)) {
        prevFocusMap.set(node, active);
      }
      if (modalIds.has(node.id) && !node.contains(document.activeElement)) {
        requestAnimationFrame(() => {
          if (!node.classList.contains('open') || node.contains(document.activeElement)) return;
          const focusable = getFocusable(node);
          if (focusable.length) focusable[0].focus({ preventScroll: true });
        });
      }
    } else {
      const prior = prevFocusMap.get(node);
      prevFocusMap.delete(node);
      if (prior && prior.isConnected && !prior.closest('[inert]')) {
        requestAnimationFrame(() => {
          if (prior.isConnected && !prior.closest('[inert]')) {
            try { prior.focus({ preventScroll: true }); } catch {}
          }
        });
      }
    }
  }

  const observer = new MutationObserver((records) => {
    let fullscreenDirty = false;
    for (const rec of records) {
      const node = rec.target;
      if (!(node instanceof Element)) continue;
      handleContainerChange(node);
      if (FULLSCREEN_IDS.includes(node.id)) fullscreenDirty = true;
    }
    if (fullscreenDirty) syncFullscreenInert();
  });

  for (const id of observedIds) {
    const node = byId(id);
    if (!node) continue;
    prevOpenMap.set(node, node.classList.contains('open'));
    observer.observe(node, { attributes: true, attributeFilter: ['class'] });
  }
  syncFullscreenInert();

  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;

    const top = MODAL_STACK.find((m) => byId(m.id)?.classList.contains('open'));
    if (!top) return;
    const topEl = byId(top.id);
    if (!topEl) return;

    if (e.key === 'Escape') {
      const spotlight = byId('guidedSpotlight');
      if (spotlight && !spotlight.hidden) return;
      e.preventDefault();
      document.querySelector(top.closeSelector)?.click();
      return;
    }

    if (e.key === 'Tab') {
      const focusable = getFocusable(topEl);
      if (!focusable.length) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (!topEl.contains(active) || active === first) {
          e.preventDefault();
          last.focus();
        }
      } else if (!topEl.contains(active) || active === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });
}
