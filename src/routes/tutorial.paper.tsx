import { createFileRoute } from "@tanstack/react-router";
import { TutorialPage } from "@/components/TutorialPage";
export const Route = createFileRoute("/tutorial/paper")({
  head: () => ({ meta: [{ title: "Paper trading tutorial | TEMP Agency" }, { name: "description", content: "The six paper trading steps for holders with an Analyst agent, account limits and recorded results." }, { property: "og:title", content: "Paper trading tutorial | TEMP Agency" }, { property: "og:description", content: "Read the paper workflow, holder eligibility and account scoring rules." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: () => <TutorialPage mode="paper" />,
});