/** Mirrors the M6-A enums and venue_transition_allowed(). The database is the authority; this only decides which controls to show. */
export const LIFECYCLES = ["draft", "under_review", "approved", "rejected", "suspended", "archived"] as const;
export type VenueLifecycle = (typeof LIFECYCLES)[number];
export const VERIFICATIONS = ["unverified", "partially_verified", "verified"] as const;
export type VenueVerification = (typeof VERIFICATIONS)[number];
export const VENUE_TYPES = ["circuit", "karting_track", "drag_strip", "off_road_track", "multi_use", "other"] as const;
export type VenueType = (typeof VENUE_TYPES)[number];
export const DISCIPLINES = ["road_racing", "karting", "drag_racing", "drifting", "motocross", "supermoto", "rally", "autocross", "time_attack", "off_road", "other"] as const;
export type Discipline = (typeof DISCIPLINES)[number];
export const LINK_KINDS = ["official", "verification_source"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

const has = <T extends readonly string[]>(list: T) => (v: unknown): v is T[number] => (list as readonly unknown[]).includes(v);
export const isLifecycle = has(LIFECYCLES);
export const isVerification = has(VERIFICATIONS);
export const isVenueType = has(VENUE_TYPES);
export const isDiscipline = has(DISCIPLINES);
export const isLinkKind = has(LINK_KINDS);

export const TRANSITIONS: Record<VenueLifecycle, readonly VenueLifecycle[]> = {
  draft: ["under_review", "archived"],
  under_review: ["approved", "rejected", "draft", "archived"],
  approved: ["suspended", "archived"],
  rejected: ["draft", "archived"],
  suspended: ["under_review", "archived"],
  archived: [],
};
export const nextStatuses = (s: VenueLifecycle): readonly VenueLifecycle[] => TRANSITIONS[s];
/** Rejecting, suspending and archiving need a written reason. */
export const reasonRequired = (to: VenueLifecycle) => to === "rejected" || to === "suspended" || to === "archived";
/** Archived venues are frozen (descriptive fields, links and status). */
export const isEditable = (s: VenueLifecycle) => s !== "archived";
/** Approval needs full verification (the database also requires a recorded verification source). */
export const canApprove = (v: VenueVerification) => v === "verified";
