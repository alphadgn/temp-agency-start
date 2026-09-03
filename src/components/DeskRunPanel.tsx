import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { runDesk, type DeskRunOutcome } from "@/lib/desk-run.functions";

/**
 * The only trigger for a desk run is this button. Nothing here is scheduled:
 * the desk does not start proposing against real money on its own.
 */
export function DeskRunPanel() {
  const run = useServerFn(runDesk);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DeskRunOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function press() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await run({ data: {} }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The desk run failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 border-2 border-line bg-bg-raised p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h2 className="text-xl">Run the desk now</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Reads the board, filters it through every armed strategy, and puts each candidate
            through the Risk Supervisor. Anything that clears becomes a proposal emailed to you for
            approval. Nothing is ordered without that approval, and nothing runs on a schedule.
          </p>
        </div>
        <button
          type="button"
          onClick={press}
          disabled={busy}
          className="border-2 border-line bg-lime px-4 py-2 font-mono text-sm font-bold uppercase tracking-wide disabled:opacity-50"
        >
          {busy ? "Working" : "Run the desk now"}
        </button>
      </div>

      {error ? (
        <p className="mt-3 border-2 border-line bg-bg-sunk p-3 font-mono text-xs" style={{ color: "var(--color-tie)" }}>
          {error}
        </p>
      ) : null}

      {result ? (
        <div className="mt-3 border-t-2 border-line pt-3 font-mono text-xs">
          <p>
            {result.proposed} proposed · {result.refused} refused · {result.stoodAside} stood aside ·{" "}
            {result.capRefused} cap refused · {result.suppressed} duplicate suppressed ·{" "}
            {result.tooSmall} below the venue minimum ·{" "}
            {result.concentrationSkipped} skipped as the same bet in a bucket already taken
          </p>
          <p className="mt-1 text-ink-muted">Book size used: {result.bookSizeSource}.</p>
          {result.notes.map((n) => (
            <p key={n} className="mt-1 text-ink-muted">
              {n}
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}
