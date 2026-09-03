import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { readAccounts, resetPaper } from "@/lib/account.functions";

/**
 * The two purses, side by side and never added together. Reserved is capital
 * withheld against a resting order: it is still yours, and it is not spendable.
 */
export function AccountsPanel() {
  const read = useServerFn(readAccounts);
  const reset = useServerFn(resetPaper);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  const query = useQuery({ queryKey: ["accounts"], queryFn: () => read({ data: undefined }) });
  const rows = query.data ?? [];

  return (
    <section className="border-2 border-line bg-bg-raised p-5">
      <h2 className="stencil text-fg-muted">Trading accounts</h2>
      {query.isLoading ? (
        <p className="mt-3 font-mono text-sm">Reading the journal…</p>
      ) : rows.length === 0 ? (
        <p className="mt-3 font-mono text-sm">No account has been opened yet.</p>
      ) : (
        <div className="mt-3 grid gap-px bg-line sm:grid-cols-2">
          {rows.map((a) => (
            <div key={a.mode} className="bg-bg-raised p-4">
              <p className="stencil text-fg-muted">{a.mode === "paper" ? "Paper" : "Live"}</p>
              <p className="mt-1 font-mono text-2xl font-bold">${a.balanceUsd.toFixed(2)}</p>
              <p className="mt-1 font-mono text-xs text-fg-muted">
                ${a.availableUsd.toFixed(2)} available · ${a.reservedUsd.toFixed(2)} reserved against
                resting orders
              </p>
              <p className="mt-1 font-mono text-xs text-fg-muted">
                Fee charged on every fill: {(a.feeRate * 100).toFixed(2)}%
              </p>
              {a.mode === "paper" && (
                <button
                  type="button"
                  className="mt-3 border-2 border-line px-3 py-2 text-xs uppercase tracking-wide"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await reset({ data: undefined });
                    setBusy(false);
                    await queryClient.invalidateQueries({ queryKey: ["accounts"] });
                  }}
                >
                  {busy ? "Resetting…" : "Reset paper to $10,000"}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <p className="mt-3 text-xs text-fg-muted">
        The live balance is custody, not an allowance. Paper starts at $10,000 and runs out the same
        way live money does — that is the whole point of it.
      </p>
    </section>
  );
}
