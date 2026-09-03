import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { DecisionPage } from "@/components/DecisionPage";
import { confirmProposal, reviewProposal, type DecisionResult } from "@/lib/approval.functions";

export const Route = createFileRoute("/approve/$token")({
  head: () => ({
    meta: [
      { title: "Approve a proposal — TEMP Agency" },
      { name: "description", content: "Review a trade proposal from your emailed link and confirm it." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Approve a proposal — TEMP Agency" },
      {
        property: "og:description",
        content: "Review a trade proposal from your emailed link and confirm it.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  // A read, not a decision: opening this page changes nothing.
  loader: ({ params }) => reviewProposal({ data: { token: params.token } }),
  errorComponent: () => (
    <main className="min-h-screen bg-bg px-4 py-16">
      <div className="mx-auto max-w-xl border-2 border-line bg-bg-raised p-6">
        <h1 className="font-display text-2xl font-black uppercase">This link could not be read</h1>
        <p className="mt-3 text-sm">Nothing was changed.</p>
      </div>
    </main>
  ),
  notFoundComponent: () => (
    <main className="min-h-screen bg-bg px-4 py-16">
      <div className="mx-auto max-w-xl border-2 border-line bg-bg-raised p-6">
        <h1 className="font-display text-2xl font-black uppercase">Not found</h1>
      </div>
    </main>
  ),
  component: ApproveRoute,
});

function ApproveRoute() {
  const review = Route.useLoaderData();
  const { token } = Route.useParams();
  const confirm = useServerFn(confirmProposal);
  const [outcome, setOutcome] = useState<DecisionResult | null>(null);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const result = outcome ?? review;
  const showConfirm = outcome === null && review.confirmable;

  return (
    <DecisionPage result={result}>
      {showConfirm ? (
        <div className="mt-6 border-t-2 border-line pt-4">
          <button
            type="button"
            disabled={working}
            onClick={async () => {
              setWorking(true);
              setFailure(null);
              try {
                setOutcome(await confirm({ data: { token } }));
              } catch {
                setFailure("The confirmation did not complete. Nothing was placed. Reload and try again.");
              } finally {
                setWorking(false);
              }
            }}
            className="w-full border-2 border-line bg-lime px-4 py-3 font-display text-sm font-black uppercase tracking-tight text-fg disabled:opacity-60"
          >
            {working ? "Placing…" : "Confirm and place this order"}
          </button>
          {failure ? <p className="mt-3 text-xs text-tie">{failure}</p> : null}
          <p className="mt-3 text-xs text-fg-muted">
            This second click exists because mail gateways and link scanners fetch every URL in a
            message before you see it. If opening the link were enough, a scanner would trade on your
            behalf. Nothing has been placed until you press this.
          </p>
        </div>
      ) : null}
    </DecisionPage>
  );
}
