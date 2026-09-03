import { Link } from "@tanstack/react-router";
import type { DecisionResult } from "@/lib/approval.functions";

/** The plain page an approve or reject link lands on. No JavaScript required. */
export function DecisionPage({
  result,
  children,
}: {
  result: DecisionResult;
  children?: React.ReactNode;
}) {
  const good =
    result.state === "approved" || result.state === "rejected" || result.state === "placed";
  return (
    <main className="min-h-screen bg-bg px-4 py-16">
      <div className="mx-auto max-w-xl border-2 border-line bg-bg-raised p-6">
        <p className="stencil text-fg-muted">TEMP Agency — decision</p>
        <h1
          className="mt-2 font-display text-2xl font-black uppercase tracking-tight"
          style={{ color: good ? undefined : "var(--color-tie)" }}
        >
          {result.headline}
        </h1>
        <p className="mt-3 text-sm text-fg">{result.detail}</p>

        {result.question ? (
          <dl className="mt-6 border-t-2 border-line pt-4 font-mono text-xs">
            <div className="flex justify-between gap-4 py-1">
              <dt className="text-fg-muted">Market</dt>
              <dd className="text-right">{result.question}</dd>
            </div>
            <div className="flex justify-between gap-4 py-1">
              <dt className="text-fg-muted">Order</dt>
              <dd>
                BUY {result.outcome?.toUpperCase()} {result.shares} @ {result.limitCents}c
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-1">
              <dt className="text-fg-muted">Most it can lose</dt>
              <dd>
                {result.maxLossCents === null
                  ? "unpriced"
                  : `$${(result.maxLossCents / 100).toFixed(2)}`}
              </dd>
            </div>
            {result.liveCents !== null ? (
              <div className="flex justify-between gap-4 py-1">
                <dt className="text-fg-muted">Venue now</dt>
                <dd>{result.liveCents.toFixed(1)}c</dd>
              </div>
            ) : null}
          </dl>
        ) : null}

        {children}

        <p className="mt-6 border-t-2 border-line pt-4 text-xs text-fg-muted">
          This page is reached with a single-use link. You can close it.{" "}
          <Link to="/" className="underline">
            TEMP Agency
          </Link>
        </p>
      </div>
    </main>
  );
}
