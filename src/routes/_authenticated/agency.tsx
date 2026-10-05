import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { DESK_TITLE, RANK_TITLE } from "@/domain/events";
import { foldCareer } from "@/domain/career";
import { foldFinancial } from "@/domain/financial";
import { foldRoster } from "@/domain/roster";
import { JOBS } from "@/domain/jobs";
import { padTokenId } from "@/domain/token";
import { IntelBoardPanel } from "@/components/IntelBoard";
import { AutomationPanel } from "@/components/AutomationPanel";

import {
  AUTONOMOUS_CONFIRMATION,
  AUTO_COUNTERSIGN_TEXT,
  IDLE_TEXT,
  INFO_POLICY_TEXT,
  PLAN_MODE_TEXT,
  PLAN_SESSION_NOTICE,
  ROLE_NOTICE,
  ROLE_TITLE,
  idleReason,
  jobsForAgent,
  type AgentRole,
  type InfoPolicy,
  type PlanMode,
} from "@/domain/plan";
import { useLedger } from "@/lib/ledger";
import { useRosterPlan } from "@/lib/plan";
import { useReferenceNow } from "@/lib/now";
import { cn } from "@/lib/utils";
import { SectionTabs } from "@/components/SectionTabs";

export const Route = createFileRoute("/_authenticated/agency")({
  head: () => ({
    meta: [
      { title: "Agency Settings: TEMP Agency" },
      {
        name: "description",
        content:
          "How you want the agency run: solo or team, what an agent does when it needs information, and who signs orders and promotions.",
      },
      { property: "og:title", content: "Agency Settings: how the roster is run" },
      {
        property: "og:description",
        content:
          "Solo works the ladder in order; team gives each agent a role. A solo agent never leaves a live position open to go and research.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AgencyPage,
});

const ROLES: readonly AgentRole[] = ["auto", "research", "research_ii", "copilot", "floor", "training"];

function AgencyPage() {
  const { events } = useLedger();
  const { plan, status, setMode, setInfoPolicy, setRole, setAutoCountersign, changeAuthority } =
    useRosterPlan();
  const { now } = useReferenceNow();
  const [confirming, setConfirming] = useState(false);

  const agents = useMemo(
    () =>
      foldRoster(events).map((entry) => {
        const career = foldCareer(entry.tempId, events);
        const book = foldFinancial(entry.tempId, events);
        const openPositions = book.positions.filter((p) => !p.settled).length;
        const onAssignment = events.some(
          (e) => e.tempId === entry.tempId && e.type === "assignment_given",
        );
        const agent = { tempId: entry.tempId, rank: career.rank, onAssignment, openPositions };
        return {
          entry,
          career,
          openPositions,
          onAssignment,
          reason: idleReason(plan, agent, JOBS),
          jobCount: jobsForAgent(plan, agent, JOBS).length,
        };
      }),
    [events, plan],
  );

  const solo = plan.mode === "solo";

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">Agency Settings</h1>
      <p className="mt-2 max-w-3xl text-sm">
        Everything else in this product decides one agent's next move. This decides the shape of the
        whole roster: how the work is divided, what an agent does when it needs information it does
        not have, and who signs.
      </p>
      <p className="mt-2 max-w-3xl font-mono text-xs text-ink-faint">{PLAN_SESSION_NOTICE}</p>
      <p className="mt-1 font-mono text-xs" role="status" aria-live="polite">
        {status === "loading" ? "Loading your saved settings." : status === "saving" ? "Saving." : status === "saved" ? "Saved" : status === "error" ? "Couldn't save. Your last saved choice is shown." : ""}
      </p>

      <AutomationPanel />

      <section className="mt-8">
        <h2 className="text-xl">How the roster is run</h2>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          {(["solo", "team"] as const).map((m: PlanMode) => (
            <div
              key={m}
              className={cn("panel p-4", plan.mode === m && "outline outline-2 outline-lime")}
            >
              <div className="flex items-baseline justify-between">
                <h3 className="text-base">{m === "solo" ? "Solo" : "Team"}</h3>
                <span className="stencil text-ink-muted">
                  {plan.mode === m ? "selected" : "not selected"}
                </span>
              </div>
              <p className="mt-2 text-sm">{PLAN_MODE_TEXT[m]}</p>
              <button
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={plan.mode === m}
                className={cn(
                  "stencil mt-3 border-2 border-line px-3 py-2",
                  plan.mode === m ? "bg-lime text-ink" : "bg-paper",
                )}
              >
                {plan.mode === m ? "Running this way" : `Run it ${m}`}
              </button>
            </div>
          ))}
        </div>

        <div className="panel mt-4 p-4">
          <h3 className="text-base">When a solo agent needs information</h3>
          <p className="mt-2 max-w-3xl text-sm">
            A solo agent holds one assignment, so the research that would tell it what to do is work
            only it can go and do: and doing it means not trading.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {(["ask", "auto"] as const).map((policy: InfoPolicy) => (
              <button
                key={policy}
                type="button"
                onClick={() => setInfoPolicy(policy)}
                aria-pressed={plan.infoPolicy === policy}
                disabled={!solo}
                className={cn(
                  "border-2 border-line p-3 text-left",
                  plan.infoPolicy === policy && solo ? "bg-lime/20" : "bg-paper",
                  !solo && "opacity-60",
                )}
              >
                <span className="stencil">
                  {policy} {plan.infoPolicy === policy ? "· chosen" : ""}
                </span>
                <span className="mt-2 block text-sm">{INFO_POLICY_TEXT[policy]}</span>
              </button>
            ))}
          </div>
          <p className="mt-3 max-w-3xl border-2 border-line bg-sunk p-3 font-mono text-xs">
            The rule that is not negotiable: a solo agent never leaves a live position open to go
            and do research. It watches the trade, exits it, and only then goes looking. This is
            enforced by <span className="font-bold">‘mayLeaveDeskForResearch’</span> in the plan
            module, not by a branch in this page.
          </p>
          {!solo && (
            <p className="mt-2 font-mono text-xs text-ink-muted">
              The info policy is only consulted in solo mode. In team mode a researcher covers the
              question and the trader never leaves the desk.
            </p>
          )}
        </div>
      </section>

      <section className="mt-10">
        <h2 className="text-xl">Roles</h2>
        <p className="mt-1 max-w-3xl text-sm text-ink-muted">{ROLE_NOTICE}</p>
        {solo && (
          <p className="mt-2 max-w-3xl font-mono text-xs text-ink-muted">
            Roles are switched off because the roster is running solo: one agent does the lot, in
            order, so there is nothing to divide. Switch to team above to assign them.
          </p>
        )}
        <div className="mt-3 overflow-x-auto border-2 border-line">
          <table className="w-full min-w-[46rem] border-collapse bg-paper text-left">
            <thead>
              <tr className="border-b-2 border-line">
                {["TEMP", "Rank", "Desk", "Open positions", "Role", "Jobs it would see"].map(
                  (h) => (
                    <th key={h} scope="col" className="stencil px-3 py-2 text-ink-muted">
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {agents.map((a) => (
                <tr key={a.entry.tempId} className="border-b-2 border-line-soft">
                  <td className="px-3 py-2">
                    <Link
                      to="/temps/$id"
                      params={{ id: String(a.entry.tempId) }}
                      className="font-mono text-sm underline"
                    >
                      {padTokenId(a.entry.tempId)}
                    </Link>
                    <div className="text-xs text-ink-muted">{a.entry.name}</div>
                  </td>
                  <td className="px-3 py-2 font-mono text-sm">{RANK_TITLE[a.career.rank]}</td>
                  <td className="px-3 py-2 font-mono text-sm">
                    {a.career.currentDesk ? DESK_TITLE[a.career.currentDesk] : "unassigned"}
                  </td>
                  <td className="px-3 py-2 font-mono text-sm tabular-nums">{a.openPositions}</td>
                  <td className="px-3 py-2">
                    <label className="sr-only" htmlFor={`role-${a.entry.tempId}`}>
                      Role for TEMP {padTokenId(a.entry.tempId)}
                    </label>
                    <select
                      id={`role-${a.entry.tempId}`}
                      disabled={solo}
                      value={plan.roles[a.entry.tempId] ?? "auto"}
                      onChange={(e) => setRole(a.entry.tempId, e.target.value as AgentRole)}
                      className="border-2 border-line bg-paper px-2 py-1 font-mono text-xs disabled:opacity-60"
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_TITLE[r]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2 font-mono text-sm tabular-nums">{a.jobCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-10">
        <h2 className="text-xl">Who signs</h2>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div className="panel p-4">
            <h3 className="text-base">Orders</h3>
            <p className="mt-2 font-mono text-xs">
              Current: {plan.tradeAuthority === "countersign" ? "countersign" : "autonomous"}
              {plan.authorityAgreedAt !== null && " · agreed"}
            </p>
            <p className="mt-2 text-sm">
              Countersign is the Copilot Desk as written: the agent proposes, you dispose, and
              nothing reaches the venue without your signature. It is the default because the other
              setting moves money without a person present, and a default is not a decision.
            </p>
            {plan.tradeAuthority === "autonomous" ? (
              <button
                type="button"
                onClick={() => changeAuthority("countersign", null)}
                className="stencil mt-3 border-2 border-line bg-paper px-3 py-2"
              >
                Revoke Auto Signature
              </button>
            ) : confirming ? (
              <div className="mt-3 border-2 border-tie p-3">
                <p className="font-mono text-xs text-tie">{AUTONOMOUS_CONFIRMATION}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      changeAuthority("autonomous", {
                        confirmed: true,
                        atMs: now ?? Date.now(),
                      });
                      setConfirming(false);
                    }}
                    className="stencil border-2 border-line bg-lime px-3 py-2"
                  >
                    I understand: give the signature in advance
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirming(false)}
                    className="stencil border-2 border-line bg-paper px-3 py-2"
                  >
                    Keep countersigning
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="stencil mt-3 border-2 border-line bg-paper px-3 py-2"
              >
                Set orders to autonomous
              </button>
            )}
          </div>

          <div className="panel p-4">
            <h3 className="text-base">Promotions</h3>
            <p className="mt-2 font-mono text-xs">
              Current: {plan.autoCountersign ? "advance on evidence" : "you sign each promotion"}
            </p>
            <p className="mt-2 text-sm">{AUTO_COUNTERSIGN_TEXT}</p>
            <button
              type="button"
              onClick={() => setAutoCountersign(!plan.autoCountersign)}
              aria-pressed={plan.autoCountersign}
              className={cn(
                "stencil mt-3 border-2 border-line px-3 py-2",
                plan.autoCountersign ? "bg-lime text-ink" : "bg-paper",
              )}
            >
              {plan.autoCountersign ? "Turn it off" : "Let earned ranks be taken"}
            </button>
            <p className="mt-2 font-mono text-[11px] text-ink-faint">
              Kept separate from order authority on purpose: you can let your agents take the ranks
              they have earned and still want to see every order first.
            </p>
          </div>
        </div>
      </section>

      <IntelBoardPanel className="mt-10" events={events} nowMs={now ?? 0} />

      <section className="mt-10">

        <h2 className="text-xl">On assignment, and idle</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {agents.map((a) => (
            <div key={a.entry.tempId} className="panel p-4">
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-sm">{padTokenId(a.entry.tempId)}</span>
                <span
                  className={cn(
                    "stencil",
                    a.reason.kind === "on_assignment" ? "text-on" : "text-ink-muted",
                  )}
                >
                  {a.reason.kind === "on_assignment" ? "working" : "not working"}
                </span>
              </div>
              <p className="mt-2 text-sm">{IDLE_TEXT[a.reason.kind]}</p>
              {a.reason.kind === "holding_position" && (
                <p className="mt-1 font-mono text-[11px] text-ink-faint">
                  {a.reason.openPositions} open position(s). No mode lets it walk away from live
                  money to go and read.
                </p>
              )}
              {a.reason.kind === "no_job_at_rank" && (
                <p className="mt-1 font-mono text-[11px] text-ink-faint">
                  {RANK_TITLE[a.reason.rank]}: it goes back to working the ladder.
                </p>
              )}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
