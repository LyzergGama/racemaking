import { env } from "@/lib/env";
export type MapProviderConfig = { styleUrl: string; attribution?: string; logo?: { src: string; href?: string } };
type Src = Pick<typeof env, "mapStyleUrl" | "mapApiKey" | "mapApiKeyParam" | "mapAttribution" | "mapLogoUrl" | "mapLogoLink">;
const httpUrl = (s: string | undefined) => { try { const u = new URL(s ?? ""); return u.protocol === "https:" || u.protocol === "http:" ? u : null; } catch { return null; } };
/** The only place that knows how a style URL and key are assembled. Components never see a provider name. */
export function resolveMapProvider(e: Src = env): MapProviderConfig | null {
  const url = httpUrl(e.mapStyleUrl);
  if (!url) return null;
  if (e.mapApiKey && !url.searchParams.has(e.mapApiKeyParam)) url.searchParams.set(e.mapApiKeyParam, e.mapApiKey);
  const logo = httpUrl(e.mapLogoUrl);
  const href = httpUrl(e.mapLogoLink);
  return { styleUrl: url.toString(), attribution: e.mapAttribution, ...(logo ? { logo: { src: logo.toString(), href: href?.toString() } } : {}) };
}
