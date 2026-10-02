import { createFileRoute } from "@tanstack/react-router";
import { EmploymentRecordTable } from "@/components/EmploymentRecordTable";
import { foldRoster } from "@/domain/roster";
import { SESSION_NOTICE, useLedger } from "@/lib/ledger";
import { SectionTabs } from "@/components/SectionTabs";

const TITLE = "Employment record: TEMP Agency";
const DESCRIPTION =
  "Every shift, unit of work, decision, stand-aside, sealed assignment and promotion across the roster, on one append-only record.";

export const Route = createFileRoute("/_authenticated/employment-record")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: EmploymentRecordPage,
});

function EmploymentRecordPage() {
  const { events } = useLedger();
  const tempIds = foldRoster(events).map((t) => t.tempId);

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="jobs" />
      <h1 className="text-2xl">Employment record</h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-muted">
        The whole roster, newest last. Every line is an event that was appended when it happened and
        has never been rewritten. Filter it, but nothing is summarised away: each row you see is
        one entry on the record.
      </p>

      <p className="mt-2 font-mono text-xs text-ink-faint">{SESSION_NOTICE}</p>
      <EmploymentRecordTable className="mt-5" events={events} tempIds={tempIds} />
    </main>
  );
}
