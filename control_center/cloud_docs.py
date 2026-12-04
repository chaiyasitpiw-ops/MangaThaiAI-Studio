"""
MangaThaiAI-Studio: Cloud Document Persistence & Rendering Manager
Provides DocuSign / online PDF editor style document persistence under data/cloud_docs:
- Create cloud documents from uploaded images or translated reader pages
- Persist original, cleaned (inpainted), and rendered images alongside bubble annotations
- Update metadata (title, status: draft/in_review/completed, editor_name) & bubbles
- Re-render pages server-side with custom typography/styling
- Perform interactive region inpainting (AI text eraser)
"""

import json
import re
import shutil
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import cv2
import numpy as np
from PIL import Image

from control_center.pipeline.inpainter import MangaTextInpainter
from control_center.typesetting.renderer import ThaiMangaTypesetter

VALID_STATUSES = {"draft", "in_review", "completed"}
DOC_ID_PATTERN = re.compile(r"^[a-zA-Z0-9_-]{4,64}$")


class CloudDocumentManager:
    """Manages persistent cloud-editable manga documents on disk."""

    def __init__(self, base_dir: Path):
        self.base_dir = Path(base_dir)
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _validate_doc_id(self, doc_id: str) -> str:
        clean_id = (doc_id or "").strip()
        if not DOC_ID_PATTERN.match(clean_id):
            raise ValueError(f"Invalid document ID: {doc_id}")
        return clean_id

    def _doc_dir(self, doc_id: str) -> Path:
        valid_id = self._validate_doc_id(doc_id)
        return self.base_dir / valid_id

    def _meta_path(self, doc_id: str) -> Path:
        return self._doc_dir(doc_id) / "meta.json"

    @staticmethod
    def _now_iso() -> str:
        return datetime.now(timezone.utc).isoformat()

    @staticmethod
    def _normalize_bubble(raw: Dict[str, Any], idx: int) -> Dict[str, Any]:
        bbox = raw.get("bbox") or [0, 0, 100, 100]
        if len(bbox) != 4:
            bbox = [0, 0, 100, 100]
        ymin, xmin, ymax, xmax = [int(round(float(v))) for v in bbox]
        if ymax <= ymin:
            ymax = ymin + 20
        if xmax <= xmin:
            xmax = xmin + 20

        font_size_raw = raw.get("font_size")
        font_size = int(font_size_raw) if font_size_raw not in (None, "", 0, "0") else None

        align = str(raw.get("align") or "center").lower()
        if align not in ("left", "center", "right"):
            align = "center"

        return {
            "id": raw.get("id") or (idx + 1),
            "bbox": [ymin, xmin, ymax, xmax],
            "jp_text": str(raw.get("jp_text") or ""),
            "th_text": str(raw.get("th_text") or ""),
            "font_family": str(raw.get("font_family") or "mali"),
            "font_size": font_size,
            "text_color": raw.get("text_color") or None,
            "stroke_color": raw.get("stroke_color") or None,
            "bg_fill": str(raw.get("bg_fill") or "none"),
            "align": align,
        }

    @staticmethod
    def _save_bgr_or_bytes_as_jpeg(
        dst_path: Path,
        img_bgr: Optional[np.ndarray] = None,
        raw_bytes: Optional[bytes] = None,
        quality: int = 92,
    ) -> tuple:
        """Saves image as RGB JPEG and returns (width, height)."""
        if img_bgr is not None:
            rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
            pil_img = Image.fromarray(rgb)
        elif raw_bytes is not None:
            arr = np.frombuffer(raw_bytes, dtype=np.uint8)
            decoded = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if decoded is None:
                raise ValueError("Could not decode image bytes")
            rgb = cv2.cvtColor(decoded, cv2.COLOR_BGR2RGB)
            pil_img = Image.fromarray(rgb)
        else:
            raise ValueError("Either img_bgr or raw_bytes must be provided")

        if pil_img.mode != "RGB":
            pil_img = pil_img.convert("RGB")
        w, h = pil_img.size
        pil_img.save(str(dst_path), format="JPEG", quality=quality, optimize=True)
        return w, h

    def _enrich_doc_urls(self, meta: Dict[str, Any]) -> Dict[str, Any]:
        """Returns a copy of meta with cache-busted image URLs attached to each page."""
        doc = json.loads(json.dumps(meta))
        doc_id = doc["doc_id"]
        v = doc.get("version_ts", int(time.time() * 1000))
        for i, page in enumerate(doc.get("pages", [])):
            page["original_url"] = f"/api/docs/{doc_id}/pages/{i}/image/original?v={v}"
            page["cleaned_url"] = f"/api/docs/{doc_id}/pages/{i}/image/cleaned?v={v}"
            page["rendered_url"] = f"/api/docs/{doc_id}/pages/{i}/image/rendered?v={v}"
        return doc

    def list_documents(self) -> List[Dict[str, Any]]:
        """Lists all saved cloud documents sorted by updated_at descending."""
        docs = []
        if not self.base_dir.exists():
            return docs

        for sub in self.base_dir.iterdir():
            if not sub.is_dir():
                continue
            meta_file = sub / "meta.json"
            if not meta_file.exists():
                continue
            try:
                with open(meta_file, "r", encoding="utf-8") as f:
                    meta = json.load(f)
                doc_id = meta.get("doc_id") or sub.name
                v = meta.get("version_ts", 0)
                pages = meta.get("pages", [])
                docs.append({
                    "doc_id": doc_id,
                    "title": meta.get("title", "Untitled Manga"),
                    "status": meta.get("status", "draft"),
                    "editor_name": meta.get("editor_name", ""),
                    "page_count": len(pages),
                    "created_at": meta.get("created_at", ""),
                    "updated_at": meta.get("updated_at", ""),
                    "thumb_url": f"/api/docs/{doc_id}/pages/0/image/rendered?v={v}" if pages else "",
                })
            except Exception:
                continue

        docs.sort(key=lambda d: d.get("updated_at", ""), reverse=True)
        return docs

    def get_document(self, doc_id: str) -> Optional[Dict[str, Any]]:
        """Loads document metadata and attaches image URLs."""
        try:
            meta_file = self._meta_path(doc_id)
        except ValueError:
            return None
        if not meta_file.exists():
            return None
        with open(meta_file, "r", encoding="utf-8") as f:
            meta = json.load(f)
        return self._enrich_doc_urls(meta)

    def render_page_image(
        self,
        doc_id: str,
        page_index: int,
        meta: Dict[str, Any],
        typesetter: ThaiMangaTypesetter,
    ) -> Path:
        """Re-renders a single page onto page_{idx}_render.jpg from cleaned image + bubbles."""
        doc_dir = self._doc_dir(doc_id)
        clean_path = doc_dir / f"page_{page_index}_clean.jpg"
        orig_path = doc_dir / f"page_{page_index}_orig.jpg"
        render_path = doc_dir / f"page_{page_index}_render.jpg"

        base_path = clean_path if clean_path.exists() else orig_path
        if not base_path.exists():
            raise FileNotFoundError(f"Base image missing for doc {doc_id} page {page_index}")

        with Image.open(base_path) as im:
            canvas = im.convert("RGB")

        pages = meta.get("pages", [])
        if 0 <= page_index < len(pages):
            for bubble in pages[page_index].get("bubbles", []):
                th_text = str(bubble.get("th_text") or "")
                bg_fill = str(bubble.get("bg_fill") or "none").lower()
                if th_text.strip() or (bg_fill and bg_fill != "none"):
                    canvas = typesetter.render_custom_bubble(canvas, bubble)

        canvas.save(str(render_path), format="JPEG", quality=92, optimize=True)
        return render_path

    def create_document(
        self,
        title: str,
        pages_data: List[Dict[str, Any]],
        typesetter: ThaiMangaTypesetter,
        source_url: Optional[str] = None,
        editor_name: str = "",
    ) -> Dict[str, Any]:
        """Creates and persists a new multi-page cloud document."""
        doc_id = uuid.uuid4().hex[:10]
        doc_dir = self._doc_dir(doc_id)
        doc_dir.mkdir(parents=True, exist_ok=True)

        now_iso = self._now_iso()
        version_ts = int(time.time() * 1000)
        page_entries: List[Dict[str, Any]] = []

        for idx, pdata in enumerate(pages_data):
            orig_path = doc_dir / f"page_{idx}_orig.jpg"
            clean_path = doc_dir / f"page_{idx}_clean.jpg"

            w, h = self._save_bgr_or_bytes_as_jpeg(
                orig_path,
                img_bgr=pdata.get("original_bgr"),
                raw_bytes=pdata.get("original_bytes"),
                quality=92,
            )

            if pdata.get("cleaned_bgr") is not None or pdata.get("cleaned_bytes") is not None:
                self._save_bgr_or_bytes_as_jpeg(
                    clean_path,
                    img_bgr=pdata.get("cleaned_bgr"),
                    raw_bytes=pdata.get("cleaned_bytes"),
                    quality=92,
                )
            else:
                shutil.copyfile(orig_path, clean_path)

            normalized_bubbles = [
                self._normalize_bubble(b, b_idx)
                for b_idx, b in enumerate(pdata.get("bubbles") or [])
            ]

            page_entries.append({
                "index": idx,
                "width": int(pdata.get("width") or w),
                "height": int(pdata.get("height") or h),
                "bubbles": normalized_bubbles,
                "erase_boxes": [],
            })

        meta = {
            "doc_id": doc_id,
            "title": (title or "เอกสารมังงะใหม่").strip(),
            "status": "draft",
            "editor_name": (editor_name or "").strip(),
            "source_url": source_url or "",
            "created_at": now_iso,
            "updated_at": now_iso,
            "version_ts": version_ts,
            "pages": page_entries,
        }

        for idx in range(len(page_entries)):
            self.render_page_image(doc_id, idx, meta, typesetter)

        meta_file = self._meta_path(doc_id)
        with open(meta_file, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, indent=2)

        return self._enrich_doc_urls(meta)

    def update_document(
        self,
        doc_id: str,
        typesetter: ThaiMangaTypesetter,
        title: Optional[str] = None,
        status: Optional[str] = None,
        editor_name: Optional[str] = None,
        page_index: Optional[int] = None,
        bubbles: Optional[List[Dict[str, Any]]] = None,
    ) -> Optional[Dict[str, Any]]:
        """Updates document metadata and/or a page's bubbles and re-renders that page."""
        meta_file = self._meta_path(doc_id)
        if not meta_file.exists():
            return None

        with open(meta_file, "r", encoding="utf-8") as f:
            meta = json.load(f)

        if title is not None and title.strip():
            meta["title"] = title.strip()
        if status is not None and status in VALID_STATUSES:
            meta["status"] = status
        if editor_name is not None:
            meta["editor_name"] = editor_name.strip()

        if page_index is not None and bubbles is not None:
            pages = meta.get("pages", [])
            if 0 <= page_index < len(pages):
                pages[page_index]["bubbles"] = [
                    self._normalize_bubble(b, i) for i, b in enumerate(bubbles)
                ]
                self.render_page_image(doc_id, page_index, meta, typesetter)

        meta["updated_at"] = self._now_iso()
        meta["version_ts"] = int(time.time() * 1000)

        with open(meta_file, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, indent=2)

        return self._enrich_doc_urls(meta)

    def inpaint_region(
        self,
        doc_id: str,
        page_index: int,
        bbox: List[int],
        inpainter: MangaTextInpainter,
        typesetter: ThaiMangaTypesetter,
    ) -> Optional[Dict[str, Any]]:
        """Inpaints (erases) a rectangular region on the cleaned page and re-renders."""
        meta_file = self._meta_path(doc_id)
        if not meta_file.exists():
            return None

        with open(meta_file, "r", encoding="utf-8") as f:
            meta = json.load(f)

        pages = meta.get("pages", [])
        if not (0 <= page_index < len(pages)):
            raise IndexError(f"Page index {page_index} out of range")

        doc_dir = self._doc_dir(doc_id)
        clean_path = doc_dir / f"page_{page_index}_clean.jpg"
        orig_path = doc_dir / f"page_{page_index}_orig.jpg"
        src_path = clean_path if clean_path.exists() else orig_path

        img_bgr = cv2.imread(str(src_path))
        if img_bgr is None:
            raise ValueError(f"Could not read image at {src_path}")

        clean_bbox = [int(round(float(v))) for v in bbox]
        cleaned_bgr = inpainter.inpaint_bubbles(img_bgr, [clean_bbox])
        self._save_bgr_or_bytes_as_jpeg(clean_path, img_bgr=cleaned_bgr, quality=92)

        erase_boxes = pages[page_index].setdefault("erase_boxes", [])
        erase_boxes.append(clean_bbox)

        self.render_page_image(doc_id, page_index, meta, typesetter)

        meta["updated_at"] = self._now_iso()
        meta["version_ts"] = int(time.time() * 1000)
        with open(meta_file, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, indent=2)

        return self._enrich_doc_urls(meta)

    def reset_cleaned_page(
        self,
        doc_id: str,
        page_index: int,
        inpainter: MangaTextInpainter,
        typesetter: ThaiMangaTypesetter,
    ) -> Optional[Dict[str, Any]]:
        """Restores cleaned page from original and re-inpaints only current bubble bboxes."""
        meta_file = self._meta_path(doc_id)
        if not meta_file.exists():
            return None

        with open(meta_file, "r", encoding="utf-8") as f:
            meta = json.load(f)

        pages = meta.get("pages", [])
        if not (0 <= page_index < len(pages)):
            raise IndexError(f"Page index {page_index} out of range")

        doc_dir = self._doc_dir(doc_id)
        orig_path = doc_dir / f"page_{page_index}_orig.jpg"
        clean_path = doc_dir / f"page_{page_index}_clean.jpg"

        img_bgr = cv2.imread(str(orig_path))
        if img_bgr is None:
            raise ValueError(f"Could not read original image at {orig_path}")

        bboxes = [b["bbox"] for b in pages[page_index].get("bubbles", []) if b.get("bbox")]
        cleaned_bgr = inpainter.inpaint_bubbles(img_bgr, bboxes) if bboxes else img_bgr
        self._save_bgr_or_bytes_as_jpeg(clean_path, img_bgr=cleaned_bgr, quality=92)
        pages[page_index]["erase_boxes"] = []

        self.render_page_image(doc_id, page_index, meta, typesetter)

        meta["updated_at"] = self._now_iso()
        meta["version_ts"] = int(time.time() * 1000)
        with open(meta_file, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, indent=2)

        return self._enrich_doc_urls(meta)

    def get_page_image_path(self, doc_id: str, page_index: int, kind: str) -> Optional[Path]:
        """Returns the Path for original/cleaned/rendered page image if it exists."""
        suffix_map = {
            "original": "orig",
            "cleaned": "clean",
            "rendered": "render",
        }
        suffix = suffix_map.get(kind)
        if not suffix:
            return None
        try:
            doc_dir = self._doc_dir(doc_id)
        except ValueError:
            return None
        p = doc_dir / f"page_{page_index}_{suffix}.jpg"
        return p if p.exists() else None

    def delete_document(self, doc_id: str) -> bool:
        """Deletes a cloud document directory."""
        try:
            doc_dir = self._doc_dir(doc_id)
        except ValueError:
            return False
        if not doc_dir.exists():
            return False
        shutil.rmtree(doc_dir)
        return True
