import { createFileRoute } from "@tanstack/react-router";
import { StrategyLink } from "@/components/StrategyLink";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { TempPortrait } from "@/components/TempPortrait";
import { padTokenId } from "@/domain/token";
import { DESK_TITLE, RANK_TITLE, type Desk } from "@/domain/events";
import { DESK_BRIEF, deskGateReason, rankReaches } from "@/domain/desks";
import { foldCareer } from "@/domain/career";
import {
  SIGNING_MEANS,
  TEMP_CHAIN_ID,
  TEMP_CONTRACT,
  TEMP_EXPLORER,
  TEMP_OPENSEA_URL,
  shortAddress,
} from "@/domain/chain";
import { listWallets, myTemps } from "@/lib/chain.functions";
import { hireTemps, listAssignments, standDown } from "@/lib/assignments.functions";
import { listStrategies, useHouseStrategy } from "@/lib/strategy.functions";
import { runDeskNow } from "@/lib/desk-run.functions";
import { getTradingControl } from "@/lib/trading.functions";
import {
  PRESETS,
  PRESET_IDS,
  PRESET_FAMILY,
  PRESET_THEME,
  defaultLimits,
  limitsInForce,
  limitsProblem,
  type PresetId,
  type PresetLimits,
} from "@/domain/presets";
import { DeskStatusPanel } from "@/components/DeskStatusPanel";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLedger } from "@/lib/ledger";
import { cn } from "@/lib/utils";
import { venueSelectedClass } from "@/lib/venue-style";
import { SectionTabs } from "@/components/SectionTabs";
import { StyleRulesEditor } from "@/components/StyleRulesEditor";
import { defaultStyleRules, styleRulesProblem, type NonSpotStyle, type StyleRules } from "@/domain/style-rules";
import { readLiveRouteContext } from "@/lib/live-route.functions";

type TradingStyle = "" | "spot" | "perps" | "margin" | "futures" | "options";
const TRADING_STYLES = [
  ["spot", "Spot"],
  ["perps", "Perps"],
  ["margin", "Margin"],
  ["futures", "Futures"],
  ["options", "Options"],
] as const;

export const Route = createFileRoute("/_authenticated/hire")({
  head: () => ({
    meta: [
      { title: "Hire your TEMPs: TEMP Agency" },
      {
        name: "description",
        content:
          "Connect the wallet that holds your TEMPs, read them off Robinhood Chain, hire them and post them to a desk.",
      },
      { property: "og:title", content: "Hire your TEMPs" },
      {
        property: "og:description",
        content:
          "Ownership is read from the contract with ‘ownerOf’. Signing proves you control the address and nothing else.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: HirePage,
});

const DESKS: readonly Desk[] = ["research", "research_ii", "copilot", "floor", "training"];

/** The holder's picks on this page, kept in the browser so a refresh loses nothing. */
const DRAFT_KEY = "temp-hire-draft-v1";

type LimitInputs = Record<PresetId, { stake: string; daily: string }>;

interface HireDraft {
  selected: number[];
  everything: boolean;
  oneDesk: Desk;
  perTemp: Record<number, Desk>;
  venue: "polymarket" | "kraken" | "robinhood" | "both";
  strategyChoice: PresetId | "own";
  limits: LimitInputs;
  tradingStyle?: TradingStyle;
  styleRules?: Partial<Record<NonSpotStyle, StyleRules>>;
}

function defaultLimitInputs(): LimitInputs {
  const out = {} as LimitInputs;
  for (const id of PRESET_IDS) {
    const d = defaultLimits(id);
    out[id] = { stake: String(d.stakeUsd), daily: String(d.dailyCapUsd) };
  }
  return out;
}

function readDraft(): Partial<HireDraft> | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Partial<HireDraft>) : null;
  } catch {
    return null;
  }
}

function writeDraft(draft: HireDraft): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* private window: the picks just are not kept */
  }
}

function parseLimits(input: { stake: string; daily: string }): PresetLimits {
  return { stakeUsd: Number(input.stake), dailyCapUsd: Number(input.daily) };
}

function HirePage() {
  const { events } = useLedger();
  const wallets = useServerFn(listWallets);
  const holdings = useServerFn(myTemps);
  const hire = useServerFn(hireTemps);
  const postings = useServerFn(listAssignments);
  const stand = useServerFn(standDown);
  const strategies = useServerFn(listStrategies);
  const armHouse = useServerFn(useHouseStrategy);
  const startNow = useServerFn(runDeskNow);

  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [everything, setEverything] = useState(false);
  const [oneDesk, setOneDesk] = useState<Desk>("research");
  const [perTemp, setPerTemp] = useState<Record<number, Desk>>({});
  const mode = "live" as const;
  const [venue, setVenueChoice] = useState<"polymarket" | "kraken" | "robinhood" | "both">("both");
  const [tradingStyle, setTradingStyle] = useState<TradingStyle>("");
  const [rulesOpen, setRulesOpen] = useState(false);
  const [styleRules, setStyleRules] = useState<Partial<Record<NonSpotStyle, StyleRules>>>({});
  const liveRouteFn = useServerFn(readLiveRouteContext);
  const liveRouteQ = useQuery({ queryKey: ["live-route"], queryFn: () => liveRouteFn() });
  const country = liveRouteQ.data?.country ?? null;
  const activeStyleRules: StyleRules | null =
    tradingStyle && tradingStyle !== "spot" ? styleRules[tradingStyle] ?? defaultStyleRules(tradingStyle) : null;
  const styleIssue = activeStyleRules ? styleRulesProblem(activeStyleRules, country) : null;
  const [strategyChoice, setStrategyChoice] = useState<PresetId | "own">("balanced");
  const [hired, setHired] = useState(false);
  const [limitInputs, setLimitInputs] = useState<LimitInputs>(defaultLimitInputs);

  // Bring back the picks from before a refresh, then keep them as they change.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    const d = readDraft();
    if (d) {
      if (Array.isArray(d.selected)) setSelected(new Set(d.selected));
      if (typeof d.everything === "boolean") setEverything(d.everything);
      if (d.oneDesk && DESKS.includes(d.oneDesk)) setOneDesk(d.oneDesk);
      if (d.perTemp) setPerTemp(d.perTemp);
      if (d.venue) setVenueChoice(d.venue);
      if (d.strategyChoice) setStrategyChoice(d.strategyChoice);
      if (d.limits) setLimitInputs({ ...defaultLimitInputs(), ...d.limits });
      if (d.tradingStyle) setTradingStyle(d.tradingStyle);
      if (d.styleRules) setStyleRules(d.styleRules);
    }
    setRestored(true);
  }, []);
  useEffect(() => {
    if (!restored) return;
    writeDraft({
      selected: [...selected],
      everything,
      oneDesk,
      perTemp,
      venue,
      strategyChoice,
      limits: limitInputs,
      tradingStyle,
      styleRules,
    });
  }, [restored, selected, everything, oneDesk, perTemp, venue, strategyChoice, limitInputs, tradingStyle, styleRules]);

  const chosenLimits = strategyChoice === "own" ? null : parseLimits(limitInputs[strategyChoice]);
  const limitsIssue = chosenLimits ? limitsProblem(chosenLimits) : null;
  const readControl = useServerFn(getTradingControl);
  const queryClient = useQueryClient();
  const controlQuery = useQuery({
    queryKey: ["trading-control"],
    queryFn: () => readControl({ data: undefined }),
  });
  const automaticNow = controlQuery.data?.automatic;

  const walletQuery = useQuery({ queryKey: ["wallets"], queryFn: () => wallets() });
  const heldQuery = useQuery({
    queryKey: ["held-temps"],
    queryFn: () => holdings({ data: { refresh: false } }),
    enabled: (walletQuery.data?.length ?? 0) > 0,
    refetchInterval: 60_000,
  });
  const postingQuery = useQuery({ queryKey: ["assignments"], queryFn: () => postings() });
  const postedDesk = useMemo(
    () =>
      new Map(
        (postingQuery.data ?? []).filter((a) => a.active).map((a) => [a.tempId, a.desk] as const),
      ),
    [postingQuery.data],
  );
  const strategyQuery = useQuery({ queryKey: ["strategies"], queryFn: () => strategies() });
  const armedOwn = (strategyQuery.data ?? []).find((s) => s.armed) ?? null;

  const refreshChain = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await holdings({ data: { refresh: true } });
      await heldQuery.refetch();
      setNotice("The owner map was read from the contract again.");
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The chain could not be read.");
    } finally {
      setBusy(false);
    }
  };

  const held = heldQuery.data?.tokenIds ?? [];
  const careers = useMemo(
    () => new Map(held.map((id) => [id, foldCareer(id, events)])),
    [held, events],
  );

  const toggle = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async () => {
    setBusy(true);
    setProblem(null);
    setNotice(null);
    try {
      const ids = [...selected];
      if (ids.length === 0) throw new Error("Pick at least one TEMP.");
      const messages: string[] = [];
      if (styleIssue) throw new Error(styleIssue);

      // The rules come first: a TEMP with nothing to work to cannot act.
      if (strategyChoice === "own") {
        if (!armedOwn) {
          throw new Error(
            "No strategy of yours is armed. Upload and arm one on the Strategy page, or pick a house strategy here.",
          );
        }
      } else {
        if (limitsIssue) throw new Error(limitsIssue);
        const used = await armHouse({
          data: { preset: strategyChoice, limits: chosenLimits ?? undefined },
        });
        messages.push(
          `Working to ${used.name}: $${chosenLimits?.stakeUsd} a trade, $${chosenLimits?.dailyCapUsd} a day.`,
        );
      }

      if (everything) {
        const res = await hire({ data: { tempIds: ids, desk: oneDesk, mode, venue, styleRules: activeStyleRules as never } });
        messages.push(`${res.hired} hired, ${res.posted} posted.`, ...res.skipped);
      } else {
        for (const id of ids) {
          const desk = perTemp[id] ?? "research";
          const res = await hire({ data: { tempIds: [id], desk, mode, venue, styleRules: activeStyleRules as never } });
          messages.push(
            `${padTokenId(id)}: ${res.hired} hired, ${res.posted} posted.`,
            ...res.skipped,
          );
        }
      }
      void queryClient.invalidateQueries({ queryKey: ["trading-control"] });

      // Work starts now, not at the end of the next interval.
      const first = await startNow();
      messages.push(
        first.ran
          ? `First shift worked: ${first.proposed} trade${first.proposed === 1 ? "" : "s"} found.`
          : `First shift did not run: ${first.reason}.`,
      );
      setNotice(messages.join(" "));
      setHired(true);
      // Hired: the picks are done with; the rest of the draft stays.
      setSelected(new Set());
      await Promise.all([postingQuery.refetch(), strategyQuery.refetch()]);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Nothing was hired.");
    } finally {
      setBusy(false);
    }
  };

  const connected = (walletQuery.data?.length ?? 0) > 0;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="temps" />
      <h1 className="text-2xl">Hire your TEMPs</h1>
      <p className="mt-2 max-w-3xl text-sm">Connect the wallet that holds your TEMPs.</p>
      <p className="mt-1 max-w-3xl font-mono text-xs text-ink-faint">
        Contract{" "}
        <a
          className="underline"
          href={`${TEMP_EXPLORER}/address/${TEMP_CONTRACT}`}
          target="_blank"
          rel="noreferrer"
        >
          {TEMP_CONTRACT}
        </a>{" "}
        · chain {TEMP_CHAIN_ID}
      </p>

      {problem && (
        <p className="mt-4 border-2 border-tie p-3 font-mono text-xs" role="alert">
          {problem}
        </p>
      )}
      {notice && (
        <p className="mt-4 border-2 border-line bg-sunk p-3 font-mono text-xs" role="status">
          {notice}
        </p>
      )}

      <section className="panel mt-6 p-4">
        <h2 className="text-xl">Wallet</h2>
        <p className="mt-1 font-mono text-xs text-ink-muted">{SIGNING_MEANS}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {connected && (
            <button
              type="button"
              onClick={() => void refreshChain()}
              disabled={busy}
              className="stencil border-2 border-line bg-paper px-4 py-2 hard-sm disabled:opacity-40"
            >
              Read the chain again
            </button>
          )}
        </div>
        <ul className="mt-3 font-mono text-xs">
          {(walletQuery.data ?? []).map((w) => (
            <li key={w.address}>
              {shortAddress(w.address)}: verified {new Date(w.verifiedAt).toISOString()}
            </li>
          ))}
          {!connected && <li className="text-ink-muted">No wallet verified yet.</li>}
        </ul>
        {heldQuery.data && (
          <p className="mt-2 font-mono text-xs text-ink-faint">
            Provider {heldQuery.data.provider}. Read {heldQuery.data.readAtIso}
            {heldQuery.data.cached ? " (cached, not read just now)" : " (read just now)"}.
            {heldQuery.data.note ? ` ${heldQuery.data.note}` : ""}
          </p>
        )}
      </section>

      <div className="flex flex-col">
      <section className="mt-8">
        <h2 className="text-xl">What this wallet holds</h2>
        {!connected ? (
          <p className="mt-2 border-2 border-line bg-sunk p-3 text-sm">
            Step one: tap Connect wallet at the top of the page. Your TEMPs appear here the moment
            it is verified, read straight from the contract.
          </p>
        ) : heldQuery.isLoading ? (
          <p className="mt-2 font-mono text-xs text-ink-muted">
            Reading ‘ownerOf’ across 2,222 ids.
          </p>
        ) : heldQuery.error ? (
          <p className="mt-2 font-mono text-xs text-tie">
            The chain could not be read: {String(heldQuery.error)}
          </p>
        ) : held.length === 0 ? (
          <div className="mt-3 border-2 border-line bg-paper p-4 hard-sm">
            <p className="font-display text-lg uppercase">No TEMP in this wallet</p>
            <p className="mt-1 text-sm">
              The contract says this wallet holds no TEMP Agency NFT, so there is nobody to hire
              yet. Get one on OpenSea, then come back: it shows up here as soon as it lands in your
              wallet.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a
                href={TEMP_OPENSEA_URL}
                target="_blank"
                rel="noreferrer"
                className="stencil border-2 border-line bg-lime px-4 py-2 hard-sm"
              >
                Get a TEMP on OpenSea ↗
              </a>
              <button
                type="button"
                onClick={() => void refreshChain()}
                disabled={busy}
                className="stencil border-2 border-line bg-paper px-4 py-2 hard-sm disabled:opacity-40"
              >
                I just bought one: read again
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="text-sm">
                You hold {held.length} TEMP{held.length === 1 ? "" : "s"}. Tap the ones you want to
                hire.
              </p>
              <button
                type="button"
                onClick={() => setSelected(new Set(held))}
                className="stencil border-2 border-line bg-paper px-3 py-1 hard-sm"
              >
                Select all
              </button>
              {selected.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelected(new Set())}
                  className="stencil border-2 border-line bg-paper px-3 py-1"
                >
                  Clear ({selected.size})
                </button>
              )}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              {held.map((id) => {
                const career = careers.get(id);
                const picked = selected.has(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => toggle(id)}
                    aria-pressed={picked}
                    className={cn(
                      "border-2 border-line bg-paper p-2 text-left hard-sm",
                      picked && "outline outline-2 outline-lime",
                    )}
                  >
                    <TempPortrait tokenId={id} src={heldQuery.data?.images?.[id]} />
                    <div className="mt-2 font-mono text-xs">{padTokenId(id)}</div>
                    {heldQuery.data?.rarity?.[id] !== undefined && (
                      <div className="font-mono text-[10px] text-ink-muted">
                        Rarity #{heldQuery.data.rarity[id]}
                      </div>
                    )}
                    <div className="stencil text-ink-muted">
                      {career ? RANK_TITLE[career.rank] : "Intern"}
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-ink-muted">
                      {postedDesk.get(id)
                        ? `Working: ${DESK_TITLE[postedDesk.get(id)!]}`
                        : picked
                          ? "Picked: give it a task below"
                          : "Not hired yet"}
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </section>

      {held.length > 0 && (
        <section className={cn("panel mt-8 p-4", selected.size > 0 && "order-first")}>
          <h2 className="text-xl">Give them their tasks</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {(
              [
                [false, "A task for each TEMP"],
                [true, "Same task for all"],
              ] as const
            ).map(([on, title]) => (
              <button
                key={title}
                type="button"
                onClick={() => setEverything(on)}
                aria-pressed={everything === on}
                className={cn(
                  "stencil border-2 border-line px-3 py-2 hard-sm",
                  everything === on ? "bg-lime" : "bg-paper",
                )}
              >
                {title}
              </button>
            ))}
          </div>

          {selected.size === 0 && (
            <p className="mt-3 border-2 border-line-soft bg-sunk p-3 text-sm">
              Tap a TEMP above to give it a task.
            </p>
          )}

          {everything ? (
            <div className="mt-4">
              <div className="stencil text-ink-muted">Task for all {selected.size}</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {DESKS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setOneDesk(d)}
                    aria-pressed={oneDesk === d}
                    className={cn(
                      "stencil border-2 border-line px-3 py-2",
                      oneDesk === d ? "bg-lime" : "bg-paper",
                    )}
                  >
                    {DESK_TITLE[d]}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-sm">{DESK_BRIEF[oneDesk]}</p>
              <ul className="mt-2 font-mono text-xs text-ink-muted">
                {[...selected].map((id) => {
                  const rank = careers.get(id)?.rank ?? "intern";
                  const gate = rankReaches(rank, oneDesk) ? null : deskGateReason(rank, oneDesk);
                  return (
                    <li key={id}>
                      {padTokenId(id)}:{" "}
                      {gate
                        ? `${gate} It trains itself first and works Research until promoted.`
                        : `can work ${DESK_TITLE[oneDesk]}`}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {[...selected].map((id) => {
                const rank = careers.get(id)?.rank ?? "intern";
                const chosen = perTemp[id] ?? "research";
                const gate = rankReaches(rank, chosen) ? null : deskGateReason(rank, chosen);
                const posting = postedDesk.get(id);
                return (
                  <div key={id} className="flex gap-3 border-2 border-line bg-paper p-3 hard-sm">
                    <div className="w-24 shrink-0">
                      <TempPortrait tokenId={id} src={heldQuery.data?.images?.[id]} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-sm">
                        {padTokenId(id)} · {RANK_TITLE[rank]}
                        {heldQuery.data?.rarity?.[id] !== undefined &&
                          ` · Rarity #${heldQuery.data.rarity[id]}`}
                      </div>
                      {posting && (
                        <div className="stencil mt-1 text-ink-muted">
                          Now: {DESK_TITLE[posting]}
                        </div>
                      )}
                      <div className="stencil mt-2 text-ink-muted">Task</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {DESKS.map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setPerTemp((prev) => ({ ...prev, [id]: d }))}
                            aria-pressed={chosen === d}
                            className={cn(
                              "stencil border-2 border-line px-2 py-1 text-[10px]",
                              chosen === d ? "bg-lime" : "bg-paper",
                            )}
                          >
                            {DESK_TITLE[d]}
                          </button>
                        ))}
                      </div>
                      <p className="mt-2 text-xs">{DESK_BRIEF[chosen]}</p>
                      {gate && (
                        <p className="mt-1 font-mono text-[11px] text-ink-muted">
                          {gate} It trains itself first and works Research until promoted.
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-4">
            <div className="stencil text-ink-muted">Rules to work to</div>
            <label className="mt-2 block font-mono text-xs">
              <span className="block text-ink-muted">Trading style</span>
              <select
                value={tradingStyle}
                onChange={(e) => {
                  setTradingStyle(e.target.value as TradingStyle);
                  setRulesOpen(e.target.value !== "");
                }}
                className="mt-1 w-full max-w-xs border-2 border-line bg-background px-2 py-2 text-sm"
              >
                <option value="">Choose a trading style</option>
                {TRADING_STYLES.map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
            </label>
            {tradingStyle && (
              <button
                type="button"
                onClick={() => setRulesOpen(true)}
                className="stencil mt-2 border-2 border-line bg-paper px-3 py-1.5 text-[11px] hard-sm"
              >
                Edit {TRADING_STYLES.find(([k]) => k === tradingStyle)?.[1]} values
              </button>
            )}
            <Dialog open={rulesOpen} onOpenChange={setRulesOpen}>
              <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>
                    Rules to work to: {TRADING_STYLES.find(([k]) => k === tradingStyle)?.[1]}
                  </DialogTitle>
                </DialogHeader>
            {tradingStyle !== "spot" ? (
              activeStyleRules && (
                <StyleRulesEditor
                  rules={activeStyleRules}
                  country={country}
                  onChange={(r) => setStyleRules((prev) => ({ ...prev, [r.style]: r }))}
                />
              )
            ) : (<>
            <div className="mt-2 grid gap-3 lg:grid-cols-[3fr_1fr]">
            <fieldset className="border-2 border-line p-3">
              <legend className="stencil px-1">{PRESET_FAMILY}</legend>
              <p className="font-mono text-[11px] text-ink-muted">{PRESET_THEME}</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {PRESET_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStrategyChoice(id)}
                  aria-pressed={strategyChoice === id}
                  className={cn(
                    "border-2 border-line p-3 text-left hard-sm",
                    strategyChoice === id ? "bg-lime" : "bg-paper",
                  )}
                >
                  <div className="stencil">{PRESETS[id].name}</div>
                  <p className="mt-1 font-mono text-[11px]">{PRESETS[id].summary}</p>
                  {(limitInputs[id].stake !== String(defaultLimits(id).stakeUsd) ||
                    limitInputs[id].daily !== String(defaultLimits(id).dailyCapUsd)) && (
                    <p className="mt-1 font-mono text-[11px] font-bold">
                      Draft limits: ${limitInputs[id].stake} a trade, ${limitInputs[id].daily} a day
                      {armedOwn ? " (apply only if you hire with this; the armed strategy's rules are in force)" : ""}.
                    </p>
                  )}
                </button>
              ))}
              </div>
            </fieldset>
              <button
                type="button"
                onClick={() => setStrategyChoice("own")}
                aria-pressed={strategyChoice === "own"}
                className={cn(
                  "border-2 border-line p-3 text-left hard-sm",
                  strategyChoice === "own" ? "bg-lime" : "bg-paper",
                )}
              >
                <div className="stencil">My own strategy</div>
                <p className="mt-1 font-mono text-[11px]">
                  {armedOwn ? `Armed: ${armedOwn.name}.` : "Nothing of yours is armed yet."}
                </p>
              </button>
            </div>
            {strategyChoice !== "own" && (
              <div className="mt-3 border-2 border-line bg-paper p-3">
                <div className="stencil text-ink-muted">
                  Your limits for {PRESETS[strategyChoice].name}
                </div>
                <div className="mt-2 flex flex-wrap items-end gap-3">
                  {(
                    [
                      ["stake", "Per trade"],
                      ["daily", "Per day"],
                    ] as const
                  ).map(([field, label]) => (
                    <label key={field} className="font-mono text-xs">
                      <span className="block text-ink-muted">{label}</span>
                      <span className="mt-1 flex items-center border-2 border-line bg-background">
                        <span className="px-2">$</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min={1}
                          step={1}
                          value={limitInputs[strategyChoice][field]}
                          onChange={(e) =>
                            setLimitInputs((prev) => ({
                              ...prev,
                              [strategyChoice]: {
                                ...prev[strategyChoice],
                                [field]: e.target.value,
                              },
                            }))
                          }
                          className="w-24 bg-transparent py-1.5 pr-2 text-base tabular-nums outline-none"
                        />
                      </span>
                    </label>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setLimitInputs((prev) => ({
                        ...prev,
                        [strategyChoice]: defaultLimitInputs()[strategyChoice],
                      }))
                    }
                    className="stencil border-2 border-line px-2 py-1.5 text-[11px]"
                  >
                    House default
                  </button>
                </div>
                {(() => {
                  const inForce = limitsInForce(armedOwn, chosenLimits, PRESETS[strategyChoice].name);
                  return (
                    <p className="mt-2 border-2 border-line bg-background p-2 font-mono text-[11px]">
                      <span className="stencil">Effective</span>:{" "}
                      {inForce.stakeUsd === null ? "no limit in force" : `$${inForce.stakeUsd} a trade, $${inForce.dailyCapUsd} a day.`}{" "}
                      {inForce.sentence}
                    </p>
                  );
                })()}
                {limitsIssue ? (
                  <p className="mt-2 font-mono text-xs text-tie">{limitsIssue}</p>
                ) : (
                  <p className="mt-2 font-mono text-[11px] text-ink-muted">
                    Set these to what you can afford to lose. Higher limits mean bigger trades and
                    bigger losses: your call, at your own risk.
                  </p>
                )}
              </div>
            )}
            <p className="mt-1 font-mono text-xs text-ink-muted">
              A house strategy is armed for you when you hire. To write your own, upload it on the{" "}
              <StrategyLink page={{ venue: "user-data", category: "crypto" }} className="underline">
                Strategy: User data page
              </StrategyLink>{" "}
              and arm it there.
            </p>
            </>)}
              </DialogContent>
            </Dialog>
          </div>

          <div className="mt-4">
            <div className="stencil text-ink-muted">Market</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {(
                [
                  ["polymarket", "Prediction market"],
                  ["kraken", "Kraken spot"],
                  ["robinhood", "Robinhood spot"],
                  ["both", "All (spot buys where cheapest)"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setVenueChoice(key)}
                  aria-pressed={venue === key}
                  className={cn(
                    "stencil border-2 border-line px-3 py-2",
                    venue === key ? venueSelectedClass(key) : "bg-paper",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-1 font-mono text-xs text-ink-muted">
              You can switch this at any time afterwards.
            </p>
          </div>

          <div className="mt-4 border-2 border-line-soft p-3">
            <div className="stencil text-ink-muted">How they trade</div>
            <p className="mt-1 font-mono text-xs">
              Hiring never switches on live money or Automatic. Trade mode now:{" "}
              <strong>{automaticNow ? "Automatic" : "Manual (you accept each trade)"}</strong>. To let them trade
              real money on their own, press Go live on a strategy on the <StrategyLink>Strategy</StrategyLink> page:
              one dialog lists every agreement and cap and switches it all together.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || selected.size === 0 || !!limitsIssue}
            className="stencil mt-4 border-2 border-line bg-lime px-4 py-2 hard-sm disabled:opacity-40"
          >
            Hire {selected.size} and post {selected.size === 1 ? "it" : "them"}
          </button>
          <p className="mt-2 font-mono text-xs text-ink-faint">
            After this they work on their own. Each new TEMP trains itself first (about two and a
            half hours), then starts trading:{" "}
            {automaticNow
              ? "it places trades by itself, inside your caps."
              : "every trade it finds pops up for you to accept or cancel."}
          </p>
        </section>
      )}
      </div>

      {(hired || (postingQuery.data ?? []).some((a) => a.active)) && (
        <DeskStatusPanel className="mt-8" />
      )}

      <section className="mt-8">
        <h2 className="text-xl">Current postings</h2>
        {(postingQuery.data ?? []).filter((a) => a.active).length === 0 ? (
          <p className="mt-2 text-sm">No TEMP is posted to a desk.</p>
        ) : (
          <ul className="mt-3 border-2 border-line bg-paper">
            {(postingQuery.data ?? [])
              .filter((a) => a.active)
              .map((a) => (
                <li
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line-soft p-3 last:border-b-0"
                >
                  <span className="font-mono text-xs">
                    {padTokenId(a.tempId)} · {DESK_TITLE[a.desk]} · {a.venue} · {a.mode}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await stand({ data: { assignmentId: a.id } });
                      await postingQuery.refetch();
                    }}
                    className="stencil border-2 border-line bg-paper px-3 py-1"
                  >
                    Stand down
                  </button>
                </li>
              ))}
          </ul>
        )}
      </section>
    </main>
  );
}
