import { createFileRoute } from "@tanstack/react-router";
import { TutorialPage } from "@/components/TutorialPage";
import { liveTradingStatusCopy } from "@/domain/live-status-copy";
export const Route = createFileRoute("/tutorial/live")({
  head: () => ({ meta: [{ title: "Live trading tutorial | TEMP Agency" }, { name: "description", content: `Follow six interactive instructions for hiring, registration, owner commissioning, risk limits, live activation and Automatic. ${liveTradingStatusCopy("Live trading remains inactive.")}` }, { property: "og:title", content: "Live trading tutorial | TEMP Agency" }, { property: "og:description", content: "A Back and Next walkthrough for commissioning an agent and meeting autonomous live trading requirements." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: () => <TutorialPage mode="live" />,
});