---
title: MangaThaiAI Studio
emoji: ⚡
colorFrom: indigo
colorTo: blue
sdk: docker
app_port: 7860
pinned: false
---

# 🎨 Hanru & MangaThaiAI-Studio (ไร้โฮส 24 ชม. บน iPhone / Android / PC)

## Hanru เว็บแอป v8.11

เปิดแอปจาก GitHub Pages หรือรัน `python3 -m http.server 4189 --bind 127.0.0.1 --directory web_app` แล้วเข้า [localhost](http://127.0.0.1:4189/) ใช้ HTTPS หรือ localhost เพื่อให้ Service Worker, IndexedDB และการสร้างรหัสหนังสือทำงานครบ

### คลังและการย้ายเครื่อง

- **คลัง → นำเข้าหนังสือ** เลือกรูปหลายภาพหรือหนังสือ CBZ, ZIP หรือ PDF ทีละเล่ม แอปเรียงภาพตามชื่อไฟล์แบบตัวเลข จำกัด 500 หน้าและ 192 MB ต่อการนำเข้า รองรับ ZIP ที่บรรจุรูป JPEG, PNG, WebP และ AVIF ตัวอ่าน PDF แปลงหน้าเป็นภาพ ฟอนต์บางชุดอาจแสดงไม่ครบ ไฟล์มีรหัสผ่านไม่รองรับ
- **คลัง → ⋯** ตั้งหมวดหมู่ เพิ่มเป็นเรื่องโปรด ดูขนาดภาพที่บันทึกไว้ เพิ่มไฟล์ตอนใหม่ และเลือกหลายตอนเพื่อแปลเรียงตามเวลาเพิ่ม เปิดหน้าตัวอ่านไว้ระหว่างแปล เมื่อเจอหน้าที่แปลไม่ได้ ระบบจะทำหน้าถัดไปก่อน แล้วลองซ้ำเฉพาะหน้าที่ผิดพลาดชั่วคราวอีกไม่เกิน 2 รอบก่อนเว้นระยะ หากเลือกหลายตอน ระบบจะไปตอนถัดไปและเก็บหน้าที่ค้างไว้ให้กลับมาตรวจในสถานะตอน
- **ตรวจตอนใหม่** ตรวจจากลิงก์ตอนที่เพิ่มล่าสุดของแต่ละเรื่องโปรด ใช้ได้เมื่อเว็บต้นทางมีลิงก์ไปตอนถัดไป เลือกแจ้งในแอปเมื่อเปิดเพื่อให้ตรวจอัตโนมัติเมื่อออนไลน์และปิดโหมดประหยัด การตรวจส่งลิงก์ไปยังบริการดึงหน้าเว็บ
- **สำรองคลัง** ดาวน์โหลดไฟล์ `.hanru` เก็บคำแปลที่แก้ไขได้ คลังคำ ข้อมูลเรื่อง ตำแหน่งอ่าน และภาพที่เก็บใน IndexedDB ก่อนย้ายเครื่องให้เปิดสถานะตอนแล้วเก็บภาพให้ครบ สำรองทีละชั้นหนังสือ แอปละเว้นแคช คิว คีย์ API และการตั้งค่าบนอุปกรณ์ เก็บไฟล์สำรองไว้เป็นส่วนตัวเพราะไฟล์ไม่มีการเข้ารหัส
- **กู้คืน** ใช้ไฟล์ที่คุณสำรองเองบนเครื่องใหม่ แอปเพิ่มทั้งชุดในธุรกรรมเดียว ข้ามตอนที่มีอยู่แล้วเพื่อป้องกันการเขียนทับ
- **ซิงก์ตำแหน่งอ่าน** สำหรับคลังที่กู้จากไฟล์เดียวกัน กรอก URL ไฟล์ JSON ส่วนตัวบน HTTPS แล้วกดซิงก์ทีละเครื่อง ใช้ข้อมูลที่มีเวลาอ่านใหม่กว่าของแต่ละตอน เซิร์ฟเวอร์ต้องอนุญาต CORS จาก origin ของแอป รองรับ GET, PUT, OPTIONS, Content-Type และ If-Match / If-None-Match กรณีไฟล์ยังไม่มีให้ตอบ 404 แอปไม่ส่งคุกกี้และไม่เก็บ URL นี้ ควรใช้ปลายทางส่วนตัวที่จำกัดสิทธิ์เฉพาะไฟล์ เช่น URL ที่มีลายเซ็น อย่าใช้ไฟล์สาธารณะ
- **ส่งออกตอน** แตะแถบสถานะในตัวอ่าน เลือก CBZ, ZIP หรือ PDF แล้วกดส่งออก ภาพที่มีคำแปลจะรวมข้อความลงในภาพ JPEG บันทึก PNG แยกหน้าได้ในตัวแก้ไข

### การแปลและการตรวจงาน

- เลือกต้นฉบับได้ 11 ภาษา ได้แก่ ญี่ปุ่น เกาหลี จีน อังกฤษ รัสเซีย สเปน โปรตุเกส อินโดนีเซีย เวียดนาม ฝรั่งเศส และเยอรมัน ถ้าชื่อเรื่องหรือลิงก์บอกภาษาไม่ชัด ให้เลือกภาษาด้วยตนเอง
- ในตัวแก้ไข เปิด **ประเภทข้อความและน้ำเสียงตัวละคร** เพื่อระบุคู่สนทนา อารมณ์ และคำติดปาก แตะคำแนะนำเพื่อเลือกเสียงหรือสำนวนที่เหมาะกับภาพ คำเตือนจำนวน สรรพนาม และความหมายใช้กฎประมาณการ ควรตรวจต้นฉบับก่อนรับคำแนะนำ
- Gemini ใช้ภาพประกอบการตีความอารมณ์และเสียง ส่วนโหมด OCR ส่งเฉพาะข้อความและบริบทให้ตัวแปล การระบุเพศตัวเอกเป็นข้อมูลประกอบเฉพาะตัวเอก


- Hanru Auto ใช้ PaddleOCR หรือ Tesseract บนเครื่อง ต้องใช้อินเทอร์เน็ตเพื่อโหลดโมเดลครั้งแรกและส่งข้อความแปลผ่าน Worker หรือ Google Translate ส่วน Gemini ใช้คีย์ของผู้ใช้และส่งภาพให้ Google อ่านตอนที่บันทึกภาพและคำแปลครบแล้วได้ออฟไลน์
- ที่ **⋯ → ตั้งค่าเรื่องและความจำตัวละคร** ใส่ชื่อ อายุ ความสัมพันธ์ สรรพนาม บุคลิก และสรุปเรื่องที่ต้องการใช้ทุกตอน ระบบส่งข้อมูลนี้พร้อมบทพูดก่อนหน้าสูงสุด 8 รายการให้ AI ใช้เป็นบริบท ควรอัปเดต Worker จาก `cloudflare_worker/worker.js` เพื่อรองรับช่อง memory ตัวแปลสำรอง Google Translate ไม่ใช้บริบทนี้
- ตัวเลือก **จำบทพูดที่แก้ไข** ในการตั้งค่าขั้นสูงเก็บคู่คำแก้ไขล่าสุดสูงสุด 100 รายการต่อเรื่อง ใช้คำแก้ซ้ำเฉพาะบทพูดที่รู้ผู้พูดและผู้ฟังตรงกัน รวมถึงอารมณ์ ประเภท น้ำเสียง และแนวแปลที่ตรงกัน ส่งคำแก้ล่าสุดเป็นตัวอย่างให้ AI เมื่อเปิดใช้ ปิดได้โดยยังเก็บประวัติ หรือล้างเฉพาะเรื่องได้จากหน้าตั้งค่าเรื่อง
- เมื่อกด **แปลทั้งหน้า** ในเบราว์เซอร์ ระบบจะลองซ้ำหนึ่งครั้งเมื่อเกิดข้อผิดพลาดชั่วคราวหรือเมื่อ Hanru Auto ยังแปลไม่ครบทุกกล่อง แถบสถานะจะแสดงเลขรูปที่ยังค้าง กด **📖 โหมดอ่าน** เพื่อแปลต่อหรือตรวจหน้าที่ไม่มีข้อความ รูปที่ยังรอตรวจจะไม่ถูกนับว่าแปลครบ
- เมื่อตรวจซ้ำ ระบบจะเพิ่มกล่องที่ตัวอ่านสำรองพบหากมั่นใจอย่างน้อย 85% และตำแหน่งไม่ทับกล่องเดิมหรือลายน้ำ สำหรับตอนเก่าที่มีคำแปลบางส่วนอยู่แล้ว ให้กด **แปลหน้านี้ใหม่** เฉพาะหน้าที่พบข้อความตกหล่น
- ระบบตรวจซ้ำด้วย OCR อีกตัวเมื่อไม่พบข้อความหรือความมั่นใจต่ำกว่า 72% การเทียบคะแนนเป็นการประมาณจาก OCR แต่ละระบบ ตัวเลขนี้ไม่ได้บอกความถูกต้องของคำแปล เมื่อยังไม่พบข้อความให้ตรวจหน้าจริง แล้วกดยืนยันว่าไม่มีบทพูดในสถานะตอน หรือแปลเฉพาะจุดในตัวแก้ไข
- เมื่อแปลทั้งตอนหรือทั้งหน้าในเบราว์เซอร์ Hanru Auto จะใช้ PaddleOCR อ่านล่วงหน้าทีละ 1 ภาพระหว่างรอคำแปล หน้าที่มีบทพูดหลายชุดส่งไปยัง Worker พร้อมกันได้สูงสุด 2 ชุด ระบบจัดผลกลับตามตำแหน่งเดิม โหมดประหยัดจะส่งทีละชุดและปิดการอ่านล่วงหน้า
- เปิด **แปลล่วงหน้า** เพื่อเตรียม 3–5 หน้าตามอุปกรณ์ โหมดประหยัดจำกัดเหลือ 1 หน้า ลดการโหลดภาพล่วงหน้า และตรวจ OCR ซ้ำเฉพาะหน้าที่ไม่พบข้อความ
- ตัวแก้ไขรองรับย้อนกลับและทำซ้ำ มีคำเตือนก่อนบันทึกเมื่อข้อความอาจล้นหรือกรอบซ้อนกัน ปุ่มตรวจคำแปลด้วย Gemini ส่งบทพูดและบริบทให้ Gemini หลังยืนยัน ใช้โควต้า API และให้เลือกยอมรับทีละคำแนะนำ
- แตะแถบสถานะเพื่อเทียบต้นฉบับกับฉบับแปลหรืออ่านออกเสียง แตะอ่านออกเสียงซ้ำเพื่อหยุด เสียงขึ้นกับการสนับสนุนภาษาไทยของระบบปฏิบัติการ

### การตรวจสอบก่อนเผยแพร่

รัน `node scripts/test_translation_speed.mjs` สำหรับการทดสอบแบบจำลองภาษาและตรรกะ OCR เปิดเซิร์ฟเวอร์ทดสอบบนพอร์ต 4189 ตามคำสั่งด้านบน แล้วรัน `node scripts/test_reader_reliability.cjs` และ `node scripts/test_studio.cjs` ด้วย Playwright และ Chromium สำหรับการอัปเกรดกำหนด `PREVIOUS_WEB_APP` เป็นโฟลเดอร์เว็บรุ่นก่อน แล้วรัน `node scripts/test_mobile_upgrade.cjs` GitHub Actions ตรวจการอัปเกรดด้วย Chromium และ WebKit หากยังไม่มีรุ่นที่เคยเผยแพร่จะใช้โค้ดปัจจุบันเป็นฐาน ตั้งค่า repository variable `MANGATHAI_WORKER_URL` เมื่อต้องการประเมินคุณภาพการแปลจริง 11 ภาษาบน Worker ก่อนเผยแพร่ การประเมินจริงใช้โควต้าและกำหนดเกณฑ์ validation รวมไว้ที่ 95%

### 🚀 วิธีเปิดใช้งานฟรี 24 ชม. (GitHub Pages)
1. ในหน้า GitHub Repository ไปที่ **Settings → Pages → Build and deployment → Source: GitHub Actions**
2. ทุกครั้งที่ Push โค้ดขึ้น `main` เวิร์กโฟลว์ `.github/workflows/deploy_pages.yml` จะเผยแพร่แอพขึ้น `https://<username>.github.io/MangaThaiAI-Studio/` อัตโนมัติ (ฟรี 24 ชม. ไม่หลับ!)
3. **ติดตั้งเป็นแอพบนมือถือ**:
   - **iPhone / iPad**: เปิดใน Safari → แตะแชร์ → **เพิ่มไปยังหน้าจอโฮม (Add to Home Screen)**
   - **Android**: เปิดใน Chrome → **ติดตั้งแอป** หรือรันเวิร์กโฟลว์ **Actions → Build Android APK (Hanru)** เพื่อดาวน์โหลดไฟล์ `.apk` มาติดตั้งโดยตรง
4. **(เสริม) ดึงลิงก์เว็บมังงะข้ามโดเมน 24 ชม. ฟรี**: ดีพลอย `cloudflare_worker/worker.js` ขึ้น Cloudflare Workers (ฟรี 100,000 ครั้ง/วัน) ด้วยคำสั่ง `npm run worker:deploy` แล้วนำ URL ไปวางในหน้า **ตั้งค่า** ของแอพ

---

# 🎨 MangaThaiAI-Studio 2.0 (Legacy Python Server Mode)

ระบบแปลมังงะภาษาญี่ปุ่นเป็นภาษาไทยอัตโนมัติด้วย AI พร้อมการลบข้อความในบอลลูน (Inpainting) และการจัดเรียงตัวอักษรภาษาไทย (Typesetting)
ออกแบบสถาปัตยกรรมแบบ **Distributed Multi-Machine (LAN Orchestration)** เพื่อรองรับการทำงานร่วมกันระหว่างโน้ตบุ๊กและคอมพิวเตอร์ประมวลผลสูง (Gaming PC)

---

## 🏗 สถาปัตยกรรมระบบ (System Architecture)

```
+-------------------------------------------------------------+
|               Laptop (Control Center)                      |
|               IP: 192.168.1.104                            |
|  - Web UI Dashboard (FastAPI / HTML5)                       |
|  - Task Queue & LAN Orchestrator                            |
|  - Storage Manager (D:\code\MangaThaiAI-Studio)             |
|  - Thai Typesetting & Word Segmentation (PyThaiNLP)        |
+-------------------------------------------------------------+
                              |
                     LAN Wi-Fi / Ethernet
                    (HTTP REST / WebSocket)
                              |
                              v
+-------------------------------------------------------------+
|               Gaming PC (Remote AI Worker)                 |
|               IP: 192.168.1.x : 8888                       |
|  - Text Detection (YOLOv8-manga / CRAFT)                   |
|  - Japanese Manga OCR (Manga-OCR)                           |
|  - Balloon Inpainting / Clean Plate (LaMa)                 |
|  - Thai Translation Engine (LLM - Qwen2.5 / Typhoon)        |
|  - Accelerated by NVIDIA CUDA VRAM                         |
+-------------------------------------------------------------+
```

---

## 🚀 ขั้นตอนการติดตั้งและการใช้งาน (Setup & Usage)

### 1. บน Laptop (Control Center)
1. ติดตั้ง Dependencies สำหรับ Control Center (แบบเบา ไม่เปลือง VRAM):
   ```powershell
   cd D:\code\MangaThaiAI-Studio
   .\.venv\Scripts\pip install -r requirements-control-center.txt
   ```
2. รันระบบ Web Dashboard:
   ```powershell
   .\.venv\Scripts\python -m control_center.app
   ```
   เปิดเบราว์เซอร์เข้าที่: `http://localhost:8000`

---

### 2. บน Gaming PC (Remote Worker)
1. **ขั้นตอน Audit Hardware (รันครั้งแรก):**
   คัดลอกไฟล์ `scripts/audit_gaming_pc.ps1` ไปรันบน PowerShell ของ Gaming PC:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\audit_gaming_pc.ps1
   ```
   *นำ IP Address และขนาด VRAM ที่ได้มาบันทึกลงใน `configs/config.yaml` ของเครื่อง Laptop*

2. **ติดตั้ง Dependencies สำหรับ Worker:**
   ```powershell
   pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
   pip install -r requirements-worker.txt
   ```

3. **เริ่มรัน Worker Service:**
   ```powershell
   python -m remote_worker.worker_service
   ```
   Worker จะเปิดรับคำสั่งผ่านพอร์ต `8888` ในวง LAN ทันที

---

## 📁 โครงสร้างโปรเจกต์ (Directory Structure)

```
MangaThaiAI-Studio/
├── configs/
│   └── config.yaml                 # การตั้งค่าระบบ Network และโมเดล
├── control_center/
│   ├── app.py                      # FastAPI Web Dashboard & Gateway
│   ├── orchestrator.py             # ตัวควบคุมงานและยิงคำสั่งผ่าน LAN
│   └── typesetting/
│       └── renderer.py             # เครื่องมือจัดวางตัวอักษรภาษาไทยลงในบอลลูน
├── remote_worker/
│   ├── worker_service.py           # FastAPI Worker สำหรับรันบน Gaming PC
│   └── modules/                    # โมดูล AI (OCR, Inpainting, Translation)
├── scripts/
│   ├── audit_gaming_pc.ps1         # สคริปต์ตรวจฮาร์ดแวร์ Gaming PC (PowerShell)
│   └── audit_gaming_pc.py          # สคริปต์ตรวจฮาร์ดแวร์ Gaming PC (Python)
├── data/
│   ├── inputs/                     # ไฟล์ภาพมังงะต้นฉบับ
│   ├── outputs/                    # ไฟล์ภาพมังงะที่แปลและ Typeset แล้ว
│   └── cache/                      # แคชสำหรับประมวลผลชั่วคราว
├── requirements-control-center.txt # Dependencies สำหรับโน้ตบุ๊ก
├── requirements-worker.txt         # Dependencies สำหรับ Gaming PC
└── README.md
```

---

## 🔒 นโยบายความปลอดภัยของระบบ
- **Drive Isolation:** โปรเจกต์ทั้งหมดถูกกักให้อยู่ใน `D:\code\MangaThaiAI-Studio` เท่านั้น ไม่แตะต้องโฟลเดอร์ BME หรือไฟล์ส่วนตัวอื่นๆ ในเครื่อง
- **Cache Redirection:** ตั้งค่าแคชโมเดลขนาดใหญ่ลง Drive D (`D:\hf_cache` และ `D:\torch_cache`) เพื่อป้องกัน Drive C เต็ม
- **Read-Only / No unauthorized network:** ไม่มีการเชื่อมต่อข้ามเครื่องอัตโนมัติหากผู้ใช้ยังไม่ได้เปิดและระบุ IP ของ Gaming PC

## ☁️ Cloudflare Worker (ฟรี) — OCR บนคลาวด์ ไม่ใช้ RAM มือถือ
1. สมัคร https://dash.cloudflare.com (ฟรี ไม่ต้องใช้บัตร)
2. `cd cloudflare_worker && npx wrangler login && npx wrangler deploy`
3. ครั้งแรกเรียกยอมรับสัญญาโมเดล: `curl -X POST <worker-url>/ocr -H 'Content-Type: application/json' -d '{"prompt":"agree","image":"/9j/4AAQSkZJRg=="}'`
4. ในแอป ตั้งค่า > Cloudflare Worker URL วางลิงก์ Worker

## 🆓 แปลบนคลาวด์ฟรี (GitHub Actions) — ไม่ใช้เครื่องมือถือ ไม่ต้องผูกบัตร
1. GitHub > Settings > Developer settings > Fine-grained tokens > Generate
2. Repository access: เลือกเฉพาะรีโปนี้ / Permissions: **Actions = Read and write**, **Contents = Read**
3. ในแอป ตั้งค่า > GitHub Token วางโทเคน
4. เปิดตอนในโหมดอ่าน แล้วกด **☁️ แปลบนคลาวด์ฟรี** (รอ ~2-5 นาทีต่อตอน)

## 🚀 Hugging Face Space (ฟรี) — เซิร์ฟเวอร์ OCR แม่น (EasyOCR) + แปลไทย
1. สมัคร https://huggingface.co (ฟรี) > New Space > SDK: **Docker** > Blank > CPU basic (ฟรี)
2. อัปโหลดไฟล์ทั้งหมดในโฟลเดอร์ `hf_space/` (Dockerfile, app.py, requirements.txt, README.md) ไปที่ Space แล้วรอ build (~10-20 นาทีครั้งแรก)
3. คัดลอก URL ของ Space (`https://<user>-<space>.hf.space`) วางในแอป ตั้งค่า > Space URL
