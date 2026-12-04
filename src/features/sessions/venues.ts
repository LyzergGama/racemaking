import { groupOf, type SessionCategory } from "./lifecycle";
import type { VenueOption } from "./queries";
/** Venues the organizer may pick for a category: verified (already filtered upstream), a closed course, and permitting that exact category. Mirrors sessions_before_insert. */
export const venuesFor = (venues: VenueOption[], category: SessionCategory | ""): VenueOption[] =>
  category && groupOf(category) === "compete" ? venues.filter((v) => v.is_closed_course && v.permitted_event_types.includes(category)) : [];
