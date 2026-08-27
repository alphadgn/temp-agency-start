import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "the tempAgency" },
      { name: "description", content: "the tempAgency — a blank workspace ready to be built." },
      { property: "og:title", content: "the tempAgency" },
      {
        property: "og:description",
        content: "the tempAgency — a blank workspace ready to be built.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6">
      <h1 className="text-2xl font-medium tracking-tight text-foreground">the tempAgency</h1>
    </main>
  );
}
