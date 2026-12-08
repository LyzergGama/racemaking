/** Maps a Postgres/PostgREST error from the venue RPCs to an i18n key. The trigger messages in 20261206000001 are the contract. */
export function mapVenueError(err: { code?: string; message?: string } | null | undefined): string {
  const m = (err?.message ?? "").toLowerCase();
  if (err?.code === "42501") return "admin.venues.err.forbidden";
  if (err?.code === "P0002") return "admin.venues.err.notFound";
  if (err?.code === "23505") return m.includes("venue_links") || m.includes("venue_links_unique") ? "admin.venues.err.linkDuplicate" : "admin.venues.err.duplicate";
  if (m.includes("archived venues")) return "admin.venues.err.archived";
  if (m.includes("illegal venue status")) return "admin.venues.err.transition";
  if (m.includes("a reason is required")) return "admin.venues.err.reason";
  if (m.includes("must be verified")) return "admin.venues.err.needVerified";
  if (m.includes("verification source")) return "admin.venues.err.needSource";
  if (m.includes("name is required")) return "admin.venues.err.name";
  if (err?.code === "23514" || err?.code === "22P02" || err?.code === "22023") return "admin.venues.err.rejected";
  return "auth.generic";
}
