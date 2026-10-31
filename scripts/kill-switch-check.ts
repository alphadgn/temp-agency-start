/**
 * Read-only check of the kill switch's venue path for one holder. Runs the
 * same adapters as Stop (Kraken OpenOrders, Kalshi resting orders, Robinhood
 * open orders) with the holder's stored keys, but the cancel step is refused:
 * nothing is cancelled, no order is placed and the trading state is not
 * changed. Writes one `kill_switch_runs` row with via = "verification" so the
 * Kill switch panel shows what each venue reported.
 *
 * Run: bun scripts/kill-switch-check.ts <user-id>
 */
import { runAllVenueStops } from "../src/domain/venue-stop";
import { kalshiAdapter, krakenAdapter, loadAppOrders, openRunLog, robinhoodAdapter } from "../src/lib/venue-stop.server";

async function main() {
  const userId = process.argv[2];
  if (!userId) throw new Error("user id required");
  const app = await loadAppOrders(userId);
  const refused: { venue: string; ids: string[] }[] = [];
  const readOnly = [krakenAdapter(userId, app), kalshiAdapter(userId, app), robinhoodAdapter(userId, app)].map((a) => ({
    ...a,
    connected: () => a.connected(),
    listOpen: () => a.listOpen(),
    cancel: async (rows: readonly { id: string }[]) => {
      refused.push({ venue: a.venue, ids: rows.map((r) => r.id) });
      return rows.map((r) => ({ id: r.id, ok: false as const, error: "check only: not cancelled" }));
    },
  }));
  const log = await openRunLog(userId, "verification");
  const reports = await runAllVenueStops(readOnly, (r) => log.update(r), { retries: 0 });
  await log.close("verification: open orders listed, nothing cancelled, trading state unchanged");
  console.log(JSON.stringify({ reports: reports.map(({ cancelledIds: _c, ...r }) => r), cancelRequestsRefused: refused }, null, 1));
}

main().then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
