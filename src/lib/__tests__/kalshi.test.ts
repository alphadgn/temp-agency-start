import { generateKeyPairSync, verify, constants } from "node:crypto";
import { describe, expect, it } from "vitest";

import { importKalshiKey, kalshiHeaders, kalshiSigningMessage, parsePrivatePem } from "@/lib/kalshi-sign";
import { openFromString, sealToString } from "@/lib/trading-crypto.server";
import {
  PERPS_DEFAULTS,
  cappedLeverage,
  fundingCheck,
  liquidationBufferCheck,
  liquidationPrice,
  perpsParamsSchema,
  planPerpsEntry,
} from "@/domain/kalshi-perps";
import { riskBudgetCheck, worstCaseUsd } from "@/domain/risk-budget";
import { PERPS_ISOLATION_BLOCKER, perpsAcknowledgments, perpsGoLiveBlockers } from "@/domain/go-live";
import { simulatePerps, simulateShort, summarize, type Bar } from "@/domain/strategy-backtest";
import { SHORT_DEFAULTS } from "@/domain/short";
import { ASSET_GROUPS } from "@/domain/asset-groups";
import { STRATEGY_SOURCES, strategyMenu } from "@/domain/strategy-sources";

describe("Kalshi request signing", () => {
  it("signs timestamp + method + path without the query", () => {
    expect(kalshiSigningMessage(1700000000000, "get", "/trade-api/v2/portfolio/orders?limit=5")).toBe("1700000000000GET/trade-api/v2/portfolio/orders");
  });

  it("RSA (PKCS#8): RSA-PSS SHA-256 with a 32-byte salt that verifies with the public key", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const signer = await importKalshiKey(pem);
    expect(signer?.type).toBe("rsa");
    const h = await kalshiHeaders(signer!, "key-id", "GET", "/trade-api/v2/portfolio/balance", 1700000000000);
    expect(h["KALSHI-ACCESS-KEY"]).toBe("key-id");
    expect(h["KALSHI-ACCESS-TIMESTAMP"]).toBe("1700000000000");
    const ok = verify("sha256", Buffer.from("1700000000000GET/trade-api/v2/portfolio/balance"), { key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(h["KALSHI-ACCESS-SIGNATURE"]!, "base64"));
    expect(ok).toBe(true);
  });

  it("RSA (PKCS#1 'BEGIN RSA PRIVATE KEY') is wrapped and signs", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
    expect(parsePrivatePem(pem)?.format).toBe("pkcs1");
    const signer = await importKalshiKey(pem);
    const sig = await signer!.sign("hello");
    expect(verify("sha256", Buffer.from("hello"), { key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(sig, "base64"))).toBe(true);
  });

  it("Ed25519 keys sign the message directly", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const signer = await importKalshiKey(privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    expect(signer?.type).toBe("ed25519");
    const sig = await signer!.sign("hello");
    expect(verify(null, Buffer.from("hello"), publicKey, Buffer.from(sig, "base64"))).toBe(true);
  });

  it("refuses an encrypted or malformed key", async () => {
    expect(await importKalshiKey("-----BEGIN ENCRYPTED PRIVATE KEY-----\nAAAA\n-----END ENCRYPTED PRIVATE KEY-----")).toBeNull();
    expect(await importKalshiKey("not a key")).toBeNull();
  });
});

describe("Kalshi key encryption at rest", () => {
  it("round-trips through AES-GCM and never stores the plaintext", () => {
    process.env["TRADING_KEY_ENCRYPTION_KEY"] = "a".repeat(64);
    const pem = "-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----";
    const sealed = sealToString(pem);
    expect(sealed).not.toContain("secret");
    expect(openFromString(sealed)).toBe(pem);
  });
});

describe("Kalshi Perps safeguards", () => {
  it("leverage is capped at 5x, defaults to 1x, and the schema refuses more", () => {
    expect(PERPS_DEFAULTS.leverage).toBe(1);
    expect(cappedLeverage(10)).toBe(5);
    expect(cappedLeverage(4)).toBe(4);
    expect(cappedLeverage(0.2)).toBe(1);
    expect(perpsParamsSchema.safeParse({ leverage: 6 }).success).toBe(false);
    expect(perpsParamsSchema.safeParse({ leverage: 5 }).success).toBe(true);
  });

  it("refuses entries whose liquidation is within 2x the stop distance", () => {
    expect(liquidationBufferCheck({ entry: 100, stop: 95, liquidation: 92 }).pass).toBe(false);
    expect(liquidationBufferCheck({ entry: 100, stop: 95, liquidation: 90 }).pass).toBe(true);
    // 3x long: liquidation ~ 100 x (1 - 1/3 + 0.05) = 71.67, a 2-ATR stop of 4 is far inside it.
    const plan = planPerpsEntry({ side: "long", entry: 100, atr: 2, params: { ...PERPS_DEFAULTS, leverage: 3 }, fundingRatePct8h: 0 });
    expect(plan.liquidation).toBeCloseTo(liquidationPrice(100, "long", 3, 0.05));
    expect(plan.checks.find((c) => c.name === "liquidation_buffer")?.pass).toBe(true);
    const tight = planPerpsEntry({ side: "long", entry: 100, atr: 10, params: { ...PERPS_DEFAULTS, leverage: 3 }, fundingRatePct8h: 0 });
    expect(tight.ok).toBe(false);
  });

  it("skips when expected funding over the hold is above the limit, by side", () => {
    expect(fundingCheck({ ratePct8h: 0.05, holdHours: 48, side: "long", maxPct: 0.1 }).pass).toBe(false);
    expect(fundingCheck({ ratePct8h: 0.05, holdHours: 48, side: "short", maxPct: 0.1 }).pass).toBe(true);
    expect(fundingCheck({ ratePct8h: 0.01, holdHours: 48, side: "long", maxPct: 0.1 }).pass).toBe(true);
  });

  it("the risk budget counts the worse of the stop and liquidation", () => {
    const stopOnly = worstCaseUsd({ qty: 0.3, entry: 100, stop: 96, feeRate: 0.001, side: "long" });
    const withLiq = worstCaseUsd({ qty: 0.3, entry: 100, stop: 96, feeRate: 0.001, side: "long", liquidation: 70 });
    expect(withLiq).toBeGreaterThan(stopOnly);
    const plan = planPerpsEntry({ side: "short", entry: 100, atr: 2, params: { ...PERPS_DEFAULTS, leverage: 2, margin_usd: 30 }, fundingRatePct8h: 0 });
    expect(plan.worstUsd).toBeCloseTo(worstCaseUsd({ qty: plan.qty, entry: 100, stop: plan.stop, feeRate: PERPS_DEFAULTS.fee_rate, side: "short", liquidation: plan.liquidation }));
    const r = riskBudgetCheck({ equityUsd: 100, freeCashUsd: 100, floorSettingUsd: 80, openWorstUsd: 0 }, { costUsd: 30, worstUsd: plan.worstUsd });
    expect(r.ok).toBe(false);
  });
});

describe("Kalshi Perps Go live", () => {
  it("lists leverage, gap losses, liquidation and funding acknowledgments", () => {
    const acks = perpsAcknowledgments({ leverage: 2, marginUsd: 10, maxFundingPct: 0.1 }).join("\n");
    expect(acks).toMatch(/Leverage: positions are opened at 2x/);
    expect(acks).toMatch(/Losses can exceed the margin posted/);
    expect(acks).toMatch(/Liquidation/);
    expect(acks).toMatch(/Funding/);
  });
  it("stays blocked until isolated margin per position is possible, and on missing perps access", () => {
    const base = { connected: true, perpsEnabled: true, killSwitch: false, postedTemps: 1, linkedWallet: true, leverage: 1 };
    expect(perpsGoLiveBlockers({ ...base, isolationAvailable: false })).toEqual([PERPS_ISOLATION_BLOCKER]);
    expect(perpsGoLiveBlockers({ ...base, isolationAvailable: true })).toEqual([]);
    expect(perpsGoLiveBlockers({ ...base, perpsEnabled: false, isolationAvailable: true }).join(" ")).toMatch(/not enabled/);
  });
});

const series = (closes: number[]): Bar[] => closes.map((c, i) => ({ t: i * 3_600_000, o: c, h: c * 1.002, l: c * 0.998, c }));

describe("backtests", () => {
  it("a short that hits its take-profit makes money; one that hits its stop loses", () => {
    const flat = Array.from({ length: 30 }, () => 100);
    const win = simulateShort("ETH", series([...flat, 103, 102, 99, 98, 97, 96]), { ...SHORT_DEFAULTS, rsi_enter_above: 100 }, 0.004);
    expect(win[0]?.reason).toBe("target");
    expect(win[0]!.pnlUsd).toBeGreaterThan(0);
    const lose = simulateShort("ETH", series([...flat, 103, 105, 107, 109, 111]), { ...SHORT_DEFAULTS, rsi_enter_above: 100 }, 0.004);
    expect(lose[0]?.reason).toBe("stop");
    expect(lose[0]!.pnlUsd).toBeLessThan(0);
  });
  it("perps never lose more than the margin plus fees, and the summary reports drawdown", () => {
    const up = Array.from({ length: 60 }, (_, i) => 100 - i * 0.2);
    const down = Array.from({ length: 40 }, (_, i) => 88 + i * 0.6);
    const crash = [60, 40, 30];
    const trades = simulatePerps("BTC", series([...up, ...down, ...crash]), { ...PERPS_DEFAULTS, leverage: 3 });
    for (const t of trades) expect(t.pnlUsd).toBeGreaterThanOrEqual(-(PERPS_DEFAULTS.margin_usd + 1));
    const s = summarize(trades, [], null, null);
    expect(s.trades).toBe(trades.length);
    expect(s.maxDrawdownUsd).toBeGreaterThanOrEqual(0);
  });
});

describe("asset groups in the Strategy menu", () => {
  it("every strategy belongs to a group and every venue lists every group from the registry", () => {
    const ids = new Set(ASSET_GROUPS.map((g) => g.id));
    for (const s of STRATEGY_SOURCES) expect(ids.has(s.group)).toBe(true);
    for (const v of strategyMenu()) {
      expect(v.categories.map((c) => c.label)).toEqual(["Crypto", "Metals", "Energy", "Indices", "Prediction markets"]);
    }
    const kalshi = strategyMenu().find((v) => v.id === "kalshi")!;
    expect(kalshi.categories.every((c) => c.available)).toBe(true);
  });
});
