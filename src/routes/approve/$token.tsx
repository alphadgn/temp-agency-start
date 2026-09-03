import { createFileRoute } from "@tanstack/react-router";
import { DecisionPage } from "@/components/DecisionPage";
import { decideProposal } from "@/lib/approval.functions";

export const Route = createFileRoute("/approve/$token")({
  head: () => ({
    meta: [
      { title: "Approve a proposal — TEMP Agency" },
      { name: "description", content: "The result of approving a trade proposal from your emailed link." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "Approve a proposal — TEMP Agency" },
      { property: "og:description", content: "The result of approving a trade proposal from your emailed link." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ params }) => decideProposal({ data: { token: params.token, action: "approve" } }),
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
  component: () => <DecisionPage result={Route.useLoaderData()} />,
});
