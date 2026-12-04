"""Read a real Chromium tab capture and check the translated test dialogue."""
from pathlib import Path
from shutil import which
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from device_reader import create_manga, serve

reader = Path(__file__).resolve().parents[1] / "control_center/static/device"
with TemporaryDirectory() as tmp, serve(reader) as app, serve(tmp) as origin, sync_playwright() as pw:
    create_manga(Path(tmp))
    browser = pw.chromium.launch(
        executable_path=which("chromium") or which("google-chrome"),
        args=["--auto-select-tab-capture-source-by-title=MangaThai capture test"],
    )
    context = browser.new_context(viewport={"width": 760, "height": 400})
    comic = context.new_page()
    comic.goto(origin + "/series/sample/chapter/2/first.png")
    comic.evaluate("document.title = 'MangaThai capture test'")
    page = context.new_page()
    page.goto(app)
    page.get_by_role("button", name="แปลแท็บที่กำลังอ่าน").click()
    capture = page.get_by_role("button", name="จับภาพที่เห็น")
    expect(capture).to_be_enabled(timeout=30000)
    capture.click()
    page.wait_for_function("document.querySelector('#pages img')?.naturalWidth > 0")
    page.get_by_role("button", name="หยุดแชร์แท็บ").click()
    page.locator("#language").select_option("eng")
    page.locator("#translate").click()
    result = page.locator("#pages article > p:first-of-type")
    page.wait_for_function("!document.querySelector('#translate').disabled", timeout=600000)
    print(page.locator("#status").inner_text(), result.inner_text(), flush=True)
    expect(result).to_contain_text("ขอบคุณ")
    browser.close()
