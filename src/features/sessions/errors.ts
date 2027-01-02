/** Maps a Postgres/PostgREST error from the sessions tables to an i18n key. The trigger messages are the contract (see 20261202000001/2). */
export function mapDbError(err: { code?: string; message?: string } | null | undefined): string {
  const m = (err?.message ?? "").toLowerCase();
  if (err?.code === "P0002") return "sessions.err.notFound";
  if (err?.code === "42501") return "sessions.err.forbidden";
  if (m.includes("needs a route")) return "sessions.err.routeRequired";
  if (m.includes("cannot have a route")) return "sessions.err.routeNotAllowed";
  if (m.includes("already linked")) return "sessions.err.routeLinked";
  if (m.includes("linking a route") || m.includes("unlinking a route")) return "sessions.err.routeStatus";
  if (err?.code === "23505") return "sessions.err.routeTaken";
  if (m.includes("active session limit")) return "sessions.err.limit";
  if (m.includes("must start in the future")) return "sessions.err.startPast";
  if (m.includes("already started")) return "sessions.err.startedAlready";
  if (m.includes("2 km")) return "sessions.err.pointVenue";
  if (m.includes("touring checkpoint") || m.includes("touring sessions")) return "sessions.err.touringCheckpoints";
  if (m.includes("custom venue route")) return "sessions.err.customVenueRoute";
  if (m.includes("drag distance") || m.includes("drag timing") || m.includes("drag race sessions") || m.includes("drag tree")) return "sessions.err.dragConfig";
  if (m.includes("track configuration") || m.includes("track layout") || m.includes("track geometry") || m.includes("venue boundary") || m.includes("venue catalogue") || m.includes("catalogue venue")) return "sessions.err.track";
  if (m.includes("venue")) return "sessions.err.venue";
  if (m.includes("only the wording")) return "sessions.err.wordingOnly";
  if (m.includes("illegal status") || m.includes("system-only")) return "sessions.err.transition";
  if (m.includes("cannot be changed")) return "sessions.err.locked";
  if (err?.code === "23514" || err?.code === "23502") return "sessions.err.rejected";
  return "auth.generic";
}
