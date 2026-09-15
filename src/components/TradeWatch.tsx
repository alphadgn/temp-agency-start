import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { ApprovalModal, type PendingProposal } from "@/components/ApprovalModal";
import { listProposals, runDeskIfDue } from "@/lib/desk-run.functions";

/**
 * Once a TEMP is hired and posted, the holder presses nothing. This keeps the
 * desk working while the app is open: the same run the schedule makes, with
 * the same claim on the slot so two tabs never double it: and puts the first
 * proposal waiting on a decision straight in front of them.
 *
 * It can propose. It can never place an order: the only way a fill happens is
 * the holder pressing Trade in this modal, or the emailed link.
 */

const POLL_MS = 60_000;

export function TradeWatch() {
  const tick = useServerFn(runDeskIfDue);
  const proposals = useServerFn(listProposals);
  const queryClient = useQueryClient();

  const [open, setOpen] = useState<PendingProposal | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const running = useRef(false);

  const pending = useQuery({
    queryKey: ["proposals"],
    queryFn: () => proposals(),
    refetchInterval: POLL_MS,
  });

  // Keep the desk working without the holder touching anything.
  useEffect(() => {
    let live = true;
    const run = async () => {
      if (running.current) return;
      running.current = true;
      try {
        const result = await tick();
        if (live && result.ran && result.proposed > 0) {
          await queryClient.invalidateQueries({ queryKey: ["proposals"] });
          void queryClient.invalidateQueries({ queryKey: ["funds"] });
          void queryClient.invalidateQueries({ queryKey: ["kraken-portfolio"] });
        }
      } catch {
        // A failed run is reported on the record and on the desk pages; it must
        // never break the page the holder is reading.
      } finally {
        running.current = false;
      }
    };
    void run();
    const timer = setInterval(() => void run(), POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [tick, queryClient]);

  // The first proposal waiting on a decision comes to the front by itself.
  useEffect(() => {
    if (open) return;
    const waiting = (pending.data ?? []).find(
      (p) => p.state === "pending" && !dismissed.has(p.id),
    );
    if (!waiting) return;
    setOpen({
      id: waiting.id,
      tempId: waiting.tempId,
      question: waiting.question,
      outcome: waiting.outcome,
      limitCents: waiting.limitCents,
      shares: waiting.shares,
      maxLossCents: waiting.maxLossCents,
      modelCents: waiting.modelCents,
      venueCents: waiting.venueCents,
      edgePoints: waiting.edgePoints,
      tokenExpiresAt: waiting.tokenExpiresAt,
    });
  }, [pending.data, open, dismissed]);

  if (!open) return null;

  const close = () => {
    setDismissed((prev) => new Set(prev).add(open.id));
    setOpen(null);
  };

  return (
    <ApprovalModal
      proposal={open}
      heading="Trade found"
      onClose={close}
      onDecided={() => {
        void queryClient.invalidateQueries({ queryKey: ["proposals"] });
        void queryClient.invalidateQueries({ queryKey: ["ledger"] });
        void queryClient.invalidateQueries({ queryKey: ["funds"] });
        void queryClient.invalidateQueries({ queryKey: ["kraken-portfolio"] });
      }}
    />
  );
}
