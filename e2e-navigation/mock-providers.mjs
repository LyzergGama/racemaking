/**
 * Local mock OSRM + Photon HTTP server for full-stack Playwright E2E testing of /navigate.
 * Exercises the real Next.js API routes (/api/navigation/search & /api/navigation/route),
 * real OsrmRoutingProvider, and real PhotonProvider without calling external internet APIs.
 */
import http from "node:http";

const PORT = Number(process.env.MOCK_NAV_PORT || 54397);

const ROUTE_INITIAL = {
  code: "Ok",
  routes: [
    {
      distance: 1105,
      duration: 120,
      geometry: {
        type: "LineString",
        coordinates: [
          [106.85, -6.535],
          [106.8525, -6.535],
          [106.855, -6.535],
          [106.855, -6.5325],
          [106.855, -6.53],
        ],
      },
      legs: [
        {
          steps: [
            {
              distance: 552,
              duration: 60,
              name: "Jl. Alternatif Sentul",
              maneuver: { type: "depart", modifier: "straight", location: [106.85, -6.535], bearing_after: 90 },
            },
            {
              distance: 553,
              duration: 60,
              name: "Jl. MH Thamrin",
              maneuver: { type: "turn", modifier: "left", location: [106.855, -6.535], bearing_after: 0 },
            },
            {
              distance: 0,
              duration: 0,
              name: "Sirkuit Sentul",
              maneuver: { type: "arrive", location: [106.855, -6.53] },
            },
          ],
        },
      ],
    },
  ],
};

const ROUTE_REROUTED = {
  code: "Ok",
  routes: [
    {
      distance: 980,
      duration: 95,
      geometry: {
        type: "LineString",
        coordinates: [
          [106.8525, -6.5368],
          [106.855, -6.5368],
          [106.855, -6.53],
        ],
      },
      legs: [
        {
          steps: [
            {
              distance: 280,
              duration: 30,
              name: "Jl. Raya Babakan",
              maneuver: { type: "depart", modifier: "straight", location: [106.8525, -6.5368], bearing_after: 90 },
            },
            {
              distance: 700,
              duration: 65,
              name: "Jl. Baru Sirkuit",
              maneuver: { type: "turn", modifier: "right", location: [106.855, -6.5368], bearing_after: 0 },
            },
            {
              distance: 0,
              duration: 0,
              name: "Sirkuit Sentul",
              maneuver: { type: "arrive", location: [106.855, -6.53] },
            },
          ],
        },
      ],
    },
  ],
};

const PHOTON_RESPONSE = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [106.855, -6.53] },
      properties: {
        osm_id: 1001,
        name: "Sirkuit Internasional Sentul",
        city: "Bogor",
        state: "Jawa Barat",
        country: "Indonesia",
      },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [106.845, -6.52] },
      properties: {
        osm_id: 1002,
        name: "Sentul City Plaza",
        city: "Bogor",
        state: "Jawa Barat",
        country: "Indonesia",
      },
    },
  ],
};

const SESSION_PARTICIPANT_RIDE = "aaaa1111-1111-4111-8111-111111111111";
const SESSION_ORGANIZER_COMPETE = "bbbb2222-2222-4222-8222-222222222222";
const SESSION_MISSING_DEST = "cccc3333-3333-4333-8333-333333333333";
const VENUE_SENTUL_ID = "dddd4444-4444-4444-8444-444444444444";

const USERS_BY_TOKEN = {
  "participant-token": {
    id: "11111111-aaaa-4111-8111-111111111111",
    aud: "authenticated",
    role: "authenticated",
    email: "participant@e2e.test",
  },
  "organizer-token": {
    id: "22222222-bbbb-4222-8222-222222222222",
    aud: "authenticated",
    role: "authenticated",
    email: "organizer@e2e.test",
  },
  "outsider-token": {
    id: "33333333-cccc-4333-8333-333333333333",
    aud: "authenticated",
    role: "authenticated",
    email: "outsider@e2e.test",
  },
};

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function bearerToken(req) {
  const auth = String(req.headers.authorization || "");
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
}

const ROUTE_SHELL_TO_SENTUL = {
  code: "Ok",
  routes: [
    {
      distance: 38420,
      duration: 3420,
      geometry: {
        type: "LineString",
        coordinates: [
          [106.6651, -6.3022],
          [106.7042, -6.3488],
          [106.7455, -6.3941],
          [106.7912, -6.452],
          [106.8288, -6.4985],
          [106.855, -6.53],
        ],
      },
      legs: [
        {
          steps: [
            {
              distance: 14200,
              duration: 1200,
              name: "Jl. Pahlawan Seribu",
              maneuver: { type: "depart", modifier: "straight", location: [106.6651, -6.3022], bearing_after: 135 },
            },
            {
              distance: 24220,
              duration: 2220,
              name: "Jl. Raya Parung - Bogor",
              maneuver: { type: "turn", modifier: "right", location: [106.7455, -6.3941], bearing_after: 140 },
            },
            {
              distance: 0,
              duration: 0,
              name: "Sirkuit Internasional Sentul",
              maneuver: { type: "arrive", location: [106.855, -6.53] },
            },
          ],
        },
      ],
    },
  ],
};

const SAVED_ROUTES = new Map();
let savedRouteSeq = 1;
const LIVE_LOCATIONS = new Map();
const SAVED_DRIVES = new Map();
let savedDriveSeq = 1;

function approxRouteDistanceM(coords) {
  let total = 0;
  const R = 6371008.8;
  const rad = (d) => (d * Math.PI) / 180;
  for (let i = 1; i < coords.length; i++) {
    const [lon1, lat1] = coords[i - 1];
    const [lon2, lat2] = coords[i];
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    total += 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return Math.round(total);
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    });
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);

  if (url.pathname === "/health") {
    return sendJson(res, 200, { ok: true });
  }

  // Mock Supabase Auth endpoint
  if (url.pathname === "/auth/v1/user") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (!user) return sendJson(res, 401, { message: "Unauthorized" });
    return sendJson(res, 200, {
      ...user,
      app_metadata: { provider: "email" },
      user_metadata: {},
      created_at: "2026-01-01T00:00:00Z",
    });
  }

  // Mock Supabase RPCs for session details + /navigate?session=<uuid>
  if (url.pathname === "/rest/v1/rpc/get_joined_session") {
    const token = bearerToken(req);
    const body = await readJsonBody(req);
    if (token === "participant-token" && body.p_id === SESSION_PARTICIPANT_RIDE) {
      return sendJson(res, 200, {
        id: SESSION_PARTICIPANT_RIDE,
        title: "Night Convoy Sentul",
        description: "Konvoi malam menuju Sentul.",
        category: "convoy",
        status: "open",
        starts_at: "2099-01-01T01:00:00.000Z",
        ends_at: "2099-01-01T05:00:00.000Z",
        capacity: 15,
        requirements: null,
        vehicle_kind: "motorcycle",
        area_label: "Bogor",
        destination_label: "Rest Area Sentul",
        venue_id: null,
        approved_venues: null,
        organizer: {
          id: "22222222-bbbb-4222-8222-222222222222",
          username: "org_e2e",
          alias: "Organizer E2E",
        },
        meeting_point: { lat: -6.812345, lng: 107.619876 },
        has_route: false,
      });
    }
    return sendJson(res, 200, null);
  }

  if (url.pathname === "/rest/v1/rpc/get_my_session") {
    const token = bearerToken(req);
    const body = await readJsonBody(req);
    if (token === "organizer-token" && body.p_id === SESSION_ORGANIZER_COMPETE) {
      return sendJson(res, 200, {
        id: SESSION_ORGANIZER_COMPETE,
        title: "Sentul Track Day E2E",
        description: "Sesi trek resmi.",
        category: "track_day",
        status: "open",
        starts_at: "2099-01-01T01:00:00.000Z",
        ends_at: "2099-01-01T05:00:00.000Z",
        capacity: 20,
        requirements: null,
        vehicle_kind: "car",
        area_label: null,
        destination_label: null,
        residential_confirmed: false,
        created_at: "2026-12-29T00:00:00.000Z",
        updated_at: "2026-12-29T00:00:00.000Z",
        venue_id: VENUE_SENTUL_ID,
        approved_venues: { name: "Sirkuit Internasional Sentul", province: "Jawa Barat" },
        meeting_point: null,
      });
    }
    if (token === "organizer-token" && body.p_id === SESSION_MISSING_DEST) {
      return sendJson(res, 200, {
        id: SESSION_MISSING_DEST,
        title: "Unlocated Meet",
        description: null,
        category: "meet_up",
        status: "open",
        starts_at: "2099-01-01T01:00:00.000Z",
        ends_at: "2099-01-01T05:00:00.000Z",
        capacity: 10,
        requirements: null,
        vehicle_kind: null,
        area_label: "Jakarta",
        destination_label: null,
        residential_confirmed: false,
        created_at: "2026-12-29T00:00:00.000Z",
        updated_at: "2026-12-29T00:00:00.000Z",
        venue_id: null,
        approved_venues: null,
        meeting_point: null,
      });
    }
    return sendJson(res, 200, null);
  }

  if (url.pathname === "/rest/v1/approved_venues") {
    const idFilter = url.searchParams.get("id") || "";
    const accept = String(req.headers.accept || "");
    const row =
      idFilter === `eq.${VENUE_SENTUL_ID}`
        ? { location: { type: "Point", coordinates: [106.855, -6.53] } }
        : null;
    if (accept.includes("application/vnd.pgrst.object+json")) {
      return sendJson(res, 200, row);
    }
    return sendJson(res, 200, row ? [row] : []);
  }

  if (
    url.pathname === "/rest/v1/rpc/list_my_join_requests" ||
    url.pathname === "/rest/v1/rpc/list_my_notifications" ||
    url.pathname === "/rest/v1/rpc/list_my_notifications_v2" ||
    url.pathname === "/rest/v1/rpc/list_premium_sessions"
  ) {
    return sendJson(res, 200, []);
  }

  if (url.pathname === "/rest/v1/vehicles") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (!user) return sendJson(res, 200, []);
    return sendJson(res, 200, [
      {
        id: "77770000-0000-4000-8000-000000000001",
        owner_id: user.id,
        kind: "motorcycle",
        make: "Yamaha",
        model: "R25",
        year: 2023,
        photo_path: null,
        is_default: true,
      },
    ]);
  }

  if (url.pathname === "/rest/v1/rpc/get_session_roster" && req.method === "POST") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (!user) return sendJson(res, 200, null);
    const body = await readJsonBody(req);
    const sid = String(body?.p_session_id || "");
    const allowedParticipant = token === "participant-token" && sid === SESSION_PARTICIPANT_RIDE;
    const allowedOrganizer = token === "organizer-token" && sid === SESSION_ORGANIZER_COMPETE;
    if (!allowedParticipant && !allowedOrganizer) return sendJson(res, 200, null);

    const myLoc = LIVE_LOCATIONS.get(`${sid}:${user.id}`) || null;
    const nowIso = new Date().toISOString();
    return sendJson(res, 200, {
      session_id: sid,
      status: "in_progress",
      session_kind: allowedOrganizer ? "track_day_multiplayer" : "group_ride",
      ends_at: "2099-01-01T05:00:00.000Z",
      server_now: nowIso,
      is_organizer: allowedOrganizer,
      organizer: {
        user_id: "22222222-bbbb-4222-8222-222222222222",
        role: "organizer",
        username: "org_e2e",
        alias: "Organizer E2E",
        is_me: allowedOrganizer,
        vehicle_snapshot: null,
        is_sharing: Boolean(allowedOrganizer && myLoc),
        live_location: allowedOrganizer ? myLoc : null,
      },
      participants: [
        {
          participant_id: "55550000-0000-4000-8000-000000000001",
          user_id: "11111111-aaaa-4111-8111-111111111111",
          role: "participant",
          username: "rider_e2e",
          alias: "Rider E2E",
          is_me: allowedParticipant,
          arrival_verified: false,
          vehicle_id: "77770000-0000-4000-8000-000000000001",
          vehicle_snapshot: {
            id: "77770000-0000-4000-8000-000000000001",
            kind: "motorcycle",
            make: "Yamaha",
            model: "R25",
            year: 2023,
            label: "2023 Yamaha R25",
            cover_photo_path: null,
          },
          is_sharing: Boolean(allowedParticipant && myLoc),
          live_location: allowedParticipant ? myLoc : null,
        },
        {
          participant_id: "55550000-0000-4000-8000-000000000002",
          user_id: "44444444-dddd-4444-8444-444444444444",
          role: "participant",
          username: "budi_r",
          alias: "Budi Rider",
          is_me: false,
          arrival_verified: false,
          vehicle_id: "77770000-0000-4000-8000-000000000002",
          vehicle_snapshot: {
            id: "77770000-0000-4000-8000-000000000002",
            kind: "motorcycle",
            make: "Kawasaki",
            model: "ZX-25R",
            year: 2024,
            label: "2024 Kawasaki ZX-25R",
            cover_photo_path: null,
          },
          is_sharing: true,
          live_location: {
            lat: -6.533,
            lng: 106.854,
            accuracy_m: 7,
            heading_deg: 45,
            speed_mps: 14,
            route_progress_m: 620,
            off_route_distance_m: 2,
            is_off_route: false,
            is_behind: false,
            is_stationary: false,
            fix_recorded_at: nowIso,
            updated_at: nowIso,
          },
        },
      ],
    });
  }

  if (url.pathname === "/rest/v1/rpc/upsert_live_location" && req.method === "POST") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (!user) return sendJson(res, 403, { code: "42501", message: "forbidden" });
    const body = await readJsonBody(req);
    const sid = String(body?.p_session_id || "");
    const allowed =
      (token === "participant-token" && sid === SESSION_PARTICIPANT_RIDE) ||
      (token === "organizer-token" && sid === SESSION_ORGANIZER_COMPETE);
    if (!allowed) return sendJson(res, 403, { code: "P0002", message: "not_authorized" });
    const nowIso = new Date().toISOString();
    LIVE_LOCATIONS.set(`${sid}:${user.id}`, {
      lat: Number(body.p_lat),
      lng: Number(body.p_lng),
      accuracy_m: Number(body.p_accuracy_m ?? 6),
      heading_deg: body.p_heading_deg ?? null,
      speed_mps: body.p_speed_mps ?? null,
      route_progress_m: null,
      off_route_distance_m: null,
      is_off_route: Boolean(body.p_is_off_route),
      is_behind: Boolean(body.p_is_behind),
      is_stationary: Boolean(body.p_is_stationary),
      fix_recorded_at: String(body.p_fix_recorded_at || nowIso),
      updated_at: nowIso,
    });
    return sendJson(res, 200, { accepted: true, throttled: false });
  }

  if (url.pathname === "/rest/v1/rpc/stop_live_location" && req.method === "POST") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (user) {
      const body = await readJsonBody(req);
      LIVE_LOCATIONS.delete(`${String(body?.p_session_id || "")}:${user.id}`);
    }
    return sendJson(res, 200, { stopped: true });
  }

  if (url.pathname === "/rest/v1/rpc/report_session_route_alert" && req.method === "POST") {
    return sendJson(res, 200, { sent: true });
  }

  if (url.pathname === "/rest/v1/rpc/save_drive_recording" && req.method === "POST") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (!user) return sendJson(res, 401, { message: "Unauthorized" });
    const body = await readJsonBody(req);
    const p = body?.p_payload && typeof body.p_payload === "object" ? body.p_payload : {};
    const id = `88880000-0000-4000-8000-${String(savedDriveSeq++).padStart(12, "0")}`;
    const nowIso = new Date().toISOString();
    const record = {
      id,
      user_id: user.id,
      session_id: p.session_id ?? null,
      vehicle_id: p.vehicle_id ?? null,
      vehicle_snapshot: null,
      title: String(p.title || "Drive E2E"),
      status: p.status === "interrupted" ? "interrupted" : "finished",
      started_at: p.started_at || nowIso,
      ended_at: p.ended_at || nowIso,
      duration_ms: Number(p.duration_ms ?? 0),
      paused_ms: Number(p.paused_ms ?? 0),
      distance_m: Number(p.distance_m ?? 0),
      avg_speed_kmh: p.avg_speed_kmh ?? null,
      top_speed_kmh: p.top_speed_kmh ?? null,
      zero_to_hundred_ms: p.zero_to_hundred_ms ?? null,
      best_100m_ms: p.best_100m_ms ?? null,
      best_200m_ms: p.best_200m_ms ?? null,
      best_400m_ms: p.best_400m_ms ?? null,
      best_1000m_ms: p.best_1000m_ms ?? null,
      max_lean_left_deg: p.max_lean_left_deg ?? null,
      max_lean_right_deg: p.max_lean_right_deg ?? null,
      lean_estimation_method: p.lean_estimation_method || "unavailable",
      gps_sample_count: Number(p.gps_sample_count ?? 0),
      valid_sample_count: Number(p.valid_sample_count ?? 0),
      rejected_sample_count: Number(p.rejected_sample_count ?? 0),
      imu_supported: Boolean(p.imu_supported),
      imu_permission_granted: Boolean(p.imu_permission_granted),
      interruption_reason: p.interruption_reason ?? null,
      quality_notes: Array.isArray(p.quality_notes) ? p.quality_notes : [],
      route_geometry: p.route_geometry ?? null,
      has_route_geometry: Boolean(p.route_geometry),
      created_at: nowIso,
    };
    SAVED_DRIVES.set(id, record);
    return sendJson(res, 200, id);
  }

  if (url.pathname === "/rest/v1/rpc/list_my_drives" && req.method === "POST") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (!user) return sendJson(res, 200, []);
    const list = Array.from(SAVED_DRIVES.values())
      .filter((d) => d.user_id === user.id)
      .reverse()
      .map((d) => ({
        id: d.id,
        title: d.title,
        status: d.status,
        started_at: d.started_at,
        ended_at: d.ended_at,
        duration_ms: d.duration_ms,
        paused_ms: d.paused_ms,
        distance_m: d.distance_m,
        avg_speed_kmh: d.avg_speed_kmh,
        top_speed_kmh: d.top_speed_kmh,
        zero_to_hundred_ms: d.zero_to_hundred_ms,
        best_100m_ms: d.best_100m_ms,
        best_200m_ms: d.best_200m_ms,
        best_400m_ms: d.best_400m_ms,
        best_1000m_ms: d.best_1000m_ms,
        max_lean_left_deg: d.max_lean_left_deg,
        max_lean_right_deg: d.max_lean_right_deg,
        lean_estimation_method: d.lean_estimation_method,
        vehicle_snapshot: d.vehicle_snapshot,
        has_route_geometry: d.has_route_geometry,
        created_at: d.created_at,
      }));
    return sendJson(res, 200, list);
  }

  if (url.pathname === "/rest/v1/rpc/get_my_drive" && req.method === "POST") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (!user) return sendJson(res, 200, null);
    const body = await readJsonBody(req);
    const rec = SAVED_DRIVES.get(String(body?.p_drive_id || ""));
    if (!rec || rec.user_id !== user.id) return sendJson(res, 200, null);
    return sendJson(res, 200, rec);
  }

  if (url.pathname === "/rest/v1/rpc/get_session_revamp_meta" && req.method === "POST") {
    const body = await readJsonBody(req);
    const sid = String(body?.p_session_id || "");
    if (sid === SESSION_ORGANIZER_COMPETE) {
      return sendJson(res, 200, {
        session_kind: "track_day_multiplayer",
        touring_checkpoints: null,
        drag_config: null,
        track_route_mode: "preset_circuit",
        custom_venue_route_id: null,
        payment_status: null,
      });
    }
    if (sid === SESSION_PARTICIPANT_RIDE) {
      return sendJson(res, 200, {
        session_kind: "group_ride",
        touring_checkpoints: null,
        drag_config: null,
        track_route_mode: "preset_circuit",
        custom_venue_route_id: null,
        payment_status: null,
      });
    }
    return sendJson(res, 200, null);
  }

  if (url.pathname === "/rest/v1/rpc/delete_my_drive" && req.method === "POST") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (!user) return sendJson(res, 200, false);
    const body = await readJsonBody(req);
    const rec = SAVED_DRIVES.get(String(body?.p_drive_id || ""));
    if (!rec || rec.user_id !== user.id) return sendJson(res, 200, false);
    SAVED_DRIVES.delete(rec.id);
    return sendJson(res, 200, true);
  }
  if (url.pathname === "/rest/v1/rpc/sessions_nearby") {
    return sendJson(res, 200, {
      type: "FeatureCollection",
      truncated: false,
      radius_m: 100000,
      sort: "distance",
      features: [
        {
          type: "Feature",
          id: SESSION_ORGANIZER_COMPETE,
          geometry: { type: "Point", coordinates: [106.855, -6.53] },
          properties: {
            id: SESSION_ORGANIZER_COMPETE,
            category: "track_day",
            status: "open",
            starts_at: "2099-01-01T01:00:00.000Z",
            ends_at: "2099-01-01T05:00:00.000Z",
            capacity: 20,
            vehicle_kind: "car",
            venue_id: VENUE_SENTUL_ID,
            venue_name: "Sirkuit Internasional Sentul",
            distance_m: 4200,
            accepts_requests: true,
          },
        },
        {
          type: "Feature",
          id: SESSION_PARTICIPANT_RIDE,
          geometry: { type: "Point", coordinates: [106.86, -6.54] },
          properties: {
            id: SESSION_PARTICIPANT_RIDE,
            category: "convoy",
            status: "open",
            starts_at: "2099-01-02T01:00:00.000Z",
            ends_at: "2099-01-02T05:00:00.000Z",
            capacity: 15,
            vehicle_kind: "motorcycle",
            venue_id: null,
            venue_name: null,
            distance_m: 12400,
            accepts_requests: true,
          },
        },
      ],
    });
  }
  if (url.pathname === "/rest/v1/sessions") {
    const token = bearerToken(req);
    if (token === "organizer-token") {
      const extra = Array.from({ length: 8 }, (_, idx) => ({
        id: `eeee5555-5555-4555-8555-55555555550${idx}`,
        title: `Morning Run Sentul #${idx + 1}`,
        category: idx % 2 === 0 ? "convoy" : "meet_up",
        status: "open",
        starts_at: `2099-01-0${(idx % 8) + 2}T01:00:00.000Z`,
        ends_at: `2099-01-0${(idx % 8) + 2}T05:00:00.000Z`,
        capacity: 12,
        area_label: "Bogor",
        approved_venues: null,
      }));
      return sendJson(res, 200, [
        {
          id: SESSION_ORGANIZER_COMPETE,
          title: "Sentul Track Day E2E",
          category: "track_day",
          status: "open",
          starts_at: "2099-01-01T01:00:00.000Z",
          ends_at: "2099-01-01T05:00:00.000Z",
          capacity: 20,
          area_label: null,
          approved_venues: { name: "Sirkuit Internasional Sentul", province: "Jawa Barat" },
        },
        ...extra,
      ]);
    }
    return sendJson(res, 200, []);
  }
  if (url.pathname === "/rest/v1/profiles") {
    const accept = String(req.headers.accept || "");
    const row = {
      username: "org_e2e",
      alias: "Organizer E2E",
      region_code: "ID-JB",
      verification_level: "unverified",
    };
    if (accept.includes("application/vnd.pgrst.object+json")) {
      return sendJson(res, 200, row);
    }
    return sendJson(res, 200, [row]);
  }
  if (url.pathname === "/style.json") {
    return sendJson(res, 200, {
      version: 8,
      sources: {},
      layers: [{ id: "bg", type: "background", paint: { "background-color": "#101114" } }],
    });
  }

  if (url.pathname === "/rest/v1/rpc/list_session_track_options") {
    return sendJson(res, 200, []);
  }

  if (
    url.pathname === "/rest/v1/rpc/get_my_checkin" ||
    url.pathname === "/rest/v1/rpc/get_arrival_board" ||
    url.pathname === "/rest/v1/rpc/get_session_venue_geometry" ||
    url.pathname === "/rest/v1/rpc/get_session_race_results"
  ) {
    return sendJson(res, 200, null);
  }
  // RLS-enforced saved routes RPCs & table mock for Part 2 A-to-B Route Creation E2E
  if (url.pathname === "/rest/v1/rpc/create_route" && req.method === "POST") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (!user) return sendJson(res, 401, { message: "Unauthorized" });
    const body = await readJsonBody(req);
    const coords = Array.isArray(body?.p_waypoints) ? body.p_waypoints : [];
    if (coords.length < 2 || coords.length > 100) {
      return sendJson(res, 400, { code: "23514", message: "invalid waypoint count" });
    }
    const id = `99990000-0000-4000-8000-${String(savedRouteSeq++).padStart(12, "0")}`;
    SAVED_ROUTES.set(id, {
      id,
      owner_id: user.id,
      title: String(body.p_title || ""),
      description: body.p_description ?? null,
      distance_m: approxRouteDistanceM(coords),
      waypoints: coords,
      geometry: body.p_geometry ?? { type: "LineString", coordinates: coords },
      created_at: new Date().toISOString(),
    });
    return sendJson(res, 200, id);
  }

  if (url.pathname === "/rest/v1/rpc/get_route" && req.method === "POST") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (!user) return sendJson(res, 401, { message: "Unauthorized" });
    const body = await readJsonBody(req);
    const row = SAVED_ROUTES.get(String(body?.p_id || ""));
    if (!row || row.owner_id !== user.id) return sendJson(res, 200, null);
    return sendJson(res, 200, {
      id: row.id,
      title: row.title,
      description: row.description,
      distance_m: row.distance_m,
      waypoints: row.waypoints,
      geometry: row.geometry,
      created_at: row.created_at,
    });
  }

  if (url.pathname === "/rest/v1/routes") {
    const token = bearerToken(req);
    const user = USERS_BY_TOKEN[token];
    if (!user) return sendJson(res, 200, []);
    const mine = Array.from(SAVED_ROUTES.values())
      .filter((r) => r.owner_id === user.id)
      .reverse()
      .map((r) => ({ id: r.id, title: r.title, distance_m: r.distance_m, waypoints: r.waypoints }));
    return sendJson(res, 200, mine);
  }

  if (
    url.pathname === "/rest/v1/session_join_requests" ||
    url.pathname === "/rest/v1/session_participants" ||
    url.pathname === "/rest/v1/profiles_public"
  ) {
    return sendJson(res, 200, []);
  }

  // MapTiler Geocoding primary endpoint: /geocoding/<query>.json
  if (url.pathname.startsWith("/geocoding/") && url.pathname.endsWith(".json")) {
    const rawQuery = decodeURIComponent(url.pathname.slice("/geocoding/".length, -".json".length)).toLowerCase();
    const typesParam = (url.searchParams.get("types") || "").toLowerCase();
    const isPoiQuery = typesParam === "poi";

    if (rawQuery.includes("fallbacktest") || rawQuery.includes("outagetest")) {
      return sendJson(res, 503, { message: "Simulated MapTiler upstream outage" });
    }
    const features = [];
    if (rawQuery.includes("shell") || rawQuery.includes("bsd")) {
      if (isPoiQuery) {
        features.push({
          id: "poi.shell_bsd_4",
          text_id: "Shell BSD 4",
          place_name_id: "Shell BSD 4, Jl. Pahlawan Seribu, Tangerang Selatan, Banten, Indonesia",
          place_type: ["poi"],
          relevance: 0.96,
          center: [106.6651, -6.3022],
          properties: { country_code: "id", categories: ["fuel", "gas_station"] },
        });
      } else {
        features.push({
          id: "place.bsd_city",
          text_id: "BSD City",
          place_name_id: "BSD City, Kabupaten Tangerang, Banten, Indonesia",
          place_type: ["place"],
          relevance: 0.88,
          center: [106.6525, -6.3018],
          properties: { country_code: "id" },
        });
      }
    }
    if (rawQuery.includes("sentul")) {
      features.push(
        {
          id: "poi.sentul",
          text_id: "Sirkuit Internasional Sentul",
          place_name_id: "Sirkuit Internasional Sentul, Kabupaten Bogor, West Java, Indonesia",
          place_type: ["poi"],
          center: [106.855, -6.53],
          properties: { country_code: "id" },
        },
        {
          id: "poi.sentul_plaza",
          text_id: "Sentul City Plaza",
          place_name_id: "Sentul City Plaza, Kabupaten Bogor, West Java, Indonesia",
          place_type: ["poi"],
          center: [106.845, -6.52],
          properties: { country_code: "id" },
        },
      );
    }
    if (rawQuery.includes("monas")) {
      features.push({
        id: "poi.monas",
        text_id: "Monumen Nasional (Monas)",
        place_name_id: "Monumen Nasional (Monas), Special Capital Region of Jakarta, Indonesia",
        place_type: ["poi"],
        center: [106.82715, -6.17539],
        properties: { country_code: "id" },
      });
    }
    if (rawQuery.includes("tokyo")) {
      features.push({
        id: "municipality.tokyo",
        text: "Tokyo",
        place_name: "Tokyo, Japan",
        place_type: ["municipality"],
        center: [139.6503, 35.6762],
        bbox: [138.94, 35.53, 139.92, 35.89],
        properties: { country_code: "jp" },
      });
    }
    return sendJson(res, 200, { type: "FeatureCollection", features });
  }

  // Photon fallback search endpoint
  if (url.pathname === "/api/" || url.pathname === "/api") {
    const q = (url.searchParams.get("q") || "").toLowerCase();
    if (q.includes("outagetest")) {
      return sendJson(res, 503, { message: "Simulated Photon outage" });
    }
    if (q.includes("fallbacktest")) {
      return sendJson(res, 200, {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [107.6191, -6.9175] },
            properties: {
              osm_id: 2001,
              osm_type: "N",
              type: "city",
              name: "Bandung",
              state: "West Java",
              country: "Indonesia",
              countrycode: "ID",
              extent: [107.54, -6.84, 107.74, -6.97],
            },
          },
        ],
      });
    }
    const filtered = PHOTON_RESPONSE.features.filter((f) =>
      f.properties.name.toLowerCase().includes(q) || q.includes("sentul"),
    );
    return sendJson(res, 200, { type: "FeatureCollection", features: filtered });
  }

  // OSRM route endpoint: /route/v1/<profile>/<lng1>,<lat1>;<lng2>,<lat2>
  if (url.pathname.startsWith("/route/v1/")) {
    const parts = url.pathname.split("/");
    const coordSegment = parts[4] || "";
    const [originPart] = coordSegment.split(";");
    const [originLngStr, originLatStr] = (originPart || "").split(",");
    const originLng = Number(originLngStr);
    const originLat = Number(originLatStr);

    // BSD City / Tangerang origin (Shell BSD 4) -> realistic 38.4 km route to Sentul
    if (Number.isFinite(originLng) && originLng < 106.75) {
      return sendJson(res, 200, ROUTE_SHELL_TO_SENTUL);
    }
    // If vehicle shifted south off-route (lat < -6.536), return rerouted path!
    const payload = Number.isFinite(originLat) && originLat < -6.536 ? ROUTE_REROUTED : ROUTE_INITIAL;
    return sendJson(res, 200, payload);
  }

  return sendJson(res, 404, { error: "not_found" });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[mock-nav-providers] listening on http://127.0.0.1:${PORT}`);
});
