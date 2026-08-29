import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/floor")({
  head: () => ({
    meta: [
      { title: "floor — TEMP Agency" },
      { name: "description", content: "floor at TEMP Agency. This page is not built yet." },
      { property: "og:title", content: "floor — TEMP Agency" },
      { property: "og:description", content: "floor at TEMP Agency. This page is not built yet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: FloorPage,
});

function FloorPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-2xl">floor</h1>
      <p className="stencil mt-3 text-ink-muted">Stub page</p>
    </main>
  );
}
