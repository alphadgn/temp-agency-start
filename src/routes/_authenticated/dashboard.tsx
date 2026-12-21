import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { foldRoster } from "@/domain/roster";
import { foldCareer } from "@/domain/career";
import { AutomationStrip } from "@/components/AutomationStrip";
import { deskSummary, toLedgers, type ExcludedPosition } from "@/domain/dashboard";
import { ProposalsSection } from "@/components/ProposalsSection";
import { OpenPositionsPanel } from "@/components/OpenPositionsPanel";
import { FundsPanel } from "@/components/FundsPanel";
import { KrakenPortfolioPanel } from "@/components/KrakenPortfolioPanel";
import { DeskStatusPanel } from "@/components/DeskStatusPanel";
import { VenueSwitch } from "@/components/VenueSwitch";
import { padTokenId } from "@/domain/token";
import { useLedger } from "@/lib/ledger";
import { useMountedNow } from "@/lib/now";
import { SectionTabs } from "@/components/SectionTabs";
import { AgentCard } from "@/components/AgentCard";
import { AgentWindow } from "@/components/AgentWindow";
import { EmployeeDetails } from "@/components/EmployeeDetails";
import { employeeTrades } from "@/domain/employee-trades";
import { readEmployeePositions } from "@/lib/employee-positions.functions";
import { readMyAgentCommissions } from "@/lib/agent-registry.functions";
import { useEmployeeLive } from "@/lib/employee-live";
import { useEmployeePrices } from "@/lib/employee-prices";
import { agentCard, capsFrom, money, signedMoney } from "@/domain/agent-card";
import { startOfUtcDay } from "@/domain/desk-run";
import { listProposals } from "@/lib/desk-run.functions";
import { listAssignments } from "@/lib/assignments.functions";
import { listStrategies } from "@/lib/strategy.functions";
import { readFunds } from "@/lib/funds.functions";
import { listOpenPositions } from "@/lib/positions.functions";
import { positionAlerts } from "@/domain/exit-guard";
import { ExitAlertBanner } from "@/components/ExitAlertBanner";
import { KrakenMinimumBanner } from "@/components/KrakenMinimumBanner";
import { myTemps } from "@/lib/chain.functions";
import { pnlBook } from "@/domain/pnl";
import { PnlChart } from "@/components/PnlChart";
import { getStaffStatus } from "@/lib/admin.functions";
import { useAuth } from "@/lib/auth";

/** How often the desk re-reads everything on it. */
const LIVE_MS = 15_000;
/** Wallet TEMPs shown as preview cards before any is hired. */

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "My desk: TEMP Agency" },
      {
        name: "description",
        content:
          "Your employee cards, asset and exchange labels, expandable live trade printouts, roster and proposals, with private live record updates.",
      },
      { property: "og:title", content: "My desk: TEMP Agency" },
      {
        property: "og:description",
        content: "Employee cards and full trade printouts, with asset and exchange labels and private live updates.",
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
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const toggle = (id: number) => setSelectedId((previous) => previous === id ? null : id);
  useEffect(() => {
    if (selectedId === null) return;
    const frame = requestAnimationFrame(() => document.getElementById("employee-details")?.scrollIntoView({ block: "start", behavior: "auto" }));
    return () => cancelAnimationFrame(frame);
  }, [selectedId]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), LIVE_MS);
    return () => clearInterval(t);
  }, []);

  const { events, reload } = useLedger();
  const automationStatuses = useMemo(() => foldRoster(events)
    .map((t) => foldCareer(t.tempId, events))
    .filter((c) => c.onShift)
    .map((c) => ({
      tempId: c.tempId,
      text: `on shift: ${c.unitsOfWork} units of work, ${c.decisionsRecorded} decisions, ${c.standAsides} stand-asides`,
    })), [events]);
  // The record is re-read while the desk is open, so the cards move live.
  useEffect(() => {
    const t = setInterval(reload, LIVE_MS);
    return () => clearInterval(t);
  }, [reload]);
  const now = useMountedNow();

  const summary = useMemo(() => {
    const roster = foldRoster(events);
    const ledgers = toLedgers(
      roster.map((r) => r.tempId),
      events,
    );
    return deskSummary(ledgers, roster, now ?? 0);
  }, [events, now]);

  const proposalsFn = useServerFn(listProposals);
  const postingsFn = useServerFn(listAssignments);
  const strategiesFn = useServerFn(listStrategies);
  const fundsFn = useServerFn(readFunds);
  const holdingsFn = useServerFn(myTemps);
  const staffFn = useServerFn(getStaffStatus);
  const { user } = useAuth();
  const liveStatus = useEmployeeLive(user?.id ?? null, reload);
  const employeePositionsFn = useServerFn(readEmployeePositions);
  const commissionsFn = useServerFn(readMyAgentCommissions);
  const employeePositions = useQuery({ queryKey: ["employee-positions", user?.id], queryFn: () => employeePositionsFn(), enabled: !!user, refetchInterval: LIVE_MS });
  const commissions = useQuery({ queryKey: ["agent-commissions", user?.id], queryFn: () => commissionsFn(), enabled: !!user, refetchInterval: LIVE_MS });
  const { data: staff } = useQuery({
    queryKey: ["staff-status", user?.id ?? null],
    queryFn: () => staffFn(),
    enabled: !!user,
    staleTime: 60_000,
  });
  const proposals = useQuery({
    queryKey: ["proposals", user?.id],
    queryFn: () => proposalsFn(),
    refetchInterval: LIVE_MS,
  });
  const postings = useQuery({
    queryKey: ["assignments", user?.id],
    queryFn: () => postingsFn(),
    refetchInterval: LIVE_MS,
  });
  const strategies = useQuery({
    queryKey: ["strategies", user?.id],
    queryFn: () => strategiesFn(),
    refetchInterval: LIVE_MS,
  });
  const funds = useQuery({
    queryKey: ["funds", user?.id],
    queryFn: () => fundsFn({ data: undefined }),
    refetchInterval: 30_000,
  });
  // The same owner-scoped live mark reader as Open Positions, plus the public bid overlay.
  const positionsFn = useServerFn(listOpenPositions);
  const positions = useQuery({
    queryKey: ["open-positions", user?.id],
    queryFn: () => positionsFn(),
    refetchInterval: LIVE_MS,
  });
  const held = useQuery({
    queryKey: ["held-temps", user?.id],
    queryFn: () => holdingsFn({ data: { refresh: false } }),
    staleTime: 60_000,
  });
  const streamed = useEmployeePrices(positions.data ?? []);

  const cards = useMemo(() => {
    const desks = new Map(
      (postings.data ?? []).filter((a) => a.active).map((a) => [a.tempId, a.desk] as const),
    );
    const caps = capsFrom(
      (strategies.data ?? []).filter((st) => st.armed).flatMap((st) => st.rules),
    );
    const rows = proposals.data ?? [];
    const make = (tempId: number) =>
      agentCard({
        tempId,
        events,
        desk: desks.get(tempId) ?? null,
        proposals: rows,
        caps,
        dayStartMs: startOfUtcDay(nowMs),
        liveMarks: streamed.rows,
      });
    const rosterIds = foldRoster(events).map((r) => r.tempId);
    const registeredIds = (commissions.data?.agents ?? []).filter((a) => a.status === "active").map((a) => a.tokenId);
    const tradeIds = (employeePositions.data ?? []).map((p) => p.tempId);
    return [...new Set([...rosterIds, ...registeredIds, ...tradeIds])].map((id) => employeeTrades(make(id), employeePositions.data ?? [], streamed.rows, events));
  }, [events, postings.data, strategies.data, proposals.data, nowMs, streamed.rows, employeePositions.data, commissions.data]);

  // Nothing hired yet: the wallet's TEMPs, at zero, so the desk shows how
  // each card will look.
  const previews = useMemo(() => {
    if (cards.length > 0) return [];
    return (held.data?.tokenIds ?? [])
      .map((tempId) =>
        employeeTrades(agentCard({ tempId, events: [], desk: null, proposals: [], caps: null, dayStartMs: 0 }), [], [], []),
      );
  }, [cards.length, held.data]);
  const heldCount = held.data?.tokenIds.length ?? 0;
  const selectedCard = [...cards, ...previews].find((c) => c.tempId === selectedId);
  const alerts = useMemo(() => positionAlerts(positions.data ?? []), [positions.data]);
  const book = useMemo(
    () =>
      pnlBook(
        events,
        foldRoster(events).map((r) => r.tempId),
        startOfUtcDay(nowMs),
      ),
    [events, nowMs],
  );

  const onDuty = cards.filter((c) => c.onDuty).length;
  // Everything at the venues: cash plus coins at the bid.
  const balances = (funds.data ?? []).filter((f) => (f.totalUsd ?? f.balanceUsd) !== null);
  const totalBalance = balances.reduce((sum, f) => sum + (f.totalUsd ?? f.balanceUsd ?? 0), 0);
  const fundsConnected = (funds.data ?? []).some((f) => f.connected);
  const totalPnl = summary.book.totalPnlCents === null ? null : summary.book.totalPnlCents / 100;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <ExitAlertBanner alerts={alerts} />
      <KrakenMinimumBanner />


      <section className="-mx-4 bg-[#0b0f14] px-4 py-6 text-white sm:mx-0 sm:border-2 sm:border-line sm:px-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <h1 className="w-full text-center font-display text-[clamp(1.5rem,8vw,2.25rem)] font-black uppercase leading-tight tracking-tight text-white lg:w-auto">
            <span className="block">Your agents</span>
            <span className="block text-lime">One home desk</span>
          </h1>
          <dl className="grid grid-cols-3 border border-white/15 font-mono">
            <div className="border-r border-white/15 p-2.5 sm:p-3">
              <dt className="text-[9px] uppercase tracking-wider text-white/60">Active agents</dt>
              <dd className="mt-1 text-base text-[#3ddc84] sm:text-lg">
                {onDuty} / {cards.length || heldCount}
              </dd>
            </div>
            <div className="border-r border-white/15 p-2.5 sm:p-3">
              <dt className="text-[9px] uppercase tracking-wider text-white/60">Trading balance</dt>
              <dd className="mt-1 text-base text-[#3ddc84] sm:text-lg">
                {funds.isLoading
                  ? "…"
                  : balances.length > 0
                    ? money(totalBalance)
                    : fundsConnected
                      ? "retrying…"
                      : "not connected"}
              </dd>
            </div>
            <div className="p-2.5 sm:p-3">
              <dt className="text-[9px] uppercase tracking-wider text-white/60">Total P&amp;L</dt>
              <dd
                className={
                  "mt-1 text-base sm:text-lg " +
                  (totalPnl === null
                    ? "text-white/60"
                    : totalPnl < 0
                      ? "text-[#ff5a5a]"
                      : "text-[#3ddc84]")
                }
              >
                {summary.book.positions === 0 ? money(0) : signedMoney(totalPnl)}
              </dd>
            </div>
          </dl>
        </div>

        <p role="status" className="mt-3 font-mono text-[10px] text-white/60">{liveStatus}. {streamed.status}. {positions.dataUpdatedAt > 0 ? `Last full mark read: ${new Date(positions.dataUpdatedAt).toISOString().slice(11, 19)} UTC.` : "Reading price marks."}</p>
        {(employeePositions.isError || positions.isError || commissions.isError) && <p role="alert" className="mt-2 text-xs text-white">Some trade details or commissions could not be refreshed. Last readable values remain on screen; retrying.</p>}

        {cards.length === 0 && previews.length > 0 ? (
          <>
            <p className="mt-6 font-mono text-xs text-white/60">
              No TEMP hired yet. These are the TEMPs in your wallet, at zero: each card fills in
              live once it is{" "}
              <Link to="/hire" className="text-lime underline">
                hired
              </Link>
              .
            </p>
            <AgentWindow ids={previews.map((c) => c.tempId)} label="Employee cards" className="mt-3" onJump={setSelectedId}>
            <div className="grid gap-3 sm:grid-cols-2">
              {previews.map((card, i) => (
                <AgentCard
                  key={card.tempId}
                  card={card}
                  featured={i === 0}
                  preview
                  selected={selectedId === card.tempId}
                  onToggle={() => toggle(card.tempId)}
                  rarity={held.data?.rarity?.[card.tempId]}
                  imageUrl={held.data?.images?.[card.tempId]}
                />
              ))}
            </div>
            </AgentWindow>
            {heldCount > previews.length && (
              <p className="mt-2 font-mono text-[10px] text-white/50">
                Showing {previews.length} of {heldCount}.{" "}
                <Link to="/hire" className="text-lime underline">
                  See all on the hire page
                </Link>
              </p>
            )}
          </>
        ) : cards.length === 0 ? (
          <div className="mt-6 border border-white/15 p-4 font-mono text-sm">
            {held.isLoading ? (
              "Reading the TEMPs in your wallet…"
            ) : (
              <>
                No TEMP hired yet.{" "}
                <Link to="/hire" className="text-lime underline">
                  Hire from your wallet
                </Link>{" "}
                and its card appears here.
              </>
            )}
          </div>
        ) : (
          <AgentWindow ids={cards.map((c) => c.tempId)} label="Employee cards" className="mt-6" onJump={setSelectedId}>
          <div className="grid gap-3 sm:grid-cols-2">
            {cards.map((card, i) => (
              <AgentCard
                key={card.tempId}
                card={card}
                featured={i === 0}
                selected={selectedId === card.tempId}
                onToggle={() => toggle(card.tempId)}
                rarity={held.data?.rarity?.[card.tempId]}
                imageUrl={held.data?.images?.[card.tempId]}
                alerts={alerts.filter((a) => a.tempId === card.tempId)}
              />
            ))}
          </div>
          </AgentWindow>
        )}
        {selectedCard && <EmployeeDetails card={selectedCard} agent={commissions.data?.agents.find((a) => a.tokenId === selectedCard.tempId)} authorityError={commissions.isError} onClose={() => setSelectedId(null)} />}
      </section>

      <section className="-mx-4 mt-4 bg-[#0b0f14] px-4 py-4 font-mono text-white sm:mx-0 sm:border-2 sm:border-line sm:px-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-white">
              Realised P&amp;L, after fees
            </div>
            <div
              className={
                "text-2xl tabular-nums " +
                (book.realisedUsd < 0 ? "text-[#ff5a5a]" : "text-[#3ddc84]")
              }
            >
              {signedMoney(book.realisedUsd)}
            </div>
          </div>
          <Link to="/performance" className="text-[11px] text-lime underline">
            Full track record
          </Link>
        </div>
        <div className="mt-3">
          <PnlChart points={book.curve} nowMs={nowMs} height={180} />
        </div>
      </section>

      <div className="mt-8">
        <AutomationStrip events={events} statuses={automationStatuses} />
      </div>
      <h2 className="mt-4 text-xl">Desk details</h2>

      <VenueSwitch className="mt-4" />

      <div className="mt-4">
        <FundsPanel />
      </div>

      <KrakenPortfolioPanel className="mt-4" showConnect={false} />

      <DeskStatusPanel className="mt-4" />

      <div className="mt-4">
        <IncompleteNotice excluded={summary.excludedPositions} />
      </div>

      <section className="mt-8">
        <h2 className="text-xl">Awaiting your signature</h2>
        {summary.proposals.length === 0 ? (
          <p className="panel mt-3 p-4 text-sm">
            A Copilot TEMP raises a proposal from an actionable decision; none waiting.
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

      <OpenPositionsPanel />
      <ProposalsSection />
    </main>
  );
}
