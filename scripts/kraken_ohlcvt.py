"""
Reads Kraken's published OHLCVT history (support article 360047124832) by HTTP
range requests, without downloading the ~9.5 GB archive: the zip's central
directory is read from the end, then only the wanted CSV entries are fetched.

  python3 scripts/kraken_ohlcvt.py list            # names for XBT/ETH/SOL
  python3 scripts/kraken_ohlcvt.py load            # load into `candles` (needs SUPABASE_DB_URL)

Kept in the repo so the load can be repeated each quarter (2026Q3.zip etc.).
"""
import io, os, sys, zipfile, csv, subprocess, tempfile, time, urllib.request

BASE = "https://assets.kraken.com/marketing/institutions/"
FULL = [BASE + f"Kraken_OHLCVT_Full.zip.part0{i}" for i in range(5)]
UA = {"User-Agent": "Mozilla/5.0 (temp-agency history loader)"}
QUARTERS = [BASE + "Kraken_OHLCVT_2026Q3.zip"]

class RangeFile(io.RawIOBase):
    def __init__(self, urls):
        self.parts = []
        off = 0
        for u in urls:
            req = urllib.request.Request(u, method="HEAD", headers=UA)
            n = int(urllib.request.urlopen(req, timeout=60).headers["Content-Length"])
            self.parts.append((off, n, u))
            off += n
        self.size = off
        self.pos = 0
        self.cache = {}
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos
    def seek(self, o, whence=0):
        self.pos = o if whence == 0 else (self.pos + o if whence == 1 else self.size + o)
        return self.pos
    def _get(self, start, end):  # [start, end)
        out = b""
        for (o, n, u) in self.parts:
            s, e = max(start, o), min(end, o + n)
            if s >= e: continue
            for attempt in range(5):
                try:
                    req = urllib.request.Request(u, headers={**UA, "Range": f"bytes={s-o}-{e-o-1}"})
                    out += urllib.request.urlopen(req, timeout=120).read()
                    break
                except Exception:
                    time.sleep(2 * (attempt + 1))
            else:
                raise IOError("range read failed")
        return out
    def read(self, n=-1):
        if n is None or n < 0: n = self.size - self.pos
        n = min(n, self.size - self.pos)
        if n <= 0: return b""
        BLOCK = 1 << 20
        if n <= BLOCK:
            b0 = self.pos // BLOCK
            key = b0
            if key not in self.cache:
                if len(self.cache) > 64: self.cache.clear()
                self.cache[key] = self._get(b0 * BLOCK, min(self.size, (b0 + 2) * BLOCK))
            buf = self.cache[key]
            rel = self.pos - b0 * BLOCK
            if rel + n <= len(buf):
                data = buf[rel:rel + n]
                self.pos += len(data)
                return data
        data = self._get(self.pos, self.pos + n)
        self.pos += len(data)
        return data
    def readinto(self, b):
        d = self.read(len(b)); b[:len(d)] = d; return len(d)

# Kraken file prefixes -> the app's canonical pair ids.
PAIRS = {"XBTUSD": "XBT/USD", "ETHUSD": "ETH/USD", "SOLUSD": "SOL/USD",
         "XBTUSDC": "XBT/USDC", "ETHUSDC": "ETH/USDC", "SOLUSDC": "SOL/USDC"}
DAY = 86400
# Storage choice: 1d, 4h and 1h to inception for every pair; 15m 2 years,
# 5m 1 year, 1m 90 days for the USDC pairs the desks trade only.
KEEP = {1440: None, 240: None, 60: None, 15: 730 * DAY, 5: 365 * DAY, 1: 90 * DAY}
USDC_ONLY = {15, 5, 1}

def wanted(name):
    base = os.path.basename(name)
    if not base.endswith(".csv") or "_" not in base: return None
    sym, iv = base[:-4].rsplit("_", 1)
    if sym not in PAIRS or not iv.isdigit() or int(iv) not in KEEP: return None
    iv = int(iv)
    if iv in USDC_ONLY and not sym.endswith("USDC"): return None
    return PAIRS[sym], iv

def load_entry(z, info, pair, iv, now):
    cutoff = None if KEEP[iv] is None else now - KEEP[iv]
    rows = []
    with z.open(info) as f:
        for r in csv.reader(io.TextIOWrapper(f, "utf-8")):
            if len(r) < 6: continue
            t = int(float(r[0]))
            if cutoff is not None and t < cutoff: continue
            trades = r[6] if len(r) > 6 else ""
            rows.append((pair, iv, t, r[1], r[2], r[3], r[4], r[5], trades))
    if not rows: return 0
    with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False) as tf:
        w = csv.writer(tf)
        for x in rows: w.writerow(x)
        path = tf.name
    sql = f"""
create temp table _c (pair text, iv int, t bigint, o numeric, h numeric, l numeric, c numeric, v numeric, n text);
\\copy _c from '{path}' csv
insert into public.candles (pair, interval_minutes, open_time, open, high, low, close, volume, trades, source)
select pair, iv, to_timestamp(t), o, h, l, c, v, nullif(n,'')::int, 'kraken_ohlcvt' from _c
on conflict (pair, interval_minutes, open_time) do update
  set open = excluded.open, high = excluded.high, low = excluded.low, close = excluded.close,
      volume = excluded.volume, trades = excluded.trades, source = excluded.source, updated_at = now()
  where public.candles.source = 'trades';
"""
    p = subprocess.run(["psql", os.environ["SUPABASE_DB_URL"], "-v", "ON_ERROR_STOP=1", "-q"], input=sql, text=True, capture_output=True)
    os.unlink(path)
    if p.returncode != 0: raise RuntimeError(p.stderr)
    return len(rows)

def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "list"
    only = sys.argv[2] if len(sys.argv) > 2 else None
    now = int(time.time())
    for urls in ([FULL] + [[q] for q in QUARTERS]):
        z = zipfile.ZipFile(io.BufferedReader(RangeFile(urls), buffer_size=1 << 20))
        for info in z.infolist():
            w = wanted(info.filename)
            if not w: continue
            if only and w[0] != only: continue
            if mode == "list":
                print(urls[0].rsplit("/", 1)[1], info.filename, info.compress_size, w)
            else:
                n = load_entry(z, info, w[0], w[1], now)
                print("loaded", info.filename, n, flush=True)

if __name__ == "__main__":
    main()
