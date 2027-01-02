import { describe, expect, it } from "vitest";
import { ALL_SESSION_KINDS, RACE_KINDS, RIDE_KINDS } from "./lifecycle";
import {
  ALL_VISUAL_IDENTITIES,
  deriveAvailabilityState,
  getSessionVisualIdentity,
  resolveSessionKind,
  SESSION_VISUAL_IDENTITY,
} from "./visualIdentity";

describe("SESSION_VISUAL_IDENTITY (centralized 9-kind mapping)", () => {
  it("defines all 9 session kinds with unique Lucide icon names, unique colors, and unique short codes", () => {
    expect(ALL_VISUAL_IDENTITIES).toHaveLength(9);
    const icons = new Set(ALL_VISUAL_IDENTITIES.map((v) => v.iconName));
    const colors = new Set(ALL_VISUAL_IDENTITIES.map((v) => v.hex.toLowerCase()));
    const codes = new Set(ALL_VISUAL_IDENTITIES.map((v) => v.shortCode));

    expect(icons.size).toBe(9);
    expect(colors.size).toBe(9);
    expect(codes.size).toBe(9);

    for (const kind of ALL_SESSION_KINDS) {
      const cfg = SESSION_VISUAL_IDENTITY[kind];
      expect(cfg.kind).toBe(kind);
      expect(cfg.Icon).toBeDefined();
      expect(cfg.svgPrimitives.length).toBeGreaterThan(0);
    }
  });

  it("assigns RIDE kinds to group 'ride' and RACE kinds to group 'compete' with distinct families", () => {
    for (const k of RIDE_KINDS) {
      expect(SESSION_VISUAL_IDENTITY[k].group).toBe("ride");
    }
    for (const k of RACE_KINDS) {
      expect(SESSION_VISUAL_IDENTITY[k].group).toBe("compete");
      expect(SESSION_VISUAL_IDENTITY[k].markerShape).toBe("shield");
    }
    expect(SESSION_VISUAL_IDENTITY.touring.family).toBe("touring");
    expect(SESSION_VISUAL_IDENTITY.premium_event.family).toBe("premium");
    expect(SESSION_VISUAL_IDENTITY.track_day_solo.family).toBe("track_day");
    expect(SESSION_VISUAL_IDENTITY.drag_race_multiplayer.family).toBe("drag_race");
  });

  it("maps legacy categories cleanly when session_kind is omitted", () => {
    expect(resolveSessionKind(null, "convoy")).toBe("group_ride");
    expect(resolveSessionKind(undefined, "drag_event")).toBe("drag_race_multiplayer");
    expect(getSessionVisualIdentity(null, "track_session").kind).toBe("track_day_multiplayer");
    expect(getSessionVisualIdentity("touring", "convoy").kind).toBe("touring");
  });

  it("keeps availability state strictly separate from session type identity", () => {
    expect(deriveAvailabilityState({ status: "open", acceptsRequests: true })).toBe("open");
    expect(deriveAvailabilityState({ status: "full", acceptsRequests: false })).toBe("full");
    expect(deriveAvailabilityState({ status: "open", acceptsRequests: false, registrationClosed: true })).toBe("closed");
    expect(deriveAvailabilityState({ status: "open", acceptsRequests: false })).toBe("frozen");
    expect(deriveAvailabilityState({ status: "published", acceptsRequests: false })).toBe("upcoming");
  });
});
