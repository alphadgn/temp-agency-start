import { computeGex, type GexLevel, type OptionRow, type Regime, type SignConvention } from "@/domain/dealer-gamma";

/**
 * Point-in-time ESTIMATED dealer gamma for BTC and ETH from Deribit's public
 * API, stored in `dealer_gamma_snapshots` once a minute by the reconcile
 * cron. One book-summary call per currency gives open interest, mark IV and
 * the underlying for every option; Deribit's own ticker greeks replace the
 * Black-76 estimate for the strikes that matter most (a bounded number of
 * ticker calls, so the minute's job stays within the worker's request
 * budget). Nothing is fabricated: a failed read stores nothing, and the
 * strategy then sees the feed as stale.
 */

const DERIBIT = "https://www.deribit.com/api/v2/public";
const TICKER_SAMPLE = 10;

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${DERIBIT}/${path}`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`Deribit ${path.split("?")[0]}: HTTP ${res.status}`);
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (body.result === undefined) throw new Error(`Deribit ${path.split("?")[0]}: ${body.error?.message ?? "no result"}`);
  return body.result;
}

export interface StoredGamma {
  readonly currency: "BTC" | "ETH";
  readonly observedAt: number;
  readonly indexPrice: number;
  readonly totalGex: number;
  readonly grossGex: number;
  readonly regime: Regime;
  readonly callWall: number | null;
  readonly putWall: number | null;
  readonly zeroGamma: number | null;
  readonly levels: readonly GexLevel[];
  readonly method: Record<string, unknown>;
  readonly instruments: number;
}

export async function snapshotDealerGamma(
  currency: "BTC" | "ETH",
  now = Date.now(),
  opts: { convention?: SignConvention; neutralBandPct?: number; topStrikes?: number } = {},
): Promise<{ ok: true; snapshot: StoredGamma } | { ok: false; reason: string }> {
  try {
    const [summary, index] = await Promise.all([
      get<{ instrument_name: string; open_interest: number; mark_iv: number | null; underlying_price: number | null }[]>(`get_book_summary_by_currency?currency=${currency}&kind=option`),
      get<{ index_price: number }>(`get_index_price?index_name=${currency.toLowerCase()}_usd`),
    ]);
    const observedAt = Date.now();
    const rows: OptionRow[] = summary.map((s) => ({ instrument: s.instrument_name, openInterest: Number(s.open_interest), markIv: s.mark_iv === null ? null : Number(s.mark_iv), underlyingPrice: s.underlying_price === null ? null : Number(s.underlying_price) }));
    const convention = opts.convention ?? "dealer_short_calls_long_puts";
    const neutralBandPct = opts.neutralBandPct ?? 10;
    const topStrikes = opts.topStrikes ?? 5;
    const first = computeGex({ options: rows, indexPrice: index.index_price, nowMs: observedAt, convention, neutralBandPct, topStrikes });
    // Deribit's own gamma for the largest contributors.
    const contrib = rows
      .filter((r) => r.openInterest > 0)
      .map((r) => ({ r, w: r.openInterest * (r.markIv ?? 0) }))
      .sort((a, b) => b.w - a.w)
      .slice(0, TICKER_SAMPLE);
    const tickers = await Promise.all(
      contrib.map(async ({ r }) => {
        try {
          const t = await get<{ greeks?: { gamma?: number }; open_interest?: number }>(`ticker?instrument_name=${encodeURIComponent(r.instrument)}`);
          return { instrument: r.instrument, gamma: t.greeks?.gamma ?? null, oi: t.open_interest ?? null };
        } catch {
          return null;
        }
      }),
    );
    const byName = new Map(tickers.filter((t): t is NonNullable<typeof t> => t !== null).map((t) => [t.instrument, t]));
    const merged = rows.map((r) => {
      const t = byName.get(r.instrument);
      return t ? { ...r, gamma: t.gamma, openInterest: t.oi ?? r.openInterest } : r;
    });
    const g = byName.size > 0 ? computeGex({ options: merged, indexPrice: index.index_price, nowMs: observedAt, convention, neutralBandPct, topStrikes }) : first;
    const method = { ...g.method, ticker_greeks: `${byName.size} of ${rows.length} options use Deribit ticker greeks.gamma; the rest Black-76 from mark IV`, instruments_skipped: g.skipped };
    const snapshot: StoredGamma = {
      currency, observedAt, indexPrice: index.index_price, totalGex: g.totalGex, grossGex: g.grossGex, regime: g.regime,
      callWall: g.callWall, putWall: g.putWall, zeroGamma: g.zeroGamma, levels: g.levels, method, instruments: g.used,
    };
    if (g.used === 0) return { ok: false, reason: `${currency}: no usable options in the Deribit summary` };
    const d = await db();
    const { error } = await d.from("dealer_gamma_snapshots").upsert({
      currency, observed_at: new Date(observedAt).toISOString(), index_price: snapshot.indexPrice, total_gex: snapshot.totalGex,
      gross_gex: snapshot.grossGex, call_wall: snapshot.callWall, put_wall: snapshot.putWall, zero_gamma: snapshot.zeroGamma,
      levels: snapshot.levels as never, method: { ...method, regime: g.regime } as never, instruments: snapshot.instruments,
    }, { onConflict: "currency,observed_at" });
    if (error) return { ok: false, reason: error.message };
    void now;
    return { ok: true, snapshot };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "Deribit read failed" };
  }
}

type SnapRow = {
  currency: string; observed_at: string; index_price: number; total_gex: number; gross_gex: number; call_wall: number | null;
  put_wall: number | null; zero_gamma: number | null; levels: unknown; method: unknown; instruments: number;
};

function fromRow(r: SnapRow, neutralBandPct?: number): StoredGamma {
  const method = (r.method ?? {}) as Record<string, unknown>;
  const total = Number(r.total_gex);
  const gross = Number(r.gross_gex);
  // The regime is re-derived with the holder's neutral band when one is given.
  let regime: Regime = (method["regime"] as Regime | undefined) ?? "unknown";
  if (neutralBandPct !== undefined) regime = gross > 0 ? (Math.abs(total) / gross < neutralBandPct / 100 ? "neutral" : total > 0 ? "positive" : "negative") : "unknown";
  return {
    currency: r.currency as "BTC" | "ETH", observedAt: Date.parse(r.observed_at), indexPrice: Number(r.index_price), totalGex: total, grossGex: gross,
    regime, callWall: r.call_wall === null ? null : Number(r.call_wall), putWall: r.put_wall === null ? null : Number(r.put_wall),
    zeroGamma: r.zero_gamma === null ? null : Number(r.zero_gamma), levels: (Array.isArray(r.levels) ? r.levels : []) as GexLevel[], method, instruments: Number(r.instruments),
  };
}

export async function latestDealerGamma(currency: "BTC" | "ETH", neutralBandPct?: number): Promise<StoredGamma | null> {
  const d = await db();
  const { data } = await d.from("dealer_gamma_snapshots").select("*").eq("currency", currency).order("observed_at", { ascending: false }).limit(1).maybeSingle();
  return data ? fromRow(data as unknown as SnapRow, neutralBandPct) : null;
}

/** Every stored snapshot in a window, oldest first, for point-in-time backtests. */
export async function dealerGammaHistory(currency: "BTC" | "ETH", fromMs: number, toMs: number, neutralBandPct?: number): Promise<StoredGamma[]> {
  const d = await db();
  const out: StoredGamma[] = [];
  for (let page = 0; page < 60; page++) {
    const { data } = await d
      .from("dealer_gamma_snapshots")
      .select("*")
      .eq("currency", currency)
      .gte("observed_at", new Date(fromMs).toISOString())
      .lt("observed_at", new Date(toMs).toISOString())
      .order("observed_at", { ascending: true })
      .range(page * 1000, page * 1000 + 999);
    const rows = (data ?? []) as unknown as SnapRow[];
    out.push(...rows.map((r) => fromRow(r, neutralBandPct)));
    if (rows.length < 1000) break;
  }
  return out;
}

/** One cron step: BTC and ETH. SOL has no Deribit options and is never substituted. */
export async function snapshotAllDealerGamma(now = Date.now()): Promise<string[]> {
  const notes: string[] = [];
  for (const c of ["BTC", "ETH"] as const) {
    const r = await snapshotDealerGamma(c, now);
    notes.push(r.ok ? `${c}: ${r.snapshot.regime} gamma, ${r.snapshot.instruments} options` : `${c}: ${r.reason}`);
  }
  return notes;
}
