/** Mirrors public.session_status, session_group() and the M1 triggers/grants. The database stays the authority; this only decides which controls to show. */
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

/** full = every editable column (draft); wording = title, description, requirements; none = read-only. Matches sessions_before_update. */
export type EditScope = "full" | "wording" | "none";
export const editScope = (s: SessionStatus): EditScope => (s === "draft" ? "full" : isTerminal(s) ? "none" : "wording");
export const canPublish = (s: SessionStatus) => s === "draft"; // draft -> published only; `open` belongs to Phase 6
export const canComplete = (s: SessionStatus) => s === "in_progress"; // in_progress -> completed (M8-1)
export const canCancel = (s: SessionStatus) => !isTerminal(s);
export const canDelete = (s: SessionStatus) => s === "draft"; // sessions_delete_own_draft

/** Route rule per category (M5). Mirrors routes_session_link_guard and sessions_before_update; the database stays the authority. */
export type RoutePolicy = "required" | "optional" | "prohibited";
export const routePolicy = (c: SessionCategory): RoutePolicy => (c === "convoy" ? "required" : c === "community_event" ? "optional" : "prohibited");
/** Linking and unlinking are only possible in these statuses (link_route_to_session / unlink_route allow more for unlinking, but only these are offered). */
export const canEditRoute = (c: SessionCategory, s: SessionStatus) => routePolicy(c) !== "prohibited" && (s === "draft" || s === "published" || s === "open" || s === "full");
/** A convoy cannot be published until a route is linked. */
export const publishBlockedByRoute = (c: SessionCategory, hasRoute: boolean) => routePolicy(c) === "required" && !hasRoute;

/** Dashboard filters. Each status belongs to exactly one filter. */
export const FILTERS = ["draft", "live", "running", "past"] as const;
export type StatusFilter = (typeof FILTERS)[number];
const FILTER_OF: Record<SessionStatus, StatusFilter> = { draft: "draft", published: "live", open: "live", full: "live", in_progress: "running", completed: "past", cancelled: "past", expired: "past" };
export const filterOf = (s: SessionStatus): StatusFilter => FILTER_OF[s];
export const isFilter = (v: unknown): v is StatusFilter => (FILTERS as readonly unknown[]).includes(v);
