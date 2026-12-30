import { describe, expect, it, vi } from "vitest";
import type { JoinedSession } from "@/features/participation/model";
import type { OwnerSession } from "@/features/sessions/queries";
import { resolveSessionNavigationTarget, type SessionNavigationDeps } from "./sessionDestination";

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const VENUE_ID = "22222222-2222-4222-8222-222222222222";
const NOW = Date.parse("2026-12-30T10:00:00Z");
const FUTURE_END = "2026-12-30T14:00:00Z";
const PAST_END = "2026-12-30T09:00:00Z";

function makeOwnerSession(over: Partial<OwnerSession> = {}): OwnerSession {
  return {
    id: SESSION_ID,
    title: "Sunday Morning Ride Puncak",
    category: "convoy",
    status: "open",
    starts_at: "2026-12-30T11:00:00Z",
    ends_at: FUTURE_END,
    capacity: 12,
    area_label: "Bogor",
    venue: null,
    description: null,
    requirements: null,
    vehicle_kind: "motorcycle",
    destination_label: "Rest Area KM 38",
    residential_confirmed: false,
    created_at: "2026-12-29T00:00:00Z",
    updated_at: "2026-12-29T00:00:00Z",
    venue_id: null,
    meeting_point: { lat: -6.535, lng: 106.85 },
    ...over,
  };
}

function makeJoinedSession(over: Partial<JoinedSession> = {}): JoinedSession {
  return {
    id: SESSION_ID,
    title: "Sentul Open Track Day",
    category: "track_day",
    status: "open",
    startsAt: "2026-12-30T11:00:00Z",
    endsAt: FUTURE_END,
    capacity: 20,
    description: null,
    requirements: null,
    vehicleKind: "car",
    areaLabel: null,
    destinationLabel: null,
    venueId: VENUE_ID,
    venue: { name: "Sirkuit Internasional Sentul", province: "Jawa Barat" },
    organizer: { username: "org", alias: "Org" },
    meetingPoint: null,
    hasRoute: false,
    ...over,
  };
}

function makeDeps(over: Partial<SessionNavigationDeps> = {}): SessionNavigationDeps {
  return {
    isConfigured: () => true,
    getAuthenticatedUserId: vi.fn(async () => ({ userId: "44444444-4444-4444-8444-444444444444", failed: false })),
    getMySession: vi.fn(async () => ({ session: null, failed: false })),
    getJoinedSession: vi.fn(async () => ({ session: null, failed: false })),
    getVenuePoint: vi.fn(async () => ({ point: { lat: -6.5352, lng: 106.8581 }, failed: false })),
    nowMs: () => NOW,
    ...over,
  };
}

describe("resolveSessionNavigationTarget (server-side authorization & privacy)", () => {
  it("allows an authorized participant to navigate to a RIDE session private meeting point", async () => {
    const deps = makeDeps({
      getJoinedSession: vi.fn(async () => ({
        session: makeJoinedSession({
          title: "Night Meet Senayan",
          category: "meet_up",
          vehicleKind: "motorcycle",
          venueId: null,
          venue: null,
          meetingPoint: { lat: -6.2245, lng: 106.8019 },
          destinationLabel: "Parkir Timur",
        }),
        failed: false,
      })),
    });

    const res = await resolveSessionNavigationTarget(SESSION_ID, deps);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.target.role).toBe("participant");
    expect(res.target.source).toBe("meeting_point");
    expect(res.target.backHref).toBe(`/sessions/joined/${SESSION_ID}`);
    expect(res.target.defaultVehicleMode).toBe("motorcycle");
    expect(res.target.destination).toMatchObject({
      lat: -6.2245,
      lng: 106.8019,
      source: "session_meeting_point",
    });
    expect(deps.getVenuePoint).not.toHaveBeenCalled();
  });

  it("allows an authorized participant to navigate to a COMPETE session approved venue", async () => {
    const deps = makeDeps({
      getJoinedSession: vi.fn(async () => ({
        session: makeJoinedSession(),
        failed: false,
      })),
    });

    const res = await resolveSessionNavigationTarget(SESSION_ID, deps);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.target.role).toBe("participant");
    expect(res.target.source).toBe("venue");
    expect(res.target.defaultVehicleMode).toBe("car");
    expect(res.target.destination).toMatchObject({
      lat: -6.5352,
      lng: 106.8581,
      source: "session_venue",
    });
    expect(res.target.destination.label).toContain("Sirkuit Internasional Sentul");
    expect(deps.getVenuePoint).toHaveBeenCalledWith(VENUE_ID);
  });

  it("allows the organizer to navigate to both RIDE (meeting point) and COMPETE (approved venue) sessions", async () => {
    const rideDeps = makeDeps({
      getMySession: vi.fn(async () => ({ session: makeOwnerSession(), failed: false })),
    });
    const rideRes = await resolveSessionNavigationTarget(SESSION_ID, rideDeps);
    expect(rideRes.ok).toBe(true);
    if (rideRes.ok) {
      expect(rideRes.target.role).toBe("organizer");
      expect(rideRes.target.backHref).toBe(`/sessions/${SESSION_ID}`);
      expect(rideRes.target.source).toBe("meeting_point");
      expect(rideRes.target.destination.lat).toBe(-6.535);
      expect(rideRes.target.destination.lng).toBe(106.85);
    }

    const competeDeps = makeDeps({
      getMySession: vi.fn(async () => ({
        session: makeOwnerSession({
          title: "Sentul Time Attack",
          category: "track_session",
          status: "in_progress",
          meeting_point: null,
          venue_id: VENUE_ID,
          venue: { name: "Sirkuit Internasional Sentul", province: "Jawa Barat" },
          vehicle_kind: "car",
        }),
        failed: false,
      })),
    });
    const competeRes = await resolveSessionNavigationTarget(SESSION_ID, competeDeps);
    expect(competeRes.ok).toBe(true);
    if (competeRes.ok) {
      expect(competeRes.target.role).toBe("organizer");
      expect(competeRes.target.source).toBe("venue");
      expect(competeRes.target.destination.lat).toBe(-6.5352);
      expect(competeRes.target.destination.lng).toBe(106.8581);
    }
  });

  it("blocks unauthorized users with zero coordinates and zero existence oracle", async () => {
    const deps = makeDeps();
    const res = await resolveSessionNavigationTarget(SESSION_ID, deps);
    expect(res).toEqual({ ok: false, error: { reason: "unauthorized" } });
    expect(deps.getVenuePoint).not.toHaveBeenCalled();
  });

  it("blocks unauthenticated users without calling session RPCs", async () => {
    const deps = makeDeps({
      getAuthenticatedUserId: vi.fn(async () => ({ userId: null, failed: false })),
    });
    const res = await resolveSessionNavigationTarget(SESSION_ID, deps);
    expect(res).toEqual({ ok: false, error: { reason: "unauthenticated" } });
    expect(deps.getMySession).not.toHaveBeenCalled();
    expect(deps.getJoinedSession).not.toHaveBeenCalled();
  });

  it("rejects malformed session IDs without querying the database", async () => {
    const deps = makeDeps();
    const res = await resolveSessionNavigationTarget("-6.535,106.85", deps);
    expect(res).toEqual({ ok: false, error: { reason: "unauthorized" } });
    expect(deps.getAuthenticatedUserId).not.toHaveBeenCalled();
    expect(deps.getMySession).not.toHaveBeenCalled();
  });

  it("enforces strict ends_at expiry and non-live status guards for organizer and participant", async () => {
    const expiredOrg = await resolveSessionNavigationTarget(
      SESSION_ID,
      makeDeps({
        getMySession: vi.fn(async () => ({
          session: makeOwnerSession({ status: "in_progress", ends_at: PAST_END }),
          failed: false,
        })),
      }),
    );
    expect(expiredOrg).toEqual({ ok: false, error: { reason: "expired", backHref: `/sessions/${SESSION_ID}` } });

    const draftOrg = await resolveSessionNavigationTarget(
      SESSION_ID,
      makeDeps({
        getMySession: vi.fn(async () => ({
          session: makeOwnerSession({ status: "draft" }),
          failed: false,
        })),
      }),
    );
    expect(draftOrg).toEqual({ ok: false, error: { reason: "unavailable", backHref: `/sessions/${SESSION_ID}` } });

    const expiredPart = await resolveSessionNavigationTarget(
      SESSION_ID,
      makeDeps({
        getJoinedSession: vi.fn(async () => ({
          session: makeJoinedSession({ endsAt: PAST_END }),
          failed: false,
        })),
      }),
    );
    expect(expiredPart).toEqual({
      ok: false,
      error: { reason: "expired", backHref: `/sessions/joined/${SESSION_ID}` },
    });
  });

  it("reports missing_destination when neither meeting_point nor venue location is available", async () => {
    const deps = makeDeps({
      getMySession: vi.fn(async () => ({
        session: makeOwnerSession({ meeting_point: null, venue_id: null }),
        failed: false,
      })),
    });
    const res = await resolveSessionNavigationTarget(SESSION_ID, deps);
    expect(res).toEqual({
      ok: false,
      error: { reason: "missing_destination", backHref: `/sessions/${SESSION_ID}` },
    });
  });

  it("fails closed with load_failed when Supabase is unconfigured or queries error", async () => {
    const unconfigured = await resolveSessionNavigationTarget(
      SESSION_ID,
      makeDeps({ isConfigured: () => false }),
    );
    expect(unconfigured).toEqual({ ok: false, error: { reason: "load_failed" } });

    const venueErr = await resolveSessionNavigationTarget(
      SESSION_ID,
      makeDeps({
        getJoinedSession: vi.fn(async () => ({ session: makeJoinedSession(), failed: false })),
        getVenuePoint: vi.fn(async () => ({ point: null, failed: true })),
      }),
    );
    expect(venueErr).toEqual({
      ok: false,
      error: { reason: "load_failed", backHref: `/sessions/joined/${SESSION_ID}` },
    });
  });
});
