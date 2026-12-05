import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/features/sessions/schema";
import { isDiscipline, isLifecycle, isLinkKind, isVenueType, isVerification, type Discipline, type LinkKind, type VenueLifecycle, type VenueType, type VenueVerification } from "./model";

export type VenueListItem = {
  id: string; slug: string; name: string; alternative_names: string[]; venue_type: VenueType | null; province: string | null; city: string | null;
  disciplines: Discipline[]; lifecycle_status: VenueLifecycle; verification_status: VenueVerification; updated_at: string;
};
export type VenueLink = { id: string; kind: LinkKind; url: string; label: string | null; note: string | null; created_at: string };
export type VenueAuditEntry = {
  id: number; action: string; actor: string | null; from_lifecycle: VenueLifecycle | null; to_lifecycle: VenueLifecycle | null;
  from_verification: VenueVerification | null; to_verification: VenueVerification | null; note: string | null; changes: Record<string, { from: unknown; to: unknown }>; created_at: string;
};
export type VenueDetail = VenueListItem & {
  description: string | null; country: string | null; address: string | null; reference_lat: number | null; reference_lng: number | null;
  verified_at: string | null; created_at: string; links: VenueLink[]; audit: VenueAuditEntry[];
};
type Row = Record<string, unknown>;
const strOrNull = (v: unknown) => (typeof v === "string" ? v : null);
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export const LIST_LIMIT = 500;
export const LIST_COLS = "id, slug, name, alternative_names, venue_type, province, city, disciplines, lifecycle_status, verification_status, updated_at";
export function toListItem(r: Row): VenueListItem | null {
  if (!isLifecycle(r.lifecycle_status) || !isVerification(r.verification_status)) return null;
  return {
    id: String(r.id), slug: String(r.slug), name: String(r.name), alternative_names: arr(r.alternative_names), venue_type: isVenueType(r.venue_type) ? r.venue_type : null,
    province: strOrNull(r.province), city: strOrNull(r.city), disciplines: arr(r.disciplines).filter(isDiscipline), lifecycle_status: r.lifecycle_status,
    verification_status: r.verification_status, updated_at: String(r.updated_at),
  };
}

export type VenueFilters = { q?: string; lifecycle?: string; verification?: string; discipline?: string; province?: string };
const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** Search matches the name, alternative names, city and province (accent and case insensitive). Filters combine with AND. */
export function filterVenues(rows: VenueListItem[], f: VenueFilters): VenueListItem[] {
  const q = fold((f.q ?? "").trim());
  return rows.filter((v) =>
    (!q || [v.name, ...v.alternative_names, v.city ?? "", v.province ?? ""].some((s) => fold(s).includes(q)))
    && (!f.lifecycle || v.lifecycle_status === f.lifecycle)
    && (!f.verification || v.verification_status === f.verification)
    && (!f.discipline || v.disciplines.includes(f.discipline as Discipline))
    && (!f.province || v.province === f.province));
}

async function client() { return createClient(); }
/** True only for a signed-in administrator. The database re-checks every admin operation; this decides what the pages show. */
export async function isAdmin(): Promise<boolean> {
  const supabase = await client();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;
  const { data } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  return data?.role === "admin";
}

export async function listVenues(): Promise<{ venues: VenueListItem[]; failed: boolean; truncated: boolean }> {
  const supabase = await client();
  const { data, error } = await supabase.from("venues").select(LIST_COLS).order("name", { ascending: true }).limit(LIST_LIMIT);
  if (error || !data) return { venues: [], failed: true, truncated: false };
  return { venues: (data as Row[]).map(toListItem).filter((v): v is VenueListItem => v !== null), failed: false, truncated: data.length >= LIST_LIMIT };
}

export async function getVenue(id: string): Promise<{ venue: VenueDetail | null; failed: boolean }> {
  if (!idSchema.safeParse(id).success) return { venue: null, failed: false };
  const supabase = await client();
  const [v, l, a] = await Promise.all([
    supabase.from("venues").select("*").eq("id", id).maybeSingle(),
    supabase.from("venue_links").select("id, kind, url, label, note, created_at").eq("venue_id", id).order("created_at", { ascending: true }),
    supabase.from("venue_audit").select("id, action, actor_id, from_lifecycle, to_lifecycle, from_verification, to_verification, note, changes, created_at").eq("venue_id", id).order("id", { ascending: false }).limit(100),
  ]);
  if (v.error || l.error || a.error) return { venue: null, failed: true };
  if (!v.data) return { venue: null, failed: false };
  const base = toListItem(v.data as Row);
  if (!base) return { venue: null, failed: true };
  const auditRows = (a.data ?? []) as Row[];
  const actorIds = [...new Set(auditRows.map((r) => r.actor_id).filter((x): x is string => typeof x === "string"))];
  const names = new Map<string, string>();
  if (actorIds.length) {
    const { data: people } = await supabase.from("profiles_public").select("id, username").in("id", actorIds);
    for (const p of (people ?? []) as Row[]) names.set(String(p.id), String(p.username));
  }
  const d = v.data as Row;
  return { failed: false, venue: {
    ...base, description: strOrNull(d.description), country: strOrNull(d.country), address: strOrNull(d.address),
    reference_lat: typeof d.reference_lat === "number" ? d.reference_lat : null, reference_lng: typeof d.reference_lng === "number" ? d.reference_lng : null,
    verified_at: strOrNull(d.verified_at), created_at: String(d.created_at),
    links: ((l.data ?? []) as Row[]).filter((r) => isLinkKind(r.kind)).map((r) => ({ id: String(r.id), kind: r.kind as LinkKind, url: String(r.url), label: strOrNull(r.label), note: strOrNull(r.note), created_at: String(r.created_at) })),
    audit: auditRows.map((r) => ({
      id: Number(r.id), action: String(r.action), actor: typeof r.actor_id === "string" ? (names.get(r.actor_id) ?? null) : null,
      from_lifecycle: isLifecycle(r.from_lifecycle) ? r.from_lifecycle : null, to_lifecycle: isLifecycle(r.to_lifecycle) ? r.to_lifecycle : null,
      from_verification: isVerification(r.from_verification) ? r.from_verification : null, to_verification: isVerification(r.to_verification) ? r.to_verification : null,
      note: strOrNull(r.note), changes: (r.changes && typeof r.changes === "object" ? r.changes : {}) as VenueAuditEntry["changes"], created_at: String(r.created_at),
    })),
  } };
}
