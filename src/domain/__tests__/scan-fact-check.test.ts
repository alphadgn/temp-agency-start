import { describe, expect, it } from "vitest";
import { disconfirmScan, ohlcLastClosedAt, type ScanProvenance } from "../scan-fact-check";
import { evaluateChecklist } from "../scan-checklist";
const now = Date.parse("2026-12-13T14:20:00Z");
const at = (n: number) => new Date(n).toISOString();
const c = { ...evaluateChecklist({ bars4h: [], bars1h: [], bars1d: [], bid: 100, ask: 100.05, isBtc: true, btcReturn: null, futures: "na" }),
  setup: true, lean: "long" as const, price: 100, invalidation: 95, target: 115, checks: [] };
const provenance: ScanProvenance = { tickerReadAt: at(now), bookReadAt: at(now),
  candleCloses: { "4h": at(now - 2 * 3600_000), "1h": at(now - 20 * 60_000), "1d": at(now - 14 * 3600_000) } };
const input = () => ({ checklist: c, now, provenance, bookBid: 99.99, bookAsk: 100.05 });
describe("disconfirming scan Fact Checker", () => {
  it("passes fresh, uncontradicted public observations", () => expect(disconfirmScan(input()).status).toBe("passed"));
  it("missing provenance blocks", () => expect(disconfirmScan({ ...input(), provenance: null }).status).toBe("blocked"));
  it("a stale ticker blocks even when the claimed checklist passes", () => {
    expect(disconfirmScan({ ...input(), provenance: { ...provenance, tickerReadAt: at(now - 301_000) } }).status).toBe("blocked");
  });
  it("future-dated data blocks", () => {
    expect(disconfirmScan({ ...input(), provenance: { ...provenance, bookReadAt: at(now + 1) } }).status).toBe("blocked");
  });
  it("a stale closed bar blocks", () => {
    expect(disconfirmScan({ ...input(), provenance: { ...provenance, candleCloses: { ...provenance.candleCloses, "4h": at(now - 9 * 3600_000) } } }).status).toBe("blocked");
  });
  it("a contrary depth price blocks", () => expect(disconfirmScan({ ...input(), bookBid: 105, bookAsk: 105.1 }).status).toBe("blocked"));
  it("missing depth blocks a setup", () => expect(disconfirmScan({ ...input(), bookBid: null }).status).toBe("blocked"));
  it("an invalid stop blocks", () => expect(disconfirmScan({ ...input(), checklist: { ...c, invalidation: 101 } }).status).toBe("blocked"));
  it("opposing higher-timeframe evidence blocks", () => {
    expect(disconfirmScan({ ...input(), checklist: { ...c, checks: [{ id: "alignment_1d", label: "Daily", blocking: false, state: "fail", detail: "opposed" }] } }).status).toBe("blocked");
  });
  it("OHLC provenance excludes the forming last row", () => {
    expect(ohlcLastClosedAt({ result: { BTCUSD: [[0], [3600], [7200]], last: 7200 } }, 60)).toBe("1970-01-01T02:00:00.000Z");
    expect(ohlcLastClosedAt({ result: { BTCUSD: [[7200]] } }, 60)).toBeNull();
  });
});
