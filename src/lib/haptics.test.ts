// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import { triggerHaptic } from "./haptics";

function setMatchMedia(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    value: vi.fn().mockReturnValue({ matches } as MediaQueryList),
    configurable: true,
    writable: true,
  });
}

describe("triggerHaptic", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("triggers navigator.vibrate with the requested pattern when supported", () => {
    const vibrate = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
    setMatchMedia(false);

    expect(triggerHaptic("tap")).toBe(true);
    expect(vibrate).toHaveBeenCalledWith(8);

    expect(triggerHaptic("confirm")).toBe(true);
    expect(vibrate).toHaveBeenCalledWith([12, 36, 16]);
  });

  it("does not vibrate when prefers-reduced-motion is enabled", () => {
    const vibrate = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
    setMatchMedia(true);

    expect(triggerHaptic("select")).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("returns false cleanly when navigator.vibrate is unavailable", () => {
    Object.defineProperty(navigator, "vibrate", { value: undefined, configurable: true });
    expect(triggerHaptic("tap")).toBe(false);
  });
});
