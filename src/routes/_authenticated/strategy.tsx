import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import {
  CANONICAL_HEADERS,
  OPTIONAL_HEADERS,
  EXAMPLE_CSV,
  parseStrategyCsv,
  type RejectedRow,
  type StrategyRule,
} from "@/domain/strategy";
import { mapCsvWithAi, saveStrategy, setStrategyArmed } from "@/lib/strategy.functions";
import { STRATEGIES_KEY, useStrategies } from "@/lib/strategies";

export const Route = createFileRoute("/_authenticated/strategy")({
  head: () => ({
    meta: [
      { title: "Strategy — upload the rules your TEMPs work to" },
      {
        name: "description",
        content:
          "Upload a CSV of trading rules, confirm every row that parsed and every row that was refused, save it, and arm it deliberately.",
      },
      { property: "og:title", content: "Strategy — TEMP Agency" },
      {
        property: "og:description",
        content:
          "One row is one rule. Rules are read in file order and the first matching rule governs a market. A saved strategy is inert until it is armed.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: StrategyPage,
});

interface Draft {
  readonly name: string;
  readonly source: "csv" | "csv+ai";
  readonly rawCsv: string;
  readonly rules: readonly StrategyRule[];
  readonly rejected: readonly RejectedRow[];
  readonly note: string;
}

function RuleTable({ rules }: { rules: readonly StrategyRule[] }) {
  return (
    <div className="mt-2 overflow-x-auto border-2 border-line">
      <table className="w-full min-w-[60rem] border-collapse font-mono text-xs">
        <thead className="border-b-2 border-line bg-sunk text-left">
          <tr>
            <th scope="col" className="p-2 font-normal">
              #
            </th>
            {CANONICAL_HEADERS.map((h) => (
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
              {CANONICAL_HEADERS.map((h) => (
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
  const save = useServerFn(saveStrategy);
  const arm = useServerFn(setStrategyArmed);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File) {
    setError(null);
    setBusy("Reading the file.");
    const text = await file.text();
    setName((n) => n || file.name.replace(/\.csv$/i, ""));
    const parsed = parseStrategyCsv(text);
    if (parsed.headersMatch) {
      setDraft({
        name: file.name,
        source: "csv",
        rawCsv: text,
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
      rules: mapped.rules,
      rejected: mapped.rejected,
      note: "Headers did not match, so the columns were mapped by the model and then validated here. Read every row before saving.",
    });
    setBusy(null);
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
          rules: [...draft.rules],
        },
      });
      setDraft(null);
      await queryClient.invalidateQueries({ queryKey: STRATEGIES_KEY });
    } catch (e) {
      setError(e instanceof Error ? e.message : "the save failed");
    } finally {
      setBusy(null);
    }
  }

  async function onArm(id: string, armed: boolean) {
    setBusy(armed ? "Arming." : "Disarming.");
    setError(null);
    try {
      await arm({ data: { id, armed } });
      await queryClient.invalidateQueries({ queryKey: STRATEGIES_KEY });
    } catch (e) {
      setError(e instanceof Error ? e.message : "the change failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl">Strategy</h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-muted">
        You define the strategy by uploading a CSV. One row is one rule. Rules are read in file
        order and the first rule that matches a market governs it. Nothing is saved until you press
        Save, and a saved strategy proposes nothing until you arm it.
      </p>

      <section className="panel mt-6 p-4">
        <h2 className="text-xl">Upload</h2>
        <p className="mt-1 font-mono text-xs text-ink-muted">
          Canonical headers: {CANONICAL_HEADERS.join(",")}
        </p>
        <p className="mt-1 font-mono text-xs text-ink-muted">
          Optional: {OPTIONAL_HEADERS.join(",")}. Left out, the symbol cap is the daily cap and the
          bucket cap is half of it. A bucket is one symbol and one settlement date — six barriers on
          the same expiry are one opinion, not six edges.
        </p>
        <label className="mt-3 block">
          <span className="stencil text-ink-muted">CSV file</span>
          <input
            type="file"
            accept=".csv,text/csv"
            className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onFile(file);
            }}
          />
        </label>
        <details className="mt-3 border-2 border-line-soft p-3">
          <summary className="stencil cursor-pointer text-ink-muted">An example file</summary>
          <pre className="mt-2 overflow-x-auto font-mono text-[11px]">{EXAMPLE_CSV}</pre>
        </details>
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
            <RuleTable rules={draft.rules} />
          )}

          <h3 className="mt-4 font-display text-base font-bold uppercase tracking-tight">
            {draft.rejected.length} row(s) refused
          </h3>
          {draft.rejected.length === 0 ? (
            <p className="mt-2 font-mono text-xs text-ink-muted">Every row parsed.</p>
          ) : (
            <div className="mt-2 overflow-x-auto border-2 border-line">
              <table className="w-full min-w-[40rem] border-collapse font-mono text-xs">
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
                    <tr key={`${r.line}-${r.raw}`} className="border-b-2 border-line-soft last:border-b-0">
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
        <h2 className="text-xl">Saved strategies</h2>
        {strategies.isLoading && (
          <p className="mt-2 font-mono text-xs text-ink-muted">Reading your strategies.</p>
        )}
        {strategies.error && (
          <p className="mt-2 font-mono text-xs text-tie">
            {strategies.error instanceof Error ? strategies.error.message : "the read failed"}
          </p>
        )}
        {strategies.data && strategies.data.length === 0 && (
          <p className="mt-2 font-mono text-xs text-ink-muted">No strategy saved yet.</p>
        )}
        <div className="mt-3 space-y-4">
          {(strategies.data ?? []).map((s) => (
            <article key={s.id} className="panel p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-base">{s.name}</h3>
                <span
                  className={`stencil border-2 border-line px-2 py-1 ${s.armed ? "bg-lime" : "bg-paper"}`}
                >
                  {s.armed ? "armed" : "inert"}
                </span>
              </div>
              <p className="mt-1 font-mono text-xs text-ink-muted">
                {s.rules.length} rule(s) · {s.source} · saved {new Date(s.createdAt).toISOString().slice(0, 16).replace("T", " ")}
              </p>
              <RuleTable rules={s.rules} />
              <p className="mt-3 text-sm">
                {s.armed
                  ? "This strategy is armed. The board is filtered through it and real orders will be proposed against real money, each one still requiring your approval."
                  : "Arming this strategy means real orders will be proposed against real money. Nothing fills without your approval, but proposals become live work."}
              </p>
              <button
                type="button"
                onClick={() => void onArm(s.id, !s.armed)}
                disabled={busy !== null}
                className={`stencil mt-2 border-2 border-line px-3 py-2 text-xs hard-sm disabled:opacity-50 ${s.armed ? "bg-paper" : "bg-amber"}`}
              >
                {s.armed ? "Disarm" : "Arm this strategy"}
              </button>
              {s.rawCsv && (
                <details className="mt-3 border-2 border-line-soft p-3">
                  <summary className="stencil cursor-pointer text-ink-muted">
                    The file you uploaded
                  </summary>
                  <pre className="mt-2 overflow-x-auto font-mono text-[11px]">{s.rawCsv}</pre>
                </details>
              )}
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
