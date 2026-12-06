import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), eq: vi.fn(), is: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const b = { middleware: () => b, inputValidator: () => b, handler: (handler: unknown) => handler };
    return b;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: m.from } }));
import { deleteNotification, markNotificationsRead } from "@/lib/notifications.functions";

let error: { message: string } | null;
beforeEach(() => {
  vi.clearAllMocks();
  error = null;
  const q = { update: m.update, eq: m.eq, is: m.is, in: () => q,
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ error }).then(resolve) };
  m.from.mockReturnValue(q);
  m.update.mockReturnValue(q);
  m.eq.mockReturnValue(q);
  m.is.mockReturnValue(q);
});
const del = deleteNotification as unknown as (i: { data: { id: string }; context: { userId: string } }) => Promise<unknown>;
const mark = markNotificationsRead as unknown as (i: { data: { ids: string[] }; context: { userId: string } }) => Promise<unknown>;

it("deletes only the caller's notice and preserves its row and read state", async () => {
  await del({ data: { id: "notice" }, context: { userId: "holder" } });
  expect(m.from).toHaveBeenCalledWith("notifications");
  expect(m.eq).toHaveBeenCalledWith("user_id", "holder");
  expect(m.eq).toHaveBeenCalledWith("id", "notice");
  expect(m.is).toHaveBeenCalledWith("deleted_at", null);
  expect(m.update).toHaveBeenCalledWith({ deleted_at: expect.any(String) });
});
it("mark read keeps the record and never sets deleted_at", async () => {
  await mark({ data: { ids: ["notice"] }, context: { userId: "holder" } });
  expect(m.eq).toHaveBeenCalledWith("user_id", "holder");
  expect(m.update).toHaveBeenCalledWith({ read_at: expect.any(String) });
});
it("write failure propagates so the UI retains the notification", async () => {
  error = { message: "unavailable" };
  await expect(del({ data: { id: "notice" }, context: { userId: "holder" } })).rejects.toThrow("could not be deleted");
});