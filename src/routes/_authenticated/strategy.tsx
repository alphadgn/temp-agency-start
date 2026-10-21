import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";

import {
  CANONICAL_HEADERS,
  EXIT_HEADERS,
  OPTIONAL_HEADERS,
  EXAMPLE_CSV,
  parseStrategyCsv,
  ruleHasExits,
  strategyVenueOf,
  type RejectedRow,
  type StrategyMode,
  type StrategyRule,
} from "@/domain/strategy";
import {
  mapCsvWithAi,
  mapTextWithAi,
  parseSpreadsheet,
  saveStrategy,
  setStrategyArmed,
} from "@/lib/strategy.functions";
import { STRATEGIES_KEY, distinctStrategies, useStrategies } from "@/lib/strategies";
import { PullbackStrategyCard } from "@/components/PullbackStrategyCard";
import { PULLBACK_THEME } from "@/domain/pullback";
import { SectionTabs } from "@/components/SectionTabs";
import { rsiBuyBelowOf, rsiSellAboveOf, slippageBps, spotEdgeFloorPoints, spotEntryOf } from "@/domain/strategy";
import { PRESET_THEME } from "@/domain/presets";
import { GoLiveActions } from "@/components/GoLiveActions";
import { PerTradeAmount } from "@/components/PerTradeAmount";
import { EntrySide } from "@/components/EntrySide";
import { RsiSettings } from "@/components/RsiSettings";
import { RobinhoodNotConnected } from "@/components/RobinhoodNotConnected";
import { VenueChip, VenueSurface } from "@/components/VenueSurface";
import { venueSelectedClass } from "@/lib/venue-style";
import type { StoredStrategy } from "@/lib/strategy.functions";
import { cn } from "@/lib/utils";

type StrategyTab = "kraken" | "robinhood" | "user";
const TABS: readonly { key: StrategyTab; label: string }[] = [
  { key: "kraken", label: "Kraken CLI" },
  { key: "robinhood", label: "Robinhood CLI" },
  { key: "user", label: "User data" },
];
/** Kraken purple / Robinhood yellow when selected; User data stays neutral ink. */
function tabSelectedClass(tab: StrategyTab): string {
  return tab === "user" ? "bg-paper text-ink" : venueSelectedClass(tab);
}

export const Route = createFileRoute("/_authenticated/strategy")({
  head: () => ({
    meta: [
      { title: "Strategy: write the rules your TEMPs work to" },
      {
        name: "description",
        content:
          "Type the rules in plain English, or upload a spreadsheet or CSV. Confirm every row that parsed and every row that was refused, save it, then arm it.",
      },
      { property: "og:title", content: "Strategy: TEMP Agency" },
      {
        property: "og:description",
        content:
          "One row is one rule. Rules are read in file order and the first matching rule governs a market. A saved strategy is inert until it is armed.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { tab?: StrategyTab } => {
    const t = search["tab"];
    return t === "kraken" || t === "robinhood" || t === "user" ? { tab: t } : {};
  },
  component: StrategyPage,
});

type DraftSource = "csv" | "csv+ai" | "xlsx" | "xlsx+ai" | "text+ai";

interface Draft {
  readonly name: string;
  readonly source: DraftSource;
  readonly rawCsv: string;
  readonly rawText: string | null;
  readonly rules: readonly StrategyRule[];
  readonly rejected: readonly RejectedRow[];
  readonly note: string;
}

const USER_COLUMNS = [...CANONICAL_HEADERS.filter((h) => h !== "notes"), ...EXIT_HEADERS, "venue", "notes"] as const;

function RuleTable({ rules, columns = CANONICAL_HEADERS }: { rules: readonly StrategyRule[]; columns?: readonly (keyof StrategyRule)[] }) {
  return (
    <div className="mt-2 overflow-x-auto border-2 border-line">
      <table className="stack-sm w-full sm:min-w-[60rem] border-collapse font-mono text-xs">
        <thead className="border-b-2 border-line bg-sunk text-left">
          <tr>
            <th scope="col" className="p-2 font-normal">
              #
            </th>
            {columns.map((h) => (
              <th key={h} scope="col" className="p-2 font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rules.map((r, i) => (
            <tr key={i} className="border-b-2 border-line-soft last:border-b-0">
              <td className="p-2 tabular-nums">{i + 1}</td>
              {columns.map((h) => (
                <td key={h} className="p-2 tabular-nums">
                  {String(r[h] ?? "")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StrategyPage() {
  const strategies = useStrategies();
  const queryClient = useQueryClient();
  const mapAi = useServerFn(mapCsvWithAi);
  const mapText = useServerFn(mapTextWithAi);
  const readSheet = useServerFn(parseSpreadsheet);
  const save = useServerFn(saveStrategy);
  const arm = useServerFn(setStrategyArmed);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [name, setName] = useState("");
  const [prose, setProse] = useState("");
  const [applyNote, setApplyNote] = useState<string | null>(null);
  // A suggestion from Risk review arrives pre-filled; it is saved only through this page's normal confirm and save.
  useEffect(() => {
    try {
      const v = window.sessionStorage.getItem("temp-risk-apply");
      if (v) {
        window.sessionStorage.removeItem("temp-risk-apply");
        setProse(v);
        setApplyNote(v);
      }
    } catch {
      // storage unavailable
    }
  }, []);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File) {
    setError(null);
    setName((n) => n || file.name.replace(/\.(csv|xlsx|xls)$/i, ""));
    if (/\.xlsx?$/i.test(file.name)) {
      await onSpreadsheet(file);
      return;
    }
    setBusy("Reading the file.");
    const text = await file.text();
    const parsed = parseStrategyCsv(text);
    if (parsed.headersMatch) {
      setDraft({
        name: file.name,
        source: "csv",
        rawCsv: text,
        rawText: null,
        rules: parsed.rules,
        rejected: parsed.rejected,
        note: "Headers matched the canonical schema exactly, so nothing was interpreted.",
      });
      setBusy(null);
      return;
    }
    setBusy("Headers do not match. Asking the model to map the columns.");
    const mapped = await mapAi({ data: { csv: text } });
    if (mapped.error) {
      setError(mapped.error);
      setDraft(null);
      setBusy(null);
      return;
    }
    setDraft({
      name: file.name,
      source: "csv+ai",
      rawCsv: text,
      rawText: null,
      rules: mapped.rules,
      rejected: mapped.rejected,
      note: "Headers did not match, so the columns were mapped by the model and then validated here. Read every row before saving.",
    });
    setBusy(null);
  }

  /**
   * A spreadsheet is never opened in the browser. The bytes go to the server,
   * which reads the rules sheet and applies the same validator a CSV gets.
   */
  async function onSpreadsheet(file: File) {
    setBusy("Sending the workbook to the server to be read.");
    setError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      const result = await readSheet({ data: { filename: file.name, base64: btoa(binary) } });
      if (result.error) {
        setError(result.error);
        setDraft(null);
        return;
      }
      const canonical = CANONICAL_HEADERS.every((h) => result.headers.includes(h));
      setDraft({
        name: file.name,
        source: canonical ? "xlsx" : "xlsx+ai",
        rawCsv: [result.headers.join(","), ...result.rules.map(() => "")].join("\n").trim(),
        rawText: null,
        rules: result.rules,
        rejected: result.rejected,
        note: canonical
          ? `Read on the server from the sheet "${result.sheet ?? ""}". Headers matched the canonical schema, so nothing was interpreted.`
          : `Read on the server from the sheet "${result.sheet ?? ""}". Headers did not match, so the columns were mapped by the model and then validated here. Read every row before saving.`,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "the workbook could not be read");
      setDraft(null);
    } finally {
      setBusy(null);
    }
  }

  async function onProse() {
    const text = prose.trim();
    if (text.length === 0) return;
    setBusy("Mapping what you wrote onto the schema.");
    setError(null);
    try {
      const mapped = await mapText({ data: { text } });
      if (mapped.error) {
        setError(mapped.error);
        setDraft(null);
        return;
      }
      setName((n) => n || "Typed strategy");
      setDraft({
        name: "Typed strategy",
        source: "text+ai",
        rawCsv: "",
        rawText: text,
        rules: mapped.rules,
        rejected: mapped.rejected,
        note: "This came from what you wrote, mapped by the model and then validated here. What you wrote is stored with the strategy. Read every row before saving.",
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "the mapping failed");
      setDraft(null);
    } finally {
      setBusy(null);
    }
  }

  async function onSave() {
    if (!draft || draft.rules.length === 0) return;
    setBusy("Saving.");
    setError(null);
    try {
      await save({
        data: {
          name: name.trim() || draft.name,
          source: draft.source,
          rawCsv: draft.rawCsv,
          rawText: draft.rawText,
          rules: [...draft.rules],
        },
      });
      setDraft(null);
      setProse("");
      await queryClient.invalidateQueries({ queryKey: STRATEGIES_KEY });
    } catch (e) {
      setError(e instanceof Error ? e.message : "the save failed");
    } finally {
      setBusy(null);
    }
  }

  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/strategy" });
  const tab: StrategyTab = search.tab ?? "kraken";
  const setTab = (t: StrategyTab) => void navigate({ search: { tab: t }, replace: true });

  async function onDisarm(id: string, mode: StrategyMode) {
    setBusy("Disarming.");
    setError(null);
    try {
      await arm({ data: { id, armed: false, mode } });
      await queryClient.invalidateQueries({ queryKey: STRATEGIES_KEY });
    } catch (e) {
      setError(e instanceof Error ? e.message : "the change failed");
    } finally {
      setBusy(null);
    }
  }

  const all = distinctStrategies(strategies.data ?? []);
  const house = all.filter((s) => s.source === "house");
  const userMade = all.filter((s) => s.source !== "house");

  const listState = (
    <>
      {strategies.isLoading && <p className="mt-2 font-mono text-xs text-ink-muted">Reading your strategies.</p>}
      {strategies.error && (
        <p className="mt-2 font-mono text-xs text-tie">
          {strategies.error instanceof Error ? strategies.error.message : "the read failed"}
        </p>
      )}
    </>
  );

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">Strategy</h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-muted">
        Kraken CLI and Robinhood CLI hold the house strategies, wired to each venue through your stored API key.
        User data is where you write your own, by upload, spreadsheet or plain English. A strategy places nothing
        until you press Go live or Go paper on it.
      </p>

      <div className="mt-4 sm:hidden">
        <label className="block">
          <span className="stencil text-ink-muted">Strategy source</span>
          <select
            value={tab}
            onChange={(e) => setTab(e.target.value as StrategyTab)}
            className={cn("mt-1 block min-h-11 w-full border-2 border-line px-2 text-base", tabSelectedClass(tab))}
          >
            {TABS.map((t) => (
              <option key={t.key} value={t.key} className={tabSelectedClass(t.key)}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div role="tablist" aria-label="Strategy source" className="mt-4 hidden gap-1 border-b-2 border-line sm:flex">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "stencil -mb-[2px] min-h-11 border-2 border-b-0 px-4 py-2 text-xs",
              tab === t.key ? cn("border-line", tabSelectedClass(t.key)) : "border-transparent text-ink-muted hover:text-ink",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && tab !== "user" && <p className="mt-3 font-mono text-xs text-tie">{error}</p>}

      {tab === "kraken" && (
        <div role="tabpanel">
          <VenueSurface venue="kraken" className="panel mt-6 p-4">
            <h2 className="text-xl">Kraken CLI</h2>
            <p className="mt-1 text-sm">
              Re-entry strategy and its variants, and Perfect Pullback. They trade Kraken spot through your stored Kraken
              API key: buy-only, no leverage, every cap checked on every run and again when an order is decided.
            </p>
          </VenueSurface>
          <PullbackStrategyCard />
          <section className="mt-8">
            <h2 className="text-xl">Saved Kraken strategies</h2>
            {listState}
            {strategies.data && house.length === 0 && (
              <p className="mt-2 font-mono text-xs text-ink-muted">
                No house strategy saved yet. Pick a Re-entry strategy on <Link to="/hire">Hire</Link>, or save Perfect Pullback above.
              </p>
            )}
            <div className="mt-3 space-y-4">
              {house.map((s) => (
                <StrategyCard key={s.id} s={s} venue="kraken" busy={busy !== null} onDisarm={onDisarm} />
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === "robinhood" && (
        <div role="tabpanel">
          <VenueSurface venue="robinhood" className="panel mt-6 p-4">
            <h2 className="text-xl">Robinhood CLI</h2>
            <p className="mt-1 text-sm">
              The same Re-entry strategies, wired to Robinhood Crypto through your stored Robinhood API key. Perfect
              Pullback is not offered here yet: Robinhood publishes no candles and no stop order type for the exits.
            </p>
            <RobinhoodNotConnected className="mt-3" />
          </VenueSurface>
          <section className="mt-8">
            <h2 className="text-xl">Saved Robinhood strategies</h2>
            {listState}
            <div className="mt-3 space-y-4">
              {house.filter((s) => s.kind === "reentry").map((s) => (
                <StrategyCard key={s.id} s={s} venue="robinhood" busy={busy !== null} onDisarm={onDisarm} />
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === "user" && (
        <div role="tabpanel">
      <section className="panel mt-6 p-4">
        <h2 className="text-xl">Upload</h2>
        <p className="mt-1 font-mono text-xs text-ink-muted">
          Canonical headers: {CANONICAL_HEADERS.join(", ")}
        </p>
        <p className="mt-1 font-mono text-xs text-ink-muted">
          Optional: {OPTIONAL_HEADERS.join(", ")}. Left out, the symbol cap is the daily cap and the
          bucket cap is half of it. A bucket is one symbol and one settlement date: six barriers on
          the same expiry are one opinion, not six edges.
        </p>
        <p className="mt-1 font-mono text-xs text-ink-muted">
          Exits: take_profit_pct, stop_loss_pct, trailing_stop_pct (percent) and max_hold_hours. A rule with any of
          them puts its buys on the automatic exits engine, the same one Perfect Pullback uses. venue is kraken,
          robinhood or paper; left out, the market picked on My Desk is used.
        </p>
        <label className="mt-3 block">
          <span className="stencil text-ink-muted">CSV or spreadsheet file</span>
          <input
            type="file"
            accept=".csv,text/csv,.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs"

            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onFile(file);
            }}
          />
        </label>
        <p className="mt-2 font-mono text-xs text-ink-muted">
          A spreadsheet is read on the server, from a sheet named "rules" if there is one, otherwise
          the first sheet that is not documentation. A cell holding a formula that has not been
          calculated refuses that row rather than being guessed at.
        </p>
        <details className="mt-3 border-2 border-line-soft p-3">
          <summary className="stencil cursor-pointer text-ink-muted">An example file</summary>
          <pre className="mt-2 overflow-x-auto font-mono text-[11px]">{EXAMPLE_CSV}</pre>
        </details>

        <h2 className="mt-6 text-xl">Or write it out</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Say what you want in your own words. It is mapped onto the same schema and shown back to
          you before anything is saved. What you write is kept with the strategy.
        </p>
        {applyNote && (
          <p className="mt-2 border-2 border-amber bg-sunk p-2 font-mono text-xs">
            Pre-filled from a Risk review suggestion (AI-generated, not financial advice). Check it, map it, confirm the rows, then save. Nothing has changed yet.
          </p>
        )}
        <textarea
          value={prose}
          onChange={(e) => setProse(e.target.value)}
          rows={5}
          placeholder="Bitcoin thresholds one to three weeks out, at least 6 points of edge, no more than $50 a trade and $150 a day, three positions at most."
          className="mt-2 block w-full border-2 border-line bg-paper p-2 font-mono text-xs"
        />
        <button
          type="button"
          onClick={() => void onProse()}
          disabled={prose.trim().length === 0 || busy !== null}
          className="stencil mt-2 border-2 border-line bg-paper px-3 py-2 text-xs hard-sm disabled:opacity-50"
        >
          Read what I wrote
        </button>

        {busy && <p className="mt-2 font-mono text-xs text-ink-muted">{busy}</p>}
        {error && <p className="mt-2 font-mono text-xs text-tie">{error}</p>}
      </section>

      {draft && (
        <section className="panel mt-6 p-4">
          <h2 className="text-xl">Confirm what was read</h2>
          <p className="mt-1 text-sm text-ink-muted">{draft.note}</p>

          <label className="mt-3 block max-w-sm">
            <span className="stencil text-ink-muted">Name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs"
            />
          </label>

          <h3 className="mt-4 font-display text-base font-bold uppercase tracking-tight">
            {draft.rules.length} rule(s) parsed
          </h3>
          {draft.rules.length === 0 ? (
            <p className="mt-2 font-mono text-xs text-tie">
              No row survived validation, so there is nothing to save.
            </p>
          ) : (
            <RuleTable rules={draft.rules} columns={USER_COLUMNS} />
          )}

          <h3 className="mt-4 font-display text-base font-bold uppercase tracking-tight">
            {draft.rejected.length} row(s) refused
          </h3>
          {draft.rejected.length === 0 ? (
            <p className="mt-2 font-mono text-xs text-ink-muted">Every row parsed.</p>
          ) : (
            <div className="mt-2 overflow-x-auto border-2 border-line">
              <table className="stack-sm w-full sm:min-w-[40rem] border-collapse font-mono text-xs">
                <thead className="border-b-2 border-line bg-sunk text-left">
                  <tr>
                    <th scope="col" className="p-2 font-normal">
                      Line
                    </th>
                    <th scope="col" className="p-2 font-normal">
                      Row
                    </th>
                    <th scope="col" className="p-2 font-normal">
                      Why it was refused
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {draft.rejected.map((r) => (
                    <tr
                      key={`${r.line}-${r.raw}`}
                      className="border-b-2 border-line-soft last:border-b-0"
                    >
                      <td className="p-2 tabular-nums">{r.line}</td>
                      <td className="p-2">{r.raw}</td>
                      <td className="p-2 text-tie">{r.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => void onSave()}
              disabled={draft.rules.length === 0 || busy !== null}
              className="stencil border-2 border-line bg-lime px-3 py-2 text-xs hard-sm disabled:opacity-50"
            >
              Save strategy
            </button>
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="stencil border-2 border-line bg-paper px-3 py-2 text-xs hard-sm"
            >
              Discard
            </button>
          </div>
        </section>
      )}

          <section className="mt-8">
            <h2 className="text-xl">Your strategies</h2>
            {listState}
            {strategies.data && userMade.length === 0 && (
              <p className="mt-2 font-mono text-xs text-ink-muted">No strategy of your own saved yet.</p>
            )}
            <div className="mt-3 space-y-4">
              {userMade.map((s) => (
                <StrategyCard key={s.id} s={s} venue={null} busy={busy !== null} onDisarm={onDisarm} />
              ))}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

function StrategyCard({
  s,
  venue,
  busy,
  onDisarm,
}: {
  s: StoredStrategy;
  /** Fixed by the tab for house strategies; null = read from the strategy's own venue column. */
  venue: "kraken" | "robinhood" | null;
  busy: boolean;
  onDisarm: (id: string, mode: StrategyMode) => void;
}) {
  const own = strategyVenueOf(s.rules);
  const tradesOn: "kraken" | "robinhood" | "paper" | null = venue ?? own;
  const exits = s.kind === "pullback" || s.rules.some(ruleHasExits);
  const r = s.rules[0];
  return (
    <VenueSurface venue={venue} as="article" className="panel p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base">{s.name}</h3>
        <span className="flex flex-wrap gap-2">
          {venue === null && <VenueChip venue={own ?? "kraken"} />}
          <span className={`stencil border-2 border-line px-2 py-1 ${s.armed ? "bg-lime" : "bg-paper"}`}>
            {s.armed ? "armed" : "inert"}
          </span>
        </span>
      </div>
      <p className="mt-1 font-mono text-xs text-ink-muted">
        {s.rules.length} rule(s) · {s.source} · saved {new Date(s.createdAt).toISOString().slice(0, 16).replace("T", " ")}
      </p>
      {venue === null && (
        <p className="mt-1 font-mono text-xs">
          Trades on: {own === null ? "the market picked on My Desk (no venue column)" : own === "paper" ? "paper only (venue column)" : own === "kraken" ? "Kraken (venue column)" : "Robinhood (venue column)"}
          {exits ? " · exits are automatic (stop, take-profit, trailing, max hold or RSI)" : " · buy and hold, no exit columns"}
        </p>
      )}
      {r && (
        <>
          <p className="stencil mt-2 text-ink-muted">{s.kind === "pullback" ? "Group: Perfect Pullback" : s.source === "house" ? "Group: Re-entry" : "Group: your own rules"}</p>
          {s.kind === "pullback" && s.pullback && (
            <p className="mt-1 font-mono text-[11px]">
              {s.pullback.timeframe_minutes}m candles · R:R ≥ {s.pullback.min_reward_risk} · stop buffer {s.pullback.stop_buffer_pct}% · trim {s.pullback.trim_pct}% · tail {s.pullback.topping_tail_wick_ratio}x · exit at target {s.pullback.exit_at_target ? "on" : "off"} · max hold {s.pullback.max_hold_hours}h · risk ${s.pullback.risk_per_trade_usd}/trade (timeframe, R:R, buffer, trim, tail, target and hold are our defaults, not from the video)
            </p>
          )}
          <p className="mt-2 text-sm text-ink-muted">{s.kind === "pullback" ? PULLBACK_THEME : s.source === "house" ? PRESET_THEME : "Rules are checked in file order; the first rule that names a market governs it."} Every field below is checked on every run and again when an order is decided.</p>
          <p className="mt-1 font-mono text-[11px] text-ink-muted">Not applied on spot: direction, outcome and min/max days describe prediction-market questions; spot is buy-only with no question, no yes/no leg and no expiry. On spot, slippage is the bid-ask spread against the rule's bp tolerance, liquidity is the displayed depth of the top 25 book levels, and 24h volume is Kraken's reported figure. Robinhood publishes neither, so both are read from Kraken's public book for the same coin.</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-y-2 border-line-soft py-2 font-mono text-[11px]">
            <span>Entry: spot {spotEdgeFloorPoints(r)}% {s.kind === "pullback" ? "" : spotEntryOf(r) === "both" ? "below or above the average" : spotEntryOf(r) === "dip" ? "below the average" : "above the average"} / prediction {r.edge_floor_points}pt</span>
            <span>Trade: ≤${r.max_stake_usd}</span>
            <span>Day: ≤${r.daily_cap_usd}</span>
            <span>Open: {r.max_open_positions}</span>
            <span>Size: ≤{r.max_shares} shares/units</span>
            <span>Slippage: {r.slippage_points}pt prediction / {slippageBps(r)}bp spot</span>
            <span>Horizon: {r.min_days}–{r.max_days} days (prediction)</span>
            <span>Liquidity: ≥${r.min_liquidity_usd.toLocaleString()} / volume ≥${r.min_volume24h_usd.toLocaleString()}</span>
            {(r.stop_loss_pct !== null || r.take_profit_pct !== null || r.trailing_stop_pct !== null || r.max_hold_hours !== null) && (
              <span>
                Exits: stop {r.stop_loss_pct ?? "none"}% · take-profit {r.take_profit_pct ?? "none"}% · trailing {r.trailing_stop_pct ?? "none"}% · max hold {r.max_hold_hours ?? "none"}h
              </span>
            )}
            {s.kind !== "pullback" && (
              <span>
                RSI: buy ≤{rsiBuyBelowOf(r) ?? "off"} · sell in profit ≥{rsiSellAboveOf(r) ?? "off"}
              </span>
            )}
            <span>Markets: {s.rules.map((rule) => rule.asset).join(", ")}</span>
          </div>
        </>
      )}
      {r && <PerTradeAmount strategyId={s.id} current={r.max_stake_usd} />}
      {r && s.kind !== "pullback" && <EntrySide strategyId={s.id} current={spotEntryOf(r)} />}
      {r && s.kind !== "pullback" && (
        <RsiSettings strategyId={s.id} buyBelow={rsiBuyBelowOf(r) ?? 0} sellAbove={rsiSellAboveOf(r) ?? 100} />
      )}
      <RuleTable rules={s.rules} columns={s.source === "house" ? CANONICAL_HEADERS : USER_COLUMNS} />
      <p className="mt-3 text-sm">
        {s.armed
          ? "This strategy is armed. Go live, Go paper and Stop live below control everything else in one step."
          : "A saved strategy places nothing until you press Go live or Go paper. Go live lists every agreement and every cap before anything changes."}
      </p>
      {tradesOn === "paper" ? (
        <p className="mt-2 font-mono text-xs">This strategy's venue column is paper, so it can only Go paper.</p>
      ) : null}
      <GoLiveActions strategyId={s.id} venue={tradesOn === "robinhood" ? "robinhood" : "kraken"} armed={s.armed} />
      {s.armed && (
        <button
          type="button"
          onClick={() => onDisarm(s.id, s.mode)}
          disabled={busy}
          className="stencil mt-2 min-h-11 border-2 border-line bg-paper px-3 py-2 text-xs hard-sm disabled:opacity-50"
        >
          Disarm
        </button>
      )}
      {s.rawText && (
        <details className="mt-3 border-2 border-line-soft p-3">
          <summary className="stencil cursor-pointer text-ink-muted">What you wrote</summary>
          <pre className="mt-2 whitespace-pre-wrap font-mono text-[11px]">{s.rawText}</pre>
        </details>
      )}
      {s.rawCsv && (
        <details className="mt-3 border-2 border-line-soft p-3">
          <summary className="stencil cursor-pointer text-ink-muted">The file you uploaded</summary>
          <pre className="mt-2 overflow-x-auto font-mono text-[11px]">{s.rawCsv}</pre>
        </details>
      )}
    </VenueSurface>
  );
}
