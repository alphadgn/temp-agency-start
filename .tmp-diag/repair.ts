import { applyVenueSells } from "@/lib/positions.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
const ids = ["0c831f69-89e1-4664-babe-f763a8b73aea","077a5719-9430-490d-b51c-93d7392d0dc6","558f5538-a8ed-4700-b729-06bd6ee4b81e"];
for (const id of ids) {
  const { data } = await supabaseAdmin.from("positions").select("*").eq("id", id).single();
  if (data.status !== "open") { console.log(id, "already", data.status); continue; }
  const r = await applyVenueSells(data as never);
  console.log(data.pair, JSON.stringify(r));
}
