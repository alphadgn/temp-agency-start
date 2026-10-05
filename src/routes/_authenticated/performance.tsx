import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { foldCareer } from "@/domain/career";
import { RANK_TITLE } from "@/domain/events";
import { foldRoster } from "@/domain/roster";
import { padTokenId } from "@/domain/token";
import { money, signedMoney } from "@/domain/agent-card";
import { startOfUtcDay } from "@/domain/desk-run";
import { curveSince, pnlBook, winRatePct, type PnlBook, type PnlTrade } from "@/domain/pnl";
import { SESSION_NOTICE, useLedger } from "@/lib/ledger";
import { EmploymentRecordTable } from "@/components/EmploymentRecordTable";
import { myTemps } from "@/lib/chain.functions";
import { cn } from "@/lib/utils";
import { SectionTabs } from "@/components/SectionTabs";
import { HouseReplay } from "@/components/HouseReplay";
import { TempPortrait } from "@/components/TempPortrait";
import { PnlChart, PnlSparkline } from "@/components/PnlChart";

export const Route = createFileRoute("/_authenticated/performance")({
  head: () => ({
    meta: [
      { title: "Employment record: TEMP Agency" },
      {
        name: "description",
        content:
          "Realised and unrealised P&L folded from the record. Positions with no usable price are excluded and named, never valued at a guess.",
      },
      { property: "og:title", content: "Employment record: TEMP Agency" },
      {
        property: "og:description",
        content: "Cost basis, marked value, the position table and the equity curve.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PerformancePage,
});

const RANGES = [
  ["all", "All", Number.NEGATIVE_INFINITY],
  ["30d", "30D", 30 * 86_400_000],
  ["7d", "7D", 7 * 86_400_000],
] as const;
type Range = (typeof RANGES)[number][0];

function tone(v: number | null): string {
  if (v === null) return "text-white/50";
  return v < 0 ? "text-[#ff5a5a]" : "text-[#3ddc84]";
}

function Kpi({
  label,
  value,
  note,
  v,
}: {
  label: string;
  value: string;
  note: string;
  v: number | null;
}) {
  return (
    <div className="p-2.5 sm:p-3">
      <dt className="text-[9px] uppercase tracking-wider text-white/60">{label}</dt>
      <dd className={cn("mt-1 text-base tabular-nums sm:text-lg", tone(v))}>{value}</dd>
      <dd className="mt-0.5 text-[9px] text-white/40">{note}</dd>
    </div>
  );
}

function Row({ label, value, v }: { label: string; value: string; v?: number | null }) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-[3px]">
      <span className="text-white/60">{label}</span>
      <span className={cn("tabular-nums", v === undefined ? "text-white" : tone(v))}>{value}</span>
    </div>
  );
}

function Trades({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: readonly PnlTrade[];
  empty: string;
}) {
  return (
    <div className="mt-3">
      <div className="text-white/60">
        {title} ({rows.length})
      </div>
      {rows.length === 0 ? (
        <div className="mt-1 text-white/35">{empty}</div>
      ) : (
        <ul className="mt-1 space-y-[3px]">
          {rows.slice(0, 3).map((t) => (
            <li key={t.positionId} className="grid grid-cols-[1fr_auto_auto] items-baseline gap-2">
              <span className="truncate text-white" title={t.market}>
                {t.market}
              </span>
              <span className="tabular-nums text-white/60">{t.shares.toLocaleString()}</span>
              <span className={cn("tabular-nums", tone(t.pnlUsd))}>{signedMoney(t.pnlUsd)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TempPnlCard({
  book,
  rank,
  featured,
  preview,
  rarity,
  imageUrl,
}: {
  book: PnlBook;
  rank: string;
  featured: boolean;
  preview?: boolean;
  rarity?: number | undefined;
  imageUrl?: string | undefined;
}) {
  const id = book.tempId ?? 0;
  const net = book.unrealisedUsd === null ? null : book.realisedUsd + book.unrealisedUsd;
  const rate = winRatePct(book);
  return (
    <article
      className={cn(
        "flex w-[17.5rem] shrink-0 snap-start flex-col border-2 bg-[#0f141b] font-mono text-[11px] sm:w-[18.5rem]",
        featured ? "border-lime" : "border-white/15",
      )}
    >
      <header className="bg-lime p-3 text-[#10151c]">
        <div className="flex gap-3">
          <Link
            to="/temps/$id"
            params={{ id: String(id) }}
            className="block w-[4.5rem] shrink-0 border-2 border-[#10151c] bg-[#10151c]"
          >
            <TempPortrait tokenId={id} src={imageUrl} />
          </Link>
          <div className="min-w-0">
            <div className="text-[9px] uppercase tracking-[0.15em] opacity-70">Track record</div>
            <div className="font-display text-lg font-black leading-tight">
              TEMP#{padTokenId(id).replace(/^#/, "")}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              <span className="border-2 border-[#10151c] bg-white/70 px-1 text-[9px] uppercase">
                {preview ? "Not hired yet" : rank}
              </span>
              {rarity !== undefined && (
                <span className="border-2 border-[#10151c] bg-white/70 px-1 text-[9px] uppercase">
                  Rarity #{rarity}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="mt-2 text-[9px] uppercase tracking-[0.15em] opacity-70">Net P&amp;L</div>
        <div className="font-display text-xl font-black tabular-nums">
          {net === null ? "unpriced" : signedMoney(net)}
        </div>
      </header>

      <section className="m-2 border border-white/15 p-2.5">
        <div className="uppercase tracking-wider text-white">Realised P&amp;L</div>
        <div className="mt-1.5">
          <PnlSparkline points={book.curve} />
        </div>
        <div className="mt-1.5">
          <Row
            label="Realised, after fees"
            value={signedMoney(book.realisedUsd)}
            v={book.realisedUsd}
          />
          <Row label="Open P&L" value={signedMoney(book.unrealisedUsd)} v={book.unrealisedUsd} />
          <Row label="Fees paid" value={money(book.feesUsd)} />
          <Row
            label="Win rate"
            value={rate === null ? "no closes" : `${rate}% · ${book.wins}W ${book.losses}L`}
          />
        </div>
      </section>

      <section className="m-2 mt-0 flex-1 border border-white/15 p-2.5">
        <div className="uppercase tracking-wider text-white">Live trading</div>
        <Row label="In open trades" value={money(book.costBasisUsd)} />
        <Trades title="Active trades" rows={book.open} empty="No open trade." />
        <Trades title="Trade history" rows={book.closed} empty="Nothing closed yet." />
        {preview && (
          <Link
            to="/hire"
            className="stencil mt-3 block border-2 border-lime px-2 py-1.5 text-center text-lime"
          >
            Hire TEMP#{padTokenId(id).replace(/^#/, "")}
          </Link>
        )}
      </section>
    </article>
  );
}

function PerformancePage() {
  const { events, reload } = useLedger();
  const holdingsFn = useServerFn(myTemps);
  const held = useQuery({
    queryKey: ["held-temps"],
    queryFn: () => holdingsFn({ data: { refresh: false } }),
    staleTime: 60_000,
  });
  // Re-read the record while the page is open, so the figures move live.
  useEffect(() => {
    const t = setInterval(reload, 15_000);
    return () => clearInterval(t);
  }, [reload]);
  const [range, setRange] = useState<Range>("all");
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    setNowMs(Date.now());
    const t = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const model = useMemo(() => {
    const dayStart = startOfUtcDay(nowMs ?? 0);
    const ids = foldRoster(events).map((r) => r.tempId);
    const total = pnlBook(events, ids, dayStart);
    const temps = ids
      .map((id) => ({
        book: pnlBook(events, [id], dayStart),
        rank: RANK_TITLE[foldCareer(id, events).rank],
      }))
      // Best performers first; TEMPs with no trades at the end.
      .sort(
        (a, b) =>
          b.book.realisedUsd - a.book.realisedUsd || (a.book.tempId ?? 0) - (b.book.tempId ?? 0),
      );
    // Nothing hired yet: the wallet's TEMPs at zero, so the cards show.
    const previews =
      temps.length > 0
        ? []
        : (held.data?.tokenIds ?? []).slice(0, 12).map((id) => ({
            book: pnlBook([], [id], dayStart),
            rank: RANK_TITLE.intern,
          }));
    return { total, temps, previews };
  }, [events, nowMs, held.data]);

  const { total } = model;
  const net = total.unrealisedUsd === null ? null : total.realisedUsd + total.unrealisedUsd;
  const rate = winRatePct(total);
  const span = RANGES.find((r) => r[0] === range)![2];
  const curve = nowMs === null ? total.curve : curveSince(total.curve, nowMs - span);
  const rows = [...total.open, ...total.closed];

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="jobs" />

      <section className="-mx-4 bg-[#0b0f14] px-4 py-6 text-white sm:mx-0 sm:border-2 sm:border-line sm:px-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="font-display text-3xl font-black uppercase leading-none tracking-tight text-white sm:text-4xl">
              Employment Record
            </h1>
            <h2 className="mt-2 font-display text-xl font-black uppercase text-lime">Real P&amp;L</h2>
          </div>
          <dl className="grid grid-cols-2 border border-white/15 font-mono sm:grid-cols-4 [&>div]:border-white/15 [&>div:nth-child(odd)]:border-r sm:[&>div]:border-r sm:[&>div:last-child]:border-r-0 [&>div:nth-child(-n+2)]:border-b sm:[&>div:nth-child(-n+2)]:border-b-0">
            <Kpi
              label="Total P&L"
              value={total.closed.length + total.open.length === 0 ? "no trades" : signedMoney(net)}
              note="closed + open"
              v={net}
            />
            <Kpi
              label="Today"
              value={signedMoney(total.todayUsd)}
              note="closed today, UTC"
              v={total.todayUsd}
            />
            <Kpi
              label="Open P&L"
              value={signedMoney(total.unrealisedUsd)}
              note="at the last mark"
              v={total.unrealisedUsd}
            />
            <Kpi
              label="Win rate"
              value={rate === null ? "none yet" : `${rate}%`}
              note={`${total.wins} won · ${total.losses} lost`}
              v={null}
            />
          </dl>
        </div>

        <div className="mt-6 border border-white/15 p-3 font-mono">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-white">
                Realised P&amp;L, after fees
              </div>
              <div className={cn("text-2xl tabular-nums", tone(total.realisedUsd))}>
                {signedMoney(total.realisedUsd)}
              </div>
            </div>
            <div role="radiogroup" aria-label="Chart range" className="flex">
              {RANGES.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={range === key}
                  onClick={() => setRange(key)}
                  className={cn(
                    "border border-white/25 px-2.5 py-1 text-[11px] [&+&]:border-l-0",
                    range === key ? "bg-lime text-[#10151c]" : "text-white/70",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-3">
            <PnlChart points={curve} nowMs={nowMs ?? 0} />
          </div>
        </div>

        {total.unpriced > 0 && (
          <p className="mt-3 border border-[#ff5a5a]/60 p-2.5 font-mono text-[11px] text-[#ff9a9a]">
            {total.unpriced} position{total.unpriced === 1 ? " has" : "s have"} no usable price yet
            and {total.unpriced === 1 ? "is" : "are"} left out of the totals, never counted at cost
            or at zero.
          </p>
        )}

        <h2 className="mt-6 font-mono text-[11px] uppercase tracking-wider text-white/70">
          By TEMP
        </h2>
        {model.temps.length === 0 && model.previews.length === 0 ? (
          <div className="mt-2 border border-white/15 p-4 font-mono text-sm">
            {held.isLoading ? (
              "Reading the TEMPs in your wallet…"
            ) : (
              <>
                No TEMP hired yet.{" "}
                <Link to="/hire" className="text-lime underline">
                  Hire from your wallet
                </Link>{" "}
                and its record appears here.
              </>
            )}
          </div>
        ) : (
          <>
            {model.temps.length === 0 && (
              <p className="mt-2 font-mono text-xs text-white/60">
                No TEMP hired yet. These are the TEMPs in your wallet, at zero: each record fills in
                live once it is hired and trading.
              </p>
            )}
            <div className="-mx-4 mt-2 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
              {(model.temps.length > 0 ? model.temps : model.previews).map((t, i) => (
                <TempPnlCard
                  key={t.book.tempId}
                  book={t.book}
                  rank={t.rank}
                  featured={i === 0}
                  preview={model.temps.length === 0}
                  rarity={held.data?.rarity?.[t.book.tempId ?? 0]}
                  imageUrl={held.data?.images?.[t.book.tempId ?? 0]}
                />
              ))}
            </div>
          </>
        )}
        {model.temps.length + model.previews.length > 1 && (
          <p className="mt-2 font-mono text-[10px] text-white/50 sm:hidden">
            Swipe for the next TEMP →
          </p>
        )}

        <h2 className="mt-6 font-mono text-[11px] uppercase tracking-wider text-white/70">
          Every trade
        </h2>
        {rows.length === 0 ? (
          <p className="mt-2 font-mono text-xs text-white/50">No trade on the record yet.</p>
        ) : (
          <div className="mt-2 overflow-x-auto border border-white/15">
            <table className="w-full min-w-[34rem] border-collapse text-left font-mono text-[11px]">
              <thead>
                <tr className="border-b border-white/15 text-white/60">
                  {["TEMP", "Market", "Size", "Cost", "State", "P&L"].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      className="px-2.5 py-2 font-normal uppercase tracking-wider"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={`${t.tempId}-${t.positionId}`} className="border-b border-white/10">
                    <td className="px-2.5 py-1.5">
                      <Link to="/temps/$id" params={{ id: String(t.tempId) }} className="underline">
                        {padTokenId(t.tempId)}
                      </Link>
                    </td>
                    <td className="px-2.5 py-1.5 text-white">{t.market}</td>
                    <td className="px-2.5 py-1.5 tabular-nums text-white/70">
                      {t.shares.toLocaleString()}
                    </td>
                    <td className="px-2.5 py-1.5 tabular-nums text-white/70">{money(t.costUsd)}</td>
                    <td className="px-2.5 py-1.5 text-white/70">
                      {total.open.includes(t) ? "open" : "closed"}
                    </td>
                    <td className={cn("px-2.5 py-1.5 tabular-nums", tone(t.pnlUsd))}>
                      {signedMoney(t.pnlUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="mt-6 max-w-3xl text-sm text-ink-muted">
        Money only: nothing here moves XP or rank. Each trade is counted once, at its latest mark,
        and closed trades are counted after the fees the venue charged. Career is on{" "}
        <a href="#employment-record" className="underline">
          the employment record below
        </a>
        .
      </p>
      <div className="mt-10 border-t-2 border-line pt-6">
        <HouseReplay />
      </div>

      <section id="employment-record" className="mt-10 scroll-mt-20 border-t-2 border-line pt-6">
        <h2 className="text-2xl">The record</h2>
        <p className="mt-2 max-w-2xl text-sm text-ink-muted">
          The whole roster, newest last. Every line is an event that was appended when it happened and
          has never been rewritten. Filter it, but nothing is summarised away: each row you see is
          one entry on the record.
        </p>
        <p className="mt-2 font-mono text-xs text-ink-faint">{SESSION_NOTICE}</p>
        <EmploymentRecordTable
          className="mt-5"
          events={events}
          tempIds={foldRoster(events).map((t) => t.tempId)}
        />
      </section>
    </main>
  );
}
