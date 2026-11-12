import { createFileRoute } from "@tanstack/react-router";
import { AccountBoards } from "@/components/AccountBoards";
export const Route = createFileRoute("/boards")({
  head: () => ({ meta: [{ title: "Account leaderboards | TEMP Agency" }, { name: "description", content: "Weekly paper and calendar-month live account standings, with all-time account points." }, { property: "og:title", content: "Account leaderboards | TEMP Agency" }, { property: "og:description", content: "Public account standings with paper and live scoring kept separate." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: () => <main className="mx-auto max-w-4xl px-4 py-6"><h1 className="text-2xl">Account leaderboards</h1><AccountBoards /></main>,
});