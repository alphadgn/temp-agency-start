import { createServerFn } from "@tanstack/react-start";
/** Public aggregate account standings only; no wallet addresses or trade records. */
export const readAccountBoards = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const now = new Date();
  const { nyDay } = await import("@/domain/holder-policy");
  const day = nyDay(now.getTime());
  const date = new Date(`${day}T12:00:00Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  const week = date.toISOString().slice(0, 10);
  const month = `${day.slice(0, 7)}-01`;
  // Midnight boundaries are computed in the database's named New York zone.
  const { data, error } = await db.rpc("v14_public_boards", { p_at: now.toISOString() });
  if (error) throw new Error("Account standings could not be read.");
  return { week, month, rows: data ?? [] };
});