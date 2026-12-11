import { parseReference, type ParseFail, type Raw } from "./schema";

/**
 * M6-C repair: administrator workflow that authorizes an APPROVED catalogue venue for competitive sessions by creating its
 * `approved_venues` (M1) row. Catalogue approval and session authorization stay two separate decisions: this module only describes
 * the second one. Eligibility itself is decided by PostgreSQL (`admin_create_session_venue`, `track_session_problem`); nothing here
 * authorizes anything. Limits mirror the function's own checks in 20261209000001_admin_session_venue_authorization.sql.
 */
export const COMPETE_CATEGORIES = ["track_session", "drag_event", "track_day"] as const;
export type CompeteCategory = (typeof COMPETE_CATEGORIES)[number];
export const isCompeteCategory = (v: unknown): v is CompeteCategory => typeof v === "string" && (COMPETE_CATEGORIES as readonly string[]).includes(v);

export const AUTH_LIMITS = { operator: 120, contact: 200, evidence: 500, province: 80, note: 500 } as const;
const squash = (v: string | undefined) => (v ?? "").replace(/\s+/g, " ").trim();
const orNull = (v: string) => (v === "" ? null : v);
const fail = (error: string, field?: string): ParseFail => ({ ok: false, error, field });

export type AuthorizationInput = {
  operator_name: string; evidence_reference: string; permitted_event_types: CompeteCategory[];
  province: string | null; operator_contact: string | null; lat: number | null; lng: number | null; note: string | null;
};

/** `categories` is the comma list the action folds from the repeated checkboxes. Blank lat/lng = "a point on the approved boundary". */
export function parseAuthorizationInput(raw: Raw): { ok: true; data: AuthorizationInput } | ParseFail {
  const operator = squash(raw.operator);
  if (operator === "" || operator.length > AUTH_LIMITS.operator) return fail("admin.venues.authorization.err.operator", "operator");
  const evidence = squash(raw.evidence);
  if (evidence === "" || evidence.length > AUTH_LIMITS.evidence) return fail("admin.venues.authorization.err.evidence", "evidence");
  const picked = [...new Set((raw.categories ?? "").split(",").map((s) => s.trim()).filter((s) => s !== ""))];
  if (picked.length === 0) return fail("admin.venues.authorization.err.categoryNone", "categories");
  if (!picked.every(isCompeteCategory)) return fail("admin.venues.authorization.err.category", "categories");
  const province = squash(raw.province);
  if (province.length > AUTH_LIMITS.province) return fail("admin.venues.authorization.err.province", "province");
  const contact = squash(raw.contact);
  if (contact.length > AUTH_LIMITS.contact) return fail("admin.venues.authorization.err.contact", "contact");
  const note = squash(raw.note);
  if (note.length > AUTH_LIMITS.note) return fail("admin.venues.authorization.err.note", "note");
  const ref = parseReference(raw.lat, raw.lng);
  if (!ref.ok) return ref;
  return { ok: true, data: {
    operator_name: operator, evidence_reference: evidence, permitted_event_types: COMPETE_CATEGORIES.filter((c) => picked.includes(c)),
    province: orNull(province), operator_contact: orNull(contact), lat: ref.data?.lat ?? null, lng: ref.data?.lng ?? null, note: orNull(note),
  } };
}

export type AuthorizationTrack = {
  id: string; name: string; discipline: string | null; lifecycle_status: string; verification_status: string;
  fits: Record<CompeteCategory, boolean>; problems: Partial<Record<CompeteCategory, string | null>>;
};
export type SessionAuthorization = {
  venue_ready: boolean; boundary_ready: boolean; tracks: AuthorizationTrack[];
  authorization: { id: string; operator_name: string; province: string; permitted_event_types: CompeteCategory[]; is_closed_course: boolean;
    verification_status: string; last_verified_at: string | null; lat: number; lng: number } | null;
  eligible_options: { category: CompeteCategory; track_id: string; track_name: string }[];
};
type Row = Record<string, unknown>;
const isObj = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strOrNull = (v: unknown) => (typeof v === "string" ? v : null);

/** Maps the RPC's jsonb. Anything malformed returns null (shown as a load failure), never a guessed "not authorized". */
export function toSessionAuthorization(data: unknown): SessionAuthorization | null {
  if (!isObj(data) || typeof data.venue_ready !== "boolean" || typeof data.boundary_ready !== "boolean") return null;
  const tracks: AuthorizationTrack[] = [];
  for (const r of arr(data.tracks)) {
    if (!isObj(r) || typeof r.id !== "string" || typeof r.name !== "string" || !isObj(r.fits)) return null;
    const problems: AuthorizationTrack["problems"] = {};
    if (isObj(r.problems)) for (const c of COMPETE_CATEGORIES) if (c in r.problems) problems[c] = strOrNull(r.problems[c]);
    tracks.push({ id: r.id, name: r.name, discipline: strOrNull(r.discipline), lifecycle_status: String(r.lifecycle_status), verification_status: String(r.verification_status),
      fits: { track_session: r.fits.track_session === true, drag_event: r.fits.drag_event === true, track_day: r.fits.track_day === true }, problems });
  }
  let authorization: SessionAuthorization["authorization"] = null;
  if (data.authorization != null) {
    const a = data.authorization;
    if (!isObj(a) || typeof a.id !== "string" || typeof a.lat !== "number" || typeof a.lng !== "number") return null;
    authorization = { id: a.id, operator_name: String(a.operator_name), province: String(a.province), permitted_event_types: arr(a.permitted_event_types).filter(isCompeteCategory),
      is_closed_course: a.is_closed_course === true, verification_status: String(a.verification_status), last_verified_at: strOrNull(a.last_verified_at), lat: a.lat, lng: a.lng };
  }
  const eligible_options: SessionAuthorization["eligible_options"] = [];
  for (const o of arr(data.eligible_options)) {
    if (!isObj(o) || !isCompeteCategory(o.category) || typeof o.track_id !== "string") return null;
    eligible_options.push({ category: o.category, track_id: o.track_id, track_name: String(o.track_name) });
  }
  return { venue_ready: data.venue_ready, boundary_ready: data.boundary_ready, tracks, authorization, eligible_options };
}

/** Maps an `admin_create_session_venue` error to an i18n key. The function's messages are the contract. */
export function mapAuthorizationError(err: { code?: string; message?: string } | null | undefined): string {
  const m = (err?.message ?? "").toLowerCase(); const k = "admin.venues.authorization.err.";
  if (err?.code === "42501") return "admin.venues.err.forbidden";
  if (err?.code === "P0002") return "admin.venues.err.notFound";
  if (err?.code === "23505") return `${k}duplicate`;
  if (m.includes("boundary must be approved")) return `${k}boundaryNotReady`;
  if (m.includes("catalogue venue must be approved")) return `${k}venueNotReady`;
  if (m.includes("inside the approved venue boundary")) return `${k}outside`;
  if (m.includes("fits the category")) return `${k}noTrack`;
  if (m.includes("no eligible track")) return `${k}noOption`;
  if (m.includes("only competitive categories")) return `${k}category`;
  if (m.includes("at least one permitted")) return `${k}categoryNone`;
  if (m.includes("evidence")) return `${k}evidence`;
  if (m.includes("operator name")) return `${k}operator`;
  if (m.includes("province")) return `${k}province`;
  if (m.includes("coordinate") || m.includes("latitude")) return "admin.venues.err.coord";
  if (err?.code === "23514" || err?.code === "22P02" || err?.code === "22023") return "admin.venues.err.rejected";
  return "auth.generic";
}
