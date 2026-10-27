/**
 * The kill switch's venue cancels: one adapter per venue built from the
 * holder's stored key, run in parallel by `runAllVenueStops`, each with a
 * per-call timeout and retries. Progress is written to `kill_switch_runs`
 * (service role only) so the Kill switch panel can show it live.
 *
 * Only orders this app placed are cancelled; sell-side stop-losses and
 * trailing stops protecting held positions are kept and counted; orders the
 * holder placed themselves are left alone and counted. Cancel only: nothing
 * here sells, withdraws or transfers.
 */

import {
  classifyKraken,
  classifyRobinhood,
  errText,
  runVenueStop,
  type CancelOutcome,
  type OpenOrderRow,
  type RunOptions,
  type StopVenue,
  type VenueStopAdapter,
  type VenueStopReport,
} from "@/domain/venue-stop";
import { cancelRouteOf } from "@/domain/kill-switch";

export interface TrackedProposal {
  readonly id: string;
  readonly state: string;
  readonly venue: string | null;
  readonly mode?: string | null;
  readonly order_id: string | null;
  readonly venue_order_id: string | null;
  readonly userref: number | null;
}

export interface AppOrders {
  readonly proposals: readonly TrackedProposal[];
  readonly protectiveIds: ReadonlySet<string>;
}

/** Every live order id/userref this app has stamped for the holder, plus the protective stops it keeps. */
export async function loadAppOrders(userId: string): Promise<AppOrders> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const [{ data: props }, { data: pos }] = await Promise.all([
    supabaseAdmin
      .from("proposals")
      .select("id,state,venue,mode,order_id,venue_order_id,userref")
      .eq("user_id", userId)
      .neq("mode", "paper")
      .order("created_at", { ascending: false })
      .limit(2000),
    supabaseAdmin.from("positions").select("protective_order_id").eq("user_id", userId).in("status", ["open", "pending_entry"]),
  ]);
  const protectiveIds = new Set<string>();
  for (const p of (pos ?? []) as { protective_order_id: string | null }[]) if (p.protective_order_id) protectiveIds.add(p.protective_order_id);
  return { proposals: (props ?? []) as TrackedProposal[], protectiveIds };
}

const idsOf = (rows: readonly TrackedProposal[]) => {
  const s = new Set<string>();
  for (const r of rows) {
    if (r.venue_order_id) s.add(r.venue_order_id);
    if (r.order_id) s.add(r.order_id);
  }
  return s;
};

export function krakenAdapter(userId: string, app: AppOrders): VenueStopAdapter {
  const mine = app.proposals.filter((p) => cancelRouteOf(p) === "kraken");
  const txids = idsOf(mine);
  const userrefs = new Set(mine.map((p) => p.userref).filter((u): u is number => typeof u === "number" && u !== 0));
  let key: import("@/lib/kraken.server").KrakenKey | null = null;
  return {
    venue: "kraken",
    async connected() {
      const { loadKraken } = await import("@/lib/kraken-credentials.server");
      key = (await loadKraken(userId))?.key ?? null;
      return key !== null;
    },
    async listOpen() {
      const { openOrdersDetailed } = await import("@/lib/kraken.server");
      const open = await openOrdersDetailed(key!);
      return open.map((o): OpenOrderRow => ({
        id: o.txid,
        cls: classifyKraken(o, { txids, userrefs, protectiveTxids: app.protectiveIds }),
        label: `${o.side} ${o.pair} ${o.ordertype}`,
      }));
    },
    async cancel(rows) {
      const { cancelOrderAccepted } = await import("@/lib/kraken.server");
      const out: CancelOutcome[] = [];
      // One at a time: Kraken nonces for one key must arrive in order.
      for (const r of rows) {
        try {
          out.push((await cancelOrderAccepted(r.id, key!)) ? { id: r.id, ok: true } : { id: r.id, ok: false, error: "Kraken reported 0 orders cancelled" });
        } catch (e) {
          out.push({ id: r.id, ok: false, error: errText(e) });
        }
      }
      return out;
    },
  };
}

export function kalshiAdapter(userId: string, app: AppOrders): VenueStopAdapter {
  const ids = idsOf(app.proposals.filter((p) => p.venue === "kalshi"));
  let stored: Awaited<ReturnType<typeof import("@/lib/kalshi-credentials.server").loadKalshi>> = null;
  return {
    venue: "kalshi",
    async connected() {
      const { loadKalshi } = await import("@/lib/kalshi-credentials.server");
      stored = await loadKalshi(userId);
      return stored !== null;
    },
    async listOpen() {
      const { kalshiRestingOrders } = await import("@/lib/kalshi-api.server");
      const event = await kalshiRestingOrders(stored!.key, "event");
      const perps = stored!.perpsEnabled === true ? await kalshiRestingOrders(stored!.key, "perps") : [];
      const row = (o: (typeof event)[number], book: "event" | "perps"): OpenOrderRow => ({
        id: o.id,
        cls: ids.has(o.id) ? "app" : "other",
        label: `${book === "perps" ? "perps " : ""}${o.ticker}`,
        market: o.ticker,
        book,
      });
      return [...event.map((o) => row(o, "event")), ...perps.map((o) => row(o, "perps"))];
    },
    async cancel(rows) {
      const { kalshiCancelEventOrders, kalshiCancelPerpsOrder } = await import("@/lib/kalshi-api.server");
      const ev = rows.filter((r) => r.book !== "perps").map((r) => ({ id: r.id, ticker: r.market ?? "" }));
      const out: CancelOutcome[] = ev.length > 0 ? await kalshiCancelEventOrders(stored!.key, ev) : [];
      for (const r of rows.filter((x) => x.book === "perps")) out.push(await kalshiCancelPerpsOrder(stored!.key, r.id));
      return out;
    },
  };
}

export function robinhoodAdapter(userId: string, app: AppOrders): VenueStopAdapter {
  const mine = app.proposals.filter((p) => cancelRouteOf(p) === "robinhood");
  const ids = idsOf(mine);
  const clientIds = new Set(mine.map((p) => p.id));
  let key: import("@/lib/robinhood-api.server").RobinhoodKey | null = null;
  return {
    venue: "robinhood",
    async connected() {
      const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
      key = (await loadRobinhood(userId))?.key ?? null;
      return key !== null;
    },
    async listOpen() {
      const { listOpenOrders } = await import("@/lib/robinhood-api.server");
      return (await listOpenOrders(key)).map((o): OpenOrderRow => ({
        id: o.id,
        cls: classifyRobinhood(o, { ids, clientIds }),
        label: `${o.side} ${o.symbol} ${o.type}`,
      }));
    },
    async cancel(rows) {
      const { cancelOrder } = await import("@/lib/robinhood-api.server");
      const out: CancelOutcome[] = [];
      for (const r of rows) {
        try {
          await cancelOrder(key, r.id);
          out.push({ id: r.id, ok: true });
        } catch (e) {
          out.push({ id: r.id, ok: false, error: errText(e) });
        }
      }
      return out;
    },
  };
}

/** The prediction market has no order list here: its tracked open orders are cancelled one by one. */
export function polymarketAdapter(userId: string, app: AppOrders): VenueStopAdapter | null {
  const open = app.proposals.filter((p) => cancelRouteOf(p) === "polymarket" && (p.state === "placed" || p.state === "resting") && p.order_id);
  if (open.length === 0) return null;
  let stored: Awaited<ReturnType<typeof import("@/lib/credentials.server").loadCredentials>> = null;
  return {
    venue: "polymarket",
    confirm: false,
    async connected() {
      const { loadCredentials } = await import("@/lib/credentials.server");
      stored = await loadCredentials(userId);
      return stored !== null;
    },
    async listOpen() {
      return open.map((p) => ({ id: p.order_id!, cls: "app" as const, label: "prediction market order" }));
    },
    async cancel(rows) {
      const { cancelOrder } = await import("@/lib/clob.server");
      const out: CancelOutcome[] = [];
      for (const r of rows) {
        const res = await cancelOrder({ creds: stored!.creds, address: stored!.address, orderId: r.id });
        out.push(res.ok ? { id: r.id, ok: true } : { id: r.id, ok: false, error: res.detail });
      }
      return out;
    },
  };
}

export const STOP_RUN_OPTIONS = { callTimeoutMs: 12_000, retries: 2, backoffMs: 700 } as const;

/** Writes the live run to `kill_switch_runs`; writes are chained so they land in order. */
export async function openRunLog(userId: string, via: string): Promise<{ update: (r: VenueStopReport) => Promise<void>; close: (overall: string) => Promise<void>; venues: () => Record<string, VenueStopReport> }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const venues: Record<string, VenueStopReport> = {};
  const { data } = await supabaseAdmin.from("kill_switch_runs").insert({ user_id: userId, via, venues: {} as never }).select("id").single();
  const id = (data as { id: string } | null)?.id ?? null;
  let chain: Promise<unknown> = Promise.resolve();
  const write = (patch: Record<string, unknown>) => {
    if (!id) return Promise.resolve();
    chain = chain.then(() => supabaseAdmin.from("kill_switch_runs").update(patch as never).eq("id", id)).catch(() => undefined);
    return chain.then(() => undefined);
  };
  return {
    venues: () => venues,
    update: (r) => {
      venues[r.venue] = r;
      return write({ venues: { ...venues } });
    },
    close: (overall) => write({ venues: { ...venues }, overall, finished_at: new Date().toISOString() }),
  };
}

/** Run every venue's Stop in parallel. Each venue's failure stays in its own report. */
export async function runAllVenueStops(
  adapters: readonly VenueStopAdapter[],
  onProgress: (r: VenueStopReport) => Promise<void>,
  opts: Partial<RunOptions> = {},
): Promise<VenueStopReport[]> {
  const o: RunOptions = { ...STOP_RUN_OPTIONS, now: () => new Date(), onProgress, ...opts };
  return Promise.all(adapters.map((a) => runVenueStop(a, o)));
}

export type { StopVenue };
