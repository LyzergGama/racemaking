import { describe, expect, it } from "vitest";
import { isPermanentSubmitError, mapTimingError, rejectionReasonKey } from "./errors";
import {
  anonymousResultRowSchema,
  formatDeltaMs,
  formatLapMs,
  formatLiveMs,
  REJECTION_REASONS,
} from "./types";

describe("timing error mapping and schemas", () => {
  it("maps known PostgreSQL timing errors to localized keys and hides raw DB messages", () => {
    expect(mapTimingError({ code: "42501", message: "sign in required" })).toBe("timing.err.signIn");
    expect(mapTimingError({ code: "23514", message: "organizers cannot time laps in their own session" })).toBe("timing.err.organizerBlocked");
    expect(mapTimingError({ code: "23514", message: "sync_window_closed" })).toBe("timing.err.syncWindowClosed");
    expect(mapTimingError({ code: "23514", message: "submission rate limit exceeded" })).toBe("timing.err.rateLimited");
    expect(mapTimingError({ code: "P0002", message: "vehicle not found" })).toBe("timing.err.vehicleNotFound");
    expect(mapTimingError({ code: "22023", message: "malformed GPS fix at index 3" })).toBe("timing.err.invalidPayload");
    expect(mapTimingError({ code: "99999", message: "internal detail" })).toBe("timing.err.generic");
  });

  it("classifies permanent vs retryable submit errors", () => {
    expect(isPermanentSubmitError({ code: "23514", message: "sync_window_closed" })).toBe(true);
    expect(isPermanentSubmitError({ code: "P0002", message: "session no longer exists" })).toBe(true);
    expect(isPermanentSubmitError({ code: "22023", message: "fixes payload exceeds 128 KB limit" })).toBe(true);
    expect(isPermanentSubmitError({ code: "23514", message: "submission rate limit exceeded" })).toBe(false);
    expect(isPermanentSubmitError({ message: "network_error" })).toBe(false);
  });

  it("maps all 19 server rejection reason codes and handles unknown codes safely", () => {
    for (const reason of REJECTION_REASONS) {
      expect(rejectionReasonKey(reason)).toBe(`timing.reason.${reason}`);
    }
    expect(rejectionReasonKey("something_future")).toBe("timing.reason.unknown");
  });

  it("enforces strict ADR 0014 A7 anonymous schema on group results (rejects peer identity keys)", () => {
    const valid = {
      rank: 1,
      is_me: true,
      vehicle_kind: "car",
      best_lap_ms: 119048,
      valid_lap_count: 3,
      best_lap_recorded_at: "2026-12-29T10:05:00.000Z",
      verification_tier: "web_unverified",
    };
    expect(anonymousResultRowSchema.safeParse(valid).success).toBe(true);

    // Extra peer identity fields MUST be rejected by strict schema
    expect(anonymousResultRowSchema.safeParse({ ...valid, username: "leak" }).success).toBe(false);
    expect(anonymousResultRowSchema.safeParse({ ...valid, user_id: "11111111-1111-4111-8111-111111111111" }).success).toBe(false);
    expect(anonymousResultRowSchema.safeParse({ ...valid, vehicle_label: "Honda Civic Type R" }).success).toBe(false);
  });

  it("formats lap times, live timers, and deltas deterministically", () => {
    expect(formatLapMs(119048)).toBe("1:59.048");
    expect(formatLapMs(59005)).toBe("0:59.005");
    expect(formatLapMs(null)).toBe("--:--.---");
    expect(formatLiveMs(65430)).toBe("01:05.4");
    expect(formatLiveMs(null)).toBe("00:00.0");
    expect(formatDeltaMs(342)).toBe("+0.342s");
    expect(formatDeltaMs(-120)).toBe("-0.120s");
  });
});
