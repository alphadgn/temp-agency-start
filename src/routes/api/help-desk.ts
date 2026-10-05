import { createFileRoute } from "@tanstack/react-router";
import { handleHelpDesk } from "@/lib/help-desk.server";

export const Route = createFileRoute("/api/help-desk")({
  server: { handlers: { POST: ({ request }) => handleHelpDesk(request) } },
});
