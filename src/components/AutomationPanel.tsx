import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { getAutomation, setAutomation } from "@/lib/automation.functions";
import { listAssignments } from "@/lib/assignments.functions";
import { listProposals } from "@/lib/desk-run.functions";
import { DESK_TITLE } from "@/domain/events";
import { padTokenId } from "@/domain/token";
import { cn } from "@/lib/utils";

/**
 * The schedule, and what every posted TEMP is doing right now. The schedule
 * runs the same desk run the button runs: it can propose, and there is no path
 * from it to a placed order. Every proposal still waits for the holder.
 */
export function AutomationPanel() {
  const read = useServerFn(getAutomation);
  const write = useServerFn(setAutomation);
  const postings = useServerFn(listAssignments);
  const proposals = useServerFn(listProposals);

  const settings = useQuery({ queryKey: ["automation"], queryFn: () => read() });
  const assignments = useQuery({ queryKey: ["assignments"], queryFn: () => postings() });
  const props = useQuery({
    queryKey: ["proposals"],
    queryFn: () => proposals(),
    refetchInterval: 60_000,
  });

  const [enabled, setEnabled] = useState(false);
  const [minutes, setMinutes] = useState(30);
  const [mode, setMode] = useState<"paper" | "live">("paper");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!settings.data) return;
    setEnabled(settings.data.enabled);
    setMinutes(settings.data.intervalMinutes);
    setMode(settings.data.mode);
  }, [settings.data]);

  const save = async (next: { enabled: boolean; intervalMinutes: number; mode: "paper" | "live" }) => {
    setSaving(true);
    setProblem(null);
    try {
      await write({ data: next });
      await settings.refetch();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The schedule could not be changed.");
    } finally {
      setSaving(false);
    }
  };

  const active = (assignments.data ?? []).filter((a) => a.active);
  const pendingByTemp = new Map<number, number>();
  for (const p of props.data ?? []) {
    if (p.state === "pending") pendingByTemp.set(p.tempId, (pendingByTemp.get(p.tempId) ?? 0) + 1);
  }

  return (
    <section className="mt-8">
      <h2 className="text-xl">Working on their own</h2>
      <p className="mt-1 max-w-3xl text-sm">
        With the schedule on, posted TEMPs work without you: they read the venue, price it, and put
        proposals to you. They can never place an order — every fill still needs your approval, in
        the app or from the emailed link.
      </p>

      <div className="panel mt-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              const next = !enabled;
              setEnabled(next);
              void save({ enabled: next, intervalMinutes: minutes, mode });
            }}
            aria-pressed={enabled}
            className={cn(
              "stencil border-2 border-line px-4 py-2 hard-sm disabled:opacity-40",
              enabled ? "bg-lime" : "bg-paper",
            )}
          >
            {enabled ? "Schedule on" : "Schedule off"}
          </button>

          <label className="stencil text-ink-muted" htmlFor="interval">
            every
          </label>
          <select
            id="interval"
            value={minutes}
            onChange={(e) => {
              const next = Number(e.target.value);
              setMinutes(next);
              void save({ enabled, intervalMinutes: next, mode });
            }}
            className="border-2 border-line bg-paper px-2 py-2 font-mono text-sm"
          >
            {[15, 30, 60, 120, 240, 720, 1440].map((m) => (
              <option key={m} value={m}>
                {m} minutes
              </option>
            ))}
          </select>

          {(["paper", "live"] as const).map((m) => (
            <button
              key={m}
              type="button"
              disabled={saving}
              onClick={() => {
                setMode(m);
                void save({ enabled, intervalMinutes: minutes, mode: m });
              }}
              aria-pressed={mode === m}
              className={cn(
                "stencil border-2 border-line px-3 py-2",
                mode === m ? "bg-lime" : "bg-paper",
              )}
            >
              {m}
            </button>
          ))}
        </div>

        <p className="mt-2 font-mono text-xs text-ink-muted">
          {settings.data?.lastRunAtIso
            ? `Last run ${settings.data.lastRunAtIso}.`
            : "It has not run yet."}{" "}
          A run that finds nothing is written to the record as a run that found nothing.
        </p>
        {problem && (
          <p className="mt-2 border-2 border-tie p-2 font-mono text-xs" role="alert">
            {problem}
          </p>
        )}
      </div>

      <h3 className="mt-6 text-base">Who is working</h3>
      {active.length === 0 ? (
        <p className="mt-2 text-sm">No TEMP is posted to a desk, so nobody is working.</p>
      ) : (
        <ul className="mt-2 border-2 border-line bg-paper">
          {active.map((a) => {
            const waiting = pendingByTemp.get(a.tempId) ?? 0;
            const status = waiting > 0 ? "waiting on your decision" : enabled ? "working" : "idle";
            return (
              <li
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line-soft p-3 last:border-b-0"
              >
                <span className="font-mono text-xs">
                  {padTokenId(a.tempId)} · {DESK_TITLE[a.desk]} · {a.mode}
                </span>
                <span className="stencil text-ink-muted">
                  {status}
                  {waiting > 0 ? ` (${waiting})` : ""}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
