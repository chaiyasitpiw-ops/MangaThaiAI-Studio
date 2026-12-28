import {getSettings, getSeries, getChapter} from './db.js';
import {inShelf, privateSpace} from './private-space.js';
import {pendingJob, startBackground, backgroundStatus, collectBackground} from './background-jobs.js';
import {inferLangFromUrl} from './translator-offline.js';
import {cloudStyle} from './translation-style.js';
import {pinMissing} from './library-care.js';
import {computeReadingInsights, pickRouletteCandidates} from './reading-fun.js';

const el = id => document.getElementById(id);
const day = (date = new Date()) => [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
const historyKey = 'hanru.daily.' + (privateSpace?'private':'main');
function history() {
  try {
    const value = JSON.parse(localStorage.getItem(historyKey) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
// The calendar log is separate from chapters, lastPageIndex and saved translations.
export function clearReadingHistory(date = null) {
  const scope = privateSpace ? 'ชั้นส่วนตัว' : 'ชั้นทั่วไป';
  if (!confirm('ล้างประวัติเปิดอ่าน'+(date?'วันที่ '+date:'ทั้งหมด')+'ใน'+scope+'หรือไม่? สถิติการอ่านจะเปลี่ยน แต่คลัง คำแปล และหน้าอ่านค้างไม่ถูกลบ')) return false;
  try {
    if (date) {
      const log = history();
      delete log[date];
      localStorage.setItem(historyKey,JSON.stringify(log));
    } else localStorage.removeItem(historyKey);
  } catch {
    const status = el('readingHistoryStatus');
    if (status) status.textContent = 'ล้างประวัติไม่สำเร็จ กรุณาลองอีกครั้ง';
    return false;
  }
  renderInsights(history(),rows);
  el('readingDate')?.onchange?.();
  if (el('readingHistoryStatus')) el('readingHistoryStatus').textContent = date ? 'ล้างประวัติวันที่เลือกแล้ว' : 'ล้างประวัติเปิดอ่านแล้ว';
  return true;
}
export function recordReading(chapter, index) {
  if (!chapter || document.hidden || !chapter.pageCount) return;
  const log = history(), key = day();
  const entries = log[key] ||= {};
  if (entries[chapter.id] === index) return;
  entries[chapter.id] = index;
  for (const old of Object.keys(log).sort().slice(0,-90)) delete log[old];
  try { localStorage.setItem(historyKey,JSON.stringify(log)); } catch {}
}

export function selectQueue(rows, limit, download = false) {
  // Round robin keeps a long series from displacing every other selected title.
  const seriesQueues = rows.map(({series,chapters})=>{
    const ordered = [...chapters].sort((a,b)=>a.createdAt-b.createdAt);
    const last = ordered.findIndex(c=>c.id===series.lastChapterId);
    return ordered.filter((c,i)=> i>=last && c.pageCount && (download
      ? !c.readAt
      : c.translatedCount<c.pageCount && !pendingJob(c.id) && /^https?:\/\//i.test(c.sourceUrl)))
      .map(chapter=>({series,chapter}));
  });
  const queue=[];
  while(queue.length<limit && seriesQueues.some(q=>q.length)) {
    for (const q of seriesQueues) if (q.length && queue.length<limit) queue.push(q.shift());
  }
  return queue;
}

function textButton(label, action) {
  const b = document.createElement('button');
  b.type='button'; b.textContent=label; b.onclick=action;
  return b;
}
let busy=false, rows=[], reader;
let rouletteMood = 'all', roulettePicked = null, rouletteLastId = '', spinTimer = null;

function renderInsights(dailyLog, currentRows) {
  const streakEl = el('insightStreak');
  const bestEl = el('insightBestStreak');
  const pagesEl = el('insightPages');
  const mapEl = el('readingHeatmap');
  const genresEl = el('readingGenreBars');
  const badgesEl = el('readingBadges');
  const homePill = el('homeStreakPill');
  if (!mapEl) return;

  const insights = computeReadingInsights(dailyLog, currentRows);
  if (streakEl) streakEl.textContent = `${insights.currentStreak} วัน`;
  if (bestEl) bestEl.textContent = `${insights.bestStreak} วัน`;
  if (pagesEl) pagesEl.textContent = `${insights.totalPages} หน้า`;
  if (homePill) {
    homePill.hidden = insights.currentStreak < 1;
    homePill.textContent = insights.currentStreak >= 1 ? `🔥 ${insights.currentStreak} วันติด` : '';
  }

  mapEl.replaceChildren();
  for (const cell of insights.days) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'heat-cell';
    btn.dataset.date = cell.dateKey;
    btn.dataset.level = String(cell.level);
    btn.title = `${cell.dateKey} · ${cell.chaptersCount} ตอน (${cell.pagesApprox} หน้า)`;
    btn.setAttribute('aria-label', btn.title);
    btn.onclick = () => {
      const picker = el('readingDate');
      if (picker) {
        picker.value = cell.dateKey;
        picker.onchange?.();
      }
    };
    mapEl.append(btn);
  }

  if (genresEl) {
    genresEl.replaceChildren();
    for (const g of insights.topGenres) {
      const row = document.createElement('div');
      row.className = 'genre-bar-row';
      const label = document.createElement('div');
      label.className = 'genre-bar-label';
      const name = document.createElement('span');
      name.textContent = g.label;
      const pct = document.createElement('strong');
      pct.textContent = `${g.pct}%`;
      label.append(name, pct);
      const track = document.createElement('div');
      track.className = 'genre-bar-track';
      const fill = document.createElement('div');
      fill.className = 'genre-bar-fill';
      fill.style.width = `${g.pct}%`;
      track.append(fill);
      row.append(label, track);
      genresEl.append(row);
    }
  }

  if (badgesEl) {
    badgesEl.replaceChildren();
    for (const label of insights.badges) {
      const chip = document.createElement('span');
      chip.className = 'insight-badge';
      chip.textContent = label;
      badgesEl.append(chip);
    }
  }
}

function showRoulettePick(item) {
  const resultEl = el('rouletteResult');
  const emptyEl = el('rouletteEmptyMsg');
  if (!resultEl) return;
  if (!item) {
    resultEl.hidden = true;
    roulettePicked = null;
    if (emptyEl) {
      emptyEl.hidden = false;
      emptyEl.textContent = "ยังไม่มีเรื่องแนวนี้ในชั้น ลองเลือก 'ทั้งหมด'";
    }
    return;
  }
  if (emptyEl) emptyEl.hidden = true;
  roulettePicked = item;
  rouletteLastId = item.series.id;
  const cover = el('rouletteCover');
  if (cover) {
    cover.src = item.series.coverDataUrl || './assets/demo_page_1.jpg';
    cover.alt = item.series.title;
  }
  if (el('rouletteTitle')) el('rouletteTitle').textContent = item.series.title;
  if (el('rouletteMeta')) el('rouletteMeta').textContent = `${item.chapter.title} · ${item.chapter.pageCount || 0} หน้า`;
  if (el('rouletteReason')) el('rouletteReason').textContent = item.reason;
  resultEl.hidden = false;
}

function renderRoulette(currentRows, activeReader) {
  const sec = el('rouletteSection');
  const resultEl = el('rouletteResult');
  const emptyEl = el('rouletteEmptyMsg');
  if (!sec) return;
  clearTimeout(spinTimer);
  spinTimer = null;
  // Always clear stale picks on shelf switches so private titles never leak into general shelf.
  roulettePicked = null;
  rouletteLastId = '';
  if (resultEl) { resultEl.hidden = true; resultEl.classList.remove('is-spinning'); }
  if (emptyEl) { emptyEl.hidden = true; emptyEl.textContent = ''; }
  if (el('rouletteTitle')) el('rouletteTitle').textContent = '';
  if (el('rouletteMeta')) el('rouletteMeta').textContent = '';
  if (el('rouletteReason')) el('rouletteReason').textContent = '';

  const hasChapters = currentRows.some(r => r.chapters.length > 0);
  sec.hidden = !hasChapters;
  if (!hasChapters) return;

  const moodBtns = sec.querySelectorAll('[data-roulette-mood]');
  moodBtns.forEach(btn => {
    const active = btn.dataset.rouletteMood === rouletteMood;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
    btn.onclick = () => {
      rouletteMood = btn.dataset.rouletteMood || 'all';
      moodBtns.forEach(b => {
        const isOn = b.dataset.rouletteMood === rouletteMood;
        b.classList.toggle('active', isOn);
        b.setAttribute('aria-pressed', String(isOn));
      });
      if (emptyEl) emptyEl.hidden = true;
    };
  });

  const spin = () => {
    clearTimeout(spinTimer);
    const pool = pickRouletteCandidates(rows, rouletteMood);
    if (!pool.length) return showRoulettePick(null);
    const pickFinal = () => {
      const fresh = pool.length > 1 ? pool.filter(c => c.series.id !== rouletteLastId) : pool;
      const chosen = fresh[Math.floor(Math.random() * fresh.length)] || pool[0];
      resultEl?.classList.remove('is-spinning');
      showRoulettePick(chosen);
    };
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced || pool.length === 1) return pickFinal();
    resultEl?.classList.add('is-spinning');
    let ticks = 0;
    const step = () => {
      if (ticks < 2) {
        showRoulettePick(pool[ticks % pool.length]);
        ticks++;
        spinTimer = setTimeout(step, 70);
      } else {
        pickFinal();
      }
    };
    step();
  };

  if (el('btnSpinRoulette')) el('btnSpinRoulette').onclick = spin;
  if (el('btnRouletteAgain')) el('btnRouletteAgain').onclick = spin;
  if (el('btnRouletteOpen')) {
    el('btnRouletteOpen').onclick = () => {
      if (roulettePicked) activeReader.openChapter(roulettePicked.series, roulettePicked.chapter);
    };
  }
}

function selected(download=false) {
  const ids = new Set([...el('queueBooks').querySelectorAll('input:checked')].map(input=>input.value));
  return selectQueue(rows.filter(r=>ids.has(r.series.id)),Number(el('queueLimit').value),download);
}
function preview() {
  const jobs=selected(), n=jobs.reduce((a,{chapter:c})=>a+c.pageCount-c.translatedCount,0);
  el('queuePreview').textContent = jobs.length
    ? `รอแปล ${jobs.length} ตอน · ${n} หน้า · ประมาณ ${Math.ceil(n*4/60)+1} นาทีขึ้นไป (ไม่รวมเวลารอ GitHub)\n`+
      jobs.map(({series,chapter})=>series.title+' · '+chapter.title).join('\n')
    : 'เลือกเรื่องที่มีตอนจากลิงก์เว็บ ระบบเริ่มที่ตอนอ่านล่าสุดและข้ามตอนที่แปลครบ';
}
function updateJobs() {
  const jobs = rows.flatMap(r=>r.chapters.map(c=>pendingJob(c.id))).filter(Boolean);
  const setup = jobs.find(j=>j.phase!=='submitted');
  const pages = jobs.reduce((sum,j)=>sum+j.pages.length,0);
  const box=el('queueActive');
  box.hidden=!jobs.length;
  box.textContent=jobs.length ? `กำลังแปล ${jobs.length} ตอน · ${pages} หน้า · ` +
    (busy?'กำลังส่งคิว อย่าเพิ่งปิดแอป':setup?backgroundStatus(setup):jobs.some(j=>j.notice)?'แจ้งเตือนไม่พร้อม · เปิดแอปเพื่อรับผล':
      jobs.some(j=>j.notify)?'พร้อมแจ้งเตือน · ปิดแอปได้':'ปิดแอปได้ · รับผลในแอป') : '';
  el('queueProgress').hidden=box.hidden;
  el('queueProgress').textContent=box.textContent;
}
async function run(download) {
  if (busy) return;
  const queue = selected(download);
  const out = el('queueResult'), settings=getSettings();
  if (!queue.length) {
    out.textContent=download?'ไม่มีตอนที่ยังไม่ได้อ่าน':'ไม่มีตอนจากเว็บที่รอแปล';
    return;
  }
  if (!download && !settings.ghToken) {
    out.textContent='เพิ่ม GitHub Token ในตั้งค่า → แปลต่อเมื่อปิดแอป'; return;
  }
  if (!confirm(download ? `เก็บภาพ ${queue.length} ตอนที่ยังไม่อ่านบนเครื่อง? ใช้เน็ตและพื้นที่สูงสุด 192 MB ต่อตอน` :
    `ส่ง ${queue.length} ตอนในรายการให้ GitHub Actions และ Google Translate? ลิงก์และผลแปลเข้ารหัสที่โปรเจกต์สาธารณะ ห้ามส่งเนื้อหาส่วนตัว`)) return;
  busy=true;
  el('queueSend').disabled=el('queuePin').disabled=true;
  el('queueBooks').inert=el('queueLimit').disabled=true;
  const HANDSHAKE_WAVE = 8;
  const group=[];
  const waveIds=[];
  let count=0;
  try {
    for (const {chapter,series} of queue) {
      if (!download && queue.length > HANDSHAKE_WAVE && waveIds.length >= HANDSHAKE_WAVE) {
        const deadline = Date.now() + 180000;
        while (Date.now() < deadline) {
          out.textContent = `รอยืนยันการส่งคิวชุดก่อน (${waveIds.length} ตอน)...`;
          await collectBackground().catch(() => {});
          const stillPending = waveIds.filter((id) => {
            const job = pendingJob(id);
            return job && job.phase !== 'submitted';
          });
          if (!stillPending.length) break;
          await new Promise((resolve) => setTimeout(resolve, 4000));
        }
        waveIds.length = 0;
      }
      out.textContent=`กำลัง${download?'ดาวน์โหลด':'ส่งงาน'} ${count+1}/${queue.length} · อย่าเพิ่งปิดแอป`;
      const current=await getSeries(series.id), c=await getChapter(chapter.id);
      if (!current || !inShelf(current) || c?.seriesId!==series.id) throw Error('รายการในคลังเปลี่ยนไป');
      if (download) {
        if (!c.readAt) await pinMissing(c,192*1048576,true);
      } else {
        const last = count===queue.length-1;
        const lang=inferLangFromUrl(c.sourceUrl,current.sourceLang || settings.sourceLang,current.title+' '+c.title);
        const ticket=await startBackground(c,[],lang,last && settings.backgroundNotify,()=>{},
          cloudStyle(current,current.tone),last?[...group]:undefined);
        group.push({id:ticket.id,total:ticket.pages.length});
        waveIds.push(c.id);
      }
      count++;
      updateJobs();
    }
    out.textContent=download?`บันทึกภาพครบ ${count} ตอน`:`ส่งแล้ว ${count} ตอน · ดูสถานะด้านบน`;
  } catch (e) {
    out.textContent=`ดำเนินการแล้ว ${count}/${queue.length} ตอน · ${e.message} · ตรวจงานที่ส่งแล้วในแอป`;
  } finally {
    busy=false;
    el('queueSend').disabled=el('queuePin').disabled=false;
    el('queueBooks').inert=el('queueLimit').disabled=false;
    updateJobs(); preview();
  }
}
export function readingLibrary(series, chapters, editor) {
  reader=editor;
  rows=series.map(s=>({series:s,chapters:chapters.get(s.id)||[]}));
  const choices=el('queueBooks');
  const checked=new Set([...choices.querySelectorAll('input:checked')].map(node=>node.value));
  choices.replaceChildren();
  for(const s of series) {
    const label=document.createElement('label'), input=document.createElement('input');
    input.type='checkbox';input.value=s.id;input.checked=checked.has(s.id);
    label.append(input,document.createTextNode(' '+s.title));
    choices.append(label);
  }
  choices.onchange=el('queueLimit').onchange=preview;
  el('queueSend').onclick=()=>run(false);
  el('queuePin').onclick=()=>run(true);
  preview(); updateJobs();
  renderInsights(history(), rows);
  renderRoulette(rows, reader);
  const recs=el('personalPicks');
  recs.replaceChildren();
  const interests = series.filter(s=>s.favorite || s.rating>=4 || s.lastReadAt);
  const ranked=series.filter(s=>s.readingStatus!=='finished' && !s.lastReadAt).map(s=>{
    const score=interests.reduce((n,t)=>n+(t.id===s.id?0:
      (s.category && s.category===t.category?3:0)+(s.tone!=='natural' && s.tone===t.tone?2:0)),0);
    return {s,score};
  }).filter(r=>r.score).sort((a,b)=>b.score-a.score).slice(0,4);
  recs.parentElement.hidden=!ranked.length;
  for (const {s} of ranked) {
    const target=chapters.get(s.id)?.at(-1);
    if (target) recs.append(textButton(s.title,()=>reader.openChapter(s,target)));
  }
  const picker=el('readingDate');
  if (!picker.value) picker.value=day();
  picker.onchange=()=>{
    const current=picker.value, log=history()[current] || {}, items=el('readingLog');
    items.replaceChildren();
    for(const {series:s,chapters:list} of rows) for(const ch of list) {
      const index=log[ch.id];
      if (Number.isInteger(index)) items.append(textButton(`${s.title} · ${ch.title} · หน้า ${index+1}`,()=>reader.openChapter(s,ch,{startPageIndex:index})));
      if(day(new Date(ch.createdAt))===current) items.append(textButton(`เพิ่มเข้าคลัง · ${s.title} · ${ch.title}`,()=>reader.openChapter(s,ch)));
    }
    if (!items.childElementCount) items.textContent='ไม่มีประวัติหรือการเพิ่มตอนในวันนี้';
  };
  picker.onchange();
  const clearDay = el('btnClearReadingDay'), clearAll = el('btnClearReadingHistory');
  if (clearDay) clearDay.onclick = () => clearReadingHistory(picker.value || day());
  if (clearAll) clearAll.onclick = () => clearReadingHistory();
}
window.addEventListener('hanru-job-status',updateJobs);
window.addEventListener('hanru-job-ended',updateJobs);
