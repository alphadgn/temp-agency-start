async function runChiefOfStaffRelay(thread: string): Promise<void> {
  const { pollChiefOfStaffRelay } = await import("@/lib/chief-of-staff-relay-poll.server");
  const result = await pollChiefOfStaffRelay({ thread, origin: "https://tempagency.wtf" });
  if (result.failed || result.skippedReason) {
    console.error("[grok-relay] background processing incomplete", JSON.stringify(result));
  }
}

/** Keeps queued research alive after the MCP response on Cloudflare Workers. A bell scan in progress is left alone. */
export async function wakeChiefOfStaffRelay(thread: string): Promise<void> {
  const { scanInProgress } = await import("@/domain/bell-scan");
  if (scanInProgress(Date.now())) {
    console.error("[grok-relay] listener deferred; a bell scan is in progress");
    return;
  }
  let waitUntil: ((task: Promise<unknown>) => void) | undefined;
  try {
    ({ waitUntil } = await import("cloudflare:workers"));
  } catch (error) {
    // The local Node preview has no worker lifetime hook; production must fail visibly
    // and leave the durable request for the scheduled fallback instead.
    if (process.env["NODE_ENV"] === "production") throw error;
    void runChiefOfStaffRelay(thread).catch((taskError) => {
      console.error("[grok-relay] local background processing failed", taskError instanceof Error ? taskError.message : "unknown error");
    });
    return;
  }
  waitUntil(runChiefOfStaffRelay(thread));
}
