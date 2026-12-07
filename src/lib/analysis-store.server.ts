/**
 * Server-only storage for the Think Tank suite. A failed read returns empty
 * history so the review still renders. Nothing here places an order.
 */
import type { DepthLevel, DepthSnapshot } from "@/domain/book-depth";
import type { CmeGap } from "@/domain/cme-gaps";
import type { CotPrint } from "@/domain/cot-positioning";

export interface StoredSuite {
  readonly gaps: CmeGap[];
  readonly snapshots: Map<string, DepthSnapshot[]>;
  readonly spreads: Map<string, number[]>;
  readonly cot: { BTC: CotPrint[]; ETH: CotPrint[] };
}

const empty = (): StoredSuite => ({
  gaps: [],
  snapshots: new Map(),
  spreads: new Map(),
  cot: { BTC: [], ETH: [] },
});

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

export async function loadStoredSuite(): Promise<StoredSuite> {
  try {
    const db = await admin();
    const [gaps, snaps, spreads, cot] = await Promise.all([
      db.from("cme_gaps").select("id,low,high,open_date,fill_status").limit(200),
      db.from("book_depth_snapshots").select("asset,captured_at,mid,payload").order("captured_at", { ascending: false }).limit(160),
      db.from("pair_spread_history").select("asset,captured_at,spread_pct").order("captured_at", { ascending: false }).limit(600),
      db.from("cot_readings").select("asset,report_date,net_managed,open_interest").order("report_date", { ascending: true }).limit(400),
    ]);
    const suite = empty();
    if (!gaps.error) {
      for (const row of gaps.data ?? []) {
        const fill = row.fill_status === "filled" || row.fill_status === "partial" || row.fill_status === "unfilled" ? row.fill_status : "unfilled";
        suite.gaps.push({
          id: row.id,
          low: Number(row.low),
          high: Number(row.high),
          openDate: row.open_date,
          fill,
        });
      }
    }
    if (!snaps.error) {
      const grouped = new Map<string, DepthSnapshot[]>();
      for (const row of snaps.data ?? []) {
        const list = grouped.get(row.asset) ?? [];
        if (list.length >= 6) continue;
        const payload = row.payload as { bids?: DepthLevel[]; asks?: DepthLevel[] };
        list.push({
          at: new Date(row.captured_at).getTime(),
          mid: Number(row.mid),
          bids: Array.isArray(payload?.bids) ? payload.bids : [],
          asks: Array.isArray(payload?.asks) ? payload.asks : [],
        });
        grouped.set(row.asset, list);
      }
      for (const [asset, list] of grouped) suite.snapshots.set(asset, list.reverse());
    }
    if (!spreads.error) {
      const grouped = new Map<string, number[]>();
      for (const row of spreads.data ?? []) {
        const list = grouped.get(row.asset) ?? [];
        if (list.length >= 30) continue;
        list.push(Number(row.spread_pct));
        grouped.set(row.asset, list);
      }
      for (const [asset, list] of grouped) suite.spreads.set(asset, list.reverse());
    }
    if (!cot.error) {
      for (const row of cot.data ?? []) {
        if (row.asset !== "BTC" && row.asset !== "ETH") continue;
        suite.cot[row.asset].push({
          reportDate: row.report_date,
          netManaged: Number(row.net_managed),
          openInterest: row.open_interest === null ? null : Number(row.open_interest),
        });
      }
    }
    return suite;
  } catch {
    return empty();
  }
}

export async function saveCmeGaps(gaps: readonly CmeGap[]): Promise<void> {
  if (!gaps.length) return;
  const db = await admin();
  await db.from("cme_gaps").upsert(
    gaps.map((gap) => ({
      id: gap.id,
      low: gap.low,
      high: gap.high,
      open_date: gap.openDate,
      fill_status: gap.fill,
      updated_at: new Date().toISOString(),
    })),
    { onConflict: "id" },
  );
}

export async function saveDepthSnapshot(asset: string, pair: string, snap: DepthSnapshot): Promise<void> {
  const db = await admin();
  await db.from("book_depth_snapshots").insert({
    asset,
    pair,
    mid: snap.mid,
    payload: JSON.parse(JSON.stringify({ bids: snap.bids.slice(0, 100), asks: snap.asks.slice(0, 100) })),
  });
}

export async function saveSpread(asset: string, spreadPct: number): Promise<void> {
  if (!(spreadPct >= 0)) return;
  const db = await admin();
  await db.from("pair_spread_history").insert({ asset, spread_pct: spreadPct });
}

export async function saveCot(asset: "BTC" | "ETH", prints: readonly CotPrint[]): Promise<void> {
  if (!prints.length) return;
  const db = await admin();
  await db.from("cot_readings").upsert(
    prints.map((print) => ({
      asset,
      report_date: print.reportDate,
      net_managed: print.netManaged,
      open_interest: print.openInterest,
    })),
    { onConflict: "asset,report_date" },
  );
}

export async function spreadHistoryFor(asset: string): Promise<number[]> {
  try {
    const db = await admin();
    const { data, error } = await db
      .from("pair_spread_history")
      .select("spread_pct")
      .eq("asset", asset)
      .order("captured_at", { ascending: false })
      .limit(30);
    if (error || !data) return [];
    return data.map((row) => Number(row.spread_pct)).reverse();
  } catch {
    return [];
  }
}

export async function snapshotsFor(asset: string): Promise<DepthSnapshot[]> {
  try {
    const db = await admin();
    const { data, error } = await db
      .from("book_depth_snapshots")
      .select("captured_at,mid,payload")
      .eq("asset", asset)
      .order("captured_at", { ascending: false })
      .limit(6);
    if (error || !data) return [];
    return data
      .map((row) => {
        const payload = row.payload as { bids?: DepthLevel[]; asks?: DepthLevel[] };
        return {
          at: new Date(row.captured_at).getTime(),
          mid: Number(row.mid),
          bids: Array.isArray(payload?.bids) ? payload.bids : [],
          asks: Array.isArray(payload?.asks) ? payload.asks : [],
        };
      })
      .reverse();
  } catch {
    return [];
  }
}
