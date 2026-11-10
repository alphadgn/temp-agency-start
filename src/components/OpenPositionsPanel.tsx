import { tradeAnchor } from "@/domain/notification-routing";
import { useQuery } from "@tanstack/react-query";
import { VenueSurface } from "@/components/VenueSurface";
import { useServerFn } from "@tanstack/react-start";

import { listOpenPositions } from "@/lib/positions.functions";
import { formatPrice } from "@/domain/exits";
import { formatQty } from "@/domain/live-marks";
import { useAuth } from "@/lib/auth";
import { surfaceVenueOf } from "@/lib/venue-style";

const usd = (n: number | null) => {
  if (n === null) return "unknown";
  const d = n !== 0 && Math.abs(n) < 0.01 ? 4 : 2;
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};
const px = (n: number | null) => (n === null ? "unknown" : formatPrice(n));

/** Open positions the app opened, with their exits. Shown on My Desk and the Employment Record. */
export function OpenPositionsPanel({ id = "open-positions" }: { id?: string }) {
  const { user, ready } = useAuth();
  const fetchPositions = useServerFn(listOpenPositions);
  const q = useQuery({ queryKey: ["open-positions"], queryFn: () => fetchPositions(), enabled: ready && !!user, refetchInterval: 60_000 });
  return (
    <section id={id} className="mt-8 scroll-mt-20" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="text-xl">Open positions</h2>
      <p className="mt-1 max-w-2xl text-sm text-ink-muted">
        Positions this app opened, checked every minute and never blocked by Pause or Stop. The stop-loss sells to protect you, even at a loss; the take-profit sells at its target. Every other exit (RSI, topping tail, trim, max hold) sells only when it nets the strategy's minimum profit after fees, otherwise it keeps holding. Exits only sell coins this app bought.
      </p>
      {q.isLoading && <p className="mt-2 font-mono text-xs text-ink-muted">Reading positions.</p>}
      {q.error && <p className="mt-2 font-mono text-xs text-tie">{q.error instanceof Error ? q.error.message : "the read failed"}</p>}
      {q.data && q.data.length === 0 && <p className="mt-2 font-mono text-xs text-ink-muted">No open position.</p>}
      {q.data && q.data.length > 0 && (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {q.data.map((p) => (
            <VenueSurface as="article" key={p.id} id={tradeAnchor(p.tempId, p.pair)} venue={surfaceVenueOf(p.venue)} className="panel p-3 font-mono text-xs">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="stencil">{p.pair}{p.side === "short" ? " · SHORT" : ""} · TEMP #{p.tempId}</span>
                <span className={`stencil border-2 border-line px-2 py-0.5 ${p.mode === "paper" ? "bg-paper" : "accent-fill"}`}>
                  {p.mode === "paper" ? "PAPER" : "LIVE · real funds"}
                </span>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
                <dt className="text-ink-muted">Status</dt><dd>{p.status === "pending_entry" ? "waiting for the buy to fill" : p.side === "short" ? "open short (paper): stop above, take-profit below" : "open"}</dd>
                <dt className="text-ink-muted">Entry</dt><dd>{px(p.entry)}</dd>
                <dt className="text-ink-muted">Current stop</dt><dd>{px(p.stop)}{p.mode === "live" && p.status === "open" ? (p.protectiveOrder ? " (stop order at the venue)" : " (checked every minute)") : ""}</dd>
                <dt className="text-ink-muted">Target</dt><dd>{px(p.target)}</dd>
                <dt className="text-ink-muted">Held</dt><dd>{formatQty(p.remainingQty, p.lotDecimals)} of {formatQty(p.openedQty, p.lotDecimals)}</dd>
                <dt className="text-ink-muted">Trims done</dt><dd>{p.trimsDone}</dd>
                <dt className="text-ink-muted">Unrealised P&amp;L</dt><dd>{usd(p.unrealisedUsd)}</dd>
                <dt className="text-ink-muted">Realised so far</dt><dd>{usd(p.realisedUsd)}</dd>
              </dl>
              {p.unprotected && (
                <p role="alert" className="mt-2 border-2 border-line bg-tie px-2 py-1 font-bold text-paper">
                  UNPROTECTED: no native stop at the venue{p.protectionError ? ` (${p.protectionError})` : ""}. The per-minute check still enforces the stop.
                </p>
              )}
              {p.exitFailures >= 3 && (
                <p role="alert" className="mt-2 border-2 border-line bg-tie px-2 py-1 text-paper">
                  The exit failed {p.exitFailures} times in a row: {p.exitError ?? "no reason given"}.{p.exitRetryAt ? ` Next try ${new Date(p.exitRetryAt).toISOString().slice(11, 16)} UTC.` : ""}
                </p>
              )}
              {p.lastNote && <p className="mt-2 break-words text-ink-muted">{p.lastNote}</p>}
            </VenueSurface>
          ))}
        </div>
      )}
    </section>
  );
}
