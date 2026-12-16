import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { newSignalKey, sha256Hex, signalBodyKind, SIGNAL_MAX_BODY_BYTES, SIGNAL_RATE_PER_MINUTE } from "@/domain/signal-intake";
import { receiveSignal, type SignalEventInsert, type SignalIntakeDeps, type SignalKeyRow } from "@/lib/signal-intake.server";

const NOW = Date.parse("2026-12-14T10:00:30Z");

async function setup(opts: { revoked?: boolean; sourceEnabled?: boolean | null; sourceId?: string | null } = {}) {
  const key = newSignalKey();
  const row: SignalKeyRow = { id: "k1", keyHash: await sha256Hex(key), sourceId: opts.sourceId ?? null, revokedAt: opts.revoked ? "2026-12-01T00:00:00Z" : null };
  const events: SignalEventInsert[] = [];
  const touched: string[] = [];
  const deps: SignalIntakeDeps = {
    findKey: async (hash) => (hash === row.keyHash ? row : null),
    sourceEnabled: async () => (opts.sourceEnabled === undefined ? true : opts.sourceEnabled),
    countSince: async (keyId, since) => events.filter((e) => e.keyId === keyId && e.receivedAt >= since).length,
    insertEvent: async (e) => {
      if (e.fingerprint !== null && events.some((x) => x.fingerprint === e.fingerprint)) return "duplicate";
      events.push(e);
      return "ok";
    },
    touchKey: async (id) => { touched.push(id); },
  };
  const send = (over: Partial<{ key: string; contentType: string | null; body: string; declaredBytes: number | null; now: number }> = {}) =>
    receiveSignal(deps, { key, contentType: "text/plain; charset=utf-8", declaredBytes: null, body: "OptiTrade alert text", now: NOW, ...over });
  return { key, events, touched, send };
}

describe("TradingView alert intake", () => {
  it("stores an authorized plain-text alert unchanged and quarantines it when no symbol can be read", async () => {
    const t = await setup();
    const r = await t.send({ body: "  BUY btc ??? \n" });
    expect(r).toEqual({ http: 202, status: "quarantined", reason: "fields_not_found" });
    expect(t.events[0]?.parsed).toMatchObject({ symbol: null, direction: "buy" });
    expect(t.events).toHaveLength(1);
    expect(t.events[0]?.rawBody).toBe("  BUY btc ??? \n");
    expect(t.touched).toEqual(["k1"]);
  });

  it("stores an authorized JSON alert", async () => {
    const t = await setup();
    const r = await t.send({ contentType: "application/json", body: '{"a":1}' });
    expect(r.status).toBe("quarantined");
    expect(t.events[0]?.rawBody).toBe('{"a":1}');
  });

  it("files a readable alert as accepted for review, with its stated fields and its original text", async () => {
    const t = await setup();
    const body = '{"ticker":"BINANCE:BTCUSDT","action":"buy","price":"65000.5","interval":"15","timenow":"2026-12-14T10:00:10Z"}';
    const r = await t.send({ contentType: "application/json", body });
    expect(r).toEqual({ http: 202, status: "accepted", reason: "parsed" });
    expect(t.events[0]?.rawBody).toBe(body);
    expect(t.events[0]?.parsed).toMatchObject({ symbol: "BTCUSDT", exchange: "BINANCE", direction: "buy", timeframe: "15", fields: { price: 65000.5 } });
  });

  it("quarantines a readable alert whose own fire time is old or in the future", async () => {
    const t = await setup();
    const old = await t.send({ contentType: "application/json", body: '{"ticker":"ETHUSD","action":"sell","timenow":"2026-12-14T09:50:00Z"}' });
    expect(old).toMatchObject({ status: "quarantined", reason: "stale" });
    const ahead = await t.send({ contentType: "application/json", body: '{"ticker":"ETHUSD","action":"sell","timenow":"2026-12-14T10:30:00Z"}' });
    expect(ahead).toMatchObject({ status: "quarantined", reason: "future_dated" });
  });

  it("an intake result carries a review status and nothing an order could be built from", async () => {
    const t = await setup();
    const r = await t.send({ contentType: "application/json", body: '{"ticker":"SOLUSD","action":"buy","contracts":5,"price":150}' });
    expect(Object.keys(r).sort()).toEqual(["http", "reason", "status"]);
  });

  it("refuses an unknown address with 401 and never keeps its message", async () => {
    const t = await setup();
    const r = await t.send({ key: newSignalKey(), body: "secret-looking text" });
    expect(r.http).toBe(401);
    expect(t.events).toHaveLength(1);
    expect(t.events[0]).toMatchObject({ keyId: null, status: "rejected", reason: "unauthorized", rawBody: null });
  });

  it("refuses a malformed address and a revoked address", async () => {
    const t = await setup();
    expect((await t.send({ key: "short" })).http).toBe(401);
    const revoked = await setup({ revoked: true });
    expect((await revoked.send()).http).toBe(401);
    expect(revoked.events[0]?.keyId).toBeNull();
  });

  it("rejects an oversized message without keeping it", async () => {
    const t = await setup();
    const r = await t.send({ body: "x".repeat(SIGNAL_MAX_BODY_BYTES + 1) });
    expect(r).toMatchObject({ http: 413, status: "rejected", reason: "too_large" });
    expect(t.events[0]?.rawBody).toBeNull();
    expect((await t.send({ body: "", declaredBytes: SIGNAL_MAX_BODY_BYTES + 1 })).reason).toBe("too_large");
  });

  it("rejects an unsupported content type and an empty message", async () => {
    const t = await setup();
    expect(await t.send({ contentType: "application/x-www-form-urlencoded" })).toMatchObject({ http: 415, reason: "unsupported_content_type" });
    expect(await t.send({ contentType: null })).toMatchObject({ http: 415 });
    expect(await t.send({ body: "   " })).toMatchObject({ http: 400, reason: "empty_body" });
    expect(t.events.every((e) => e.status === "rejected")).toBe(true);
  });

  it("quarantines malformed JSON and keeps the text", async () => {
    const t = await setup();
    const r = await t.send({ contentType: "application/json", body: "{not json" });
    expect(r).toMatchObject({ http: 202, status: "quarantined", reason: "malformed_json" });
    expect(t.events[0]?.rawBody).toBe("{not json");
  });

  it("logs a repeat of the same message in the same minute as a duplicate", async () => {
    const t = await setup();
    await t.send();
    const again = await t.send({ now: NOW + 5_000 });
    expect(again).toMatchObject({ status: "duplicate", reason: "duplicate" });
    expect(t.events.map((e) => e.status)).toEqual(["quarantined", "duplicate"]);
    const later = await t.send({ now: NOW + 120_000 });
    expect(later.status).toBe("quarantined");
  });

  it("rejects alerts for a strategy that is off or missing", async () => {
    const off = await setup({ sourceId: "optitrade_v1", sourceEnabled: false });
    expect(await off.send()).toMatchObject({ status: "rejected", reason: "source_disabled" });
    const missing = await setup({ sourceId: "gone", sourceEnabled: null });
    expect((await missing.send()).reason).toBe("source_disabled");
  });

  it("rejects past the per-minute cap", async () => {
    const t = await setup();
    for (let i = 0; i < SIGNAL_RATE_PER_MINUTE; i += 1) await t.send({ body: `alert ${i}` });
    const r = await t.send({ body: "one more" });
    expect(r).toMatchObject({ http: 429, status: "rejected", reason: "rate_limited" });
    expect(t.events.at(-1)?.rawBody).toBeNull();
  });

  it("reads the content type TradingView sends", () => {
    expect(signalBodyKind("application/json; charset=utf-8")).toBe("json");
    expect(signalBodyKind("text/plain")).toBe("text");
    expect(signalBodyKind("text/html")).toBeNull();
  });

  it("intake modules import no order, paper, proposal or credential code", () => {
    const banned = /paper|approval|proposal|positions|kraken|robinhood|kalshi|credential|confirm|order|venue|desk|funds|go-live|trading-state/i;
    for (const file of ["src/lib/signal-intake.server.ts", "src/lib/signal-intake.functions.ts", "src/domain/signal-intake.ts", "src/domain/signal-parse.ts", "src/routes/api/public/tradingview/$key.ts"]) {
      const imports = [...readFileSync(file, "utf8").matchAll(/(?:from|import\()\s*["']([^"']+)["']/g)].map((m) => m[1] ?? "");
      expect(imports.filter((p) => banned.test(p)), file).toEqual([]);
    }
  });
});
