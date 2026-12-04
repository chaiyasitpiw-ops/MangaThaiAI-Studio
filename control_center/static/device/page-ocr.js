// The overlap provides context around lines that straddle two adjacent bands.
// A line belongs to the band containing its vertical midpoint.
export async function loadPageImage(url) {
    const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw Error('โหลดภาพไม่ได้');
    const objectUrl = URL.createObjectURL(await response.blob());
    const image = new Image();

    try {
        image.src = objectUrl;
        await image.decode();
        return image;
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
}

export async function readPage(worker, source) {
    const image = typeof source === 'string' ? await loadPageImage(source) : source;
    const canvas = document.createElement('canvas');
    try {
        const width = image.naturalWidth;
        const height = image.naturalHeight;
        // A short image fits in one OCR pass; a long one uses overlapping bands.
        const bandHeight = height <= 2048 ? height : 1792;
        // Limit both canvas dimensions and memory on mobile devices.
        const scale = Math.min(1, 4096 / width);
        canvas.width = Math.max(1, Math.round(width * scale));
        const paragraphs = [];
        for (let start = 0; start < height; start += bandHeight) {
            const end = Math.min(start + bandHeight, height);
            const top = Math.max(0, start - 128);
            const bottom = Math.min(height, end + 128);
            canvas.height = Math.max(1, Math.round((bottom - top) * scale));
            canvas.getContext('2d').drawImage(image, 0, top, width, bottom - top, 0, 0, canvas.width, canvas.height);
            const { data } = await worker.recognize(canvas);
            const yScale = (bottom - top) / canvas.height;
            const xScale = width / canvas.width;
            for (const paragraph of data.paragraphs || []) {
                const lines = paragraph.lines.filter(line => {
                    const middle = top + (line.bbox.y0 + line.bbox.y1) * yScale / 2;
                    return middle >= start && middle < end && line.text.trim();
                });
                if (!lines.length) continue;
                const boxes = lines.map(line => line.bbox);
                paragraphs.push({
                    text: lines.map(line => line.text.trim()).join(' '),
                    box: {
                        left: Math.min(...boxes.map(box => box.x0)) * xScale,
                        right: Math.max(...boxes.map(box => box.x1)) * xScale,
                        top: top + Math.min(...boxes.map(box => box.y0)) * yScale,
                        bottom: top + Math.max(...boxes.map(box => box.y1)) * yScale,
                    },
                    lineCount: lines.length,
                });
            }
            if (!data.paragraphs?.length && data.text.trim()) {
                if (height > bandHeight) throw Error('อ่านตำแหน่งข้อความภาพยาวไม่ได้');
                paragraphs.push({text: data.text.trim(), box: null});
            }
        }
        return paragraphs;
    } finally {
        canvas.width = canvas.height = 0;
    }
}
