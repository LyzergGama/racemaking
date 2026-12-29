import http from "node:http";

/**
 * Deterministic local mock Supabase HTTP server for Phase 8 timing E2E tests (port 54398).
 * Never touches real Supabase Cloud or local user databases.
 */
const PORT = Number(process.env.MOCK_SUPABASE_PORT ?? 54398);

const SESSION_ID = "88888888-8888-4888-8888-888888888888";
const CONFIG_ID = "77777777-7777-4777-8777-777777777777";
const RUN_ID = "66666666-6666-4666-8666-666666666666";
const VEHICLE_ID = "55555555-5555-4555-8555-555555555555";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const HASH = "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890";

let state = createInitialState();

function createInitialState() {
  return {
    mode: "live", // "live" | "completed_expired"
    failNextSubmitCount: 0,
    submittedLaps: [],
    runFinished: false,
  };
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json", ...CORS });
  res.end(JSON.stringify(body));
}

function readBody(req) {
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

const CONFIG_PAYLOAD = {
  config_id: CONFIG_ID,
  session_id: SESSION_ID,
  venue_name: "Sirkuit Sentul E2E",
  track_name: "Full Circuit",
  layout_kind: "closed_circuit",
  direction: "counterclockwise",
  layout_length_m: 4425,
  geometry_sha256: HASH,
  started_at: "2026-12-29T09:00:00.000Z",
  session_starts_at: "2026-12-29T09:00:00.000Z",
  session_ends_at: "2099-12-29T12:00:00.000Z",
  closed_at: null,
  boundary: {
    type: "MultiPolygon",
    coordinates: [
      [
        [
          [106.84, -6.54],
          [106.86, -6.54],
          [106.86, -6.52],
          [106.84, -6.52],
          [106.84, -6.54],
        ],
      ],
    ],
  },
  layout: {
    type: "LineString",
    coordinates: [
      [106.845, -6.535],
      [106.855, -6.535],
      [106.855, -6.525],
      [106.845, -6.525],
      [106.845, -6.535],
    ],
  },
  start_finish_line: {
    type: "LineString",
    coordinates: [
      [106.85, -6.5354],
      [106.85, -6.5346],
    ],
  },
  finish_line: null,
};

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS);
    res.end();
    return;
  }

  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  const path = url.pathname;

  if (path === "/health") return json(res, 200, { ok: true });

  if (path === "/__e2e/reset") {
    state = createInitialState();
    return json(res, 200, state);
  }
  if (path === "/__e2e/state") {
    const body = await readBody(req);
    if (body.mode) state.mode = body.mode;
    if (typeof body.failNextSubmitCount === "number") state.failNextSubmitCount = body.failNextSubmitCount;
    return json(res, 200, state);
  }

  if (path === "/auth/v1/user") {
    return json(res, 200, {
      id: USER_ID,
      aud: "authenticated",
      role: "authenticated",
      email: "rider@e2e.test",
      app_metadata: { provider: "email" },
      user_metadata: { username: "e2e_rider" },
    });
  }

  if (path === "/rest/v1/vehicles") {
    return json(res, 200, [
      { id: VEHICLE_ID, kind: "car", make: "Honda", model: "Civic Type R", year: 2023 },
    ]);
  }

  if (path === "/rest/v1/rpc/get_joined_session") {
    if (state.mode !== "live") return json(res, 200, null);
    return json(res, 200, {
      id: SESSION_ID,
      title: "Track Day Sentul E2E",
      description: "Sesi sirkuit tertutup untuk uji timing Phase 8.",
      category: "track_session",
      status: "in_progress",
      starts_at: "2026-12-29T09:00:00.000Z",
      ends_at: "2099-12-29T12:00:00.000Z",
      capacity: 12,
      requirements: "Helm & sabuk pengaman",
      vehicle_kind: "car",
      area_label: null,
      destination_label: null,
      venue_id: "99999999-9999-4999-8999-999999999999",
      approved_venues: { name: "Sirkuit Sentul E2E", province: "Jawa Barat" },
      organizer: { username: "secret_org_name", alias: "Org Alias" },
      meeting_point: null,
      has_route: false,
    });
  }

  if (path === "/rest/v1/rpc/list_my_join_requests") {
    return json(res, 200, [
      {
        request_id: "12345678-1234-4123-8123-123456789012",
        session_id: SESSION_ID,
        request_status: "approved",
        requested_at: "2026-12-28T08:00:00.000Z",
        resolved_at: "2026-12-28T09:00:00.000Z",
        session_category: "track_session",
        session_status: state.mode === "live" ? "in_progress" : "completed",
        starts_at: "2026-12-29T09:00:00.000Z",
        ends_at: state.mode === "live" ? "2099-12-29T12:00:00.000Z" : "2026-12-29T10:00:00.000Z",
        participant_status: "active",
      },
    ]);
  }

  if (path === "/rest/v1/rpc/get_my_check_in") {
    return json(res, 200, {
      opened: true,
      deadline: "2026-12-29T08:55:00.000Z",
      radius_m: 150,
      has_meeting_point: false,
      verified: true,
      method: "manual",
      server_now: new Date().toISOString(),
    });
  }

  if (path === "/rest/v1/rpc/get_session_venue_geometry") {
    return json(res, 200, null);
  }

  if (path === "/rest/v1/rpc/get_race_session_config") {
    if (state.mode !== "live") return json(res, 200, null);
    return json(res, 200, CONFIG_PAYLOAD);
  }

  if (path === "/rest/v1/rpc/get_timing_clock") {
    return json(res, 200, new Date().toISOString());
  }

  if (path === "/rest/v1/rpc/start_race_run") {
    return json(res, 200, {
      run_id: RUN_ID,
      config_id: CONFIG_ID,
      session_id: SESSION_ID,
      armed_at: new Date().toISOString(),
      vehicle_kind: "car",
      vehicle_label: "Honda Civic Type R (2023)",
      verification_tier: "web_unverified",
    });
  }

  if (path === "/rest/v1/rpc/submit_lap_attempt") {
    const body = await readBody(req);
    if (state.failNextSubmitCount > 0) {
      state.failNextSubmitCount -= 1;
      return json(res, 503, { code: "57P03", message: "temporarily unavailable" });
    }

    const existing = state.submittedLaps.find((l) => l.idempotency_key === body.p_idempotency_key);
    if (existing) {
      return json(res, 200, {
        lap_id: existing.lap_id,
        lap_number: existing.lap_number,
        server_lap_ms: existing.server_lap_ms,
        lap_started_at: existing.lap_started_at,
        lap_ended_at: existing.lap_ended_at,
        validation_status: existing.validation_status,
        verification_tier: "web_unverified",
        rejection_reasons: existing.rejection_reasons,
        idempotent_replay: true,
      });
    }

    const lapNum = state.submittedLaps.length + 1;
    const isRejected = lapNum === 2; // Lap 1 valid (119048 ms), Lap 2 rejected with poor_gate_accuracy
    const record = {
      lap_id: `00000000-0000-4000-8000-00000000000${lapNum}`,
      run_id: RUN_ID,
      config_id: CONFIG_ID,
      session_id: SESSION_ID,
      idempotency_key: body.p_idempotency_key,
      lap_number: lapNum,
      server_lap_ms: isRejected ? 124500 : 119048,
      lap_started_at: "2026-12-29T09:10:00.000Z",
      lap_ended_at: "2026-12-29T09:11:59.048Z",
      validation_status: isRejected ? "rejected" : "valid",
      verification_tier: "web_unverified",
      moderation_status: "none",
      rejection_reasons: isRejected ? ["poor_gate_accuracy"] : [],
      fix_count: Array.isArray(body.p_fixes) ? body.p_fixes.length : 121,
      median_accuracy_m: isRejected ? 18 : 5,
      max_gap_ms: 1000,
      corridor_pct: 100,
      measured_distance_m: 4425,
      vehicle_kind: "car",
      vehicle_label: "Honda Civic Type R (2023)",
      venue_name: "Sirkuit Sentul E2E",
      track_name: "Full Circuit",
      session_category: "track_session",
      geometry_sha256: HASH,
      received_at: new Date().toISOString(),
    };
    state.submittedLaps.unshift(record);

    return json(res, 200, {
      lap_id: record.lap_id,
      lap_number: record.lap_number,
      server_lap_ms: record.server_lap_ms,
      lap_started_at: record.lap_started_at,
      lap_ended_at: record.lap_ended_at,
      validation_status: record.validation_status,
      verification_tier: "web_unverified",
      rejection_reasons: record.rejection_reasons,
      idempotent_replay: false,
    });
  }

  if (path === "/rest/v1/rpc/finish_race_run") {
    state.runFinished = true;
    return json(res, 200, {
      run_id: RUN_ID,
      status: "finished",
      ended_at: new Date().toISOString(),
    });
  }

  if (path === "/rest/v1/rpc/list_my_laps") {
    return json(res, 200, state.submittedLaps);
  }

  if (path === "/rest/v1/rpc/get_session_race_results") {
    const myValid = state.submittedLaps.filter((l) => l.validation_status === "valid");
    const rows = [
      {
        rank: 1,
        is_me: false,
        vehicle_kind: "car",
        best_lap_ms: 107143,
        valid_lap_count: 3,
        best_lap_recorded_at: "2026-12-29T09:15:00.000Z",
        verification_tier: "web_unverified",
      },
    ];
    if (myValid.length > 0) {
      rows.push({
        rank: 2,
        is_me: true,
        vehicle_kind: "car",
        best_lap_ms: Math.min(...myValid.map((l) => l.server_lap_ms)),
        valid_lap_count: myValid.length,
        best_lap_recorded_at: myValid[0].lap_ended_at,
        verification_tier: "web_unverified",
      });
    }
    return json(res, 200, {
      session_id: SESSION_ID,
      category: "track_session",
      starts_at: "2026-12-29T09:00:00.000Z",
      session_status: state.mode === "live" ? "in_progress" : "completed",
      venue_name: "Sirkuit Sentul E2E",
      track_name: "Full Circuit",
      layout_kind: "closed_circuit",
      geometry_sha256: HASH,
      started_at: "2026-12-29T09:00:00.000Z",
      closed_at: state.mode === "live" ? null : "2026-12-29T10:00:00.000Z",
      results: rows,
    });
  }

  json(res, 404, { message: `Unhandled mock route: ${path}` });
});

server.listen(PORT, "127.0.0.1", () => {
  process.stdout.write(`mock-supabase listening on http://127.0.0.1:${PORT}\n`);
});
