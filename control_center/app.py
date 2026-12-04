"""
MangaThaiAI-Studio: Interactive Control Center Web Studio & Real-Time Web Reader
Features:
- Live Progress HUD with Stopwatch, Page-by-Page Progress & Dynamic ETA
- High-Speed Sliced OCR & Batch Translation Engine
- Authentic Manga Typography & Adaptive Backdrops (Mali Comic, Kanit Shonen, Chakra Petch Gaming)
- High-Performance Disk & Memory Caching for Instant Page Reloads
- Glassmorphism Webtoon Reader with Fullscreen Mode & Floating Controls
- 3-Worker Parallel Background Streaming
"""

import base64
import hashlib
import io
import json
import logging
import os
import shutil
import tempfile
import time
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional
import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from PIL import Image

from control_center.cloud_docs import CloudDocumentManager
from control_center.orchestrator import MangaOrchestrator
from control_center.pipeline.pipeline import ZeroTrainingMangaPipeline
from control_center.pipeline.translator import manga_translator, MangaTone
from control_center.web_reader.crawler import WebMangaCrawler

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("ControlCenterApp")

app = FastAPI(title="MangaThaiAI-Studio Control Center", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

BASE_DIR = Path(os.environ.get("PROJECT_ROOT", Path(__file__).resolve().parent.parent))
INPUT_DIR = BASE_DIR / "data/inputs"
OUTPUT_DIR = BASE_DIR / "data/outputs"
CACHE_DIR = OUTPUT_DIR / "cache"
CLOUD_DOCS_DIR = BASE_DIR / "data/cloud_docs"
STATIC_DIR = BASE_DIR / "control_center/static"

INPUT_DIR.mkdir(parents=True, exist_ok=True)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
CACHE_DIR.mkdir(parents=True, exist_ok=True)
CLOUD_DOCS_DIR.mkdir(parents=True, exist_ok=True)
STATIC_DIR.mkdir(parents=True, exist_ok=True)

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

pipeline = ZeroTrainingMangaPipeline()
orchestrator = MangaOrchestrator()
crawler = WebMangaCrawler()
cloud_docs = CloudDocumentManager(CLOUD_DOCS_DIR)

# Pre-warm Korean OCR engine to eliminate cold-start delay
try:
    pipeline.get_ocr_engine("kr")
    logger.info("Korean OCR engine pre-warmed successfully.")
except Exception as e:
    logger.warning(f"Could not pre-warm Korean OCR engine: {e}")


def pil_to_base64(img: Image.Image, format: str = "JPEG", quality: int = 85) -> str:
    buffered = io.BytesIO()
    if format.upper() == "JPEG":
        if img.mode != "RGB":
            img = img.convert("RGB")
        img.save(buffered, format="JPEG", quality=quality, optimize=True)
    else:
        img.save(buffered, format="PNG")
    return base64.b64encode(buffered.getvalue()).decode("utf-8")


def bgr_to_base64(img_bgr, format: str = "JPEG", quality: int = 85) -> str:
    if img_bgr is None:
        return ""
    rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
    pil_img = Image.fromarray(rgb)
    b64 = pil_to_base64(pil_img, format=format, quality=quality)
    del rgb
    del pil_img
    return b64


@app.get("/", response_class=HTMLResponse)
@app.get("/doc/{doc_id}", response_class=HTMLResponse)
async def dashboard(doc_id: Optional[str] = None):
    html_file = Path(__file__).resolve().parent / "static" / "index.html"
    if html_file.exists():
        return HTMLResponse(content=html_file.read_text(encoding="utf-8"))
    return HTMLResponse(content="<h1>MangaThai AI Online</h1>")


class FetchWebpageRequest(BaseModel):
    url: str


class ExtractHtmlRequest(BaseModel):
    html: str
    url: Optional[str] = "https://newxtoon5.com/"


@app.post("/api/fetch-webpage-manga")
async def fetch_webpage_manga(req: FetchWebpageRequest):
    return await crawler.extract_manga_images_from_url(req.url)


@app.post("/api/extract-manga-from-html")
async def extract_manga_from_html_endpoint(req: ExtractHtmlRequest):
    return crawler.extract_manga_images_from_html(req.html, req.url)


@app.get("/manifest.json")
async def pwa_manifest():
    """PWA Web App Manifest for iPhone/iPad Add to Home Screen."""
    manifest_path = STATIC_DIR / "manifest.json"
    if manifest_path.exists():
        return FileResponse(str(manifest_path), media_type="application/manifest+json")
    return JSONResponse({"name": "MangaThaiAI Studio", "short_name": "มังงะไทย",
                         "start_url": "/", "display": "standalone", "theme_color": "#6366f1"})


@app.get("/health")
async def health_check():
    """Health check endpoint for uptime monitoring."""
    return {"status": "online", "version": "2.0.0", "service": "MangaThaiAI-Studio"}


class TranslateImageUrlRequest(BaseModel):
    image_url: str
    referer: Optional[str] = None
    tone: str = "adult_18"
    source_lang: str = "auto"
    font_family: str = "mali"
    backdrop_mode: str = "natural"


@app.post("/api/translate-image-url")
async def translate_image_url(req: TranslateImageUrlRequest):
    t0 = time.time()
    try:
        # Check high-performance disk cache
        cache_key = hashlib.md5(
            f"{req.image_url}_{req.tone}_{req.source_lang}_{req.font_family}_{req.backdrop_mode}".encode("utf-8")
        ).hexdigest()
        cache_file = CACHE_DIR / f"{cache_key}.json"

        if cache_file.exists():
            try:
                with open(cache_file, "r", encoding="utf-8") as f:
                    cached_data = json.load(f)
                    cached_data["cached"] = True
                    cached_data["elapsed_seconds"] = 0.05
                    cached_data["cache_key"] = cache_key
                    return cached_data
            except Exception:
                pass

        if req.image_url.startswith("data:image"):
            header, b64data = req.image_url.split(",", 1)
            image_bytes = base64.b64decode(b64data)
            with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
                tmp.write(image_bytes)
                tmp_path = Path(tmp.name)
            try:
                res = pipeline.process_page(
                    tmp_path,
                    tone=req.tone,
                    source_lang=req.source_lang,
                    font_family=req.font_family,
                    backdrop_mode=req.backdrop_mode,
                )
            finally:
                if tmp_path.exists():
                    tmp_path.unlink()
        elif "sample_manga.png" in req.image_url:
            local_path = INPUT_DIR / "sample_manga.png"
            if not local_path.exists():
                from scripts.create_sample_manga import generate_sample_manga
                local_path = generate_sample_manga(str(local_path))
            res = pipeline.process_page(
                local_path,
                tone=req.tone,
                source_lang=req.source_lang,
                font_family=req.font_family,
                backdrop_mode=req.backdrop_mode,
            )
        else:
            image_bytes = await crawler.fetch_image_bytes(req.image_url, referer=req.referer)
            with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
                tmp.write(image_bytes)
                tmp_path = Path(tmp.name)

            try:
                res = pipeline.process_page(
                    tmp_path,
                    tone=req.tone,
                    source_lang=req.source_lang,
                    font_family=req.font_family,
                    backdrop_mode=req.backdrop_mode,
                )
            finally:
                if tmp_path.exists():
                    tmp_path.unlink()

        elapsed = round(time.time() - t0, 2)
        has_text = res.get("has_text", True) and len(res.get("bubbles", [])) > 0
        if has_text and res.get("result_pil"):
            result_b64 = pil_to_base64(res["result_pil"], format="JPEG", quality=85)
        else:
            result_b64 = ""

        # Persist original & cleaned images in cache for instant Cloud Editor launch
        try:
            orig_cache_path = CACHE_DIR / f"{cache_key}_orig.jpg"
            clean_cache_path = CACHE_DIR / f"{cache_key}_clean.jpg"
            if res.get("original_bgr") is not None:
                cloud_docs._save_bgr_or_bytes_as_jpeg(orig_cache_path, img_bgr=res["original_bgr"], quality=90)
                clean_bgr = res.get("cleaned_bgr") if res.get("cleaned_bgr") is not None else res["original_bgr"]
                cloud_docs._save_bgr_or_bytes_as_jpeg(clean_cache_path, img_bgr=clean_bgr, quality=90)
        except Exception as e:
            logger.warning(f"Could not save cache page assets: {e}")

        response_data = {
            "status": "success",
            "cached": False,
            "cache_key": cache_key,
            "elapsed_seconds": elapsed,
            "width": res.get("width", 0),
            "height": res.get("height", 0),
            "has_text": has_text,
            "bubbles_count": len(res.get("bubbles", [])),
            "bubbles": res.get("bubbles", []),
            "cleaned_b64": "",  # Skipped to save 50% RAM & JSON network size
            "result_b64": result_b64,
        }

        # Save to disk cache for instantaneous reloads
        try:
            with open(cache_file, "w", encoding="utf-8") as f:
                json.dump(response_data, f, default=str)
        except Exception as e:
            logger.warning(f"Could not cache result: {e}")

        # Explicit cleanup to prevent memory accumulation on low-RAM cloud instances
        del res
        import gc
        gc.collect()

        return response_data

    except Exception as e:
        logger.error(f"Error translating image {req.image_url}: {e}")
        return {"status": "error", "error": str(e), "elapsed_seconds": round(time.time() - t0, 2)}


@app.get("/api/demo-sample")
async def demo_sample(tone: str = "shonen", font_family: str = "mali", backdrop_mode: str = "natural"):
    sample_path = INPUT_DIR / "sample_manga.png"
    if not sample_path.exists():
        from scripts.create_sample_manga import generate_sample_manga
        sample_path = generate_sample_manga(str(sample_path))

    res = pipeline.process_page(
        sample_path,
        tone=tone,
        font_family=font_family,
        backdrop_mode=backdrop_mode,
    )
    return {
        "status": "success",
        "saved_path": str(sample_path),
        "bubbles": res["bubbles"],
        "original_b64": bgr_to_base64(res["original_bgr"]),
        "cleaned_b64": bgr_to_base64(res["cleaned_bgr"]),
        "result_b64": pil_to_base64(res["result_pil"]),
    }


# ---------------------------------------------------------------------------
# Cloud Document Editor APIs (DocuSign / Online PDF Editor Style)
# ---------------------------------------------------------------------------

class FromCachePageItem(BaseModel):
    cache_key: Optional[str] = None
    image_url: Optional[str] = None
    referer: Optional[str] = None
    bubbles: List[Dict[str, Any]] = []


class CreateFromCacheRequest(BaseModel):
    title: str = "เอกสารมังงะใหม่"
    source_url: Optional[str] = None
    editor_name: str = ""
    pages: List[FromCachePageItem]


class UpdateCloudDocRequest(BaseModel):
    title: Optional[str] = None
    status: Optional[str] = None
    editor_name: Optional[str] = None
    page_index: Optional[int] = None
    bubbles: Optional[List[Dict[str, Any]]] = None


class InpaintRegionRequest(BaseModel):
    bbox: List[int]


class RetranslateBubbleRequest(BaseModel):
    text: str
    tone: str = "adult_18"
    source_lang: str = "auto"


@app.get("/api/docs")
async def list_cloud_docs():
    return {"status": "success", "docs": cloud_docs.list_documents()}


@app.post("/api/docs/upload")
async def upload_cloud_doc(
    files: List[UploadFile] = File(...),
    title: str = Form("เอกสารมังงะใหม่"),
    auto_translate: bool = Form(True),
    tone: str = Form("adult_18"),
    source_lang: str = Form("kr"),
    font_family: str = Form("mali"),
    editor_name: str = Form(""),
):
    if not files:
        raise HTTPException(status_code=400, detail="No files uploaded")

    pages_data: List[Dict[str, Any]] = []
    for up in files:
        raw = await up.read()
        if not raw:
            continue
        suffix = Path(up.filename or "page.png").suffix or ".png"
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(raw)
            tmp_path = Path(tmp.name)

        try:
            if auto_translate:
                res = pipeline.process_page(
                    tmp_path,
                    tone=tone,
                    source_lang=source_lang,
                    font_family=font_family,
                )
                pages_data.append({
                    "original_bgr": res["original_bgr"],
                    "cleaned_bgr": res.get("cleaned_bgr") if res.get("cleaned_bgr") is not None else res["original_bgr"],
                    "width": res.get("width", 0),
                    "height": res.get("height", 0),
                    "bubbles": [
                        {**b, "font_family": font_family}
                        for b in res.get("bubbles", [])
                    ],
                })
            else:
                arr = np.frombuffer(raw, dtype=np.uint8)
                img_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                if img_bgr is None:
                    raise HTTPException(status_code=400, detail=f"Invalid image file: {up.filename}")
                h, w = img_bgr.shape[:2]
                pages_data.append({
                    "original_bgr": img_bgr,
                    "cleaned_bgr": img_bgr,
                    "width": w,
                    "height": h,
                    "bubbles": [],
                })
        finally:
            if tmp_path.exists():
                tmp_path.unlink()

    if not pages_data:
        raise HTTPException(status_code=400, detail="No valid images were uploaded")

    doc = cloud_docs.create_document(
        title=title,
        pages_data=pages_data,
        typesetter=pipeline.typesetter,
        editor_name=editor_name,
    )
    return {"status": "success", "doc": doc}


@app.post("/api/docs/from-cache")
async def create_cloud_doc_from_cache(req: CreateFromCacheRequest):
    if not req.pages:
        raise HTTPException(status_code=400, detail="No pages provided")

    pages_data: List[Dict[str, Any]] = []
    for item in req.pages:
        orig_bytes = None
        clean_bytes = None

        if item.cache_key:
            orig_p = CACHE_DIR / f"{item.cache_key}_orig.jpg"
            clean_p = CACHE_DIR / f"{item.cache_key}_clean.jpg"
            if orig_p.exists():
                orig_bytes = orig_p.read_bytes()
            if clean_p.exists():
                clean_bytes = clean_p.read_bytes()

        if orig_bytes is None and item.image_url:
            if item.image_url.startswith("data:image"):
                _, b64data = item.image_url.split(",", 1)
                orig_bytes = base64.b64decode(b64data)
            elif "sample_manga.png" in item.image_url:
                local_path = INPUT_DIR / "sample_manga.png"
                if not local_path.exists():
                    from scripts.create_sample_manga import generate_sample_manga
                    local_path = generate_sample_manga(str(local_path))
                orig_bytes = local_path.read_bytes()
            else:
                orig_bytes = await crawler.fetch_image_bytes(
                    item.image_url, referer=item.referer or req.source_url
                )

        if orig_bytes is None:
            raise HTTPException(status_code=400, detail="Unable to load page image from cache or URL")

        bubbles = item.bubbles or []
        if clean_bytes is None and bubbles:
            arr = np.frombuffer(orig_bytes, dtype=np.uint8)
            img_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if img_bgr is not None:
                bboxes = [b["bbox"] for b in bubbles if b.get("bbox")]
                cleaned_bgr = pipeline.inpainter.inpaint_bubbles(img_bgr, bboxes) if bboxes else img_bgr
                pages_data.append({
                    "original_bgr": img_bgr,
                    "cleaned_bgr": cleaned_bgr,
                    "bubbles": bubbles,
                })
                continue

        pages_data.append({
            "original_bytes": orig_bytes,
            "cleaned_bytes": clean_bytes,
            "bubbles": bubbles,
        })

    doc = cloud_docs.create_document(
        title=req.title,
        pages_data=pages_data,
        typesetter=pipeline.typesetter,
        source_url=req.source_url,
        editor_name=req.editor_name,
    )
    return {"status": "success", "doc": doc}


@app.get("/api/docs/{doc_id}")
async def get_cloud_doc(doc_id: str):
    doc = cloud_docs.get_document(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    return {"status": "success", "doc": doc}


@app.get("/api/docs/{doc_id}/pages/{page_idx}/image/{kind}")
async def get_cloud_doc_page_image(doc_id: str, page_idx: int, kind: str):
    path = cloud_docs.get_page_image_path(doc_id, page_idx, kind)
    if not path:
        raise HTTPException(status_code=404, detail="Image not found")
    return FileResponse(
        str(path),
        media_type="image/jpeg",
        headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
    )


@app.put("/api/docs/{doc_id}")
async def update_cloud_doc(doc_id: str, req: UpdateCloudDocRequest):
    try:
        doc = cloud_docs.update_document(
            doc_id=doc_id,
            typesetter=pipeline.typesetter,
            title=req.title,
            status=req.status,
            editor_name=req.editor_name,
            page_index=req.page_index,
            bubbles=req.bubbles,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    return {"status": "success", "doc": doc}


@app.post("/api/docs/{doc_id}/pages/{page_idx}/inpaint")
async def inpaint_cloud_doc_region(doc_id: str, page_idx: int, req: InpaintRegionRequest):
    if len(req.bbox) != 4:
        raise HTTPException(status_code=400, detail="bbox must have 4 integers [ymin, xmin, ymax, xmax]")
    try:
        doc = cloud_docs.inpaint_region(
            doc_id=doc_id,
            page_index=page_idx,
            bbox=req.bbox,
            inpainter=pipeline.inpainter,
            typesetter=pipeline.typesetter,
        )
    except (ValueError, IndexError) as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    return {"status": "success", "doc": doc}


@app.post("/api/docs/{doc_id}/pages/{page_idx}/reset-clean")
async def reset_cloud_doc_clean_page(doc_id: str, page_idx: int):
    try:
        doc = cloud_docs.reset_cleaned_page(
            doc_id=doc_id,
            page_index=page_idx,
            inpainter=pipeline.inpainter,
            typesetter=pipeline.typesetter,
        )
    except (ValueError, IndexError) as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    return {"status": "success", "doc": doc}


@app.post("/api/docs/{doc_id}/pages/{page_idx}/retranslate")
async def retranslate_cloud_doc_bubble(doc_id: str, page_idx: int, req: RetranslateBubbleRequest):
    if not req.text.strip():
        return {"status": "success", "th_text": ""}
    th_text = pipeline.translator.translate_and_polish(
        req.text, source_lang=req.source_lang, tone=req.tone
    )
    return {"status": "success", "th_text": th_text}


@app.get("/api/docs/{doc_id}/export")
async def export_cloud_doc(doc_id: str):
    doc = cloud_docs.get_document(doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")

    pages = doc.get("pages", [])
    if not pages:
        raise HTTPException(status_code=400, detail="Document has no pages")

    if len(pages) == 1:
        render_path = cloud_docs.get_page_image_path(doc_id, 0, "rendered")
        if not render_path:
            raise HTTPException(status_code=404, detail="Rendered page not found")
        return FileResponse(
            str(render_path),
            media_type="image/jpeg",
            filename=f"mangathai_{doc_id}_page1.jpg",
        )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for i in range(len(pages)):
            render_path = cloud_docs.get_page_image_path(doc_id, i, "rendered")
            if render_path and render_path.exists():
                zf.write(str(render_path), arcname=f"page_{i + 1:02d}.jpg")
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="mangathai_{doc_id}.zip"'},
    )


@app.delete("/api/docs/{doc_id}")
async def delete_cloud_doc(doc_id: str):
    ok = cloud_docs.delete_document(doc_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Document not found")
    return {"status": "success"}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("control_center.app:app", host="0.0.0.0", port=8000, reload=True)
