// Preview the number only. Moving the slider must not start translations or mark pages read.
export function installPagePicker({ state, mode, position, jump, step, blocked, stopScroll }) {
  const byId = id => document.getElementById(id);
  const dialog = byId('pagePicker');
  const range = byId('pageRange');
  const input = byId('pageNumber');
  const error = byId('pageNumberError');
  const back = byId('returnToPage');
  let previous;
  const isRTL = () => mode.value === 'manga_rtl';

  function readPageNumber() {
    const text = input.value.trim().replace(/[๐-๙]/g, d => d.charCodeAt(0) - 0x0e50)
      .replace(/[０-９]/g, d => d.charCodeAt(0) - 0xff10);
    return /^\d+$/.test(text) && +text >= 1 && +text <= state.pages.length ? +text : null;
  }

  function select(value) {
    input.value = range.value = value;
    input.removeAttribute('aria-invalid');
    error.textContent = '';
  }

  function open() {
    const total = state.pages.length;
    if (!total || dialog.open) return;
    if (!byId('stopDub').hidden) byId('stopDub').click();
    const current = position().index + 1;
    byId('readerMore').open = false;
    byId('pagePickerPosition').textContent = state.chapter.title + ' · หน้า ' + current + ' จาก ' + total;
    range.max = total;
    range.parentElement.dir = isRTL() ? 'rtl' : 'ltr';
    select(current);
    back.hidden = !previous;
    if (previous) back.textContent = '↩ กลับจุดเดิม · หน้า ' + (previous.index + 1);
    byId('pageKeyHint').textContent = 'G เลือกหน้า · ' + (isRTL() ? '← ถัดไป · → ย้อน' : '← ย้อน · → ถัดไป');
    dialog.showModal();
  }

  function navigate(index, offset = 0) {
    const current = position();
    dialog.close();
    if (current.index === index && current.offset === offset) return;
    previous = current;
    stopScroll();
    jump(index, offset);
  }

  byId('openPagePicker').onclick = open;
  byId('closePagePicker').onclick = () => dialog.close();
  byId('firstPage').onclick = () => select(1);
  byId('lastPage').onclick = () => select(state.pages.length);
  range.oninput = () => select(range.value);
  input.onfocus = () => input.select();
  input.oninput = () => {
    error.textContent = '';
    input.removeAttribute('aria-invalid');
    const value = readPageNumber();
    if (value) range.value = value;
  };
  byId('pagePickerForm').onsubmit = event => {
    event.preventDefault();
    const value = readPageNumber();
    if (value) return navigate(value - 1);
    input.setAttribute('aria-invalid', 'true');
    error.textContent = 'ใส่เลขหน้าตั้งแต่ 1 ถึง ' + state.pages.length;
    input.focus();
  };
  back.onclick = () => navigate(previous.index, previous.offset);

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        event.isComposing || !state.pages.length || !byId('readerOverlay').classList.contains('open') ||
        event.target.isContentEditable || event.target.closest?.('input,select,textarea,[role="slider"]') ||
        document.querySelector('dialog[open],#readerMore[open]') || blocked()) return;
    if (event.key === 'g' || event.key === 'G') {
      event.preventDefault();
      open();
      input.focus();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (!byId('stopDub').hidden) byId('stopDub').click();
      stopScroll();
      step((event.key === 'ArrowLeft') === isRTL() ? 1 : -1);
    }
  });

  return {
    reset() {
      dialog.close();
      previous = null;
    }
  };
}
