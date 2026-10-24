"""
End-to-end check of wallet sign-in on an emulated iPhone (Playwright WebKit).

  python3 scripts/e2e/rabby_wallet_browser.py [base_url]

1. Inside a wallet's browser: a stub provider (isRabby: true, EIP-6963
   announce as io.rabby) is present and the page loads with
   /?connect=injected&return=/how-it-works. The account request must be
   made without any tap, and the SIWE signature must be accepted by the
   server, landing on the return path signed in.
   The sheet keeps the original "Open in your wallet app" list; the Rabby row
   says Connect (MetaMask does not, though Rabby sets isMetaMask), and there
   is no "(this browser)" panel and no "No wallet can be reached" line.
2. Same, but the wallet ignores a request made without a tap: after "Start
   over", tapping the Rabby row connects and completes.
3. Safari, no provider: the original list with "No wallet can be reached"
   above it; Open in Rabby links to Rabby's open-dapp link with the marker.

The signature comes from a fixed throwaway test key (no funds), so every run
signs in the same single test account.
"""
import asyncio, hashlib, json, subprocess, sys
from urllib.parse import urlparse
from pathlib import Path
from playwright.async_api import async_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080"
ROOT = Path(__file__).resolve().parents[2]
SHOTS = Path("/tmp/browser/rabby/screens"); SHOTS.mkdir(parents=True, exist_ok=True)
KEY = "0x" + hashlib.sha256(b"temp-agency-e2e-wallet-browser-v1").hexdigest()

def signer(*args: str) -> str:
    out = subprocess.run(["bun", str(ROOT / "scripts/e2e/sign-message.ts"), KEY, *args], cwd=ROOT, capture_output=True, text=True, timeout=30)
    if out.returncode != 0: raise RuntimeError(out.stderr)
    return out.stdout.strip()

ADDRESS = signer("address")

STUB = """
(() => {
  const address = %(address)s;
  const ignoreUntapped = %(ignore)s;
  const rejectSign = %(reject)s;
  const calls = (window.__walletCalls = JSON.parse(sessionStorage.getItem("__walletCalls") || "[]"));
  const log = (m) => { calls.push(m); sessionStorage.setItem("__walletCalls", JSON.stringify(calls)); };
  let asked = 0;
  const provider = {
    isRabby: true, isMetaMask: true,
    on() {}, removeListener() {},
    async request({ method, params }) {
      log(method);
      if (method === "eth_requestAccounts") {
        asked += 1;
        if (ignoreUntapped && asked === 1) return new Promise(() => {});
        return [address];
      }
      if (method === "eth_accounts") return asked ? [address] : [];
      if (method === "eth_chainId") return "0x1";
      if (method === "personal_sign") {
        if (rejectSign) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
        return window.__sign(params[0]);
      }
      if (method === "wallet_revokePermissions") return null;
      throw Object.assign(new Error("Unsupported " + method), { code: 4200 });
    },
  };
  window.ethereum = provider;
  const info = { uuid: "5f1e3c2a-8b4d-4e6f-9a1b-2c3d4e5f6a7b", name: "Rabby Wallet", rdns: "io.rabby", icon: "data:image/svg+xml,%%3Csvg xmlns='http://www.w3.org/2000/svg'/%%3E" };
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
  window.dispatchEvent(new Event("ethereum#initialized"));
})();
"""

WALLETS = ["MetaMask", "Rabby Wallet", "Rainbow", "Coinbase Wallet", "Phantom", "Trust Wallet", "OKX Wallet"]

async def wallet_browser(pw, device, ignore: bool, tag: str):
    browser = await pw.webkit.launch(headless=True)
    ctx = await browser.new_context(**device)
    page = await ctx.new_page()
    errors = []
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.expose_function("__sign", lambda msg_hex: signer(msg_hex))
    await page.add_init_script(STUB % {"address": json.dumps(ADDRESS), "ignore": "true" if ignore else "false", "reject": "false"})
    await page.goto(f"{BASE}/?connect=injected&return=/how-it-works", wait_until="domcontentloaded")
    if ignore:
        await page.get_by_text("Open in your wallet app").wait_for(timeout=20000)
        assert await page.get_by_text("(this browser)").count() == 0
        assert await page.get_by_text("No wallet can be reached").count() == 0
        metamask = page.get_by_role("link", name="MetaMask Open in MetaMask ↗")
        assert await metamask.count() == 1, "MetaMask row must stay a link: Rabby sets isMetaMask too"
        start_over = page.get_by_role("button", name="Start over")
        await start_over.wait_for(timeout=20000)
        await page.screenshot(path=str(SHOTS / f"{tag}_waiting.png"))
        calls_before = await page.evaluate("window.__walletCalls.slice()")
        assert "eth_requestAccounts" in calls_before, calls_before
        await start_over.click()
        row = page.get_by_role("button", name="Rabby Wallet Connect")
        await row.wait_for(timeout=5000)
        await page.screenshot(path=str(SHOTS / f"{tag}_list.png"))
        await row.click()
    await page.wait_for_url(lambda u: urlparse(u).path == "/how-it-works", timeout=60000)
    await page.wait_for_load_state("networkidle")
    calls = await page.evaluate("window.__walletCalls.slice()")
    chip = page.get_by_role("button", name=f"{ADDRESS[:6]}…{ADDRESS[-4:]}".lower()).first
    await chip.wait_for(timeout=20000)
    await page.screenshot(path=str(SHOTS / f"{tag}_signed_in.png"))
    print(f"[{tag}] calls: {calls}")
    print(f"[{tag}] landed on {page.url}, signed in as {ADDRESS.lower()}")
    assert calls and calls[0] == "eth_requestAccounts", calls
    assert "personal_sign" in calls
    bad = [e for e in errors if "EventEmitter" in e or "Unhandled" in e]
    assert not bad, bad
    await browser.close()

async def rejected(pw, device):
    browser = await pw.webkit.launch(headless=True)
    ctx = await browser.new_context(**device)
    page = await ctx.new_page()
    await page.add_init_script(STUB % {"address": json.dumps(ADDRESS), "ignore": "false", "reject": "true"})
    await page.goto(f"{BASE}/?connect=injected", wait_until="domcontentloaded")
    line = page.get_by_role("alert").filter(has_text="You cancelled in Rabby Wallet")
    await line.first.wait_for(timeout=20000)
    print("[reject] red line:", (await line.first.inner_text()).strip())
    await page.screenshot(path=str(SHOTS / "reject.png"))
    await browser.close()

async def safari(pw, device):
    browser = await pw.webkit.launch(headless=True)
    ctx = await browser.new_context(**device)
    page = await ctx.new_page()
    await page.goto(f"{BASE}/?connect=1&next=/how-it-works", wait_until="domcontentloaded")
    await page.get_by_text("Open in your wallet app").wait_for(timeout=20000)
    await page.get_by_text("No wallet can be reached from this browser.", exact=False).wait_for(timeout=5000)
    for name in WALLETS:
        await page.get_by_text(name, exact=True).first.wait_for(timeout=5000)
    installs = await page.get_by_role("link", name="Don’t have it? Install").count()
    assert installs == len(WALLETS), installs
    open_rabby = page.get_by_role("link", name="Rabby Wallet Open in Rabby ↗")
    href = await open_rabby.get_attribute("href")
    print("[safari] Open in Rabby goes to:", href)
    assert href.startswith("https://go.rabby.io/mobile/?_cmd=open-dapp&dapp="), href
    assert "connect%3Dinjected" in href and "return%3D%252Fhow-it-works" in href, href
    await page.screenshot(path=str(SHOTS / "safari_list.png"))
    print(f"[safari] original list: {len(WALLETS)} wallets, {installs} Install links")
    await browser.close()

async def main():
    async with async_playwright() as pw:
        device = pw.devices["iPhone 13"]
        await wallet_browser(pw, device, ignore=False, tag="auto")
        await wallet_browser(pw, device, ignore=True, tag="tap")
        await rejected(pw, device)
        await safari(pw, device)
    print("ALL PASSED")

asyncio.run(main())
