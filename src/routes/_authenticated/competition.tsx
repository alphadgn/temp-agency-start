import { createFileRoute } from "@tanstack/react-router";
import { AccountBoards } from "@/components/AccountBoards";
import { SectionTabs } from "@/components/SectionTabs";
export const Route = createFileRoute("/_authenticated/competition")({
 head: () => ({ meta: [{ title: "Competition account standings | TEMP Agency" }, { name: "description", content: "Weekly paper and monthly live account points, independent of agent training ranks." }, { property: "og:title", content: "Competition account standings | TEMP Agency" }, { property: "og:description", content: "Account scoring and all-time totals with paper and live kept separate." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
 component: () => <main className="mx-auto max-w-5xl px-4 py-6"><SectionTabs section="jobs" /><h1 className="text-2xl">The Competition</h1><AccountBoards /></main>,
});
