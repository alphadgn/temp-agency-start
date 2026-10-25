import { applyFill, parseFillPayload, type FillPayload, type LotBook } from "@/domain/fills";

/**
 * The one place venue and paper fills are written to the record as `fill`
 * events. Idempotent: a unique index on (venue, tradeId) for fill rows means
 * a retry or a second reconciliation pass can never record a trade twice.
 *
 * This module imports no venue order or credential code, so the paper path
 * may use it.
 */

export interface NewFill extends Omit<FillPayload, "realisedUsd"> {}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** Rebuild the TEMP's lot book on this venue from its recorded fills. */
async function lotBook(userId: string, tempId: number, venue: string, mode: string): Promise<{ book: LotBook; seen: Set<string> }> {
  const db = await admin();
  const { fetchAllPages } = await import("@/lib/paged");
  const data = await fetchAllPages((from, to) =>
    db
      .from("employment_events")
      .select("payload")
      .eq("user_id", userId)
      .eq("temp_id", tempId)
      .eq("type", "fill")
      .order("at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  const book: LotBook = new Map();
  const seen = new Set<string>();
  const fills = (data ?? [])
    .map((r) => parseFillPayload((r.payload ?? {}) as Record<string, unknown>))
    .filter((f): f is FillPayload => !!f && f.venue === venue && f.mode === mode)
    .sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt));
  for (const f of fills) {
    seen.add(f.tradeId);
    applyFill(book, f);
  }
  return { book, seen };
}

/** The public "collection updated" ping: payload-free, clients refetch the aggregate. */
export const COLLECTION_PING = { topic: "perf-public", event: "updated", private: false, payload: {} } as const;

export async function broadcastFill() {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!url || !key) return;
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json", apikey: key };
    if (!key.startsWith("sb_")) headers["Authorization"] = `Bearer ${key}`;
    await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers,
      body: JSON.stringify({ messages: [COLLECTION_PING] }),
    });
  } catch {
    // The 15s poll still picks the fill up.
  }
}

/**
 * Record fills for one TEMP. Already-recorded trade ids are skipped; a
 * concurrent writer that wins the race is caught by the unique index.
 * Returns how many new fills were written.
 */
export async function recordFills(
  userId: string,
  tempId: number,
  fills: readonly NewFill[],
  hint: { exitReason?: import("@/domain/push-message").ExitReason } = {},
): Promise<number> {
  if (fills.length === 0) return 0;
  const db = await admin();
  const groups = new Map<string, NewFill[]>();
  for (const f of fills) {
    const k = `${f.venue}|${f.mode}`;
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  let written = 0;
  for (const group of groups.values()) {
    const { venue, mode } = group[0]!;
    const { book, seen } = await lotBook(userId, tempId, venue, mode);
    const ordered = [...group].sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt));
    for (const f of ordered) {
      if (seen.has(f.tradeId)) continue;
      seen.add(f.tradeId);
      const realised = applyFill(book, f);
      const payload: FillPayload = realised === null ? f : { ...f, realisedUsd: realised };
      const { error } = await db.from("employment_events").insert({
        user_id: userId,
        temp_id: tempId,
        at: f.filledAt,
        type: "fill",
        payload: payload as never,
      });
      if (error) {
        if (error.code === "23505") continue; // already recorded by another pass
        console.error("fill not recorded", { venue: f.venue, code: error.code });
        continue;
      }
      written += 1;
      await broadcastFill();
      // A live Kraken fill notifies the holder's phone, once: only the pass
      // whose insert won reaches here. Never blocks or fails the fill.
      if (payload.mode === "live" && payload.venue === "kraken") {
        try {
          const { notifyFillPush } = await import("@/lib/push.server");
          await notifyFillPush(userId, tempId, payload, hint);
        } catch {
          // logged inside notifyFillPush
        }
      }
      // In-app feed: every recorded fill, paper and live, once per trade id.
      {
        const { notify } = await import("@/lib/notify.server");
        const reasonText = String(hint?.exitReason ?? "");
        const why: "stop" | "target" | "other" = /stop/.test(reasonText) ? "stop" : /target/.test(reasonText) ? "target" : "other";
        const mode = payload.mode === "paper" ? "paper" : "live";
        await notify(userId, {
          event: payload.side === "buy" ? { kind: "fill_buy", mode } : { kind: "fill_sell", mode, reason: why },
          title: `${mode === "paper" ? "PAPER " : ""}${payload.side === "buy" ? "Bought" : "Sold"} ${payload.size} ${payload.symbol}`,
          body: `TEMP #${tempId} on ${payload.venue}, at ${payload.price}${payload.side === "sell" && why !== "other" ? ` (${why === "stop" ? "stop-loss" : "take-profit"})` : ""}.`,
          link: "/dashboard#open-positions",
          dedupeKey: `fill:${payload.venue}:${payload.tradeId}`,
        });
      }
    }
  }
  return written;
}
