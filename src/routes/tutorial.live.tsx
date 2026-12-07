import { createFileRoute } from "@tanstack/react-router";
import { TutorialPage } from "@/components/TutorialPage";
export const Route = createFileRoute("/tutorial/live")({
  head: () => ({ meta: [{ title: "Live trading tutorial | TEMP Agency" }, { name: "description", content: "Read the live unlock, current Analyst agent, approval and safety requirements. Live trading is active under the go-live gates." }, { property: "og:title", content: "Live trading tutorial | TEMP Agency" }, { property: "og:description", content: "Six steps covering eligibility, balances, approval and the kill switch." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }),
  component: () => <TutorialPage mode="live" />,
});