export const formatKm = (meters: number) => `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format(meters / 1000)} km`;
/** Date and time for a public session preview, in the viewer's own time zone (client-only: results arrive after mount, so there is no hydration mismatch). */
export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }).format(new Date(iso));
