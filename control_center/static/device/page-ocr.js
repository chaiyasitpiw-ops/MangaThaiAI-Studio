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
        if (height <= 2048 && width <= 4096) {
            canvas.width = width;
            canvas.height = height;
            canvas.getContext('2d').drawImage(image, 0, 0);
            const { data } = await worker.recognize(canvas);
            return data.text.trim().split(/\n\s*\n/).filter(Boolean);
        }

        // Limit both canvas dimensions and memory on mobile devices.
        const scale = Math.min(1, 4096 / width);
        canvas.width = Math.max(1, Math.round(width * scale));
        const paragraphs = [];
        for (let start = 0; start < height; start += 1792) {
            const end = Math.min(start + 1792, height);
            const top = Math.max(0, start - 128);
            const bottom = Math.min(height, end + 128);
            canvas.height = Math.max(1, Math.round((bottom - top) * scale));
            canvas.getContext('2d').drawImage(image, 0, top, width, bottom - top, 0, 0, canvas.width, canvas.height);
            const { data } = await worker.recognize(canvas);
            const yScale = (bottom - top) / canvas.height;
            for (const paragraph of data.paragraphs) {
                const lines = paragraph.lines.filter(line => {
                    const middle = top + (line.bbox.y0 + line.bbox.y1) * yScale / 2;
                    return middle >= start && middle < end;
                });
                const text = lines.map(line => line.text.trim()).join(' ').trim();
                if (text) paragraphs.push(text);
            }
        }
        return paragraphs;
    } finally {
        canvas.width = canvas.height = 0;
    }
}
