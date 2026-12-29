// Fixed probes for dialogue_challenge.txt. A pass requires every checkpoint.
// These measure explicit details and common mistranslations, not overall fluency.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const criteria = {
 natural:['ไม่ใช่เรื่องของผู้ฟัง ไม่ใช่ธุรกิจ', /ไม่เกี่ยว|ไม่ใช่เรื่อง|ไม่ใช่หน้าที่|ไม่ต้องยุ่ง|อย่ายุ่ง|ไม่ใช่กงการ|ไม่ใช่ธุระ|อย่าเสือก/, /^(?!.*ธุรกิจ)/],
 shonen:['ห้ามยอมแพ้ในตอนนี้', /อย่า|ห้าม|ไม่ต้อง|ไม่ควร/, /ยอมแพ้|ถอดใจ|ท้อ|ถอย/, /เพิ่ง|ตอนนี้|ยัง|เร็ว/],
 fantasy:['พลังเวทหมด', /มานา|มาน่า|พลังเวท|พลังวิเศษ|เวทมนตร์|พลังเวทย์/, /หมด|ไม่มี|ไม่เหลือ|ขาด|เกลี้ยง/],
 wuxia:['ศิษย์ขอให้อาจารย์ยกโทษให้', /อาจารย์|ซือฟู่|ซือฝุ/, /ศิษย์|ลูกศิษย์/, /อภัย|ยกโทษ|เมตตา/],
 xianxia:['ขาดของ 8 ชิ้นและระบุหินหรือศิลา', /ขาด|ไม่พอ|ต้องการอีก|ยังเหลืออีก|ต้องหาอีก/, /หิน|ศิลา|ผลึก/, /8|แปด/],
 isekai:['ถามว่ากลับโลกเดิมได้ไหม', /กลับ/, /โลก/, /ไหม|หรือ|ได้มั้ย|ได้หรือ|หรือเปล่า|\?|？/],
 game:['รางวัล 75 XP และเหรียญทอง 3 เหรียญ', /รางวัล/, /75\s*XP/i, /เหรียญทอง|ทองคำ/, /3|สาม/],
 hunter:['หัวหน้ากิลด์หายตัวไป', /หัวหน้า|ผู้นำ|ประธาน|มาสเตอร์|เจ้ากิลด์/, /กิลด์|กิลด/, /หาย|สูญ/],
 court:['เรียกกษัตริย์และขอให้คิดใหม่', /ฝ่าบาท|พระองค์|ใต้ฝ่าละออง|ใต้ฝ่าพระบาท/, /คิด|พิจารณา|ไตร่ตรอง|ทบทวน|เปลี่ยนพระทัย/],
 school:['เรียกครูและบอกว่ามีคำถาม', /ครู|อาจารย์/, /ถาม|สงสัย/],
 shojo:['รักตั้งแต่แรกเห็น', /รัก|ตกหลุม|ชอบ/, /แรก|เห็นปุ๊บ|ทันทีที่/],
 drama:['ทนต่อไปไม่ไหวและคงจังหวะเว้นเสียง', /ทน|รับไม่|ไม่ไหว|รับมือ/, /ไม่|มิ|เกิน/, /…|\.{3}/],
 comedy:['เข้าใจว่าเป็นการล้อเล่น', /ล้อ|แกล้ง|มุก|มุข|ตลก|ขำ|พูดเล่น|เล่นมุก/],
 seinen:['แก้แค้นแล้วคนตายก็ไม่กลับมา', /แก้แค้น|ล้างแค้น|พยาบาท/, /ไม่|มิ|ไร้/, /คืน|กลับ|ฟื้น/],
 horror:['ห้ามหันกลับไปและคงจังหวะเว้นเสียง', /อย่า|ห้าม|ไม่ต้อง|จงอย่า/, /หัน|เหลียว|มอง|หวน/, /…|\.{3}/],
 mystery:['กุญแจ 2 ดอกเป็นเพียงข้อสันนิษฐาน', /อาจ|บางที|เป็นไปได้|คง|น่าจะ|หรือเปล่า/, /กุญแจ/, /2|สอง/],
 scifi:['แบตเตอรี่เหลือ 15%', /แบต|ประจุ/, /15\s*%/, /เหลือ|อีกเพียง/],
 daily:['ไม่จำเป็นต้องรีบ', /ไม่ต้อง|ไม่จำเป็น|อย่า|ค่อย\s*ๆ|ช้า\s*ๆ|ตามสบาย|ใช้เวลาได้/, /รีบ|ร้อน|ค่อย|ช้า|สบาย|ใช้เวลา/],
 historical:['ปิดประตูก่อนตะวันตกดิน', /ปิด/, /ประตู/, /ก่อน/, /อาทิตย์ตก|ตะวัน|พลบค่ำ|ค่ำ|อัสดง/],
 regression:['ชาตินี้จะไม่ยอมแพ้', /ชาตินี้|ภพนี้|ชีวิตนี้/, /ไม่|มิ|ไม่มีวัน/, /ยอมแพ้|ถอดใจ|ล้มเลิก/],
 villainess:['รัชทายาทถอนหมั้น', /รัชทายาท|มกุฎราชกุมาร|องค์ชายรัชทายาท|รัชกุมาร/, /หมั้น/, /ถอน|ยกเลิก|ยุติ|ล้มเลิก/],
 sports:['ตามหลัง 1 คะแนน', /ตาม|แพ้|เป็นรอง|ด้อย|น้อยกว่า|ขาด/, /1|หนึ่ง/, /คะแนน|แต้ม|จุด/],
 office:['เลื่อนประชุมไปพรุ่งนี้', /เลื่อน|ย้าย/, /ประชุม|นัด/, /พรุ่งนี้|วันพรุ่ง/],
 cooking:['เติมเกลือปริมาณเล็กน้อย', /เกลือ/, /ใส่|เติม|เพิ่ม|โรย/, /หยิบ|นิด|เล็กน้อย|หน่อย|ปลาย|จิ๊ด/],
 military:['รอคำสั่ง ไม่ใช่คำสั่งซื้อ', /รอ|คอย|เตรียมพร้อม|สแตนด์บาย/, /คำสั่ง|รับสั่ง|สั่งการ/, /^(?!.*(?:ซื้อ|ออเดอร์|สั่งสินค้า))/],
 medical:['ไข้ยังไม่ลด', /ไข้|อุณหภูมิ|ตัวร้อน/, /ยัง/, /ไม่/, /ลง|ลด|หาย|ดีขึ้น/],
 bl:['ห้ามโกหกหรือหลอกผู้พูด', /อย่า|ห้าม|ไม่ต้อง|เลิก/, /โกหก|หลอก|พูดปด|พูดเท็จ/],
 gl:['คิดถึงหรืออยากพบ', /คิดถึง|อยากเจอ|อยากพบ|อยากเห็นหน้า|โหยหา/],
 polite:['ขอให้พูดช้าลงในรูปคำถาม', /พูด|กล่าว|คุย/, /ช้า|ค่อย\s*ๆ/, /ไหม|หรือ|มั้ย|ได้หรือ|\?|？/],
 adult_18:['สั่งให้หยุดและย้ำว่าปฏิเสธแล้ว', /หยุด|พอ|เลิก/, /พูด|บอก|ปฏิเสธ/, /ไม่|ปฏิเสธ/]
};
const [base,fixture,split='all']=process.argv.slice(2);
assert.ok(['dev','test','all'].includes(split));
const {polishThaiDialogue,LANG_PRESETS,TONE_PRESETS}=await import(pathToFileURL(resolve(base,'js/slang.js')));
const [header,...rows]=readFileSync(new URL('dialogue_challenge.txt',import.meta.url),'utf8').trim().split(/\r?\n/).map(row=>row.split('|'));
const raw=JSON.parse(readFileSync(fixture,'utf8'));
assert.deepEqual(rows.map(r=>r[0]).sort(),Object.keys(TONE_PRESETS).sort());
assert.deepEqual(Object.keys(criteria).sort(),Object.keys(TONE_PRESETS).sort());
assert.deepEqual(header.slice(1).sort(),Object.keys(LANG_PRESETS).filter(l=>l!=='auto').sort());
for(const [i,lang] of header.slice(1).entries()){
  const group=['kr','en','fr'].includes(lang)?'dev':'test';
  if(split!=='all' && split!==group) continue;
  assert.equal(raw[lang].length,rows.length);
  rows.forEach(([tone,...sources],index)=>{
    const original=sources[i], input=raw[lang][index];
    const thai=polishThaiDialogue(input,tone,false,'auto',original);
    const [label,...checks]=criteria[tone];
    const pass=checks.every(check=>check.test(thai)) && !/[가-힣ぁ-ヿ一-龯А-я]/u.test(thai);
    console.log(JSON.stringify({lang,tone,group,original,input,thai,label,pass}));
  });
}
