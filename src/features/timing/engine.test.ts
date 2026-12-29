import { describe, expect, it } from "vitest";
import {
  buildGateFrame,
  capLapFixes,
  LapTimingEngine,
  pointInBoundary,
  pointInPolygon,
  segmentIntersect2D,
} from "./engine";
import {
  parseRaceSessionConfig,
  type GeoJsonLineString,
  type GeoJsonMultiPolygon,
  type GeoJsonPolygon,
  type TimingFix,
} from "./types";

// Exact M82V square closed circuit fixture matching real PostGIS get_race_session_config (MultiPolygon)
const BOUNDARY_POLYGON: GeoJsonPolygon = {
  type: "Polygon",
  coordinates: [
    [
      [106.84, -6.54],
      [106.86, -6.54],
      [106.86, -6.52],
      [106.84, -6.52],
      [106.84, -6.54],
    ],
  ],
};

const BOUNDARY: GeoJsonMultiPolygon = {
  type: "MultiPolygon",
  coordinates: [BOUNDARY_POLYGON.coordinates],
};

const LAYOUT: GeoJsonLineString = {
  type: "LineString",
  coordinates: [
    [106.845, -6.535],
    [106.855, -6.535],
    [106.855, -6.525],
    [106.845, -6.525],
    [106.845, -6.535],
  ],
};

const GATE: GeoJsonLineString = {
  type: "LineString",
  coordinates: [
    [106.85, -6.5354],
    [106.85, -6.5346],
  ],
};

/** Samples a fractional position u in [0, 1) around the 4-edge square circuit starting at Start/Finish (f_sf = 0.125). */
function pointAtSquareLapFraction(uRaw: number): [number, number] {
  const f = (((0.125 + uRaw) % 1) + 1) % 1;
  const seg = f * 4;
  if (seg < 1) return [106.845 + seg * 0.01, -6.535];
  if (seg < 2) return [106.855, -6.535 + (seg - 1) * 0.01];
  if (seg < 3) return [106.855 - (seg - 2) * 0.01, -6.525];
  return [106.845, -6.525 - (seg - 3) * 0.01];
}

function buildSquareLapFixes(baseMonoMs: number, stepMs = 1000, count = 120, acc = 5, reverse = false): TimingFix[] {
  const fixes: TimingFix[] = [];
  for (let k = 0; k <= count; k += 1) {
    const u = reverse ? 0.004 - (k / count) * 1.008 : -0.004 + (k / count) * 1.008;
    const [lng, lat] = pointAtSquareLapFraction(u);
    const tMono = baseMonoMs + k * stepMs;
    fixes.push({
      t_mono_ms: tMono,
      t_gps_ms: 1735000000000 + tMono,
      lat,
      lng,
      acc_m: acc,
    });
  }
  return fixes;
}

describe("timing engine pure geometry", () => {
  it("computes exact 2D segment intersections and handles parallel segments", () => {
    const hit = segmentIntersect2D(-10, 0, 10, 0, 0, -5, 0, 5);
    expect(hit).toEqual({ hit: true, alpha: 0.5, beta: 0.5 });

    const parallel = segmentIntersect2D(0, 0, 10, 0, 0, 1, 10, 1);
    expect(parallel.hit).toBe(false);

    const miss = segmentIntersect2D(-10, 0, -1, 0, 0, -5, 0, 5);
    expect(miss.hit).toBe(false);
  });

  it("derives gate forward unit tangent aligned to layout vertex order", () => {
    const frame = buildGateFrame(LAYOUT, GATE);
    expect(frame.originLng).toBeCloseTo(106.85, 6);
    expect(frame.originLat).toBeCloseTo(-6.535, 6);
    expect(frame.dirX).toBeCloseTo(1, 5);
    expect(frame.dirY).toBeCloseTo(0, 5);
  });

  it("throws when start_finish_line does not intersect layout", () => {
    const badGate: GeoJsonLineString = {
      type: "LineString",
      coordinates: [
        [106.9, -6.5],
        [106.9, -6.49],
      ],
    };
    expect(() => buildGateFrame(LAYOUT, badGate)).toThrow(/intersect/i);
  });

  it("checks pointInPolygon and pointInBoundary across Polygon and MultiPolygon including holes (CRITICAL-1)", () => {
    const polyWithHole: GeoJsonPolygon = {
      type: "Polygon",
      coordinates: [
        BOUNDARY_POLYGON.coordinates[0],
        [
          [106.848, -6.532],
          [106.852, -6.532],
          [106.852, -6.528],
          [106.848, -6.528],
          [106.848, -6.532],
        ],
      ],
    };
    expect(pointInPolygon(106.845, -6.535, polyWithHole)).toBe(true);
    expect(pointInPolygon(106.85, -6.53, polyWithHole)).toBe(false); // inside hole
    expect(pointInPolygon(106.9, -6.53, polyWithHole)).toBe(false); // outside

    const multiPoly: GeoJsonMultiPolygon = {
      type: "MultiPolygon",
      coordinates: [
        polyWithHole.coordinates,
        [
          [
            [106.91, -6.54],
            [106.92, -6.54],
            [106.92, -6.53],
            [106.91, -6.53],
            [106.91, -6.54],
          ],
        ],
      ],
    };
    expect(pointInBoundary(106.845, -6.535, multiPoly)).toBe(true); // polygon 1
    expect(pointInBoundary(106.85, -6.53, multiPoly)).toBe(false); // hole in polygon 1
    expect(pointInBoundary(106.915, -6.535, multiPoly)).toBe(true); // polygon 2
    expect(pointInBoundary(106.95, -6.535, multiPoly)).toBe(false); // outside both
  });

  it("parses real PostGIS MultiPolygon raceSessionConfig payloads (CRITICAL-1)", () => {
    const parsed = parseRaceSessionConfig({
      config_id: "11111111-1111-4111-8111-111111111111",
      session_id: "22222222-2222-4222-8222-222222222222",
      venue_name: "Sentul",
      track_name: "Full",
      layout_kind: "closed_circuit",
      direction: "counterclockwise",
      layout_length_m: 4425,
      geometry_sha256: "abc123",
      started_at: "2026-12-29T09:00:00.000Z",
      session_starts_at: "2026-12-29T09:00:00.000Z",
      session_ends_at: "2099-12-29T12:00:00.000Z",
      closed_at: null,
      boundary: BOUNDARY,
      layout: LAYOUT,
      start_finish_line: GATE,
      finish_line: null,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.boundary.type).toBe("MultiPolygon");
  });

  it("caps lap fixes to 600 points while preserving start/finish pairs and gap-bordering anchors (LOW-4)", () => {
    // 750-point lap with a 3500 ms interior pause at index 200->201
    const raw: TimingFix[] = [];
    let t = 0;
    for (let i = 0; i < 750; i += 1) {
      if (i === 201) t += 3500;
      else if (i > 0) t += 1000;
      raw.push({
        t_mono_ms: t,
        t_gps_ms: 1735000000000 + t,
        lat: -6.535,
        lng: 106.85,
        acc_m: 5,
      });
    }
    const capped = capLapFixes(raw, 600);
    expect(capped).toHaveLength(600);
    expect(capped[0].t_mono_ms).toBe(0);
    expect(capped[1].t_mono_ms).toBe(1000);
    expect(capped[598].t_mono_ms).toBe(raw[748].t_mono_ms);
    expect(capped[599].t_mono_ms).toBe(raw[749].t_mono_ms);
    // Max gap across the entire capped trace must stay <= 3500 ms (never amplified past 5000 ms gps_dropout!)
    let maxGap = 0;
    for (let i = 1; i < capped.length; i += 1) {
      maxGap = Math.max(maxGap, capped[i].t_mono_ms - capped[i - 1].t_mono_ms);
    }
    expect(maxGap).toBe(3500);
  });
});

describe("LapTimingEngine continuous Start/Finish state machine", () => {
  it("matches SQL exact sub-second interpolation (~119048 ms) and runs continuous multi-lap timing", () => {
    let seq = 0;
    const engine = new LapTimingEngine(
      { layout: LAYOUT, start_finish_line: GATE, boundary: BOUNDARY },
      { uuidGenerator: () => `00000000-0000-4000-8000-00000000000${++seq}` },
    );

    expect(engine.getSnapshot().state).toBe("armed");

    // Lap 1 (120 steps @ 1000ms) -> exact analytical crossing duration = 119048 ms
    const lap1Fixes = buildSquareLapFixes(10000, 1000, 120, 5, false);
    let firstTriggers = 0;
    const completed = [];
    for (const fix of lap1Fixes) {
      const res = engine.processFix(fix);
      if (res.firstCrossingTriggered) firstTriggers += 1;
      if (res.completedLap) completed.push(res.completedLap);
    }

    expect(firstTriggers).toBe(1);
    expect(completed).toHaveLength(1);
    expect(Math.abs(completed[0].provisionalLapMs - 119048)).toBeLessThanOrEqual(2);
    expect(completed[0].lapIndex).toBe(1);
    expect(completed[0].fixes.length).toBeGreaterThanOrEqual(120);
    expect(engine.getSnapshot().state).toBe("running");
    expect(engine.getSnapshot().currentLapNumber).toBe(2);

    // Continue seamlessly into Lap 2 (faster: 900ms steps -> ~107143 ms) without stopping session timer
    const lap2Tail = buildSquareLapFixes(131000, 900, 120, 5, false).slice(2);
    for (const fix of lap2Tail) {
      const res = engine.processFix(fix);
      if (res.completedLap) completed.push(res.completedLap);
    }

    expect(completed).toHaveLength(2);
    expect(completed[1].lapIndex).toBe(2);
    expect(engine.getSnapshot().completedLapCount).toBe(2);
    expect(engine.getSnapshot().bestLapMs).toBe(Math.min(completed[0].provisionalLapMs, completed[1].provisionalLapMs));
    expect(engine.getSnapshot().currentLapNumber).toBe(3);
  });

  it("rejects reverse crossings and enforces crossing bounce cooldown", () => {
    const engine = new LapTimingEngine({ layout: LAYOUT, start_finish_line: GATE, boundary: BOUNDARY });

    // Reverse crossing West across Start/Finish gate
    engine.processFix({ t_mono_ms: 1000, t_gps_ms: 1000, lat: -6.535, lng: 106.8505, acc_m: 5 });
    const rev = engine.processFix({ t_mono_ms: 2000, t_gps_ms: 2000, lat: -6.535, lng: 106.8495, acc_m: 5 });
    expect(rev.firstCrossingTriggered).toBe(false);
    expect(rev.snapshot.state).toBe("armed");
    expect(rev.snapshot.warning).toBe("reverse_crossing");

    // Forward crossing arms Lap 1
    const start = engine.processFix({ t_mono_ms: 3000, t_gps_ms: 3000, lat: -6.535, lng: 106.8505, acc_m: 5 });
    expect(start.firstCrossingTriggered).toBe(true);
    expect(start.snapshot.state).toBe("running");

    // Immediate bounce back and forward within 5s cooldown must NOT trigger a lap
    engine.processFix({ t_mono_ms: 4000, t_gps_ms: 4000, lat: -6.535, lng: 106.8495, acc_m: 5 });
    const bounce = engine.processFix({ t_mono_ms: 5000, t_gps_ms: 5000, lat: -6.535, lng: 106.8505, acc_m: 5 });
    expect(bounce.completedLap).toBeNull();
    expect(bounce.snapshot.completedLapCount).toBe(0);
  });

  it("collapses exact vertex-touch crossing across two adjacent segments into a single event", () => {
    const engine = new LapTimingEngine(
      { layout: LAYOUT, start_finish_line: GATE, boundary: BOUNDARY },
      { minCrossingCooldownMs: 0 },
    );
    engine.processFix({ t_mono_ms: 1000, t_gps_ms: 1000, lat: -6.535, lng: 106.8495, acc_m: 5 });
    const touch = engine.processFix({ t_mono_ms: 2000, t_gps_ms: 2000, lat: -6.535, lng: 106.85, acc_m: 5 });
    const after = engine.processFix({ t_mono_ms: 3000, t_gps_ms: 3000, lat: -6.535, lng: 106.8505, acc_m: 5 });
    expect(touch.firstCrossingTriggered).toBe(true);
    expect(after.completedLap).toBeNull();
  });

  it("ignores stale/clock-divergent fixes, clears isMoving on markGpsLost, and flags sustained outside-venue exit", () => {
    const engine = new LapTimingEngine({ layout: LAYOUT, start_finish_line: GATE, boundary: BOUNDARY });

    // Stationary low-speed movement (< 10 km/h)
    engine.processFix({ t_mono_ms: 1000, t_gps_ms: 1000, lat: -6.535, lng: 106.848, acc_m: 6 });
    const slow = engine.processFix({ t_mono_ms: 2000, t_gps_ms: 2000, lat: -6.535, lng: 106.84801, acc_m: 6 });
    expect(slow.snapshot.isMoving).toBe(false);

    // Duplicate cached fix ignored
    const stale = engine.processFix({ t_mono_ms: 3000, t_gps_ms: 2000, lat: -6.535, lng: 106.84801, acc_m: 6 });
    expect(stale.snapshot.warning).toBe("stale_fix");

    // Non-monotonic timestamp ignored
    const back = engine.processFix({ t_mono_ms: 1500, t_gps_ms: 3000, lat: -6.535, lng: 106.8485, acc_m: 6 });
    expect(back.snapshot.warning).toBe("stale_fix");

    // Clock-divergent t_gps_ms (> 2000 ms divergence from dt_mono_ms) ignored (MEDIUM-2 parity with SQL)
    const divergent = engine.processFix({ t_mono_ms: 3000, t_gps_ms: 6500, lat: -6.535, lng: 106.8485, acc_m: 6 });
    expect(divergent.snapshot.warning).toBe("stale_fix");
    expect(divergent.snapshot.lastFixMonoMs).toBe(2000);

    // Fast move > 10 km/h + GPS dropout > 5s
    const dropout = engine.processFix({ t_mono_ms: 9000, t_gps_ms: 9000, lat: -6.535, lng: 106.8495, acc_m: 6 });
    expect(dropout.snapshot.isMoving).toBe(true);
    expect(dropout.snapshot.warning).toBe("gps_dropout");

    // GPS loss clears isMoving so rider is never trapped (HIGH-5)
    const lostSnap = engine.markGpsLost();
    expect(lostSnap.isMoving).toBe(false);
    expect(lostSnap.gpsQuality).toBe("lost");

    // Background pause & resume
    expect(engine.markPausedForBackground().state).toBe("paused");
    expect(engine.resumeFromBackground().state).toBe("armed");

    // Outside venue boundary for >= 15s
    const out1 = engine.processFix({ t_mono_ms: 10000, t_gps_ms: 10000, lat: -6.5, lng: 106.85, acc_m: 5 });
    expect(out1.outsideVenueExceeded).toBe(false);
    expect(out1.snapshot.warning).toBe("outside_venue");
    const out2 = engine.processFix({ t_mono_ms: 26000, t_gps_ms: 26000, lat: -6.5, lng: 106.85, acc_m: 5 });
    expect(out2.outsideVenueExceeded).toBe(true);
  });
});
