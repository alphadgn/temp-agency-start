import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { listProposals } from "@/lib/desk-run.functions";
import {
  reconcileOrders,
  reconcilePositions,
  type OrderReconciliation,
  type PositionReconciliation,
} from "@/lib/reconcile.functions";

/**
 * What the venue actually says. An order sent GTC rests until it fills, and
 * resting is not owning: the two are never shown as the same thing here.
 * When the venue cannot be read the state is left alone and said to be
 * unknown; a fill is never inferred from silence.
 */
export function VenueReconciliation() {
  const runOrders = useServerFn(reconcileOrders);
  const runPositions = useServerFn(reconcilePositions);
  const fetchProposals = useServerFn(listProposals);
  const queryClient = useQueryClient();
  const [orders, setOrders] = useState<OrderReconciliation | null>(null);
  const [positions, setPositions] = useState<PositionReconciliation | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const ranOnLoad = useRef(false);

  const proposals = useQuery({
    queryKey: ["proposals"],
    queryFn: () => fetchProposals(),
    refetchInterval: 60_000,
  });

  const reconcile = useMutation({
    mutationFn: async () => {
      const o = await runOrders();
      const p = await runPositions();
      return { o, p };
    },
    onSuccess: ({ o, p }) => {
      setOrders(o);
      setPositions(p);
      setFailure(null);
      void queryClient.invalidateQueries({ queryKey: ["proposals"] });
      void queryClient.invalidateQueries({ queryKey: ["exposure"] });
      void queryClient.invalidateQueries({ queryKey: ["funds"] });
      void queryClient.invalidateQueries({ queryKey: ["kraken-portfolio"] });
    },
    onError: (e) => setFailure(e instanceof Error ? e.message : "the reconciliation did not run"),
  });

  useEffect(() => {
    if (ranOnLoad.current) return;
    ranOnLoad.current = true;
    reconcile.mutate();
    // Once on load: the page should never open on a stale claim about the venue.
  }, [reconcile]);

  const rows = proposals.data ?? [];
  const resting = rows.filter((r) => r.state === "resting" || r.state === "placed");
  const filled = rows.filter((r) => r.state === "filled");

  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">At the venue</h2>
        <button
          type="button"
          onClick={() => reconcile.mutate()}
          disabled={reconcile.isPending}
          className="border-2 border-line bg-paper px-3 py-1 font-mono text-xs uppercase tracking-widest disabled:opacity-50"
        >
          {reconcile.isPending ? "asking the venue" : "reconcile with the venue"}
        </button>
      </div>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        An order goes in good-til-cancelled, so it can rest at the venue indefinitely. Resting size
        is not a position: it is capital committed to an order nobody has filled. Only shares the
        venue reports as matched are owned, and only those are written to the record.
      </p>

      {failure && (
        <p className="mt-2 font-mono text-xs" style={{ color: "var(--color-tie)" }}>
          {failure}
        </p>
      )}

      <div className="mt-3 grid grid-cols-1 gap-[2px] border-2 border-line bg-line sm:grid-cols-2">
        <div className="bg-paper p-3">
          <h3 className="font-mono text-sm uppercase tracking-widest">Resting, unfilled</h3>
          {resting.length === 0 ? (
            <p className="mt-2 text-sm">Nothing is resting at the venue.</p>
          ) : (
            <ul className="mt-2 font-mono text-xs">
              {resting.map((r) => (
                <li key={r.id} className="border-b-2 border-line-soft py-1 last:border-b-0">
                  {r.question}
                  <span className="block text-ink-muted">
                    BUY {r.outcome.toUpperCase()} {r.shares} @ {r.limitCents}c: committed $
                    {(r.maxLossCents / 100).toFixed(2)}, owned nothing yet
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="bg-paper p-3">
          <h3 className="font-mono text-sm uppercase tracking-widest">Filled, owned</h3>
          {filled.length === 0 ? (
            <p className="mt-2 text-sm">The venue has filled nothing.</p>
          ) : (
            <ul className="mt-2 font-mono text-xs">
              {filled.map((r) => (
                <li key={r.id} className="border-b-2 border-line-soft py-1 last:border-b-0">
                  {r.question}
                  <span className="block text-ink-muted">
                    {r.outcome.toUpperCase()} {r.shares} shares
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {(orders || positions) && (
        <div className="mt-3 border-2 border-line bg-paper p-3 font-mono text-xs">
          {orders && (
            <p>
              Orders checked {orders.checked}: {orders.filled} filled, {orders.resting} resting,{" "}
              {orders.cancelled} cancelled, {orders.unreadable} the venue could not answer for.
            </p>
          )}
          {positions && (
            <p className="mt-1">
              Positions checked {positions.checked}: {positions.settled} settled, {positions.marked}{" "}
              marked to the live mid, {positions.unreadable} left open because the price or the
              resolution could not be read.
            </p>
          )}
          <ul className="mt-1 text-ink-muted">
            {[...(orders?.notes ?? []), ...(positions?.notes ?? [])].map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
