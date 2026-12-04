/** Indonesian time zones. None observes daylight saving, but conversion still goes through Intl so no offset is hard-coded. */
export const ZONES = { WIB: "Asia/Jakarta", WITA: "Asia/Makassar", WIT: "Asia/Jayapura" } as const;
export type ZoneCode = keyof typeof ZONES;
export const ZONE_CODES = ["WIB", "WITA", "WIT"] as const satisfies readonly ZoneCode[];
export const isZoneCode = (v: unknown): v is ZoneCode => typeof v === "string" && Object.hasOwn(ZONES, v);

type Parts = { y: number; mo: number; d: number; h: number; mi: number; s: number };
const dtf = new Map<string, Intl.DateTimeFormat>();
function partsIn(ms: number, tz: string): Parts {
  let f = dtf.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    dtf.set(tz, f);
  }
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(ms))) if (p.type !== "literal") o[p.type] = Number(p.value);
  return { y: o.year, mo: o.month, d: o.day, h: o.hour, mi: o.minute, s: o.second };
}
const asUtcMs = (p: Parts) => Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
/** Offset of the zone from UTC at the given instant, in ms (positive east of UTC). */
const offsetMs = (ms: number, tz: string) => asUtcMs(partsIn(ms, tz)) - Math.floor(ms / 1000) * 1000;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Converts a wall-clock date ("YYYY-MM-DD") and time ("HH:mm") in the given zone to the real instant.
 * Returns null for anything that is not a real calendar date/time in that zone. Never treats input as UTC.
 */
export function localToUtc(date: string, time: string, zone: ZoneCode): Date | null {
  const dm = DATE_RE.exec(date), tm = TIME_RE.exec(time);
  if (!dm || !tm) return null;
  const [y, mo, d, h, mi] = [dm[1], dm[2], dm[3], tm[1], tm[2]].map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const check = new Date(wall);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null; // e.g. 31 Feb
  const tz = ZONES[zone];
  const guess = wall - offsetMs(wall, tz);
  const result = wall - offsetMs(guess, tz);
  const back = partsIn(result, tz);
  if (back.y !== y || back.mo !== mo || back.d !== d || back.h !== h || back.mi !== mi) return null; // nonexistent wall time (DST gap)
  return new Date(result);
}

/** The wall-clock date and time of an instant in the given zone, as <input type=date|time> values. */
export function utcToLocalInput(iso: string, zone: ZoneCode): { date: string; time: string } {
  const p = partsIn(new Date(iso).getTime(), ZONES[zone]);
  const z = (n: number, w = 2) => String(n).padStart(w, "0");
  return { date: `${z(p.y, 4)}-${z(p.mo)}-${z(p.d)}`, time: `${z(p.h)}:${z(p.mi)}` };
}

const fmt = new Map<string, Intl.DateTimeFormat>();
/** "Sab, 12 Des 2026 08.00 WIB": the zone abbreviation is always printed, so a time is never ambiguous. */
export function formatInZone(iso: string, zone: ZoneCode): string {
  const tz = ZONES[zone];
  let f = fmt.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("id-ID", { timeZone: tz, weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    fmt.set(tz, f);
  }
  return `${f.format(new Date(iso))} ${zone}`;
}
