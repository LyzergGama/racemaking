// Typed environment loader. Names only; no vendor names in components.
// NEXT_PUBLIC_* values are visible in the browser: map keys must be origin-restricted at the provider.
const optional = (v: string | undefined) => (v && v.length > 0 ? v : undefined);
export const env = {
  mapStyleUrl: optional(process.env.NEXT_PUBLIC_MAP_STYLE_URL),
  mapApiKey: optional(process.env.NEXT_PUBLIC_MAP_API_KEY),
  mapApiKeyParam: optional(process.env.NEXT_PUBLIC_MAP_API_KEY_PARAM) ?? "key",
  mapAttribution: optional(process.env.NEXT_PUBLIC_MAP_ATTRIBUTION),
  mapLogoUrl: optional(process.env.NEXT_PUBLIC_MAP_LOGO_URL),
  mapLogoLink: optional(process.env.NEXT_PUBLIC_MAP_LOGO_LINK),
  supabaseUrl: optional(process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: optional(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  siteUrl: optional(process.env.NEXT_PUBLIC_SITE_URL) ?? "http://localhost:3000",
} as const;
export const backendConfigured = Boolean(env.supabaseUrl && env.supabaseAnonKey);
