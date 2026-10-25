"""
Saved Home Screen app (standalone display) on an emulated iPhone, WebKit,
signing in with Rabby over the real WalletConnect relay.

  python3 scripts/e2e/saved_app_rabby.py [base_url]

The page is made to report display-mode: standalone and navigator.standalone.
A stand-in wallet (scripts/e2e/wc-test-wallet.ts, throwaway key, no funds)
pairs with the wc: link the page hands to Rabby.

1. Layout: the original "Open in your wallet app" list (MetaMask, Rabby,
   Rainbow, Coinbase, Phantom, Trust, OKX), each with "Don't have it?
   Install"; no "this browser" panel and no "Approve in Rabby" block.
2. Mainnet only: the wallet approves an account on eip155:1 only. The page
   must sign on eip155:1, name chain 1 in the message, and land signed in.
3. Non-mainnet only: the wallet approves an account on eip155:42161 only
   (as Rabby's fallback approves just its current chain). Before the fix this
   failed with "Missing or invalid. request() chainId: eip155:1". The page
   must sign on eip155:42161 and land signed in.
4. iOS closed the app mid-way: the page is reloaded while the wallet is
   still signing; the reopened page restores the session, asks again, and
   finishes.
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

WALLETS = ["MetaMask", "Rabby Wallet", "Rainbow", "Coinbase Wallet", "Phantom", "Trust Wallet", "OKX Wallet"]

def start_wallet(tag: str, chain: int, late_first: bool = False):
    uri_file = WORK / f"{tag}.uri"; log_file = WORK / f"{tag}.log"
    for f in (uri_file, log_file):
        if f.exists(): f.unlink()
    args = ["bun", str(ROOT / "scripts/e2e/wc-test-wallet.ts"), str(uri_file), KEY, str(log_file), "--chain", str(chain)]
    if late_first: args.append("--late-first-sign")
    proc = subprocess.Popen(args, cwd=ROOT, stdout=open(WORK / f"{tag}.out", "w"), stderr=subprocess.STDOUT)
    return proc, uri_file, log_file

def wallet_log(log_file: Path) -> str:
    return log_file.read_text() if log_file.exists() else ""

async def wait_log(log_file: Path, test, what: str, timeout: float = 60):
    t = time.time()
    while time.time() - t < timeout:
        if test(wallet_log(log_file)): return
        await asyncio.sleep(0.3)
    raise AssertionError(f"wallet never logged {what}: {wallet_log(log_file)!r}")

async def new_page(pw, device):
    browser = await pw.webkit.launch(headless=True)
    ctx = await browser.new_context(**device)
    page = await ctx.new_page()
    errors, infos = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: infos.append(m.text) if "[wallet]" in m.text else None)
    if os.environ.get("E2E_DEBUG"):
        page.on("console", lambda m: m.type in ("error", "warning") and print("    console", m.text[:160]))
    await page.add_init_script(STANDALONE)
    return browser, page, errors, infos

async def start_pairing(page):
    await page.goto(f"{BASE}/?connect=1&next=/how-it-works", wait_until="domcontentloaded")
    rabby = page.get_by_role("button", name="Rabby Wallet Open in Rabby ↗")
    await rabby.wait_for(timeout=20000)
    await rabby.click()
    t = time.time()
    while time.time() - t < 30:
        links = await page.evaluate("JSON.parse(sessionStorage.getItem('__walletLinks') || '[]')")
        if links: break
        await asyncio.sleep(0.3)
    href = links[0]
    assert href.startswith("rabby://wc?uri="), href
    uri = urllib.parse.unquote(href.split("uri=", 1)[1])
    assert uri.startswith("wc:"), uri
    print("  pairing link handed to Rabby:", href[:60] + "…")
    return uri

async def layout(pw, device):
    browser, page, _, _ = await new_page(pw, device)
    await page.goto(f"{BASE}/?connect=1", wait_until="domcontentloaded")
    await page.get_by_text("Open in your wallet app").wait_for(timeout=20000)
    for name in WALLETS:
        await page.get_by_text(name, exact=True).first.wait_for(timeout=5000)
    installs = await page.get_by_role("link", name="Don’t have it? Install").count()
    assert installs == len(WALLETS), installs
    for gone in ["Approve in Rabby, then come back here", "(this browser)", "Wallet in this browser"]:
        assert await page.get_by_text(gone).count() == 0, gone
    await page.screenshot(path=str(WORK / "layout.png"))
    print(f"[layout] original list: {len(WALLETS)} wallets, {installs} Install links, no saved-app or this-browser panel")
    await browser.close()

async def round_trip(pw, device, chain: int):
    tag = f"chain{chain}"
    proc, uri_file, log_file = start_wallet(tag, chain)
    browser, page, errors, infos = await new_page(pw, device)
    try:
        uri = await start_pairing(page)
        await page.evaluate("window.__setVisible(false)")  # the holder is in Rabby now
        uri_file.write_text(uri)
        await wait_log(log_file, lambda l: "approved" in l, "approved")
        line = page.get_by_text("Rabby Wallet approved", exact=False)
        await line.first.wait_for(timeout=60000)
        print(f"[{tag}] sheet shows:", (await line.first.inner_text())[:200])
        await page.screenshot(path=str(WORK / f"{tag}_approved_line.png"))
        await wait_log(log_file, lambda l: "\nsigned" in l, "signed", 90)
        await page.evaluate("window.__setVisible(true)")  # back in the saved app
        await page.wait_for_url(lambda u: urlparse(u).path == "/how-it-works", timeout=60000)
        await page.screenshot(path=str(WORK / f"{tag}_signed_in.png"))
        log = wallet_log(log_file)
        print(f"[{tag}] wallet log:", log.strip().replace("\n", " | "))
        print(f"[{tag}] page log:", [i for i in infos][-1:] )
        assert f"request personal_sign on eip155:{chain}" in log, log
        assert not [e for e in errors if "Missing or invalid" in e or "EventEmitter" in e], errors
        print(f"[{tag}] signed on eip155:{chain}; saved app finished SIWE and landed on", page.url)
    finally:
        proc.kill(); await browser.close()

async def resume_after_reload(pw, device):
    proc, uri_file, log_file = start_wallet("reload", 1, late_first=True)
    browser, page, _, _ = await new_page(pw, device)
    try:
        uri = await start_pairing(page)
        uri_file.write_text(uri)
        await wait_log(log_file, lambda l: "approved" in l, "approved")
        await wait_log(log_file, lambda l: "holding first personal_sign" in l, "holding", 90)
        await page.reload(wait_until="domcontentloaded")  # iOS closed and reopened the saved app
        try:
            await wait_log(log_file, lambda l: l.count("\nsigned") >= 2, "a second signature", 60)
        except AssertionError:
            await page.screenshot(path=str(WORK / "reload_stuck.png"))
            raise
        await page.wait_for_url(lambda u: urlparse(u).path == "/how-it-works", timeout=60000)
        print("[reload] wallet log:", wallet_log(log_file).strip().replace("\n", " | "))
        print("[reload] pending session resumed on load; landed on", page.url)
    finally:
        proc.kill(); await browser.close()

async def fast_tap(pw, device):
    """Tap Rabby before the pairing settings have arrived: it must still pair
    (rabby://wc?uri=...), never open the site in Rabby's own browser tab."""
    browser, page, errors, _ = await new_page(pw, device)
    opened_rabby_browser = []
    async def slow(route):
        await asyncio.sleep(4)
        await route.continue_()
    await page.route("**/_serverFn/**", slow)
    await page.route("https://go.rabby.io/**", lambda r: (opened_rabby_browser.append(r.request.url), r.abort()))
    try:
        await page.goto(f"{BASE}/?connect=1", wait_until="domcontentloaded")
        rabby = page.get_by_role("button", name="Rabby Wallet Open in Rabby ↗")
        await rabby.wait_for(timeout=20000)
        assert await page.locator('a[href*="go.rabby.io"]').count() == 0, "saved app offers the open-in-Rabby-browser link"
        await rabby.click()
        t = time.time(); links = []
        while time.time() - t < 30:
            links = await page.evaluate("JSON.parse(sessionStorage.getItem('__walletLinks') || '[]')")
            if links: break
            await asyncio.sleep(0.3)
        assert links and links[0].startswith("rabby://wc?uri="), links
        assert not opened_rabby_browser, opened_rabby_browser
        assert all("go.rabby.io" not in l for l in links), links
        print("[fast-tap] tap before settings arrived still pairs:", links[0][:40] + "…", "| Rabby browser link never used")
    finally:
        await browser.close()

async def main():
    async with async_playwright() as pw:
        device = pw.devices["iPhone 13"]
        only = os.environ.get("ONLY")
        if only in (None, "layout"): await layout(pw, device)
        if only in (None, "fast"): await fast_tap(pw, device)
        if only in (None, "chain1"): await round_trip(pw, device, 1)
        if only in (None, "chain42161"): await round_trip(pw, device, 42161)
        if only in (None, "reload"): await resume_after_reload(pw, device)
    print("ALL PASSED")

asyncio.run(main())
