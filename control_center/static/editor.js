/* MangaThaiAI-Studio: Cloud Document-Style Interactive Manga Editor */

(function () {
    const FONT_MAP = {
        mali: "'Mali', sans-serif",
        kanit: "'Kanit', sans-serif",
        chakrapetch: "'Chakra Petch', sans-serif",
        tahoma: "'Tahoma', sans-serif",
    };

    const STATUS_LABELS = {
        draft: "📝 ร่าง (Draft)",
        in_review: "👀 รอตรวจ (In Review)",
        completed: "✅ เสร็จสิ้น (Completed)",
    };

    const state = {
        doc: null,
        pageIndex: 0,
        selectedId: null,
        mode: "select", // "select" | "add" | "erase"
        compareOriginal: false,
        zoom: 1.0,
        dirty: false,
        history: [],
        historyIdx: -1,
        readerSyncCallback: null,
        selectedUploadFiles: [],
    };

    let dragState = null;

    function showToast(msg, duration = 2600) {
        const el = document.getElementById("editorToast");
        if (!el) return;
        el.innerText = msg;
        el.style.display = "block";
        clearTimeout(el._timer);
        el._timer = setTimeout(() => {
            el.style.display = "none";
        }, duration);
    }

    function escapeHtml(str) {
        return String(str || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function currentPage() {
        if (!state.doc || !state.doc.pages || !state.doc.pages.length) return null;
        return state.doc.pages[state.pageIndex] || null;
    }

    function currentBubbles() {
        const p = currentPage();
        return p ? (p.bubbles || []) : [];
    }

    function getSelectedBubble() {
        const bubbles = currentBubbles();
        return bubbles.find((b) => String(b.id) === String(state.selectedId)) || null;
    }

    function markDirty(val = true) {
        state.dirty = val;
        const dot = document.getElementById("editorDirtyDot");
        if (dot) dot.classList.toggle("visible", val);
    }

    function pushHistory() {
        const p = currentPage();
        if (!p) return;
        const snapshot = JSON.stringify(p.bubbles || []);
        if (state.historyIdx >= 0 && state.history[state.historyIdx] === snapshot) return;
        state.history = state.history.slice(0, state.historyIdx + 1);
        state.history.push(snapshot);
        if (state.history.length > 40) state.history.shift();
        state.historyIdx = state.history.length - 1;
        updateHistoryButtons();
    }

    function resetHistory() {
        const p = currentPage();
        state.history = p ? [JSON.stringify(p.bubbles || [])] : [];
        state.historyIdx = state.history.length - 1;
        updateHistoryButtons();
    }

    function updateHistoryButtons() {
        const undoBtn = document.getElementById("btnEdUndo");
        const redoBtn = document.getElementById("btnEdRedo");
        if (undoBtn) undoBtn.disabled = state.historyIdx <= 0;
        if (redoBtn) redoBtn.disabled = state.historyIdx >= state.history.length - 1;
    }

    function undo() {
        if (state.historyIdx <= 0) return;
        state.historyIdx--;
        const p = currentPage();
        if (p) {
            p.bubbles = JSON.parse(state.history[state.historyIdx]);
            markDirty(true);
            renderStage();
            renderInspector();
        }
        updateHistoryButtons();
    }

    function redo() {
        if (state.historyIdx >= state.history.length - 1) return;
        state.historyIdx++;
        const p = currentPage();
        if (p) {
            p.bubbles = JSON.parse(state.history[state.historyIdx]);
            markDirty(true);
            renderStage();
            renderInspector();
        }
        updateHistoryButtons();
    }

    function setMode(mode) {
        state.mode = mode;
        ["select", "add", "erase"].forEach((m) => {
            const btn = document.getElementById("btnMode_" + m);
            if (btn) btn.classList.toggle("active", m === mode);
        });
        const stage = document.getElementById("canvasStage");
        if (stage) {
            stage.classList.remove("mode-select", "mode-add", "mode-erase");
            stage.classList.add("mode-" + mode);
        }
    }

    function applyZoom() {
        const stage = document.getElementById("canvasStage");
        const label = document.getElementById("zoomLabel");
        if (stage) {
            stage.style.width = Math.round(state.zoom * 100) + "%";
            stage.style.maxWidth = state.zoom <= 1 ? "820px" : "none";
        }
        if (label) {
            label.innerText = Math.round(state.zoom * 100) + "%";
        }
    }

    function openDocument(doc, startPage = 0, syncCallback = null) {
        state.doc = doc;
        state.pageIndex = Math.max(0, Math.min(startPage, (doc.pages || []).length - 1));
        state.selectedId = null;
        state.compareOriginal = false;
        state.zoom = 1.0;
        state.readerSyncCallback = syncCallback;
        markDirty(false);
        setMode("select");

        const overlay = document.getElementById("cloudEditorOverlay");
        overlay.classList.add("open");
        document.body.style.overflow = "hidden";

        const titleInput = document.getElementById("edTitleInput");
        const statusSelect = document.getElementById("edStatusSelect");
        const signerInput = document.getElementById("edSignerInput");
        if (titleInput) titleInput.value = doc.title || "";
        if (statusSelect) statusSelect.value = doc.status || "draft";
        if (signerInput) {
            const savedName = localStorage.getItem("mangathai_editor_name") || "";
            signerInput.value = doc.editor_name || savedName;
        }

        // Push deep link URL without reloading page
        try {
            const targetPath = "/doc/" + encodeURIComponent(doc.doc_id);
            if (window.location.pathname !== targetPath) {
                window.history.pushState({ docId: doc.doc_id }, "", targetPath);
            }
        } catch (e) {}

        resetHistory();
        loadCurrentPage();
    }

    function closeEditor() {
        if (state.dirty && !confirm("ยังไม่ได้บันทึกการแก้ไขล่าสุด ต้องการปิดหรือไม่?")) {
            return;
        }
        const overlay = document.getElementById("cloudEditorOverlay");
        overlay.classList.remove("open");
        document.body.style.overflow = "";
        try {
            if (window.location.pathname.startsWith("/doc/")) {
                window.history.pushState({}, "", "/");
            }
        } catch (e) {}
        refreshDocsCount();
    }

    function loadCurrentPage() {
        const p = currentPage();
        if (!p) return;
        const baseImg = document.getElementById("editorBaseImg");
        const pageNavLabel = document.getElementById("edPageNavLabel");
        const prevBtn = document.getElementById("btnEdPrevPage");
        const nextBtn = document.getElementById("btnEdNextPage");
        const cmpBtn = document.getElementById("btnEdCompare");

        if (pageNavLabel) {
            pageNavLabel.innerText = `หน้า ${state.pageIndex + 1} / ${state.doc.pages.length}`;
        }
        if (prevBtn) prevBtn.disabled = state.pageIndex <= 0;
        if (nextBtn) nextBtn.disabled = state.pageIndex >= state.doc.pages.length - 1;
        if (cmpBtn) cmpBtn.classList.toggle("active", state.compareOriginal);

        const imgUrl = state.compareOriginal ? p.original_url : p.cleaned_url;
        baseImg.src = imgUrl;
        baseImg.onload = () => {
            if (!p.width && baseImg.naturalWidth) p.width = baseImg.naturalWidth;
            if (!p.height && baseImg.naturalHeight) p.height = baseImg.naturalHeight;
            renderStage();
        };

        applyZoom();
        renderStage();
        renderInspector();
    }

    function computeAutoFontPx(bubble, stageW, imgW) {
        const [ymin, xmin, ymax, xmax] = bubble.bbox;
        const boxH = Math.max(18, ymax - ymin);
        const scale = imgW > 0 ? stageW / imgW : 1;
        if (bubble.font_size && Number(bubble.font_size) > 0) {
            return Math.max(8, Math.round(Number(bubble.font_size) * scale));
        }
        const textLen = Math.max(1, (bubble.th_text || "").length);
        const approx = Math.min(34, Math.max(11, Math.round(boxH * 0.42 - Math.min(10, textLen * 0.14))));
        return Math.max(9, Math.round(approx * scale));
    }

    function renderStage() {
        const layer = document.getElementById("editorOverlayLayer");
        const p = currentPage();
        if (!layer || !p) return;

        layer.innerHTML = "";
        const imgW = p.width || 1000;
        const imgH = p.height || 1400;
        const baseImg = document.getElementById("editorBaseImg");
        const stageW = baseImg ? (baseImg.clientWidth || imgW) : imgW;

        (p.bubbles || []).forEach((b) => {
            const [ymin, xmin, ymax, xmax] = b.bbox;
            const leftPct = (xmin / imgW) * 100;
            const topPct = (ymin / imgH) * 100;
            const widthPct = Math.max(2, ((xmax - xmin) / imgW) * 100);
            const heightPct = Math.max(2, ((ymax - ymin) / imgH) * 100);

            const box = document.createElement("div");
            box.className = "bubble-box";
            if (String(b.id) === String(state.selectedId)) {
                box.classList.add("selected");
            }
            if (state.compareOriginal) {
                box.classList.add("compare-hidden");
            }
            box.dataset.id = b.id;
            box.style.left = leftPct + "%";
            box.style.top = topPct + "%";
            box.style.width = widthPct + "%";
            box.style.height = heightPct + "%";

            if (b.bg_fill && b.bg_fill !== "none") {
                if (b.bg_fill === "white") box.style.backgroundColor = "#ffffff";
                else if (b.bg_fill === "black") box.style.backgroundColor = "#0f172a";
                else box.style.backgroundColor = b.bg_fill;
            }

            const span = document.createElement("div");
            span.className = "bubble-text-preview";
            span.innerText = b.th_text || "";
            span.style.fontFamily = FONT_MAP[b.font_family] || FONT_MAP.mali;
            span.style.fontSize = computeAutoFontPx(b, stageW, imgW) + "px";
            span.style.textAlign = b.align || "center";

            let txtColor = b.text_color;
            if (!txtColor) {
                txtColor = b.bg_fill === "black" ? "#ffffff" : "#0f172a";
            }
            span.style.color = txtColor;

            const isLightText = txtColor.toLowerCase() === "#ffffff" || txtColor.toLowerCase() === "#fff";
            span.style.textShadow = isLightText
                ? "0 0 3px #000, 0 0 3px #000"
                : "0 0 3px rgba(255,255,255,0.9), 0 0 3px rgba(255,255,255,0.9)";

            box.appendChild(span);

            ["nw", "ne", "sw", "se"].forEach((corner) => {
                const handle = document.createElement("div");
                handle.className = "resize-handle " + corner;
                handle.dataset.corner = corner;
                handle.dataset.id = b.id;
                box.appendChild(handle);
            });

            layer.appendChild(box);
        });
    }

    function renderInspector() {
        const propsPanel = document.getElementById("inspectorBubbleProps");
        const listEl = document.getElementById("inspectorBubbleList");
        const p = currentPage();
        if (!p) return;

        const b = getSelectedBubble();
        if (b && propsPanel) {
            propsPanel.style.display = "block";
            document.getElementById("inspJpText").innerText = b.jp_text || "(ไม่มีข้อความต้นฉบับ)";
            document.getElementById("inspThText").value = b.th_text || "";
            document.getElementById("inspFontFamily").value = b.font_family || "mali";

            const isAutoSize = !b.font_size || Number(b.font_size) <= 0;
            document.getElementById("inspFontAuto").checked = isAutoSize;
            const sizeSlider = document.getElementById("inspFontSize");
            sizeSlider.disabled = isAutoSize;
            sizeSlider.value = isAutoSize ? 22 : b.font_size;
            document.getElementById("inspFontSizeVal").innerText = isAutoSize ? "Auto" : (b.font_size + "px");

            document.getElementById("inspBgFill").value = b.bg_fill || "none";
            document.getElementById("inspAlign").value = b.align || "center";
            document.getElementById("inspColorPicker").value = b.text_color || "#0f172a";

            document.querySelectorAll(".swatch-btn[data-color]").forEach((btn) => {
                const c = btn.dataset.color;
                const active = (!b.text_color && c === "auto") || (b.text_color && b.text_color.toLowerCase() === c);
                btn.classList.toggle("active", !!active);
            });
        } else if (propsPanel) {
            propsPanel.style.display = "none";
        }

        if (listEl) {
            const bubbles = p.bubbles || [];
            if (bubbles.length === 0) {
                listEl.innerHTML = `<div style="font-size:12px; color:#64748b;">ยังไม่มีกล่องข้อความในหน้านี้ กด "➕ เพิ่มกล่องข้อความ" แล้วลากบนภาพได้เลย</div>`;
            } else {
                listEl.innerHTML = bubbles
                    .map((item, idx) => {
                        const isSel = String(item.id) === String(state.selectedId);
                        const preview = escapeHtml((item.th_text || "(กล่องว่าง)").slice(0, 48));
                        return `<div class="bubble-list-item ${isSel ? "active" : ""}" data-select-id="${item.id}">
                            <div style="font-weight:700; color:#38bdf8; font-size:11px;">กล่อง #${idx + 1} (${item.font_family || "mali"})</div>
                            <div style="color:#e2e8f0; margin-top:2px;">${preview}</div>
                        </div>`;
                    })
                    .join("");
            }
        }
    }

    function setupPointerEvents() {
        const layer = document.getElementById("editorOverlayLayer");
        if (!layer) return;

        layer.addEventListener("pointerdown", (e) => {
            const p = currentPage();
            if (!p) return;
            const rect = layer.getBoundingClientRect();
            const imgW = p.width || 1000;
            const imgH = p.height || 1400;

            const handleEl = e.target.closest(".resize-handle");
            const boxEl = e.target.closest(".bubble-box");

            if (state.mode === "select" && handleEl) {
                e.preventDefault();
                const id = handleEl.dataset.id;
                state.selectedId = id;
                const b = getSelectedBubble();
                if (!b) return;
                layer.setPointerCapture(e.pointerId);
                dragState = {
                    type: "resize",
                    corner: handleEl.dataset.corner,
                    bubble: b,
                    origBbox: [...b.bbox],
                    startX: e.clientX,
                    startY: e.clientY,
                    rect,
                    imgW,
                    imgH,
                };
                renderStage();
                renderInspector();
                return;
            }

            if (state.mode === "select" && boxEl) {
                e.preventDefault();
                const id = boxEl.dataset.id;
                state.selectedId = id;
                const b = getSelectedBubble();
                if (!b) return;
                layer.setPointerCapture(e.pointerId);
                dragState = {
                    type: "move",
                    bubble: b,
                    origBbox: [...b.bbox],
                    startX: e.clientX,
                    startY: e.clientY,
                    rect,
                    imgW,
                    imgH,
                };
                renderStage();
                renderInspector();
                return;
            }

            if (state.mode === "add" || state.mode === "erase") {
                e.preventDefault();
                layer.setPointerCapture(e.pointerId);
                const marquee = document.createElement("div");
                marquee.className = "erase-marquee";
                if (state.mode === "add") {
                    marquee.style.borderColor = "#38bdf8";
                    marquee.style.background = "rgba(56, 189, 248, 0.18)";
                }
                layer.appendChild(marquee);
                dragState = {
                    type: state.mode,
                    startX: e.clientX,
                    startY: e.clientY,
                    rect,
                    imgW,
                    imgH,
                    marquee,
                };
                return;
            }

            // Clicked empty canvas in select mode
            state.selectedId = null;
            renderStage();
            renderInspector();
        });

        layer.addEventListener("pointermove", (e) => {
            if (!dragState) return;
            const { rect, imgW, imgH } = dragState;
            const dxPx = ((e.clientX - dragState.startX) / rect.width) * imgW;
            const dyPx = ((e.clientY - dragState.startY) / rect.height) * imgH;

            if (dragState.type === "move") {
                const [ymin, xmin, ymax, xmax] = dragState.origBbox;
                const w = xmax - xmin;
                const h = ymax - ymin;
                const nx1 = Math.max(0, Math.min(imgW - w, Math.round(xmin + dxPx)));
                const ny1 = Math.max(0, Math.min(imgH - h, Math.round(ymin + dyPx)));
                dragState.bubble.bbox = [ny1, nx1, ny1 + h, nx1 + w];
                renderStage();
            } else if (dragState.type === "resize") {
                let [ymin, xmin, ymax, xmax] = dragState.origBbox;
                const c = dragState.corner;
                if (c.includes("n")) ymin = Math.min(ymax - 24, Math.max(0, Math.round(ymin + dyPx)));
                if (c.includes("s")) ymax = Math.max(ymin + 24, Math.min(imgH, Math.round(ymax + dyPx)));
                if (c.includes("w")) xmin = Math.min(xmax - 24, Math.max(0, Math.round(xmin + dxPx)));
                if (c.includes("e")) xmax = Math.max(xmin + 24, Math.min(imgW, Math.round(xmax + dxPx)));
                dragState.bubble.bbox = [ymin, xmin, ymax, xmax];
                renderStage();
            } else if (dragState.type === "add" || dragState.type === "erase") {
                const x1 = Math.max(0, Math.min(rect.width, dragState.startX - rect.left));
                const y1 = Math.max(0, Math.min(rect.height, dragState.startY - rect.top));
                const x2 = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
                const y2 = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
                const left = Math.min(x1, x2);
                const top = Math.min(y1, y2);
                const width = Math.abs(x2 - x1);
                const height = Math.abs(y2 - y1);
                dragState.marquee.style.left = left + "px";
                dragState.marquee.style.top = top + "px";
                dragState.marquee.style.width = width + "px";
                dragState.marquee.style.height = height + "px";
            }
        });

        layer.addEventListener("pointerup", async (e) => {
            if (!dragState) return;
            const ds = dragState;
            dragState = null;

            if (ds.type === "move" || ds.type === "resize") {
                markDirty(true);
                pushHistory();
                return;
            }

            if (ds.marquee) {
                ds.marquee.remove();
            }

            const { rect, imgW, imgH } = ds;
            const x1 = Math.max(0, Math.min(rect.width, ds.startX - rect.left));
            const y1 = Math.max(0, Math.min(rect.height, ds.startY - rect.top));
            const x2 = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
            const y2 = Math.max(0, Math.min(rect.height, e.clientY - rect.top));

            let xmin = Math.round((Math.min(x1, x2) / rect.width) * imgW);
            let ymin = Math.round((Math.min(y1, y2) / rect.height) * imgH);
            let xmax = Math.round((Math.max(x1, x2) / rect.width) * imgW);
            let ymax = Math.round((Math.max(y1, y2) / rect.height) * imgH);

            if (ds.type === "add") {
                if (xmax - xmin < 30 || ymax - ymin < 24) {
                    const cx = Math.round(((x1 / rect.width) * imgW));
                    const cy = Math.round(((y1 / rect.height) * imgH));
                    const defW = Math.round(imgW * 0.24);
                    const defH = Math.round(imgH * 0.08);
                    xmin = Math.max(0, cx - Math.round(defW / 2));
                    ymin = Math.max(0, cy - Math.round(defH / 2));
                    xmax = Math.min(imgW, xmin + defW);
                    ymax = Math.min(imgH, ymin + defH);
                }
                const p = currentPage();
                const newId = "b_" + Date.now();
                const newBubble = {
                    id: newId,
                    bbox: [ymin, xmin, ymax, xmax],
                    jp_text: "",
                    th_text: "ข้อความใหม่",
                    font_family: "mali",
                    font_size: null,
                    text_color: null,
                    stroke_color: null,
                    bg_fill: "white",
                    align: "center",
                };
                p.bubbles.push(newBubble);
                state.selectedId = newId;
                setMode("select");
                markDirty(true);
                pushHistory();
                renderStage();
                renderInspector();
                const ta = document.getElementById("inspThText");
                if (ta) {
                    ta.focus();
                    ta.select();
                }
            } else if (ds.type === "erase") {
                if (xmax - xmin < 10 || ymax - ymin < 10) return;
                await performInpaintRegion([ymin, xmin, ymax, xmax]);
            }
        });
    }

    async function performInpaintRegion(bbox) {
        if (!state.doc) return;
        showToast("🧽 กำลังลบข้อความด้วย AI Inpainting...");
        try {
            const res = await fetch(`/api/docs/${state.doc.doc_id}/pages/${state.pageIndex}/inpaint`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ bbox }),
            });
            const data = await res.json();
            if (data.status === "success" && data.doc) {
                // Keep unsaved bubble edits on the current page if dirty
                const localBubbles = state.dirty ? currentBubbles() : null;
                state.doc = data.doc;
                if (localBubbles) {
                    state.doc.pages[state.pageIndex].bubbles = localBubbles;
                }
                setMode("select");
                loadCurrentPage();
                showToast("✅ ลบข้อความเรียบร้อย!");
            } else {
                showToast("⚠️ ลบข้อความไม่สำเร็จ: " + (data.detail || "error"));
            }
        } catch (err) {
            showToast("⚠️ เกิดข้อผิดพลาด: " + err);
        }
    }

    async function saveDocumentToCloud() {
        if (!state.doc) return;
        const btn = document.getElementById("btnEdSave");
        if (btn) {
            btn.disabled = true;
            btn.innerText = "⏳ กำลังบันทึก...";
        }
        const title = document.getElementById("edTitleInput").value.trim();
        const status = document.getElementById("edStatusSelect").value;
        const editorName = document.getElementById("edSignerInput").value.trim();
        localStorage.setItem("mangathai_editor_name", editorName);

        try {
            const res = await fetch(`/api/docs/${state.doc.doc_id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title,
                    status,
                    editor_name: editorName,
                    page_index: state.pageIndex,
                    bubbles: currentBubbles(),
                }),
            });
            const data = await res.json();
            if (data.status === "success" && data.doc) {
                state.doc = data.doc;
                markDirty(false);
                loadCurrentPage();
                if (typeof state.readerSyncCallback === "function") {
                    state.readerSyncCallback(state.doc, state.pageIndex);
                }
                showToast("☁️ บันทึกและเรนเดอร์บนคลาวด์สำเร็จ!");
            } else {
                showToast("⚠️ บันทึกไม่สำเร็จ: " + (data.detail || "error"));
            }
        } catch (err) {
            showToast("⚠️ เกิดข้อผิดพลาดในการบันทึก: " + err);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = `<span id="editorDirtyDot" class="dirty-dot"></span> 💾 บันทึกบนคลาวด์`;
                markDirty(state.dirty);
            }
        }
    }

    async function switchPage(newIndex) {
        if (!state.doc || newIndex < 0 || newIndex >= state.doc.pages.length) return;
        if (state.dirty) {
            await saveDocumentToCloud();
        }
        state.pageIndex = newIndex;
        state.selectedId = null;
        resetHistory();
        loadCurrentPage();
    }

    function copyShareLink() {
        if (!state.doc) return;
        const shareUrl = window.location.origin + "/doc/" + encodeURIComponent(state.doc.doc_id);
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(shareUrl).then(() => {
                showToast("🔗 คัดลอกลิงก์แก้ไขบนคลาวด์แล้ว!");
            });
        } else {
            prompt("คัดลอกลิงก์นี้เพื่อแชร์หรือเปิดแก้ไขต่อ:", shareUrl);
        }
    }

    function exportDocument() {
        if (!state.doc) return;
        window.open(`/api/docs/${state.doc.doc_id}/export`, "_blank");
    }

    async function retranslateSelected() {
        const b = getSelectedBubble();
        if (!b || !b.jp_text || !b.jp_text.trim()) {
            showToast("ไม่มีข้อความต้นฉบับให้แปลใหม่");
            return;
        }
        const tone = (document.getElementById("globalToneSelect") || {}).value || "adult_18";
        const lang = (document.getElementById("sourceLangSelect") || {}).value || "auto";
        showToast("🔄 กำลังแปลใหม่...");
        try {
            const res = await fetch(`/api/docs/${state.doc.doc_id}/pages/${state.pageIndex}/retranslate`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text: b.jp_text, tone, source_lang: lang }),
            });
            const data = await res.json();
            if (data.status === "success") {
                b.th_text = data.th_text || b.th_text;
                markDirty(true);
                pushHistory();
                renderStage();
                renderInspector();
                showToast("✅ แปลใหม่เรียบร้อย");
            }
        } catch (err) {
            showToast("⚠️ แปลใหม่ไม่สำเร็จ");
        }
    }

    function deleteSelectedBubble() {
        const p = currentPage();
        if (!p || !state.selectedId) return;
        p.bubbles = (p.bubbles || []).filter((b) => String(b.id) !== String(state.selectedId));
        state.selectedId = null;
        markDirty(true);
        pushHistory();
        renderStage();
        renderInspector();
    }

    function bindInspectorInputs() {
        const thInput = document.getElementById("inspThText");
        if (thInput) {
            thInput.addEventListener("input", () => {
                const b = getSelectedBubble();
                if (!b) return;
                b.th_text = thInput.value;
                markDirty(true);
                renderStage();
            });
            thInput.addEventListener("change", () => pushHistory());
        }

        const fontSelect = document.getElementById("inspFontFamily");
        if (fontSelect) {
            fontSelect.addEventListener("change", () => {
                const b = getSelectedBubble();
                if (!b) return;
                b.font_family = fontSelect.value;
                markDirty(true);
                pushHistory();
                renderStage();
            });
        }

        const autoCheck = document.getElementById("inspFontAuto");
        const sizeSlider = document.getElementById("inspFontSize");
        if (autoCheck && sizeSlider) {
            autoCheck.addEventListener("change", () => {
                const b = getSelectedBubble();
                if (!b) return;
                if (autoCheck.checked) {
                    b.font_size = null;
                    sizeSlider.disabled = true;
                    document.getElementById("inspFontSizeVal").innerText = "Auto";
                } else {
                    b.font_size = Number(sizeSlider.value) || 22;
                    sizeSlider.disabled = false;
                    document.getElementById("inspFontSizeVal").innerText = b.font_size + "px";
                }
                markDirty(true);
                pushHistory();
                renderStage();
            });

            sizeSlider.addEventListener("input", () => {
                const b = getSelectedBubble();
                if (!b) return;
                b.font_size = Number(sizeSlider.value);
                document.getElementById("inspFontSizeVal").innerText = b.font_size + "px";
                markDirty(true);
                renderStage();
            });
            sizeSlider.addEventListener("change", () => pushHistory());
        }

        const bgSelect = document.getElementById("inspBgFill");
        if (bgSelect) {
            bgSelect.addEventListener("change", () => {
                const b = getSelectedBubble();
                if (!b) return;
                b.bg_fill = bgSelect.value;
                markDirty(true);
                pushHistory();
                renderStage();
            });
        }

        const alignSelect = document.getElementById("inspAlign");
        if (alignSelect) {
            alignSelect.addEventListener("change", () => {
                const b = getSelectedBubble();
                if (!b) return;
                b.align = alignSelect.value;
                markDirty(true);
                pushHistory();
                renderStage();
            });
        }

        const colorPicker = document.getElementById("inspColorPicker");
        if (colorPicker) {
            colorPicker.addEventListener("input", () => {
                const b = getSelectedBubble();
                if (!b) return;
                b.text_color = colorPicker.value;
                markDirty(true);
                renderStage();
                renderInspector();
            });
            colorPicker.addEventListener("change", () => pushHistory());
        }

        document.querySelectorAll(".swatch-btn[data-color]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const b = getSelectedBubble();
                if (!b) return;
                const c = btn.dataset.color;
                b.text_color = c === "auto" ? null : c;
                markDirty(true);
                pushHistory();
                renderStage();
                renderInspector();
            });
        });

        const listEl = document.getElementById("inspectorBubbleList");
        if (listEl) {
            listEl.addEventListener("click", (e) => {
                const item = e.target.closest("[data-select-id]");
                if (!item) return;
                state.selectedId = item.dataset.selectId;
                setMode("select");
                renderStage();
                renderInspector();
            });
        }

        ["edTitleInput", "edStatusSelect", "edSignerInput"].forEach((id) => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener("change", () => markDirty(true));
            }
        });
    }

    // Cloud Library & Upload Helpers
    async function refreshDocsCount() {
        try {
            const res = await fetch("/api/docs");
            const data = await res.json();
            const badge = document.getElementById("cloudDocsCount");
            if (badge && data.docs) {
                badge.innerText = data.docs.length;
            }
            return data.docs || [];
        } catch (e) {
            return [];
        }
    }

    async function openLibraryModal() {
        const modal = document.getElementById("cloudLibraryModal");
        const body = document.getElementById("cloudLibraryBody");
        modal.classList.add("open");
        body.innerHTML = `<div style="text-align:center; padding:20px; color:#94a3b8;">⏳ กำลังโหลดเอกสารบนคลาวด์...</div>`;

        const docs = await refreshDocsCount();
        if (!docs.length) {
            body.innerHTML = `<div style="text-align:center; padding:30px; color:#94a3b8;">ยังไม่มีเอกสารบนคลาวด์<br><small>อัปโหลดภาพหรือกด "✏️ แก้ไขบนคลาวด์" จากหน้าอ่านมังงะเพื่อสร้างเอกสารแรก</small></div>`;
            return;
        }

        body.innerHTML = docs
            .map((d) => {
                const statusLabel = STATUS_LABELS[d.status] || d.status;
                const updated = d.updated_at ? new Date(d.updated_at).toLocaleString("th-TH") : "";
                return `<div class="doc-row">
                    <img class="doc-thumb" src="${d.thumb_url || ""}" alt="thumb">
                    <div class="doc-info">
                        <div class="doc-title-text">${escapeHtml(d.title)}</div>
                        <div class="doc-meta-line">
                            <span class="status-pill status-${d.status}">${statusLabel}</span>
                            <span>${d.page_count} หน้า</span>
                            ${d.editor_name ? `<span>โดย ${escapeHtml(d.editor_name)}</span>` : ""}
                            <span>${updated}</span>
                        </div>
                    </div>
                    <div class="doc-actions">
                        <button class="ed-btn primary" onclick="CloudEditor.loadAndOpen('${d.doc_id}')">✏️ เปิดแก้ไข</button>
                        <button class="ed-btn" onclick="CloudEditor.copyDocUrl('${d.doc_id}')">🔗 แชร์</button>
                        <button class="ed-btn danger" onclick="CloudEditor.deleteDoc('${d.doc_id}')">🗑️</button>
                    </div>
                </div>`;
            })
            .join("");
    }

    function closeLibraryModal() {
        document.getElementById("cloudLibraryModal").classList.remove("open");
    }

    async function loadAndOpen(docId, startPage = 0, syncCallback = null) {
        try {
            showToast("☁️ กำลังเปิดเอกสารจากคลาวด์...");
            const res = await fetch(`/api/docs/${encodeURIComponent(docId)}`);
            if (!res.ok) {
                showToast("⚠️ ไม่พบเอกสารนี้บนคลาวด์");
                return;
            }
            const data = await res.json();
            if (data.doc) {
                closeLibraryModal();
                openDocument(data.doc, startPage, syncCallback);
            }
        } catch (err) {
            showToast("⚠️ โหลดเอกสารล้มเหลว: " + err);
        }
    }

    function copyDocUrl(docId) {
        const url = window.location.origin + "/doc/" + encodeURIComponent(docId);
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(() => showToast("🔗 คัดลอกลิงก์แชร์แล้ว!"));
        } else {
            prompt("คัดลอกลิงก์:", url);
        }
    }

    async function deleteDoc(docId) {
        if (!confirm("ต้องการลบเอกสารบนคลาวด์นี้ถาวรหรือไม่?")) return;
        const res = await fetch(`/api/docs/${encodeURIComponent(docId)}`, { method: "DELETE" });
        if (res.ok) {
            showToast("🗑️ ลบเอกสารเรียบร้อย");
            openLibraryModal();
        }
    }

    async function uploadAndCreateDoc() {
        if (!state.selectedUploadFiles.length) {
            alert("กรุณาเลือกไฟล์รูปภาพมังงะอย่างน้อย 1 รูปก่อนครับ");
            return;
        }
        const btn = document.getElementById("btnUploadCloudDoc");
        btn.disabled = true;
        btn.innerText = "⏳ กำลังอัปโหลดและเตรียมเอกสาร...";

        const title = document.getElementById("uploadDocTitle").value.trim() || "เอกสารมังงะใหม่";
        const autoTranslate = document.getElementById("uploadAutoTranslate").checked;
        const tone = (document.getElementById("globalToneSelect") || {}).value || "adult_18";
        const lang = (document.getElementById("sourceLangSelect") || {}).value || "kr";
        const editorName = localStorage.getItem("mangathai_editor_name") || "";

        const fd = new FormData();
        state.selectedUploadFiles.forEach((f) => fd.append("files", f));
        fd.append("title", title);
        fd.append("auto_translate", autoTranslate ? "true" : "false");
        fd.append("tone", tone);
        fd.append("source_lang", lang);
        fd.append("font_family", "mali");
        fd.append("editor_name", editorName);

        try {
            const res = await fetch("/api/docs/upload", { method: "POST", body: fd });
            const data = await res.json();
            if (data.status === "success" && data.doc) {
                state.selectedUploadFiles = [];
                document.getElementById("uploadFileList").innerHTML = "";
                document.getElementById("uploadFileInput").value = "";
                refreshDocsCount();
                openDocument(data.doc, 0);
            } else {
                alert("อัปโหลดไม่สำเร็จ: " + (data.detail || "error"));
            }
        } catch (err) {
            alert("เกิดข้อผิดพลาดในการอัปโหลด: " + err);
        } finally {
            btn.disabled = false;
            btn.innerText = "☁️ สร้างเอกสารและเปิดแก้ไขทันที";
        }
    }

    async function openFromReaderPages(title, sourceUrl, pagesPayload, startPage = 0, syncCallback = null) {
        showToast("☁️ กำลังส่งหน้าเข้าสู่ Cloud Editor...");
        try {
            const res = await fetch("/api/docs/from-cache", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title: title || "ตอนมังงะจากเว็บ",
                    source_url: sourceUrl || "",
                    editor_name: localStorage.getItem("mangathai_editor_name") || "",
                    pages: pagesPayload,
                }),
            });
            const data = await res.json();
            if (data.status === "success" && data.doc) {
                refreshDocsCount();
                openDocument(data.doc, startPage, syncCallback);
            } else {
                showToast("⚠️ เปิดเอกสารไม่สำเร็จ: " + (data.detail || "error"));
            }
        } catch (err) {
            showToast("⚠️ เกิดข้อผิดพลาด: " + err);
        }
    }

    function initUploadZone() {
        const zone = document.getElementById("uploadDropZone");
        const input = document.getElementById("uploadFileInput");
        const listEl = document.getElementById("uploadFileList");
        if (!zone || !input) return;

        function setFiles(fileList) {
            state.selectedUploadFiles = Array.from(fileList || []);
            if (listEl) {
                listEl.innerHTML = state.selectedUploadFiles
                    .map((f) => `<span class="upload-file-chip">🖼️ ${escapeHtml(f.name)}</span>`)
                    .join("");
            }
        }

        zone.addEventListener("click", () => input.click());
        input.addEventListener("change", () => setFiles(input.files));
        zone.addEventListener("dragover", (e) => {
            e.preventDefault();
            zone.classList.add("dragover");
        });
        zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
        zone.addEventListener("drop", (e) => {
            e.preventDefault();
            zone.classList.remove("dragover");
            if (e.dataTransfer && e.dataTransfer.files) {
                setFiles(e.dataTransfer.files);
            }
        });
    }

    function initKeyboardShortcuts() {
        document.addEventListener("keydown", (e) => {
            const overlay = document.getElementById("cloudEditorOverlay");
            if (!overlay || !overlay.classList.contains("open")) return;
            const tag = (e.target && e.target.tagName) || "";
            const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                saveDocumentToCloud();
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !inInput) {
                e.preventDefault();
                undo();
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !inInput) {
                e.preventDefault();
                redo();
            } else if (e.key === "Delete" && !inInput && state.selectedId) {
                deleteSelectedBubble();
            }
        });
    }

    document.addEventListener("DOMContentLoaded", () => {
        setupPointerEvents();
        bindInspectorInputs();
        initUploadZone();
        initKeyboardShortcuts();
        refreshDocsCount();

        // Deep-link support: /doc/{doc_id} or ?doc={doc_id}
        const pathMatch = window.location.pathname.match(/^\/doc\/([a-zA-Z0-9_-]+)$/);
        const urlParams = new URLSearchParams(window.location.search);
        const docId = pathMatch ? pathMatch[1] : urlParams.get("doc");
        if (docId) {
            loadAndOpen(docId, 0);
        }
    });

    window.CloudEditor = {
        openDocument,
        closeEditor,
        loadAndOpen,
        openLibraryModal,
        closeLibraryModal,
        copyDocUrl,
        deleteDoc,
        uploadAndCreateDoc,
        openFromReaderPages,
        saveDocumentToCloud,
        switchPage,
        prevPage: () => switchPage(state.pageIndex - 1),
        nextPage: () => switchPage(state.pageIndex + 1),
        setMode,
        toggleCompare: () => {
            state.compareOriginal = !state.compareOriginal;
            loadCurrentPage();
        },
        zoomIn: () => {
            state.zoom = Math.min(2.4, +(state.zoom + 0.2).toFixed(2));
            applyZoom();
            renderStage();
        },
        zoomOut: () => {
            state.zoom = Math.max(0.5, +(state.zoom - 0.2).toFixed(2));
            applyZoom();
            renderStage();
        },
        zoomFit: () => {
            state.zoom = 1.0;
            applyZoom();
            renderStage();
        },
        undo,
        redo,
        copyShareLink,
        exportDocument,
        retranslateSelected,
        deleteSelectedBubble,
    };
})();
