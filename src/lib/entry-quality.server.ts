import { assetOf } from "@/domain/rule-check";
import {
  entryQualityBlock,
  strategyFamilyOf,
  type EntryDirection,
  type EntryQualityInput,
  type HeldLot,
  type Trend4h,
} from "@/domain/entry-quality";

/**
 * Open lots and the stored 4-hour trend for one holder. Service role only.
 * No venue call: positions, paper-tournament rows and market_conditions are
 * already on the server. A flag is never written here.
 */

export interface EntryBook {
  readonly held: readonly HeldLot[];
  readonly trendByAsset: ReadonlyMap<string, Trend4h>;
}

function directionOf(side: string | null | undefined): EntryDirection {
  return side === "short" ? "short" : "long";
}

function trendOf(raw: unknown): Trend4h {
  const trend = raw && typeof raw === "object" ? (raw as { trend?: unknown }).trend : null;
  return trend === "up" || trend === "down" || trend === "flat" || trend === "unknown" ? trend : "unknown";
}

export async function loadEntryBook(userId: string): Promise<EntryBook> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin;
  const [{ data: positions }, { data: strategies }, { data: trades }, { data: candidates }, { data: conditions }] = await Promise.all([
    db.from("positions").select("symbol,pair,side,remaining_qty,entry_price,status,strategy_id,user_id").eq("user_id", userId).eq("status", "open"),
    db.from("strategies").select("id,kind,name").eq("user_id", userId),
    db.from("paper_tournament_trades").select("instrument,side,status,cost_usd,candidate_id,user_id").eq("user_id", userId).in("status", ["pending", "open"]),
    db.from("paper_tournament_candidates").select("id,strategy,name").eq("user_id", userId),
    db.from("market_conditions").select("asset,indicators,created_at").order("created_at", { ascending: false }).limit(30),
  ]);
  const kindByStrategy = new Map((strategies ?? []).map((row) => [row.id, strategyFamilyOf(String(row.kind ?? row.name ?? "reentry"))]));
  const familyByCandidate = new Map((candidates ?? []).map((row) => [row.id, strategyFamilyOf(String(row.strategy ?? row.name ?? "reentry"))]));
  const held: HeldLot[] = [];
  for (const row of positions ?? []) {
    const qty = Number(row.remaining_qty);
    const entry = Number(row.entry_price);
    if (!(qty > 0) || !(entry > 0)) continue;
    held.push({
      holderId: userId,
      family: kindByStrategy.get(row.strategy_id ?? "") ?? "reentry",
      asset: assetOf(row.symbol || row.pair || ""),
      direction: directionOf(row.side),
      exposureUsd: qty * entry,
    });
  }
  for (const row of trades ?? []) {
    const cost = Number(row.cost_usd);
    if (!(cost > 0)) continue;
    held.push({
      holderId: userId,
      family: familyByCandidate.get(row.candidate_id) ?? "reentry",
      asset: assetOf(row.instrument),
      direction: directionOf(row.side),
      exposureUsd: cost,
    });
  }
  const trendByAsset = new Map<string, Trend4h>();
  for (const row of conditions ?? []) {
    const asset = assetOf(row.asset);
    if (!trendByAsset.has(asset)) trendByAsset.set(asset, trendOf(row.indicators));
  }
  return { held, trendByAsset };
}

export function blockFromBook(
  book: EntryBook,
  input: Omit<EntryQualityInput, "held" | "trend4h"> & { readonly trend4h?: Trend4h | null },
): string | null {
  return entryQualityBlock({
    ...input,
    held: book.held,
    trend4h: input.trend4h ?? book.trendByAsset.get(assetOf(input.asset)) ?? null,
  });
}
