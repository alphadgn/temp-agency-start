import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/help-desk")({
  server: { handlers: { POST: async ({ request }) => {
    const { handleHelpDesk } = await import("@/lib/help-desk.server");
    return handleHelpDesk(request);
  } } },
});
