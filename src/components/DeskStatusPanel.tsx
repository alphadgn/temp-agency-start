import { useState } from "react";
import { Glossed } from "@/components/Term";
import { VenueChip, VenueSurface } from "@/components/VenueSurface";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { padTokenId } from "@/domain/token";
import { countersignPromotion, readDeskStatus } from "@/lib/desk-run.functions";
import { cn } from "@/lib/utils";
import { surfaceVenueOf } from "@/lib/venue-style";

/**
 * Proof of work. A TEMP that says it is working names the market it reads,
 * how often it reads it, and what the last read produced. A run that found
 * nothing is still a run and is still shown.
 */

function clock(iso: string | null): string {
  if (!iso) return "not yet";
  const d = new Date(iso);
  return d.toISOString().slice(5, 16).replace("T", " ");
}

const STATE_LABEL = {
  working: "working",
  waiting: "waiting on you",
  idle: "idle",
} as const;

export function DeskStatusPanel({ className }: { className?: string }) {
  const read = useServerFn(readDeskStatus);
  const query = useQuery({
    queryKey: ["desk-status"],
    queryFn: () => read(),
    refetchInterval: 20_000,
  });
  const status = query.data;

  return (
    <section className={cn("border-2 border-line bg-paper p-5", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="stencil text-ink-muted">On shift</h2>
        <span className="font-mono text-xs text-ink-faint">
          {status
            ? `${status.enabled ? "schedule on" : "schedule off"} · every ${status.intervalMinutes} min · last run ${clock(status.lastRunIso)} · next ${clock(status.nextRunIso)}`
            : "reading the record"}
        </span>
      </div>

      {status && (
        <p className="mt-2 font-mono text-xs text-ink-muted">
          {status.armedStrategy
            ? `Working to ${status.armedStrategy}.`
            : "No strategy is armed, so no TEMP can act."}{" "}
          {status.pending > 0
            ? `${status.pending} trade${status.pending === 1 ? "" : "s"} waiting on your decision.`
            : "Nothing is waiting on your decision."}
        </p>
      )}

      {status && status.workers.length === 0 && (
        <p className="mt-3 font-mono text-sm">No TEMP is posted to a desk yet.</p>
      )}

      {status && status.workers.length > 0 && (
        <div className="mt-3 grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-3">
          {status.workers.map((w) => (
            <div key={w.tempId} className="bg-paper p-3">
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-sm">{padTokenId(w.tempId)}</span>
                <span
                  className={cn(
                    "stencil px-2 py-0.5",
                    w.state === "working" && "bg-lime",
                    w.state === "waiting" && "bg-amber",
                    w.state === "idle" && "bg-sunk text-ink-muted",
                  )}
                >
                  {STATE_LABEL[w.state]}
                </span>
              </div>
              <div className="stencil mt-1 flex flex-wrap items-center gap-2 text-ink-muted">
                {w.desk} <VenueChip venue={w.venue} />
              </div>
              <p className="mt-1 font-mono text-[11px] text-ink-muted">{w.detail}</p>
              <p className="mt-1 font-mono text-[11px] text-ink-faint">
                last worked {clock(w.lastRunIso)}
              </p>
              <p className="mt-1 font-mono text-[11px]">
                Plan: {w.role} · {w.trades ? "may trade" : "does not trade"} ·{" "}
                {w.authority === "autonomous" ? "autonomous (Automatic)" : "countersign (you approve)"}
              </p>
              {w.planBlock && (
                <p className="mt-1 font-mono text-[11px]" style={{ color: "var(--color-tie)" }}>
                  Last run: {w.planBlock}
                </p>
              )}
              {w.checklist && (
                <VenueSurface as="details" venue={surfaceVenueOf(w.venue)} className="mt-2 border-2 border-line-soft p-2">
                  <summary className="stencil cursor-pointer text-[11px]">
                    Rule checks, last run {clock(w.checklist.at)}
                  </summary>
                  <ul className="mt-1 space-y-1 font-mono text-[11px] break-words">
                    {w.checklist.lines.map((l, i) => (
                      <li key={i} className={l.includes("✗") ? "text-tie" : undefined}>
                        <Glossed text={l} />
                      </li>
                    ))}
                  </ul>
                </VenueSurface>
              )}
              {w.pendingPromotion && (
                <PromotionSign tempId={w.tempId} from={w.pendingPromotion.from} to={w.pendingPromotion.to} />
              )}
            </div>
          ))}
        </div>
      )}

      {status && status.activity.length > 0 && (
        <div className="mt-4 border-2 border-line bg-terminal p-3 font-mono text-[11px] leading-[1.7] text-terminal-foreground">
          {status.activity.map((a, i) => (
            <div key={`${a.at}-${i}`}>
              {clock(a.at)} {a.line}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function PromotionSign({ tempId, from, to }: { tempId: number; from: string; to: string }) {
  const sign = useServerFn(countersignPromotion);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="mt-2 border-2 border-line bg-bg-raised p-2 font-mono text-[11px]">
      Earned {from} to {to}. It waits for your countersign.
      <button
        type="button"
        disabled={busy}
        className="stencil ml-2 border-2 border-line bg-lime px-2 py-0.5 disabled:opacity-50"
        onClick={async () => {
          setBusy(true);
          try {
            const r = await sign({ data: { tempId } });
            setMsg(r.detail);
            void qc.invalidateQueries();
          } catch (e) {
            setMsg(e instanceof Error ? e.message : "That did not complete.");
          } finally {
            setBusy(false);
          }
        }}
      >
        Countersign
      </button>
      {msg && <div className="mt-1">{msg}</div>}
    </div>
  );
}
