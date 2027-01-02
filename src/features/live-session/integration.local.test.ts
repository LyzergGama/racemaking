import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseGlobalPremiumResponse } from "@/features/map/discovery/premium";
import { DriveTelemetryEngine } from "@/features/telemetry/engine";
import { parseDriveDetail, parseDriveList } from "@/features/telemetry/types";
import { RouteMonitorEngine } from "./monitoring";
import { parseSessionRoster } from "./types";

/**
 * Full-stack local Supabase + PostgreSQL/PostGIS integration test covering:
 *   1. Session System Revamp (Touring checkpoints, Global Premium Events >100km, payment_status=coming_soon)
 *   2. Garage Vehicle Integration (default vehicle, mandatory selection on join, vehicle switching, historical snapshot preservation after Garage deletion)
 *   3. Live Session Tracking & Route Monitoring (simultaneous multi-participant updates, PostGIS route progress, off-route/behind alert cooldown deduplication, leaving/revocation/expiry cleanup)
 *   4. Drive Telemetry (DriveTelemetryEngine -> save_drive_recording -> list_my_drives -> get_my_drive -> owner-private isolation -> delete_my_drive)
 *
 * Strictly refuses to run against any non-localhost URL (never touches cloud DB).
 */

type LocalEnv = {
  apiUrl: string;
  dbUrl: string;
  anonKey: string;
  serviceKey: string;
};

function loadLocalSupabaseEnv(): LocalEnv {
  const fromEnv: Partial<LocalEnv> = {
    apiUrl: process.env.LOCAL_SUPABASE_URL,
    dbUrl: process.env.LOCAL_PGURL,
    anonKey: process.env.LOCAL_SUPABASE_ANON_KEY,
    serviceKey: process.env.LOCAL_SUPABASE_SERVICE_KEY,
  };
  if (!fromEnv.apiUrl || !fromEnv.dbUrl || !fromEnv.anonKey || !fromEnv.serviceKey) {
    const raw = execFileSync("npx", ["supabase", "status", "-o", "env"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const parsed: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m) parsed[m[1]] = m[2].replace(/^"|"$/g, "");
    }
    fromEnv.apiUrl ??= parsed.API_URL;
    fromEnv.dbUrl ??= parsed.DB_URL;
    fromEnv.anonKey ??= parsed.ANON_KEY ?? parsed.PUBLISHABLE_KEY;
    fromEnv.serviceKey ??= parsed.SERVICE_ROLE_KEY ?? parsed.SECRET_KEY;
  }
  if (!fromEnv.apiUrl || !fromEnv.dbUrl || !fromEnv.anonKey || !fromEnv.serviceKey) {
    throw new Error("Local Supabase is not running. Start it with `npm run db:start`.");
  }
  const apiHost = new URL(fromEnv.apiUrl).hostname;
  const dbHost = new URL(fromEnv.dbUrl).hostname;
  if ((apiHost !== "127.0.0.1" && apiHost !== "localhost") || (dbHost !== "127.0.0.1" && dbHost !== "localhost")) {
    throw new Error(`Refusing to run against non-local host (${apiHost} / ${dbHost})`);
  }
  return fromEnv as LocalEnv;
}

const PASSWORD = "LocalIntegrationPassword!90";
const EMAILS = {
  org: "ii90_org@local.test",
  r1: "ii90_r1@local.test",
  r2: "ii90_r2@local.test",
  emptyGarage: "ii90_empty@local.test",
};

function runPsql(dbUrl: string, sql: string): string {
  return execFileSync("psql", [dbUrl, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function cleanupFixtures(dbUrl: string): void {
  runPsql(
    dbUrl,
    `
    delete from public.drive_recordings where user_id in (select id from auth.users where email like 'ii90_%@local.test');
    delete from public.session_live_locations where user_id in (select id from auth.users where email like 'ii90_%@local.test');
    delete from public.sessions where organizer_id in (select id from auth.users where email like 'ii90_%@local.test');
    delete from public.routes where owner_id in (select id from auth.users where email like 'ii90_%@local.test');
    delete from public.vehicles where owner_id in (select id from auth.users where email like 'ii90_%@local.test');
    delete from auth.users where email like 'ii90_%@local.test';
    `,
  );
}

async function signInAs(env: LocalEnv, email: string): Promise<SupabaseClient> {
  const client = createClient(env.apiUrl, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`Failed sign in for ${email}: ${error.message}`);
  return client;
}

describe("Live Session, Session Revamp + Garage & Drive Telemetry (local Supabase)", () => {
  let env: LocalEnv;
  let orgClient: SupabaseClient;
  let r1Client: SupabaseClient;
  let r2Client: SupabaseClient;
  let emptyClient: SupabaseClient;
  let anonClient: SupabaseClient;

  let orgId = "";
  let r1Id = "";
  let r2Id = "";
  let r1BikeId = "";
  let r1CarId = "";
  let r2BikeId = "";
  let touringSessionId = "";
  let premiumSessionId = "";

  const PLANNED_ROUTE: [number, number][] = [
    [106.82, -6.2],
    [106.82, -6.21],
    [106.82, -6.22],
  ];

  beforeAll(async () => {
    env = loadLocalSupabaseEnv();
    cleanupFixtures(env.dbUrl);

    const admin = createClient(env.apiUrl, env.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const created: Record<string, string> = {};
    for (const [key, email] of Object.entries(EMAILS)) {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: PASSWORD,
        email_confirm: true,
        user_metadata: { username: `ii90_${key}` },
      });
      if (error || !data.user) throw new Error(`createUser(${email}) failed: ${error?.message}`);
      created[key] = data.user.id;
    }

    orgId = created.org;
    r1Id = created.r1;
    r2Id = created.r2;

    // Seed storage objects + Garage vehicles for r1 (2 vehicles) and r2 (1 vehicle); emptyGarage has 0 vehicles
    const p1 = `${r1Id}/${randomUUID()}.webp`;
    const p2 = `${r1Id}/${randomUUID()}.webp`;
    const p3 = `${r2Id}/${randomUUID()}.webp`;
    runPsql(
      env.dbUrl,
      `
      insert into storage.objects (bucket_id, name) values
        ('vehicle-photos', '${p1}'),
        ('vehicle-photos', '${p2}'),
        ('vehicle-photos', '${p3}');
      `,
    );
    r1BikeId = runPsql(
      env.dbUrl,
      `insert into public.vehicles (owner_id, kind, make, model, year, cover_photo_path)
       values ('${r1Id}', 'motorcycle', 'Kawasaki', 'ZX-6R', 2024, '${p1}') returning id;`,
    );
    r1CarId = runPsql(
      env.dbUrl,
      `insert into public.vehicles (owner_id, kind, make, model, year, cover_photo_path)
       values ('${r1Id}', 'car', 'Subaru', 'BRZ', 2023, '${p2}') returning id;`,
    );
    r2BikeId = runPsql(
      env.dbUrl,
      `insert into public.vehicles (owner_id, kind, make, model, year, cover_photo_path)
       values ('${r2Id}', 'motorcycle', 'Yamaha', 'MT-09', 2024, '${p3}') returning id;`,
    );

    // Organizer saved route
    const routeId = runPsql(
      env.dbUrl,
      `insert into public.routes (owner_id, title, geometry, waypoints)
       values ('${orgId}', 'II90 Sudirman Loop',
         'SRID=4326;LINESTRING(106.820 -6.200, 106.820 -6.210, 106.820 -6.220)',
         '[{"lat":-6.200,"lng":106.820},{"lat":-6.210,"lng":106.820},{"lat":-6.220,"lng":106.820}]'::jsonb)
       returning id;`,
    );

    orgClient = await signInAs(env, EMAILS.org);
    r1Client = await signInAs(env, EMAILS.r1);
    r2Client = await signInAs(env, EMAILS.r2);
    emptyClient = await signInAs(env, EMAILS.emptyGarage);
    anonClient = createClient(env.apiUrl, env.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // R1 sets ZX-6R as default vehicle via real RPC
    const defRes = await r1Client.rpc("set_default_vehicle", { p_vehicle_id: r1BikeId });
    expect(defRes.error).toBeNull();

    // Organizer creates a Touring session with checkpoints + links route + publishes + opens
    const startSoon = new Date(Date.now() + 30 * 60_000).toISOString();
    const endLater = new Date(Date.now() + 4 * 3600_000).toISOString();
    const tIns = await orgClient
      .from("sessions")
      .insert({
        title: "II90 Touring Selatan",
        category: "convoy",
        session_kind: "touring",
        starts_at: startSoon,
        ends_at: endLater,
        capacity: 10,
        meeting_point: "SRID=4326;POINT(106.820 -6.200)",
        residential_confirmed: true,
        touring_checkpoints: [
          { name: "Rest Area KM 57", lat: -6.35, lng: 107.3, note: "Refuel" },
          { name: "Puncak Pass", lat: -6.7, lng: 106.99 },
        ],
      })
      .select("id")
      .single();
    expect(tIns.error).toBeNull();
    touringSessionId = tIns.data!.id;

    expect((await orgClient.rpc("link_route_to_session", { p_route_id: routeId, p_session_id: touringSessionId })).error).toBeNull();
    expect((await orgClient.rpc("transition_session", { p_id: touringSessionId, p_to: "published" })).error).toBeNull();
    expect((await orgClient.rpc("transition_session", { p_id: touringSessionId, p_to: "open" })).error).toBeNull();

    // Organizer creates a Premium Event in Bali (>950 km from Jakarta) with route optional & payment coming_soon
    const pIns = await orgClient
      .from("sessions")
      .insert({
        title: "II90 Bali Motorsport Week",
        category: "community_event",
        session_kind: "premium_event",
        starts_at: new Date(Date.now() + 48 * 3600_000).toISOString(),
        ends_at: new Date(Date.now() + 54 * 3600_000).toISOString(),
        capacity: 200,
        meeting_point: "SRID=4326;POINT(115.21 -8.65)",
        residential_confirmed: true,
      })
      .select("id")
      .single();
    expect(pIns.error).toBeNull();
    premiumSessionId = pIns.data!.id;
    expect((await orgClient.rpc("transition_session", { p_id: premiumSessionId, p_to: "published" })).error).toBeNull();
    expect((await orgClient.rpc("transition_session", { p_id: premiumSessionId, p_to: "open" })).error).toBeNull();
  });

  afterAll(() => {
    if (env) cleanupFixtures(env.dbUrl);
  });

  it("discovers Bali Premium Event globally from Jakarta (>100 km) with payment_status=coming_soon", async () => {
    const { data, error } = await anonClient.rpc("sessions_global_premium", {
      p_lat: -6.2,
      p_lng: 106.82,
      p_sort: "starts_at",
    });
    expect(error).toBeNull();
    const parsed = parseGlobalPremiumResponse(data);
    expect(parsed).not.toBeNull();
    const found = parsed!.sessions.find((s) => s.id === premiumSessionId);
    expect(found).toBeDefined();
    expect(found!.paymentStatus).toBe("coming_soon");
    expect(found!.distanceM!).toBeGreaterThan(900_000);
  });

  it("enforces Garage vehicle registration on join, snapshots vehicle, supports switching, and preserves snapshot after Garage deletion", async () => {
    // Empty garage user is blocked
    const blocked = await emptyClient.rpc("request_to_join_with_vehicle", {
      p_session_id: touringSessionId,
      p_vehicle_id: null,
    });
    expect(blocked.error?.message).toMatch(/vehicle registration required/i);

    // R1 joins using default vehicle (ZX-6R auto-preselected when null), R2 joins explicitly with MT-09
    const req1 = await r1Client.rpc("request_to_join_with_vehicle", {
      p_session_id: touringSessionId,
      p_vehicle_id: null,
    });
    expect(req1.error).toBeNull();
    const req2 = await r2Client.rpc("request_to_join_with_vehicle", {
      p_session_id: touringSessionId,
      p_vehicle_id: r2BikeId,
    });
    expect(req2.error).toBeNull();

    // Organizer approves both
    expect((await orgClient.rpc("approve_join_request", { p_request_id: req1.data })).error).toBeNull();
    expect((await orgClient.rpc("approve_join_request", { p_request_id: req2.data })).error).toBeNull();

    // Organizer CANNOT switch R1's vehicle
    const spoof = await orgClient.rpc("update_my_participant_vehicle", {
      p_session_id: touringSessionId,
      p_vehicle_id: r1CarId,
    });
    expect(spoof.error).not.toBeNull();

    // R1 switches their own vehicle to Subaru BRZ
    const switched = await r1Client.rpc("update_my_participant_vehicle", {
      p_session_id: touringSessionId,
      p_vehicle_id: r1CarId,
    });
    expect(switched.error).toBeNull();
    expect((switched.data as { model?: string })?.model).toBe("BRZ");

    // R1 deletes Subaru BRZ from Garage -> historical snapshot stays intact in active roster!
    const del = await r1Client.from("vehicles").delete().eq("id", r1CarId);
    expect(del.error).toBeNull();

    const rosterRes = await orgClient.rpc("get_session_roster", { p_session_id: touringSessionId });
    expect(rosterRes.error).toBeNull();
    const roster = parseSessionRoster(rosterRes.data);
    expect(roster).not.toBeNull();
    const r1Entry = roster!.participants.find((p) => p.user_id === r1Id);
    expect(r1Entry?.vehicle_snapshot?.model).toBe("BRZ");
    expect(r1Entry?.vehicle_snapshot?.cover_photo_path).toBeTruthy();
  });

  it("handles simultaneous live location updates, route monitoring alert cooldowns, and immediate cleanup on leave/completion", async () => {
    // Open check-in, verify both riders, and start session
    expect((await orgClient.rpc("open_check_in", { p_session_id: touringSessionId, p_radius_m: 100 })).error).toBeNull();
    const parts = await orgClient
      .from("session_participants")
      .select("id")
      .eq("session_id", touringSessionId)
      .eq("status", "active");
    for (const p of parts.data ?? []) {
      expect((await orgClient.rpc("verify_arrival_manual", { p_participant_id: p.id })).error).toBeNull();
    }
    expect((await orgClient.rpc("transition_session", { p_id: touringSessionId, p_to: "in_progress" })).error).toBeNull();

    // Simultaneous live updates from R1 (on-route) and R2 (off-route ~500m east)
    const nowIso = new Date().toISOString();
    const [u1, u2] = await Promise.all([
      r1Client.rpc("upsert_live_location", {
        p_session_id: touringSessionId,
        p_lat: -6.206,
        p_lng: 106.82,
        p_accuracy_m: 7,
        p_heading_deg: 180,
        p_speed_mps: 16,
        p_fix_recorded_at: nowIso,
      }),
      r2Client.rpc("upsert_live_location", {
        p_session_id: touringSessionId,
        p_lat: -6.206,
        p_lng: 106.8255,
        p_accuracy_m: 9,
        p_heading_deg: 90,
        p_speed_mps: 14,
        p_fix_recorded_at: nowIso,
      }),
    ]);
    expect(u1.error).toBeNull();
    expect(u2.error).toBeNull();
    expect((u1.data as { route_progress_m?: number }).route_progress_m).toBeGreaterThan(500);
    expect((u2.data as { off_route_distance_m?: number }).off_route_distance_m).toBeGreaterThan(450);

    // Outsider cannot read live roster or locations
    const outsiderRoster = await emptyClient.rpc("get_session_roster", { p_session_id: touringSessionId });
    expect(outsiderRoster.data).toBeNull();

    // Run TypeScript RouteMonitorEngine on real DB roster payload
    const rosterRes = await orgClient.rpc("get_session_roster", { p_session_id: touringSessionId });
    const roster = parseSessionRoster(rosterRes.data)!;
    const monitor = new RouteMonitorEngine({ offRoutePersistenceMs: 0 });
    const evalRes = monitor.evaluate(roster.participants, PLANNED_ROUTE, Date.now());
    expect(evalRes.alerts.some((a) => a.participantUserId === r2Id && a.kind === "off_route")).toBe(true);

    // Persist organizer alert & confirm server cooldown deduplication prevents spam
    const alert1 = await orgClient.rpc("report_session_route_alert", {
      p_session_id: touringSessionId,
      p_participant_user_id: r2Id,
      p_alert_kind: "off_route",
      p_distance_m: 500,
      p_cooldown_seconds: 180,
    });
    expect(alert1.error).toBeNull();
    expect((alert1.data as { sent?: boolean }).sent).toBe(true);

    const alert2 = await orgClient.rpc("report_session_route_alert", {
      p_session_id: touringSessionId,
      p_participant_user_id: r2Id,
      p_alert_kind: "off_route",
      p_distance_m: 520,
      p_cooldown_seconds: 180,
    });
    expect((alert2.data as { sent?: boolean; reason?: string }).sent).toBe(false);
    expect((alert2.data as { reason?: string }).reason).toBe("cooldown_active");

    // R2 leaves session -> live row immediately deleted & access revoked
    expect((await r2Client.rpc("leave_session", { p_session_id: touringSessionId })).error).toBeNull();
    const afterLeave = await orgClient.rpc("get_session_roster", { p_session_id: touringSessionId });
    const parsedAfterLeave = parseSessionRoster(afterLeave.data)!;
    expect(parsedAfterLeave.participants.some((p) => p.user_id === r2Id)).toBe(false);
    expect((await r2Client.rpc("get_session_roster", { p_session_id: touringSessionId })).data).toBeNull();

    // Completing session purges all remaining live locations
    expect((await orgClient.rpc("transition_session", { p_id: touringSessionId, p_to: "completed" })).error).toBeNull();
    const remainingCount = Number(
      runPsql(env.dbUrl, `select count(*) from public.session_live_locations where session_id = '${touringSessionId}';`),
    );
    expect(remainingCount).toBe(0);
  });

  it("records, persists, retrieves, isolates, and deletes Drive Telemetry summaries end-to-end", async () => {
    const engine = new DriveTelemetryEngine();
    const t0 = Date.now() - 40_000;
    engine.start(t0, { imuSupported: false, imuPermissionGranted: false });
    let distM = 0;
    for (let s = 0; s <= 15; s += 1) {
      const v = Math.min(32, s * 4.5);
      if (s > 0) distM += ((Math.min(32, (s - 1) * 4.5) + v) / 2);
      engine.pushGpsFix({
        lat: -6.2 + distM / 111_195,
        lng: 106.82,
        accuracyM: 6,
        headingDeg: 0,
        speedMps: v,
        timestampMs: t0 + s * 1000,
        monoMs: s * 1000,
      });
    }
    const summary = engine.finish(t0 + 15_000, {
      title: "II90 Closed Course Run",
      vehicleId: r1BikeId,
    });

    const saveRes = await r1Client.rpc("save_drive_recording", { p_payload: summary });
    expect(saveRes.error).toBeNull();
    const driveId = saveRes.data as string;
    expect(driveId).toBeTruthy();

    // Owner lists and reads full detail + route geometry
    const listRes = await r1Client.rpc("list_my_drives", { p_limit: 20 });
    const list = parseDriveList(listRes.data)!;
    expect(list.some((d) => d.id === driveId && d.zero_to_hundred_ms !== null)).toBe(true);

    const detailRes = await r1Client.rpc("get_my_drive", { p_drive_id: driveId });
    const detail = parseDriveDetail(detailRes.data)!;
    expect(detail.title).toBe("II90 Closed Course Run");
    expect(detail.vehicle_snapshot?.model).toBe("ZX-6R");
    expect(detail.route_geometry?.type).toBe("LineString");

    // Another user (R2) gets NULL (strict owner-private isolation!)
    const otherRead = await r2Client.rpc("get_my_drive", { p_drive_id: driveId });
    expect(otherRead.data).toBeNull();

    // Owner deletes drive cleanly
    expect((await r1Client.rpc("delete_my_drive", { p_drive_id: driveId })).error).toBeNull();
    expect((await r1Client.rpc("get_my_drive", { p_drive_id: driveId })).data).toBeNull();
  });
});
