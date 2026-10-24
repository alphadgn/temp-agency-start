"""
Saved Home Screen app (standalone display) on an emulated iPhone, WebKit.

  python3 scripts/e2e/saved_app_rabby.py [base_url]

The page is made to report display-mode: standalone and navigator.standalone.
1. The sheet leads with "Approve in Rabby, then come back here"; "Open TEMP
   Agency inside Rabby's browser" is secondary, with the stays-signed-out note.
2. Return path: tapping the primary button pairs over the real WalletConnect
   relay with a stand-in wallet (scripts/e2e/wc-test-wallet.ts). The page is
   hidden while the wallet approves and signs, then made visible again
   (visibilitychange); it must finish SIWE itself and land signed in.
3. iOS closed the app mid-way: the page is reloaded while the wallet is
   still signing; that answer is lost, so the reopened page must restore the
   stored session on load, ask for the signature again and finish.
"""
import asyncio, hashlib, os, subprocess, sys, time, urllib.parse
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080"
ROOT = Path(__file__).resolve().parents[2]
WORK = Path("/tmp/browser/saved-app"); WORK.mkdir(parents=True, exist_ok=True)
KEY = "0x" + hashlib.sha256(b"temp-agency-e2e-wallet-browser-v1").hexdigest()

STANDALONE = """
(() => {
  const real = window.matchMedia ? window.matchMedia.bind(window) : null;
  window.matchMedia = (q) => q.includes("display-mode: standalone")
    ? { matches: true, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }
    : real(q);
  Object.defineProperty(navigator, "standalone", { get: () => true });
  window.__openWalletApp = (href) => {
    const all = JSON.parse(sessionStorage.getItem("__walletLinks") || "[]");
    all.push(href);
    sessionStorage.setItem("__walletLinks", JSON.stringify(all));
  };
  window.__setVisible = (v) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (v ? "visible" : "hidden") });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => !v });
    document.dispatchEvent(new Event("visibilitychange"));
  };
})();
"""

def start_wallet(tag: str, ignore_first: bool):
    uri_file = WORK / f"{tag}.uri"; log_file = WORK / f"{tag}.log"
    for f in (uri_file, log_file):
        if f.exists(): f.unlink()
    args = ["bun", str(ROOT / "scripts/e2e/wc-test-wallet.ts"), str(uri_file), KEY, str(log_file)]
    if ignore_first: args.append("--late-first-sign")
    proc = subprocess.Popen(args, cwd=ROOT, stdout=open(WORK / f"{tag}.out", "w"), stderr=subprocess.STDOUT)
    return proc, uri_file, log_file

def wallet_log(log_file: Path) -> str:
    return log_file.read_text() if log_file.exists() else ""

async def wait_log(log_file: Path, needle: str, timeout: float = 60):
    t = time.time()
    while time.time() - t < timeout:
        if needle in wallet_log(log_file): return
        await asyncio.sleep(0.3)
    raise AssertionError(f"wallet never logged {needle!r}: {wallet_log(log_file)!r}")

async def new_page(pw, device):
    browser = await pw.webkit.launch(headless=True)
    ctx = await browser.new_context(**device)
    page = await ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    if os.environ.get("E2E_DEBUG"):
        page.on("framenavigated", lambda f: print("    nav", f.url[:100]))
        page.on("console", lambda m: m.type in ("error", "warning") and print("    console", m.text[:160]))
    await page.add_init_script(STANDALONE)
    return browser, page, errors

async def start_pairing(page, uri_file: Path):
    await page.goto(f"{BASE}/?connect=1&next=/how-it-works", wait_until="domcontentloaded")
    primary = page.get_by_role("button", name="Approve in Rabby, then come back here")
    await primary.wait_for(timeout=20000)
    await primary.click()
    again = page.get_by_role("link", name="Open Rabby again")
    await again.wait_for(timeout=30000)
    href = await again.get_attribute("href")
    assert href and href.startswith("rabby://wc?uri="), href
    uri = urllib.parse.unquote(href.split("uri=", 1)[1])
    assert uri.startswith("wc:"), uri
    await page.get_by_text("Approve in Rabby, then switch back to this app.").wait_for(timeout=5000)
    print("  pairing link handed to Rabby:", href[:60] + "…")
    return uri

async def layout(pw, device):
    browser, page, _ = await new_page(pw, device)
    await page.goto(f"{BASE}/?connect=1", wait_until="domcontentloaded")
    await page.get_by_role("button", name="Approve in Rabby, then come back here").wait_for(timeout=20000)
    secondary = page.get_by_role("link", name="Open TEMP Agency inside Rabby’s browser")
    await secondary.wait_for(timeout=5000)
    assert (await secondary.get_attribute("href")).startswith("https://go.rabby.io/mobile/?_cmd=open-dapp&dapp=")
    await page.get_by_text("This saved app stays signed out.").first.wait_for(timeout=5000)
    await page.screenshot(path=str(WORK / "layout.png"))
    print("[layout] primary 'Approve in Rabby, then come back here', secondary in-Rabby link with stays-signed-out note")
    await browser.close()

async def round_trip(pw, device):
    proc, uri_file, log_file = start_wallet("roundtrip", ignore_first=False)
    browser, page, errors = await new_page(pw, device)
    try:
        uri = await start_pairing(page, uri_file)
        await page.evaluate("window.__setVisible(false)")  # the holder is in Rabby now
        uri_file.write_text(uri)
        await wait_log(log_file, "approved")
        await wait_log(log_file, "signed", 90)
        await page.evaluate("window.__setVisible(true)")  # back in the saved app
        await page.wait_for_url(lambda u: urlparse(u).path == "/how-it-works", timeout=60000)
        await page.screenshot(path=str(WORK / "roundtrip_signed_in.png"))
        links = await page.evaluate("JSON.parse(sessionStorage.getItem('__walletLinks') || '[]')")
        print("[round trip] links handed to Rabby:", [l[:40] for l in links])
        assert links[0].startswith("rabby://wc?uri=wc%3A") and "rabby://wc" in links[1:], links
        print("[round trip] wallet:", wallet_log(log_file).split())
        print("[round trip] saved app finished SIWE and landed on", page.url)
        assert not [e for e in errors if "EventEmitter" in e], errors
    finally:
        proc.kill(); await browser.close()

async def resume_after_reload(pw, device):
    proc, uri_file, log_file = start_wallet("reload", ignore_first=True)
    browser, page, errors = await new_page(pw, device)
    try:
        uri = await start_pairing(page, uri_file)
        uri_file.write_text(uri)
        await wait_log(log_file, "approved")
        await wait_log(log_file, "holding first personal_sign", 90)
        await page.reload(wait_until="domcontentloaded")  # iOS closed and reopened the saved app
        try:
            await wait_log(log_file, "signed\nrequest personal_sign\nsigned", 60)
        except AssertionError:
            await page.screenshot(path=str(WORK / "reload_stuck.png"))
            raise
        await page.wait_for_url(lambda u: urlparse(u).path == "/how-it-works", timeout=60000)
        print("[reload] wallet:", wallet_log(log_file).split())
        print("[reload] pending session resumed on load; landed on", page.url)
    finally:
        proc.kill(); await browser.close()

async def main():
    async with async_playwright() as pw:
        device = pw.devices["iPhone 13"]
        await layout(pw, device)
        await round_trip(pw, device)
        await resume_after_reload(pw, device)
    print("ALL PASSED")

asyncio.run(main())
