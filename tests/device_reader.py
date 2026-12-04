"""Exercise the shipped reader and its actual OCR and translation models in WebKit."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from threading import Thread

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1] / "control_center/static/device"
server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(root)))
Thread(target=server.serve_forever, daemon=True).start()
image = Image.new("RGB", (700, 220), "white")
font = ImageFont.truetype("DejaVuSans.ttf", 60)
ImageDraw.Draw(image).text((40, 60), "Thank you.", font=font, fill="black")
buffer = BytesIO()
image.save(buffer, "PNG")
with sync_playwright() as playwright:
    browser = playwright.webkit.launch()
    page = browser.new_page(**playwright.devices["iPhone 13"])
    page.on("requestfailed", lambda request: print("Request failed", request.url.split("?")[0], request.failure, flush=True))
    page.on("pageerror", lambda error: print("Page error", error, flush=True))
    page.goto(f"http://127.0.0.1:{server.server_port}")
    page.locator("#files").set_input_files({"name":"page.png","mimeType":"image/png","buffer":buffer.getvalue()})
    page.locator("#language").select_option("eng")
    page.locator("#translate").click()
    page.wait_for_function("!document.querySelector('#translate').disabled", timeout=900000)
    print(page.locator("#status").inner_text(), flush=True)
    expect(page.locator("#pages article p")).to_contain_text("ขอบคุณ")
    print("Verified image to Thai:", page.locator("#pages article p").inner_text(), flush=True)
    browser.close()
server.shutdown()
