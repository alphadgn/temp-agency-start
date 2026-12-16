import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { GPT_MODEL_ENV } from "@/domain/ai-model";
import { checkAiModelNow, readAiModelStatus } from "@/lib/ai-model.functions";

/** Admin console: the GPT model the Help Desk and risk review call, and what the daily catalogue check found. */
export function AiModelPanel() {
  const read = useServerFn(readAiModelStatus);
  const check = useServerFn(checkAiModelNow);
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["admin-ai-model"], queryFn: () => read() });
  const run = useMutation({
    mutationFn: () => check(),
    onSuccess: (r) => qc.setQueryData(["admin-ai-model"], r.status),
  });
  const s = status.data;
  const newer =
    s?.last && !s.last.error && s.last.latestModel && s.last.latestModel !== s.configured
      ? s.last.latestModel
      : null;

  return (
    <section id="ai-model" className="mt-4 border-2 border-line bg-paper p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h2 className="stencil text-xs">AI model</h2>
          <p className="mt-1 text-xs text-ink-muted">
            Used by the Help Desk and the risk review. The catalogue is checked once a day.
          </p>
        </div>
        <button
          type="button"
          onClick={() => run.mutate()}
          disabled={run.isPending}
          className="stencil min-h-11 shrink-0 border-2 border-line bg-paper px-3 py-2 text-xs disabled:opacity-60"
        >
          {run.isPending ? "Checking" : "Check now"}
        </button>
      </div>
      {status.isLoading && (
        <p className="mt-2 font-mono text-xs text-ink-muted">Reading the model status.</p>
      )}
      {status.error && (
        <p role="alert" className="mt-2 font-mono text-xs text-tie">
          The model status could not be read.
        </p>
      )}
      {s && (
        <dl className="mt-2 grid gap-x-6 gap-y-1 font-mono text-xs sm:grid-cols-2">
          <div>
            <dt className="inline text-ink-muted">In use: </dt>
            <dd className="inline break-all">{s.active}</dd>
          </div>
          <div>
            <dt className="inline text-ink-muted">Set to: </dt>
            <dd className="inline break-all">
              {s.configured}
              {s.overridden ? ` (from ${GPT_MODEL_ENV})` : " (app default)"}
            </dd>
          </div>
          <div>
            <dt className="inline text-ink-muted">Newest in the catalogue: </dt>
            <dd className="inline break-all">
              {s.last && !s.last.error ? (s.last.latestModel ?? "none found") : "not checked"}
            </dd>
          </div>
          <div>
            <dt className="inline text-ink-muted">Last check: </dt>
            <dd className="inline">
              {s.last
                ? `${new Date(s.last.checkedAt).toISOString().slice(0, 16).replace("T", " ")} UTC`
                : "never"}
            </dd>
          </div>
        </dl>
      )}
      {s && s.active !== s.configured && (
        <p role="alert" className="mt-2 font-mono text-xs text-tie">
          {s.configured} is not served by the catalogue, so {s.active} is used instead.
        </p>
      )}
      {newer && (
        <p className="mt-2 border-2 border-line bg-amber p-2 font-mono text-xs text-ink">
          {newer} is available. To switch without a code change, save the secret {GPT_MODEL_ENV}{" "}
          with that value, then publish.
        </p>
      )}
      {s?.last?.error && (
        <p role="alert" className="mt-2 font-mono text-xs text-tie">
          Last check failed: {s.last.error}
        </p>
      )}
      {run.data && !run.data.ok && (
        <p role="alert" className="mt-2 font-mono text-xs text-tie">
          Check failed: {run.data.error}
        </p>
      )}
      {run.error && (
        <p role="alert" className="mt-2 font-mono text-xs text-tie">
          The check could not be run.
        </p>
      )}
    </section>
  );
}
