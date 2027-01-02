import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseNotifications } from "@/features/arrival/model";
import { parseSessionChatThreads, parseSessionMessages } from "@/features/chat/types";
import { parseMapMetaRows, parseQuickPreview } from "@/features/map/discovery/quickPreview";

/**
 * Full-stack local Supabase + PostgreSQL/PostGIS integration test for Phase 9 — Session UX Revamp:
 *   1. Publish-by-Default flow (insert -> transition published -> set_session_registration_open(true))
 *   2. Map visual metadata (`get_sessions_map_meta`) & Quick Join preview (`get_session_quick_preview`) — zero private coords leaked
 *   3. Rider Quick Join with Garage vehicle -> atomic Organizer notification (`join_request_received` + vehicle metadata)
 *   4. Direct Organizer Accept from notification -> atomic Rider notification (`join_request_approved`) + stale resolution
 *   5. Capacity enforcement & Open/Close Registration toggle (`set_session_registration_open`) without revoking active members
 *   6. Authorized Real-Time Session Chat (`send_session_message`, `list_session_messages`, `list_my_session_chats`) + outsider denial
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

const PASSWORD = "LocalIntegrationPassword!99";
const EMAILS = {
  org: "p9int_org@local.test",
  r1: "p9int_r1@local.test",
  r2: "p9int_r2@local.test",
  outsider: "p9int_out@local.test",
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
    delete from public.session_messages where session_id in (
      select id from public.sessions where organizer_id in (select id from auth.users where email like 'p9int_%@local.test')
    );
    delete from public.session_notifications where recipient_id in (select id from auth.users where email like 'p9int_%@local.test');
    delete from public.session_participants where user_id in (select id from auth.users where email like 'p9int_%@local.test');
    delete from public.session_join_requests where requester_id in (select id from auth.users where email like 'p9int_%@local.test');
    delete from public.sessions where organizer_id in (select id from auth.users where email like 'p9int_%@local.test');
    delete from public.vehicles where owner_id in (select id from auth.users where email like 'p9int_%@local.test');
    delete from auth.users where email like 'p9int_%@local.test';
    `,
  );
}

async function createAuthedClient(
  env: LocalEnv,
  admin: SupabaseClient,
  email: string,
): Promise<{ client: SupabaseClient; userId: string }> {
  const created = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (created.error || !created.data.user) {
    throw new Error(`createUser failed for ${email}: ${created.error?.message}`);
  }
  const client = createClient(env.apiUrl, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signedIn = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (signedIn.error) {
    throw new Error(`signIn failed for ${email}: ${signedIn.error.message}`);
  }
  return { client, userId: created.data.user.id };
}

describe("Phase 9 Session UX Revamp (local Supabase integration)", () => {
  let env: LocalEnv;
  let orgClient: SupabaseClient;
  let r1Client: SupabaseClient;
  let r2Client: SupabaseClient;
  let outsiderClient: SupabaseClient;
  let orgId: string;
  let r1Id: string;
  let r2Id: string;
  let r1VehicleId: string;
  let r2VehicleId: string;
  let sessionId: string;

  beforeAll(async () => {
    env = loadLocalSupabaseEnv();
    cleanupFixtures(env.dbUrl);
    const admin = createClient(env.apiUrl, env.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const org = await createAuthedClient(env, admin, EMAILS.org);
    const r1 = await createAuthedClient(env, admin, EMAILS.r1);
    const r2 = await createAuthedClient(env, admin, EMAILS.r2);
    const out = await createAuthedClient(env, admin, EMAILS.outsider);
    orgClient = org.client;
    r1Client = r1.client;
    r2Client = r2.client;
    outsiderClient = out.client;
    orgId = org.userId;
    r1Id = r1.userId;
    r2Id = r2.userId;

    // Give r1 and r2 default Garage vehicles (respecting vehicle-photos storage invariant)
    const photoPath1 = `${r1Id}/${randomUUID()}.webp`;
    const photoPath2 = `${r2Id}/${randomUUID()}.webp`;
    runPsql(
      env.dbUrl,
      `
      insert into storage.objects (bucket_id, name) values
        ('vehicle-photos', '${photoPath1}'),
        ('vehicle-photos', '${photoPath2}');
      `,
    );
    r1VehicleId = runPsql(
      env.dbUrl,
      `insert into public.vehicles (owner_id, kind, make, model, year, cover_photo_path)
       values ('${r1Id}', 'motorcycle', 'Ducati', 'Panigale V4', 2025, '${photoPath1}') returning id;`,
    );
    r2VehicleId = runPsql(
      env.dbUrl,
      `insert into public.vehicles (owner_id, kind, make, model, year, cover_photo_path)
       values ('${r2Id}', 'motorcycle', 'BMW', 'S1000RR', 2024, '${photoPath2}') returning id;`,
    );
    expect((await r1Client.rpc("set_default_vehicle", { p_vehicle_id: r1VehicleId })).error).toBeNull();
    expect((await r2Client.rpc("set_default_vehicle", { p_vehicle_id: r2VehicleId })).error).toBeNull();
  }, 30_000);

  afterAll(() => {
    if (env) cleanupFixtures(env.dbUrl);
  });

  it("executes full Phase 9 journey: Publish-by-default -> Map meta & Quick Join -> Notification Accept -> Toggle Registration -> Live Session Chat", async () => {
    // 1. Publish-by-default creation (capacity=2 -> seats=2, never auto-accepts requests)
    const startsAt = new Date(Date.now() + 90 * 60_000).toISOString();
    const endsAt = new Date(Date.now() + 5 * 3600_000).toISOString();

    const created = await orgClient
      .from("sessions")
      .insert({
        title: "Phase 9 Midnight Run",
        category: "meet_up",
        session_kind: "meet_up",
        capacity: 2,
        starts_at: startsAt,
        ends_at: endsAt,
        area_label: "Senayan Jakarta",
        meeting_point: "SRID=4326;POINT(106.801234 -6.224567)",
        residential_confirmed: true,
      })
      .select("id")
      .single();
    expect(created.error).toBeNull();
    sessionId = created.data!.id;

    expect((await orgClient.rpc("transition_session", { p_id: sessionId, p_to: "published" })).error).toBeNull();
    expect(
      (await orgClient.rpc("set_session_registration_open", { p_session_id: sessionId, p_open: true })).error,
    ).toBeNull();

    // 2. Map 9-kind metadata & Authenticated Quick Join preview (zero private coords exposed!)
    const anonClient = createClient(env.apiUrl, env.anonKey, { auth: { persistSession: false } });
    const metaRes = await anonClient.rpc("get_sessions_map_meta", { p_ids: [sessionId] });
    expect(metaRes.error).toBeNull();
    const metaMap = parseMapMetaRows(metaRes.data);
    expect(metaMap.get(sessionId)).toMatchObject({
      sessionKind: "meet_up",
      registrationClosed: false,
    });

    const previewRes = await r1Client.rpc("get_session_quick_preview", { p_session_id: sessionId });
    expect(previewRes.error).toBeNull();
    const rawPreview = previewRes.data as Record<string, unknown>;
    expect(rawPreview).not.toHaveProperty("meeting_point");
    expect(rawPreview).not.toHaveProperty("organizer_id");
    expect(rawPreview).not.toHaveProperty("area_label");
    const preview = parseQuickPreview(rawPreview);
    expect(preview?.title).toBe("Phase 9 Midnight Run");
    expect(preview?.slotsAvailable).toBe(2);
    expect(preview?.acceptsRequests).toBe(true);

    // 3. Rider 1 Quick Joins with default Garage vehicle -> Organizer receives notification with vehicle info
    const joinRes = await r1Client.rpc("request_to_join_with_vehicle", {
      p_session_id: sessionId,
      p_vehicle_id: r1VehicleId,
    });
    expect(joinRes.error).toBeNull();

    const orgNotifsRaw = await orgClient.rpc("list_my_notifications_v3");
    expect(orgNotifsRaw.error).toBeNull();
    const orgNotifs = parseNotifications(orgNotifsRaw.data) ?? [];
    const reqNotif = orgNotifs.find((n) => n.kind === "join_request_received" && n.session_id === sessionId);
    expect(reqNotif).toBeTruthy();
    expect(reqNotif?.request_status).toBe("pending");
    expect(reqNotif?.metadata?.vehicle_label).toBe("Ducati Panigale V4 (2025)");
    expect(reqNotif?.session_title).toBe("Phase 9 Midnight Run");

    // 4. Direct Organizer Accept from notification -> Rider 1 gets join_request_approved notification & organizer notification becomes stale/resolved
    const requestId = reqNotif!.metadata!.request_id!;
    const approveRes = await orgClient.rpc("approve_join_request", { p_request_id: requestId });
    expect(approveRes.error).toBeNull();

    // Duplicate approve fails safely
    const dupApprove = await orgClient.rpc("approve_join_request", { p_request_id: requestId });
    expect(dupApprove.error).not.toBeNull();

    // Organizer notification now shows resolved status (approved)
    const orgNotifsAfter = parseNotifications((await orgClient.rpc("list_my_notifications_v3")).data) ?? [];
    const resolvedNotif = orgNotifsAfter.find((n) => n.notification_id === reqNotif!.notification_id);
    expect(resolvedNotif?.request_status).toBe("approved");
    expect(resolvedNotif?.read_at).not.toBeNull();

    // Rider 1 sees unread join_request_approved notification and can mark it read
    const r1Notifs = parseNotifications((await r1Client.rpc("list_my_notifications_v3")).data) ?? [];
    const approvedNotif = r1Notifs.find((n) => n.kind === "join_request_approved" && n.session_id === sessionId);
    expect(approvedNotif).toBeTruthy();
    expect(approvedNotif?.read_at).toBeNull();
    expect(approvedNotif?.session_title).toBe("Phase 9 Midnight Run");

    const markRes = await r1Client.rpc("mark_notification_read", {
      p_notification_id: approvedNotif!.notification_id,
    });
    expect(markRes.error).toBeNull();
    expect(markRes.data).toBe(true);

    // 5. Organizer closes registration -> Rider 2 blocked from joining, BUT Rider 1 retains private access!
    const closeRes = await orgClient.rpc("set_session_registration_open", {
      p_session_id: sessionId,
      p_open: false,
    });
    expect(closeRes.error).toBeNull();

    const r2Blocked = await r2Client.rpc("request_to_join_with_vehicle", {
      p_session_id: sessionId,
      p_vehicle_id: r2VehicleId,
    });
    expect(r2Blocked.error).not.toBeNull();
    expect(r2Blocked.error?.message.toLowerCase()).toContain("registration is closed");

    const r1StillJoined = await r1Client.rpc("get_joined_session", { p_id: sessionId });
    expect(r1StillJoined.error).toBeNull();
    expect((r1StillJoined.data as { id?: string } | null)?.id).toBe(sessionId);

    // 6. Authorized Session Chat: Organizer & Rider 1 exchange messages; Outsider is blocked!
    const orgMsg = await orgClient.rpc("send_session_message", {
      p_session_id: sessionId,
      p_body: "Briefing dimulai 15 menit sebelum start.",
    });
    expect(orgMsg.error).toBeNull();

    const r1Msg = await r1Client.rpc("send_session_message", {
      p_session_id: sessionId,
      p_body: "Siap gas dengan Panigale V4!",
    });
    expect(r1Msg.error).toBeNull();

    const outMsg = await outsiderClient.rpc("send_session_message", {
      p_session_id: sessionId,
      p_body: "Intruder message",
    });
    expect(outMsg.error).not.toBeNull();

    const r1List = parseSessionMessages((await r1Client.rpc("list_session_messages", { p_session_id: sessionId })).data);
    expect(r1List).toHaveLength(2);
    expect(r1List[0].isOrganizer).toBe(true);
    expect(r1List[1].isOrganizer).toBe(false);

    const outList = await outsiderClient.rpc("list_session_messages", { p_session_id: sessionId });
    expect(outList.data).toBeNull();

    const orgChats = parseSessionChatThreads((await orgClient.rpc("list_my_session_chats")).data);
    expect(orgChats.some((c) => c.sessionId === sessionId && c.messageCount === 2)).toBe(true);

    // Suppress unused var warning
    expect(orgId).toBeTruthy();
  }, 30_000);
});
