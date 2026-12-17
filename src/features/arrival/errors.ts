/** Maps errors from the M4 RPCs and gates (migrations 20261215000001-3) to i18n keys. Raw server text is never shown. */
const RULES: [string, string][] = [
  ["at most 2 hours", "tooEarly"], ["radius", "radius"], ["already open", "alreadyOpen"], ["cannot be opened", "status"],
  ["session has ended", "ended"], ["not every participant", "absent"], ["already changed", "changed"], ["no extensions left", "noExtensions"],
  ["already arrived", "allArrived"], ["no meeting point", "noMeetingPoint"], ["invalid location", "reading"], ["not open", "notOpen"],
  ["is closed", "closed"], ["not active", "notActive"],
];
export function mapArrivalError(err: { code?: string; message?: string } | null | undefined): string {
  if (err?.code === "42501") return "arrival.err.signIn";
  if (err?.code === "P0002") return "arrival.err.notFound";
  const m = (err?.message ?? "").toLowerCase();
  const hit = err?.code === "23514" ? RULES.find(([needle]) => m.includes(needle)) : undefined;
  return `arrival.err.${hit ? hit[1] : "generic"}`;
}
