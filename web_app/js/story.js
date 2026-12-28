import { stamp, prior, compareChapters, scopedSeries } from './chronology.js';
import { getSettings, getSeries, saveSeries } from './db.js';

import { layoutWarnings } from './reader-tools.js';
import { contextSize, storyNotesFocus, bracketTerms, genreTerms } from './genre-guides.js';
import { termInText } from './glossary-match.js';

export function earlierRecaps(series, chapter) {
  series = scopedSeries(series,chapter);
  const deep = contextSize(series?.tone, series?.style?.blend) > 8;
  const maxChapters = deep ? 5 : 3;
  const maxChars = deep ? 2200 : 1400;
  const recaps = (series.recaps || [])
    .filter((c) => prior(c,chapter))
    .sort((a, b) => compareChapters(b,a))
    .slice(0, maxChapters)
    .reverse()
    .map((c) => c.title + ' ' + c.summary)
    .join('\n');
  const combined = [series.autoNotes ? 'บันทึกเรื่องอัตโนมัติ: ' + series.autoNotes : '', recaps].filter(Boolean).join('\n');
  return combined.slice(-maxChars);
}

// Zero-API local extractor for auto story notes & bracketed technique/skill names.
export function extractAutoStoryNotes(pages, series, glossary = []) {
  const allBubbles = (pages || []).flatMap((p) => (p.bubbles || []).filter((b) => !b.hidden && b.original && b.thai));
  const tone = series?.tone || 'natural';
  const blend = series?.style?.blend;
  const pairs = new Set();
  for (const b of allBubbles) {
    if (b.speaker && b.listener && b.speaker !== b.listener && !/^(unknown|null|speaker|listener|auto|ไม่ทราบ)$/i.test(b.speaker)) {
      pairs.add(`${b.speaker}→${b.listener}`);
    }
  }
  const seenTerms = new Set();
  const matched = genreTerms(tone, series?.style, null, glossary);
  for (const b of allBubbles) {
    for (const term of matched) {
      if (term.sfx) continue;
      if (termInText(term, b.original)) seenTerms.add(term.target.split('/')[0]);
    }
  }
  const locked = bracketTerms(allBubbles, tone, blend);
  const parts = [];
  if (pairs.size) parts.push('คู่สนทนา: ' + [...pairs].slice(0, 8).join(', '));
  if (seenTerms.size) parts.push('ศัพท์/ขั้นที่พบ: ' + [...seenTerms].slice(0, 10).join(', '));
  if (locked.length) parts.push('ชื่อท่า/ไอเทม: ' + [...new Set(locked.map((t) => t.target))].slice(0, 8).join(', '));
  if (tone === 'mystery' || blend === 'mystery') {
    const timed = allBubbles
      .filter((b) => /\d{1,2}:\d{2}|\d{1,2}\s*(?:โมง|ทุ่ม|นาฬิกา|時|시|o'?clock)/iu.test(b.original + ' ' + b.thai))
      .map((b) => b.thai.replace(/\s+/g, ' ').slice(0, 60));
    if (timed.length) parts.push('เวลา/เบาะแส: ' + [...new Set(timed)].slice(0, 5).join(' | '));
  }
  const notes = parts.join(' · ').slice(0, 600);
  return { notes, locked };
}

export function qualityCounts(pages) {
  let weak = 0,
    layout = 0,
    voice = 0;
  const speakers = new Map();
  for (const page of pages) {
    const lines = page.bubbles || [];
    if (lines.some((b) => b._overflow) || layoutWarnings(lines).some(w=>w.includes('กรอบ'))) layout++;
    for (const b of lines) {
      if (b.confidence != null && b.confidence < 0.72) weak++;
      if (!b.speaker) continue;
      const name = [b.speaker, b.listener || '', b.mood || ''].join('|');
      const pronoun = b.thai?.match(/^(ผม|ฉัน|หนู|ข้า|กระผม|ดิฉัน)/)?.[0];
      if (!pronoun) continue;
      if (speakers.has(name) && speakers.get(name) !== pronoun) voice++;
      speakers.set(name, pronoun);
    }
  }
  return (
    'OCR ไม่ชัด ' + weak + ' กล่อง · ตรวจการจัดวาง ' + layout + ' หน้า · สรรพนามเปลี่ยน ' + voice + ' จุด'
  );
}
export async function analyzeChapter(series, chapter, pages) {
  const lines = [], seen = new Set(), warnings = [], names = new Set();
  for (const page of pages) {
    const pageLines = new Set();
    for (const b of page.bubbles || []) {
      if (b.hidden) continue;
      const text = b.thai?.trim();
      if (!text || pageLines.has(text)) {
        warnings.push('หน้า ' + (page.index + 1) + (text ? ' · อาจแปลซ้ำ ' + text.slice(0,40) : ' · ยังไม่มีคำแปล'));
        continue;
      }
      pageLines.add(text);
      if (b.speaker) names.add(b.speaker);
      if (!seen.has(text)) lines.push(text);
      seen.add(text);
    }
  }
  if (!lines.length) throw Error('ยังไม่มีบทพูดให้สรุป');
  const n = Math.min(6,lines.length);
  const summary = Array.from({length:n},(_,i)=>lines[Math.round(i*(lines.length-1)/Math.max(n-1,1))].slice(0,120)).join(' … ');
  return {summary,notes:[...names].join(', '),warnings:warnings.slice(0,60)};
}
export async function storeRecap(series, chapter, summary, warnings = [], notes = '') {
  const current = await getSeries(series.id);
  if (!current) throw Error('ไม่มีเรื่องนี้แล้ว');
  const recaps = (current.recaps || []).filter((r) => r.id !== chapter.id);
  if (summary.trim())
    recaps.push({
      ...stamp(chapter),
      summary: summary.trim().slice(0, 800),
      warnings
    });
  const autoNotes = notes ? String(notes).trim().slice(0, 600) : current.autoNotes || '';
  const saved = await saveSeries({ ...current, recaps, autoNotes, notesFrom: notes ? stamp(chapter) : current.notesFrom });
  series.recaps = saved.recaps;
  series.autoNotes = saved.autoNotes;
  series.notesFrom = saved.notesFrom;
}
export function installRecap(state, notify) {
  const box = document.getElementById('storySummary');
  const report = document.getElementById('storyReport');
  const generate = document.getElementById('makeSummary');
  let warnings = [],
    active;
  function show(recap) {
    box.value = recap?.summary || '';
    warnings = recap?.warnings || [];
    report.textContent = warnings.join('\n');
  }
  generate.onclick = async () => {
    const id = active;
    generate.disabled = true;
    try {
      const recap = await analyzeChapter(state.series, state.chapter, state.pages);
      if (active === id) show(recap);
    } catch (e) {
      notify(e.message);
    } finally {
      generate.disabled = false;
    }
  };
  document.getElementById('saveSummary').onclick = async () => {
    try {
      await storeRecap(state.series, state.chapter, box.value, warnings);
      notify('บันทึกบริบทตอนแล้ว');
    } catch (e) {
      notify(e.message);
    }
  };
  return (force = false) => {
    if (state.chapter && (force || active !== state.chapter.id)) {
      active = state.chapter.id;
      show(state.series.recaps?.find((r) => r.id === active));
    }
  };
}
