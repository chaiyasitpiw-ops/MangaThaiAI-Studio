import { download,exportBook } from './books.js';
import { dialogueTranscript } from './reader-tools.js';
import { requiresPageTranslation } from './translation-reliability.js';
import { conversationChanges, createReviewFile, reviewChanges, saveReview, reviewInstructions } from './dialogue-review.js';

const el=id=>document.getElementById(id);
const hints={
  zip:'แตกไฟล์เพื่อดูภาพแปลตามเลขหน้า ภาพยาวจะแบ่งเป็นส่วนต่อกันเพื่อให้ตัวอักษรคมชัด',
  cbz:'รวมภาพแปลเรียงตามเลขหน้า เปิดอ่านด้วยแอปที่รองรับ CBZ',
  pdf:'รวมภาพแปลเป็นเล่มเดียว ภาพยาวจะแบ่งเป็นหน้าต่อกัน',
  txt:'เก็บต้นฉบับและคำแปลแยกตามหน้า ไม่มีภาพประกอบ'
};
const fileName=s=>Array.from(String(s || '').replace(/[<>:"/\\|?*\u0000-\u001F]/gu,'_').trim()).slice(0,34).join('') || 'Hanru';

export function wireChapterDownload({state,ensurePageImage,stopAutoScroll,saveOffline,busy,onSaved,reviewOptions}) {
  const modal=el('chapterDownload'), message=el('downloadMessage'), progress=el('downloadProgress');
  const personal=el('personalMode'),review=el('reviewMode'),preview=el('reviewPreview');
  const format=el('bookFormat'),aiFormat=el('reviewFormat'),list=el('reviewChanges');
  const file=el('reviewFile'),apply=el('applyReview'),closeButton=el('closeDownload');
  const controls=[personal,review,format,aiFormat,el('exportBook'),el('saveOffline'),el('exportReview'),el('chooseReview'),el('clearReview')];
  const standardHelp=el('reviewHelp').textContent,privacy=el('downloadPrivacy').textContent;
  let task=null, generation,changes=[],local=false;
  const translated=()=>state.pages.filter(p=>!requiresPageTranslation(p));
  const current=()=>modal.open && generation===state.readerGeneration;
  function notice(text='',error=false) {
    message.textContent=text;
    message.classList.toggle('problem',error);
  }
  function reset() {
    file.value='';
    changes=[];
    list.replaceChildren();
    preview.hidden=true;
    progress.hidden=true;
    notice();
  }
  function mode(ai) {
    reset();
    personal.setAttribute('aria-pressed',String(!ai));
    review.setAttribute('aria-pressed',String(ai));
    el('personalFiles').hidden=ai;
    el('reviewFiles').hidden=!ai;
    modal.scrollTop=0;
  }
  function count() {
    const n=translated().length,total=state.pages.length;
    const stored=state.pages.filter(p=>p.imageBlob?.size).length;
    el('storedPages').textContent=stored===total
      ? (n===total?'เก็บภาพและคำแปลครบทั้งตอนแล้ว':'เก็บภาพครบแล้ว ยังแปลไม่ครบทุกหน้า')
      : 'เก็บภาพแล้ว '+stored+' จาก '+total+' หน้า ระบบจะโหลดเฉพาะภาพที่เหลือ';
    el('saveOffline').hidden=stored===total;
    if (local) {
      el('downloadCount').textContent='ตรวจเฉพาะหน้าที่แปลเสร็จ '+n+' จาก '+total+' หน้า';
      return;
    }
    el('downloadCount').textContent='แปลแล้ว '+n+' จาก '+total+' หน้า'+
      (n<total?' · ไฟล์ภาพและชุด AI จะมีเฉพาะหน้าที่แปลเสร็จ':'');
  }
  function close() {
    task?.abort();
    modal.close();
    reset();
  }
  modal.addEventListener('cancel',e=>{
    e.preventDefault();
    if (!closeButton.disabled) close();
  });
  closeButton.onclick=close;
  for (const button of document.querySelectorAll('[data-chapter-download],[data-refine-chapter]')) button.onclick=()=>{
    local=button.hasAttribute('data-refine-chapter');
    el('downloadTitle').textContent=local?'เกลาภาษาไทยทั้งตอน':'ดาวน์โหลดทั้งตอน';
    modal.querySelector('header svg').toggleAttribute('hidden',local);
    modal.querySelector('.download-switch').hidden=local;
    el('reviewHelp').textContent=local?'ตรวจบทพูดก่อนบันทึก ระบบข้ามกล่องที่คุณแก้เองแล้ว':standardHelp;
    el('downloadPrivacy').textContent=local?'ตรวจในเครื่องโดยไม่ส่งภาพหรือบทพูดออกไป':privacy;
    el('clearReview').textContent=local?'ล้างที่เลือก':'ย้อนกลับ';
    stopAutoScroll();
    generation=state.readerGeneration;
    mode(false);
    el('downloadChapter').textContent=state.series.title+' · '+state.chapter.title;
    format.value='zip';
    aiFormat.value='bundle';
    format.onchange();
    count();
    el('personalFiles').hidden=local;
    modal.showModal();
    if (local) run(async active=>{
      if (busy()) throw Error('พักงานแปลก่อนตรวจบทพูด');
      if (!translated().length) throw Error('ยังไม่มีหน้าที่แปลเสร็จ');
      notice('กำลังตรวจบทสนทนา…');
      const options=await reviewOptions();
      if (!active()) return;
      const edits=conversationChanges(state.pages,options);
      notice();
      if (!edits.length) return notice('ไม่พบประโยคที่ระบบแนะนำให้แก้ในหน้าที่ตรวจ');
      showChanges(edits);
    });
  };
  el('saveOffline').onclick=()=>{
    close();
    saveOffline();
  };
  personal.onclick=()=>mode(false);
  review.onclick=()=>mode(true);
  el('clearReview').onclick=()=>{
    if (!local) return mode(true);
    const all=selected().length===changes.length;
    for (const box of list.querySelectorAll('input')) box.checked=!all;
    selection();
  };
  format.onchange=()=>{
    el('bookHint').textContent=hints[format.value];
    el('exportBook').textContent=format.value==='txt'?'ดาวน์โหลดบทพูด TXT':'ดาวน์โหลดภาพแปล · '+format.value.toUpperCase();
    notice();
  };
  aiFormat.onchange=()=>notice();

  function selected() {
    return [...list.querySelectorAll('input:checked')].map(input=>changes[Number(input.value)]);
  }
  function selection() {
    const n=selected().length;
    if (local) el('clearReview').textContent=n===changes.length?'ล้างที่เลือก':'เลือกทั้งหมด';
    apply.disabled=!n || Boolean(task);
    apply.textContent='บันทึกคำแก้ '+n+' กล่อง';
  }
  async function run(action,saving=false) {
    if (task || !current()) return;
    const controller=task=new AbortController();
    const active=()=>current() && !controller.signal.aborted;
    closeButton.disabled=saving;
    for (const control of controls) control.disabled=true;
    for (const box of list.querySelectorAll('input')) box.disabled=true;
    apply.disabled=true;
    count();
    notice();
    try {
      await action(active,controller.signal);
    } catch (error) {
      if (active()) notice(error.name==='QuotaExceededError'?'พื้นที่เก็บข้อมูลไม่พอ ยังไม่ได้บันทึกคำแก้':error.message,true);
    } finally {
      if (controller===task) {
        task=null;
        progress.hidden=true;
        closeButton.disabled=false;
        for (const control of controls) control.disabled=false;
        for (const box of list.querySelectorAll('input')) box.disabled=false;
        selection();
      }
    }
  }

  async function build(active,signal,kind) {
    const {chapter,series}=state;
    const text=kind==='txt', ai=kind==='bundle'||kind==='json';
    const ready=text?state.pages:translated();
    if (!ready.length) throw Error('ยังไม่มีหน้าแปลเสร็จ ลองกดแปลทั้งตอนก่อน');
    const partial=ready.length!==state.pages.length || (text && translated().length!==ready.length);
    if (partial && !confirm(text?'ยังแปลไม่ครบ ส่งออกบทพูดเท่าที่มีหรือไม่?':
      'ยังแปลไม่ครบ ดาวน์โหลดเฉพาะ '+ready.length+' หน้าที่เสร็จแล้วหรือไม่?')) return;
    const base=fileName(series.title)+' - '+fileName(chapter.title)+(partial?' - บางหน้า':'')+(ai?' - AI':'');
    const ext=kind==='bundle'?'zip':kind;
    let blob;
    if (text) {
      blob=new Blob(['\uFEFF',dialogueTranscript(ready)],{type:'text/plain;charset=utf-8'});
    } else {
      // Freeze the dialogue without copying image bytes or transient handles.
      const pages=ready.map(p=>({index:p.index,id:p.id,translated:true,ocrVersion:p.ocrVersion,engineUsed:p.engineUsed,
        bubbles:structuredClone(p.bubbles || []),watermarks:structuredClone(p.watermarks || [])}));
      const json=ai ? await createReviewFile(chapter,pages) : null;
      if (kind==='json') blob=new Blob([json],{type:'application/json'});
      else {
        progress.hidden=false;
        progress.max=pages.length;
        progress.value=0;
        const sources=new Map(ready.map(p=>[p.id,p]));
        blob=await exportBook(chapter,ext,(i,n)=>{
          if (!active()) return;
          progress.value=i-1;
          notice('กำลังสร้างภาพแปล '+i+' จาก '+n+' หน้า');
        },{
          pages,signal,font:el('readerFontSelect').value,imageFor:p=>ensurePageImage(sources.get(p.id)),
          folder:ai?'pages/':'',
          textFiles:ai?{'dialogue.json':json,'README.txt':reviewInstructions}:null
        });
      }
    }
    if (!active()) return;
    download(blob,base+'.'+ext);
    notice('เตรียมไฟล์ '+ext.toUpperCase()+' แล้ว · '+ready.length+' หน้า · '+Math.max(1,Math.round(blob.size/1024)).toLocaleString('th-TH')+' KB');
  }
  el('exportBook').onclick=()=>run((active,signal)=>build(active,signal,format.value));
  el('exportReview').onclick=()=>run((active,signal)=>build(active,signal,aiFormat.value));

  el('chooseReview').onclick=()=>{ file.value=''; file.click(); };
  file.onchange=()=>{
    const source=file.files[0];
    file.value='';
    if (!source) return;
    run(async active=>{
      const edits=await reviewChanges(source,state.chapter,state.pages);
      if (!active()) return;
      showChanges(edits);
    });
  };
  function showChanges(edits) {
    changes=edits;
    el('reviewFiles').hidden=true;
    preview.hidden=false;
    el('reviewTotal').textContent='พบคำแก้ '+edits.length+' กล่อง';
    list.replaceChildren();
    for (const [i,{line,revised,context}] of edits.entries()) {
      const label=document.createElement('label');
      const check=document.createElement('input');
      check.type='checkbox';
      check.checked=!line.manual;
      check.value=String(i);
      check.onchange=selection;
      const content=document.createElement('span');
      const prior=context ? [['small','ก่อนหน้า  '+context]] : [];
      for (const [tag,value] of [...prior,['small','หน้า '+line.page+(line.manual?' · เคยแก้เอง':'')+' · '+line.original],
        ['span','เดิม  '+line.thai],['strong','ใหม่  '+revised]]) {
        const part=document.createElement(tag);
        part.textContent=value;
        content.append(part);
      }
      label.append(check,content);
      list.append(label);
    }
    modal.scrollTop=0;
  }
  apply.onclick=()=>run(async active=>{
    const edits=selected();
    if (!edits.length) return;
    if (busy()) throw Error('รอให้งานแปลหยุดก่อนบันทึกคำแก้');
    const saved=await saveReview(state.chapter,edits,()=>active() && !busy());
    if (!active()) return;
    if (local) reset(); else mode(true);
    notice('บันทึกแล้ว '+edits.length+' กล่องใน '+saved.length+' หน้า ย้อนกลับได้ในประวัติการแก้ไข');
    await onSaved(saved);
  },true);
  return close;
}
