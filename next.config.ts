import createNextIntlPlugin from "next-intl/plugin";
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
// Photos are uploaded through Server Actions (raw cap 10 MB, see lib/images/process.ts).
// Owner-private session pages render precise coordinates and must never sit in a shared or browser cache.
const noStore = [{ key: "Cache-Control", value: "private, no-store, max-age=0" }];
export default withNextIntl({
  devIndicators: false,
  experimental: { serverActions: { bodySizeLimit: "12mb" } },
  async headers() {
    return ["/sessions", "/sessions/:path*", "/create", "/navigate", "/api/navigation/:path*", "/api/places/:path*"].map((source) => ({
      source,
      headers: noStore,
    }));
  },
});
