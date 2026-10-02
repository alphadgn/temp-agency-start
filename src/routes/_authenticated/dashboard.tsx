import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { DESK_TITLE, RANK_TITLE } from "@/domain/events";
import { foldRoster } from "@/domain/roster";
import { deskSummary, toLedgers, type ExcludedPosition } from "@/domain/dashboard";
import { ProposalsTable } from "@/components/ProposalsTable";
import { FundsPanel } from "@/components/FundsPanel";
import { KrakenPortfolioPanel } from "@/components/KrakenPortfolioPanel";
import { DeskStatusPanel } from "@/components/DeskStatusPanel";
import { VenueSwitch } from "@/components/VenueSwitch";
import { padTokenId } from "@/domain/token";
import { useLedger } from "@/lib/ledger";
import { useMountedNow } from "@/lib/now";
import { SectionTabs } from "@/components/SectionTabs";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "My desk: TEMP Agency" },
      {
        name: "description",
        content:
          "Your roster, your open books and the proposals waiting on your signature, every figure folded from the employment record in one read.",
      },
      { property: "og:title", content: "My desk: TEMP Agency" },
      {
        property: "og:description",
        content: "One read, one source: roster, valuation and proposals folded from the record.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Dashboard,
});

function usd(cents: number): string {
  const v = cents / 100;
  return `${v < 0 ? "-" : ""}$${Math.abs(v).toFixed(2)}`;
}

function signedUsd(cents: number | null): string {
  if (cents === null) return "unpriced";
  const v = cents / 100;
  return `${v >= 0 ? "+" : "-"}$${Math.abs(v).toFixed(2)}`;
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="bg-paper p-4">
      <div className="stencil text-ink-muted">{label}</div>
      <div className="mt-2 font-mono text-2xl font-medium tabular-nums">{value}</div>
      {note && <div className="mt-1 font-mono text-[11px] text-ink-faint">{note}</div>}
    </div>
  );
}

function IncompleteNotice({ excluded }: { excluded: readonly ExcludedPosition[] }) {
  if (excluded.length === 0) return null;
  return (
    <div className="border-2 border-line bg-sunk p-3">
      <p className="font-mono text-xs">
        Valuation incomplete. {excluded.length} position
        {excluded.length === 1 ? " has" : "s have"} no usable price and{" "}
        {excluded.length === 1 ? "is" : "are"} excluded from every total below. Cost is never
        substituted for an unknown mark.
      </p>
      <ul className="mt-2">
        {excluded.map((p) => (
          <li key={p.positionId} className="font-mono text-[11px] text-ink-muted">
            {p.positionId} · {p.market} · {p.settled ? "settled" : "open"} · unpriced
          </li>
        ))}
      </ul>
    </div>
  );
}

function Dashboard() {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const { events } = useLedger();
  const now = useMountedNow();

  const summary = useMemo(() => {
    const roster = foldRoster(events);
    const ledgers = toLedgers(
      roster.map((r) => r.tempId),
      events,
    );
    return deskSummary(ledgers, roster, now ?? 0);
  }, [events, now]);

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">My desk</h1>
      <p className="mt-2 max-w-3xl text-sm text-ink-muted">
        Every figure here is folded from the employment record in one read, so each one can be
        checked against the record it came from. Nothing on this page is stored beside it.
      </p>

      <VenueSwitch className="mt-4" />

      <div className="mt-4">
        <FundsPanel />
      </div>

      <KrakenPortfolioPanel className="mt-4" />

      <DeskStatusPanel className="mt-4" />

      <div className="mt-4">
        <IncompleteNotice excluded={summary.excludedPositions} />
      </div>

      <section className="mt-4 border-2 border-line bg-line">
        <div className="grid grid-cols-2 gap-[2px] md:grid-cols-4">
          <Tile
            label="Staff"
            value={String(summary.staff)}
            note={`${summary.onShift} on shift, ${summary.promotable} ready for promotion`}
          />
          <Tile
            label="Books held"
            value={String(summary.booksHeld)}
            note="TEMPs holding an open position"
          />
          <Tile
            label="Cost basis"
            value={usd(summary.costBasisCents)}
            note="paid for open positions"
          />
          <Tile
            label="Marked value"
            value={usd(summary.markedValueCents)}
            note={
              summary.marksComplete
                ? "every position has a usable price"
                : `${summary.excludedPositions.length} position(s) excluded: unpriced`
            }
          />
          <Tile
            label="P&L"
            value={summary.book.positions === 0 ? "no position" : signedUsd(summary.book.totalPnlCents)}
            note={
              summary.book.positions === 0
                ? "real money at the venue"
                : `${signedUsd(summary.book.openPnlCents)} open, ${signedUsd(summary.book.realisedPnlCents)} realised${summary.book.marksComplete ? "" : ": some positions unpriced"}`
            }
          />
          <Tile
            label="Hit rate"
            value={
              summary.hitRate === null
                ? "no closed positions yet"
                : `${Math.round(summary.hitRate * 100)}%`
            }
            note={`${summary.wins} of ${summary.closedPositions} closed, ${summary.fills} fills, ${summary.refusals} refusals`}
          />
        </div>
      </section>

      <p className="mt-2 font-mono text-xs text-ink-faint">
        {summary.xp} XP earned across the roster. It is a tally you asked to see: no rank on this
        page is computed from money, and money never contributes to XP.
      </p>

      <section className="mt-8">
        <h2 className="text-xl">Your TEMPs</h2>
        <div className="mt-3 overflow-x-auto border-2 border-line">
          <table className="w-full min-w-[46rem] border-collapse bg-paper text-left">
            <thead>
              <tr className="border-b-2 border-line">
                {["TEMP", "Rank", "Desk", "Shift", "XP", "Cost basis", "Marked value"].map((h) => (
                  <th key={h} scope="col" className="stencil px-3 py-2 text-ink-muted">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {summary.temps.map((t) => (
                <tr key={t.tempId} className="border-b-2 border-line-soft">
                  <td className="px-3 py-2">
                    <Link
                      to="/temps/$id"
                      params={{ id: String(t.tempId) }}
                      className="font-mono text-sm underline"
                    >
                      {padTokenId(t.tempId)}
                    </Link>
                    <div className="text-xs text-ink-muted">{t.name}</div>
                  </td>
                  <td className="px-3 py-2 font-mono text-sm">
                    {RANK_TITLE[t.rank]}
                    {t.promotable && <span className="text-on"> · ready</span>}
                  </td>
                  <td className="px-3 py-2 font-mono text-sm">
                    {t.desk ? DESK_TITLE[t.desk] : "unassigned"}
                  </td>
                  <td className="px-3 py-2 font-mono text-sm">
                    {t.onShift ? <span className="text-on">on shift</span> : "off shift"}
                  </td>
                  <td className="px-3 py-2 font-mono text-sm tabular-nums">{t.xp}</td>
                  <td className="px-3 py-2 font-mono text-sm tabular-nums">
                    {usd(t.costBasisCents)}
                  </td>
                  <td className="px-3 py-2 font-mono text-sm tabular-nums">
                    {t.markedValueCents === null ? "unpriced" : usd(t.markedValueCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-xl">Awaiting your signature</h2>
        {summary.proposals.length === 0 ? (
          <p className="panel mt-3 p-4 text-sm">
            A Copilot TEMP raises a proposal from an actionable decision; none is waiting.
          </p>
        ) : (
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            {summary.proposals.map((p) => (
              <div key={p.proposalId} className="panel p-4">
                <div className="flex items-baseline justify-between">
                  <span className="stencil text-ink-muted">{p.state.replace("_", " ")}</span>
                  <Link
                    to="/temps/$id"
                    params={{ id: String(p.tempId) }}
                    className="font-mono text-sm underline"
                  >
                    {padTokenId(p.tempId)}
                  </Link>
                </div>
                <p className="mt-2 text-sm">{p.market}</p>
                <p className="mt-1 font-mono text-xs text-ink-muted">
                  buy {p.outcome} · {p.shares} shares at {p.limitCents}c · most it can lose{" "}
                  {usd(p.maxLossCents)}
                </p>
                <p className="mt-1 font-mono text-[11px] text-ink-faint">{p.rationale}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      <ProposalsTable nowMs={nowMs} />
    </main>
  );
}
