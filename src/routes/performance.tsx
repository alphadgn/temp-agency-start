import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/performance")({
  head: () => ({
    meta: [
      { title: "performance — TEMP Agency" },
      { name: "description", content: "performance at TEMP Agency. This page is not built yet." },
      { property: "og:title", content: "performance — TEMP Agency" },
      { property: "og:description", content: "performance at TEMP Agency. This page is not built yet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PerformancePage,
});

function PerformancePage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-2xl">performance</h1>
      <p className="stencil mt-3 text-ink-muted">Stub page</p>
    </main>
  );
}
