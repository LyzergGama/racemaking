import type { TrackOption } from "./queries";
import type { SessionCategory } from "./lifecycle";
/** Options for the chosen category. The database already filtered by eligibility; this only selects the category's rows (RIDE has none). */
export const tracksFor = (options: TrackOption[], category: SessionCategory | ""): TrackOption[] =>
  category ? options.filter((o) => o.category === category) : [];
/** Select option label: venue, province, track configuration, length. */
export const trackLabel = (o: TrackOption): string =>
  `${o.venue_name} · ${o.province} · ${o.track_name}${o.length_m ? ` (${(o.length_m / 1000).toFixed(2)} km)` : ""}`;
