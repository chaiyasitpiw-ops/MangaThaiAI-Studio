import { GH_REPO, checkFreeRepo } from './cloud-actions.js';
import { soundEffect, genrePolish, genreTerms } from './genre-guides.js';
import { exactTerm } from './glossary-match.js';
import { getChapter, getGlossary, openDB, getSettings, getPagesByChapter, setChapterQueue } from './db.js';
import { createCloudPagePlan, CURRENT_OCR_VERSION, isValidTranslatedBubble } from './translation-reliability.js';

const prefix = 'hanru.background.';
const base = 'https://api.github.com/repos/' + GH_REPO;
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64 = b => {
  const a = new Uint8Array(b);
  let encoded = '';
  for (let i=0; i<a.length; i+=8192) encoded += String.fromCharCode(...a.subarray(i,i+8192));
  return btoa(encoded);
};
const decodeUrl = s => bytes(s.replace(/-/g, '+').replace(/_/g, '/'));
const headers = token => ({ Authorization: 'Bearer '+token, Accept:'application/vnd.github+json' });
export function pendingJob(chapterId) {
  try { return JSON.parse(localStorage.getItem(prefix + chapterId)); } catch { return null; }
}
async function dispatch(name, inputs, token) {
  const r = await fetch(base+'/actions/workflows/'+name+'/dispatches', {
    method:'POST', signal:AbortSignal.timeout(30000), headers:headers(token), body:JSON.stringify({ref:'main',inputs})
  });
  if (!r.ok) throw Object.assign(Error('ส่งงานไม่สำเร็จ ('+r.status+') ตรวจสิทธิ์ Actions ของ GitHub Token'), {status:r.status});
}
async function readResult(path, token) {
  const r = await fetch(base+'/contents/'+path+'?ref=results', {cache:'no-store',signal:AbortSignal.timeout(30000),headers:{...headers(token),Accept:'application/vnd.github.raw+json'}});
  if (r.status === 404) return null;
  if (!r.ok) throw Object.assign(Error('รับผลไม่สำเร็จ ('+r.status+')'), {status:r.status});
  return r.json();
}
export async function devicePush(prompt = false) {
  if (!('PushManager' in window) || !('Notification' in window) || !('serviceWorker' in navigator)) throw Error('อุปกรณ์นี้ยังรับ Push ไม่ได้ บน iPhone ให้เพิ่ม Hanru ไปที่หน้าจอโฮมก่อน');
  if (Notification.permission !== 'granted' && (!prompt || await Notification.requestPermission() !== 'granted')) throw Error('ยังไม่ได้อนุญาตการแจ้งเตือน');
  let timer;
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_,reject)=>{ timer=setTimeout(()=>reject(Error('ยังลงทะเบียนการแจ้งเตือนไม่สำเร็จ')),15000); })
  ]).finally(()=>clearTimeout(timer));
  let key = JSON.parse(localStorage.getItem('hanru.devicePushKey') || 'null');
  if (!key) {
    const pair = await crypto.subtle.generateKey({name:'ECDSA', namedCurve:'P-256'},true,['sign','verify']);
    key = await crypto.subtle.exportKey('jwk',pair.privateKey);
    localStorage.setItem('hanru.devicePushKey',JSON.stringify(key));
  }
  const appKey = Uint8Array.of(4,...decodeUrl(key.x),...decodeUrl(key.y));
  const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:appKey});
  return {subscription:sub.toJSON(),d:key.d};
}
async function sealNotification(channel, device) {
  const pub = await crypto.subtle.importKey('spki',bytes(channel.key),{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
  const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(device)));
  const wrapped = await crypto.subtle.encrypt({name:'RSA-OAEP'},pub,await crypto.subtle.exportKey('raw',key));
  return JSON.stringify({key:b64(wrapped),iv:b64(iv),data:b64(encrypted)});
}
function saveTicket(ticket) {
  localStorage.setItem(prefix + ticket.chapterId, JSON.stringify(ticket));
}
function chapterLock(id, fn) {
  return navigator.locks ? navigator.locks.request('hanru-background-'+id, fn) : fn();
}
export function backgroundStatus(ticket) {
  if (!ticket) return 'แปลเบื้องหลัง';
  if (ticket.privacy !== 2) return 'งานรุ่นเดิม · กรุณาส่งเฉพาะหน้าที่เหลือใหม่';
  if (ticket.phase !== 'submitted') return 'กำลังเตรียมงานเข้ารหัส · เปิดแอปไว้ก่อน';
  return ticket.notify ? 'ส่งงานแล้ว · พร้อมแจ้งเตือน · ปิดแอปได้' : 'ส่งงานแล้ว · ปิดแอปได้';
}

// Only encrypted input and output may enter the public results branch. Keep the
// result key on this device; an ordinary public reader never receives it.
async function decryptResult(ticket, box) {
  if (ticket.privacy !== 2 || box?.v !== 2 || !ticket.resultKey || box?.job !== ticket.id)
    throw Error('ผลแปลไม่ใช่ข้อมูลเข้ารหัสของงานนี้');
  const key = await crypto.subtle.importKey('raw',bytes(ticket.resultKey),{name:'AES-GCM'},false,['decrypt']);
  const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(box.iv),
    additionalData:new TextEncoder().encode(ticket.id)},key,bytes(box.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

async function advance(ticket, token, devicePromise, status) {
  if (ticket.privacy !== 2 || !ticket.resultKey) throw Error('งานรุ่นเดิมไม่สามารถส่งแบบส่วนตัวได้');
  if (ticket.phase === 'submitted') return;
  if (ticket.phase === 'new' || (ticket.phase === 'sending' && Date.now()-ticket.sentAt >= 180000)) {
    await checkFreeRepo(token);
    ticket.phase = 'sending'; ticket.sentAt = Date.now(); saveTicket(ticket);
    await dispatch('translate_chapter.yml',{job_id:ticket.id,privacy:'2',notify:String(Boolean(ticket.notify)),
      ...(ticket.group?.length ? {group:JSON.stringify(ticket.group)} : {})},token);
    ticket.phase='preparing'; ticket.channelAt=Date.now(); saveTicket(ticket);
    status(backgroundStatus(ticket));
  }
  if (!['preparing','sending'].includes(ticket.phase)) return;
  const channel = await readResult('channels/'+ticket.id+'.json',token);
  if (!channel) return;
  const jobBox = await sealNotification(channel,{job:ticket.id,images:ticket.images,referer:ticket.referer,
    lang:ticket.lang,resultKey:ticket.resultKey});
  let pushBox = '';
  if (ticket.notify) {
    try {
      const device = await (devicePromise || devicePush());
      pushBox = await sealNotification(channel,{...device,chapterId:ticket.chapterId});
    } catch (err) {
      ticket.notify=false; ticket.notice='งานนี้ไม่มีแจ้งเตือน · '+err.message;
    }
  }
  await dispatch('hanru_notify.yml',{job_id:ticket.id,job_box:jobBox,...(pushBox ? {push_box:pushBox} : {})},token);
  ticket.translationSent=true; ticket.phase='submitted';
  delete ticket.images; delete ticket.referer;
  saveTicket(ticket); status(backgroundStatus(ticket));
}

async function submitBackground(chapter, lang, notify, devicePromise, status, profile, group) {
  const token = getSettings().ghToken;
  if (!token) throw Error('เพิ่ม GitHub Token ที่ตั้งค่าเพื่อใช้การแปลเบื้องหลัง');
  if (pendingJob(chapter.id)) throw Error('ตอนนี้มีงานเบื้องหลังอยู่แล้ว');
  const todo = (await getPagesByChapter(chapter.id)).filter(p=>!p.translated);
  if (!todo.length) throw Error('ตอนนี้แปลครบแล้ว');
  if (todo.some(p=>!/^https?:\/\//i.test(p.imageUrl))) throw Error('แปลเบื้องหลังได้เฉพาะตอนที่มีลิงก์ภาพ');
  if (new TextEncoder().encode(JSON.stringify(todo.map(p=>p.imageUrl)) + (chapter.sourceUrl || '')).length > 45000) {
    throw Error('ลิงก์ภาพยาวเกินขนาดงาน GitHub Actions กรุณาแปลบนเครื่อง');
  }
  const ticket = {id:'j'+crypto.randomUUID(),chapterId:chapter.id,created:Date.now(),privacy:2,resultKey:b64(crypto.getRandomValues(new Uint8Array(32))),
    phase:'new',notify,lang,profile,group,referer:chapter.sourceUrl || '',images:todo.map(p=>p.imageUrl),
    pages:todo.map(p=>({id:p.id,index:p.index,updatedAt:p.updatedAt}))};
  saveTicket(ticket);
  try { await advance(ticket,token,devicePromise,status); }
  catch (err) {
    if (ticket.phase === 'new' || [400,401,403,404,422].includes(err.status)) localStorage.removeItem(prefix+chapter.id);
    throw err;
  }
  return ticket;
}
async function mergeResult(ticket,result) {
  if (result.job !== ticket.id) throw Error('เลขงานไม่ตรงกัน');
  const db = await openDB();
  const plan = createCloudPagePlan(ticket.pages,result);
  const chapter = await getChapter(ticket.chapterId);
  if (!chapter) return;
  const glossary = await getGlossary(chapter.seriesId);
  let style = {};
  try { style = JSON.parse(ticket.profile || '{}'); } catch {}
  function localize(b) {
    if (!b.original || b.manual) return b;
    const sound = soundEffect(b.original);
    const term = exactTerm(genreTerms(style.tone,style,b.original,glossary), b.original);
    const thai = exactTerm(glossary,b.original)?.target || sound || term?.target.split('/')[0] ||
      genrePolish(style.tone,style,b.original,b.thai);
    return {...b,thai: isValidTranslatedBubble({...b,thai}) ? thai : b.thai,role:sound?'sfx':b.role};
  }
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(['pages','chapters'],'readwrite');
    const pages = tx.objectStore('pages');
    const chs = tx.objectStore('chapters');
    const all = pages.index('chapterId').getAll(ticket.chapterId);
    all.onsuccess = () => {
      const byId = new Map(all.result.map(p=>[p.id,p]));
      for (const entry of plan) {
        const p = byId.get(entry.page.id);
        if (!p || p.translated || p.updatedAt !== entry.page.updatedAt) continue;
        const raw = result.pages.filter(r=>r.index === ticket.pages.indexOf(entry.page));
        const partial = raw.length === 1 && raw[0].ok === false && Array.isArray(raw[0].missing) && raw[0].missing.length && Array.isArray(raw[0].bubbles) ? raw[0] : null;
        if (!entry.bubbles && !partial) continue;
        const bubbles = (entry.bubbles || partial.bubbles).map(localize);
        const missing = [...(partial?.missing || [])];
        const overlaps = (a,b) => a.xmin < b.xmax && a.xmax > b.xmin && a.ymin < b.ymax && a.ymax > b.ymin;
        for (const prior of p.translationDraft?.missing || []) {
          if (![...bubbles,...missing].some(b => overlaps(b,prior) && b.original === prior.original)) missing.push(prior);
        }
        for (const saved of (p.translationDraft?.ready || []).filter(isValidTranslatedBubble)) {
          const i = bubbles.findIndex(b=>b.original && b.original === saved.original && b.ymin < saved.ymax && b.ymax > saved.ymin);
          if (i>=0) bubbles[i]=saved; else bubbles.push(saved);
        }
        const draft = missing.length ? {version:'github_cloud',ready:bubbles,missing,watermarks:partial?.watermarks || entry.watermarks || []} : null;
        Object.assign(p,{translated:!draft,reviewEmpty:false,bubbles,watermarks:entry.watermarks || draft?.watermarks || p.watermarks,translationDraft:draft,ocrVersion:CURRENT_OCR_VERSION,engineUsed:'github_cloud',translatedStyle:ticket.profile || '',updatedAt:Date.now()});
        pages.put(p);
      }
      const ch = chs.get(ticket.chapterId);
      ch.onsuccess = () => { if(ch.result) chs.put({...ch.result,translatedCount:all.result.filter(p=>p.translated).length,updatedAt:Date.now()}); };
    };
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error);
  });
}
let polling;
export function collectBackground() {
  return polling ||= pollTickets().finally(() => { polling = null; });
}
async function pollTickets() {
  if (!navigator.onLine) return;
  const token=getSettings().ghToken;
  if (!token) return;
  for (const key of Object.keys(localStorage).filter(k=>k.startsWith(prefix))) {
    const chapterId = key.slice(prefix.length);
    try {
      await chapterLock(chapterId, async () => {
        const t = pendingJob(chapterId);
        if (!t) return;
        if (t.privacy !== 2 || !t.resultKey) {
          localStorage.removeItem(key);
          window.dispatchEvent(new CustomEvent('hanru-job-message',{detail:{message:'หยุดงานรุ่นเดิมที่ไม่เข้ารหัสแล้ว กรุณาส่งเฉพาะหน้าที่เหลือใหม่ คำแปลที่บันทึกไว้ยังอยู่'}}));
          window.dispatchEvent(new CustomEvent('hanru-job-ended',{detail:{chapterId,expired:true}}));
          return;
        }
        const expired = Date.now()-t.created > 2*3600000 ||
          (t.phase !== 'submitted' && Date.now()-t.created > 12*60000);
        let result = null;
        if (!expired && t.phase !== 'submitted') {
          await advance(t,token,null,message => window.dispatchEvent(new CustomEvent('hanru-job-message',{detail:{message}})));
          window.dispatchEvent(new CustomEvent('hanru-job-status',{detail:{chapterId}}));
        }
        if (t.phase === 'submitted') {
          const box = await readResult('results/'+t.id+'.json',token);
          if (box) {
            try { result = await decryptResult(t,box); }
            catch {
              localStorage.removeItem(key);
              window.dispatchEvent(new CustomEvent('hanru-job-message',{detail:{message:'ตรวจสอบผลเข้ารหัสไม่ผ่าน กรุณาส่งเฉพาะหน้าที่เหลือใหม่ คำแปลเดิมยังอยู่'}}));
              window.dispatchEvent(new CustomEvent('hanru-job-ended',{detail:{chapterId,expired:true}}));
              return;
            }
          }
        }
        if (!result && !expired) return;
        if (result) await mergeResult(t,result);
        const remaining = (await getPagesByChapter(chapterId)).filter(p=>!p.translated).length;
        setChapterQueue(chapterId, remaining ? {reason:'retry',until:Date.now()+30000} : null);
        localStorage.removeItem(key);
        window.dispatchEvent(new CustomEvent('hanru-job-ended',{detail:{chapterId,remaining,expired:!result}}));
      });
    } catch (err) {
      if ([401,403].includes(err.status)) {
        window.dispatchEvent(new CustomEvent('hanru-job-message',{detail:{message:'ตรวจสิทธิ์ GitHub Token เพื่อรับผลแปลที่ค้างอยู่'}}));
      } else if ([400,404,422].includes(err.status)) {
        localStorage.removeItem(key);
        window.dispatchEvent(new CustomEvent('hanru-job-ended',{detail:{chapterId,expired:true}}));
      }
    }
  }
}

export function startBackground(chapter, pages, lang, notify, status, profile = '{}', group) {
  // Request OS permission during the tap, before the cross-tab lock callback.
  const device = notify ? devicePush(true) : Promise.resolve(null);
  device.catch(() => {});
  const submit = () => submitBackground(chapter, lang, notify, device, status, profile, group);
  return chapterLock(chapter.id, submit);
}
