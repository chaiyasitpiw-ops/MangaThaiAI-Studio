"""Run the reader in mobile WebKit against a second origin and real OCR/MT models."""
import re
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import expect, sync_playwright


class MangaHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()


@contextmanager
def serve(directory, handler=SimpleHTTPRequestHandler):
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(handler, directory=str(directory))) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            worker.join()


def create_manga(root):
    series = root / "series" / "sample"
    chapter = series / "chapter" / "2"
    chapter.mkdir(parents=True)
    (series / "index.html").write_text(
        '<main><a href="chapter/1/">Chapter 1</a><a href="chapter/2/">Chapter 2</a></main>'
    )
    (chapter / "index.html").write_text(
        '<main class="reading-content"><img src="first.png"><img data-src="second.png"></main>'
    )
    font = ImageFont.truetype("DejaVuSans.ttf", 60)
    for filename, dialogue in [("first.png", "Thank you."), ("second.png", "I love you.")]:
        image = Image.new("RGB", (700, 220), "white")
        ImageDraw.Draw(image).text((40, 60), dialogue, font=font, fill="black")
        image.save(chapter / filename)


def run():
    device = Path(__file__).resolve().parents[1] / "control_center/static/device"
    with TemporaryDirectory() as tmp, serve(device) as app, serve(tmp, MangaHandler) as source:
        create_manga(Path(tmp))
        with sync_playwright() as playwright:
            browser = playwright.webkit.launch()
            page = browser.new_page(**playwright.devices["iPhone 13"])
            page.on("pageerror", lambda error: print("Page error", error, flush=True))
            page.on("requestfailed", lambda req: print("Request failed", req.url.split("?")[0], req.failure, flush=True))
            page.goto(app)
            query = page.locator("#query")
            query.fill(f"{source}/missing/")
            query.press("Enter")
            expect(page.locator("#status")).to_contain_text("ลองเลือกภาพจากเครื่อง")
            expect(page.locator("#translate")).to_be_disabled()

            query.fill(f"{source}/series/sample/")
            query.press("Enter")
            chapters = page.locator("#pages select")
            chosen = f"{source}/series/sample/chapter/2/"
            expect(chapters.locator("option", has_text=re.compile("2"))).to_have_attribute("value", chosen)
            chapters.select_option(chosen)
            expect(page.locator("#pages article img")).to_have_count(2)
            page.locator("#language").select_option("eng")
            page.locator("#translate").click()
            page.wait_for_function("!document.querySelector('#translate').disabled", timeout=900000)
            results = page.locator("#pages article p")
            print("Status and translations:", page.locator("#status").inner_text(), results.all_inner_texts(), flush=True)
            expect(results.nth(0)).to_contain_text("ขอบคุณ")
            expect(results.nth(1)).to_contain_text(re.compile("รัก.*(คุณ|เธอ)"))
            browser.close()


if __name__ == "__main__":
    run()
