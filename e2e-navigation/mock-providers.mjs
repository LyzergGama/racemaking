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

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);

  if (url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // Photon search endpoint
  if (url.pathname === "/api/" || url.pathname === "/api") {
    const q = (url.searchParams.get("q") || "").toLowerCase();
    const filtered = PHOTON_RESPONSE.features.filter((f) =>
      f.properties.name.toLowerCase().includes(q) || q.includes("sentul"),
    );
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ type: "FeatureCollection", features: filtered }));
    return;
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
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(payload));
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "not_found" }));
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[mock-nav-providers] listening on http://127.0.0.1:${PORT}`);
});
