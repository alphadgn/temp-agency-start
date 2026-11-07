import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Clock, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AGENT_INTERVALS } from "@/domain/agent-schedule";
import { readAgentSchedules, saveAgentSchedule } from "@/lib/agent-schedule.functions";

function clock(value: string | null) {
  return value ? new Date(value).toLocaleString() : "Not run yet";
}

export function AgentScheduleControls() {
  const read = useServerFn(readAgentSchedules);
  const write = useServerFn(saveAgentSchedule);
  const schedules = useQuery({ queryKey: ["agent-schedules"], queryFn: () => read(), refetchInterval: 60_000 });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async (id: string, enabled: boolean, intervalMinutes: number | null) => {
    setBusy(id); setError(null);
    try { await write({ data: { assignmentId: id, enabled, intervalMinutes } }); await schedules.refetch(); }
    catch (e) { setError(e instanceof Error ? e.message : "The schedule could not be saved."); }
    finally { setBusy(null); }
  };
  return <div className="mt-6">
    <h3 className="flex items-center gap-2 text-base"><Clock className="h-4 w-4" /> Agent schedules</h3>
    {(error || schedules.error) && <p role="alert" className="mt-2 border-2 border-tie p-2 font-mono text-xs">{error || schedules.error?.message}</p>}
    {schedules.isPending && <p className="mt-2 font-mono text-xs">Reading schedules…</p>}
    {schedules.data?.length === 0 && <p className="mt-2 text-sm">No active TEMP assignments.</p>}
    <ul className="mt-2 divide-y-2 divide-line-soft border-y-2 border-line">
      {schedules.data?.map((s) => <li key={s.id} className="py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="stencil">TEMP #{s.tempId} · {!s.enabled ? "paused" : !s.scheduleOn ? "schedule off" : s.status === "failed" ? "last run failed" : "scheduled"}</span>
          <div className="flex items-center gap-2">
            <label htmlFor={`agent-${s.id}`} className="sr-only">TEMP #{s.tempId} run interval</label>
            <select id={`agent-${s.id}`} value={s.inherited ? "inherit" : s.intervalMinutes} disabled={busy !== null}
              onChange={(e) => void save(s.id, s.enabled, e.target.value === "inherit" ? null : Number(e.target.value))}
              className="max-w-full border-2 border-line bg-paper px-2 py-2 font-mono text-xs">
              <option value="inherit">Default ({s.intervalMinutes} min)</option>
              {AGENT_INTERVALS.map((m) => <option key={m} value={m}>Every {m} min</option>)}
            </select>
            <Button variant="outline" size="icon" disabled={busy !== null} className="rounded-none border-2 border-line"
              aria-label={`${s.enabled ? "Pause" : "Resume"} TEMP #${s.tempId} schedule`} title={`${s.enabled ? "Pause" : "Resume"} agent schedule`}
              onClick={() => void save(s.id, !s.enabled, s.inherited ? null : s.intervalMinutes)}>
              {s.enabled ? <Pause /> : <Play />}
            </Button>
          </div>
        </div>
        <p className="mt-2 break-words font-mono text-xs text-ink-muted">Last: {clock(s.lastRunAt)} · Next: {!s.enabled || !s.scheduleOn ? "Off" : s.nextDueAt ? clock(s.nextDueAt) : "Due now"}</p>
        {s.reason && <p className="mt-1 break-words font-mono text-xs">{s.reason}</p>}
      </li>)}
    </ul>
  </div>;
}