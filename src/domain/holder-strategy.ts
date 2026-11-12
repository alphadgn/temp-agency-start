import { z } from "zod";
import { evaluateLiveRoute } from "@/domain/live-route";

export const HOLDER_STRATEGY_CHOICES = [
  { v: "robinhood", l: "Robinhood MCP" }, { v: "kraken", l: "Kraken MCP" },
  { v: "kalshi", l: "Kalshi" }, { v: "think_tank", l: "Think Tank Strategy" }, { v: "user", l: "User Strategy" },
] as const;
const positiveText = z.string().refine((v) => Number.isFinite(Number(v)) && Number(v) > 0, "A positive number is required.");
export const holderStrategySchema = z.object({
  source: z.enum(["robinhood", "kraken", "kalshi", "think_tank", "user"]),
  strategyId: z.string().max(128), through: z.enum(["kraken", "robinhood", "wallet", "kalshi", "research"]),
  wallet: z.object({
    asset: z.string().min(1).max(80), direction: z.enum(["long", "short"]), chain: z.enum(["robinhood_chain", "ethereum", "base", "arbitrum"]),
    type: z.enum(["spot", "margin", "options", "futures", "perpetuals"]),
    entry: z.object({ logic: z.enum(["rsi", "mean", "breakout"]), rsi: z.string(), candle: z.enum(["1m", "5m", "15m", "1h", "4h", "1d"]), lookback: positiveText }),
    size: z.object({ stake: positiveText, dailyCap: positiveText, maxOpen: positiveText, leverage: positiveText }),
    exits: z.object({ tp: positiveText, sl: positiveText, trail: positiveText, hold: positiveText }),
  }).nullable(),
}).superRefine((v, c) => {
  if (v.through !== "wallet") return;
  if (!v.wallet) { c.addIssue({ code: "custom", message: "Wallet settings are required." }); return; }
  const w = v.wallet;
  const gate = evaluateLiveRoute({ mode: "wallet", chain: w.chain, type: w.type, leverage: Number(w.size.leverage), country: null, tradingState: "running" });
  for (const reason of gate.reasons.filter((r) => !r.startsWith("Location unknown:"))) c.addIssue({ code: "custom", message: reason });
  if (Number(w.size.dailyCap) < Number(w.size.stake)) c.addIssue({ code: "custom", message: "Daily cap must cover a stake." });
  if (!Number.isInteger(Number(w.size.maxOpen))) c.addIssue({ code: "custom", message: "Open positions must be a whole number." });
  if (w.entry.logic === "rsi" && !(Number(w.entry.rsi) > 0 && Number(w.entry.rsi) < 100)) c.addIssue({ code: "custom", message: "RSI must be between 0 and 100." });
});