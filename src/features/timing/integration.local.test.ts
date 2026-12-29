import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTimingRpcClient } from "./client";
import { calibrateClock } from "./clock";
import { LapTimingEngine } from "./engine";
import {
  parsePersonalLaps,
  parseRaceSessionConfig,
  parseSessionRaceResults,
  type RaceSessionConfig,
  type TimingFix,
} from "./types";

/**
 * REAL local Supabase + PostgreSQL/PostGIS full-stack integration test for Phase 8 timing.
 *
 * ZERO mocked RPCs: exercises real GoTrue JWT auth, real PostgREST HTTP endpoints, real
 * PostgreSQL/PostGIS spatial RPCs, real Zod parsers, real clock calibration, and real
 * TypeScript LapTimingEngine <-> SQL PostGIS parity on a 500-vertex realistic circuit
 * inside a PostGIS MultiPolygon venue boundary.
 *
 * Safety boundary:
 * - Strictly refuses to run against any non-localhost URL (never touches Supabase Cloud).
 * - Uses isolated `ii80` fixtures and deletes ONLY `ii80` fixtures in afterAll.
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
      if (m) {
        parsed[m[1]] = m[2].replace(/^"|"$/g, "");
      }
    }
    fromEnv.apiUrl ??= parsed.API_URL;
    fromEnv.dbUrl ??= parsed.DB_URL;
    fromEnv.anonKey ??= parsed.ANON_KEY ?? parsed.PUBLISHABLE_KEY;
    fromEnv.serviceKey ??= parsed.SERVICE_ROLE_KEY ?? parsed.SECRET_KEY;
  }

  if (!fromEnv.apiUrl || !fromEnv.dbUrl || !fromEnv.anonKey || !fromEnv.serviceKey) {
    throw new Error("Local Supabase is not running. Start it with `npm run db:start` before running local integration tests.");
  }

  // Hard safety lock: NEVER allow running against hosted Supabase or remote hosts
  const apiHost = new URL(fromEnv.apiUrl).hostname;
  const dbHost = new URL(fromEnv.dbUrl).hostname;
  if ((apiHost !== "127.0.0.1" && apiHost !== "localhost") || (dbHost !== "127.0.0.1" && dbHost !== "localhost")) {
    throw new Error(`Refusing to run local integration test against non-local host (${apiHost} / ${dbHost})`);
  }

  return fromEnv as LocalEnv;
}

const PASSWORD = "LocalIntegrationPassword!80";
const EMAILS = {
  admin: "ii80_admin@local.test",
  org: "ii80_org@local.test",
  r1: "ii80_r1@local.test",
  r2: "ii80_r2@local.test",
  earlyLeft: "ii80_early_left@local.test",
};
const VENUE_NAME = "II80 Realistic Circuit Venue";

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
    delete from public.race_runs where user_id in (select id from auth.users where email like 'ii80_%@local.test');
    delete from public.sessions where organizer_id in (select id from auth.users where email like 'ii80_%@local.test');
    alter table public.race_lap_audit disable trigger race_lap_audit_append_only;
    delete from public.race_lap_audit where config_id in (select id from public.race_session_configs where venue_name = '${VENUE_NAME}');
    alter table public.race_lap_audit enable trigger race_lap_audit_append_only;
    alter table public.race_session_configs disable trigger race_session_configs_immutable;
    delete from public.race_session_configs where venue_name = '${VENUE_NAME}';
    alter table public.race_session_configs enable trigger race_session_configs_immutable;
    delete from public.approved_venues where operator_name = 'II80 Operator';
    alter table public.venue_geometry_audit disable trigger user;
    delete from public.venue_geometry_audit where venue_id in (select id from public.venues where name = '${VENUE_NAME}');
    alter table public.venue_geometry_audit enable trigger user;
    alter table public.venue_audit disable trigger user;
    delete from public.venue_audit where venue_id in (select id from public.venues where name = '${VENUE_NAME}');
    alter table public.venue_audit enable trigger user;
    alter table public.track_configuration_links disable trigger user;
    delete from public.track_configuration_links where track_configuration_id in (select id from public.track_configurations where venue_id in (select id from public.venues where name = '${VENUE_NAME}'));
    alter table public.track_configuration_links enable trigger user;
    alter table public.venue_boundary_links disable trigger user;
    delete from public.venue_boundary_links where boundary_id in (select id from public.venue_boundaries where venue_id in (select id from public.venues where name = '${VENUE_NAME}'));
    alter table public.venue_boundary_links enable trigger user;
    alter table public.venue_links disable trigger user;
    delete from public.venue_links where venue_id in (select id from public.venues where name = '${VENUE_NAME}');
    alter table public.venue_links enable trigger user;
    delete from public.track_configurations where venue_id in (select id from public.venues where name = '${VENUE_NAME}');
    delete from public.venue_boundaries where venue_id in (select id from public.venues where name = '${VENUE_NAME}');
    delete from public.venues where name = '${VENUE_NAME}';
    delete from auth.users where email like 'ii80_%@local.test';
    `,
  );
}

/** Samples exact point on the 500-vertex smooth elliptical circuit (center 106.850, -6.530, r = 0.005 deg, gate at angle 0). */
function ellipsePoint(uTurns: number, radialDeltaDeg = 0): [number, number] {
  const theta = 2 * Math.PI * uTurns;
  const r = 0.005 + radialDeltaDeg;
  return [106.85 + r * Math.cos(theta), -6.53 + r * Math.sin(theta)];
}

function buildEllipseStream(
  laps: Array<{ stepMs: number; count: number; radialDeltaDeg?: number }>,
  baseMonoMs = 10_000,
): TimingFix[] {
  const fixes: TimingFix[] = [];
  let tMono = baseMonoMs;
  const baseGps = 1735000000000;

  // Start slightly before the gate (angle = -0.004 turns) so crossing #1 arms Lap 1
  const leadSteps = 3;
  for (let i = 0; i < leadSteps; i += 1) {
    const u = -0.008 + (i / leadSteps) * 0.006;
    const [lng, lat] = ellipsePoint(u, laps[0].radialDeltaDeg ?? 0);
    fixes.push({ t_mono_ms: tMono, t_gps_ms: baseGps + tMono, lat, lng, acc_m: 5 });
    tMono += laps[0].stepMs;
  }

  for (let lapIdx = 0; lapIdx < laps.length; lapIdx += 1) {
    const { stepMs, count, radialDeltaDeg = 0 } = laps[lapIdx];
    const startU = lapIdx === 0 ? -0.002 : 0.004;
    const endU = 1.004;
    const startK = lapIdx === 0 ? 0 : 1;
    for (let k = startK; k <= count; k += 1) {
      const u = startU + (k / count) * (endU - startU);
      const [lng, lat] = ellipsePoint(u, radialDeltaDeg);
      fixes.push({ t_mono_ms: tMono, t_gps_ms: baseGps + tMono, lat, lng, acc_m: 5 });
      tMono += stepMs;
    }
  }
  return fixes;
}

describe("Phase 8 real local Supabase + PostGIS full-stack integration", () => {
  let env: LocalEnv;
  let adminClient: SupabaseClient;
  let orgClient: SupabaseClient;
  let r1Client: SupabaseClient;
  let r2Client: SupabaseClient;
  let earlyLeftClient: SupabaseClient;

  let sessionId = "";
  let r1VehicleId = "";
  let parsedConfig: RaceSessionConfig;
  let r1RunId = "";
  let lap1Fixes: TimingFix[] = [];
  let lap1IdempotencyKey = "";
  let lap1Id = "";

  async function signIn(email: string): Promise<SupabaseClient> {
    const client = createClient(env.apiUrl, env.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
    if (error) throw new Error(`Failed to sign in ${email}: ${error.message}`);
    return client;
  }

  beforeAll(async () => {
    env = loadLocalSupabaseEnv();
    cleanupFixtures(env.dbUrl);

    const service = createClient(env.apiUrl, env.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const userIds: Record<string, string> = {};
    for (const [key, email] of Object.entries(EMAILS)) {
      const { data, error } = await service.auth.admin.createUser({
        email,
        password: PASSWORD,
        email_confirm: true,
        user_metadata: { username: `ii80_${key}` },
      });
      if (error || !data.user) throw new Error(`createUser ${email} failed: ${error?.message}`);
      userIds[key] = data.user.id;
    }

    // Elevate admin role & seed approved 500-vertex circuit + MultiPolygon boundary + live COMPETE session
    runPsql(
      env.dbUrl,
      `
      update public.profiles set role = 'admin' where id = '${userIds.admin}';

      do $$
      declare
        v_vid uuid; v_bid uuid; v_tc uuid; v_av uuid; v_sid uuid; v_veh uuid;
        v_layout500 jsonb;
      begin
        perform set_config('request.jwt.claim.sub', '${userIds.admin}', true);
        v_vid := public.admin_create_venue(jsonb_build_object('name', '${VENUE_NAME}', 'province', 'Jawa Barat'));
        perform public.admin_add_venue_link(v_vid, 'verification_source', 'https://example.org/ii80/v', 'src');
        perform public.admin_set_venue_verification(v_vid, 'verified', 'integration fixture');
        perform public.admin_set_venue_lifecycle(v_vid, 'under_review');
        perform public.admin_set_venue_lifecycle(v_vid, 'approved');

        v_bid := public.admin_create_venue_boundary(v_vid, '{"type":"Polygon","coordinates":[[[106.84,-6.54],[106.86,-6.54],[106.86,-6.52],[106.84,-6.52],[106.84,-6.54]]]}'::jsonb);
        perform public.admin_add_boundary_link(v_bid, 'verification_source', 'https://example.org/ii80/b', 'src');
        perform public.admin_set_boundary_verification(v_bid, 'verified', 'integration fixture');
        perform public.admin_set_boundary_lifecycle(v_bid, 'under_review');
        perform public.admin_set_boundary_lifecycle(v_bid, 'approved');

        select jsonb_build_object('type', 'LineString', 'coordinates', jsonb_agg(
          jsonb_build_array(
            106.850 + 0.005 * cos(2 * pi() * k / 500.0),
            -6.530 + 0.005 * sin(2 * pi() * k / 500.0)
          ) order by k
        )) into v_layout500 from generate_series(0, 500) as k;

        v_tc := public.admin_create_track_configuration(v_vid, jsonb_build_object(
          'name', 'II80 500-Vertex Ellipse',
          'discipline', 'road_racing',
          'layout_kind', 'closed_circuit',
          'direction', 'counterclockwise',
          'layout', v_layout500,
          'start_finish_line', '{"type":"LineString","coordinates":[[106.8546,-6.530],[106.8554,-6.530]]}'::jsonb
        ));
        perform public.admin_add_track_link(v_tc, 'verification_source', 'https://example.org/ii80/tc', 'src');
        perform public.admin_set_track_verification(v_tc, 'verified', 'integration fixture');
        perform public.admin_set_track_lifecycle(v_tc, 'under_review');
        perform public.admin_set_track_lifecycle(v_tc, 'approved');

        v_av := public.admin_create_session_venue(v_vid, 'II80 Operator', 'ev/ii80', array['track_session']::public.session_category[], 'Jawa Barat');

        insert into public.vehicles (owner_id, kind, make, model, year, cover_photo_path)
          values ('${userIds.r1}', 'car', 'Mazda', 'MX-5 Cup', 2024, '${userIds.r1}/11111111-1111-1111-1111-111111111111.webp')
          returning id into v_veh;

        perform set_config('request.jwt.claim.sub', '${userIds.org}', true);
        insert into public.sessions (title, category, vehicle_kind, starts_at, ends_at, capacity, venue_id, track_configuration_id)
          values ('II80 Full-Stack Race', 'track_session', 'car', now() + interval '1 hour', now() + interval '4 hours', 10, v_av, v_tc)
          returning id into v_sid;
        perform public.transition_session(v_sid, 'published');
        perform public.transition_session(v_sid, 'open');

        perform set_config('request.jwt.claim.sub', '${userIds.r1}', true);
        perform public.request_to_join(v_sid);
        perform set_config('request.jwt.claim.sub', '${userIds.r2}', true);
        perform public.request_to_join(v_sid);
        perform set_config('request.jwt.claim.sub', '${userIds.earlyLeft}', true);
        perform public.request_to_join(v_sid);

        perform set_config('request.jwt.claim.sub', '${userIds.org}', true);
        perform public.approve_join_request(id) from public.session_join_requests where session_id = v_sid;

        -- earlyLeft leaves BEFORE check-in and BEFORE session enters in_progress (HIGH-2)
        perform set_config('request.jwt.claim.sub', '${userIds.earlyLeft}', true);
        perform public.leave_session(v_sid);

        perform set_config('request.jwt.claim.sub', '${userIds.org}', true);
        perform public.open_check_in(v_sid);
        perform public.verify_arrival_manual(id) from public.session_participants where session_id = v_sid and status = 'active';
        perform public.transition_session(v_sid, 'in_progress');
        perform set_config('request.jwt.claim.sub', '', true);
      end $$;
      `,
    );

    sessionId = runPsql(env.dbUrl, "select id from public.sessions where title = 'II80 Full-Stack Race';");
    r1VehicleId = runPsql(env.dbUrl, `select id from public.vehicles where owner_id = '${userIds.r1}' limit 1;`);

    // Backdate snapshot started_at by 25 min so synthetic multi-lap sequences finish strictly before now()
    runPsql(
      env.dbUrl,
      `
      alter table public.race_session_configs disable trigger race_session_configs_immutable;
      update public.race_session_configs
         set started_at = now() - interval '25 minutes',
             session_starts_at = now() - interval '25 minutes',
             session_ends_at = now() + interval '2 hours'
       where session_id = '${sessionId}';
      alter table public.race_session_configs enable trigger race_session_configs_immutable;
      `,
    );

    [adminClient, orgClient, r1Client, r2Client, earlyLeftClient] = await Promise.all([
      signIn(EMAILS.admin),
      signIn(EMAILS.org),
      signIn(EMAILS.r1),
      signIn(EMAILS.r2),
      signIn(EMAILS.earlyLeft),
    ]);
    expect(adminClient).toBeTruthy();
  });

  afterAll(() => {
    if (env?.dbUrl) {
      cleanupFixtures(env.dbUrl);
    }
  });

  it("parses real PostGIS MultiPolygon get_race_session_config output and calibrates clock (CRITICAL-1)", async () => {
    const { data: rawCfg, error } = await r1Client.rpc("get_race_session_config", { p_session_id: sessionId });
    expect(error).toBeNull();
    expect(rawCfg).not.toBeNull();
    // Empirically assert real PostGIS emits MultiPolygon (this exact payload broke PR #15 prior to fix!)
    expect((rawCfg as { boundary?: { type?: string } }).boundary?.type).toBe("MultiPolygon");

    const parsed = parseRaceSessionConfig(rawCfg);
    expect(parsed).not.toBeNull();
    parsedConfig = parsed!;
    expect(parsedConfig.boundary.type).toBe("MultiPolygon");
    expect(parsedConfig.layout.coordinates).toHaveLength(501);
    expect(parsedConfig.venue_name).toBe(VENUE_NAME);

    const rpcClient = createTimingRpcClient(() => r1Client);
    const cal = await calibrateClock(() => rpcClient.getTimingClock());
    expect(cal.probes).toBe(3);
    expect(Math.abs(cal.estimateServerMs(performance.now()) - Date.now())).toBeLessThan(60_000);
  });

  it("achieves <= 2 ms TypeScript LapTimingEngine <-> PostGIS submit_lap_attempt parity on 2 continuous back-to-back laps", async () => {
    const rpcClient = createTimingRpcClient(() => r1Client);
    const started = await rpcClient.startRaceRun(sessionId, r1VehicleId);
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error(started.error?.message);

    r1RunId = started.data.run_id;
    expect(started.data.vehicle_label).toBe("Mazda MX-5 Cup (2024)");
    expect(started.data.verification_tier).toBe("web_unverified");

    // Backdate armed_at by 20 min so both laps end cleanly before now()
    runPsql(env.dbUrl, `update public.race_runs set armed_at = now() - interval '20 minutes' where id = '${r1RunId}';`);

    // Drive 2 continuous laps through the real TS LapTimingEngine on the real PostGIS config
    const engine = new LapTimingEngine(parsedConfig);
    const stream = buildEllipseStream(
      [
        { stepMs: 500, count: 200 }, // Lap 1 ~100.0 s
        { stepMs: 450, count: 200 }, // Lap 2 ~90.0 s
      ],
      10_000,
    );

    const completedLaps = [];
    for (const fix of stream) {
      const res = engine.processFix(fix);
      expect(res.outsideVenueExceeded).toBe(false);
      if (res.completedLap) completedLaps.push(res.completedLap);
    }

    expect(completedLaps).toHaveLength(2);
    lap1Fixes = completedLaps[0].fixes;
    lap1IdempotencyKey = completedLaps[0].idempotencyKey;

    // Submit BOTH engine-emitted packets straight to real PostgREST -> PostGIS validator!
    for (let i = 0; i < completedLaps.length; i += 1) {
      const cand = completedLaps[i];
      const verdict = await rpcClient.submitLapAttempt({
        runId: r1RunId,
        idempotencyKey: cand.idempotencyKey,
        fixes: cand.fixes,
        motionSummary: { sample_count: 200, rms_accel: 1.5, peak_accel: 3.1, permission_granted: true },
      });
      expect(verdict.ok).toBe(true);
      if (!verdict.ok) throw new Error(verdict.error?.message);

      expect(verdict.data.rejection_reasons).toEqual([]);
      expect(verdict.data.validation_status).toBe("valid");
      expect(verdict.data.verification_tier).toBe("web_unverified");
      expect(verdict.data.lap_number).toBe(i + 1);
      // Verify strict TS <-> SQL crossing interpolation parity (<= 2 ms drift!)
      expect(Math.abs(cand.provisionalLapMs - verdict.data.server_lap_ms)).toBeLessThanOrEqual(2);
      if (i === 0) lap1Id = verdict.data.lap_id;
    }
  });

  it("blocks trailing-padding exploit (CRITICAL-2), +1 ms shifted overlap (HIGH-1), and bounds replay audit writes (HIGH-4) over real PostgREST", async () => {
    const rpcClient = createTimingRpcClient(() => r1Client);

    // 1. CRITICAL-2: Short bogus loop around gate tip (east side 106.85545) + 140 trailing full-circuit points
    const miniLoop: TimingFix[] = [
      { t_mono_ms: 400_000, t_gps_ms: 1735000400000, lat: -6.5302, lng: 106.855, acc_m: 5 },
      { t_mono_ms: 401_000, t_gps_ms: 1735000401000, lat: -6.5298, lng: 106.855, acc_m: 5 }, // cross #1
      { t_mono_ms: 404_000, t_gps_ms: 1735000404000, lat: -6.5298, lng: 106.85545, acc_m: 5 }, // around east tip of gate
      { t_mono_ms: 407_000, t_gps_ms: 1735000407000, lat: -6.5300, lng: 106.85545, acc_m: 5 },
      { t_mono_ms: 410_000, t_gps_ms: 1735000410000, lat: -6.5302, lng: 106.85545, acc_m: 5 },
      { t_mono_ms: 413_000, t_gps_ms: 1735000413000, lat: -6.5302, lng: 106.855, acc_m: 5 },
      { t_mono_ms: 416_000, t_gps_ms: 1735000416000, lat: -6.5302, lng: 106.855, acc_m: 5 },
      { t_mono_ms: 419_000, t_gps_ms: 1735000419000, lat: -6.5302, lng: 106.855, acc_m: 5 },
      { t_mono_ms: 422_000, t_gps_ms: 1735000422000, lat: -6.5302, lng: 106.855, acc_m: 5 },
      { t_mono_ms: 425_000, t_gps_ms: 1735000425000, lat: -6.5302, lng: 106.855, acc_m: 5 },
      { t_mono_ms: 426_000, t_gps_ms: 1735000426000, lat: -6.5298, lng: 106.855, acc_m: 5 }, // cross #2 (~25s fake lap)
    ];
    for (let k = 0; k <= 140; k += 1) {
      const u = 0.008 + (k / 140) * 0.98;
      const [lng, lat] = ellipsePoint(u);
      const tm = 427_000 + k * 500;
      miniLoop.push({ t_mono_ms: tm, t_gps_ms: 1735000000000 + tm, lat, lng, acc_m: 5 });
    }
    const padRes = await rpcClient.submitLapAttempt({
      runId: r1RunId,
      idempotencyKey: randomUUID(),
      fixes: miniLoop,
      motionSummary: null,
    });
    expect(padRes.ok).toBe(true);
    if (!padRes.ok) throw new Error(padRes.error?.message);
    expect(padRes.data.validation_status).toBe("rejected");
    expect(padRes.data.rejection_reasons).toContain("incomplete_lap_progression");
    expect(padRes.data.rejection_reasons).toContain("insufficient_distance");

    // 2. HIGH-1: +1 ms shifted replay of Lap 1 under new idempotency_key
    const shifted = lap1Fixes.map((f) => ({ ...f, t_mono_ms: f.t_mono_ms + 1, t_gps_ms: f.t_gps_ms + 1 }));
    const overlapRes = await rpcClient.submitLapAttempt({
      runId: r1RunId,
      idempotencyKey: randomUUID(),
      fixes: shifted,
      motionSummary: null,
    });
    expect(overlapRes.ok).toBe(true);
    if (!overlapRes.ok) throw new Error(overlapRes.error?.message);
    expect(overlapRes.data.validation_status).toBe("rejected");
    expect(overlapRes.data.rejection_reasons).toContain("overlapping_lap");
    expect(overlapRes.data.rejection_reasons).toContain("duplicate_trace");

    // 3. HIGH-4: 7 replays of Lap 1 idempotency_key -> audit rows capped at 5
    for (let i = 0; i < 7; i += 1) {
      const rep = await rpcClient.submitLapAttempt({
        runId: r1RunId,
        idempotencyKey: lap1IdempotencyKey,
        fixes: lap1Fixes.slice(0, 2),
        motionSummary: null,
      });
      expect(rep.ok).toBe(true);
      if (rep.ok) expect(rep.data.idempotent_replay).toBe(true);
    }
    const auditCount = Number(
      runPsql(
        env.dbUrl,
        `select count(*) from public.race_lap_audit where lap_id = '${lap1Id}' and action = 'lap_idempotent_replay';`,
      ),
    );
    expect(auditCount).toBe(5);
  });

  it("enforces anonymous results, pre-start left denial (HIGH-2), and strict private-access expiry post-completion", async () => {
    // r2 records 1 faster valid lap (stepMs = 400 -> ~80 s)
    const r2Rpc = createTimingRpcClient(() => r2Client);
    const r2Start = await r2Rpc.startRaceRun(sessionId, null);
    expect(r2Start.ok).toBe(true);
    if (!r2Start.ok) throw new Error(r2Start.error?.message);
    runPsql(env.dbUrl, `update public.race_runs set armed_at = now() - interval '20 minutes' where id = '${r2Start.data.run_id}';`);

    const r2Engine = new LapTimingEngine(parsedConfig);
    const r2Laps = [];
    for (const fix of buildEllipseStream([{ stepMs: 400, count: 200, radialDeltaDeg: 0.00002 }], 10_000)) {
      const res = r2Engine.processFix(fix);
      if (res.completedLap) r2Laps.push(res.completedLap);
    }
    expect(r2Laps).toHaveLength(1);
    const r2Submit = await r2Rpc.submitLapAttempt({
      runId: r2Start.data.run_id,
      idempotencyKey: r2Laps[0].idempotencyKey,
      fixes: r2Laps[0].fixes,
      motionSummary: null,
    });
    expect(r2Submit.ok && r2Submit.data.validation_status === "valid").toBe(true);

    // Finish r1 run and complete the session as organizer
    const r1Rpc = createTimingRpcClient(() => r1Client);
    const fin = await r1Rpc.finishRaceRun(r1RunId);
    expect(fin.ok && fin.data.status === "finished").toBe(true);

    const { error: compErr } = await orgClient.rpc("transition_session", { p_id: sessionId, p_to: "completed" });
    expect(compErr).toBeNull();

    // Push session strictly past ends_at
    runPsql(
      env.dbUrl,
      `update public.sessions set starts_at = now() - interval '4 hours', ends_at = now() - interval '1 minute' where id = '${sessionId}';`,
    );

    // Private access MUST expire strictly at ends_at
    const { data: privateSession } = await r1Client.rpc("get_joined_session", { p_id: sessionId });
    expect(privateSession).toBeNull();
    const { data: expiredCfg } = await r1Client.rpc("get_race_session_config", { p_session_id: sessionId });
    expect(expiredCfg).toBeNull();

    // Personal history parses cleanly via real parsePersonalLaps (2 valid + 2 rejected = 4 attempts)
    const { data: rawMyLaps, error: lapsErr } = await r1Client.rpc("list_my_laps", { p_session_id: sessionId, p_limit: 50 });
    expect(lapsErr).toBeNull();
    const myLaps = parsePersonalLaps(rawMyLaps);
    expect(myLaps).not.toBeNull();
    expect(myLaps).toHaveLength(4);

    // Anonymous GROUP results stay readable post-ends_at & match strict ADR 0014 A7 schema!
    const { data: rawResults, error: resErr } = await r1Client.rpc("get_session_race_results", { p_session_id: sessionId });
    expect(resErr).toBeNull();
    const results = parseSessionRaceResults(rawResults);
    expect(results).not.toBeNull();
    expect(results!.results).toHaveLength(2);
    expect(results!.results[0].rank).toBe(1);
    expect(results!.results[0].is_me).toBe(false);
    expect(results!.results[1].rank).toBe(2);
    expect(results!.results[1].is_me).toBe(true);
    expect(results!.results[1].valid_lap_count).toBe(2);
    // Confirm zero PII or raw coordinates in serialized response
    const serialized = JSON.stringify(rawResults);
    expect(serialized).not.toMatch(/ii80_r|Mazda|MX-5|106\.85/);

    // HIGH-2: pre-start left participant MUST receive null from real PostgREST!
    const { data: earlyRes, error: earlyErr } = await earlyLeftClient.rpc("get_session_race_results", { p_session_id: sessionId });
    expect(earlyErr).toBeNull();
    expect(earlyRes).toBeNull();
  });
});
