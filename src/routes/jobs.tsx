import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/jobs")({
  head: () => ({
    meta: [
      { title: "jobs — TEMP Agency" },
      { name: "description", content: "jobs at TEMP Agency. This page is not built yet." },
      { property: "og:title", content: "jobs — TEMP Agency" },
      { property: "og:description", content: "jobs at TEMP Agency. This page is not built yet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: JobsPage,
});

function JobsPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-2xl">jobs</h1>
      <p className="stencil mt-3 text-ink-muted">Stub page</p>
    </main>
  );
}
