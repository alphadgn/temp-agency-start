import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/risk")({
  head: () => ({
    meta: [
      { title: "risk — TEMP Agency" },
      { name: "description", content: "risk at TEMP Agency. This page is not built yet." },
      { property: "og:title", content: "risk — TEMP Agency" },
      { property: "og:description", content: "risk at TEMP Agency. This page is not built yet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: RiskPage,
});

function RiskPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-2xl">risk</h1>
      <p className="stencil mt-3 text-ink-muted">Stub page</p>
    </main>
  );
}
