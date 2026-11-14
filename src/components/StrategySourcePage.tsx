import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";

import {
  CANONICAL_HEADERS,
  EXIT_HEADERS,
  EXAMPLE_CSV,
  parseStrategyCsv,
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
import { HolderStart } from "@/components/start-flow/HolderStart";
import { StrategyStepFlow } from "@/components/StrategyStepFlow";
import { BacktestPanel } from "@/components/BacktestPanel";
import { ProbabilityPanel } from "@/components/ProbabilityPanel";
import { SavedShortCard, ShortStrategyCard } from "@/components/ShortStrategyCard";
import { scopeBuilderRules, strategyCategoryById, type StrategySource } from "@/domain/strategy-sources";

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

/**
 * One strategy section on a venue/category page (/strategy/$venue/$category).
 * The source decides the content: a venue section shows that venue's house
 * strategies, the builder shows the upload and the holder's own strategies,
 * scoped to the page's category.
 */
export function StrategySourcePage({ source }: { source: StrategySource }) {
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
    if (source.template !== "builder") return;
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
  }, [source.template]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const categoryLabel = strategyCategoryById(source.group)?.label ?? source.group;
  /** Rows a category page does not accept are refused with a reason, never dropped. */
  function setScopedDraft(d: Draft) {
    if (!source.builder) {
      setDraft(d);
      return;
    }
    const scoped = scopeBuilderRules(d.rules, source.builder, categoryLabel);
    setDraft({ ...d, rules: scoped.rules, rejected: [...d.rejected, ...scoped.refused] });
  }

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
      setScopedDraft({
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
    setScopedDraft({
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
      setScopedDraft({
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
      setScopedDraft({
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
          category: source.group,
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

  const builder = source.template === "builder";
  const paperOnly = source.template === "paper";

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
  const userMade = all.filter(
    (s) =>
      s.source !== "house" &&
      s.kind === "reentry" &&
      (!source.builder || scopeBuilderRules(s.rules, source.builder, categoryLabel).refused.length === 0),
  );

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
    <section id={source.anchor} aria-label={source.label} className="scroll-mt-4">

      {error && !builder && <p className="mt-3 font-mono text-xs text-tie">{error}</p>}

      {paperOnly && (
        <div>
          <section className="mt-6">
            <h2 className="text-xl">{source.label}</h2>
            <p className="mt-1 text-sm text-ink-muted">{source.intro}</p>
          </section>
          {source.kinds.includes("short") && <ShortStrategyCard />}
          <section className="mt-8">
            <h2 className="text-xl">Saved {source.label} strategies</h2>
            {listState}
            {strategies.data && all.filter((s) => source.kinds.includes(s.kind)).length === 0 && (
              <p className="mt-2 font-mono text-xs text-ink-muted">None saved yet. Save one above.</p>
            )}
            <div className="mt-3 space-y-4">
              {all
                .filter((s) => source.kinds.includes(s.kind))
                .map((s) => (
                  <SavedShortCard key={s.id} s={s} />
                ))}
            </div>
          </section>
          {source.kinds.includes("short") && <BacktestPanel kind="short" title="Backtest: Short (paper) on BTC, ETH and SOL, full stored history" />}
          {source.kinds.includes("short") && <ProbabilityPanel kind="short" title="Probability model: Short (paper)" />}
        </div>
      )}

      {source.template === "venue" && source.venue && source.venue !== "kalshi" && (
        <div>
          <p className="mt-4 max-w-xl text-sm text-ink-muted">{source.intro}</p>
          {listState}
          <HolderStart
            strategies={house.filter((s) => source.kinds.includes(s.kind))}
            onDisarm={onDisarm}
            spotVenue={source.venue === "robinhood" ? "robinhood" : "kraken"}
            renderRules={(s) => <RuleTable rules={s.rules} columns={CANONICAL_HEADERS} />}
          />
          {source.kinds.includes("reentry") && <ProbabilityPanel kind="reentry" title="Probability model: Re-entry (default settings)" />}
          {source.kinds.includes("pullback") && <ProbabilityPanel kind="pullback" title="Probability model: Perfect Pullback (simplified hourly replay)" />}
        </div>
      )}

      {builder && (
        <div>
      <HolderStart
        strategies={userMade}
        onDisarm={onDisarm}
        spotVenue="kraken"
        renderRules={(s) => <RuleTable rules={s.rules} columns={USER_COLUMNS} />}
      />
      <details className="mt-6 rounded-xl border border-line p-3">
        <summary className="cursor-pointer text-sm">Upload a file or write a strategy</summary>
      <section className="mt-4">
        <p className="text-sm text-ink-muted">{source.intro}</p>
        <h2 className="mt-4 text-xl">Build a strategy</h2>
        <StrategyStepFlow
          assets={source.builder?.assets ?? []}
          filePicker={
            <label className="block">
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
          }
        />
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
      </details>
        </div>
      )}
    </section>
  );
}
