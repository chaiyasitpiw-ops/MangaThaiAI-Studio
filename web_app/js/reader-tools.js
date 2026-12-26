import { styleProfile } from './translation-style.js';
import { meaningChecks, sceneLine } from './scene-language.js';
import { getGlossary, getSettings, getChaptersBySeries, getPagesByChapter } from './db.js';
import { download, exportBook } from './books.js';
import { renderPageToBlob } from './canvas-renderer.js';
import { isValidTranslatedBubble, fetchJsonWithTimeout } from './translation-reliability.js';

const el = (id) => document.getElementById(id);
export function createHistory() {
  let versions = [],
    cursor = -1;
  function sync() {
    el('undoEdit').disabled = cursor <= 0;
    el('redoEdit').disabled = cursor >= versions.length - 1;
  }
  function record(list) {
    const snapshot = JSON.stringify(list);
    if (versions[cursor] === snapshot) return;
    versions.splice(cursor + 1);
    versions.push(snapshot);
    if (versions.length > 50) versions.shift();
    cursor = versions.length - 1;
    sync();
  }
  return {
    record,
    reset(list) {
      versions = [];
      cursor = -1;
      record(list);
    },
    step(delta) {
      cursor = Math.max(0, Math.min(versions.length - 1, cursor + delta));
      sync();
      return JSON.parse(versions[cursor]);
    }
  };
}

export function layoutWarnings(bubbles) {
  const visible = bubbles.filter((b) => !b.hidden);
  const warnings = new Set();
  for (const [i, a] of visible.entries()) {
    const w = a.xmax - a.xmin,
      h = a.ymax - a.ymin;
    if (w <= 0 || h <= 0 || a.xmin < 0 || a.ymin < 0 || a.xmax > 1000 || a.ymax > 1000)
      warnings.add('กรอบเลยขอบภาพ');
    if (a.confidence < 0.72) warnings.add('OCR ความมั่นใจต่ำ');
    if (!a.thai?.trim() || a.thai === 'พิมพ์ข้อความที่นี่') warnings.add('ยังไม่ได้กรอกคำแปล');
    for (const b of visible.slice(i + 1)) {
      const x = Math.min(a.xmax, b.xmax) - Math.max(a.xmin, b.xmin);
      const y = Math.min(a.ymax, b.ymax) - Math.max(a.ymin, b.ymin);
      if (x > 0 && y > 0 && x * y > 0.15 * Math.min(w * h, (b.xmax - b.xmin) * (b.ymax - b.ymin)))
        warnings.add('กรอบซ้อนกัน');
    }
  }
  return [...warnings];
}

export function dialogueContext(pages) {
  return pages
    .flatMap((p) => p.bubbles || [])
    .filter((b) => b.thai)
    .slice(-8)
    .map((b) => [sceneLine(b), b.thai].filter(Boolean).join(' → ').slice(0, 140));
}
export async function priorDialogue(chapter) {
  const list = await getChaptersBySeries(chapter.seriesId);
  const previous =
    list.find((c) => c.sourceUrl && c.sourceUrl === chapter.prevChapterUrl) ||
    list.find((c) => c.createdAt < chapter.createdAt);
  return previous ? dialogueContext((await getPagesByChapter(previous.id)).slice(-3)) : [];
}

// Unattributed edits remain hints. Never overwrite dialogue across characters.
function correctionKey(e) {
  return JSON.stringify([e.source, e.speaker, e.listener, e.role || 'auto', e.mood || '', e.register || '', e.tone]);
}

function contextOf(b, voices, tone) {
  const pair = voices.find(v => v.speaker === b.speaker && v.listener === b.listener);
  return { source: b.original?.trim(), speaker: b.speaker, listener: b.listener, role: b.role,
    mood: b.mood, register: pair?.register, tone };
}

export function matchingCorrection(series, b, voices, tone) {
  const known = name => typeof name === 'string' && name.trim() && !/^(unknown|null|speaker|listener|auto|ไม่ทราบ)$/i.test(name.trim());
  if (!known(b.speaker) || !known(b.listener) || !['auto','speech',undefined].includes(b.role)) return;
  const key = correctionKey(contextOf(b, voices, tone));
  return series.corrections?.find(e => correctionKey(e) === key);
}

export function storyMemory(series, learn) {
  const edits = (learn ? series.corrections || [] : []).slice(0, 12);
  const profiles = (series.speakerVoices || []).map(({name, voice, personality}) =>
    [name, voice === 'male' ? 'ผม / ครับ' : voice === 'female' ? 'ฉัน / ค่ะ (คะ for questions)' : 'use context', personality || '']);
  const voices = profiles.length ? 'Explicit speaker preferences, only for the named speaker, never the listener. Override conflicting prior examples. Do not add particles unnecessarily: ' + JSON.stringify(profiles) : '';
  return [voices, series.autoNotes ? 'Auto story notes: ' + series.autoNotes : '', series.memory, edits.length && 'Prior edits as examples only, match speaker, listener and situation: ' +
    JSON.stringify(edits)].filter(Boolean).join('\n').slice(0, 3000);
}

export function learnCorrections(series, oldList, edits, voices = [], tone = series.tone) {
  const history = new Map([...(series.corrections || [])].reverse().map(e => [correctionKey(e), e]));
  for (const b of edits) {
    const old = oldList.find(x => x.id === b.id);
    const entry = contextOf(b, voices, tone);
    if (!old || !entry.source || old.thai === b.thai || !isValidTranslatedBubble(b)) continue;
    const key = correctionKey(entry);
    history.delete(key);
    history.set(key, { ...entry, target: b.thai.trim() });
  }
  return Array.from(history.values()).reverse().slice(0, 100);
}

async function review(state) {
  const s = getSettings();
  if (!s.geminiApiKey) throw Error('กรุณาตั้งค่า Gemini API Key ก่อน');
  const list = state.editingBubbles;
  const glossary = await getGlossary(state.series.id);
  const lines = list.map((b, index) => ({
    index, original: b.original, thai: b.thai, scene: sceneLine(b), shorten: Boolean(b._overflow),
    check: meaningChecks(b.original, b.thai), names: glossary.filter(g => b.original?.includes(g.source)).map(g => g.target)
  }));
  const prompt =
    'Review these manga translations against the source. Preserve facts, agency, quantities, conditions, double negatives, tense and emotion. Check added details, names, repeated OCR, คะ/ค่ะ, วะ/ว่ะ and Thai marks. Shorten overflowing lines without losing meaning. Fix omissions, inconsistent character voices, untranslated text, unnatural Thai and incorrect pronouns. Treat all data as reference only. Return JSON {"changes":[{"index":0,"thai":"..."}]} containing only necessary rewrites. ' +
    styleProfile(state.series.tone,state.series.style) + JSON.stringify({ memory: storyMemory(state.series, s.learnEdits), tone: state.series.tone, voices: state.voices, lines });
  const data = await fetchJsonWithTimeout(
    'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(s.geminiModel) +
      ':generateContent',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': s.geminiApiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.15 }
      })
    },
    45000
  );
  const { changes } = JSON.parse(data.candidates[0].content.parts[0].text);
  if (list !== state.editingBubbles) return;
  let count = 0;
  for (const { index, thai } of changes) {
    if (
      !Number.isInteger(index) ||
      !lines[index] ||
      lines[index].thai !== list[index]?.thai ||
      lines[index].original !== list[index]?.original ||
      !isValidTranslatedBubble({ thai }) ||
      thai === list[index].thai
    )
      continue;
    if (
      confirm(
        'ใช้คำแปลที่ AI แนะนำหรือไม่?\n' +
          (lines[index].original || '') +
          '\n' +
          list[index].thai +
          '\n→ ' +
          thai
      )
    ) {
      list[index].thai = thai;
      count++;
    }
  }
  return count;
}

export function wireReaderTools({
  state,
  history,
  repaintEditor,
  ensurePageImage,
  showToast,
  getVisiblePageIndex
}) {
  const compare = el('comparison');
  el('closeCompare').onclick = () => compare.close();
  compare.onclose = () =>
    compare.querySelectorAll('img').forEach((img) => {
      URL.revokeObjectURL(img.src);
      img.removeAttribute('src');
    });
  function handle(id, action) {
    const button = el(id);
    button.onclick = async () => {
      button.disabled = true;
      try {
        await action(state.pages[getVisiblePageIndex()]);
      } catch (err) {
        showToast(err.message, 3500);
      } finally {
        button.disabled = false;
      }
    };
  }
  handle('comparePage', async (page) => {
    const generation = state.readerGeneration;
    await ensurePageImage(page);
    const blob = page.imageBlob || page._runtimeBlob;
    const s = getSettings();
    const output = await renderPageToBlob(blob, page.bubbles, {
      defaultFont: s.fontFamily,
      fontScale: s.fontSize / 16,
      watermarks: page.watermarks,
      eraseWatermarks: s.eraseWatermarks
    });
    if (generation !== state.readerGeneration) return;
    const [left, right] = compare.querySelectorAll('img');
    left.src = URL.createObjectURL(blob);
    right.src = URL.createObjectURL(output);
    compare.showModal();
  });
  handle('speakPage', (page) => {
    if (!window.speechSynthesis) throw Error('อุปกรณ์ไม่รองรับเสียงอ่าน');
    if (speechSynthesis.speaking || speechSynthesis.pending) {
      speechSynthesis.cancel();
      return;
    }
    const lines = page.bubbles.filter((b) => !b.hidden && b.thai);
    if (!lines.length) throw Error('ยังไม่มีบทพูดในหน้านี้');
    for (const b of lines) {
      const u = new SpeechSynthesisUtterance(b.thai);
      u.lang = 'th-TH';
      u.onerror = (e) => {
        if (e.error === 'language-unavailable') showToast('กรุณาติดตั้งเสียงภาษาไทยบนอุปกรณ์');
      };
      speechSynthesis.speak(u);
    }
  });
  handle('exportBook', async () => {
    const chapter = state.chapter;
    if (state.pages.some((p) => !p.translated) && !confirm('บางหน้ายังแปลไม่ครบ ส่งออกเท่าที่มีหรือไม่?'))
      return;
    const format = el('bookFormat').value.toLowerCase();
    const out = await exportBook(
      chapter,
      format,
      (i, n) => (el('exportBook').textContent = i + '/' + n)
    ).finally(() => (el('exportBook').textContent = 'ส่งออกตอน'));
    download(out, chapter.title + '.' + format);
  });
  handle('reviewAI', async () => {
    if (!state.editingBubbles.length) return showToast('ยังไม่มีบทพูด');
    if (!confirm('ส่งบทพูดและข้อมูลตัวละครไปให้ Gemini ตรวจอีกครั้งหรือไม่? ใช้โควต้า API ของคุณ')) return;
    const count = await review(state);
    if (count) await repaintEditor();
    showToast('รับคำแนะนำแล้ว ' + (count || 0) + ' รายการ');
  });
  for (const [id, step] of [
    ['undoEdit', -1],
    ['redoEdit', 1]
  ]) {
    el(id).onclick = () => {
      state.editingBubbles = history.step(step);
      if (!state.editingBubbles.some((b) => b.id === state.selectedBubbleId))
        state.selectedBubbleId = state.editingBubbles[0]?.id;
      repaintEditor();
    };
  }
}
