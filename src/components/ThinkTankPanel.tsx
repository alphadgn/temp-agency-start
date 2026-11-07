import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { usePerpsLocation } from "@/components/PerpsLocationNotice";
import {
  PERPS_FUNDING_SUGGESTION,
  THINK_TANK_NAME,
  applySuggestionDecision,
  clampLeverage,
  resumeEntries,
  stopEntries,
  type DecisionOutcome,
  type OpsState,
  type StoredConsent,
  type Suggestion,
} from "@/domain/think-tank";
import { getTradingControl } from "@/lib/trading.functions";

const STORE = "ta-think-tank";

interface Saved {
  readonly hidden: readonly string[];
  readonly ops: OpsState;
  readonly last: string | null;
}

const EMPTY: Saved = { hidden: [], ops: { leverage: 1, stopped: false, mode: "idle" }, last: null };

function loadSaved(): Saved {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<Saved>;
    return {
      hidden: Array.isArray(parsed.hidden)
        ? parsed.hidden.filter((id) => typeof id === "string")
        : [],
      ops:
        parsed.ops && typeof parsed.ops === "object" ? { ...EMPTY.ops, ...parsed.ops } : EMPTY.ops,
      last: typeof parsed.last === "string" ? parsed.last : null,
    };
  } catch {
    return EMPTY;
  }
}

/**
 * Suggestions from The Think Tank. Decisions update this browser immediately.
 * They are not written to the account, the desk or the scheduler, and Go live
 * does not place an order or turn live trading on.
 */
export function ThinkTankPanel({
  consent: consentProp,
  killSwitch: killProp,
  locationBlocked: locationProp,
  suggestion = PERPS_FUNDING_SUGGESTION,
}: {
  consent?: StoredConsent;
  killSwitch?: boolean;
  locationBlocked?: boolean;
  suggestion?: Suggestion;
}) {
  const read = useServerFn(getTradingControl);
  const control = useQuery({
    queryKey: ["trading-control"],
    queryFn: () => read(),
    enabled: consentProp === undefined,
    retry: false,
  });
  const location = usePerpsLocation();
  const consent: StoredConsent = consentProp ?? (control.data?.automatic ? "autonomous" : "none");
  const killSwitch = killProp ?? control.data?.state === "stopped";
  const locationBlocked =
    locationProp ?? (suggestion.leverageCeiling > 1 && location.access.blocked);
  const [saved, setSaved] = useState<Saved>(EMPTY);
  const [leverageText, setLeverageText] = useState("1");
  const [outcome, setOutcome] = useState<DecisionOutcome | null>(null);

  useEffect(() => {
    const loaded = loadSaved();
    setSaved(loaded);
    setLeverageText(String(loaded.ops.leverage));
  }, []);

  const persist = (next: Saved) => {
    setSaved(next);
    try {
      localStorage.setItem(STORE, JSON.stringify(next));
    } catch {
      /* private mode */
    }
  };

  const hidden = saved.hidden.includes(suggestion.id);
  const decide = (decision: "paper" | "go_live" | "reject") => {
    const leverage =
      decision === "go_live"
        ? clampLeverage(Number(leverageText), suggestion.leverageCeiling)
        : saved.ops.leverage;
    const result = applySuggestionDecision({
      decision,
      consent,
      leverage: decision === "go_live" ? leverage : null,
      leverageCeiling: suggestion.leverageCeiling,
      killSwitch,
      locationBlocked,
    });
    setOutcome(result);
    if (!result.applied) return;
    persist({
      hidden: [...saved.hidden, suggestion.id],
      last: result.detail,
      ops: {
        leverage: result.mode === "live_intent" ? result.leverage : saved.ops.leverage,
        stopped: saved.ops.stopped,
        mode:
          result.mode === "rejected"
            ? "idle"
            : result.mode === "live_intent"
              ? "live_intent"
              : "paper",
      },
    });
  };

  return (
    <section
      id="think-tank"
      className="mt-8 border-2 border-line bg-paper p-4"
      aria-labelledby="think-tank-heading"
    >
      <h2 id="think-tank-heading" className="text-xl">
        {THINK_TANK_NAME}
      </h2>
      <p className="mt-1 max-w-3xl text-sm">
        Research setups are listed here. The review is a fixed checklist: fact-check, then correct,
        complete, useful, and profitable against cash and buy-and-hold after fees and funding, with
        a walk-forward and a deflated Sharpe. It tries at most three times a day. No language model
        is called. Nothing here submits an order.
      </p>
      <p className="mt-2 font-mono text-[11px] text-ink-muted">
        Decisions on this page are saved in this browser only. They are not sent to your account,
        the desk or the scheduler. An account that is already live is not switched to paper.
        {consent === "autonomous"
          ? " Stored authorization: autonomous."
          : " Stored authorization: none. Go live stays gated."}
        {killSwitch ? " Kill switch: stop." : " Kill switch: off."}
      </p>

      {hidden ? (
        <p className="mt-3 text-sm">{saved.last ?? "Decided. Removed from the undecided list."}</p>
      ) : (
        <article className="mt-3 border-2 border-line p-3">
          <h3 className="text-base">{suggestion.title}</h3>
          <p className="mt-1 text-sm">{suggestion.body}</p>
          <p className="mt-1 font-mono text-[11px] text-ink-muted">
            Evidence: {suggestion.evidence}. Risk {suggestion.riskPct}% . Not an automatic promotion
            to live.
          </p>
          <label className="mt-3 grid max-w-[10rem] gap-1 text-sm">
            <span className="stencil text-[10px]">Leverage (1–{suggestion.leverageCeiling})</span>
            <input
              aria-label="Leverage"
              inputMode="decimal"
              className="min-h-11 border-2 border-line bg-paper px-2 font-mono text-sm"
              value={leverageText}
              onChange={(e) => setLeverageText(e.target.value)}
            />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="min-h-11 border-2 border-line bg-paper px-3 text-sm"
              onClick={() => decide("paper")}
            >
              Trade paper
            </button>
            <button
              type="button"
              className="min-h-11 border-2 border-line bg-paper px-3 text-sm"
              onClick={() => decide("go_live")}
            >
              Go live
            </button>
            <button
              type="button"
              className="min-h-11 border-2 border-line bg-paper px-3 text-sm"
              onClick={() => decide("reject")}
            >
              Reject
            </button>
          </div>
          {outcome && <p className="mt-2 text-sm">{outcome.detail}</p>}
        </article>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs">
          {saved.ops.stopped ? "Entries stopped" : "Entries open"} · {saved.ops.mode} ·{" "}
          {saved.ops.leverage}x
        </span>
        <button
          type="button"
          className="min-h-11 border-2 border-line bg-sunk px-3 text-sm"
          onClick={() =>
            persist({
              ...saved,
              ops: stopEntries(saved.ops),
              last: "Stop: new entries for this suggestion are blocked in this browser. Open positions are not closed from here.",
            })
          }
        >
          Stop
        </button>
        <button
          type="button"
          className="min-h-11 border-2 border-line bg-paper px-3 text-sm"
          onClick={() =>
            persist({
              ...saved,
              ops: resumeEntries(saved.ops),
              last: "Resume: new entries are allowed again in this browser. The previous mode is unchanged.",
            })
          }
        >
          Resume
        </button>
      </div>
      {saved.last && hidden && <p className="mt-2 text-sm">{saved.last}</p>}
    </section>
  );
}
