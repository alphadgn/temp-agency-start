/**
 * Start (or confirm) the founder's $10,000 PAPER tournament and run one tick.
 * Paper only: writes paper_accounts / paper_tournament_* rows, never a live
 * order, never a strategy. Run: bun scripts/start-paper-tournament.ts [--tick-only]
 */
import { createClient } from "@supabase/supabase-js";

import type { Database } from "../src/integrations/supabase/types";
import { startPaperTournament, tickAllTournaments } from "../src/lib/paper-tournament.server";

const FOUNDER = "1779e591-4acf-4c22-afe2-e2deefb75d94";

async function main() {
  const db = createClient<Database>(process.env["SUPABASE_URL"]!, process.env["SUPABASE_SERVICE_ROLE_KEY"]!, { auth: { persistSession: false } });
  if (!process.argv.includes("--tick-only")) console.log(JSON.stringify(await startPaperTournament(db, FOUNDER)));
  const out = await tickAllTournaments(db, Date.now());
  console.log(JSON.stringify(out, null, 1));
}

main().catch((e) => { console.error(e); process.exit(1); });
