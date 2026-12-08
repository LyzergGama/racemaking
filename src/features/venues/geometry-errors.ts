/** Maps a Postgres/PostgREST error from the M6-B RPCs to an i18n key. The messages in 20261207000001 are the contract; the more specific rules come first. */
export function mapGeometryError(err: { code?: string; message?: string } | null | undefined): string {
  const m = (err?.message ?? "").toLowerCase();
  const G = (k: string) => `admin.venues.geo.err.${k}`;
  if (err?.code === "42501") return "admin.venues.err.forbidden";
  if (err?.code === "P0002") return "admin.venues.err.notFound";
  if (err?.code === "23505") {
    if (m.includes("one_per_venue")) return G("boundaryExists");
    if (m.includes("_links_unique")) return "admin.venues.err.linkDuplicate";
    return G("trackDuplicate");
  }
  if (m.includes("archived venues")) return "admin.venues.err.archived";
  if (m.includes("illegal boundary status") || m.includes("illegal track configuration status")) return "admin.venues.err.transition";
  if (m.includes("a reason is required")) return "admin.venues.err.reason";
  if (m.includes("venue must be approved first")) return G("venueNotApproved");
  if (m.includes("approved and verified venue boundary")) return G("needBoundary");
  if (m.includes("inside the approved venue boundary")) return G("outsideBoundary");
  if (m.includes("can only be edited while draft or rejected")) return G("locked");
  if (m.includes("suspend or archive the approved track")) return G("boundaryInUse");
  if (m.includes("at most 30")) return G("tooMany");
  if (m.includes("must be verified")) return "admin.venues.err.needVerified";
  if (m.includes("verification source") || m.includes("verification needs")) return "admin.venues.err.needSource";
  if (m.includes("name is required")) return "admin.venues.err.name";
  if (m.includes("direction contradicts")) return G("directionMismatch");
  if (m.includes("invalid polygon")) return G("invalidPolygon");
  if (m.includes("unreadable geojson") || m.includes("invalid geometry") || m.includes("geometry is required")) return G("geojson");
  if (m.startsWith("boundary") || m.includes("boundary is") || m.includes("boundary coordinates") || m.includes("boundary has")) return G("boundaryBounds");
  if (m.includes("gate") || m.includes("start/finish") || m.includes("finish line")) return G("gate");
  if (m.includes("layout") || m.includes("circuit") || m.includes("point-to-point")) return G("layout");
  if (err?.code === "23514" || err?.code === "22P02" || err?.code === "22023") return "admin.venues.err.rejected";
  return "auth.generic";
}
/** The database's own wording for a rejected geometry. Shown to administrators only (they asked for the geometry), never for authorization errors. */
export const geometryDetail = (err: { code?: string; message?: string } | null | undefined): string | undefined =>
  err?.code === "23514" && err.message ? err.message.slice(0, 300) : undefined;
