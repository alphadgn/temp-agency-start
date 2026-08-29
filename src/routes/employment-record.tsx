import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/employment-record")({
  head: () => ({
    meta: [
      { title: "employment record — TEMP Agency" },
      { name: "description", content: "employment record at TEMP Agency. This page is not built yet." },
      { property: "og:title", content: "employment record — TEMP Agency" },
      { property: "og:description", content: "employment record at TEMP Agency. This page is not built yet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: EmploymentRecordPage,
});

function EmploymentRecordPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-2xl">employment record</h1>
      <p className="stencil mt-3 text-ink-muted">Stub page</p>
    </main>
  );
}
