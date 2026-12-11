import { GH_REPO } from './cloud-actions.js';
import { openDB, getSettings, getPagesByChapter } from './db.js';
import { createCloudPagePlan } from './translation-reliability.js';

const prefix = 'hanru.background.';
const base = 'https://api.github.com/repos/' + GH_REPO;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const decodeUrl = s => bytes(s.replace(/-/g, '+').replace(/_/g, '/'));
const headers = token => ({ Authorization: 'Bearer '+token, Accept:'application/vnd.github+json' });
export function pendingJob(chapterId) {
  try { return JSON.parse(localStorage.getItem(prefix + chapterId)); } catch { return null; }
}
async function dispatch(name, inputs, token) {
  const r = await fetch(base+'/actions/workflows/'+name+'/dispatches', {
    method:'POST', headers:headers(token), body:JSON.stringify({ref:'main',inputs})
  });
  if (!r.ok) throw Error('ส่งงานไม่สำเร็จ ('+r.status+') ตรวจสิทธิ์ Actions ของ GitHub Token');
}
async function readResult(path, token) {
  const r = await fetch(base+'/contents/'+path+'?ref=results', {cache:'no-store',headers:{...headers(token),Accept:'application/vnd.github.raw+json'}});
  if (r.status === 404) return null;
  if (!r.ok) throw Error('รับผลไม่สำเร็จ ('+r.status+')');
  return r.json();
}
async function devicePush() {
  if (!('PushManager' in window) || !('Notification' in window) || !('serviceWorker' in navigator)) throw Error('อุปกรณ์นี้ยังรับ Push ไม่ได้ บน iPhone ให้เพิ่ม Hanru ไปที่หน้าจอโฮมก่อน');
  if (await Notification.requestPermission() !== 'granted') throw Error('ยังไม่ได้อนุญาตการแจ้งเตือน');
  const reg = await navigator.serviceWorker.ready;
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
async function prepareNotification(job, token, device) {
  await dispatch('hanru_notify.yml',{job_id:job},token);
  let channel;
  for (let tries=0; tries<45; tries++) {
    channel = await readResult('channels/'+job+'.json',token);
    if (channel) break;
    await sleep(4000);
  }
  if (!channel) throw Error('ช่องแจ้งเตือนยังไม่พร้อม ลองใหม่หรือเลือกแปลโดยไม่แจ้งเตือน');
  const pub = await crypto.subtle.importKey('spki',bytes(channel.key),{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
  const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(device)));
  const wrapped = await crypto.subtle.encrypt({name:'RSA-OAEP'},pub,await crypto.subtle.exportKey('raw',key));
  return JSON.stringify({key:b64(wrapped),iv:b64(iv),data:b64(encrypted)});
}
async function submitBackground(chapter, pages, lang, notify, status) {
  const token = getSettings().ghToken;
  if (!token) throw Error('เพิ่ม GitHub Token ที่ตั้งค่าเพื่อใช้การแปลเบื้องหลัง');
  if (pendingJob(chapter.id)) throw Error('ตอนนี้มีงานเบื้องหลังอยู่แล้ว');
  const requested = pages.filter(p => !p.translated);
  if (!requested.length) throw Error('ตอนนี้แปลครบแล้ว');
  if (requested.some(p => !p.imageUrl)) throw Error('แปลเบื้องหลังได้เฉพาะตอนที่มีลิงก์ภาพ');
  const id = 'j'+crypto.randomUUID();
  const device = await notify;
  const todo = (await getPagesByChapter(chapter.id)).filter(p=>!p.translated);
  if (!todo.length) throw Error('ตอนนี้แปลครบแล้ว');
  if (device) device.chapterId = chapter.id;
  let box = '';
  if (device) {
    status('กำลังเตรียมการแจ้งเตือน · เปิดแอปไว้จนกว่าจะส่งงานแล้ว');
    box = await prepareNotification(id,token,device);
  }
  const ticket = {id,chapterId:chapter.id,created:Date.now(),pages:todo.map(p=>({id:p.id,index:p.index,updatedAt:p.updatedAt}))};
  const key = prefix+chapter.id;
  if (pendingJob(chapter.id)) throw Error('มีงานของตอนนี้อยู่แล้ว');
  localStorage.setItem(key,JSON.stringify(ticket));
  try {
    await dispatch('translate_chapter.yml',{job_id:id,images:JSON.stringify(todo.map(p=>p.imageUrl)),lang,referer:chapter.sourceUrl || '',push_box:box},token);
  } catch (e) { if (!(e instanceof TypeError)) localStorage.removeItem(key); throw e; }
  status('ส่งงานแล้ว · ปิดแอปได้');
}
async function mergeResult(ticket,result) {
  if (result.job !== ticket.id) throw Error('เลขงานไม่ตรงกัน');
  const db = await openDB();
  const plan = createCloudPagePlan(ticket.pages,result);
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
        const bubbles = [...(entry.bubbles || partial.bubbles)];
        for (const saved of p.translationDraft?.ready || []) {
          const i = bubbles.findIndex(b=>b.original && b.original === saved.original && b.ymin < saved.ymax && b.ymax > saved.ymin);
          if (i>=0) bubbles[i]=saved; else bubbles.push(saved);
        }
        const draft = partial ? {version:'github_cloud',ready:bubbles,missing:partial.missing,watermarks:partial.watermarks || []} : null;
        Object.assign(p,{translated:!draft,bubbles,watermarks:entry.watermarks || draft?.watermarks || p.watermarks,translationDraft:draft,engineUsed:'github_cloud',updatedAt:Date.now()});
        pages.put(p);
      }
      const ch = chs.get(ticket.chapterId);
      ch.onsuccess = () => { if(ch.result) chs.put({...ch.result,translatedCount:all.result.filter(p=>p.translated).length,updatedAt:Date.now()}); };
    };
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error);
  });
}
let polling = false;
export async function collectBackground() {
  if (polling || !navigator.onLine) return;
  polling=true;
  try {
    const token=getSettings().ghToken;
    if (!token) return;
    for (const key of Object.keys(localStorage).filter(k=>k.startsWith(prefix))) {
      const t=pendingJob(key.slice(prefix.length));
      if (!t) continue;
      const result=await readResult('results/'+t.id+'.json',token);
      if (!result) {
        if (Date.now()-t.created>2*3600000) { localStorage.removeItem(key); window.dispatchEvent(new CustomEvent('hanru-job-ended',{detail:{chapterId:t.chapterId,expired:true}})); }
        continue;
      }
      await mergeResult(t,result);
      localStorage.removeItem(key);
      window.dispatchEvent(new CustomEvent('hanru-job-ended',{detail:{chapterId:t.chapterId}}));
    }
  } finally { polling=false; }
}

export function startBackground(chapter, pages, lang, notify, status) {
  // Request OS permission during the tap, before the cross-tab lock callback.
  const device = notify ? devicePush() : Promise.resolve(null);
  device.catch(() => {});
  const submit = () => submitBackground(chapter, pages, lang, device, status);
  return navigator.locks ? navigator.locks.request('hanru-background-'+chapter.id, submit) : submit();
}
