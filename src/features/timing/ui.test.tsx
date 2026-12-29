// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";
import { AnonymousResultsBoard } from "./AnonymousResultsBoard";
import type { ForegroundGpsCallbacks } from "./capture";
import type { TimingRpcClient } from "./client";
import { OfflineLapSyncBanner } from "./OfflineLapSyncBanner";
import { PersonalLapHistory } from "./PersonalLapHistory";
import { LapUploadQueue, MemoryLapQueueStorage } from "./queue";
import { RaceTimingHud } from "./RaceTimingHud";
import type { CompatibleVehicle, PersonalLap, RaceSessionConfig, SessionRaceResults, TimingFix } from "./types";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));

const wrap = (ui: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="id" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

const CONFIG: RaceSessionConfig = {
  config_id: "11111111-1111-4111-8111-111111111111",
  session_id: "22222222-2222-4222-8222-222222222222",
  venue_name: "Sirkuit Sentul",
  track_name: "Full Circuit",
  layout_kind: "closed_circuit",
  direction: "counterclockwise",
  layout_length_m: 4425,
  geometry_sha256: "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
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

const VEHICLES: CompatibleVehicle[] = [
  { id: "33333333-3333-4333-8333-333333333333", kind: "car", label: "Honda Civic Type R (2023)" },
];

function pointAtFraction(uRaw: number): [number, number] {
  const f = (((0.125 + uRaw) % 1) + 1) % 1;
  const seg = f * 4;
  if (seg < 1) return [106.845 + seg * 0.01, -6.535];
  if (seg < 2) return [106.855, -6.535 + (seg - 1) * 0.01];
  if (seg < 3) return [106.855 - (seg - 2) * 0.01, -6.525];
  return [106.845, -6.525 - (seg - 3) * 0.01];
}

function makeLoopFixes(baseMono = 10000): TimingFix[] {
  const out: TimingFix[] = [];
  for (let k = 0; k <= 120; k += 1) {
    const u = -0.004 + (k / 120) * 1.008;
    const [lng, lat] = pointAtFraction(u);
    const tMono = baseMono + k * 1000;
    out.push({ t_mono_ms: tMono, t_gps_ms: 1735000000000 + tMono, lat, lng, acc_m: 5 });
  }
  return out;
}

beforeEach(() => {
  refreshMock.mockReset();
});
afterEach(cleanup);

describe("RaceTimingHud", () => {
  it("requires explicit opt-in, arms online with selected vehicle, runs continuous loop, locks stop while moving, and requires stationary hold-to-stop", async () => {
    const user = userEvent.setup();
    let gpsCallbacks: ForegroundGpsCallbacks | null = null;
    const stopGps = vi.fn();

    const rpc: TimingRpcClient = {
      getTimingClock: vi.fn(async () => "2026-12-29T10:00:00.000Z"),
      startRaceRun: vi.fn(async () => ({
        ok: true as const,
        data: {
          run_id: "44444444-4444-4444-8444-444444444444",
          config_id: CONFIG.config_id,
          session_id: CONFIG.session_id!,
          armed_at: "2026-12-29T10:00:00.000Z",
          vehicle_kind: "car" as const,
          vehicle_label: "Honda Civic Type R (2023)",
          verification_tier: "web_unverified" as const,
        },
      })),
      submitLapAttempt: vi.fn(async () => ({
        ok: true as const,
        data: {
          lap_id: "55555555-5555-4555-8555-555555555555",
          lap_number: 1,
          server_lap_ms: 119048,
          lap_started_at: "2026-12-29T10:00:10.000Z",
          lap_ended_at: "2026-12-29T10:02:09.048Z",
          validation_status: "valid" as const,
          verification_tier: "web_unverified" as const,
          rejection_reasons: [],
          idempotent_replay: false,
        },
      })),
      finishRaceRun: vi.fn(async () => ({
        ok: true as const,
        data: {
          run_id: "44444444-4444-4444-8444-444444444444",
          status: "finished" as const,
          ended_at: "2026-12-29T10:03:00.000Z",
        },
      })),
    };

    const queue = new LapUploadQueue(new MemoryLapQueueStorage());

    wrap(
      <RaceTimingHud
        config={CONFIG}
        vehicles={VEHICLES}
        rpcClient={rpc}
        uploadQueue={queue}
        gpsStarter={(cbs) => {
          gpsCallbacks = cbs;
          return { stop: stopGps };
        }}
        wakeLockRequester={async () => ({ supported: false, active: false, release: async () => undefined })}
        motionStarter={() => ({ drainSummary: () => null, stop: () => undefined })}
      />,
    );

    // Pre-grid: GPS not started yet, provisional badge and safety notice visible
    expect(gpsCallbacks).toBeNull();
    expect(screen.getByText(/WEB · BELUM TERVERIFIKASI/)).toBeTruthy();
    expect(screen.getByText(/Hanya untuk lintasan tertutup resmi/)).toBeTruthy();

    // Select vehicle and arm online
    await user.selectOptions(screen.getByRole("combobox"), VEHICLES[0].id);
    await user.click(screen.getByTestId("arm-timing-btn"));

    await waitFor(() => expect(screen.getByTestId("timing-phase-badge").textContent).toBe("SIAGA DI GARIS"));
    expect(rpc.startRaceRun).toHaveBeenCalledWith(CONFIG.session_id, VEHICLES[0].id);
    expect(screen.getByText(/Wake Lock tidak didukung/i)).toBeTruthy();
    expect(gpsCallbacks).not.toBeNull();

    // Stream a complete closed-circuit loop (first crossing starts timer; second crossing submits Lap 1)
    const fixes = makeLoopFixes(10000);
    await act(async () => {
      for (const fix of fixes) {
        gpsCallbacks!.onFix(fix);
      }
    });

    await waitFor(() => expect(rpc.submitLapAttempt).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("best-lap-value").textContent).toBe("1:59.048"));
    expect(screen.getByTestId("timing-phase-badge").textContent).toBe("BERJALAN");

    // While moving > 10 km/h, Stop button MUST be disabled with motion-lock banner
    expect(screen.getByTestId("motion-lock-banner")).toBeTruthy();
    expect((screen.getByTestId("stop-timing-btn") as HTMLButtonElement).disabled).toBe(true);

    // Queue was immediately purged upon server ack (zero lingering raw GPS)
    expect(await queue.listPending()).toHaveLength(0);

    // Rider comes to a stop (< 10 km/h) -> Stop unlocks
    await act(async () => {
      const last = fixes[fixes.length - 1];
      gpsCallbacks!.onFix({
        t_mono_ms: last.t_mono_ms + 2000,
        t_gps_ms: last.t_gps_ms + 2000,
        lat: last.lat,
        lng: last.lng + 0.000001,
        acc_m: 5,
      });
    });

    const stopBtn = screen.getByTestId("stop-timing-btn") as HTMLButtonElement;
    expect(stopBtn.disabled).toBe(false);

    // MEDIUM-1: brief single tap MUST NOT accidentally stop the run
    await user.click(stopBtn);
    expect(rpc.finishRaceRun).not.toHaveBeenCalled();
    expect(screen.getByTestId("timing-phase-badge").textContent).toBe("BERJALAN");

    // MEDIUM-1: stationary 1.5 s hold-to-stop ends the run cleanly
    fireEvent.pointerDown(stopBtn, { pointerType: "touch", button: 0 });
    await waitFor(() => expect(rpc.finishRaceRun).toHaveBeenCalledWith("44444444-4444-4444-8444-444444444444"), {
      timeout: 3000,
    });
    fireEvent.pointerUp(stopBtn);
    expect(stopGps).toHaveBeenCalled();
    expect(screen.getByTestId("timing-phase-badge").textContent).toBe("SELESAI");
  });

  it("queues lap offline on transient failure and flushes when rider clicks Sync Now", async () => {
    const user = userEvent.setup();
    let gpsCallbacks: ForegroundGpsCallbacks | null = null;
    const submitLapAttempt = vi
      .fn()
      .mockResolvedValueOnce({ ok: false as const, error: { message: "network_error" }, transient: true })
      .mockResolvedValueOnce({
        ok: true as const,
        data: {
          lap_id: "66666666-6666-4666-8666-666666666666",
          lap_number: 1,
          server_lap_ms: 119048,
          lap_started_at: "2026-12-29T10:00:10.000Z",
          lap_ended_at: "2026-12-29T10:02:09.048Z",
          validation_status: "rejected" as const,
          verification_tier: "web_unverified" as const,
          rejection_reasons: ["poor_gate_accuracy"],
          idempotent_replay: false,
        },
      });

    const rpc: TimingRpcClient = {
      getTimingClock: vi.fn(async () => "2026-12-29T10:00:00.000Z"),
      startRaceRun: vi.fn(async () => ({
        ok: true as const,
        data: {
          run_id: "44444444-4444-4444-8444-444444444444",
          config_id: CONFIG.config_id,
          session_id: CONFIG.session_id!,
          armed_at: "2026-12-29T10:00:00.000Z",
          vehicle_kind: null,
          vehicle_label: null,
          verification_tier: "web_unverified" as const,
        },
      })),
      submitLapAttempt,
      finishRaceRun: vi.fn(async () => ({
        ok: true as const,
        data: { run_id: "44444444-4444-4444-8444-444444444444", status: "finished" as const, ended_at: "2026-12-29T10:03:00.000Z" },
      })),
    };

    const queue = new LapUploadQueue(new MemoryLapQueueStorage());

    wrap(
      <RaceTimingHud
        config={CONFIG}
        vehicles={[]}
        rpcClient={rpc}
        uploadQueue={queue}
        gpsStarter={(cbs) => {
          gpsCallbacks = cbs;
          return { stop: vi.fn() };
        }}
        wakeLockRequester={async () => ({ supported: true, active: true, release: async () => undefined })}
        motionStarter={() => ({ drainSummary: () => null, stop: () => undefined })}
      />,
    );

    await user.click(screen.getByTestId("arm-timing-btn"));
    await waitFor(() => expect(gpsCallbacks).not.toBeNull());

    await act(async () => {
      for (const fix of makeLoopFixes(10000)) gpsCallbacks!.onFix(fix);
    });

    // Transient network failure keeps packet queued
    await waitFor(() => expect(screen.getByTestId("offline-queue-banner")).toBeTruthy());
    expect(await queue.listPending()).toHaveLength(1);

    // Retry succeeds -> shows server rejection reason and purges queue
    await user.click(screen.getByRole("button", { name: /Sinkronkan sekarang/i }));
    await waitFor(() => expect(screen.queryByTestId("offline-queue-banner")).toBeNull());
    expect(screen.getByText(/melebihi 15 m/i)).toBeTruthy();
    expect(await queue.listPending()).toHaveLength(0);
  });

  it("auto-stops foreground GPS and finishes run after >= 15 s sustained outside-venue exit (HIGH-3)", async () => {
    const user = userEvent.setup();
    let gpsCallbacks: ForegroundGpsCallbacks | null = null;
    const stopGps = vi.fn();

    const rpc: TimingRpcClient = {
      getTimingClock: vi.fn(async () => "2026-12-29T10:00:00.000Z"),
      startRaceRun: vi.fn(async () => ({
        ok: true as const,
        data: {
          run_id: "44444444-4444-4444-8444-444444444444",
          config_id: CONFIG.config_id,
          session_id: CONFIG.session_id!,
          armed_at: "2026-12-29T10:00:00.000Z",
          vehicle_kind: null,
          vehicle_label: null,
          verification_tier: "web_unverified" as const,
        },
      })),
      submitLapAttempt: vi.fn(),
      finishRaceRun: vi.fn(async () => ({
        ok: true as const,
        data: { run_id: "44444444-4444-4444-8444-444444444444", status: "aborted" as const, ended_at: "2026-12-29T10:01:00.000Z" },
      })),
    };

    wrap(
      <RaceTimingHud
        config={CONFIG}
        vehicles={[]}
        rpcClient={rpc}
        uploadQueue={new LapUploadQueue(new MemoryLapQueueStorage())}
        gpsStarter={(cbs) => {
          gpsCallbacks = cbs;
          return { stop: stopGps };
        }}
        wakeLockRequester={async () => ({ supported: true, active: true, release: async () => undefined })}
        motionStarter={() => ({ drainSummary: () => null, stop: () => undefined })}
      />,
    );

    await user.click(screen.getByTestId("arm-timing-btn"));
    await waitFor(() => expect(gpsCallbacks).not.toBeNull());

    // Exit venue boundary and stay outside >= 15 seconds
    await act(async () => {
      gpsCallbacks!.onFix({ t_mono_ms: 1000, t_gps_ms: 1735000001000, lat: -6.5, lng: 106.85, acc_m: 5 });
      gpsCallbacks!.onFix({ t_mono_ms: 17000, t_gps_ms: 1735000017000, lat: -6.5, lng: 106.85, acc_m: 5 });
    });

    await waitFor(() => expect(stopGps).toHaveBeenCalled());
    await waitFor(() => expect(rpc.finishRaceRun).toHaveBeenCalledWith("44444444-4444-4444-8444-444444444444"));
    expect(screen.getByTestId("timing-phase-badge").textContent).toBe("SELESAI");
    expect(screen.getByTestId("outside-venue-stopped")).toBeTruthy();
  });

  it("unlocks motion-locked stop button when GPS signal is lost (HIGH-5)", async () => {
    const user = userEvent.setup();
    let gpsCallbacks: ForegroundGpsCallbacks | null = null;

    const rpc: TimingRpcClient = {
      getTimingClock: vi.fn(async () => "2026-12-29T10:00:00.000Z"),
      startRaceRun: vi.fn(async () => ({
        ok: true as const,
        data: {
          run_id: "44444444-4444-4444-8444-444444444444",
          config_id: CONFIG.config_id,
          session_id: CONFIG.session_id!,
          armed_at: "2026-12-29T10:00:00.000Z",
          vehicle_kind: null,
          vehicle_label: null,
          verification_tier: "web_unverified" as const,
        },
      })),
      submitLapAttempt: vi.fn(),
      finishRaceRun: vi.fn(async () => ({
        ok: true as const,
        data: { run_id: "44444444-4444-4444-8444-444444444444", status: "aborted" as const, ended_at: "2026-12-29T10:01:00.000Z" },
      })),
    };

    wrap(
      <RaceTimingHud
        config={CONFIG}
        vehicles={[]}
        rpcClient={rpc}
        uploadQueue={new LapUploadQueue(new MemoryLapQueueStorage())}
        gpsStarter={(cbs) => {
          gpsCallbacks = cbs;
          return { stop: vi.fn() };
        }}
        wakeLockRequester={async () => ({ supported: true, active: true, release: async () => undefined })}
        motionStarter={() => ({ drainSummary: () => null, stop: () => undefined })}
      />,
    );

    await user.click(screen.getByTestId("arm-timing-btn"));
    await waitFor(() => expect(gpsCallbacks).not.toBeNull());

    // Simulate moving > 10 km/h -> stop button disabled
    await act(async () => {
      gpsCallbacks!.onFix({ t_mono_ms: 1000, t_gps_ms: 1735000001000, lat: -6.535, lng: 106.849, acc_m: 5 });
      gpsCallbacks!.onFix({ t_mono_ms: 2000, t_gps_ms: 1735000002000, lat: -6.535, lng: 106.8495, acc_m: 5 });
    });
    expect((screen.getByTestId("stop-timing-btn") as HTMLButtonElement).disabled).toBe(true);

    // GPS signal drops (e.g. pit garage) -> stop button MUST unlock so rider is never trapped
    await act(async () => {
      gpsCallbacks!.onQualityError("lost");
    });
    expect((screen.getByTestId("stop-timing-btn") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("AnonymousResultsBoard", () => {
  it("renders ranked anonymous competitors with Kamu ONLY on is_me and zero peer identity", () => {
    const data: SessionRaceResults = {
      session_id: "22222222-2222-4222-8222-222222222222",
      category: "track_session",
      starts_at: "2026-12-29T09:00:00.000Z",
      session_status: "completed",
      venue_name: "Sirkuit Sentul",
      track_name: "Full Circuit",
      layout_kind: "closed_circuit",
      geometry_sha256: "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
      started_at: "2026-12-29T09:00:00.000Z",
      closed_at: "2026-12-29T11:00:00.000Z",
      results: [
        {
          rank: 1,
          is_me: false,
          vehicle_kind: "car",
          best_lap_ms: 107143,
          valid_lap_count: 4,
          best_lap_recorded_at: "2026-12-29T09:20:00.000Z",
          verification_tier: "web_unverified",
        },
        {
          rank: 2,
          is_me: true,
          vehicle_kind: "car",
          best_lap_ms: 119048,
          valid_lap_count: 2,
          best_lap_recorded_at: "2026-12-29T09:25:00.000Z",
          verification_tier: "web_unverified",
        },
      ],
    };

    wrap(<AnonymousResultsBoard data={data} showFullPageLink />);

    expect(screen.getByText("Peserta #1")).toBeTruthy();
    expect(screen.getByText("Peserta #2")).toBeTruthy();
    expect(screen.getByText("1:47.143")).toBeTruthy();
    expect(screen.getByText("1:59.048")).toBeTruthy();
    expect(screen.getAllByText("Kamu")).toHaveLength(1);
    expect(screen.getByText(/WEB · BELUM TERVERIFIKASI/)).toBeTruthy();
  });
});

describe("PersonalLapHistory & OfflineLapSyncBanner", () => {
  it("renders valid and rejected laps including deleted-session history preservation", () => {
    const laps: PersonalLap[] = [
      {
        lap_id: "77777777-7777-4777-8777-777777777777",
        run_id: "44444444-4444-4444-8444-444444444444",
        config_id: CONFIG.config_id,
        session_id: CONFIG.session_id,
        lap_number: 1,
        server_lap_ms: 119048,
        lap_started_at: "2026-12-29T09:10:00.000Z",
        lap_ended_at: "2026-12-29T09:11:59.048Z",
        validation_status: "valid",
        verification_tier: "web_unverified",
        moderation_status: "none",
        rejection_reasons: [],
        fix_count: 121,
        median_accuracy_m: 5,
        max_gap_ms: 1000,
        corridor_pct: 100,
        measured_distance_m: 4430,
        vehicle_kind: "car",
        vehicle_label: "Honda Civic Type R (2023)",
        venue_name: "Sirkuit Sentul",
        track_name: "Full Circuit",
        session_category: "track_session",
        geometry_sha256: CONFIG.geometry_sha256,
        received_at: "2026-12-29T09:12:00.000Z",
      },
      {
        lap_id: "88888888-8888-4888-8888-888888888888",
        run_id: "44444444-4444-4444-8444-444444444444",
        config_id: CONFIG.config_id,
        session_id: null,
        lap_number: 2,
        server_lap_ms: 95000,
        lap_started_at: "2026-12-29T09:15:00.000Z",
        lap_ended_at: "2026-12-29T09:16:35.000Z",
        validation_status: "rejected",
        verification_tier: "web_unverified",
        moderation_status: "none",
        rejection_reasons: ["off_track_corridor"],
        fix_count: 95,
        median_accuracy_m: 6,
        max_gap_ms: 1000,
        corridor_pct: 60,
        measured_distance_m: 3100,
        vehicle_kind: null,
        vehicle_label: null,
        venue_name: "Sirkuit Sentul",
        track_name: "Full Circuit",
        session_category: "track_session",
        geometry_sha256: CONFIG.geometry_sha256,
        received_at: "2026-12-29T09:16:36.000Z",
      },
    ];

    wrap(<PersonalLapHistory laps={laps} />);
    expect(screen.getByText("1:59.048")).toBeTruthy();
    expect(screen.getByText(/Honda Civic Type R \(2023\)/)).toBeTruthy();
    expect(screen.getByText(/menyimpang di luar koridor/i)).toBeTruthy();
    expect(screen.getByText(/Sesi sudah dihapus/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Lihat hasil sesi/i })).toBeTruthy();
  });

  it("flushes delayed queued laps on results/laps page mount and refreshes router", async () => {
    const queue = new LapUploadQueue(new MemoryLapQueueStorage());
    await queue.enqueue({
      runId: "44444444-4444-4444-8444-444444444444",
      configId: CONFIG.config_id,
      sessionId: CONFIG.session_id!,
      idempotencyKey: "99999999-9999-4999-8999-999999999999",
      lapIndex: 1,
      provisionalLapMs: 119048,
      fixes: [
        { t_mono_ms: 1000, t_gps_ms: 1735000001000, lat: -6.535, lng: 106.849, acc_m: 5 },
        { t_mono_ms: 2000, t_gps_ms: 1735000002000, lat: -6.535, lng: 106.851, acc_m: 5 },
      ],
      motionSummary: null,
      capturedAtMs: Date.now() - 60_000,
      cutoffAtMs: Date.now() + 60_000,
    });

    const rpc: TimingRpcClient = {
      getTimingClock: vi.fn(async () => new Date().toISOString()),
      startRaceRun: vi.fn(),
      finishRaceRun: vi.fn(),
      submitLapAttempt: vi.fn(async () => ({
        ok: true as const,
        data: {
          lap_id: "55555555-5555-4555-8555-555555555555",
          lap_number: 1,
          server_lap_ms: 119048,
          lap_started_at: "2026-12-29T10:00:10.000Z",
          lap_ended_at: "2026-12-29T10:02:09.048Z",
          validation_status: "valid" as const,
          verification_tier: "web_unverified" as const,
          rejection_reasons: [],
          idempotent_replay: false,
        },
      })),
    };

    wrap(<OfflineLapSyncBanner sessionId={CONFIG.session_id!} rpcClient={rpc} uploadQueue={queue} />);

    await waitFor(() => expect(rpc.submitLapAttempt).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(await queue.listPending()).toHaveLength(0);
  });

  it("never purges valid queued laps on skewed device wall clock when offline, then syncs via server clock (HIGH-5)", async () => {
    const user = userEvent.setup();
    const queue = new LapUploadQueue(new MemoryLapQueueStorage());
    // Packet cutoff was 2 hours ago relative to skewed device Date.now(), but true server clock is only 10 min past cutoff!
    const packetCutoffMs = Date.now() - 2 * 60 * 60 * 1000;
    const trueServerIso = new Date(packetCutoffMs + 10 * 60 * 1000).toISOString();

    await queue.enqueue({
      runId: "44444444-4444-4444-8444-444444444444",
      configId: CONFIG.config_id,
      sessionId: CONFIG.session_id!,
      idempotencyKey: "99999999-9999-4999-8999-999999999998",
      lapIndex: 1,
      provisionalLapMs: 119048,
      fixes: [
        { t_mono_ms: 1000, t_gps_ms: 1735000001000, lat: -6.535, lng: 106.849, acc_m: 5 },
        { t_mono_ms: 2000, t_gps_ms: 1735000002000, lat: -6.535, lng: 106.851, acc_m: 5 },
      ],
      motionSummary: null,
      capturedAtMs: packetCutoffMs - 60_000,
      cutoffAtMs: packetCutoffMs,
    });

    const getTimingClock = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(trueServerIso);

    const rpc: TimingRpcClient = {
      getTimingClock,
      startRaceRun: vi.fn(),
      finishRaceRun: vi.fn(),
      submitLapAttempt: vi.fn(async () => ({
        ok: true as const,
        data: {
          lap_id: "55555555-5555-4555-8555-555555555556",
          lap_number: 1,
          server_lap_ms: 119048,
          lap_started_at: "2026-12-29T10:00:10.000Z",
          lap_ended_at: "2026-12-29T10:02:09.048Z",
          validation_status: "valid" as const,
          verification_tier: "web_unverified" as const,
          rejection_reasons: [],
          idempotent_replay: false,
        },
      })),
    };

    wrap(<OfflineLapSyncBanner sessionId={CONFIG.session_id!} rpcClient={rpc} uploadQueue={queue} />);

    // Mount failed clock calibration (offline) -> packet MUST NOT be purged even though Date.now() > cutoff + 30m!
    await waitFor(() => expect(screen.getByTestId("offline-lap-sync-banner")).toBeTruthy());
    expect(await queue.listPending()).toHaveLength(1);
    expect(rpc.submitLapAttempt).not.toHaveBeenCalled();

    // User reconnects and clicks Sync Now -> calibrates true server clock (10m past cutoff) -> uploads and acknowledges!
    await user.click(screen.getByRole("button", { name: /Sinkronkan sekarang/i }));
    await waitFor(() => expect(rpc.submitLapAttempt).toHaveBeenCalledTimes(1));
    expect(await queue.listPending()).toHaveLength(0);
  });
});
