import { DIRECTIONS_STATUSES, directionsVisible, hasEnded } from "@/features/directions/access";
import { resolveDestination } from "@/features/directions/directionsUrl";
import { getVenuePoint, serverNowMs } from "@/features/directions/queries";
import { getJoinedSession } from "@/features/participation/queries";
import { getMySession } from "@/features/sessions/queries";
import { idSchema } from "@/features/sessions/schema";
import { env } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import type { SessionNavigationError, SessionNavigationTarget, VehicleMode } from "./types";

export type SessionNavigationResolution =
  | { ok: true; target: SessionNavigationTarget }
  | { ok: false; error: SessionNavigationError };

export type SessionNavigationDeps = {
  isConfigured: () => boolean;
  getAuthenticatedUserId: () => Promise<{ userId: string | null; failed: boolean }>;
  getMySession: typeof getMySession;
  getJoinedSession: typeof getJoinedSession;
  getVenuePoint: typeof getVenuePoint;
  nowMs: () => number;
};

const defaultDeps: SessionNavigationDeps = {
  isConfigured: () => Boolean(env.supabaseUrl && env.supabaseAnonKey),
  getAuthenticatedUserId: async () => {
    try {
      const supabase = await createClient();
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      if (error) return { userId: null, failed: false };
      return { userId: user?.id ?? null, failed: false };
    } catch {
      return { userId: null, failed: true };
    }
  },
  getMySession,
  getJoinedSession,
  getVenuePoint,
  nowMs: serverNowMs,
};

function buildSafeDestinationLabel(
  title: string,
  source: "meeting_point" | "venue",
  venueName: string | null | undefined,
  destinationLabel: string | null | undefined,
): string {
  const cleanTitle = title.trim();
  const cleanVenue = (venueName ?? "").trim();
  const cleanDest = (destinationLabel ?? "").trim();
  let label = cleanTitle;
  if (source === "venue" && cleanVenue) {
    label = `${cleanVenue} · ${cleanTitle}`;
  } else if (cleanDest) {
    label = `${cleanTitle} · ${cleanDest}`;
  }
  return (label || "Lokasi sesi").slice(0, 300);
}

function mapSessionVehicleKind(kind: "car" | "motorcycle" | null | undefined): VehicleMode | undefined {
  if (kind === "car") return "car";
  if (kind === "motorcycle") return "motorcycle";
  return undefined;
}

/**
 * Server-only authorized destination resolver for `/navigate?session=<uuid>`.
 *
 * Security & privacy invariants:
 *   - Reuses existing owner-only (`get_my_session`) and active-participant-only (`get_joined_session`) RPCs
 *     plus verified-only `approved_venues.location` — zero new SQL grants or weakened RLS.
 *   - Never exposes precise coordinates to unauthenticated, unauthorized, removed, pending, or expired callers.
 *   - Preserves strict `ends_at` expiry for both COMPETE and RIDE sessions.
 *   - Produces no session-existence oracle when unauthorized (no title, coordinates, or private back link).
 */
export async function resolveSessionNavigationTarget(
  rawSessionId: string,
  deps: SessionNavigationDeps = defaultDeps,
): Promise<SessionNavigationResolution> {
  const sessionId = rawSessionId.trim();
  if (!idSchema.safeParse(sessionId).success) {
    return { ok: false, error: { reason: "unauthorized" } };
  }

  if (!deps.isConfigured()) {
    return { ok: false, error: { reason: "load_failed" } };
  }

  const auth = await deps.getAuthenticatedUserId();
  if (auth.failed) {
    return { ok: false, error: { reason: "load_failed" } };
  }
  if (!auth.userId) {
    return { ok: false, error: { reason: "unauthenticated" } };
  }

  const [mine, joined] = await Promise.all([deps.getMySession(sessionId), deps.getJoinedSession(sessionId)]);
  const now = deps.nowMs();

  // 1. Organizer path (owner-scoped get_my_session)
  if (mine.session) {
    const s = mine.session;
    const backHref = `/sessions/${s.id}`;
    if (!directionsVisible(s.status, s.ends_at, now)) {
      const reason = DIRECTIONS_STATUSES.includes(s.status) && hasEnded(s.ends_at, now) ? "expired" : "unavailable";
      return { ok: false, error: { reason, backHref } };
    }

    const venue = !s.meeting_point && s.venue_id ? await deps.getVenuePoint(s.venue_id) : { point: null, failed: false };
    if (venue.failed) {
      return { ok: false, error: { reason: "load_failed", backHref } };
    }

    const resolved = resolveDestination(s.meeting_point, venue.point);
    if (!resolved) {
      return { ok: false, error: { reason: "missing_destination", backHref } };
    }

    return {
      ok: true,
      target: {
        sessionId: s.id,
        role: "organizer",
        sessionTitle: s.title,
        backHref,
        endsAt: s.ends_at,
        serverNow: now,
        source: resolved.source,
        defaultVehicleMode: mapSessionVehicleKind(s.vehicle_kind),
        destination: {
          label: buildSafeDestinationLabel(s.title, resolved.source, s.venue?.name, s.destination_label),
          lat: resolved.point.lat,
          lng: resolved.point.lng,
          source: resolved.source === "meeting_point" ? "session_meeting_point" : "session_venue",
        },
      },
    };
  }

  // 2. Active participant path (strictly active membership + open/full/in_progress + ends_at > now() in DB)
  if (joined.session) {
    const s = joined.session;
    const backHref = `/sessions/joined/${s.id}`;
    if (!directionsVisible(s.status, s.endsAt, now)) {
      const reason = DIRECTIONS_STATUSES.includes(s.status) && hasEnded(s.endsAt, now) ? "expired" : "unavailable";
      return { ok: false, error: { reason, backHref } };
    }

    const venue = !s.meetingPoint && s.venueId ? await deps.getVenuePoint(s.venueId) : { point: null, failed: false };
    if (venue.failed) {
      return { ok: false, error: { reason: "load_failed", backHref } };
    }

    const resolved = resolveDestination(s.meetingPoint, venue.point);
    if (!resolved) {
      return { ok: false, error: { reason: "missing_destination", backHref } };
    }

    return {
      ok: true,
      target: {
        sessionId: s.id,
        role: "participant",
        sessionTitle: s.title,
        backHref,
        endsAt: s.endsAt,
        serverNow: now,
        source: resolved.source,
        defaultVehicleMode: mapSessionVehicleKind(s.vehicleKind),
        destination: {
          label: buildSafeDestinationLabel(s.title, resolved.source, s.venue?.name, s.destinationLabel),
          lat: resolved.point.lat,
          lng: resolved.point.lng,
          source: resolved.source === "meeting_point" ? "session_meeting_point" : "session_venue",
        },
      },
    };
  }

  // 3. Neither organizer nor authorized active participant (fail closed, zero existence oracle)
  if (mine.failed || joined.failed) {
    return { ok: false, error: { reason: "load_failed" } };
  }
  return { ok: false, error: { reason: "unauthorized" } };
}
