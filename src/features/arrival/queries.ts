import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/features/sessions/schema";
import { parseBoard, parseMyCheckIn, parseNotifications } from "./model";

async function read<T>(rpc: string, args: Record<string, unknown> | undefined, parse: (v: unknown) => T | null): Promise<{ data: T | null; failed: boolean }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(rpc, args);
  if (error) return { data: null, failed: true };
  if (data === null || data === undefined) return { data: null, failed: false };
  const parsed = parse(data);
  return parsed === null ? { data: null, failed: true } : { data: parsed, failed: false };
}
const none = Promise.resolve({ data: null, failed: false });
export const getMyCheckIn = (sessionId: string) => (idSchema.safeParse(sessionId).success ? read("get_my_check_in", { p_session_id: sessionId }, parseMyCheckIn) : none);
export const getArrivalBoard = (sessionId: string) => (idSchema.safeParse(sessionId).success ? read("get_session_arrivals", { p_session_id: sessionId }, parseBoard) : none);
export const listNotifications = () => read("list_my_notifications_v2", undefined, parseNotifications);
