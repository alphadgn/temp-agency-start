import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/collection")({
  head: () => ({
    meta: [
      { title: "collection — TEMP Agency" },
      { name: "description", content: "collection at TEMP Agency. This page is not built yet." },
      { property: "og:title", content: "collection — TEMP Agency" },
      { property: "og:description", content: "collection at TEMP Agency. This page is not built yet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CollectionPage,
});

function CollectionPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-2xl">collection</h1>
      <p className="stencil mt-3 text-ink-muted">Stub page</p>
    </main>
  );
}
