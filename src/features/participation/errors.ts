/**
 * Maps a Postgres/PostgREST error from the M1 join RPCs to an i18n key. The trigger/RPC messages are the contract (migrations 20261212000001/2).
 * Raw server messages are never shown. "Someone else's row" and "no such row" are the same P0002 on purpose, so they map to the same text.
 */
export function mapJoinError(err: { code?: string; message?: string } | null | undefined): string {
  const m = (err?.message ?? "").toLowerCase();
  if (err?.code === "42501") return "participation.err.signIn";
  if (err?.code === "P0002") return "participation.err.notFound";
  if (m.includes("check-in has opened")) return "participation.err.checkInOpen";
  if (m.includes("registration is closed")) return "participation.err.registrationClosed";
  if (m.includes("after the arrival deadline")) return "participation.err.beforeDeadline";
  if (m.includes("session is full")) return "participation.err.full";
  if (m.includes("not accepting")) return "participation.err.notOpen";
  if (m.includes("already a participant")) return "participation.err.already";
  if (m.includes("already pending")) return "participation.err.pending";
  if (m.includes("declined")) return "participation.err.declined";
  if (m.includes("you were removed")) return "participation.err.removed";
  if (m.includes("own session")) return "participation.err.ownSession";
  if (m.includes("too many pending")) return "participation.err.tooMany";
  if (m.includes("session has ended")) return "participation.err.ended";
  if (m.includes("vehicle registration required")) return "participation.err.garageEmpty";
  if (m.includes("selected vehicle not found")) return "participation.err.vehicleNotFound";
  if (m.includes("does not match session requirement")) return "participation.err.vehicleKindMismatch";
  if (m.includes("no longer active")) return "participation.err.ended";
  if (m.includes("not pending") || m.includes("only a pending")) return "participation.err.notPending";
  if (m.includes("not active")) return "participation.err.notActive";
  if (err?.code === "23514") return "participation.err.rejected";
  return "auth.generic";
}
