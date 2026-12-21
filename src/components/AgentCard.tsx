import { Link } from "@tanstack/react-router";
import { StrategyLink } from "@/components/StrategyLink";

import { TempPortrait } from "@/components/TempPortrait";
import { DESK_TITLE, RANK_TITLE } from "@/domain/events";
import {
  FLOOR_CELLS,
  money,
  signedMoney,
  type AgentCard as Card,
  type CardTrade,
} from "@/domain/agent-card";
import { formatQty } from "@/domain/live-marks";
import { padTokenId } from "@/domain/token";
import { cn } from "@/lib/utils";
import { ExitAlertBanner } from "@/components/ExitAlertBanner";
import type { PositionAlert } from "@/domain/exit-guard";
import { VenueChip } from "@/components/VenueSurface";
import { tradeIdentity } from "@/domain/employee-trades";

/** One TEMP on the home desk, in the dark employee-record style. Live money only. */

function pnlClass(v: number | null): string {
  if (v === null) return "text-white/50";
  return v < 0 ? "text-[#ff5a5a]" : "text-[#3ddc84]";
}

function Row({ label, value, tone }: { label: string; value: string; tone?: string | undefined }) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-[3px]">
      <span className={cn("text-white/60", tone)}>{label}</span>
      <span className={cn("tabular-nums text-white", tone)}>{value}</span>
    </div>
  );
}

function Trades({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: readonly CardTrade[];
  empty: string;
}) {
  return (
    <div className="mt-3">
      <div className="text-white/60">
        {title} ({rows.length})
      </div>
      {rows.length === 0 ? (
        <div className="mt-1 text-[10px] text-white/35">{empty}</div>
      ) : (
        <ul className="mt-1 space-y-[3px]">
          {rows.slice(0, 4).map((t) => {
            const identity = tradeIdentity(t.market, "venue" in t && typeof t.venue === "string" ? t.venue : null);
            return (
            <li key={t.id} className="border-b border-white/15 py-1">
              <span className="flex flex-wrap items-center gap-1 text-white" title={t.market}>
                <VenueChip venue={identity.venue} />
                {!identity.venue && <span className="text-white/60">Exchange not recorded</span>}
                <span className="break-all font-bold">{"side" in t && typeof t.side === "string" ? (t.side === "long" ? "Buy" : t.side) : ""} {identity.pair}</span>
              </span>
              <span className="mt-1 flex justify-between gap-2">
              <span className="tabular-nums text-white/60">{formatQty(t.size, t.lotDecimals)}</span>
              <span className={cn("tabular-nums", pnlClass(t.pnlUsd))}>
                {signedMoney(t.pnlUsd)}
              </span>
              </span>
            </li>
          );})}
          {rows.length > 4 && <li className="text-white/60">+{rows.length - 4} more in full details</li>}
        </ul>
      )}
    </div>
  );
}

export function AgentCard({
  card,
  featured,
  preview,
  rarity,
  imageUrl,
  alerts = [],
  selected = false,
  onToggle,
}: {
  card: Card;
  /** Failing exits and unprotected live positions of this TEMP: shown in red. */
  alerts?: readonly PositionAlert[];
  featured?: boolean;
  /** In the wallet but not hired: shown at zero, with a link to hire it. */
  preview?: boolean;
  /** OpenSea rarity rank, 1 the rarest. */
  rarity?: number | undefined;
  /** Portrait already known (Alchemy's CDN), tried first. */
  imageUrl?: string | undefined;
  selected?: boolean;
  onToggle?: () => void;
}) {
  return (
    <article
      data-agent-id={card.tempId}
      onClick={(e) => { if (!(e.target as HTMLElement).closest("a,button")) onToggle?.(); }}
      className={cn(
        "flex min-w-0 flex-col border-2 bg-[#0f141b] font-mono text-[11px]",
        selected || featured ? "border-lime" : "border-white/15",
        onToggle && "cursor-pointer",
      )}
    >
      {/* Employee record header */}
      <header className="bg-lime p-3 text-[#10151c]">
        <div className="flex gap-3">
          <Link
            to="/temps/$id"
            params={{ id: String(card.tempId) }}
            className="block w-[4.5rem] shrink-0 border-2 border-[#10151c] bg-[#10151c]"
          >
            <TempPortrait tokenId={card.tempId} src={imageUrl} />
          </Link>
          <div className="min-w-0">
            <div className="text-[9px] uppercase tracking-[0.15em] opacity-70">Employee record</div>
            <div className="font-display text-lg font-black leading-tight">
              TEMP#{padTokenId(card.tempId).replace(/^#/, "")}
            </div>
            <div className="truncate text-[10px] font-bold uppercase tracking-wider">
              {preview ? "Not hired yet" : card.desk ? DESK_TITLE[card.desk] : "Not posted"}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              <span className="inline-flex items-center gap-1 border-2 border-[#10151c] bg-white/70 px-1 text-[9px] uppercase">
                <span
                  aria-hidden
                  className={cn(
                    "inline-block h-1.5 w-1.5 rounded-full",
                    card.onDuty ? "bg-[#1f8f4e]" : "bg-[#8a8f98]",
                  )}
                />
                {card.onDuty ? "Punched in" : "Off duty"}
              </span>
              <span className="border-2 border-[#10151c] bg-white/70 px-1 text-[9px] uppercase">
                {RANK_TITLE[card.rank]}
              </span>
              {rarity !== undefined && (
                <span
                  className="border-2 border-[#10151c] bg-white/70 px-1 text-[9px] uppercase"
                  title="OpenSea rarity rank out of 2,222 (1 is the rarest)"
                >
                  Rarity #{rarity}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="mt-2 text-[9px] uppercase tracking-[0.15em] opacity-70">
          Floor progress{card.promotable ? " · ready for promotion" : ""}
        </div>
        <div className="flex items-center gap-2">
          <span className="font-display text-xl font-black">{preview ? 0 : card.floorProgressPct}%</span>
          <div className="flex flex-1 gap-[3px]" aria-hidden>
            {Array.from({ length: FLOOR_CELLS }, (_, i) => (
              <span
                key={i}
                className={cn(
                  "h-2 flex-1 border border-[#10151c]",
                  i < (preview ? 0 : card.floorCells) ? "bg-[#1f8f4e]" : "bg-[#10151c]/15",
                )}
              />
            ))}
          </div>
        </div>
      </header>

      <ExitAlertBanner alerts={alerts} compact />
      {onToggle && <button type="button" aria-expanded={selected} aria-controls="employee-details" onClick={onToggle} className="m-2 border-2 border-lime p-2 text-lime">
        {selected ? "Hide" : "Show"} details for TEMP #{card.tempId}
      </button>}

      {/* Allowable limit */}
      <section className="m-2 border border-white/15 p-2.5">
        <div className="uppercase tracking-wider text-white">Allowable limit</div>
        <div className="mt-1.5">
          <Row label="Per order" value={money(card.limits?.perOrderUsd ?? 0)} />
          <Row label="Open ceiling" value={money(card.limits?.ceilingUsd ?? 0)} />
          <Row label="Used" value={money(card.limits?.usedUsd ?? 0)} />
          <Row
            label="Room left"
            value={money(card.limits?.roomLeftUsd ?? 0)}
            tone="text-[#3ddc84]"
          />
        </div>
        {!card.limits && (
          <p className="mt-1 text-[10px] text-white/45">
            No strategy armed:{" "}
            <StrategyLink className="underline">
              arm one
            </StrategyLink>{" "}
            to set the limits.
          </p>
        )}
      </section>

      {/* Live trading */}
      <section className="m-2 mt-0 flex-1 border border-white/15 p-2.5">
        <div className="uppercase tracking-wider text-white">Live trading</div>
        <div className="mt-1.5">
          <Row label="Trading balance" value={money(card.deployedUsd)} />
          <Row
            label="Open P&L"
            value={card.active.length === 0 ? money(0) : signedMoney(card.openPnlUsd)}
            tone={card.active.length === 0 ? undefined : pnlClass(card.openPnlUsd)}
          />
          <Row label="Orders resting" value={String(card.resting)} />
        </div>
        <Trades
          title="Active trades"
          rows={card.active}
          empty={
            preview
              ? "Hire this TEMP to start."
              : card.rank === "intern"
                ? "In training: trades once promoted."
                : "No open trade."
          }
        />
        <Trades title="Trade history" rows={card.history} empty="Nothing closed yet." />
        {preview && (
          <Link
            to="/hire"
            className="stencil mt-3 block border-2 border-lime px-2 py-1.5 text-center text-lime"
          >
            Hire TEMP#{padTokenId(card.tempId).replace(/^#/, "")}
          </Link>
        )}
      </section>
    </article>
  );
}
