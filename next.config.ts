import createNextIntlPlugin from "next-intl/plugin";
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
// Photos are uploaded through Server Actions (raw cap 10 MB, see lib/images/process.ts).
export default withNextIntl({ devIndicators: false, experimental: { serverActions: { bodySizeLimit: "12mb" } } });
