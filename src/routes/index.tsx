import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { WorkLogTerminal, type TerminalStatus } from "@/components/WorkLogTerminal";
import { TempPortrait } from "@/components/TempPortrait";
import { DESK_TITLE, RANK_TITLE } from "@/domain/events";
import { evaluatePromotion, floorProgressCells, foldCareer } from "@/domain/career";
import { foldFinancial, formatUsd } from "@/domain/financial";
import { padTokenId } from "@/domain/token";
import { foldRoster } from "@/domain/roster";
import { NEED_TEMP_MESSAGE, HOLDINGS_UNREAD_MESSAGE, needMessage, type HolderAccessStatus } from "@/domain/holder-access";
import { useVerifiedWallet } from "@/lib/auth";
import { holderPageAccess } from "@/lib/holder-gate.functions";
import { SESSION_NOTICE, useLedger } from "@/lib/ledger";
import { CollectionChart } from "@/components/CollectionChart";
import { MyAgentPerformance } from "@/components/MyAgentPerformance";
import { ShiftControls } from "@/components/ShiftControls";
import { cn } from "@/lib/utils";
import { requestWalletDialog } from "@/lib/wallet-slots";
import { DisplayControl } from "@/components/DisplayControl";
import socialPreview from "@/assets/temp-agency-social.jpg.asset.json";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "TEMP Agency: the work record of 2,222 digital workers" },
      {
        name: "description",
        content:
          "Hire a TEMP, give it assignments, and read every shift, decision and stand-aside on an append-only employment record.",
      },
      { property: "og:title", content: "TEMP Agency: the work record" },
      {
        property: "og:description",
        content:
          "Digital workers that price prediction markets. Career is earned from logged work; profit never buys rank.",
      },
      { property: "og:type", content: "website" },
      { property: "og:image", content: `https://temp-agency-start.lovable.app${socialPreview.url}` },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: "TEMP Agency coin with digital workers on the trading floor" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: `https://temp-agency-start.lovable.app${socialPreview.url}` },
    ],
  }),
  component: Home,
});

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="bg-paper p-4">
      <div className="stencil text-ink-muted">{label}</div>
      <div className="mt-2 font-mono text-2xl font-medium tabular-nums">{value}</div>
      {note && <div className="mt-1 font-mono text-[11px] text-ink-faint">{note}</div>}
    </div>
  );
}

function Home() {
  const { user, ready } = useVerifiedWallet();
  const [access, setAccess] = useState<HolderAccessStatus | null>(null);
  const [accessReady, setAccessReady] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    setNotice(needMessage(new URLSearchParams(window.location.search).get("need")));
  }, []);
  useEffect(() => {
    if (!ready) return;
    if (!user) {
      setAccess(null);
      setAccessReady(true);
      return;
    }
    let cancelled = false;
    setAccessReady(false);
    void holderPageAccess().then(
      (result) => {
        if (cancelled) return;
        setAccess(result.status);
        setAccessReady(true);
      },
      () => {
        if (cancelled) return;
        setAccess("unknown");
        setAccessReady(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [ready, user]);
  const showHolder = ready && accessReady && access === "allowed";
  const message = showHolder
    ? null
    : notice ?? (access === "none" ? NEED_TEMP_MESSAGE : access === "unknown" && user ? HOLDINGS_UNREAD_MESSAGE : null);
  const { events, appendedCount } = useLedger();

  const roster = useMemo(
    () =>
      foldRoster(events).map((temp) => {
        const career = foldCareer(temp.tempId, events);
        return { temp, career, verdict: evaluatePromotion(career) };
      }),
    [events],
  );

  const purse = useMemo(() => {
    const books = foldRoster(events).map((t) => foldFinancial(t.tempId, events));
    return {
      costBasisUsd: books.reduce((s, b) => s + b.costBasisUsd, 0),
      markedValueUsd: books.reduce((s, b) => s + b.markedValueUsd, 0),
      unpriced: books.reduce((s, b) => s + b.unpricedPositions, 0),
      complete: books.every((b) => b.valuationComplete),
    };
  }, [events]);

  const statuses: TerminalStatus[] = roster
    .filter((r) => r.career.onShift)
    .map((r) => ({
      tempId: r.career.tempId,
      text: `on shift at the ${DESK_TITLE[r.career.currentDesk ?? "research"]} desk: ${r.career.unitsOfWork} units of work, ${r.career.decisionsRecorded} decisions, ${r.career.standAsides} stand-asides`,
    }));

  const totals = roster.reduce(
    (acc, r) => ({
      units: acc.units + r.career.unitsOfWork,
      decisions: acc.decisions + r.career.decisionsRecorded,
      asides: acc.asides + r.career.standAsides,
    }),
    { units: 0, decisions: 0, asides: 0 },
  );

  return (
    <main className="home-page mx-auto max-w-6xl px-4 py-6">
      <DisplayControl />
      {message && <p role="status" className="mt-4 border border-line bg-paper px-3 py-2 text-sm">{message}</p>}
      {showHolder && (
      <section className="mt-8">
        <h2 className="text-xl">Roster</h2>
        {roster.length === 0 && (
          <p className="mt-1 font-mono text-sm text-ink-muted">
            {user ? "No TEMPs hired yet." : "Connect your wallet to hire a TEMP and open your record."}
          </p>
        )}
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {roster.map(({ temp, career, verdict }) => {
            const cells = floorProgressCells(career);
            return (
              <div key={temp.tempId} className="roster-card panel p-3">
                <Link to="/temps/$id" params={{ id: String(temp.tempId) }} className="block">
                  <TempPortrait tokenId={temp.tempId} />
                  <div className="mt-3 flex items-baseline justify-between">
                    <h3 className="text-base underline">{RANK_TITLE[career.rank]}</h3>
                    <span className="font-mono text-sm text-ink-muted">
                      {padTokenId(temp.tempId)}
                    </span>
                  </div>
                </Link>
                <div className="mt-1 font-mono text-xs">
                  {verdict.promotable ? (
                    <span className="text-on">ready for promotion</span>
                  ) : career.onShift ? (
                    <span className="text-on">on shift</span>
                  ) : (
                    <span className="text-ink-muted">off shift</span>
                  )}
                  <span className="text-ink-faint">
                    {" "}
                    · {DESK_TITLE[career.currentDesk ?? "research"]} desk
                  </span>
                </div>
                <div className="mt-3 flex gap-[2px] border-2 border-line">
                  {Array.from({ length: 7 }).map((_, i) => (
                    <div key={i} className={cn("h-3 flex-1", i < cells ? "bg-lime" : "bg-sunk")} />
                  ))}
                </div>
                <div className="mt-2 flex justify-between font-mono text-[11px] text-ink-muted">
                  <span>{career.xp} xp</span>
                  <span>{career.unitsOfWork} units</span>
                  <span>{career.standAsides} aside</span>
                </div>
                <ShiftControls career={career} className="mt-3 border-t-2 border-line-soft pt-3" />
              </div>
            );
          })}

        </div>
        <div className="mt-4">
          <div className="roster-totals border-2 border-line bg-line">
        <div className="grid grid-cols-2 gap-[2px] md:grid-cols-4">
          <Tile label="TEMPs hired" value={String(roster.length)} note="of 2,222 issued" />
          <Tile
            label="Units of work"
            value={String(totals.units)}
            note={`${totals.decisions} decisions, ${totals.asides} stand-asides`}
          />
          <Tile
            label="Cost basis"
            value={formatUsd(purse.costBasisUsd)}
            note="LIVE · real funds, paid for open positions"
          />
          <Tile
            label="Marked value"
            value={formatUsd(purse.markedValueUsd)}
            note={
              purse.complete
                ? "every open position has a usable price"
                : `valuation incomplete: ${purse.unpriced} position(s) excluded, no usable price`
            }
          />
        </div>
          </div>

          {user ? (
            <Link to="/hire" className="hire-another mt-2 inline-block border-2 border-line bg-lime px-3 py-1 font-mono text-xs hard-sm">
              + Hire another
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => requestWalletDialog("/hire")}
              className="mt-2 inline-block border-2 border-line bg-lime px-3 py-1 font-mono text-xs hard-sm"
            >
              + Hire another
            </button>
          )}
        </div>
      </section>
      )}


      <div className={showHolder ? "mt-8" : ""}><OwnerOrCollectionChart mode={!ready || (user && !accessReady) ? "checking" : showHolder ? "holder" : "public"} /></div>

      {showHolder && (
      <section className="mt-6">
        <h1 className="text-xl">Work log</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Every line below was folded from the append-only record. Stand-asides are logged
          decisions, not idleness.
        </p>
        <p className="mt-1 font-mono text-xs text-ink-faint">
          {appendedCount} event{appendedCount === 1 ? "" : "s"} appended this session.{" "}
          {SESSION_NOTICE}
        </p>
        <WorkLogTerminal className="mt-3" events={events} statuses={statuses} />
      </section>
      )}


      <section className="panel mt-8 max-w-2xl p-5">
        <h2 className="text-base">What is a TEMP?</h2>
        <p className="mt-2 text-sm">
          A TEMP is a digital worker you own. You hire it, give it assignments, and it works shifts
          on prediction markets: pricing a question from spot, realised volatility and time left,
          then comparing that price to what the venue charges.
        </p>
        <p className="mt-2 text-sm">
          It starts on Research with no ability to trade. Rank is earned from logged work alone -
          units of work, decision coverage, drawdown and turnover against its mandate. Profit never
          contributes. Longer explanations are on{" "}
          <Link to="/how-it-works" className="underline">
            How it works
          </Link>
          .
        </p>
      </section>
    </main>
  );
}

/**
 * Signed in: the holder's own per-strategy chart, after their roster. Signed
 * out: the public collection aggregate. Until the session is known, neither:
 * a signed-in holder never sees the public chart flash first.
 */
function OwnerOrCollectionChart({ mode }: { mode: "checking" | "public" | "holder" }) {
  if (mode === "checking") {
    return (
      <section className="panel p-3 sm:p-4" aria-busy="true">
        <p className="font-mono text-xs text-ink-muted">Checking your session.</p>
      </section>
    );
  }
  return mode === "holder" ? <MyAgentPerformance /> : <CollectionChart />;
}
