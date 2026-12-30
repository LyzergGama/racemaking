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

  if (url.pathname === "/rest/v1/rpc/list_my_join_requests" || url.pathname === "/rest/v1/rpc/list_my_notifications") {
    return sendJson(res, 200, []);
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
  if (
    url.pathname === "/rest/v1/session_join_requests" ||
    url.pathname === "/rest/v1/session_participants" ||
    url.pathname === "/rest/v1/profiles_public" ||
    url.pathname === "/rest/v1/routes"
  ) {
    return sendJson(res, 200, []);
  }

  // MapTiler Geocoding primary endpoint: /geocoding/<query>.json
  if (url.pathname.startsWith("/geocoding/") && url.pathname.endsWith(".json")) {
    const rawQuery = decodeURIComponent(url.pathname.slice("/geocoding/".length, -".json".length)).toLowerCase();
    if (rawQuery.includes("fallbacktest") || rawQuery.includes("outagetest")) {
      return sendJson(res, 503, { message: "Simulated MapTiler upstream outage" });
    }
    const features = [];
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
    const [, originLatStr] = (originPart || "").split(",");
    const originLat = Number(originLatStr);

    // If vehicle shifted south off-route (lat < -6.536), return rerouted path!
    const payload = Number.isFinite(originLat) && originLat < -6.536 ? ROUTE_REROUTED : ROUTE_INITIAL;
    return sendJson(res, 200, payload);
  }

  return sendJson(res, 404, { error: "not_found" });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[mock-nav-providers] listening on http://127.0.0.1:${PORT}`);
});
