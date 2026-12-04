---
title: MangaThaiAI Studio
emoji: ⚡
colorFrom: indigo
colorTo: blue
sdk: docker
app_port: 7860
pinned: false
---

# 🎨 MangaThai X 3.0 & MangaThaiAI-Studio (ไร้โฮส 24 ชม. บน iPhone / Android / PC)

## ✨ ใหม่! โหมดไร้โฮส 24 ชม. (`web_app/` — สไตล์ MangaX)

ไม่ต้องเปิดคอม ไม่ต้องพึ่ง Render และเซิร์ฟเวอร์ไม่หลับ ทำงานบนมือถือได้ตลอด 24 ชม. พร้อมฟีเจอร์ครบแบบ MangaX:
- **หน้าแรก & คลังออฟไลน์ (IndexedDB)**: แสดงปกเรื่องที่อ่านล่าสุด, ชั้นหนังสือออฟไลน์, จำหน้าที่อ่านค้างไว้, นำเข้ารูปภาพ / `.cbz` / `.zip` และส่งออกเป็น `.cbz` หรือ PNG
- **สลับเอนจินแปลภาษาได้ 2 แบบในแอพ**:
  1. **⚡ Gemini AI (BYOK ฟรี)**: ใส่ API Key ฟรีจาก Google AI Studio ในหน้าตั้งค่า → แปลและวางบับเบิลเนียนระดับ MangaX พร้อมตัดสไลซ์เว็บตูนยาวอัตโนมัติ
  2. **📱 OCR ออฟไลน์บนเครื่อง (Tesseract.js)**: สแกนและแปลบนเครื่องโดยไม่ต้องใช้ API Key
- **แก้บับเบิลละเอียด**: ลากย้าย/ย่อขยายบับเบิล, เปลี่ยนทรงบับเบิล (วงรี/มุมมน/เหลี่ยม/โปร่งใส), เลือกฟอนต์ไทย 5 แบบ (`Mali`, `Kanit`, `Chakra Petch`, `Sriracha`, `Itim`), **ลากกรอบแปลใหม่เฉพาะจุด**, และ **คลังคำแปล (Glossary)** แยกตามเรื่อง
- **โหมดอ่านครบ**: เว็บตูน (เลื่อนยาว), มังงะทีละหน้า (ขวา→ซ้าย / ซ้าย→ขวา), ปรับความสว่าง + โทนอุ่น, สลับดูต้นฉบับ/แปลไทยทันที

### 🚀 วิธีเปิดใช้งานฟรี 24 ชม. (GitHub Pages)
1. ในหน้า GitHub Repository ไปที่ **Settings → Pages → Build and deployment → Source: GitHub Actions**
2. ทุกครั้งที่ Push โค้ดขึ้น `main` เวิร์กโฟลว์ `.github/workflows/deploy_pages.yml` จะเผยแพร่แอพขึ้น `https://<username>.github.io/MangaThaiAI-Studio/` อัตโนมัติ (ฟรี 24 ชม. ไม่หลับ!)
3. **ติดตั้งเป็นแอพบนมือถือ**:
   - **iPhone / iPad**: เปิดใน Safari → แตะแชร์ → **เพิ่มไปยังหน้าจอโฮม (Add to Home Screen)**
   - **Android**: เปิดใน Chrome → **ติดตั้งแอป** หรือรันเวิร์กโฟลว์ **Actions → Build Android APK (MangaThai X)** เพื่อดาวน์โหลดไฟล์ `.apk` มาติดตั้งโดยตรง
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
