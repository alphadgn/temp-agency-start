import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/profile")({
  head: () => ({
    meta: [
      { title: "profile — TEMP Agency" },
      { name: "description", content: "profile at TEMP Agency. This page is not built yet." },
      { property: "og:title", content: "profile — TEMP Agency" },
      { property: "og:description", content: "profile at TEMP Agency. This page is not built yet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ProfilePage,
});

function ProfilePage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-2xl">profile</h1>
      <p className="stencil mt-3 text-ink-muted">Stub page</p>
    </main>
  );
}
