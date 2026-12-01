export type SpecSource = "manufacturer" | "owner_reported" | "independently_verified";
/** Fail safe: anything unknown is shown as owner-reported, never as verified. */
export function specSourceKey(source: string | null | undefined): string {
  if (source === "manufacturer" || source === "independently_verified") return `garage.source.${source}`;
  return "garage.source.owner_reported";
}
