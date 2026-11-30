// Typed environment loader. Names only; no vendor names in components.
const optional = (v: string | undefined) => (v && v.length > 0 ? v : undefined);
export const env = {
  mapStyleUrl: optional(process.env.NEXT_PUBLIC_MAP_STYLE_URL),
  mapAttribution: optional(process.env.NEXT_PUBLIC_MAP_ATTRIBUTION),
  supabaseUrl: optional(process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: optional(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  siteUrl: optional(process.env.NEXT_PUBLIC_SITE_URL) ?? "http://localhost:3000",
} as const;
export const backendConfigured = Boolean(env.supabaseUrl && env.supabaseAnonKey);
