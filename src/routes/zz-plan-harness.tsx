import { createFileRoute } from "@tanstack/react-router";
import { PlanVsResultView } from "@/components/PlanVsResultTable";
import rows from "/tmp/browser/plan/rows.json";
export const Route = createFileRoute("/zz-plan-harness")({ component: () => <main className="p-3"><PlanVsResultView rows={rows as never} loading={false} error={null} /></main> });
