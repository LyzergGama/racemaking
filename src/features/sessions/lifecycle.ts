/** Mirrors public.session_status, session_group(), session_kind and triggers/grants. The database stays the authority; this only decides which controls to show. */
export const STATUSES = ["draft", "published", "open", "full", "in_progress", "completed", "cancelled", "expired"] as const;
export type SessionStatus = (typeof STATUSES)[number];
export const isStatus = (v: unknown): v is SessionStatus => (STATUSES as readonly unknown[]).includes(v);
const TERMINAL: readonly SessionStatus[] = ["completed", "cancelled", "expired"];
export const isTerminal = (s: SessionStatus) => TERMINAL.includes(s);

export const RIDE_CATEGORIES = ["meet_up", "convoy", "community_event"] as const;
export const COMPETE_CATEGORIES = ["track_session", "drag_event", "track_day"] as const;
export type SessionCategory = (typeof RIDE_CATEGORIES)[number] | (typeof COMPETE_CATEGORIES)[number];
export type SessionGroup = "ride" | "compete";
export const groupOf = (c: SessionCategory): SessionGroup => ((COMPETE_CATEGORIES as readonly string[]).includes(c) ? "compete" : "ride");
export const isCategory = (v: unknown): v is SessionCategory => [...RIDE_CATEGORIES, ...COMPETE_CATEGORIES].includes(v as SessionCategory);

// Revamped 9-type Session Taxonomy (ADR 0022)
export const RIDE_KINDS = ["meet_up", "group_ride", "community_event", "touring", "premium_event"] as const;
export const RACE_KINDS = ["track_day_solo", "track_day_multiplayer", "drag_race_solo", "drag_race_multiplayer"] as const;
export const ALL_SESSION_KINDS = [...RIDE_KINDS, ...RACE_KINDS] as const;
export type RideSessionKind = (typeof RIDE_KINDS)[number];
export type RaceSessionKind = (typeof RACE_KINDS)[number];
export type SessionKind = RideSessionKind | RaceSessionKind;

export const isSessionKind = (v: unknown): v is SessionKind =>
  (ALL_SESSION_KINDS as readonly unknown[]).includes(v);

export const sessionKindGroup = (k: SessionKind): SessionGroup =>
  (RACE_KINDS as readonly string[]).includes(k) ? "compete" : "ride";

export const isSoloKind = (k: SessionKind): boolean =>
  k === "track_day_solo" || k === "drag_race_solo";

export const isTrackDayKind = (k: SessionKind): boolean =>
  k === "track_day_solo" || k === "track_day_multiplayer";

export const isDragRaceKind = (k: SessionKind): boolean =>
  k === "drag_race_solo" || k === "drag_race_multiplayer";

export const isTouringKind = (k: SessionKind): boolean => k === "touring";
export const isPremiumKind = (k: SessionKind): boolean => k === "premium_event";

export function sessionKindToCategory(k: SessionKind): SessionCategory {
  switch (k) {
    case "meet_up":
      return "meet_up";
    case "group_ride":
    case "touring":
      return "convoy";
    case "community_event":
    case "premium_event":
      return "community_event";
    case "track_day_solo":
    case "track_day_multiplayer":
      return "track_day";
    case "drag_race_solo":
    case "drag_race_multiplayer":
      return "drag_event";
  }
}

export function categoryToSessionKind(c: SessionCategory): SessionKind {
  switch (c) {
    case "meet_up":
      return "meet_up";
    case "convoy":
      return "group_ride";
    case "community_event":
      return "community_event";
    case "track_day":
    case "track_session":
      return "track_day_multiplayer";
    case "drag_event":
      return "drag_race_multiplayer";
  }
}

/** full = every editable column (draft); wording = title, description, requirements; none = read-only. Matches sessions_before_update. */
export type EditScope = "full" | "wording" | "none";
export const editScope = (s: SessionStatus): EditScope => (s === "draft" ? "full" : isTerminal(s) ? "none" : "wording");
export const canPublish = (s: SessionStatus) => s === "draft"; // draft -> published only; `open` belongs to Phase 6
export const canComplete = (s: SessionStatus) => s === "in_progress"; // in_progress -> completed (M8-1)
export const canCancel = (s: SessionStatus) => !isTerminal(s);
export const canDelete = (s: SessionStatus) => s === "draft"; // sessions_delete_own_draft

/** Route rule per category (M5) and per session_kind (ADR 0022). Mirrors DB guards; the database stays the authority. */
export type RoutePolicy = "required" | "optional" | "prohibited";
export const routePolicy = (c: SessionCategory): RoutePolicy => (c === "convoy" ? "required" : c === "community_event" ? "optional" : "prohibited");
export const routePolicyForKind = (k: SessionKind): RoutePolicy =>
  k === "group_ride" || k === "touring"
    ? "required"
    : k === "community_event" || k === "premium_event"
      ? "optional"
      : "prohibited";

/** Linking and unlinking are only possible in these statuses (link_route_to_session / unlink_route allow more for unlinking, but only these are offered). */
export const canEditRoute = (c: SessionCategory, s: SessionStatus) => routePolicy(c) !== "prohibited" && (s === "draft" || s === "published" || s === "open" || s === "full");
/** A convoy/group ride/touring cannot be published until a route is linked. */
export const publishBlockedByRoute = (c: SessionCategory, hasRoute: boolean) => routePolicy(c) === "required" && !hasRoute;

/** Dashboard filters. Each status belongs to exactly one filter. */
export const FILTERS = ["draft", "live", "running", "past"] as const;
export type StatusFilter = (typeof FILTERS)[number];
const FILTER_OF: Record<SessionStatus, StatusFilter> = { draft: "draft", published: "live", open: "live", full: "live", in_progress: "running", completed: "past", cancelled: "past", expired: "past" };
export const filterOf = (s: SessionStatus): StatusFilter => FILTER_OF[s];
export const isFilter = (v: unknown): v is StatusFilter => (FILTERS as readonly unknown[]).includes(v);
