import { beforeEach, describe, expect, it, vi } from "vitest";

// Regression (Sentul Kecil): the COMPETE form must receive the approved_venues id and track id that list_session_track_options returns,
// and a draft must be inserted with exactly those two ids.
const AV = "4a803aee-833f-46e6-9b49-c0406d167d0a", TR = "57b6fe4e-69ea-4dd5-9375-1cf28dccd41d";
const rpcCalls: [string, unknown][] = []; const inserts: unknown[] = [];
let rows: Record<string, unknown[]> = {};
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async (fn: string, a: { p_category: string }) => { rpcCalls.push([fn, a]); return { data: rows[a.p_category] ?? [], error: null }; },
    from: () => ({ insert: (v: unknown) => { inserts.push(v); return { select: () => ({ single: async () => ({ data: { id: "s1" }, error: null }) }) }; } }),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw Object.assign(new Error(to), { to }); } }));
vi.mock("@/lib/rate-limit", () => ({ rateLimiter: { check: async () => ({ allowed: true }) } }));

import { listTrackOptions } from "./queries";
import { createSessionDraft } from "./actions";
import { tracksFor, trackLabel } from "./tracks";
const row = { o_approved_venue_id: AV, o_venue_name: "Sentul Kecil", o_province: "Jawa Barat", o_track_id: TR, o_track_name: "Sentul Kecil Karting", o_discipline: "karting", o_layout_kind: "closed_circuit", o_direction: "counterclockwise", o_length_m: 1234 };
beforeEach(() => { rpcCalls.length = 0; inserts.length = 0; rows = { track_session: [row], track_day: [row] }; });

describe("listTrackOptions", () => {
  it("asks the database once per COMPETE category and nothing for RIDE categories", async () => {
    await listTrackOptions();
    expect(rpcCalls.map(([f, a]) => `${f}:${(a as { p_category: string }).p_category}`).sort()).toEqual(["list_session_track_options:drag_event", "list_session_track_options:track_day", "list_session_track_options:track_session"]);
  });
  it("maps the database rows to the venue id and track id the form submits, per category", async () => {
    const { options, failed } = await listTrackOptions();
    expect(failed).toBe(false);
    expect(options.map((o) => [o.category, o.approved_venue_id, o.track_id]).sort()).toEqual([["track_day", AV, TR], ["track_session", AV, TR]]);
    expect(tracksFor(options, "drag_event")).toEqual([]);
    expect(trackLabel(tracksFor(options, "track_session")[0])).toBe("Sentul Kecil · Jawa Barat · Sentul Kecil Karting (1.23 km)");
  });
  it("an empty database answer is an empty list, not a failure; an error is a failure", async () => {
    rows = {};
    expect(await listTrackOptions()).toEqual({ options: [], failed: false });
  });
});

describe("createSessionDraft with the picker's ids", () => {
  const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };
  const base = { title: "Track day", category: "track_day", tz: "WIB", startDate: "2027-01-10", startTime: "09:00", endDate: "2027-01-10", endTime: "12:00", capacity: "20", description: "", requirements: "", vehicleKind: "", venueId: AV, trackId: TR };
  it("inserts venue_id and track_configuration_id exactly as chosen, with no meeting point", async () => {
    await expect(createSessionDraft({}, fd(base))).rejects.toMatchObject({ to: "/sessions/s1" });
    expect(inserts[0]).toMatchObject({ category: "track_day", venue_id: AV, track_configuration_id: TR, meeting_point: null });
  });
  it("refuses to submit without a track or venue, before touching the database", async () => {
    expect(await createSessionDraft({}, fd({ ...base, trackId: "" }))).toMatchObject({ field: "trackId" });
    expect(await createSessionDraft({}, fd({ ...base, venueId: "" }))).toMatchObject({ field: "trackId" });
    expect(inserts).toHaveLength(0);
  });
});
