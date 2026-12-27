import { transaction, result } from './vault.js';
import { getChaptersBySeries, getPage } from './db.js';
import { inShelf } from './private-space.js';

// Keep the journal on the chapter so that trash, backup and private shelves travel together.
export async function editJournal(seriesId, chapterId, edit) {
  return transaction(['series', 'chapters'], 'readwrite', async store => {
    const series = await result(store('series').get(seriesId));
    const ch = await result(store('chapters').get(chapterId));
    if (!inShelf(series) || ch?.seriesId !== seriesId) throw Error('ไม่พบตอนในชั้นนี้');
    const journal = ch.journal ||= { visits: [], notes: [] };
    if (edit(journal) === false) return;
    ch.updatedAt = Date.now();
    store('chapters').put(ch);
  });
}

export function markVisited(ch, page) {
  return editJournal(ch.seriesId, ch.id, journal => {
    if (journal.visits.includes(page.id)) return false;
    journal.visits.push(page.id);
  });
}

function chapterNo(ch) {
  const match = ch.title?.match(/(?:ตอน(?:ที่)?|chapter|ch\.?|^)\s*(\d+(?:\.\d+)?)/i);
  return match ? Number(match[1]) : null;
}

export function beforeCurrent(ch, current) {
  if (ch.seriesId !== current.seriesId) return false;
  if (ch.id === current.id) return true;
  const n = chapterNo(ch), end = chapterNo(current);
  if (n !== null && end !== null) return n < end;
  return ch.createdAt < current.createdAt;
}

const cleanName = name => /^(?:unknown|null|speaker|listener|auto|ไม่ทราบ)$/i.test(name?.trim()) ? '' : name?.trim() || '';
export function storyIndex(pages) {
  const cast = new Map(), lines = [], notes = [];
  const visible = new Set(pages.map(p => p.id));
  for (const page of pages) {
    for (const entry of page.chapter.journal?.notes || []) {
      if (entry.pageId !== page.id) continue;
      notes.push({ ...entry, page, answer: visible.has(entry.answer?.pageId) ? entry.answer : null });
    }
    for (const b of page.bubbles || []) {
      if (b.hidden) continue;
      const speaker = cleanName(b.speaker), listener = cleanName(b.listener);
      const text = b.thai?.trim() || b.original?.trim() || '';
      if (!text) continue;
      const line = { speaker, listener, text, original: b.original || '', page };
      lines.push(line);
      for (const name of new Set([speaker, listener].filter(Boolean))) {
        if (!cast.has(name)) cast.set(name, { lines: [], peers: new Map() });
        const person = cast.get(name);
        person.lines.push(line);
        const peer = name === speaker ? listener : speaker;
        if (!peer || peer === name) continue;
        person.peers.set(peer, (person.peers.get(peer) || 0) + 1);
      }
    }
  }
  return { cast, lines, notes, pages };
}

export async function readStory(series, current, currentPages, index, active, thisChapterOnly = false) {
  if (!inShelf(series) || current.seriesId !== series.id) throw Error('ไม่พบเรื่องในชั้นนี้');
  const chapters = (await getChaptersBySeries(series.id))
    .filter(ch => thisChapterOnly ? ch.id === current.id : beforeCurrent(ch, current));
  const numbered = chapters.every(ch => chapterNo(ch) !== null);
  chapters.sort((a,b) => numbered ? chapterNo(a) - chapterNo(b) : a.createdAt - b.createdAt);
  const pages = [];
  for (const chapter of chapters) {
    if (!active()) return;
    const visits = new Set(chapter.journal?.visits || []);
    const add = p => {
      if (p?.chapterId === chapter.id) pages.push({ id: p.id, index: p.index, chapter, bubbles: p.bubbles });
    };
    if (chapter.id === current.id) {
      currentPages.forEach((p,i) => {
        if (i === index || (i < index && visits.has(p.id))) add(p);
      });
    } else {
      // Read only visited IDs, discard the full image records after each small batch.
      const ids = [...visits];
      for (let i = 0; i < ids.length; i += 12) {
        if (!active()) return;
        (await Promise.all(ids.slice(i,i+12).map(getPage))).forEach(add);
      }
    }
  }
  const order = new Map(chapters.map((ch,i) => [ch.id, ch.id === current.id ? chapters.length : i]));
  pages.sort((a,b) => order.get(a.chapter.id) - order.get(b.chapter.id) || a.index - b.index);
  return storyIndex(pages);
}

export const isClue = text => /ปริศนา|เบาะแส|ความลับ|คนร้าย|กุญแจ|หลักฐาน|หายตัว|สัญญา|รหัส|ใครกัน|ทำไม|\d{1,2}:\d{2}|\b(?:clue|secret|mystery|key)\b/i.test(text);

export function askStory(story, input) {
  const query = input.trim().toLowerCase();
  if (!query) return { summary: '', hits: [] };
  const names = [...story.cast.keys()].filter(name => query.includes(name.toLowerCase()))
    .sort((a,b) => b.length - a.length).filter((n,i,all) => !all.slice(0,i).some(long => long.includes(n)));
  const terms = names.reduce((q,n) => q.replaceAll(n.toLowerCase(),' '),query)
    .replace(/คือใคร|เป็นใคร|พูดกับใคร|คุยกับใคร|ปรากฏ|เจอ|ครั้งแรก|ล่าสุด|พูดอะไร|อยู่ไหน|เมื่อไหร่|หน้าไหน|ตอนไหน|[?？]/gu,' ')
    .trim().split(/\s+/).filter(Boolean);
  const first = /ครั้งแรก|เริ่ม/.test(query);
  const relevant = story.lines.filter(l => {
    if (names.length && !names.every(n => l.speaker === n || l.listener === n)) return false;
    if (names.length && (!terms.length || names.length > 1)) return true;
    const value = (l.text + ' ' + l.original).toLowerCase();
    return terms.length && terms.every(t => value.includes(t));
  });
  if (!relevant.length) return {summary:'ยังไม่พบหลักฐานในหน้าที่เปิดอ่าน ลองชื่อหรือคำสั้น ๆ', hits:[]};
  const person = names.length === 1 && story.cast.get(names[0]);
  const peers = person && [...person.peers].sort((a,b) => b[1]-a[1]).slice(0,5).map(([n]) => n);
  const pair = names.length === 2 && [...story.notes].reverse().find(n=>n.kind === 'relation' &&
    names.every(name => n.pair.includes(name)));
  const summary = pair ? 'ความสัมพันธ์ที่จดไว้ · ' + pair.text : person
    ? names[0] + ' อยู่ใน ' + relevant.length + ' บทสนทนา' + (peers.length ? ' · คุยกับ ' + peers.join('、') : '')
    : 'พบ ' + relevant.length + ' บทพูด' + (names.length ? ' ระหว่าง ' + names.join(' กับ ') : '');
  return { summary, hits: (first ? relevant : relevant.reverse()).slice(0,12) };
}

export function readerRank(pages) {
  const xp = pages * 10, level = 1 + Math.floor(xp / 100);
  const title = level >= 5 ? 'ผู้พิทักษ์ห้องสมุด' : level >= 3 ? 'นักแกะรอย' : level >= 2 ? 'นักสำรวจ' : 'นักอ่านฝึกหัด';
  return { xp, level, title };
}
