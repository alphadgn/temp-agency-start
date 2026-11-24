import { WATCHLIST, assess, runSlot, type Bar } from "@/domain/market-conditions";
import { notify } from "@/lib/notify.server";
import { confluence } from "@/domain/market-confluence";
import { marketOverlays } from "@/domain/market-overlays";

/**
 * Reads Kraken public 4h OHLC (no key, no account) for the watchlist, stores
 * one assessment per asset per 4-hour slot and puts a "market" notice on each
 * holder's bubble. Never places, proposes or cancels anything.
 */
async function krakenBars(pair: string): Promise<Bar[]> {
  const res = await fetch(`https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=240`);
  if (!res.ok) throw new Error(`Kraken OHLC ${pair}: HTTP ${res.status}`);
  const json = (await res.json()) as { error?: string[]; result?: Record<string, unknown> };
  if (json.error?.length) throw new Error(`Kraken OHLC ${pair}: ${json.error.join(", ")}`);
  const key = Object.keys(json.result ?? {}).find((k) => k !== "last");
  const rows = (key ? (json.result![key] as unknown[][]) : []) ?? [];
  // The last row is the forming candle: only closed candles are read.
  return rows.slice(0, -1).map((r) => ({ high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[6]) }));
}

export async function runMarketConditions(now = Date.now(), opts: { force?: boolean } = {}): Promise<{ ran: boolean; slot: string; errors: string[] }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const slot = runSlot(now);
  const runId = opts.force ? `${slot}#manual-${now}` : slot;
  if (!opts.force) {
    const { data } = await supabaseAdmin.from("market_conditions").select("id").eq("run_id", slot).limit(1);
    if (data && data.length > 0) return { ran: false, slot, errors: [] };
  }
  const errors: string[] = [];
  const rows = [];
  for (const w of WATCHLIST) {
    try {
      const bars = await krakenBars(w.krakenPair);
      const a = assess(bars);
      rows.push({ run_id: runId, asset: w.asset, price: a.price, lean: a.lean, confidence: a.confidence, entry_idea: a.entryIdea, invalidation: a.invalidation, indicators: JSON.parse(JSON.stringify({ ...a.indicators, confluence: confluence(bars), overlays: marketOverlays(bars) })), reason: a.reason });
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  if (rows.length === 0) return { ran: false, slot, errors };
  const { error } = await supabaseAdmin.from("market_conditions").upsert(rows, { onConflict: "run_id,asset", ignoreDuplicates: true });
  if (error) return { ran: false, slot, errors: [...errors, error.message] };

  const summary = rows.map((r) => `${r.asset} ${r.lean === "no_trade" ? "NO TRADE" : r.lean.toUpperCase()}`).join(", ");
  const { adminAndSuperAdminUserIds } = await import("@/lib/admin.server");
  for (const adminId of await adminAndSuperAdminUserIds()) {
    await notify(adminId, { event: { kind: "market_conditions" }, title: "Market conditions updated (NFA)", body: summary, link: "/risk-review#market-conditions", dedupeKey: `market:${runId}` });
  }
  return { ran: true, slot, errors };
}
