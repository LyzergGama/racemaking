import { DISCIPLINES, LINK_KINDS, VENUE_TYPES, isDiscipline, isLinkKind, isVenueType, type Discipline, type LinkKind, type VenueType } from "./model";

/** Limits mirror the CHECK constraints in 20261206000001_venue_catalogue.sql. Error messages are i18n keys. */
export const LIMITS = { name: 120, description: 2000, place: 80, address: 300, altNames: 10, altNameLength: 120, note: 500, label: 120, url: 2048 } as const;
export type Raw = Record<string, string>;
export type ParseFail = { ok: false; error: string; field?: string };
type Ok<T> = { ok: true; data: T };
const fail = (error: string, field?: string): ParseFail => ({ ok: false, error, field });
const squash = (v: string | undefined) => (v ?? "").replace(/\s+/g, " ").trim();
const orNull = (v: string) => (v === "" ? null : v);

export type VenueInput = {
  name: string; alternative_names: string[]; description: string | null; venue_type: VenueType | null; country: string | null;
  province: string | null; city: string | null; address: string | null; reference_lat: number | null; reference_lng: number | null; disciplines: Discipline[];
};

const num = (v: string | undefined) => (v && v.trim() !== "" ? Number(v.trim().replace(",", ".")) : NaN);
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Both blank = no reference point (stays NULL). One without the other, or a value outside the world range, is an error. */
export function parseReference(latRaw: string | undefined, lngRaw: string | undefined): Ok<{ lat: number; lng: number } | null> | ParseFail {
  const blankLat = (latRaw ?? "").trim() === "", blankLng = (lngRaw ?? "").trim() === "";
  if (blankLat && blankLng) return { ok: true, data: null };
  if (blankLat || blankLng) return fail("admin.venues.err.coordPair", blankLat ? "lat" : "lng");
  const lat = num(latRaw), lng = num(lngRaw);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return fail("admin.venues.err.coord", "lat");
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return fail("admin.venues.err.coord", "lng");
  return { ok: true, data: { lat: round6(lat), lng: round6(lng) } };
}

/** `altNames` is one name per line; `disciplines` is a comma-separated list (as submitted by repeated checkboxes joined by the action). */
export function parseVenueInput(raw: Raw): Ok<VenueInput> | ParseFail {
  const name = squash(raw.name);
  if (name === "" || name.length > LIMITS.name) return fail("admin.venues.err.name", "name");
  const alt = [...new Set((raw.altNames ?? "").split(/\r?\n/).map(squash).filter((s) => s !== ""))];
  if (alt.length > LIMITS.altNames || alt.some((a) => a.length > LIMITS.altNameLength)) return fail("admin.venues.err.altNames", "altNames");
  const description = (raw.description ?? "").trim();
  if (description.length > LIMITS.description) return fail("admin.venues.err.description", "description");
  const venueType = raw.venueType ?? "";
  if (venueType !== "" && !isVenueType(venueType)) return fail("admin.venues.err.venueType", "venueType");
  const country = squash(raw.country).toUpperCase();
  if (country !== "" && !/^[A-Z]{2}$/.test(country)) return fail("admin.venues.err.country", "country");
  const province = squash(raw.province), city = squash(raw.city), address = squash(raw.address);
  if (province.length > LIMITS.place || city.length > LIMITS.place) return fail("admin.venues.err.place", province.length > LIMITS.place ? "province" : "city");
  if (address.length > LIMITS.address) return fail("admin.venues.err.address", "address");
  const disciplines = [...new Set((raw.disciplines ?? "").split(",").map((s) => s.trim()).filter((s) => s !== ""))];
  if (!disciplines.every(isDiscipline)) return fail("admin.venues.err.discipline", "disciplines");
  const ref = parseReference(raw.lat, raw.lng);
  if (!ref.ok) return ref;
  return { ok: true, data: {
    name, alternative_names: alt, description: orNull(description), venue_type: venueType === "" ? null : (venueType as VenueType), country: orNull(country),
    province: orNull(province), city: orNull(city), address: orNull(address), reference_lat: ref.data?.lat ?? null, reference_lng: ref.data?.lng ?? null, disciplines: disciplines as Discipline[],
  } };
}

export type LinkInput = { kind: LinkKind; url: string; label: string | null; note: string | null };
export function parseLinkInput(raw: Raw): Ok<LinkInput> | ParseFail {
  if (!isLinkKind(raw.kind)) return fail("admin.venues.err.linkKind", "kind");
  const url = (raw.url ?? "").trim();
  let ok = url.length > 0 && url.length <= LIMITS.url && !/\s/.test(url);
  if (ok) { try { const u = new URL(url); ok = u.protocol === "https:" || u.protocol === "http:"; } catch { ok = false; } }
  if (!ok) return fail("admin.venues.err.url", "url");
  const label = squash(raw.label), note = (raw.note ?? "").trim();
  if (label.length > LIMITS.label) return fail("admin.venues.err.label", "label");
  if (note.length > LIMITS.note) return fail("admin.venues.err.note", "note");
  return { ok: true, data: { kind: raw.kind, url, label: orNull(label), note: orNull(note) } };
}

export const parseReason = (raw: string | undefined): { ok: true; data: string | null } | ParseFail => {
  const r = (raw ?? "").trim();
  return r.length > LIMITS.note ? fail("admin.venues.err.note", "note") : { ok: true, data: r === "" ? null : r };
};
export { DISCIPLINES, LINK_KINDS, VENUE_TYPES };
