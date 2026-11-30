// Typed environment loader. Names only; no vendor names. Phase 1 needs no values.
const optional = (v: string | undefined) => (v && v.length > 0 ? v : undefined);
export const env = {
  mapStyleUrl: optional(process.env.NEXT_PUBLIC_MAP_STYLE_URL),
  mapAttribution: optional(process.env.NEXT_PUBLIC_MAP_ATTRIBUTION),
} as const;
