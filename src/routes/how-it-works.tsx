import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/how-it-works")({
  head: () => ({
    meta: [
      { title: "how it works — TEMP Agency" },
      { name: "description", content: "how it works at TEMP Agency. This page is not built yet." },
      { property: "og:title", content: "how it works — TEMP Agency" },
      { property: "og:description", content: "how it works at TEMP Agency. This page is not built yet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: HowItWorksPage,
});

function HowItWorksPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-2xl">how it works</h1>
      <p className="stencil mt-3 text-ink-muted">Stub page</p>
    </main>
  );
}
