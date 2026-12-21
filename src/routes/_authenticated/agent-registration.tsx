import { createFileRoute } from "@tanstack/react-router";

import { AgentRegistrationScreen } from "@/components/AgentRegistrationScreen";
import { SectionTabs } from "@/components/SectionTabs";

export const Route = createFileRoute("/_authenticated/agent-registration")({
  head: () => ({
    meta: [
      { title: "Agent Registration: TEMP Agency" },
      {
        name: "description",
        content:
          "Register an on-chain agent identity for a TEMP you hold on Robinhood Chain, set it up and activate it. Your TEMP is never moved or changed.",
      },
      { property: "og:title", content: "Agent Registration: one agent per TEMP" },
      {
        property: "og:description",
        content: "Register, set up and activate the agent for each TEMP you hold. Registration grants no trading authority.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AgentRegistrationPage,
});

function AgentRegistrationPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <AgentRegistrationScreen />
    </main>
  );
}
