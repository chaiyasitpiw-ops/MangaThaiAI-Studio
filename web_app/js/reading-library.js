import {getSettings, getSeries, getChapter} from './db.js';
import {inShelf, privateSpace} from './private-space.js';
import {pendingJob, startBackground, backgroundStatus} from './background-jobs.js';
import {inferLangFromUrl} from './translator-offline.js';
import {cloudStyle} from './translation-style.js';
import {pinMissing} from './library-care.js';

const el = id => document.getElementById(id);
const day = (date = new Date()) => [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
const historyKey = 'hanru.daily.' + (privateSpace?'private':'main');
function history() {
  try { return JSON.parse(localStorage.getItem(historyKey) || '{}'); } catch { return {}; }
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
    `ส่ง ${queue.length} ตอนในรายการให้ GitHub Actions และ Google Translate? ลิงก์และผลแปลจะอยู่ในโปรเจกต์สาธารณะ ห้ามส่งเนื้อหาส่วนตัว`)) return;
  busy=true;
  el('queueSend').disabled=el('queuePin').disabled=true;
  el('queueBooks').inert=el('queueLimit').disabled=true;
  const group=[];
  let count=0;
  try {
    for (const {chapter,series} of queue) {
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
}
window.addEventListener('hanru-job-status',updateJobs);
window.addEventListener('hanru-job-ended',updateJobs);
