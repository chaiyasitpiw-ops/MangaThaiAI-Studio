export function setupTabReader(section, onCapture, isBusy) {
    if (!section || !navigator.mediaDevices?.getDisplayMedia) return;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    let stream;
    let revision = 0;
    let capturing = false;

    const help = document.createElement('p');
    help.textContent = 'เปิดต้นฉบับในแท็บอื่น แล้วเลือกแชร์แท็บนั้น เลื่อนไปยังข้อความที่ต้องการแล้วกดจับภาพ ภาพอยู่ในเครื่องจนกว่าจะเปลี่ยนหน้า บน iPhone หรือ iPad ให้เลือกภาพหน้าจอจากเครื่อง';
    const note = document.createElement('output');
    note.setAttribute('aria-live', 'polite');
    function button(text, action) {
        const element = document.createElement('button');
        element.type = 'button';
        element.textContent = text;
        element.onclick = action;
        return element;
    }
    function stop() {
        revision++;
        for (const track of stream?.getTracks() || []) track.stop();
        stream = null;
        video.srcObject = null;
        start.disabled = false;
        capture.disabled = end.disabled = true;
        note.textContent = 'หยุดแชร์แท็บแล้ว';
    }
    const start = button('แปลแท็บที่กำลังอ่าน', async () => {
        if (start.disabled) return;
        start.disabled = true;
        const session = ++revision;
        try {
            const chosen = await navigator.mediaDevices.getDisplayMedia({
                video: { displaySurface: 'browser' }, audio: false,
                selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude'
            });
            if (revision !== session) {
                chosen.getTracks().forEach(track => track.stop());
                return;
            }
            stream = chosen;
            const track = stream.getVideoTracks()[0];
            if (track?.getSettings().displaySurface !== 'browser') {
                stop();
                note.textContent = 'โปรดเลือกแท็บเบราว์เซอร์ที่เปิดต้นฉบับ';
                return;
            }
            track.addEventListener('ended', stop, { once: true });
            video.srcObject = stream;
            end.disabled = false;
            await video.play();
            if (session !== revision) return;
            capture.disabled = false;
            note.textContent = 'กำลังแชร์แท็บ เลื่อนไปยังข้อความที่ต้องการจับภาพ';
        } catch {
            if (session !== revision) return;
            stop();
            note.textContent = 'เปิดการแชร์ไม่ได้ ลองเลือกแท็บอีกครั้งหรือเลือกภาพจากเครื่อง';
        }
    });
    const capture = button('จับภาพที่เห็น', async () => {
        if (capturing || isBusy() || !stream || !video.videoWidth) return;
        const session = revision;
        capturing = true;
        const canvas = document.createElement('canvas');
        try {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            canvas.getContext('2d').drawImage(video, 0, 0);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            if (!blob) throw Error();
            if (revision !== session || isBusy()) return;
            onCapture(URL.createObjectURL(blob));
            note.textContent = 'จับภาพแล้ว กดแปลเป็นไทยบนเครื่อง';
        } catch {
            if (revision === session) note.textContent = 'จับภาพไม่ได้ ลองอีกครั้ง';
        } finally {
            capturing = false;
            canvas.width = canvas.height = 0;
        }
    });
    const end = button('หยุดแชร์แท็บ', stop);
    capture.disabled = end.disabled = true;
    section.append(help, start, capture, end, note);
    window.addEventListener('pagehide', stop);
}
